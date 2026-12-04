// The American Housing Corporation and its Austin factory, added at the owner's request: the research file
// data/employers/american-housing.json held to the migration its builder generates (scripts/build-employers-sql.mjs,
// migrations/0116_american_housing.sql), to its board's line and to what the research settled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { MIGRATIONS } from '../../scripts/migrate.mjs';
import { layDescriptions } from '../../scripts/build-descriptions-sql.mjs';
import { factoryTags } from '../../shared/tags.js';
// @ts-expect-error a plain script, no types
import { SUBSECTORS } from '../../scripts/build-employers-sql.mjs';
// @ts-expect-error a plain script, no types
import { FORBIDDEN } from '../../scripts/build-points-sql.mjs';

const RESEARCH = 'data/employers/american-housing.json';
const MIGRATION = 'migrations/0116_american_housing.sql';

// The research files beside it when 0116 was generated; one added later is not part of 0116.
const KNOWN_AT_0116 = [
  'posting-employers',
  'texas-chemicals',
  'texas-electronics',
  'texas-epa-sites',
  'texas-food-consumer',
  'texas-hubs',
  'texas-hubs-2',
  'texas-hubs-3',
  'texas-hubs-4',
  'texas-metals-materials',
  'texas-osha-additions',
  'texas-transport-machinery',
  'textron-divisions',
  'us-largest-plants',
].flatMap((name) => ['--known', `data/employers/${name}.json`]);

interface Plant {
  name: string;
  city: string;
  state: string;
  address: string;
  latitude: number;
  longitude: number;
  subsector: string;
  naics: string | null;
  employees: number | null;
  opened: number | null;
  status: string;
  sources: string[];
  coordinatesFrom: string;
}
interface Company {
  name: string;
  domain: string | null;
  description: string | null;
  plants: Plant[];
}
const file = JSON.parse(readFileSync(RESEARCH, 'utf8')) as { brief: string; companies: Company[] };

// A load's SQL as its text, its data and the names it protects (a correction laid in later can protect one more).
const loadParts = (sql: string) => {
  const at = sql.indexOf('$el_data$');
  const end = sql.lastIndexOf('$el_data$');
  const { protect, ...data } = JSON.parse(sql.slice(at + '$el_data$'.length, end)) as { protect: string[] };
  return { text: sql.slice(0, at) + sql.slice(end), data, protect };
};
const described = JSON.parse(readFileSync('data/companies/descriptions.json', 'utf8'));

test('0116 is what the builder makes of the file, with the files known when it was generated', () => {
  const out = execFileSync('node', ['scripts/build-employers-sql.mjs', ...KNOWN_AT_0116, RESEARCH], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  const run = `run: node scripts/build-employers-sql.mjs --out ${MIGRATION} ${RESEARCH}`;
  const [stored, now] = [loadParts(readFileSync(MIGRATION, 'utf8')), loadParts(out)];
  stored.data = layDescriptions(stored.data, described);
  assert.equal(stored.text, now.text, run);
  assert.deepEqual(stored.data, now.data, run);
  const protectedNow = new Set(now.protect);
  for (const name of stored.protect) assert.ok(protectedNow.has(name), `${name}: protected by 0116, and still protected`);
  const report = execFileSync('node', ['scripts/build-employers-sql.mjs', '--check', RESEARCH], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(/changed: american-housing/.test(report), false, 'no value of the file is dropped or changed by the builder');
});

test('0116 deletes no factory and stands last after 0115', () => {
  const sql = readFileSync(MIGRATION, 'utf8');
  assert.equal(/DELETE FROM factories/i.test(sql.slice(sql.indexOf('SELECT pg_temp.el_load('))), false);
  assert.ok(MIGRATIONS.indexOf('0116_american_housing.sql') > MIGRATIONS.indexOf('0115_freeport_corrections.sql'));
});

test('the file is one company with a profile and its one Austin factory, with nothing unsourced', () => {
  assert.equal(file.brief, 'american-housing');
  assert.equal(file.companies.length, 1);
  const [company] = file.companies;
  assert.equal(company.name, 'American Housing');
  assert.equal(company.domain, 'americanhousing.com');
  assert.ok(company.description);
  assert.equal(company.plants.length, 1);
  const [plant] = company.plants;
  assert.equal(`${plant.name}: ${plant.address}, ${plant.city}, ${plant.state}`, 'American Housing Austin: 4422 Supply Ct, Austin, TX');
  assert.equal(plant.status, 'operating');
  assert.equal(plant.opened, 2025);
  assert.ok(SUBSECTORS.includes(plant.subsector));
  // No filing gives the site a code and no source a headcount: neither is written.
  assert.equal(plant.naics, null);
  assert.equal(plant.employees, null);
  assert.match(plant.coordinatesFrom, /^the City of Austin's address points/);
  assert.equal([...plant.sources, plant.coordinatesFrom].some((s) => FORBIDDEN.test(s)), false);
  assert.deepEqual(factoryTags({ naics: plant.naics, subsector: plant.subsector, companyName: company.name }).map((t) => t.tag), ['materials']);
});

test('its careers board is read, in Texas, and says where a posting that says only Austin is', () => {
  const boards = JSON.parse(readFileSync('data/employers/boards.json', 'utf8')) as { employers: { slug: string; company: string; system: string; board: string; sites?: Record<string, string> }[] };
  const line = boards.employers.find((e) => e.slug === 'american-housing');
  assert.ok(line);
  assert.deepEqual([line.company, line.system, line.board], ['American Housing', 'ashby', 'american-housing']);
  assert.deepEqual(line.sites, { Austin: 'Austin, TX' });
});
