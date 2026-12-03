// The second intake adapter, epa-tri (scripts/ingest/sources/epa-tri.mjs): the EPA's Toxics Release Inventory and
// Greenhouse Gas Reporting Program read together by the Facility Registry Service id our plants carry as EPA_ECHO.
// What it is allowed to do (fill empty facts on plants we hold, add none), which sites it reads at all, and the parts of
// the runner it needed: a folder of files as one input, and a file that is not the whole registry.
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
// @ts-expect-error a plain script, no types
import * as tri from '../../scripts/ingest/sources/epa-tri.mjs';
// @ts-expect-error a plain script, no types
import * as echo from '../../scripts/ingest/sources/epa-echo.mjs';
// @ts-expect-error a plain script, no types
import { checkSource } from '../../scripts/ingest/lib/pipeline.mjs';
// @ts-expect-error a plain script, no types
import { fileHash } from '../../scripts/ingest/lib/hash.mjs';

test('the source fills gaps on plants we hold, by the registry id they already carry, and adds nothing', () => {
  assert.equal(checkSource(tri.source), tri.source);
  assert.deepEqual(
    [tri.source.slug, tri.source.refSource, tri.source.scope, tri.source.unmatched, tri.source.fill, tri.source.whole],
    ['epa-tri', 'EPA_ECHO', 'known', 'hold', 'empty', false],
  );
  // The same id, the same rank as the registry it shares it with.
  assert.equal(tri.source.refSource, echo.source.refSource);
  assert.equal(tri.source.rank, echo.source.rank);
});

const TRI_HEAD = [
  '1. YEAR', '2. TRIFD', '3. FRS ID', '4. FACILITY NAME', '5. STREET ADDRESS', '6. CITY', '7. COUNTY', '8. ST', '9. ZIP', '12. LATITUDE', '13. LONGITUDE',
  '15. PARENT CO NAME', '17. STANDARD PARENT CO NAME', '30. PRIMARY NAICS', '37. CHEMICAL',
].join(',');
const triLine = (year: number, frs: string, name: string, naics: string, chemical = 'Toluene') =>
  [year, `7700${frs.slice(-4)}TRIFD`, frs, `"${name}"`, '"100 MAIN ST"', 'HOUSTON', 'HARRIS', 'TX', '77001', '29.75', '-95.36', 'NA', 'ACME HOLDINGS INC', naics, chemical].join(',');
const GHG_HEAD = 'facility_id,latitude,longitude,city,state,zip,facility_name,naics_code,year,frs_id,parent_company,reporting_status';

async function withFiles(files: Record<string, string>, work: (dir: string) => Promise<void>) {
  const dir = path.join(tmpdir(), `archangel-epa-tri-unit-${process.pid}-${Math.random().toString(36).slice(2)}`);
  await mkdir(dir, { recursive: true });
  try {
    for (const [name, body] of Object.entries(files)) await writeFile(path.join(dir, name), body);
    await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('a site is its latest report, TRI first; outside manufacturing, construction materials and a lapsed GHGRP site are dropped', async () => {
  await withFiles(
    {
      'tri_2023_tx.csv': [TRI_HEAD, triLine(2023, '110000000001', 'ACME PLANT OLD NAME', '325199')].join('\n'),
      'tri_2024_tx.csv': [
        TRI_HEAD,
        triLine(2024, '110000000001', 'ACME PLANT', '325199'),
        // One line per chemical: still one site.
        triLine(2024, '110000000001', 'ACME PLANT', '325199', 'Benzene'),
        triLine(2024, '110000000002', 'READY MIX', '327320'),
        triLine(2024, '110000000003', 'ASPHALT PAVING', '324121'),
        triLine(2024, '110000000004', 'HAZARDOUS WASTE', '562211'),
        triLine(2024, 'none', 'NO REGISTRY ID', '332710'),
      ].join('\n'),
      'ghgrp_facilities_tx.csv': [
        GHG_HEAD,
        '1001,29.7,-95.2,PASADENA,TX,77506,GAS PLANT,325120,2023,110000000005,"AIR GAS CO (100%)",',
        '1001,29.7,-95.2,PASADENA,TX,77506,GAS PLANT,325120,2022,110000000005,"AIR GAS CO (100%)",',
        '1002,29.8,-95.1,BAYTOWN,TX,77520,CLOSED SMELTER,331492,2014,110000000006,EXIDE,',
        // Reported to both: the TRI report wins.
        '1003,29.75,-95.36,HOUSTON,TX,77001,ACME (GHGRP NAME),325110,2023,110000000001,"ACME HOLDINGS INC (100%)",',
      ].join('\n'),
      'fetched.json': '{"published": "2026-11-30"}',
    },
    async (dir) => {
      const { sites, dropped } = await tri.facilities(await tri.filesOf(dir));
      assert.deepEqual([...sites.keys()].sort(), ['110000000001', '110000000005']);
      assert.deepEqual(dropped, {
        'GHGRP: not reported in its last two years': 1,
        'outside manufacturing': 1,
        'construction materials': 2,
        'no industry code': 0,
      });
      const rows: Record<string, string>[] = [];
      for await (const row of tri.rows(dir)) rows.push(row);
      assert.equal(rows.length, 2);
      assert.equal(rows[0].TRI_YEAR, '2024');
      assert.equal(rows[0].TRI_NAME, 'ACME PLANT');
      assert.equal(rows[0].GHG_NAME, 'ACME (GHGRP NAME)');
      const { id, facts } = await tri.read(rows[0], { asOf: await tri.asOfFile(dir) });
      assert.equal(id, '110000000001');
      assert.deepEqual(facts, {
        name: 'ACME PLANT',
        address: '100 MAIN ST',
        city: 'HOUSTON',
        state: 'TX',
        zip: '77001',
        latitude: '29.75',
        longitude: '-95.36',
        naics: '325199',
        industry: 'Chemical Manufacturing',
        parent: 'ACME HOLDINGS INC',
        reported: 'TRI 2024, GHGRP 2023',
        url: 'https://echo.epa.gov/detailed-facility-report?fid=110000000001',
        asOf: '2026-11-30',
      });
      const gas = await tri.read(rows[1], {});
      assert.equal(gas.facts.naics, '325120');
      assert.equal(gas.facts.parent, 'AIR GAS CO');
      assert.equal(gas.facts.city, 'PASADENA');
      assert.deepEqual(tri.classify(rows[0]), ['manufacturing, not ours by id', 'reported to TRI', 'reported to GHGRP']);
      assert.equal(tri.idOf(rows[0]), '110000000001');
      assert.equal(tri.idOf({ REGISTRY_ID: 'N/A' }), null);
    },
  );
});

test('a file that is neither kind is refused, and a folder with no CSV says so', async () => {
  await withFiles({ 'other.csv': 'ID,NAME\n1,ACME\n' }, async (dir) => {
    await assert.rejects(() => tri.facilities([path.join(dir, 'other.csv')]), /neither a TRI basic data file nor a GHGRP facility file/);
  });
  await withFiles({ 'notes.txt': 'nothing' }, async (dir) => {
    await assert.rejects(() => tri.filesOf(dir), /holds no CSV file/);
  });
});

test('the TRI header is read without its numbers, and a parent without its share', () => {
  assert.equal(tri.column('30. PRIMARY NAICS'), 'PRIMARY NAICS');
  assert.equal(tri.column('﻿1. YEAR'), 'YEAR');
  assert.equal(tri.kindOf(['1. YEAR', '2. TRIFD', '3. FRS ID']), 'tri');
  assert.equal(tri.kindOf(['facility_id', 'frs_id', 'year']), 'ghg');
  assert.equal(tri.kindOf(['REGISTRY_ID']), null);
  assert.equal(tri.parentName('ARKEMA DELAWARE INC (50%); NIPPON SHOKUBAI AMERICA INDUSTRIES INC (50%)'), 'ARKEMA DELAWARE INC');
  assert.equal(tri.parentName('INEOS USA LLC (100%)'), 'INEOS USA LLC');
  assert.equal(tri.parentName(''), null);
});

test('a folder is hashed as one input: its files in name order, each after its name', async () => {
  await withFiles({ 'b.csv': 'two', 'a.csv': 'one' }, async (dir) => {
    const folder = await fileHash(dir);
    assert.equal(folder.bytes, 6);
    assert.match(folder.sha256, /^[0-9a-f]{64}$/);
    await writeFile(path.join(dir, 'a.csv'), 'One');
    assert.notEqual((await fileHash(dir)).sha256, folder.sha256);
    // A file alone hashes as before.
    assert.equal((await fileHash(path.join(dir, 'b.csv'))).bytes, 3);
  });
});
