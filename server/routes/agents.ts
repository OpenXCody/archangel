import { Router, type Response } from 'express';
import { handle } from '../lib/auth.js';
import { RecordRefusal } from '../lib/records.js';
import { isUuid } from '../lib/writes.js';
import { addAgent, addAgentToken, listAgents, revokeAgent, revokeAgentToken } from '../lib/agents.js';

/**
 * Agent accounts and their tokens (lib/agents.ts), an admin's alone: mounted
 * behind requireAdminUser at /api/admin/agents. Every write is audited as an
 * `agent` line. A token is in the answer that makes it and nowhere else.
 */

const router = Router();

router.use((req, res, next) => {
  if (req.user?.isAdmin) next();
  else res.status(403).json({ error: 'Admin access required' });
});

function answer(res: Response, error: unknown): void {
  if (error instanceof RecordRefusal) {
    res.status(error.status).json({ error: error.message, ...error.extra });
    return;
  }
  throw error;
}

// GET /api/admin/agents - every agent with its tokens (label, lanes, when made, runs out, revoked, last used).
router.get(
  '/',
  handle(async (_req, res) => {
    res.json({ agents: await listAgents() });
  })
);

// POST /api/admin/agents { name? } - a new agent account ("Claude" when no name is given). It has no token yet.
router.post(
  '/',
  handle(async (req, res) => {
    try {
      res.status(201).json(await addAgent(req.body?.name, req.user!));
    } catch (error) {
      answer(res, error);
    }
  })
);

// DELETE /api/admin/agents/:id - revoke the agent: every token of its that still works. Its account and proposals stay.
router.delete(
  '/:id',
  handle(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Agent not found' });
    try {
      res.json(await revokeAgent(req.params.id, req.user!));
    } catch (error) {
      answer(res, error);
    }
  })
);

// POST /api/admin/agents/:id/tokens { label, lanes, days? } - a new token, shown once: `token` in this answer.
router.post(
  '/:id/tokens',
  handle(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Agent not found' });
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};
    try {
      res.status(201).json(await addAgentToken(req.params.id, body, req.user!));
    } catch (error) {
      answer(res, error);
    }
  })
);

// DELETE /api/admin/agents/:id/tokens/:tokenId - revoke one token. It stops working at once.
router.delete(
  '/:id/tokens/:tokenId',
  handle(async (req, res) => {
    if (!isUuid(req.params.id) || !isUuid(req.params.tokenId)) return res.status(404).json({ error: 'Token not found' });
    try {
      const token = await revokeAgentToken(req.params.id, req.params.tokenId, req.user!);
      if (!token) return res.status(404).json({ error: 'Token not found' });
      res.json(token);
    } catch (error) {
      answer(res, error);
    }
  })
);

export default router;
