import { Router, type NextFunction, type Request, type Response } from 'express';
import { db } from '../db/index.js';
import { canManageCompany, getSessionUser } from '../lib/auth.js';
import { answerRefusal } from '../lib/records.js';
import { addOwnRole, changeOwnRole, readOwnRole, removeOwnRole } from '../lib/versions.js';
import { uuidParam } from '../middleware/validateUuid.js';
import { companyOf, findCompanyOfAddress } from './versions.js';

/**
 * A company's own roles: roles it hires for that are no career of the catalogue (migration 0123), under the company:
 *
 *   POST   /api/companies/:company/roles           { title }: add one, with no skills yet
 *   GET    /api/companies/:company/roles/:roleId   one as a path ready to draw
 *   PUT    /api/companies/:company/roles/:roleId   { title?, skills?, tools? }: its name, every skill on it, its tools
 *   DELETE /api/companies/:company/roles/:roleId
 *
 * Seen in Your company alone: every request, a read included, takes one of the company's active members or an admin
 * (`canManageCompany`): 401 signed out, 403 otherwise. A company's roles are listed with its versions on
 * GET /api/employer. Mounted ahead of /api/companies; never cached.
 */
const router = Router({ mergeParams: true });
router.param('roleId', uuidParam);
router.use(findCompanyOfAddress);
// A company's own roles are its people's alone, to read as to change: 401 signed out, 403 otherwise.
router.use((req: Request, res: Response, next: NextFunction) => {
  getSessionUser(req)
    .then(async (user) => {
      if (!user) res.status(401).json({ error: 'Sign in required' });
      else if (!(await canManageCompany(user, companyOf(res)))) res.status(403).json({ error: "A company's own roles are for its own people." });
      else next();
    }, next)
    .catch(next);
});

router.get('/:roleId', async (req: Request, res: Response) => {
  try {
    const role = await readOwnRole(db, companyOf(res), req.params.roleId);
    if (!role) {
      res.status(404).json({ error: 'This company has no such role.' });
      return;
    }
    res.json(role);
  } catch (error) {
    answerRefusal(res, error, 'own role');
  }
});

router.post('/', async (req: Request, res: Response) => {
  try {
    res.status(201).json(await addOwnRole(req.user!, companyOf(res), req.body?.title));
  } catch (error) {
    answerRefusal(res, error, 'own role');
  }
});

router.put('/:roleId', async (req: Request, res: Response) => {
  try {
    res.json(await changeOwnRole(req.user!, companyOf(res), req.params.roleId, req.body));
  } catch (error) {
    answerRefusal(res, error, 'own role');
  }
});

router.delete('/:roleId', async (req: Request, res: Response) => {
  try {
    const gone = await removeOwnRole(req.user!, companyOf(res), req.params.roleId);
    if (!gone) {
      res.status(404).json({ error: 'This company has no such role.' });
      return;
    }
    res.json({ ok: true, title: gone.title });
  } catch (error) {
    answerRefusal(res, error, 'own role');
  }
});

export default router;
