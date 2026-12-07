import { and, desc, eq, gt, sql, type SQL } from 'drizzle-orm';
import { db, proposals, users } from '../db/index.js';
import { recordAudit, type Actor, type Executor, type Transaction } from './audit.js';
import { addCompany } from './companyAdd.js';
import { addFactory } from './factoryAdd.js';
import { addCareer, addSkill } from './recordAdd.js';
import { mergeRecords } from './recordMerge.js';
import { RecordRefusal, NOT_FOUND, changeRecord, isRecordKind, readRecord, type RecordKind } from './records.js';
import { pathSnapshot, setCareerPath } from './careerPath.js';
import { isUuid } from './writes.js';
import { rowsOf } from './rows.js';

/**
 * Proposals (migration 0101): a change an agent asks an admin to make. An
 * agent writes nothing else (lib/agents.ts). A proposal is the exact body the
 * admin's own write for its kind takes (`change`), the record as it stood
 * when it was proposed (`before`), why, and the evidence.
 *
 * Approving one runs the admin's own write (records.ts, recordMerge.ts,
 * recordAdd.ts, companyAdd.ts, careerPath.ts) as the admin who approves it,
 * inside the transaction that marks it approved, and the audit line that
 * write makes says whose proposal it was (`proposedBy`, `proposal`). When the
 * record no longer stands as `before` says, the proposal is stale and nothing
 * is applied. A kind whose write the admin does not yet have here (a factory
 * added from its address, a line of the boards registry, anything else) is
 * kept and listed, and applied by hand.
 */

/** The lanes a token is given: which kinds of change it may propose. */
export const LANES = ['records', 'careers', 'factories', 'postings', 'other'] as const;
export type Lane = (typeof LANES)[number];

export function isLane(value: unknown): value is Lane {
  return typeof value === 'string' && (LANES as readonly string[]).includes(value);
}

export const PROPOSAL_KINDS = [
  'record_update',
  'record_add',
  'merge',
  'other_name',
  'ladder_link',
  'path_change',
  'factory_add',
  'board_line',
  'other',
] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

export function isProposalKind(value: unknown): value is ProposalKind {
  return typeof value === 'string' && (PROPOSAL_KINDS as readonly string[]).includes(value);
}

/** Each kind is in one lane. */
export const LANE_OF: Record<ProposalKind, Lane> = {
  record_update: 'records',
  record_add: 'records',
  merge: 'records',
  other_name: 'records',
  ladder_link: 'careers',
  path_change: 'careers',
  factory_add: 'factories',
  board_line: 'postings',
  other: 'other',
};

/** The kinds that are kept and listed, and applied by a person's hand for now: there is no admin write for them here. */
export const BY_HAND: readonly ProposalKind[] = ['board_line', 'other'];

export const STATUSES = ['open', 'approved', 'rejected', 'stale', 'withdrawn'] as const;
export type ProposalStatus = (typeof STATUSES)[number];

export function isProposalStatus(value: unknown): value is ProposalStatus {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value);
}

const WHY_MAX = 500;
const REASON_MAX = 500;
/** How much a change or its evidence may hold, as JSON. */
const JSON_MAX = 20_000;
/** How many proposals one author may make in an hour. */
const PER_HOUR = 300;

type Body = Record<string, unknown>;
type Row = typeof proposals.$inferSelect;

function isObject(value: unknown): value is Body {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function bad(message: string, field?: string): never {
  throw new RecordRefusal(400, message, field ? { field } : {});
}

/** A value with its keys in one order, so two snapshots compare whatever order jsonb kept them in. */
function canonical(value: unknown): string {
  const plain = value === undefined ? null : JSON.parse(JSON.stringify(value));
  const walk = (item: unknown): unknown =>
    Array.isArray(item)
      ? item.map(walk)
      : isObject(item)
        ? Object.fromEntries(
            Object.keys(item)
              .sort()
              .map((key) => [key, walk(item[key])])
          )
        : item;
  return JSON.stringify(walk(plain));
}

const MISSING = Symbol('missing');

/** One field of a record as its editor reads it, under the name the write takes it by. */
function fieldOf(view: NonNullable<Awaited<ReturnType<typeof readRecord>>>, key: string): unknown {
  if (key === 'aliases') return view.aliases;
  if (key === 'leadsTo') return (view.leadsTo ?? []).map((career) => career.id);
  if (key === 'tools') return view.tools ?? [];
  if (key === 'newIndustries') return (view.newIndustries ?? []).map((label) => label.name);
  return view.fields[key] ?? null;
}

/**
 * What a proposal's record looks like now, as `before` keeps it: the fields
 * its change touches (and the record's name), a career's path, or the two
 * records of a merge. Null for a kind that changes no stored record;
 * MISSING when the record is gone.
 */
async function snapshot(executor: Executor, kind: ProposalKind, targetKind: string | null, targetId: string | null, change: Body): Promise<unknown> {
  if (kind === 'record_add' || kind === 'factory_add' || BY_HAND.includes(kind)) return null;
  if (!isRecordKind(targetKind) || !targetId) return MISSING;
  if (kind === 'path_change') return (await pathSnapshot(executor, targetId)) ?? MISSING;
  const view = await readRecord(targetKind, targetId, executor);
  if (!view) return MISSING;
  if (kind === 'merge') {
    const into = isUuid(change.into) ? await readRecord(targetKind, change.into, executor) : null;
    if (!into) return MISSING;
    return { from: { id: view.id, name: view.name }, into: { id: into.id, name: into.name } };
  }
  return { name: view.name, ...Object.fromEntries(Object.keys(change).map((key) => [key, fieldOf(view, key)])) };
}

export interface ProposalInput {
  kind: ProposalKind;
  lane: Lane;
  targetKind: RecordKind | null;
  targetId: string | null;
  change: Body;
  why: string;
  evidence: unknown;
}

/** A proposal as it was sent, checked: its kind, lane, record, change, why and evidence. Throws RecordRefusal (400). */
export function readProposal(given: unknown): ProposalInput {
  const body = isObject(given) ? given : {};
  if (!isProposalKind(body.kind)) bad(`kind is one of ${PROPOSAL_KINDS.join(', ')}.`, 'kind');
  const kind = body.kind;
  const lane = LANE_OF[kind];
  if (body.lane !== undefined && body.lane !== lane) bad(`A ${kind} proposal is in the lane ${LANE_OF[kind]}.`, 'lane');

  const why = typeof body.why === 'string' ? body.why.trim() : '';
  if (!why || why.length > WHY_MAX) bad(`Say why, in up to ${WHY_MAX} characters.`, 'why');
  if (!isObject(body.change) || Object.keys(body.change).length === 0) bad('change is the body the write for this kind takes.', 'change');
  const change = body.change;
  if (JSON.stringify(change).length > JSON_MAX) bad('That change is too large.', 'change');
  const evidence = body.evidence ?? null;
  if (evidence !== null && typeof evidence !== 'object') bad('Evidence is links, posting ids and counts, as an object or a list.', 'evidence');
  if (evidence !== null && JSON.stringify(evidence).length > JSON_MAX) bad('That evidence is too large.', 'evidence');

  const targetKind = body.targetKind === undefined || body.targetKind === null ? null : body.targetKind;
  if (targetKind !== null && !isRecordKind(targetKind)) bad('targetKind is company, factory, career or skill.', 'targetKind');
  const targetId = body.targetId === undefined || body.targetId === null ? null : body.targetId;
  if (targetId !== null && !isUuid(targetId)) bad('targetId is the record’s id.', 'targetId');

  const keys = Object.keys(change);
  const only = (wanted: string) => keys.length === 1 && keys[0] === wanted;
  const needsRecord = (kinds: readonly RecordKind[]) => {
    if (!targetKind || !kinds.includes(targetKind)) bad(`A ${kind} proposal is about a ${kinds.join(', ')}.`, 'targetKind');
    if (!targetId) bad('Name the record: targetId.', 'targetId');
  };
  switch (kind) {
    case 'record_update':
      needsRecord(['company', 'factory', 'career', 'skill']);
      break;
    case 'other_name':
      needsRecord(['company', 'career', 'skill']);
      if (!only('aliases') || !Array.isArray(change.aliases)) bad('An other name is the record’s whole list: { aliases: [...] }.', 'change');
      break;
    case 'ladder_link':
      needsRecord(['career']);
      if (!only('leadsTo') || !Array.isArray(change.leadsTo)) bad('A ladder link is the career’s whole list: { leadsTo: [...] }.', 'change');
      break;
    case 'path_change':
      needsRecord(['career']);
      if (!Array.isArray(change.skills)) bad('A path change is { skills: [{ skillId }], replace?, status? }.', 'change');
      break;
    case 'merge':
      needsRecord(['company', 'factory', 'career', 'skill']);
      if (!only('into') || !isUuid(change.into) || change.into === targetId) bad('A merge is { into: <the record to keep> }.', 'change');
      break;
    case 'record_add':
      if (!targetKind || !['company', 'career', 'skill'].includes(targetKind)) bad('A record added is a company, a career or a skill (a factory is factory_add).', 'targetKind');
      if (targetId) bad('A record added has no id yet.', 'targetId');
      break;
    case 'factory_add':
      // A factory of a company we list, as the admin's own add takes it (lib/factoryAdd.ts); a new company with its
      // first factory is a record_add of the company.
      if (targetKind && targetKind !== 'factory') bad('A factory added is a factory.', 'targetKind');
      if (targetId) bad('A factory added has no id yet.', 'targetId');
      if (!isUuid(change.companyId) || typeof change.name !== 'string' || typeof change.state !== 'string' || change.latitude === undefined || change.longitude === undefined) {
        bad('A factory added is { companyId, name, state, latitude, longitude, city?, address?, zip?, workforceSize?, products?, openedYear?, status? }.', 'change');
      }
      break;
    default:
      // Kept and applied by hand: the change is whatever that person needs to read.
      if (targetId && !targetKind) bad('Name the kind of the record: targetKind.', 'targetKind');
  }
  return { kind, lane, targetKind, targetId, change, why, evidence };
}

const listColumns = {
  id: proposals.id,
  lane: proposals.lane,
  kind: proposals.kind,
  targetKind: proposals.targetKind,
  targetId: proposals.targetId,
  change: proposals.change,
  before: proposals.before,
  why: proposals.why,
  evidence: proposals.evidence,
  status: proposals.status,
  createdAt: proposals.createdAt,
  decidedAt: proposals.decidedAt,
  reason: proposals.reason,
  appliedAuditId: proposals.appliedAuditId,
  authorId: proposals.authorId,
  author: sql<string | null>`(SELECT u.name FROM users u WHERE u.id = ${proposals.authorId})`,
  reviewer: sql<string | null>`(SELECT u.name FROM users u WHERE u.id = ${proposals.reviewerId})`,
};

export type ProposalView = Awaited<ReturnType<typeof readProposalRow>>;

async function readProposalRow(executor: Executor, id: string) {
  const [row] = await executor.select(listColumns).from(proposals).where(eq(proposals.id, id)).limit(1);
  return row ?? null;
}

/** Store a proposal from `author` (an agent, with the token it came with, or an admin). Throws RecordRefusal. */
export async function propose(given: unknown, author: Actor, tokenId: string | null, lanes: readonly string[] | null): Promise<NonNullable<ProposalView>> {
  const input = readProposal(given);
  if (lanes && !lanes.includes(input.lane)) {
    throw new RecordRefusal(403, `This token may not propose in the lane ${input.lane}.`, { field: 'lane' });
  }
  const [{ recent }] = await db
    .select({ recent: sql<number>`COUNT(*)::int` })
    .from(proposals)
    .where(and(eq(proposals.authorId, author.id), gt(proposals.createdAt, sql`now() - interval '1 hour'`)));
  if (recent >= PER_HOUR) throw new RecordRefusal(429, `At most ${PER_HOUR} proposals an hour. Try again later.`);
  const before = await snapshot(db, input.kind, input.targetKind, input.targetId, input.change);
  if (before === MISSING) {
    throw new RecordRefusal(404, input.kind === 'merge' ? 'One of the two records was not found.' : NOT_FOUND[input.targetKind ?? 'company'], { field: 'targetId' });
  }
  const [row] = await db
    .insert(proposals)
    .values({
      authorId: author.id,
      tokenId,
      lane: input.lane,
      kind: input.kind,
      targetKind: input.targetKind,
      targetId: input.targetId,
      change: input.change,
      before,
      why: input.why,
      evidence: input.evidence,
    })
    .returning({ id: proposals.id });
  return (await readProposalRow(db, row.id))!;
}

export interface ProposalFilter {
  status?: ProposalStatus;
  lane?: Lane;
  kind?: ProposalKind;
  authorId?: string;
}

/** Proposals, newest first, narrowed by status, lane, kind or author. */
export async function listProposals(filter: ProposalFilter, limit: number, offset: number) {
  const conditions: SQL[] = [];
  if (filter.status) conditions.push(eq(proposals.status, filter.status));
  if (filter.lane) conditions.push(eq(proposals.lane, filter.lane));
  if (filter.kind) conditions.push(eq(proposals.kind, filter.kind));
  if (filter.authorId) conditions.push(eq(proposals.authorId, filter.authorId));
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const [{ total }] = await db.select({ total: sql<number>`COUNT(*)::int` }).from(proposals).where(where);
  const rows = await db.select(listColumns).from(proposals).where(where).orderBy(desc(proposals.createdAt), desc(proposals.id)).limit(limit).offset(offset);
  return { proposals: rows, total, limit, offset, hasMore: offset + rows.length < total };
}

/** One proposal; with `authorId`, only that author's. */
export async function oneProposal(id: string, authorId?: string) {
  const row = await readProposalRow(db, id);
  return row && (!authorId || row.authorId === authorId) ? row : null;
}

async function lockOpen(tx: Transaction, id: string): Promise<Row> {
  const [row] = await tx.select().from(proposals).where(eq(proposals.id, id)).limit(1).for('update');
  if (!row) throw new RecordRefusal(404, 'Proposal not found');
  if (row.status !== 'open') throw new RecordRefusal(409, `That proposal is ${row.status} already.`, { status: row.status });
  return row;
}

/** Run the admin's own write for a proposal, inside `tx`, as `actor`. */
async function apply(tx: Transaction, row: Row, actor: Actor): Promise<unknown> {
  const change = row.change as Body;
  const targetKind = row.targetKind as RecordKind;
  const targetId = row.targetId as string;
  switch (row.kind as ProposalKind) {
    case 'record_update':
    case 'other_name':
    case 'ladder_link':
      return changeRecord(targetKind, targetId, change, actor, tx);
    case 'merge':
      return mergeRecords(targetKind, targetId, change.into as string, actor, tx);
    case 'path_change':
      return setCareerPath(targetId, change, actor, tx);
    case 'record_add':
      if (targetKind === 'company') {
        const { company, factory } = await addCompany(change, actor, tx);
        return { ...company, factory };
      }
      return targetKind === 'career' ? addCareer(change, actor, tx) : addSkill(change, actor, tx);
    case 'factory_add':
      return addFactory(change, actor, tx);
    default:
      throw new RecordRefusal(400, 'This kind of proposal is applied by hand for now.');
  }
}

export type Approval =
  | { status: 'approved'; proposal: NonNullable<ProposalView>; result: unknown }
  | { status: 'stale'; proposal: NonNullable<ProposalView> };

/**
 * Approve a proposal as `reviewer`: in one transaction, the record is checked
 * against `before`, the admin's own write is run, and the proposal is marked
 * approved with the audit line the write made. A record that no longer stands
 * as `before` says makes it stale, and nothing is applied. With `kind`, a
 * proposal of another kind is refused (a batch is of one kind). Throws
 * RecordRefusal: 404, 409 when it is decided already, 400 for a kind applied
 * by hand, or the write's own refusal (the proposal then stays open).
 */
export async function approveProposal(id: string, reviewer: Actor, kind?: ProposalKind): Promise<Approval> {
  const outcome = await db.transaction(async (tx) => {
    const row = await lockOpen(tx, id);
    if (kind && row.kind !== kind) throw new RecordRefusal(400, `That proposal is a ${row.kind}, not a ${kind}.`, { field: 'kind' });
    if (BY_HAND.includes(row.kind as ProposalKind)) throw new RecordRefusal(400, `A ${row.kind} proposal is applied by hand for now.`);
    const now = await snapshot(tx, row.kind as ProposalKind, row.targetKind, row.targetId, row.change as Body);
    if (now === MISSING || canonical(now) !== canonical(row.before)) {
      await tx.update(proposals).set({ status: 'stale', reviewerId: reviewer.id, decidedAt: new Date() }).where(eq(proposals.id, id));
      return { status: 'stale' as const, result: null };
    }
    const [author] = await tx.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, row.authorId)).limit(1);
    const result = await apply(tx, row, { id: reviewer.id, name: reviewer.name, proposedBy: { id: author.id, name: author.name, proposal: row.id } });
    const [line] = rowsOf<{ id: string }>(await tx.execute(sql`SELECT id FROM audit_log WHERE detail ->> 'proposal' = ${row.id} ORDER BY at DESC, id DESC LIMIT 1`));
    const auditId = line?.id ?? null;
    await tx.update(proposals).set({ status: 'approved', reviewerId: reviewer.id, decidedAt: new Date(), appliedAuditId: auditId }).where(eq(proposals.id, id));
    return { status: 'approved' as const, result };
  });
  const proposal = (await readProposalRow(db, id))!;
  return outcome.status === 'approved' ? { status: 'approved', proposal, result: outcome.result } : { status: 'stale', proposal };
}

/** Reject a proposal with a reason, written to the audit log as an `agent` line under its author. Throws RecordRefusal. */
export async function rejectProposal(id: string, reasonGiven: unknown, reviewer: Actor): Promise<NonNullable<ProposalView>> {
  const reason = typeof reasonGiven === 'string' ? reasonGiven.trim() : '';
  if (!reason || reason.length > REASON_MAX) bad(`Say why it is rejected, in up to ${REASON_MAX} characters.`, 'reason');
  await db.transaction(async (tx) => {
    const row = await lockOpen(tx, id);
    await tx.update(proposals).set({ status: 'rejected', reviewerId: reviewer.id, decidedAt: new Date(), reason }).where(eq(proposals.id, id));
    const [author] = await tx.select({ name: users.name }).from(users).where(eq(users.id, row.authorId)).limit(1);
    await recordAudit(tx, {
      actor: reviewer,
      kind: 'agent',
      recordId: row.authorId,
      recordName: author?.name ?? 'Agent',
      action: 'proposal rejected',
      detail: { proposal: row.id, proposalKind: row.kind, reason },
    });
  });
  return (await readProposalRow(db, id))!;
}

/** Take back one of the author's own open proposals. Throws RecordRefusal (404 for another's). */
export async function withdrawProposal(id: string, authorId: string): Promise<NonNullable<ProposalView>> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ authorId: proposals.authorId }).from(proposals).where(eq(proposals.id, id)).limit(1).for('update');
    if (!row || row.authorId !== authorId) throw new RecordRefusal(404, 'Proposal not found');
    await lockOpen(tx, id);
    await tx.update(proposals).set({ status: 'withdrawn', decidedAt: new Date() }).where(eq(proposals.id, id));
  });
  return (await readProposalRow(db, id))!;
}
