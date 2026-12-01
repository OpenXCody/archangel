// Texas factories found through job postings at sites we lacked: the research file data/employers/texas-hubs-3.json
// held to the migration its builder generates (scripts/build-employers-sql.mjs, migrations/0102_texas_hubs_3.sql) and
// to what the research settled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { MIGRATIONS } from '../../scripts/migrate.mjs';
import { layDescriptions } from '../../scripts/build-descriptions-sql.mjs';
// @ts-expect-error a plain script, no types
import { SUBSECTORS } from '../../scripts/build-employers-sql.mjs';

const RESEARCH = 'data/employers/texas-hubs-3.json';
const MIGRATION = 'migrations/0102_texas_hubs_3.sql';

// The research files beside it when 0102 was generated; one added later is not part of 0102.
const KNOWN_AT_0102 = [
  'posting-employers',
  'texas-chemicals',
  'texas-electronics',
  'texas-food-consumer',
  'texas-hubs',
  'texas-hubs-2',
  'texas-metals-materials',
  'texas-osha-additions',
  'texas-transport-machinery',
  'us-largest-plants',
].flatMap((name) => ['--known', `data/employers/${name}.json`]);

interface Plant {
  name: string;
  city: string;
  state: string;
  address?: string | null;
  latitude: number;
  longitude: number;
  subsector?: string | null;
  employees?: number | null;
  status?: string | null;
  sources?: string[];
  coordinatesFrom?: string | null;
}
interface Company {
  name: string;
  alsoKnownAs?: string[];
  plants: Plant[];
}
interface Entry {
  company: string;
  city?: string;
  plant?: string;
  why: string;
  sources?: string[];
}
interface File {
  brief: string;
  companies: Company[];
  unplaced: Entry[];
  alreadyListed: Entry[];
  notFactories: Entry[];
}
const file = JSON.parse(readFileSync(RESEARCH, 'utf8')) as File;
const plants = file.companies.flatMap((c) => c.plants.map((p) => ({ company: c.name, ...p })));

// A load's SQL as its text, its data and the names it protects (a correction laid in later can protect one more).
const loadParts = (sql: string) => {
  const at = sql.indexOf('$el_data$');
  const end = sql.lastIndexOf('$el_data$');
  const { protect, ...data } = JSON.parse(sql.slice(at + '$el_data$'.length, end)) as { protect: string[] };
  return { text: sql.slice(0, at) + sql.slice(end), data, protect };
};
// The companies described as a whole since (data/companies/descriptions.json, 0105): the builder loads them with that
// description, so the stored data is compared with it laid over.
const described = JSON.parse(readFileSync('data/companies/descriptions.json', 'utf8'));

test('0102 is what the builder makes of the file, with the files known when it was generated', () => {
  const out = execFileSync('node', ['scripts/build-employers-sql.mjs', ...KNOWN_AT_0102, RESEARCH], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  const run = `run: node scripts/build-employers-sql.mjs --out ${MIGRATION} ${RESEARCH}`;
  const [stored, now] = [loadParts(readFileSync(MIGRATION, 'utf8')), loadParts(out)];
  stored.data = layDescriptions(stored.data, described);
  assert.equal(stored.text, now.text, run);
  assert.deepEqual(stored.data, now.data, run);
  const protectedNow = new Set(now.protect);
  for (const name of stored.protect) assert.ok(protectedNow.has(name), `${name}: protected by 0102, and still protected`);
  const report = execFileSync('node', ['scripts/build-employers-sql.mjs', '--check', RESEARCH], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(/changed: texas-hubs-3/.test(report), false, 'no value of the file is dropped or changed by the builder');
});

test('0102 guards the companies it merges away, deletes no factory, and stands in the runner after 0101', () => {
  const sql = readFileSync(MIGRATION, 'utf8');
  assert.match(sql, /CREATE TRIGGER el_merge_guard BEFORE DELETE ON companies/);
  assert.match(sql, /DROP TRIGGER el_merge_guard ON companies;\s*$/);
  assert.equal(/DELETE FROM factories/i.test(sql.slice(sql.indexOf('SELECT pg_temp.el_load('))), false);
  assert.equal(MIGRATIONS.indexOf('0102_texas_hubs_3.sql'), MIGRATIONS.indexOf('0101_agents.sql') + 1);
});

test('the file is 17 factories, and every pair it leaves out says why', () => {
  assert.equal(file.brief, 'texas-hubs-3');
  assert.equal(plants.length, 17);
  for (const list of [file.unplaced, file.alreadyListed, file.notFactories]) {
    for (const entry of list) assert.ok(entry.why.trim().length > 0, `${entry.company}: why it is not loaded`);
  }
  // Announced or inside another's site: not loaded.
  for (const name of ['Blue Origin', 'Hadrian']) {
    assert.ok(file.unplaced.some((w) => w.company === name), `${name} waits`);
    assert.equal(file.companies.some((c) => c.name === name), false, `${name} is not loaded`);
  }
});

test('every factory is placed in Texas, operating, says where its point was read and what it is, and cites its sources', () => {
  for (const p of plants) {
    const where = `${p.company} / ${p.name}`;
    assert.equal(p.state, 'TX', where);
    assert.ok(p.latitude > 25.8 && p.latitude < 36.6 && p.longitude > -106.7 && p.longitude < -93.5, `${where}: in Texas`);
    assert.ok(p.coordinatesFrom && p.coordinatesFrom.trim().length > 0, `${where}: where its point was read`);
    assert.ok(SUBSECTORS.includes(p.subsector), `${where}: one of the 21 subsectors`);
    assert.ok((p.sources ?? []).length > 0 && (p.sources ?? []).every((s) => /^https?:\/\//.test(s)), `${where}: sources`);
    // No OSHA filing was read for these sites, so no headcount is written.
    assert.equal(p.employees ?? null, null, `${where}: no headcount`);
  }
});
