import { randomUUID } from 'crypto';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { db, users, agentTokens } from '../db/index.js';
import { NO_ACCOUNT_HASH, cleanText, hashToken, newToken } from './auth.js';
import { recordAudit, type Actor } from './audit.js';
import { LANES, isLane, type Lane } from './proposals.js';
import { RecordRefusal } from './records.js';

/**
 * Agent accounts (migration 0101). An agent is a `users` row of the kind
 * 'agent': never an admin, never a member of a company, never signed in with
 * a password. It sends a token an admin made (`Authorization: Bearer`); only
 * the token's hash is kept, it is shown once, and it can run out and be
 * revoked. An agent reads what the public reads and a few of Admin Tools'
 * reads, and writes nothing but a proposal (lib/proposals.ts).
 *
 * What an agent may reach is this one rule, `agentMay`, read by the gate every
 * request passes (middleware/adminAuth.ts, `agentGate`) and again by the admin
 * gate. Anything it does not name is refused: a route added later is closed to
 * agents until it is named here.
 */

/** The reads an agent may make: every public read, and these of Admin Tools. */
const AGENT_READS: readonly RegExp[] = [
  /^\/api\/health$/,
  /^\/api\/(companies|factories|occupations|skills|tools|stats|search|map|explore|industries|new-industries)(\/.*)?$/,
  // Jobs and one job; never a job's applicants (/api/jobs/:id/applications).
  /^\/api\/jobs(\/summary|\/by-number\/[^/]+|\/[^/]+)?$/,
  // Who it is, and what the sign-in pages offer: an agent's own account, nobody else's.
  /^\/api\/auth\/(me|options)$/,
  // Its own proposals.
  /^\/api\/proposals(\/[^/]+)?$/,
  // Admin Tools: records, the review queues, data quality, postings and intake. Never People, Access, Invites,
  // the audit log, the overview, agents, or the proposals of everyone.
  /^\/api\/admin\/records\/[^/]+(\/similar|\/[^/]+)?$/,
  /^\/api\/admin\/(paths|quality)$/,
  /^\/api\/admin\/plants\/(pairs|pair|[^/]+\/near)$/,
  /^\/api\/admin\/intake\/(sources|review)$/,
  /^\/api\/admin\/postings(\/places)?$/,
];

/** Reads under a public prefix that are a company's own: its own roles, seen in Your company alone. */
const AGENT_NEVER: readonly RegExp[] = [/^\/api\/companies\/[^/]+\/roles(\/.*)?$/];

/** The writes an agent may make: a proposal, and taking back one of its own. */
const AGENT_WRITES: readonly RegExp[] = [/^\/api\/proposals$/, /^\/api\/proposals\/[^/]+\/withdraw$/];

/** A request's path as the rule reads it: no query, lower case (Express matches paths in any case), no trailing slash. */
export function rulePath(url: string): string {
  const path = url.split('?')[0].split('#')[0].toLowerCase();
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

/** Whether an agent may make this request. GET and HEAD are reads; every other method is a write. */
export function agentMay(method: string, url: string): boolean {
  const path = rulePath(url);
  const verb = method.toUpperCase();
  if (verb === 'GET' || verb === 'HEAD') return !AGENT_NEVER.some((rule) => rule.test(path)) && AGENT_READS.some((rule) => rule.test(path));
  if (verb === 'POST') return AGENT_WRITES.some((rule) => rule.test(path));
  return false;
}

// ---------------------------------------------------------------------------
// Accounts and tokens, an admin's to make, list and revoke
// ---------------------------------------------------------------------------

/** The first agent's name, the owner's choice. */
export const FIRST_AGENT_NAME = 'Claude';
const TOKEN_DAYS = 90;
const TOKEN_DAYS_MAX = 365;

export interface AgentTokenRow {
  id: string;
  label: string;
  lanes: string[];
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdBy: string | null;
}

export interface AgentRow {
  id: string;
  name: string;
  createdAt: Date;
  tokens: AgentTokenRow[];
}

const tokenColumns = {
  id: agentTokens.id,
  label: agentTokens.label,
  lanes: agentTokens.lanes,
  createdAt: agentTokens.createdAt,
  expiresAt: agentTokens.expiresAt,
  revokedAt: agentTokens.revokedAt,
  lastUsedAt: agentTokens.lastUsedAt,
  createdBy: sql<string | null>`(SELECT u.name FROM users u WHERE u.id = ${agentTokens.createdBy})`,
};

/** Every agent with its tokens, newest token first. Never a token itself: only its hash is kept. */
export async function listAgents(): Promise<AgentRow[]> {
  const agents = await db
    .select({ id: users.id, name: users.name, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.kind, 'agent'))
    .orderBy(asc(users.createdAt), asc(users.id));
  const tokens = await db
    .select({ ...tokenColumns, userId: agentTokens.userId })
    .from(agentTokens)
    .innerJoin(users, eq(users.id, agentTokens.userId))
    .where(eq(users.kind, 'agent'))
    .orderBy(desc(agentTokens.createdAt));
  return agents.map((agent) => ({
    ...agent,
    tokens: tokens.filter((token) => token.userId === agent.id).map(({ userId: _user, ...token }) => token),
  }));
}

async function agentNamed(id: string): Promise<{ id: string; name: string }> {
  const [agent] = await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.id, id), eq(users.kind, 'agent'))).limit(1);
  if (!agent) throw new RecordRefusal(404, 'Agent not found');
  return agent;
}

/**
 * A new agent account. Its address is one nobody can receive mail at or sign
 * in with: an agent has no password and gets no email.
 */
export async function addAgent(nameGiven: unknown, actor: Actor): Promise<{ id: string; name: string }> {
  const name = nameGiven === undefined || nameGiven === null || nameGiven === '' ? FIRST_AGENT_NAME : cleanText(nameGiven, 80, 1);
  if (!name) throw new RecordRefusal(400, 'An agent’s name is 1 to 80 characters.', { field: 'name' });
  return db.transaction(async (tx) => {
    const [agent] = await tx
      .insert(users)
      .values({ email: `agent-${randomUUID()}@agents.invalid`, name, passwordHash: NO_ACCOUNT_HASH, kind: 'agent', emailNotices: false })
      .returning({ id: users.id, name: users.name });
    await recordAudit(tx, { actor, kind: 'agent', recordId: agent.id, recordName: agent.name, action: 'added' });
    return agent;
  });
}

/** The lanes a token is given: a list of known lanes, at least one. */
function readLanes(value: unknown): Lane[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > LANES.length) return null;
  if (!value.every(isLane)) return null;
  return [...new Set(value)];
}

/**
 * A new token for an agent: `{ label, lanes, days? }`. The token is in the
 * answer and nowhere else. It runs out after `days` (90 when not given, at
 * most 365).
 */
export async function addAgentToken(
  agentId: string,
  body: Record<string, unknown>,
  actor: Actor
): Promise<{ token: string } & AgentTokenRow> {
  const label = cleanText(body.label, 80, 1);
  if (!label) throw new RecordRefusal(400, 'A token’s label is 1 to 80 characters.', { field: 'label' });
  const lanes = readLanes(body.lanes);
  if (!lanes) throw new RecordRefusal(400, `Lanes are a list of ${LANES.join(', ')}.`, { field: 'lanes' });
  const days = body.days === undefined ? TOKEN_DAYS : body.days;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > TOKEN_DAYS_MAX) {
    throw new RecordRefusal(400, `A token lasts 1 to ${TOKEN_DAYS_MAX} days.`, { field: 'days' });
  }
  const agent = await agentNamed(agentId);
  const token = newToken();
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(agentTokens)
      .values({ userId: agent.id, tokenHash: hashToken(token), label, lanes, createdBy: actor.id, expiresAt })
      .returning({ id: agentTokens.id });
    await recordAudit(tx, { actor, kind: 'agent', recordId: agent.id, recordName: agent.name, action: 'token made', detail: { label, lanes, expiresAt } });
    const [made] = await tx.select(tokenColumns).from(agentTokens).where(eq(agentTokens.id, row.id));
    return { token, ...made };
  });
}

/** Revoke one of an agent's tokens. Null when it has no such token; a token already revoked stays as it was. */
export async function revokeAgentToken(agentId: string, tokenId: string, actor: Actor): Promise<AgentTokenRow | null> {
  const agent = await agentNamed(agentId);
  return db.transaction(async (tx) => {
    const [token] = await tx
      .select({ id: agentTokens.id, label: agentTokens.label, revokedAt: agentTokens.revokedAt })
      .from(agentTokens)
      .where(and(eq(agentTokens.id, tokenId), eq(agentTokens.userId, agent.id)))
      .for('update');
    if (!token) return null;
    if (!token.revokedAt) {
      await tx.update(agentTokens).set({ revokedAt: new Date() }).where(eq(agentTokens.id, token.id));
      await recordAudit(tx, { actor, kind: 'agent', recordId: agent.id, recordName: agent.name, action: 'token revoked', detail: { label: token.label } });
    }
    const [row] = await tx.select(tokenColumns).from(agentTokens).where(eq(agentTokens.id, token.id));
    return row;
  });
}

/**
 * Revoke an agent: every token of its that still works. The account and its
 * proposals stay, so what it proposed can still be read and decided; a new
 * token gives it back its access.
 */
export async function revokeAgent(agentId: string, actor: Actor): Promise<{ id: string; name: string; revoked: number }> {
  const agent = await agentNamed(agentId);
  return db.transaction(async (tx) => {
    const revoked = await tx
      .update(agentTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(agentTokens.userId, agent.id), isNull(agentTokens.revokedAt)))
      .returning({ id: agentTokens.id });
    await recordAudit(tx, { actor, kind: 'agent', recordId: agent.id, recordName: agent.name, action: 'revoked', detail: { tokens: revoked.length } });
    return { ...agent, revoked: revoked.length };
  });
}
