// The EPA's Toxics Release Inventory (TRI) and Greenhouse Gas Reporting
// Program (GHGRP), read together: the sites that report to either, each with
// its Facility Registry Service id, name, address, coordinates and the
// industry code the site itself reports. Most of them are plants we hold under
// that registry id (kept as EPA_ECHO), so it is read by id: it fills what those
// plants lack and adds nothing. The sites we do not list went to a person
// instead (data/employers/texas-epa-sites.json).
//
// The files   TRI basic data, one CSV per year and state (one line per site and
//             chemical): https://data.epa.gov/efservice/downloads/tri/mv_tri_basic_download/<year>_<ST>/csv
//             GHGRP facilities, one line per site and year:
//             https://data.epa.gov/efservice/pub_dim_facility/state/<ST>/CSV
//             (listed at https://www.epa.gov/toxics-release-inventory-tri-program/tri-basic-data-files-calendar-years-1987-present
//             and https://www.epa.gov/ghgreporting/data-sets)
// Its terms   EPA data is in the public domain (17 U.S.C. 105), with no
//             warranty: https://edg.epa.gov/EPA_Data_License.html. No key, no
//             login. A fetch is three requests, ten seconds apart.
//
// The runner is given a folder holding the files (or one of them): every CSV in
// it is read, a TRI file known by its TRIFD column and a GHGRP file by its
// facility_id and frs_id columns. A site is the latest year it reported, TRI
// first: its own primary NAICS code decides whether it is read at all. A site
// outside manufacturing, or in construction materials (NOT_COVERED: ready-mix
// and other concrete, asphalt paving), is dropped; so is a GHGRP site whose last
// report is more than a year older than the file's latest.
import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { csvRows } from '../lib/csv.mjs';
import { NOT_COVERED } from '../../build-employers-sql.mjs';
import { industryNames, zip } from './epa-echo.mjs';

const TRI_URL = (year, state) => `https://data.epa.gov/efservice/downloads/tri/mv_tri_basic_download/${year}_${state}/csv`;
const GHG_URL = (state) => `https://data.epa.gov/efservice/pub_dim_facility/state/${state}/CSV`;
/** The states a fetch asks for: Texas, the focus of the work this source was added for. */
export const STATES = ['TX'];

export const source = {
  slug: 'epa-tri',
  name: 'EPA Toxics Release Inventory and Greenhouse Gas Reporting Program',
  publisher: 'US Environmental Protection Agency',
  url: 'https://www.epa.gov/toxics-release-inventory-tri-program/tri-basic-data-files-calendar-years-1987-present',
  terms: 'Public domain (17 U.S.C. 105), no warranty. No key or login. A fetch is three requests, ten seconds apart.',
  howFetched: `TRI basic data for the two latest years and the GHGRP facility file, by state (${STATES.join(', ')}): ${TRI_URL('<year>', '<ST>')} and ${GHG_URL('<ST>')}`,
  kind: 'factory',
  // The Facility Registry Service id, the one the EPA's ECHO Exporter carries too: the plants' ids are already kept under it.
  refSource: 'EPA_ECHO',
  scope: 'known',
  // Nothing is added: a site we do not list is the owner's decision (a research file).
  unmatched: 'hold',
  fill: 'empty',
  // Reported by the site itself to a regulator, as the ECHO registry is.
  rank: 40,
  ranks: {},
  // The files hold the sites that report, not the whole registry: an id of ours they do not carry is not gone.
  whole: false,
};

/** Raised when what the adapter makes of a record changes, so every record is read again. */
export const version = 1;

const isManufacturing = (code) => /^3[123]\d{4}$/.test(code);
const isCovered = (code) => !NOT_COVERED.some((prefix) => code.startsWith(prefix));

const text = (cell) => {
  const value = String(cell ?? '').replace(/\s+/g, ' ').trim();
  return value === '' || value === 'NA' ? null : value;
};

/** A coordinate as text of at most six decimal places, or null when it is not one in range. */
function coordinate(cell, limit) {
  const value = Number(String(cell ?? '').trim());
  if (!String(cell ?? '').trim() || !Number.isFinite(value) || Math.abs(value) > limit || value === 0) return null;
  return String(Math.round(value * 1e6) / 1e6);
}

/** A TRI column's name without its number: "30. PRIMARY NAICS" is "PRIMARY NAICS". */
export const column = (name) => String(name).replace(/^﻿/, '').replace(/^\d+\.\s*/, '').trim();

/** "SHELL CHEMICAL (100%)" and "A (50%); B (50%)" as the first owner's name. */
export const parentName = (cell) => text(String(cell ?? '').split(';')[0].replace(/\s*\([^)]*%\)\s*$/, ''));

/** The CSV files a run reads: the folder's, in name order, or the one file named. */
export async function filesOf(input) {
  const info = await stat(input);
  if (!info.isDirectory()) return [input];
  const names = (await readdir(input)).filter((name) => /\.csv$/i.test(name)).sort();
  if (names.length === 0) throw new Error(`${input} holds no CSV file: fetch the source into it first.`);
  return names.map((name) => path.join(input, name));
}

/** What one file is, from its header: 'tri', 'ghg', or null. */
export function kindOf(header) {
  const names = header.map(column);
  if (names.includes('TRIFD') && names.includes('FRS ID')) return 'tri';
  if (names.includes('facility_id') && names.includes('frs_id')) return 'ghg';
  return null;
}

/**
 * Every site in the files, by registry id: the latest TRI report and the
 * latest GHGRP report of each, as they said them. Returns { sites, dropped }
 * where `dropped` counts the sites set aside, by why.
 */
export async function facilities(files) {
  const tri = new Map();
  const ghg = new Map();
  for (const file of files) {
    let at = null;
    let kind = null;
    for await (const fields of csvRows(createReadStream(file))) {
      if (!at) {
        kind = kindOf(fields);
        if (!kind) throw new Error(`${path.basename(file)} is neither a TRI basic data file nor a GHGRP facility file: it has no TRIFD and FRS ID, nor facility_id and frs_id.`);
        at = new Map(fields.map((name, i) => [column(name), i]));
        continue;
      }
      const get = (name) => (at.has(name) ? (fields[at.get(name)] ?? '').trim() : '');
      if (kind === 'tri') {
        const id = get('FRS ID');
        if (!/^\d{6,15}$/.test(id)) continue;
        const year = Number(get('YEAR'));
        const was = tri.get(id);
        if (was && was.year >= year) continue;
        tri.set(id, {
          year, trifd: get('TRIFD'), name: get('FACILITY NAME'), street: get('STREET ADDRESS'), city: get('CITY'), state: get('ST'),
          zip: get('ZIP'), lat: get('LATITUDE'), lng: get('LONGITUDE'),
          parent: text(get('STANDARD PARENT CO NAME')) ?? text(get('PARENT CO NAME')), naics: get('PRIMARY NAICS'),
        });
      } else {
        const id = get('frs_id');
        if (!/^\d{6,15}$/.test(id)) continue;
        const year = Number(get('year'));
        const was = ghg.get(id);
        if (was && was.year >= year) continue;
        ghg.set(id, {
          year, id: get('facility_id'), name: get('facility_name'), street: get('address1'), city: get('city'), state: get('state'),
          zip: get('zip'), lat: get('latitude'), lng: get('longitude'), parent: parentName(get('parent_company')), naics: get('naics_code'),
          status: text(get('reporting_status')),
        });
      }
    }
  }
  const lastGhg = Math.max(0, ...[...ghg.values()].map((site) => site.year));
  const sites = new Map();
  const dropped = { 'GHGRP: not reported in its last two years': 0, 'outside manufacturing': 0, 'construction materials': 0, 'no industry code': 0 };
  for (const id of new Set([...tri.keys(), ...ghg.keys()])) {
    const t = tri.get(id) ?? null;
    let g = ghg.get(id) ?? null;
    if (g && g.year < lastGhg - 1) {
      if (!t) {
        dropped['GHGRP: not reported in its last two years'] += 1;
        continue;
      }
      g = null;
    }
    const code = (t?.naics || g?.naics || '').trim();
    if (!code) dropped['no industry code'] += 1;
    else if (!isManufacturing(code)) dropped['outside manufacturing'] += 1;
    else if (!isCovered(code)) dropped['construction materials'] += 1;
    else {
      sites.set(id, { id, naics: code, tri: t, ghg: g });
      continue;
    }
  }
  return { sites, dropped };
}

/**
 * The files' sites, one row each, in registry id order: the columns the
 * source said, TRI_ for the latest TRI report and GHG_ for the latest GHGRP
 * one, without the empty ones.
 */
export async function* rows(input) {
  const { sites } = await facilities(await filesOf(input));
  for (const id of [...sites.keys()].sort()) {
    const { tri, ghg } = sites.get(id);
    const row = { REGISTRY_ID: id };
    if (tri) {
      Object.assign(row, {
        TRI_YEAR: String(tri.year), TRI_ID: tri.trifd, TRI_NAME: tri.name, TRI_STREET: tri.street, TRI_CITY: tri.city, TRI_STATE: tri.state,
        TRI_ZIP: tri.zip, TRI_LAT: tri.lat, TRI_LONG: tri.lng, TRI_PARENT: tri.parent, TRI_NAICS: tri.naics,
      });
    }
    if (ghg) {
      Object.assign(row, {
        GHG_YEAR: String(ghg.year), GHG_ID: ghg.id, GHG_NAME: ghg.name, GHG_STREET: ghg.street, GHG_CITY: ghg.city, GHG_STATE: ghg.state,
        GHG_ZIP: ghg.zip, GHG_LAT: ghg.lat, GHG_LONG: ghg.lng, GHG_PARENT: ghg.parent, GHG_NAICS: ghg.naics, GHG_STATUS: ghg.status,
      });
    }
    for (const key of Object.keys(row)) if (row[key] === null || row[key] === undefined || row[key] === '') delete row[key];
    yield row;
  }
}

/** The source's own id for a row: the registry id. */
export function idOf(row) {
  return /^\d{6,15}$/.test(row.REGISTRY_ID ?? '') ? row.REGISTRY_ID : null;
}

/** What a row we do not stage counts as (a site in the files whose id we do not hold), for the run's report. */
export function classify(row) {
  const labels = ['manufacturing, not ours by id'];
  if (row.TRI_YEAR) labels.push('reported to TRI');
  if (row.GHG_YEAR) labels.push('reported to GHGRP');
  return labels;
}

/**
 * One row as a staged record: `payload` is the row as the files said it,
 * `facts` the same in the words intake_apply_record reads. The site's own
 * report wins: TRI's where it reported there, else GHGRP's.
 */
export async function read(row, { asOf = null } = {}) {
  const names = await industryNames();
  const by = row.TRI_YEAR ? 'TRI' : 'GHG';
  const at = (key) => row[`${by}_${key}`];
  const naics = text(row.TRI_NAICS) ?? text(row.GHG_NAICS);
  const facts = {
    name: text(at('NAME')),
    address: text(at('STREET')),
    city: text(at('CITY')),
    state: text(at('STATE')),
    zip: zip(at('ZIP')),
    // The point the site reports: written only to a plant with none (fill: 'empty'), and every plant has one.
    latitude: coordinate(at('LAT'), 90),
    longitude: coordinate(at('LONG'), 180),
    naics,
    industry: naics ? names[naics.slice(0, 3)] ?? null : null,
    parent: text(row.TRI_PARENT) ?? text(row.GHG_PARENT),
    reported: [row.TRI_YEAR ? `TRI ${row.TRI_YEAR}` : null, row.GHG_YEAR ? `GHGRP ${row.GHG_YEAR}` : null].filter(Boolean).join(', '),
    url: `https://echo.epa.gov/detailed-facility-report?fid=${row.REGISTRY_ID}`,
    asOf,
  };
  // A coordinate without its pair is no place.
  if (!facts.latitude || !facts.longitude) {
    facts.latitude = null;
    facts.longitude = null;
  }
  for (const key of Object.keys(facts)) if (facts[key] === null || facts[key] === '') delete facts[key];
  return { id: row.REGISTRY_ID, payload: row, facts };
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Downloads the files into `dir` (a folder outside the repository): TRI for
 * the two latest years the EPA has published, and the GHGRP facility file, for
 * each state in STATES, ten seconds apart. Writes beside them what was
 * fetched, and returns the folder, which is what the runner reads. Behind a
 * proxy, Node's fetch needs NODE_USE_ENV_PROXY=1.
 */
export async function fetchFile({ dir, log = console.log, wait = 10_000 }) {
  await mkdir(dir, { recursive: true });
  const fetched = [];
  let first = true;
  const get = async (url, file, { missingIsFine = false } = {}) => {
    if (!first) await pause(wait);
    first = false;
    log(`fetch: ${url}`);
    const response = await fetch(url, { redirect: 'follow' });
    if (missingIsFine && response.status === 404) return false;
    if (!response.ok) {
      // A refusal is the site's answer: it is reported, not worked around.
      throw new Error(`The EPA answered ${response.status} ${response.statusText} for ${url}. The request is not repeated.`);
    }
    const body = Buffer.from(await response.arrayBuffer());
    // An unpublished year answers with a short page, not a file.
    if (missingIsFine && !/TRIFD/.test(body.subarray(0, 400).toString('utf8'))) return false;
    await writeFile(path.join(dir, file), body);
    fetched.push({ url, file, bytes: body.length });
    return true;
  };
  for (const state of STATES) {
    const years = [];
    for (let year = new Date().getFullYear() - 1; years.length < 2 && year >= 2018; year -= 1) {
      if (await get(TRI_URL(year, state), `tri_${year}_${state.toLowerCase()}.csv`, { missingIsFine: true })) years.push(year);
    }
    if (years.length === 0) throw new Error(`The EPA has no TRI file for ${state} since 2018.`);
    await get(GHG_URL(state), `ghgrp_facilities_${state.toLowerCase()}.csv`);
  }
  const note = { fetchedAt: new Date().toISOString(), published: new Date().toISOString().slice(0, 10), files: fetched };
  await writeFile(path.join(dir, 'fetched.json'), `${JSON.stringify(note, null, 2)}\n`);
  log(`fetch: ${fetched.length} files, ${Math.round(fetched.reduce((n, f) => n + f.bytes, 0) / 1e6)} MB`);
  return dir;
}

/** The day the files are for: the day they were fetched, else the day the newest was last written. */
export async function asOfFile(input) {
  const dir = (await stat(input)).isDirectory() ? input : path.dirname(input);
  try {
    const note = JSON.parse(await readFile(path.join(dir, 'fetched.json'), 'utf8'));
    if (/^\d{4}-\d{2}-\d{2}$/.test(note.published ?? '')) return note.published;
  } catch {
    // No note beside them: files brought here by hand.
  }
  const times = await Promise.all((await filesOf(input)).map(async (file) => (await stat(file)).mtime.getTime()));
  return new Date(Math.max(...times)).toISOString().slice(0, 10);
}
