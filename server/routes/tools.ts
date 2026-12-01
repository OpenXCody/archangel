import { Router, Request, Response } from 'express';
import { pageLimit } from '../lib/paging.js';
import { searchTools, toolPage } from '../lib/tools.js';
import { handle } from '../lib/auth.js';

/**
 * Tools: the product lines a skill is run on (server/lib/tools.ts). Public
 * reads; a tool is corrected on its skill's record (routes/skills.ts).
 */
const router = Router();

// GET /api/tools?search=&limit= - Tools by name or another name, the closest
// first, each with its company or its maker's name. Without `search`, none.
router.get('/', handle(async (req: Request, res: Response) => {
  const search = typeof req.query.search === 'string' ? req.query.search : '';
  res.json({ tools: await searchTools(search, pageLimit(req.query.limit, 20, 50)) });
}));

// GET /api/tools/:id - One tool by its id or slug: its kind, its company
// (`company { id, name, slug, domain }`, else its maker's name as `companyAs`),
// its skills with their level and group, how many open jobs name it
// (`openJobCount`) and the newest twelve (`jobs`, job rows), the companies
// whose open jobs name it (`companies`, each with `openJobs`, in the one
// order of companies) and the careers whose open jobs name it (`careers`,
// each with `openJobs`, the most first).
router.get('/:id', handle(async (req: Request, res: Response) => {
  const id = String(req.params.id).slice(0, 120);
  const page = await toolPage(id);
  if (!page) {
    res.status(404).json({ error: 'Tool not found' });
    return;
  }
  res.json(page);
}));

export default router;
