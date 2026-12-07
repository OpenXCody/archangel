// Your company (/employer): the workspace's address and the words of its rows
// (client/src/lib/yourCompany.ts), and the page's name: "Your company"
// wherever it said "Your jobs". (The skills a company's roles lay over the
// wheel, placesOf, are held in atlas-wheel.unit.ts.)
// `npm run test:unit`. No browser, no database.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { EmployerFactory } from '../../client/src/lib/employer';
import { ownRoleTitle } from '../../shared/versions.ts';
import { MIGRATIONS } from '../../scripts/migrate.mjs';
import {
  COMPANY_VIEWS,
  COMPANY_VIEW_LABEL,
  companyAt,
  factoriesInOrder,
  factoryRoles,
  factoryRow,
  readCompanyView,
  ownRoleEditorHref,
  roleEditorHref,
  roleHref,
  roleKey,
  roleLine,
  rolesHref,
  yourCompanyHref,
} from '../../client/src/lib/yourCompany';

// --- The address --------------------------------------------------------------------

test('five views, in the row\'s order: Jobs, Roles, Factories, Talent, Supply', () => {
  assert.deepEqual([...COMPANY_VIEWS], ['jobs', 'roles', 'factories', 'talent', 'supply']);
  assert.deepEqual(
    COMPANY_VIEWS.map((view) => COMPANY_VIEW_LABEL[view]),
    ['Jobs', 'Roles', 'Factories', 'Talent', 'Supply']
  );
  assert.equal(readCompanyView('talent'), 'talent');
  assert.equal(readCompanyView('supply'), 'supply');
});

test('the view is read from the address; Jobs for none and for a word that is no view', () => {
  assert.equal(readCompanyView('roles'), 'roles');
  assert.equal(readCompanyView('factories'), 'factories');
  assert.equal(readCompanyView('jobs'), 'jobs');
  assert.equal(readCompanyView(null), 'jobs');
  assert.equal(readCompanyView(undefined), 'jobs');
  assert.equal(readCompanyView(''), 'jobs');
  assert.equal(readCompanyView('careers'), 'jobs');
  assert.equal(readCompanyView('Roles'), 'jobs');
});

test('the address writes only what is not the page as it opens', () => {
  assert.equal(yourCompanyHref(), '/employer');
  assert.equal(yourCompanyHref({ view: 'jobs' }), '/employer');
  assert.equal(yourCompanyHref({ view: 'roles' }), '/employer?view=roles');
  assert.equal(yourCompanyHref({ view: 'factories' }), '/employer?view=factories');
  assert.equal(yourCompanyHref({ company: 'boeing' }), '/employer?company=boeing');
  assert.equal(yourCompanyHref({ company: 'boeing', view: 'jobs' }), '/employer?company=boeing');
  assert.equal(yourCompanyHref({ company: 'boeing', view: 'roles' }), '/employer?company=boeing&view=roles');
  assert.equal(yourCompanyHref({ company: null, view: 'factories' }), '/employer?view=factories');
  // Posting a job is the same page taken over, at the company it was opened from.
  assert.equal(yourCompanyHref({ post: true }), '/employer?post=1');
  assert.equal(yourCompanyHref({ post: true, company: 'boeing' }), '/employer?post=1&company=boeing');
});

test("a role's row opens its editor, and the editor goes back to the company's roles", () => {
  assert.equal(roleEditorHref('company-id', 'career-id'), '/employer?company=company-id&career=career-id');
  // A version opens by its career; the company's own role, which has none, by its own id.
  assert.equal(ownRoleEditorHref('company-id', 'role-id'), '/employer?company=company-id&role=role-id');
  assert.equal(roleHref('company-id', { id: 'role-id', occupation: { id: 'career-id', title: 'Welder' } }), '/employer?company=company-id&career=career-id');
  assert.equal(roleHref('company-id', { id: 'role-id', occupation: null }), '/employer?company=company-id&role=role-id');
  assert.equal(roleKey({ id: 'role-id', occupation: { id: 'career-id', title: 'Welder' } }), 'career-id');
  assert.equal(roleKey({ id: 'role-id', occupation: null }), 'role-id');
  assert.equal(rolesHref('company-id'), '/employer?company=company-id&view=roles');
  assert.equal(rolesHref('boeing'), '/employer?company=boeing&view=roles');
});

test('a company is named in the address by its id or its slug, among the person\'s own only', () => {
  const mine = [
    { companyId: '11111111-1111-4111-8111-111111111111', slug: 'adm' },
    { companyId: '22222222-2222-4222-8222-222222222222', slug: null },
    { companyId: '33333333-3333-4333-8333-333333333333' },
  ];
  assert.equal(companyAt(mine, 'adm'), mine[0]);
  assert.equal(companyAt(mine, 'ADM'), mine[0]);
  assert.equal(companyAt(mine, ' adm '), mine[0]);
  assert.equal(companyAt(mine, '22222222-2222-4222-8222-222222222222'), mine[1]);
  assert.equal(companyAt(mine, '33333333-3333-4333-8333-333333333333'), mine[2]);
  // Another's company, a word that is none, and nothing at all.
  assert.equal(companyAt(mine, 'boeing'), null);
  assert.equal(companyAt(mine, ''), null);
  assert.equal(companyAt(mine, null), null);
  assert.equal(companyAt([], 'adm'), null);
});

// --- A role's line ------------------------------------------------------------------

test("a role's line counts its skills, and says how it differs from the standard only where it does", () => {
  // The standard as it stands.
  assert.equal(roleLine({ standard: 26, used: 26, own: 0 }), '26 skills');
  assert.equal(roleLine({ standard: 1, used: 1, own: 0 }), '1 skill');
  // Some of the standard left out.
  assert.equal(roleLine({ standard: 26, used: 25, own: 0 }), "25 skills · 25 of the standard's 26");
  // The whole standard and more.
  assert.equal(roleLine({ standard: 24, used: 24, own: 1 }), "25 skills · all 24 of the standard · 1 of your own");
  // Both.
  assert.equal(roleLine({ standard: 26, used: 24, own: 2 }), "26 skills · 24 of the standard's 26 · 2 of your own");
  // A career with no path, given skills of the company's own: only the count.
  assert.equal(roleLine({ standard: 0, used: 0, own: 3 }), '3 skills');
  // The company's own role (no career behind it) says so, and has no standard to be measured against.
  assert.equal(roleLine({ standard: 0, used: 0, own: 12, occupation: null }), '12 skills · your own role');
  assert.equal(roleLine({ standard: 0, used: 0, own: 1, occupation: null }), '1 skill · your own role');
  assert.equal(roleLine({ standard: 0, used: 0, own: 0, occupation: null }), 'No skills · your own role');
  // A version not yet published is a draft, and says so first.
  assert.equal(roleLine({ standard: 26, used: 24, own: 2, published: false }), "Draft · 26 skills · 24 of the standard's 26 · 2 of your own");
  assert.equal(roleLine({ standard: 26, used: 26, own: 0, published: true }), '26 skills');
  // Nothing at all is said so, never "0 skills".
  assert.equal(roleLine({ standard: 0, used: 0, own: 0 }), 'No skills');
  assert.equal(roleLine({ standard: 12, used: 0, own: 0 }), 'No skills');
  // A thousand is written as one.
  assert.equal(roleLine({ standard: 1200, used: 1200, own: 0 }), '1,200 skills');
});

test('no line of a role says a word about what a tap would do', () => {
  for (const role of [
    { standard: 26, used: 26, own: 0 },
    { standard: 26, used: 24, own: 2 },
    { standard: 0, used: 0, own: 0 },
  ]) {
    assert.doesNotMatch(roleLine(role), /\b(edit|open|tap|click|change|view|see)\b/i);
  }
});

// --- A factory's row ----------------------------------------------------------------

const factory = (extra: Partial<EmployerFactory>): EmployerFactory => ({ id: 'f', companyId: 'c', name: 'ADM Decatur', city: 'Decatur', state: 'IL', ...extra });

test("a factory's row is its own name beside the company's, then its town, people and open jobs", () => {
  // A name that says only the company and the town is the town; the line does not say the town again.
  assert.deepEqual(factoryRow(factory({}), 'ADM'), { name: 'Decatur, IL', line: null });
  assert.deepEqual(factoryRow(factory({ workforceSize: 4000, openJobs: 2 }), 'ADM'), { name: 'Decatur, IL', line: '4,000 people · 2 open jobs' });
  // A name of its own leads, and the town follows.
  assert.deepEqual(factoryRow(factory({ name: 'ADM Lubbock Oilseeds', city: 'Lubbock', state: 'TX', workforceSize: 120 }), 'ADM'), {
    name: 'Lubbock Oilseeds',
    line: 'Lubbock, TX · 120 people',
  });
  // One is one; nought and unknown are not said.
  assert.deepEqual(factoryRow(factory({ name: 'ADM Lubbock Oilseeds', city: 'Lubbock', state: 'TX', workforceSize: 1, openJobs: 1 }), 'ADM').line, 'Lubbock, TX · 1 person · 1 open job');
  assert.deepEqual(factoryRow(factory({ workforceSize: 0, openJobs: 0 }), 'ADM').line, null);
  assert.deepEqual(factoryRow(factory({ workforceSize: null }), 'ADM').line, null);
  // No row is left without a name.
  assert.equal(factoryRow(factory({ name: 'ADM', city: null, state: null }), 'ADM').name, 'ADM');
});

test("a company's factories open on most people first, a headcount not known last, then by name", () => {
  const list = [
    factory({ id: '1', name: 'ADM Clinton', city: 'Clinton', state: 'IA' }),
    factory({ id: '2', name: 'ADM Decatur', city: 'Decatur', state: 'IL', workforceSize: 4000 }),
    factory({ id: '3', name: 'ADM Lubbock Oilseeds', city: 'Lubbock', state: 'TX', workforceSize: 120 }),
    factory({ id: '4', name: 'ADM Cedar Rapids', city: 'Cedar Rapids', state: 'IA' }),
  ];
  assert.deepEqual(
    factoriesInOrder(list, 'ADM').map((each) => each.id),
    ['2', '3', '4', '1']
  );
  // The list given is left as it was.
  assert.deepEqual(
    list.map((each) => each.id),
    ['1', '2', '3', '4']
  );
});

// --- The page's name ----------------------------------------------------------------

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sources(full, out);
    else if (/\.(ts|tsx|html|css|webmanifest)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test('the page is "Your company" wherever it is named: nothing in the app says "Your jobs"', () => {
  const found: string[] = [];
  for (const file of [...sources('client/src'), ...sources('server'), ...sources('shared'), 'client/index.html']) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, n) => {
      if (/your jobs/i.test(line)) found.push(`${file}:${n + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, []);
});

test("in the workspace a company's version of a career is a role: no screen of it says version or career for one", () => {
  // The words a person reads in the Roles view: its headings, its button, its field's label and its caption.
  const view = readFileSync('client/src/components/workspace/RolesView.tsx', 'utf8');
  assert.match(view, /title="Roles"/);
  assert.match(view, /Add a role/);
  assert.doesNotMatch(view, /Add a career|careers here|version of/i);
});

// --- A company's own role ------------------------------------------------------------------------

test("an own role's name is kept with its spaces closed up, and is 2 to 80 characters", () => {
  assert.equal(ownRoleTitle('  Design   Architect '), 'Design Architect');
  assert.equal(ownRoleTitle('QA'), 'QA');
  assert.equal(ownRoleTitle('x'), null);
  assert.equal(ownRoleTitle('   '), null);
  assert.equal(ownRoleTitle('a'.repeat(80)), 'a'.repeat(80));
  assert.equal(ownRoleTitle('a'.repeat(81)), null);
  assert.equal(ownRoleTitle(42), null);
  assert.equal(ownRoleTitle(null), null);
});

test('migration 0123 lets a role have no career and a name of its own, one or the other, and is in the runner', () => {
  const sql = readFileSync('migrations/0123_own_roles.sql', 'utf8');
  assert.match(sql, /ALTER COLUMN occupation_id DROP NOT NULL/);
  assert.match(sql, /\(occupation_id IS NOT NULL AND title IS NULL\)/);
  assert.match(sql, /\(occupation_id IS NULL AND title IS NOT NULL AND title = btrim\(title\) AND char_length\(title\) BETWEEN 2 AND 80\)/);
  assert.match(sql, /ON company_careers \(company_id, lower\(title\)\) WHERE occupation_id IS NULL/);
  assert.ok((MIGRATIONS as string[]).includes('0123_own_roles.sql'));
});

test("a factory's roles, under its row: each role with how many people the factory needs in it, where said", () => {
  const roles = [
    { title: 'Welder', factories: [{ factoryId: 'a', people: 12 }, { factoryId: 'b', people: null }] },
    { title: 'Design Architect', factories: [{ factoryId: 'a', people: 1200 }] },
    { title: 'Millwright', factories: [] },
  ];
  assert.equal(factoryRoles('a', roles), 'Welder 12 · Design Architect 1,200');
  assert.equal(factoryRoles('b', roles), 'Welder');
  assert.equal(factoryRoles('c', roles), '');
});
