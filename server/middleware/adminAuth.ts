import type { Request, Response, NextFunction } from 'express';
import { getSessionUser, readBearerToken } from '../lib/auth.js';
import { agentMay } from '../lib/agents.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** What an agent is told for anything it may not do: what a signed-in person without the role is told. */
const REFUSED = { error: 'Admin access required' };

/**
 * There is one way to be an admin: a signed-in account with `users.is_admin`.
 * No key, no header and no setting opens a write. The first admin is made on
 * the command line (`node scripts/make-admin.mjs <email>`); after that, admins
 * make admins from Admin Tools.
 *
 * 401 signed out, 403 signed in without the role. An agent (lib/agents.ts) is
 * never an admin: it passes only for the reads of Admin Tools `agentMay` names.
 */
export function requireAdminUser(req: Request, res: Response, next: NextFunction): void {
  getSessionUser(req).then((user) => {
    if (!user) res.status(401).json({ error: 'Sign in required' });
    else if (user.isAdmin && user.kind === 'person') next();
    else if (user.kind === 'agent' && agentMay(req.method, req.originalUrl)) next();
    else res.status(403).json(REFUSED);
  }, next);
}

/** The same gate on methods that change data, so public reads stay open. */
export function requireAdminForWrites(req: Request, res: Response, next: NextFunction): void {
  if (MUTATING_METHODS.has(req.method)) {
    requireAdminUser(req, res, next);
    return;
  }
  next();
}

/**
 * Every request under /api passes here first. A request that carries an
 * agent's token (`Authorization: Bearer`) and no session is the agent's, and
 * goes on only where `agentMay` says it may: 401 for a token that is unknown,
 * revoked or has run out, 403 for anything else. A request without a token
 * costs nothing here.
 */
export function agentGate(req: Request, res: Response, next: NextFunction): void {
  if (!readBearerToken(req)) {
    next();
    return;
  }
  getSessionUser(req).then((user) => {
    if (!user) res.status(401).json({ error: 'That token is not valid, or has run out or been revoked.' });
    else if (user.kind !== 'agent' || agentMay(req.method, req.originalUrl)) next();
    else res.status(403).json(REFUSED);
  }, next);
}
