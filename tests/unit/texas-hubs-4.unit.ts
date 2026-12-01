// Texas factories employers' postings name, held under companies of their own that are the employers': the research
// file data/employers/texas-hubs-4.json held to the migration its builder generates (scripts/build-employers-sql.mjs,
// migrations/0106_texas_hubs_4.sql) and to what the research settled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { MIGRATIONS } from '../../scripts/migrate.mjs';
import { layDescriptions } from '../../scripts/build-descriptions-sql.mjs';
// @ts-expect-error a plain script, no types
import { SUBSECTORS } from '../../scripts/build-employers-sql.mjs';

const RESEARCH = 'data/employers/texas-hubs-4.json';
const MIGRATION = 'migrations/0106_texas_hubs_4.sql';

// The research files beside it when 0106 was generated; one added later is not part of 0106.
const KNOWN_AT_0106 = [
  'posting-employers',
  'texas-chemicals',
  'texas-electronics',
  'texas-food-consumer',
  'texas-hubs',
  'texas-hubs-2',
  'texas-hubs-3',
  'texas-metals-materials',
  'texas-osha-additions',
  'texas-transport-machinery',
  'us-largest-plants',
].flatMap((name) => ['--known', `data/employers/${name}.json`]);

interface Plant {
  name: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
  subsector?: string | null;
  employees?: number | null;
  status?: string | null;
  sameAs?: string;
  sources?: string[];
  coordinatesFrom?: string | null;
}
interface Company {
  name: string;
  plants: Plant[];
}
const file = JSON.parse(readFileSync(RESEARCH, 'utf8')) as { brief: string; companies: Company[] };
const plants = file.companies.flatMap((c) => c.plants.map((p) => ({ company: c.name, ...p })));

// A load's SQL as its text, its data and the names it protects (a correction laid in later can protect one more).
const loadParts = (sql: string) => {
  const at = sql.indexOf('$el_data$');
  const end = sql.lastIndexOf('$el_data$');
  const { protect, ...data } = JSON.parse(sql.slice(at + '$el_data$'.length, end)) as { protect: string[] };
  return { text: sql.slice(0, at) + sql.slice(end), data, protect };
};
const described = JSON.parse(readFileSync('data/companies/descriptions.json', 'utf8'));

test('0106 is what the builder makes of the file, with the files known when it was generated', () => {
  const out = execFileSync('node', ['scripts/build-employers-sql.mjs', ...KNOWN_AT_0106, RESEARCH], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  const run = `run: node scripts/build-employers-sql.mjs --out ${MIGRATION} ${RESEARCH}`;
  const [stored, now] = [loadParts(readFileSync(MIGRATION, 'utf8')), loadParts(out)];
  stored.data = layDescriptions(stored.data, described);
  assert.equal(stored.text, now.text, run);
  assert.deepEqual(stored.data, now.data, run);
  const protectedNow = new Set(now.protect);
  for (const name of stored.protect) assert.ok(protectedNow.has(name), `${name}: protected by 0106, and still protected`);
  const report = execFileSync('node', ['scripts/build-employers-sql.mjs', '--check', RESEARCH], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(/changed: texas-hubs-4/.test(report), false, 'no value of the file is dropped or changed by the builder');
});

test('0106 guards the companies it merges away, deletes no factory, and stands after 0105 and before the places it points at', () => {
  const sql = readFileSync(MIGRATION, 'utf8');
  assert.match(sql, /CREATE TRIGGER el_merge_guard BEFORE DELETE ON companies/);
  assert.equal(/DELETE FROM factories/i.test(sql.slice(sql.indexOf('SELECT pg_temp.el_load('))), false);
  assert.equal(MIGRATIONS.indexOf('0106_texas_hubs_4.sql'), MIGRATIONS.indexOf('0105_company_descriptions.sql') + 1);
  assert.equal(MIGRATIONS.indexOf('0107_posting_places_3.sql'), MIGRATIONS.indexOf('0106_texas_hubs_4.sql') + 1);
});

test('the file is four factories already stored under another company, each naming the row it is', () => {
  assert.equal(file.brief, 'texas-hubs-4');
  assert.deepEqual(
    plants.map((p) => `${p.company} / ${p.name} = ${p.sameAs}`),
    [
      'Coherent / Coherent Dallas = MARLOW INDUSTRIES INC',
      'Emerson / Emerson Brenham = P I COMPONENTS',
      'Emerson / Emerson Pearland = EPM - ISE MAGTECH',
      'NOV / NOV Fiber Glass Systems San Antonio = FIBER GLASS SYSTEMS',
    ],
  );
  // The places file points each employer's town at the factory the file moves to it.
  const places = JSON.parse(readFileSync('data/employers/places.json', 'utf8')).places as Record<string, unknown>[];
  for (const p of plants) {
    assert.ok(places.some((x) => x.decision === 'point' && x.company === p.company && x.plant === p.name && x.city === p.city), `${p.name} is pointed at`);
  }
});

test('every factory is placed in Texas, operating, from the Census geocoder, and cites its sources', () => {
  for (const p of plants) {
    const where = `${p.company} / ${p.name}`;
    assert.equal(p.state, 'TX', where);
    assert.equal(p.status, 'operating', where);
    assert.ok(p.latitude > 25.8 && p.latitude < 36.6 && p.longitude > -106.7 && p.longitude < -93.5, `${where}: in Texas`);
    assert.match(p.coordinatesFrom ?? '', /^U\.S\. Census Bureau geocoder/, `${where}: where its point was read`);
    assert.ok((p.sources ?? []).some((s) => s.startsWith('https://geocoding.geo.census.gov/geocoder/locations/address?')), `${where}: the Census query`);
    assert.ok(SUBSECTORS.includes(p.subsector), `${where}: one of the 21 subsectors`);
    assert.ok((p.sources ?? []).length > 0 && (p.sources ?? []).every((s) => /^https?:\/\//.test(s)), `${where}: sources`);
    assert.equal(p.employees ?? null, null, `${where}: no headcount`);
  }
});
