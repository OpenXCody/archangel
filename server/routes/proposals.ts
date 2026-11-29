import { Router, type Request, type Response } from 'express';
import { handle, requireUser } from '../lib/auth.js';
import { RecordRefusal } from '../lib/records.js';
import { pageLimit, pageOffset } from '../lib/paging.js';
import { isUuid } from '../lib/writes.js';
import {
  approveProposal,
  isLane,
  isProposalKind,
  isProposalStatus,
  listProposals,
  oneProposal,
  propose,
  rejectProposal,
  withdrawProposal,
  type ProposalFilter,
} from '../lib/proposals.js';

/**
 * Proposals (lib/proposals.ts). `/api/proposals` is where an agent proposes
 * and reads back its own; an admin may propose there too. `/api/admin/proposals`
 * is an admin's: the list, approve, reject, and a batch approve of one kind.
 */

function answer(res: Response, error: unknown): void {
  if (error instanceof RecordRefusal) {
    res.status(error.status).json({ error: error.message, ...error.extra });
    return;
  }
  throw error;
}

function filterOf(req: Request): ProposalFilter | string {
  const { status, lane, kind } = req.query;
  if (status !== undefined && !isProposalStatus(status)) return 'status is open, approved, rejected, stale or withdrawn.';
  if (lane !== undefined && !isLane(lane)) return 'lane is records, careers, factories, postings or other.';
  if (kind !== undefined && !isProposalKind(kind)) return 'That is not a kind of proposal.';
  return { status: status as ProposalFilter['status'], lane: lane as ProposalFilter['lane'], kind: kind as ProposalFilter['kind'] };
}

// ---------------------------------------------------------------------------
// /api/proposals: an agent's, or an admin's
// ---------------------------------------------------------------------------

export const proposalsRouter = Router();
proposalsRouter.use(requireUser);
proposalsRouter.use((req, res, next) => {
  // An agent proposes in the lanes its token was given; a person proposes only as an admin.
  if (req.user!.kind === 'agent' || req.user!.isAdmin) next();
  else res.status(403).json({ error: 'Admin access required' });
});

// POST /api/proposals { kind, lane?, targetKind?, targetId?, change, why, evidence? } - propose a change.
// 201 with the proposal; 403 for a lane the token was not given.
proposalsRouter.post(
  '/',
  handle(async (req, res) => {
    try {
      const agent = req.user!.kind === 'agent';
      const made = await propose(req.body, req.user!, agent ? (req.agentToken?.id ?? null) : null, agent ? (req.agentToken?.lanes ?? []) : null);
      res.status(201).json(made);
    } catch (error) {
      answer(res, error);
    }
  })
);

// GET /api/proposals?status=&lane=&kind=&limit=&offset= - the author's own proposals, newest first.
proposalsRouter.get(
  '/',
  handle(async (req, res) => {
    const filter = filterOf(req);
    if (typeof filter === 'string') return res.status(400).json({ error: filter });
    res.json(await listProposals({ ...filter, authorId: req.user!.id }, pageLimit(req.query.limit, 50, 200), pageOffset(req.query.offset)));
  })
);

// GET /api/proposals/:id - one of the author's own.
proposalsRouter.get(
  '/:id',
  handle(async (req, res) => {
    const row = isUuid(req.params.id) ? await oneProposal(req.params.id, req.user!.id) : null;
    if (!row) return res.status(404).json({ error: 'Proposal not found' });
    res.json(row);
  })
);

// POST /api/proposals/:id/withdraw - take back one of the author's own open proposals.
proposalsRouter.post(
  '/:id/withdraw',
  handle(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Proposal not found' });
    try {
      res.json(await withdrawProposal(req.params.id, req.user!.id));
    } catch (error) {
      answer(res, error);
    }
  })
);

// ---------------------------------------------------------------------------
// /api/admin/proposals: an admin's (mounted behind requireAdminUser)
// ---------------------------------------------------------------------------

export const adminProposalsRouter = Router();
// The admin gate lets an agent through to the reads it may make; none of these is one.
adminProposalsRouter.use((req, res, next) => {
  if (req.user?.isAdmin) next();
  else res.status(403).json({ error: 'Admin access required' });
});

const BATCH_MAX = 100;

// GET /api/admin/proposals?status=&lane=&kind=&limit=&offset= - every proposal, newest first.
adminProposalsRouter.get(
  '/',
  handle(async (req, res) => {
    const filter = filterOf(req);
    if (typeof filter === 'string') return res.status(400).json({ error: filter });
    res.json(await listProposals(filter, pageLimit(req.query.limit, 50, 200), pageOffset(req.query.offset)));
  })
);

// POST /api/admin/proposals/approve { kind, ids } - approve proposals of one kind, each in its own
// transaction, in the order given. Each id answers `approved`, `stale` or `refused` (with the refusal).
adminProposalsRouter.post(
  '/approve',
  handle(async (req, res) => {
    const { kind, ids } = req.body ?? {};
    if (!isProposalKind(kind)) return res.status(400).json({ error: 'A batch is of one kind: name it.', field: 'kind' });
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > BATCH_MAX || !ids.every(isUuid)) {
      return res.status(400).json({ error: `ids is a list of 1 to ${BATCH_MAX} proposals.`, field: 'ids' });
    }
    const results: { id: string; status: 'approved' | 'stale' | 'refused'; code?: number; error?: string }[] = [];
    for (const id of [...new Set(ids as string[])]) {
      try {
        const outcome = await approveProposal(id, req.user!, kind);
        results.push({ id, status: outcome.status });
      } catch (error) {
        if (!(error instanceof RecordRefusal)) throw error;
        results.push({ id, status: 'refused', code: error.status, error: error.message });
      }
    }
    res.json({ results, approved: results.filter((row) => row.status === 'approved').length });
  })
);

// GET /api/admin/proposals/:id - one proposal.
adminProposalsRouter.get(
  '/:id',
  handle(async (req, res) => {
    const row = isUuid(req.params.id) ? await oneProposal(req.params.id) : null;
    if (!row) return res.status(404).json({ error: 'Proposal not found' });
    res.json(row);
  })
);

// POST /api/admin/proposals/:id/approve - apply it as the admin's own write, in one transaction.
// 409 with the proposal when the record no longer stands as it did (it is then stale).
adminProposalsRouter.post(
  '/:id/approve',
  handle(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Proposal not found' });
    try {
      const outcome = await approveProposal(req.params.id, req.user!);
      if (outcome.status === 'stale') {
        return res.status(409).json({ error: 'The record has changed since this was proposed. Nothing was applied.', proposal: outcome.proposal });
      }
      res.json(outcome);
    } catch (error) {
      answer(res, error);
    }
  })
);

// POST /api/admin/proposals/:id/reject { reason } - turn it down, saying why.
adminProposalsRouter.post(
  '/:id/reject',
  handle(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Proposal not found' });
    try {
      res.json(await rejectProposal(req.params.id, req.body?.reason, req.user!));
    } catch (error) {
      answer(res, error);
    }
  })
);
