// Unit checks for the hiring figures by industry: the adapter that reduces the
// Census Bureau's Quarterly Workforce Indicators (scripts/ingest/qwi.mjs), the
// file it wrote, and the migration generated from it
// (scripts/build-industry-hiring-sql.mjs). `npm run test:unit`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { INDUSTRIES } from '../../shared/industry.js';
import { FOCUS_AREAS } from '../../shared/scope.js';
// @ts-expect-error a plain script, no types
import { fourQuarters, lastFullQuarter, reducePlace, rowReader } from '../../scripts/ingest/qwi.mjs';
// @ts-expect-error a plain script, no types
import { MIGRATIONS } from '../../scripts/migrate.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BUILDER = path.join(ROOT, 'scripts/build-industry-hiring-sql.mjs');
const PROFILES = path.join(ROOT, 'data/industries/industries.json');
const FILE = path.join(ROOT, 'data/industries/qwi-2025.json');
const MIGRATION = path.join(ROOT, 'migrations/0113_industry_hiring.sql');

interface Row {
  place: string;
  code: string;
  jobs: number | null;
  hires: number | null;
  separations: number | null;
  earnings: number | null;
  newHireEarnings: number | null;
  aged55: number | null;
  bachelors: number | null;
}

const HEADER = 'geography,ind_level,industry,sex,agegrp,education,firmage,firmsize,year,quarter,Emp,HirA,Sep,EarnS,EarnHirAS,sEmp,sHirA,sSep,sEarnS,sEarnHirAS';

test('a row is read only for both sexes and every firm, and a figure only where it was published', () => {
  const read = rowReader(HEADER, (g: string) => g === '48');
  assert.deepEqual(read('48,3,334,0,A00,E0,0,0,2025,4,100,10,9,5000,4000,1,1,1,1,1'), {
    geography: '48', industry: '334', education: 'E0', agegrp: 'A00', quarter: '2025Q4', Emp: 100, HirA: 10, Sep: 9, EarnS: 5000, EarnHirAS: 4000,
  });
  assert.equal(read('48,3,334,1,A00,E0,0,0,2025,4,100,10,9,5000,4000,1,1,1,1,1'), null, 'one sex');
  assert.equal(read('4812420,3,334,0,A00,E0,0,0,2025,4,100,10,9,5000,4000,1,1,1,1,1'), null, 'another place');
  assert.equal(read('48,S,31-33,0,A00,E0,0,0,2025,4,100,10,9,5000,4000,1,1,1,1,1'), null, 'a sector');
  const hidden = read('48,3,334,0,A00,E0,0,0,2025,4,100,,9,5000,4000,1,5,1,1,-1');
  assert.equal(hidden.HirA, null, 'suppressed');
  assert.equal(hidden.EarnHirAS, null, 'a value with a flag other than 1 is not a published figure');
});

test('the four quarters end at the last one whose earnings are published', () => {
  assert.deepEqual(fourQuarters('2025Q2'), ['2024Q3', '2024Q4', '2025Q1', '2025Q2']);
  const row = (industry: string, quarter: string, EarnS: number | null) => ({ industry, quarter, education: 'E0', agegrp: 'A00', EarnS, EarnHirAS: EarnS, Sep: 1 });
  const codes = INDUSTRIES.map((i) => i.code as string);
  const rows = [...codes.map((c) => row(c, '2025Q4', 1)), ...codes.map((c) => row(c, '2026Q1', null))];
  assert.equal(lastFullQuarter(rows), '2025Q4');
});

test('a figure is kept only when all four quarters were published, and never as zero', () => {
  const quarters = ['2025Q1', '2025Q2', '2025Q3', '2025Q4'];
  const education = (quarter: string, e: string, Emp: number, extra: Record<string, number | null> = {}) => ({
    industry: '311', quarter, education: e, agegrp: 'A00', Emp, HirA: 10, Sep: 0, EarnS: 4000, EarnHirAS: null, ...extra,
  });
  const age = (quarter: string, a: string, Emp: number | null) => ({ industry: '311', quarter, education: 'E0', agegrp: a, Emp, HirA: null, Sep: null, EarnS: null, EarnHirAS: null });
  const ed = quarters.flatMap((q) => [education(q, 'E0', 100), education(q, 'E1', 30), education(q, 'E2', 20), education(q, 'E3', 30), education(q, 'E4', 20)]);
  const ages = quarters.flatMap((q) => [age(q, 'A00', 100), age(q, 'A07', 20), age(q, 'A08', q === '2025Q3' ? null : 5)]);
  const [row] = reducePlace(ed, ages, quarters);
  assert.equal(row.code, '311');
  assert.equal(row.hires, 10);
  assert.equal(row.earnings, 4000);
  assert.equal(row.newHireEarnings, null, 'never published');
  assert.equal(row.separations, null, 'none is not a figure');
  assert.equal(row.bachelors, 0.2, 'of those 25 and over (E1 to E4)');
  assert.equal(row.aged55, null, 'one quarter suppressed');
  const [three] = reducePlace(ed.filter((r) => r.quarter !== '2025Q1'), ages, quarters);
  assert.equal(three.hires, null, 'three quarters are not four');
});

test('the stored figures are for Texas and each focus area\'s metro, the 21 only, and never zero', () => {
  const file = JSON.parse(readFileSync(FILE, 'utf8')) as {
    source: { year: number; quarters: string[]; url: string; retrieved: string };
    places: { place: string; kind: string; area?: string }[];
    rows: Row[];
  };
  assert.equal(file.source.year, 2025);
  assert.deepEqual(file.source.quarters, ['2025Q1', '2025Q2', '2025Q3', '2025Q4']);
  assert.match(file.source.url, /^https:\/\/lehd\.ces\.census\.gov\//);
  assert.match(file.source.retrieved, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(
    file.places.filter((p) => p.kind === 'metro').map((p) => [p.area, p.place]),
    FOCUS_AREAS.map((a) => [a.id, a.cbsa]),
    'each focus area under its metro area\'s code'
  );
  const codes = new Set(INDUSTRIES.map((i) => i.code as string));
  for (const row of file.rows) {
    assert.ok(codes.has(row.code), `${row.code} is one of the 21`);
    for (const key of ['jobs', 'hires', 'separations', 'earnings', 'newHireEarnings'] as const) assert.notEqual(row[key], 0, `${row.place} ${row.code} ${key}`);
    for (const key of ['aged55', 'bachelors'] as const) assert.ok(row[key] === null || (row[key]! > 0 && row[key]! < 1), `${row.place} ${row.code} ${key} is a share`);
  }
  for (const code of codes) assert.ok(file.rows.some((r) => r.place === 'TX' && r.code === code && r.hires !== null), `Texas has ${code}`);
});

test('the hiring migration is what the file generates, and comes after the industry tables', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hiring-sql-'));
  try {
    const out = path.join(dir, 'out.sql');
    execFileSync(process.execPath, [BUILDER, PROFILES, FILE, out], { stdio: 'pipe' });
    assert.equal(readFileSync(out, 'utf8'), readFileSync(MIGRATION, 'utf8'), 'run `node scripts/build-industry-hiring-sql.mjs` after editing data/industries/qwi-2025.json');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const list = MIGRATIONS as string[];
  assert.ok(list.includes('0113_industry_hiring.sql'));
  assert.ok(list.indexOf('0113_industry_hiring.sql') > list.indexOf('0044_geo_keys.sql'));
});
