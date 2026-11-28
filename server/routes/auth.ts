import { Router } from 'express';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { db, users, sessions, companies, companyMembers, companyRequests, invites, passwordResets } from '../db/index.js';
import {
  cleanText,
  currentSessionHash,
  endSession,
  getSessionUser,
  handle,
  hashPassword,
  hashToken,
  normalizeEmail,
  passwordProblem,
  requireUser,
  startSession,
  tooManyAttempts,
  clearAttempts,
  verifyPassword,
  type SessionUser,
} from '../lib/auth.js';
import { NO_ACCOUNT_HASH } from '../lib/auth.js';
import { MAX_INVITE_TOKEN_LENGTH, usableInvite } from '../lib/invites.js';
import { MAX_RESET_TOKEN_LENGTH, usableReset } from '../lib/passwordResets.js';
import { emailEnabled, finishLater } from '../lib/email.js';
import { sendEmailChanged, sendForgotLink } from '../lib/notices.js';
import { isPurpose, purposeFrom } from '../lib/purpose.js';

const router = Router();

/** What the client receives about the signed-in person. */
async function accountPayload(user: SessionUser) {
  const memberships = await db
    .select({
      companyId: companyMembers.companyId,
      companyName: companies.name,
      role: companyMembers.role,
      status: companyMembers.status,
    })
    .from(companyMembers)
    .innerJoin(companies, eq(companies.id, companyMembers.companyId))
    .where(eq(companyMembers.userId, user.id));
  // Whether the person takes notice emails, for the switch in settings, and what they said the account is for.
  const [prefs] = await db
    .select({ emailNotices: users.emailNotices, purpose: users.purpose })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);
  // The person's requests to have a company or a plant added, whatever became of them.
  const asked = await db.select({ status: companyRequests.status }).from(companyRequests).where(eq(companyRequests.userId, user.id));
  return {
    user: {
      ...user,
      emailNotices: prefs?.emailNotices ?? true,
      // 'work' or 'hire': which tools the interface draws. Never what is allowed.
      purpose: purposeFrom(prefs?.purpose, memberships.length > 0 || asked.length > 0),
    },
    memberships,
    isEmployer: memberships.some((m) => m.status === 'active'),
    // One that an admin has not answered yet.
    hasCompanyRequest: asked.some((request) => request.status === 'requested'),
  };
}

// GET /api/auth/me - who is signed in (user is null when nobody is)
router.get(
  '/me',
  handle(async (req, res) => {
    const user = await getSessionUser(req);
    res.json(user ? await accountPayload(user) : { user: null, memberships: [], isEmployer: false });
  })
);

// GET /api/auth/options - what the sign-in pages can offer. `email` is true
// when the app can send mail (a reset link by email, an emailed invite).
router.get('/options', (_req, res) => {
  res.json({ email: emailEnabled() });
});

const INVALID_INVITE = 'That invite link is not valid. Ask an admin for a new one.';
const INVALID_RESET = 'That reset link is not valid. Ask an admin for a new one.';
const TOO_MANY = 'Too many attempts. Try again in a few minutes.';
/** The throttle is keyed by address and email; a reset link is tried before any email is known. */
const RESET_ATTEMPTS = 'password-reset';

// GET /api/auth/invite/:token - what an invite link grants, for the sign-up
// form: the address, the role, and who invited. 404 for a link that cannot be
// used, with `reason`: 'used' (an account was made through it), 'expired', or
// 'unknown' (revoked, replaced by a newer invite, or never one of ours).
router.get(
  '/invite/:token',
  handle(async (req, res) => {
    const { token } = req.params;
    const [invite] =
      token.length <= MAX_INVITE_TOKEN_LENGTH
        ? await db
            .select({
              email: invites.email,
              role: invites.role,
              companyName: companies.name,
              invitedBy: users.name,
              acceptedAt: invites.acceptedAt,
              expiresAt: invites.expiresAt,
            })
            .from(invites)
            .leftJoin(companies, eq(companies.id, invites.companyId))
            .leftJoin(users, eq(users.id, invites.createdBy))
            .where(eq(invites.tokenHash, hashToken(token)))
            .limit(1)
        : [];
    if (!invite) return res.status(404).json({ error: INVALID_INVITE, reason: 'unknown' });
    if (invite.acceptedAt) return res.status(404).json({ error: 'That invite link has been used. Sign in with the account it made.', reason: 'used' });
    if (invite.expiresAt <= new Date()) return res.status(404).json({ error: 'That invite link has expired. Ask an admin for a new one.', reason: 'expired' });
    res.json({ email: invite.email, role: invite.role, companyName: invite.companyName, invitedBy: invite.invitedBy });
  })
);

// POST /api/auth/sign-up { email, password, name, invite?, purpose? }
// With an invite token, the email must be the invited one; the account, its
// invited role and the invite's acceptance are written together or not at all.
// `purpose` is what the account is for, 'work' (the default) or 'hire'. Only
// 'hire' is kept: an account that did not ask to hire follows its
// relationships until its owner chooses in settings (lib/purpose.ts).
router.post(
  '/sign-up',
  handle(async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const name = cleanText(req.body?.name, 80, 1);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const inviteToken: unknown = req.body?.invite ?? null;
    const purpose: unknown = req.body?.purpose ?? null;
    if (purpose !== null && !isPurpose(purpose)) return res.status(400).json({ error: 'purpose must be work or hire.' });
    if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (!name) {
      const given = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      return res.status(400).json({ error: given.length > 80 ? 'A name is up to 80 characters.' : 'Enter your name.' });
    }
    const weak = passwordProblem(password);
    if (weak) return res.status(400).json({ error: weak });
    if (inviteToken !== null && (typeof inviteToken !== 'string' || !inviteToken || inviteToken.length > MAX_INVITE_TOKEN_LENGTH)) {
      return res.status(400).json({ error: INVALID_INVITE });
    }
    if (tooManyAttempts(req, email)) return res.status(429).json({ error: TOO_MANY });

    const passwordHash = await hashPassword(password);
    // Nothing is written before every check has passed, so an early return leaves no trace.
    const outcome = await db.transaction(async (tx) => {
      let invite: { id: string; email: string; role: string; companyId: string | null } | null = null;
      if (inviteToken !== null) {
        // Locked, so the same link cannot be accepted twice at once.
        const [row] = await tx
          .select({ id: invites.id, email: invites.email, role: invites.role, companyId: invites.companyId })
          .from(invites)
          .where(usableInvite(inviteToken))
          .limit(1)
          .for('update');
        if (!row) return { problem: 'invite' as const };
        if (row.email !== email) return { problem: 'invite-email' as const };
        invite = row;
      }

      const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (existing) return { problem: 'exists' as const };

      const isAdmin = invite?.role === 'admin';
      // Two sign-ups for one address sent together (a double click) both pass
      // the check above; the second must lose quietly, not fail.
      const [created] = await tx
        .insert(users)
        .values({ email, name, passwordHash, isAdmin, adminSince: isAdmin ? new Date() : null, purpose: purpose === 'hire' ? 'hire' : null })
        .onConflictDoNothing()
        .returning({ id: users.id });
      if (!created) return { problem: 'exists' as const };
      if (invite) {
        if (invite.role === 'employer' && invite.companyId) {
          await tx.insert(companyMembers).values({ companyId: invite.companyId, userId: created.id, role: 'member', status: 'active' });
        }
        await tx.update(invites).set({ acceptedAt: new Date(), acceptedBy: created.id }).where(eq(invites.id, invite.id));
      }
      return { problem: null, id: created.id, isAdmin };
    });

    if (outcome.problem === 'invite') return res.status(400).json({ error: INVALID_INVITE });
    if (outcome.problem === 'invite-email') {
      return res.status(400).json({ error: 'That invite is for a different email address.' });
    }
    if (outcome.problem === 'exists') {
      return res.status(409).json({ error: 'An account with that email already exists. Sign in instead.' });
    }

    await startSession(res, outcome.id);
    const user: SessionUser = { id: outcome.id, email, name, isAdmin: outcome.isAdmin, homeZip: null, about: null, kind: 'person' };
    res.status(201).json(await accountPayload(user));
  })
);

// POST /api/auth/sign-in { email, password }
router.post(
  '/sign-in',
  handle(async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const invalid = () => res.status(401).json({ error: 'That email and password do not match an account.' });
    if (!email || !password) return invalid();
    if (tooManyAttempts(req, email)) return res.status(429).json({ error: TOO_MANY });

    const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    // An unknown email is checked against a hash nothing matches, so it takes as long to refuse.
    // An agent has no password: it signs in with a token (lib/agents.ts), and is refused here the same way.
    const matches = await verifyPassword(password, row && row.kind === 'person' ? row.passwordHash : NO_ACCOUNT_HASH);
    if (!row || row.kind !== 'person' || !matches) return invalid();

    clearAttempts(req, email);
    await startSession(res, row.id);
    res.json(
      await accountPayload({
        id: row.id,
        email: row.email,
        name: row.name,
        isAdmin: row.isAdmin,
        homeZip: row.homeZip,
        about: row.about,
        kind: 'person',
      })
    );
  })
);

// POST /api/auth/sign-out
router.post(
  '/sign-out',
  handle(async (req, res) => {
    await endSession(req, res);
    res.json({ ok: true });
  })
);

// POST /api/auth/password { current, next } - a signed-in person changes their
// own password. Every other session of theirs ends; this one carries on.
router.post(
  '/password',
  requireUser,
  handle(async (req, res) => {
    const user = req.user!;
    const current = typeof req.body?.current === 'string' ? req.body.current : '';
    const next = typeof req.body?.next === 'string' ? req.body.next : '';
    if (!current) return res.status(400).json({ error: 'Enter your current password.' });
    const weak = passwordProblem(next);
    if (weak) return res.status(400).json({ error: weak });
    // A guess at the current password counts like a guess at sign-in.
    if (tooManyAttempts(req, user.email)) return res.status(429).json({ error: TOO_MANY });

    const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!row || !(await verifyPassword(current, row.passwordHash))) {
      return res.status(400).json({ error: 'That is not your current password.' });
    }

    const passwordHash = await hashPassword(next);
    const keep = currentSessionHash(req);
    await db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, user.id));
      await tx.delete(sessions).where(keep ? and(eq(sessions.userId, user.id), ne(sessions.tokenHash, keep)) : eq(sessions.userId, user.id));
      // A reset link made before this change has nothing left to do.
      await tx.delete(passwordResets).where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)));
    });
    clearAttempts(req, user.email);
    res.json({ ok: true });
  })
);

// POST /api/auth/email { email, password } - a signed-in person changes the
// address they sign in with, confirmed by their current password. Their other
// sessions end, an unused reset link (sent to the old address) stops working,
// and the old address is told.
router.post(
  '/email',
  requireUser,
  handle(async (req, res) => {
    const user = req.user!;
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email) return res.status(400).json({ error: 'Enter a valid email address.', field: 'email' });
    if (email === user.email) return res.status(400).json({ error: 'That is already your email address.', field: 'email' });
    if (!password) return res.status(400).json({ error: 'Enter your current password.', field: 'password' });
    // A guess at the current password counts like a guess at sign-in.
    if (tooManyAttempts(req, user.email)) return res.status(429).json({ error: TOO_MANY });

    const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!row || !(await verifyPassword(password, row.passwordHash))) {
      return res.status(400).json({ error: 'That is not your current password.', field: 'password' });
    }

    const keep = currentSessionHash(req);
    const taken = await db.transaction(async (tx) => {
      // The unique index decides: two changes to one address at once cannot both land.
      const changed = await tx
        .update(users)
        .set({ email, updatedAt: new Date() })
        .where(and(eq(users.id, user.id), sql`NOT EXISTS (SELECT 1 FROM users other WHERE other.email = ${email})`))
        .returning({ id: users.id })
        .catch((err: unknown) => {
          if ((err as { code?: string } | null)?.code === '23505') return [];
          throw err;
        });
      if (changed.length === 0) return true;
      await tx.delete(sessions).where(keep ? and(eq(sessions.userId, user.id), ne(sessions.tokenHash, keep)) : eq(sessions.userId, user.id));
      await tx.delete(passwordResets).where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)));
      return false;
    });
    if (taken) return res.status(409).json({ error: 'An account with that email already exists.', field: 'email' });

    clearAttempts(req, user.email);
    const told = sendEmailChanged({ oldEmail: user.email, newEmail: email });
    if (!finishLater(told)) await told;
    res.json(await accountPayload({ ...user, email }));
  })
);

// How many reset emails one visitor can ask for, whoever they are for: sixty
// in ten minutes. Per server instance, like the sign-in throttle.
const forgotByVisitor = new Map<string, { count: number; resetAt: number }>();
const FORGOT_MAX = 60;
const FORGOT_WINDOW_MS = 10 * 60 * 1000;

function tooManyForgots(visitor: string): boolean {
  const now = Date.now();
  const entry = forgotByVisitor.get(visitor);
  if (!entry || entry.resetAt < now) {
    forgotByVisitor.set(visitor, { count: 1, resetAt: now + FORGOT_WINDOW_MS });
    if (forgotByVisitor.size > 5000) for (const [key, value] of forgotByVisitor) if (value.resetAt < now) forgotByVisitor.delete(key);
    return false;
  }
  entry.count += 1;
  return entry.count > FORGOT_MAX;
}

/**
 * Where the work cannot be left to finish after the answer, the answer waits
 * for it, and for at least this long, so that an address with an account and
 * one without take about the same time.
 */
const FORGOT_FLOOR_MS = 700;

// POST /api/auth/forgot { email } - email a reset link to the address, if it
// has an account. The answer is the same either way, and is given before any
// account is looked up, so neither its words nor its timing say which.
router.post(
  '/forgot',
  handle(async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (!emailEnabled()) return res.status(404).json({ error: 'Reset links are not sent by email here. Ask an admin for one.' });
    // Throttled like sign-in, ten tries per visitor and address, but counted
    // apart from it: ten wrong passwords must not stop a person from asking
    // for the way out.
    if (tooManyForgots(req.ip ?? 'unknown') || tooManyAttempts(req, `forgot:${email}`)) {
      return res.status(429).json({ error: TOO_MANY });
    }
    const work = sendForgotLink(email);
    if (!finishLater(work)) await Promise.all([work, new Promise((resolve) => setTimeout(resolve, FORGOT_FLOOR_MS))]);
    res.json({ ok: true });
  })
);

// GET /api/auth/reset/:token - whose password a reset link sets, for the
// page it opens. 404 for a link that is unknown, expired or already used,
// without saying which.
router.get(
  '/reset/:token',
  handle(async (req, res) => {
    const { token } = req.params;
    const [reset] =
      token.length <= MAX_RESET_TOKEN_LENGTH
        ? await db
            .select({ email: users.email })
            .from(passwordResets)
            .innerJoin(users, eq(users.id, passwordResets.userId))
            .where(usableReset(token))
            .limit(1)
        : [];
    if (!reset) return res.status(404).json({ error: INVALID_RESET });
    res.json(reset);
  })
);

// POST /api/auth/reset { token, password } - choose a new password through a
// reset link. The password, the link's use and the end of every session that
// person had are written together or not at all; then they are signed in.
router.post(
  '/reset',
  handle(async (req, res) => {
    const token: unknown = req.body?.token;
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (typeof token !== 'string' || !token || token.length > MAX_RESET_TOKEN_LENGTH) {
      return res.status(400).json({ error: INVALID_RESET });
    }
    const weak = passwordProblem(password);
    if (weak) return res.status(400).json({ error: weak });
    if (tooManyAttempts(req, RESET_ATTEMPTS)) return res.status(429).json({ error: TOO_MANY });

    const passwordHash = await hashPassword(password);
    const person = await db.transaction(async (tx) => {
      // Locked, so the same link cannot be used twice at once.
      const [reset] = await tx
        .select({ id: passwordResets.id, userId: passwordResets.userId })
        .from(passwordResets)
        .where(usableReset(token))
        .limit(1)
        .for('update');
      if (!reset) return null;
      const [updated] = await tx
        .update(users)
        .set({ passwordHash, updatedAt: new Date() })
        .where(eq(users.id, reset.userId))
        .returning({
          id: users.id,
          email: users.email,
          name: users.name,
          isAdmin: users.isAdmin,
          homeZip: users.homeZip,
          about: users.about,
        });
      await tx.update(passwordResets).set({ usedAt: new Date() }).where(eq(passwordResets.id, reset.id));
      await tx.delete(sessions).where(eq(sessions.userId, reset.userId));
      return updated ?? null;
    });
    if (!person) return res.status(400).json({ error: INVALID_RESET });

    clearAttempts(req, RESET_ATTEMPTS);
    // Whatever sign-in tries led to the reset are forgotten with it.
    clearAttempts(req, person.email);
    await startSession(res, person.id);
    res.json(await accountPayload({ ...person, kind: 'person' }));
  })
);

export default router;
