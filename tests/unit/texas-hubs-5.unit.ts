// Texas factories employers' postings name that our data did not hold, or held under another company: the research
// file data/employers/texas-hubs-5.json held to the migration its builder generates (scripts/build-employers-sql.mjs,
// migrations/0118_texas_hubs_5.sql) and to what the research settled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { MIGRATIONS } from '../../scripts/migrate.mjs';
import { layDescriptions } from '../../scripts/build-descriptions-sql.mjs';
// @ts-expect-error a plain script, no types
import { SUBSECTORS } from '../../scripts/build-employers-sql.mjs';

const RESEARCH = 'data/employers/texas-hubs-5.json';
const MIGRATION = 'migrations/0118_texas_hubs_5.sql';

// The research files beside it when 0118 was generated; one added later is not part of 0118.
const KNOWN_AT_0118 = [
  'american-housing',
  'american-housing-2',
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

test('0118 is what the builder makes of the file, with the files known when it was generated', () => {
  const out = execFileSync('node', ['scripts/build-employers-sql.mjs', ...KNOWN_AT_0118, RESEARCH], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  const run = `run: node scripts/build-employers-sql.mjs --out ${MIGRATION} ${RESEARCH}`;
  const [stored, now] = [loadParts(readFileSync(MIGRATION, 'utf8')), loadParts(out)];
  stored.data = layDescriptions(stored.data, described);
  assert.equal(stored.text, now.text, run);
  assert.deepEqual(stored.data, now.data, run);
  const protectedNow = new Set(now.protect);
  for (const name of stored.protect) assert.ok(protectedNow.has(name), `${name}: protected by 0118, and still protected`);
  const report = execFileSync('node', ['scripts/build-employers-sql.mjs', '--check', RESEARCH], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(/changed: texas-hubs-5/.test(report), false, 'no value of the file is dropped or changed by the builder');
});

test('0118 guards the companies it merges away, deletes no factory, and stands after 0117 and before the places it points at', () => {
  const sql = readFileSync(MIGRATION, 'utf8');
  assert.match(sql, /CREATE TRIGGER el_merge_guard BEFORE DELETE ON companies/);
  assert.equal(/DELETE FROM factories/i.test(sql.slice(sql.indexOf('SELECT pg_temp.el_load('))), false);
  assert.equal(MIGRATIONS.indexOf('0118_texas_hubs_5.sql'), MIGRATIONS.indexOf('0117_american_housing_2.sql') + 1);
  assert.equal(MIGRATIONS.indexOf('0119_posting_places_4.sql'), MIGRATIONS.indexOf('0118_texas_hubs_5.sql') + 1);
});

test('the file is fourteen factories, three of them rows we held under another company', () => {
  assert.equal(file.brief, 'texas-hubs-5');
  assert.deepEqual(
    plants.map((p) => `${p.company} / ${p.name}${p.sameAs ? ` = ${p.sameAs}` : ''}`),
    [
      'Builders FirstSource / Builders FirstSource El Paso',
      'Builders FirstSource / Builders FirstSource Fort Worth',
      'Celestica / Celestica Fort Worth',
      'International Paper / International Paper Grand Prairie Container',
      'International Paper / International Paper Waxahachie Sheet Feeder',
      'Ranch Hand / Ranch Hand Seguin',
      'Lubrizol / Lubrizol Lewisville',
      'NOV / NOV Marble Falls',
      'Oldcastle BuildingEnvelope / Oldcastle BuildingEnvelope Houston',
      'Oldcastle BuildingEnvelope / US Aluminum Waxahachie = UNITED STATES ALUMINUM',
      'Oldcastle BuildingEnvelope / Oldcastle BuildingEnvelope Grand Prairie = OLDCASTLE BUILDINGENVELOPE',
      'Owens Corning / Owens Corning Houston = OWENS CORNING',
      'Masonite / Masonite Mesquite',
      'T1 Energy / G2_Austin',
    ],
  );
  assert.deepEqual(
    plants.filter((p) => p.status === 'under construction').map((p) => p.name),
    ['Celestica Fort Worth', 'Ranch Hand Seguin', 'G2_Austin'],
  );
});

test('each employer\'s town is pointed at its factory, or its board reaches the company that holds it', () => {
  const places = JSON.parse(readFileSync('data/employers/places.json', 'utf8')).places as Record<string, unknown>[];
  const boards = JSON.parse(readFileSync('data/employers/boards.json', 'utf8')).employers as { employer: string; company: string; also?: string[] }[];
  const reached = new Set(['Ranch Hand Seguin', 'Masonite Mesquite']);
  for (const p of plants) {
    if (reached.has(p.name)) continue;
    assert.ok(places.some((x) => x.decision === 'point' && x.company === p.company && x.plant === p.name && x.city === p.city), `${p.name} is pointed at`);
  }
  // Lippert is LCI Industries' (Ranch Hand's parent) and Masonite Owens Corning's: their boards name them, so a posting
  // at Mansfield (Kinro Texas Mansfield, under LCI Industries), Seguin or Mesquite places itself by its town.
  assert.deepEqual(boards.find((b) => b.employer === 'Lippert')?.also, ['LCI Industries']);
  assert.deepEqual(boards.find((b) => b.employer === 'Owens Corning')?.also, ['Masonite']);
  const parent = file.companies.find((c) => c.name === 'Ranch Hand') as Company & { parent?: string };
  assert.equal(parent.parent, 'LCI Industries');
});

test('every factory is placed in Texas from the Census geocoder or the EPA registry, and cites its sources', () => {
  for (const p of plants) {
    const where = `${p.company} / ${p.name}`;
    assert.equal(p.state, 'TX', where);
    assert.ok(['operating', 'under construction'].includes(p.status ?? ''), `${where}: status`);
    assert.ok(p.latitude > 25.8 && p.latitude < 36.6 && p.longitude > -106.7 && p.longitude < -93.5, `${where}: in Texas`);
    assert.match(p.coordinatesFrom ?? '', /^(U\.S\. Census Bureau geocoder|EPA registry( facility)? \d{12})/, `${where}: where its point was read`);
    assert.ok(SUBSECTORS.includes(p.subsector), `${where}: one of the 21 subsectors`);
    assert.ok((p.sources ?? []).length > 0 && (p.sources ?? []).every((s) => /^https?:\/\//.test(s)), `${where}: sources`);
    assert.equal(p.employees ?? null, null, `${where}: no headcount`);
  }
});
