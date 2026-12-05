import { Router, Request, Response } from 'express';
import { handle } from '../lib/auth.js';
import { listNewIndustries } from '../lib/newIndustries.js';

const router = Router();

// GET /api/new-industries - Every new industry (a label an admin gave a company by hand, migration 0120) with its
// slug, its name and how many companies carry it, the most carried first. Explore's Industries view, the Companies
// list's filter and the address of that list (`?industry=<slug>`) read it. A label is set on a company's record:
// PUT /api/companies/:id { newIndustries }.
router.get('/', handle(async (_req: Request, res: Response) => {
  res.json({ newIndustries: await listNewIndustries() });
}));

export default router;
