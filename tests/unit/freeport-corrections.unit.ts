// Factories filed under Freeport-McMoRan by the town of Freeport (and Phelps Dodge's El Paso refinery, filed under
// Stellantis by the word Dodge): data/employers/freeport-corrections.json held to the migration its builder generates
// (scripts/build-not-theirs-sql.mjs, migrations/0115_freeport_corrections.sql) and to what the research settled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkRows, buildSql } from '../../scripts/build-not-theirs-sql.mjs';
import { MIGRATIONS } from '../../scripts/migrate.mjs';
import { NOT_RESEARCH } from '../../scripts/build-employers-sql.mjs';

const FILE = 'data/employers/freeport-corrections.json';
const MIGRATION = 'migrations/0115_freeport_corrections.sql';

interface Row {
  id: string;
  from: string;
  name: string;
  city: string;
  state: string;
  to?: string;
  mergeInto?: string;
  intoName?: string;
  intoCompany?: string;
  registryId?: string;
  why?: string;
  leftBecause?: string;
  sources?: string[];
}
const file = JSON.parse(readFileSync(FILE, 'utf8')) as { rows: Row[]; leftInPlace: Row[] };

test('0115 is what the builder makes of the file, deletes no factory, and stands last after 0114', () => {
  assert.deepEqual(checkRows(file), []);
  const sql = readFileSync(MIGRATION, 'utf8');
  assert.equal(sql, buildSql(file, FILE), `run: node scripts/build-not-theirs-sql.mjs --out ${MIGRATION} ${FILE}`);
  assert.equal(/DELETE FROM factories/i.test(sql), false, 'no factory is deleted');
  for (const row of file.leftInPlace) assert.equal(sql.includes(row.id), false, `${row.name} is left in place`);
  assert.equal(MIGRATIONS.indexOf('0115_freeport_corrections.sql'), MIGRATIONS.indexOf('0114_texas_epa_sites.sql') + 1);
  // Not a research file: the employer loader does not read it.
  assert.ok(NOT_RESEARCH.includes('freeport-corrections.json'));
});

test('every Freeport, TX row is moved to its owner or merged into the row that is it, or left for the owner with a reason', () => {
  const decided = new Map<string, string>();
  for (const row of file.rows) decided.set(row.name, row.to ?? `= ${row.intoName} (${row.intoCompany})`);
  assert.deepEqual(Object.fromEntries(decided), {
    'AIR LIQUIDE - FREEPORT HYCO PLANT': 'Air Liquide',
    'AIR LIQUIDE FREEPORT HPU PLANT': 'Air Liquide',
    'AIR LIQUIDE LARGE INDUSTRIES U.S. LP-FREEPORT HPU': 'Air Liquide',
    'CORTEVA FREEPORT OPERATIONS': 'Corteva',
    'CORTEVA-FREEPORT OPERATIONS': 'Corteva',
    'ROCHE VITAMINS INC., FREEPORT, TEXAS': 'Dsm Nutritional Products',
    'SHINETSU SILICONES OF AMERICA - FREEPORT PLANT': 'Shin-Etsu Chemical',
    'JV INDUSTRIAL FREEPORT': 'JV Industrial Companies',
    'FREEPORT WELDING AND FABRICATING': 'Freeport Welding and Fabricating',
    'YARA FREEPORT LLC': 'Yara',
    'FREEPORT HYCO': '= AIR LIQUIDE - FREEPORT HYCO PLANT (Air Liquide)',
    'AIR LIQUIDE FREEPORT ASU': '= AIR LIQUIDE AMERICA CORP (Air Liquide)',
    'BASF CORP - FREEPORT SITE': '= BASF Freeport (BASF)',
    'COMPOSITE PRODUCT DIVISION FREEPORT': '= ENDURO COMPOSITES INC FREEPORT FACILITY (Enduro Composites)',
    'FREEPORT PLANT': '= VENCOREX US INC (Vencorex)',
    'SHINTECH FREEPORT PLANT': '= Shintech Freeport (Shintech)',
    'PHELPS DODGE REFINING CORP': '= El Paso Refinery and Rod Mill (Freeport-McMoRan)',
  });
  assert.deepEqual(file.leftInPlace.map((r) => r.name).sort(), [
    'FREEPORT BRICK CO ALLEGHENY PLANT',
    'FREEPORT BRICK CO FREEPORT PLANT',
    'FREEPORT VINYL TECHNOLOGIES',
    'TENARIS FREEPORT',
  ]);
  const texas = [...file.rows, ...file.leftInPlace].filter((r) => r.from === 'Freeport-McMoRan' && r.state === 'TX');
  assert.equal(texas.length, 18, 'the 18 Texas rows filed under Freeport-McMoRan by the town');
});

test('every decision names the registry record or the pages it was read from', () => {
  for (const row of [...file.rows, ...file.leftInPlace]) {
    assert.ok((row.sources ?? []).length > 0 && (row.sources ?? []).every((s) => /^https:\/\//.test(s)), `${row.name}: sources`);
    if (row.state === 'TX') {
      assert.match(row.registryId ?? '', /^1100\d{8}$/, `${row.name}: its EPA registry id`);
      assert.ok((row.sources ?? []).some((s) => s.endsWith(`p_registry_id=${row.registryId}`)), `${row.name}: the registry record`);
    }
    assert.ok(row.why || row.leftBecause, `${row.name}: says why`);
  }
});
