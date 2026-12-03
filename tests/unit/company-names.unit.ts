// Company names the old legal-form rule cut ("Gra" for Graco, "Benjamin Moore &"): data/companies/names.json held to
// the migration its builder generates (scripts/build-company-names-sql.mjs, migrations/0109_company_names.sql).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSql, checkNames, dangling } from '../../scripts/build-company-names-sql.mjs';
import { MIGRATIONS } from '../../scripts/migrate.mjs';
import { normalizeCompanyName } from '../../shared/companyNormalization.ts';

const FILE = 'data/companies/names.json';
const MIGRATION = 'migrations/0109_company_names.sql';

interface Entry {
  was: string;
  name: string;
  why: string;
}
const file = JSON.parse(readFileSync(FILE, 'utf8')) as { companies: Entry[] };

test('the file is usable: every entry has a name it replaces, a name left hanging by nothing, and a why', () => {
  assert.deepEqual(checkNames(file), []);
});

test('0109 is what the builder makes of the file, and stands in the runner after 0108', () => {
  assert.equal(readFileSync(MIGRATION, 'utf8'), buildSql(file), `run: node scripts/build-company-names-sql.mjs ${MIGRATION}`);
  assert.equal(MIGRATIONS.indexOf('0109_company_names.sql'), MIGRATIONS.indexOf('0108_factory_states.sql') + 1);
});

test('0109 renames only a company whose name is still exactly the cut one, and merges or deletes nothing', () => {
  const sql = readFileSync(MIGRATION, 'utf8');
  assert.match(sql, /FROM companies co WHERE co\.name = r->>'was'/);
  assert.equal(/\bDELETE\b/i.test(sql), false);
  assert.equal(/plant_merge|record_merges/i.test(sql), false);
});

test('the names the item named are given back, and none of the file still ends cut', () => {
  const byWas = new Map(file.companies.map((c) => [c.was, c.name]));
  for (const [was, name] of [['Gra', 'Graco'], ['Ty', 'Tyco'], ['Hars', 'Harsco'], ['Atlas Cop', 'Atlas Copco'], ['Benjamin Moore &', 'Benjamin Moore']]) {
    assert.equal(byWas.get(was), name, was);
  }
  for (const was of ['Ag', 'Amo', 'Asar', 'Westva', 'Sono', 'Nib', 'Wit', 'Bama Co the', 'Levi Strauss &', 'Milliken &', 'W R Grace &']) {
    assert.ok(byWas.has(was), `${was} is not in the file`);
  }
  for (const c of file.companies) assert.equal(dangling(c.name), false, c.name);
});

test('a cut name is the start of the name it becomes, so the rename only adds back what the rule took', () => {
  // Names the registry wrote surname first, misspelt, or with "& Co" are read by hand and say so in their why.
  for (const c of file.companies) {
    const kept = c.was.replace(/(\s*[&,-]|\s+(and|of|the))+\s*$/i, '');
    const comparable = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (comparable(c.name).startsWith(comparable(kept))) continue;
    assert.match(c.why, /surname first|misspelt|PRINTINC|merge|goes by/, `${c.was} becomes ${c.name}: say why`);
  }
});

test('the fixed normaliser reads the cut names the way the file gives them back', () => {
  assert.equal(normalizeCompanyName('GRACO INC'), 'Graco');
  assert.equal(normalizeCompanyName('TYCO'), 'Tyco');
  assert.equal(normalizeCompanyName('HARSCO CORP'), 'Harsco');
  assert.equal(normalizeCompanyName('BENJAMIN MOORE & CO'), 'Benjamin Moore');
});
