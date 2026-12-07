import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { app } from '../../server/app.ts';
import { concretePath, registeredRoutes } from '../../server/lib/routeList.ts';
import { agentMay, rulePath } from '../../server/lib/agents.ts';
import { BY_HAND, LANES, LANE_OF, PROPOSAL_KINDS, readProposal } from '../../server/lib/proposals.ts';
import { MIGRATIONS } from '../../scripts/migrate.mjs';

// What an agent's token reaches (server/lib/agents.ts, `agentMay`), held over every route the app registers,
// walked from its router stack: a route added later is closed to agents until the rule names it.
// tests/api/agents.sh asks each of these of the running app with a real token.

const routes = registeredRoutes(app);
const READ = new Set(['GET', 'HEAD']);

test('the router stack is walked whole', () => {
  // Enough of each kind of mount to know the walk did not stop early.
  const paths = new Set(routes.map((route) => `${route.method} ${route.path}`));
  for (const route of [
    'GET /api/health',
    'POST /api/auth/sign-in',
    'PUT /api/me/skills/:skillId',
    'GET /api/jobs/:id/applications',
    'POST /api/companies/:company/careers',
    'PUT /api/occupations/:id/path',
    'GET /api/admin/users',
    'POST /api/admin/proposals/:id/approve',
    'POST /api/admin/agents/:id/tokens',
    'POST /api/proposals',
  ]) {
    assert.ok(paths.has(route), `${route} is registered`);
  }
  assert.ok(routes.filter((route) => !READ.has(route.method)).length > 60, 'every write route is found');
});

test('every write route refuses an agent but proposing and withdrawing', () => {
  const allowed = routes.filter((route) => !READ.has(route.method) && agentMay(route.method, concretePath(route.path)));
  assert.deepEqual(
    allowed.map((route) => `${route.method} ${route.path}`).sort(),
    ['POST /api/proposals', 'POST /api/proposals/:id/withdraw']
  );
});

test('an agent reads every public read and only the admin reads it is given', () => {
  const reads = routes.filter((route) => route.method === 'GET');
  const refused = reads.filter((route) => !agentMay('GET', concretePath(route.path))).map((route) => route.path).sort();
  assert.deepEqual(refused, [
    '/api/admin/agents',
    '/api/admin/audit',
    '/api/admin/companies',
    '/api/admin/company-requests',
    '/api/admin/invites',
    '/api/admin/invites/past',
    '/api/admin/memberships',
    '/api/admin/new-industries/similar',
    '/api/admin/overview',
    '/api/admin/proposals',
    '/api/admin/proposals/:id',
    '/api/admin/users',
    '/api/auth/invite/:token',
    '/api/auth/reset/:token',
    '/api/companies/:company/roles/:roleId',
    '/api/employer',
    '/api/employer/companies',
    '/api/employer/company-requests',
    '/api/employer/supply',
    '/api/employer/talent',
    '/api/jobs/:id/applications',
    '/api/me/applications',
    '/api/me/careers/reach',
    '/api/me/experiences',
    '/api/me/goals',
    '/api/me/news',
    '/api/me/skills',
    '/api/me/skills/suggested',
  ]);
  for (const path of ['/api/admin/records/:kind', '/api/admin/records/:kind/:id', '/api/admin/quality', '/api/admin/paths', '/api/admin/plants/pairs', '/api/admin/intake/review', '/api/admin/postings/places']) {
    assert.ok(agentMay('GET', concretePath(path)), `${path} is an agent's to read`);
  }
});

test('the rule reads a path as Express matches it', () => {
  assert.equal(rulePath('/API/Admin/Users/?q=a'), '/api/admin/users');
  assert.equal(agentMay('GET', '/API/ADMIN/USERS'), false);
  assert.equal(agentMay('GET', '/api/jobs/x/applications/'), false);
  assert.equal(agentMay('GET', '/api/jobs//applications'), false);
  assert.equal(agentMay('HEAD', '/api/me'), false);
  assert.equal(agentMay('OPTIONS', '/api/companies'), false);
  assert.equal(agentMay('PUT', '/api/proposals'), false);
  assert.equal(agentMay('POST', '/api/proposals/?x=1'), true);
  assert.equal(agentMay('GET', '/api/companies?q=a'), true);
});

test('every kind of proposal is in one lane, and the database knows them all', () => {
  const migration = readFileSync('migrations/0101_agents.sql', 'utf8');
  for (const kind of PROPOSAL_KINDS) {
    assert.ok(LANES.includes(LANE_OF[kind]));
    assert.match(migration, new RegExp(`'${kind}'`));
  }
  for (const lane of LANES) assert.match(migration, new RegExp(`'${lane}'`));
  assert.deepEqual([...BY_HAND], ['factory_add', 'board_line', 'other']);
  assert.ok((MIGRATIONS as string[]).includes('0101_agents.sql'));
  assert.ok((MIGRATIONS as string[]).indexOf('0101_agents.sql') > (MIGRATIONS as string[]).indexOf('0094_career_paths_4.sql'));
});

test('a proposal is read whole or refused with the field', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const refused = (body: unknown) => {
    try {
      readProposal(body);
      return null;
    } catch (error) {
      return (error as { extra?: { field?: string } }).extra?.field ?? 'none';
    }
  };
  assert.equal(refused({ kind: 'record_update', targetKind: 'company', targetId: id, change: { name: 'A' } }), 'why');
  assert.equal(refused({ kind: 'nothing', why: 'x', change: { a: 1 } }), 'kind');
  assert.equal(refused({ kind: 'record_update', lane: 'careers', targetKind: 'company', targetId: id, change: { a: 1 }, why: 'x' }), 'lane');
  assert.equal(refused({ kind: 'other_name', targetKind: 'factory', targetId: id, change: { aliases: [] }, why: 'x' }), 'targetKind');
  assert.equal(refused({ kind: 'other_name', targetKind: 'company', targetId: id, change: { aliases: [], name: 'b' }, why: 'x' }), 'change');
  assert.equal(refused({ kind: 'merge', targetKind: 'skill', targetId: id, change: { into: id }, why: 'x' }), 'change');
  assert.equal(refused({ kind: 'record_add', targetKind: 'factory', change: { name: 'x' }, why: 'x' }), 'targetKind');
  assert.equal(refused({ kind: 'record_update', targetKind: 'company', targetId: id, change: {}, why: 'x' }), 'change');
  assert.equal(refused({ kind: 'record_update', targetKind: 'company', targetId: id, change: { name: 'A' }, why: 'x'.repeat(501) }), 'why');
  const read = readProposal({ kind: 'ladder_link', targetKind: 'career', targetId: id, change: { leadsTo: [] }, why: ' A rung postings name. ' });
  assert.equal(read.lane, 'careers');
  assert.equal(read.why, 'A rung postings name.');
});
