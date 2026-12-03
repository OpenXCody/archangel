// Textron's factories that took the company's hand tags (aircraft, military) for want of a code of their own: the
// research file data/employers/textron-divisions.json held to the migration its builder generates
// (scripts/build-employers-sql.mjs, migrations/0111_textron_divisions.sql) and to what the research settled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { MIGRATIONS } from '../../scripts/migrate.mjs';
import { layDescriptions } from '../../scripts/build-descriptions-sql.mjs';
import { factoryTags } from '../../shared/tags.js';
// @ts-expect-error a plain script, no types
import { SUBSECTORS } from '../../scripts/build-employers-sql.mjs';

const RESEARCH = 'data/employers/textron-divisions.json';
const MIGRATION = 'migrations/0111_textron_divisions.sql';

// The research files beside it when 0111 was generated; one added later is not part of 0111.
const KNOWN_AT_0111 = [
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
  sameAs?: string;
  sources?: string[];
  coordinatesFrom?: string | null;
}
interface Company {
  name: string;
  domain?: string | null;
  description?: string | null;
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

test('0111 is what the builder makes of the file, with the files known when it was generated', () => {
  const out = execFileSync('node', ['scripts/build-employers-sql.mjs', ...KNOWN_AT_0111, RESEARCH], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  const run = `run: node scripts/build-employers-sql.mjs --out ${MIGRATION} ${RESEARCH}`;
  const [stored, now] = [loadParts(readFileSync(MIGRATION, 'utf8')), loadParts(out)];
  stored.data = layDescriptions(stored.data, described);
  assert.equal(stored.text, now.text, run);
  assert.deepEqual(stored.data, now.data, run);
  const protectedNow = new Set(now.protect);
  for (const name of stored.protect) assert.ok(protectedNow.has(name), `${name}: protected by 0111, and still protected`);
  const report = execFileSync('node', ['scripts/build-employers-sql.mjs', '--check', RESEARCH], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(/changed: textron-divisions/.test(report), false, 'no value of the file is dropped or changed by the builder');
});

test('0111 guards the companies it merges away, deletes no factory, and stands after 0108', () => {
  const sql = readFileSync(MIGRATION, 'utf8');
  assert.match(sql, /CREATE TRIGGER el_merge_guard BEFORE DELETE ON companies/);
  assert.equal(/DELETE FROM factories/i.test(sql.slice(sql.indexOf('SELECT pg_temp.el_load('))), false);
  assert.ok(MIGRATIONS.includes('0111_textron_divisions.sql'), '0111 is in the runner\'s list');
  assert.ok(MIGRATIONS.indexOf('0111_textron_divisions.sql') > MIGRATIONS.indexOf('0108_factory_states.sql'));
});

test('the file is four stored factories, each naming the row it is, and Arctic Cat\'s goes to Arctic Cat', () => {
  assert.equal(file.brief, 'textron-divisions');
  assert.deepEqual(
    plants.map((p) => `${p.company} / ${p.name} = ${p.sameAs}`),
    [
      'Textron / Textron Specialized Vehicles Augusta = E-Z-GO DIV TEXTRON INC',
      'Textron / Textron Systems New Orleans Shipyard = TEXTRON INC - TEXTRON MARINE AND LAND SYSTEMS',
      'Textron / Textron GSE Premier Marinette = TEXTRON GSE - PREMIER',
      'Arctic Cat / Arctic Cat Thief River Falls = ARCTIC CAT INC',
    ],
  );
  // Neither company is given a web domain or a description here: no new mark to look at, and no profile written.
  for (const c of file.companies) assert.equal(c.domain ?? null, null, c.name);
  for (const c of file.companies) assert.equal(c.description ?? null, null, c.name);
});

test('every factory is operating, has its six-digit code, a point from an allowed source and its sources', () => {
  for (const p of plants) {
    const where = `${p.company} / ${p.name}`;
    assert.equal(p.status, 'operating', where);
    assert.ok(SUBSECTORS.includes(p.subsector), `${where}: one of the 21 subsectors`);
    assert.match(p.naics ?? '', /^33\d{4}$/, `${where}: a six-digit code`);
    assert.match(p.coordinatesFrom ?? '', /^(U\.S\. Census Bureau geocoder|the stored row it fills)/, `${where}: where its point was read`);
    assert.ok((p.sources ?? []).length > 0 && (p.sources ?? []).every((s) => /^https?:\/\//.test(s)), `${where}: sources`);
    assert.equal(p.employees ?? null, null, `${where}: no headcount`);
  }
});

test('the codes give each factory the tag of what it makes, not aircraft', () => {
  const tagsOf = (p: Plant & { company: string }) => factoryTags({ naics: p.naics, subsector: p.subsector, companyName: p.company }).map((t) => t.tag);
  assert.deepEqual(
    plants.map((p) => `${p.name}: ${tagsOf(p).join(', ')}`),
    [
      'Textron Specialized Vehicles Augusta: vehicles',
      'Textron Systems New Orleans Shipyard: ships',
      'Textron GSE Premier Marinette: vehicles',
      'Arctic Cat Thief River Falls: vehicles',
    ],
  );
  // Textron makes too many things for one set of tags by hand: its factories with no code are left to their subsector.
  assert.deepEqual(factoryTags({ naics: null, subsector: null, companyName: 'Textron' }), []);
});
