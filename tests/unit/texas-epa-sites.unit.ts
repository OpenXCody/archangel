// Texas factories that reported to the EPA's Toxics Release Inventory or Greenhouse Gas Reporting Program and that we
// did not list: the research file data/employers/texas-epa-sites.json held to the migration its builder generates
// (scripts/build-employers-sql.mjs, migrations/0114_texas_epa_sites.sql) and to what the research settled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { MIGRATIONS } from '../../scripts/migrate.mjs';
import { layDescriptions } from '../../scripts/build-descriptions-sql.mjs';
// @ts-expect-error a plain script, no types
import { NOT_COVERED, SUBSECTORS } from '../../scripts/build-employers-sql.mjs';

const RESEARCH = 'data/employers/texas-epa-sites.json';
const MIGRATION = 'migrations/0114_texas_epa_sites.sql';

// The research files beside it when 0114 was generated; one added later is not part of 0114.
const KNOWN_AT_0114 = [
  'posting-employers',
  'texas-chemicals',
  'texas-electronics',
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
  latitude: number;
  longitude: number;
  subsector?: string | null;
  naics?: string | null;
  employees?: number | null;
  status?: string | null;
  sources?: string[];
  coordinatesFrom?: string | null;
  registry?: string;
}
interface Company {
  name: string;
  plants: Plant[];
}
interface Aside {
  registry: string;
  why: string;
}
const file = JSON.parse(readFileSync(RESEARCH, 'utf8')) as {
  brief: string;
  companies: Company[];
  unplaced: Aside[];
  alreadyListed: Aside[];
  notFactories: Aside[];
  held: Aside[];
};
const plants = file.companies.flatMap((c) => c.plants.map((p) => ({ company: c.name, ...p })));

// A load's SQL as its text, its data and the names it protects (a correction laid in later can protect one more).
const loadParts = (sql: string) => {
  const at = sql.indexOf('$el_data$');
  const end = sql.lastIndexOf('$el_data$');
  const { protect, ...data } = JSON.parse(sql.slice(at + '$el_data$'.length, end)) as { protect: string[] };
  return { text: sql.slice(0, at) + sql.slice(end), data, protect };
};
const described = JSON.parse(readFileSync('data/companies/descriptions.json', 'utf8'));

test('0114 is what the builder makes of the file, with the files known when it was generated', () => {
  const out = execFileSync('node', ['scripts/build-employers-sql.mjs', ...KNOWN_AT_0114, RESEARCH], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  const run = `run: node scripts/build-employers-sql.mjs --out ${MIGRATION} ${RESEARCH}`;
  const [stored, now] = [loadParts(readFileSync(MIGRATION, 'utf8')), loadParts(out)];
  stored.data = layDescriptions(stored.data, described);
  assert.equal(stored.text, now.text, run);
  assert.deepEqual(stored.data, now.data, run);
  const protectedNow = new Set(now.protect);
  for (const name of stored.protect) assert.ok(protectedNow.has(name), `${name}: protected by 0114, and still protected`);
  const report = execFileSync('node', ['scripts/build-employers-sql.mjs', '--check', RESEARCH], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(/changed: texas-epa-sites/.test(report), false, 'no value of the file is dropped or changed by the builder');
});

test('0114 deletes no factory and stands after 0113', () => {
  const sql = readFileSync(MIGRATION, 'utf8');
  assert.match(sql, /CREATE TRIGGER el_merge_guard BEFORE DELETE ON companies/);
  assert.equal(/DELETE FROM factories/i.test(sql.slice(sql.indexOf('SELECT pg_temp.el_load('))), false);
  assert.ok(MIGRATIONS.indexOf('0114_texas_epa_sites.sql') > MIGRATIONS.indexOf('0113_industry_hiring.sql'));
});

test('every factory is in Texas, operating, a covered manufacturing code, placed at the point the EPA was given, and cites its registry page', () => {
  assert.equal(file.brief, 'texas-epa-sites');
  assert.ok(plants.length >= 150, `${plants.length} factories`);
  for (const p of plants) {
    const where = `${p.company} / ${p.name}`;
    assert.equal(p.state, 'TX', where);
    assert.equal(p.status, 'operating', where);
    assert.ok(p.latitude > 25.8 && p.latitude < 36.6 && p.longitude > -106.7 && p.longitude < -93.5, `${where}: in Texas`);
    assert.match(p.naics ?? '', /^3[1-3]\d{4}$/, `${where}: a manufacturing code`);
    assert.equal(NOT_COVERED.some((code: string) => (p.naics ?? '').startsWith(code)), false, `${where}: not construction materials`);
    assert.ok(SUBSECTORS.includes(p.subsector), `${where}: one of the 21 subsectors`);
    assert.match(p.coordinatesFrom ?? '', /^EPA (Toxics Release Inventory|Greenhouse Gas Reporting Program), reporting year 20(23|24)/, `${where}: where its point was read`);
    assert.ok((p.sources ?? []).includes(`https://echo.epa.gov/detailed-facility-report?fid=${p.registry}`), `${where}: its registry page`);
    assert.equal(p.employees ?? null, null, `${where}: no headcount`);
  }
});

test('a registry id is in the file once, as a factory or set aside with why', () => {
  const ids = [...plants.map((p) => p.registry), ...[file.unplaced, file.alreadyListed, file.notFactories, file.held].flat().map((x) => x.registry)];
  for (const id of ids) assert.match(id ?? '', /^1100\d{8}$/);
  assert.equal(new Set(ids).size, ids.length, 'no registry id twice');
  for (const x of [file.unplaced, file.alreadyListed, file.notFactories, file.held].flat()) assert.ok(x.why.length > 20, `${x.registry}: why`);
});
