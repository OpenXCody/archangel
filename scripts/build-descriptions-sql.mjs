#!/usr/bin/env node
// Builds the migration that gives companies a description of the whole company in place of one a research file
// wrote from a single site: data/companies/descriptions.json.
//
//   node scripts/build-descriptions-sql.mjs --check
//   node scripts/build-descriptions-sql.mjs --out migrations/0105_company_descriptions.sql
//   node scripts/build-descriptions-sql.mjs --rehearse --out rehearsal.sql   # the same, in a transaction rolled back
//
// The Texas research files (data/employers/) described many national companies by their Texas site ("Builds its
// full-size SUVs at one assembly plant in Arlington" for General Motors), and the employer loader keeps the longer
// of two descriptions, so the site's words stood for the company on every one of its factories. Each entry here is
//   name          the company, by its exact name (any letter case), as the research files and the data name it
//   description   one or two sentences on what the company makes as a whole
//   was           every description a research file gives the company
// The migration decides in SQL on the database it meets and writes each decision to load_log (load
// `company-descriptions`): a company's description is replaced only while it is still word for word one of `was`,
// never one an admin wrote since; each replacement is a `company` line in the audit log with no person named. Run
// twice, the second run changes nothing and writes nothing. scripts/build-employers-sql.mjs lays these descriptions
// over every research file it reads (`applyDescriptions`), so no later load puts a site's description back.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
export const FILE = path.join(ROOT, 'data', 'companies', 'descriptions.json');
export const RESEARCH_DIR = path.join(ROOT, 'data', 'employers');
export const MIGRATION = path.join(ROOT, 'migrations', '0105_company_descriptions.sql');
export const LOAD = 'company-descriptions';
/** The longest description the employer loader takes (its `text(c.description, 600)`). */
const LONGEST = 600;

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** The file's descriptions by the company's name in lower case: { description, name }. */
export function descriptionsByName(file) {
  return new Map((Array.isArray(file?.companies) ? file.companies : []).map((c) => [String(c.name).toLowerCase(), c]));
}

/** The file as read from disk, or one with no companies when there is none (a copy of the repository without it). */
export async function readDescriptions(file = FILE) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return { companies: [] };
    throw error;
  }
}

/**
 * A research file with each company this file names (by its name or another name it gives) carrying this file's
 * description in place of its own. `used` is the names laid over.
 */
export function applyDescriptions(raw, file) {
  const byName = descriptionsByName(file);
  const used = new Set();
  const companies = (Array.isArray(raw?.companies) ? raw.companies : []).map((c) => {
    const names = [c?.name, ...(Array.isArray(c?.alsoKnownAs) ? c.alsoKnownAs : [])].map((n) => String(n ?? '').toLowerCase());
    const ours = names.map((n) => byName.get(n)).find(Boolean);
    if (!ours) return c;
    used.add(ours.name.toLowerCase());
    return { ...c, description: ours.description };
  });
  return { raw: { ...raw, companies }, used };
}

/**
 * An employer migration's data (its $el_data$: { files: [{ companies }] }) as the builder makes it today, with this
 * file laid over it: how a migration generated before this file was written is held to its builder.
 */
export function layDescriptions(data, file) {
  return { ...data, files: (data?.files ?? []).map((f) => applyDescriptions(f, file).raw) };
}

/** Every research file in data/employers: { name: json } (the files the employer builder reads as research). */
export async function readResearch(dir = RESEARCH_DIR) {
  const out = {};
  for (const name of (await readdir(dir)).sort()) {
    if (!name.endsWith('.json')) continue;
    const json = JSON.parse(await readFile(path.join(dir, name), 'utf8'));
    if (Array.isArray(json?.companies)) out[name] = json;
  }
  return out;
}

/** A description's sentences, as a reader counts them. */
const sentences = (s) => s.split(/(?<=[.!?])\s+(?=[A-Z])/).length;

/**
 * What is wrong with the file, one line each: nothing when it can be built. `research` is every research file by
 * file name: each description a research file gives a company of this file is its description or one of its `was`.
 */
export function checkDescriptions(file, research = {}) {
  const problems = [];
  const entries = Array.isArray(file?.companies) ? file.companies : null;
  if (!entries || entries.length === 0) return ['the file has no companies'];
  const seen = new Set();
  entries.forEach((e, i) => {
    const where = `company ${i + 1} (${e?.name ?? '?'})`;
    const name = text(e?.name);
    const description = text(e?.description);
    if (!name) {
      problems.push(`${where}: has no name`);
      return;
    }
    if (seen.has(name.toLowerCase())) problems.push(`${where}: in the file twice`);
    seen.add(name.toLowerCase());
    if (!description) problems.push(`${where}: has no description`);
    else {
      if (description !== e.description) problems.push(`${where}: the description has space at an end`);
      if (description.length > LONGEST) problems.push(`${where}: the description is longer than ${LONGEST} characters`);
      if (!/[.]$/.test(description)) problems.push(`${where}: the description does not end in a full stop`);
      if (sentences(description) > 2) problems.push(`${where}: the description is more than two sentences`);
    }
    const was = Array.isArray(e?.was) ? e.was : null;
    if (!was || was.length === 0) problems.push(`${where}: says no description it replaces ("was")`);
    else {
      if (was.some((w) => text(w) !== w)) problems.push(`${where}: a "was" is empty or has space at an end`);
      if (new Set(was).size !== was.length) problems.push(`${where}: a "was" is listed twice`);
      if (was.includes(description)) problems.push(`${where}: the description is one it replaces`);
    }
  });
  const byName = descriptionsByName(file);
  for (const [fileName, json] of Object.entries(research)) {
    for (const c of json.companies) {
      const ours = byName.get(String(c?.name ?? '').toLowerCase());
      const theirs = text(c?.description);
      if (!ours || !theirs || theirs === ours.description) continue;
      if (!(ours.was ?? []).includes(theirs)) problems.push(`${fileName}: ${c.name}: its description is not in "was": ${theirs}`);
    }
  }
  return problems;
}

const SQL = String.raw`
-- One line in load_log. A line marked once is written only when the same line is not there yet, so a run that finds
-- nothing to do writes nothing.
CREATE OR REPLACE FUNCTION pg_temp.cd_log(p_action text, p_look boolean, p_company text, p_detail text, p_id uuid, p_evidence jsonb,
                                          p_once boolean)
RETURNS void LANGUAGE sql AS $f$
  INSERT INTO load_log (load, kind, action, look, company, detail, entity_id, evidence)
  SELECT 'company-descriptions', 'company', p_action, p_look, p_company, p_detail, p_id, p_evidence
  WHERE NOT p_once OR NOT EXISTS (
    SELECT 1 FROM load_log l WHERE l.load = 'company-descriptions' AND l.action = p_action AND l.entity_id IS NOT DISTINCT FROM p_id
      AND l.company IS NOT DISTINCT FROM p_company AND l.detail IS NOT DISTINCT FROM p_detail)
$f$;

CREATE OR REPLACE FUNCTION pg_temp.cd_apply(data jsonb) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  r jsonb;
  c record;
  v_found boolean;
BEGIN
  PERFORM set_config('client_min_messages', 'warning', true);
  FOR r IN SELECT x FROM jsonb_array_elements(data->'companies') x LOOP
    v_found := false;
    FOR c IN SELECT co.id, co.name, co.description FROM companies co WHERE lower(co.name) = lower(r->>'name') ORDER BY co.id LOOP
      v_found := true;
      -- Already the company's description.
      CONTINUE WHEN btrim(coalesce(c.description, '')) = r->>'description';
      IF btrim(coalesce(c.description, '')) IN (SELECT jsonb_array_elements_text(r->'was')) THEN
        UPDATE companies SET description = r->>'description', updated_at = now() WHERE id = c.id;
        PERFORM pg_temp.cd_log('description replaced', false, c.name, r->>'description', c.id,
          jsonb_build_object('was', c.description, 'now', r->>'description'), false);
        -- On the company's History as an admin's change of its description reads, with no person: the data's decision.
        INSERT INTO audit_log (actor_id, actor_name, kind, record_id, record_name, action, detail)
          VALUES (NULL, '', 'company', c.id, c.name, 'edited',
                  jsonb_build_object('changes', jsonb_build_object('description', jsonb_build_array(c.description, r->>'description'))));
      ELSE
        -- Someone wrote another since (or there is none): theirs stays.
        PERFORM pg_temp.cd_log('left', true, c.name,
          format('holds a description no research file wrote: left as it is (%s)', coalesce(c.description, 'none')), c.id, NULL, true);
      END IF;
    END LOOP;
    IF NOT v_found THEN
      PERFORM pg_temp.cd_log('not found', true, r->>'name', 'no company has this name: nothing done', NULL, NULL, true);
    END IF;
  END LOOP;
END $f$;
`;

const quote = (body, tag) => {
  if (body.includes(`$${tag}$`)) throw new Error(`the text contains $${tag}$ and cannot be quoted with it`);
  return `$${tag}$${body}$${tag}$`;
};

/** What the migration carries for each company: only what the SQL reads. */
export const companiesForSql = (file) => file.companies.map((c) => ({ name: c.name, description: c.description, was: c.was }));

/** The migration's SQL for a file. */
export function buildSql(file, source = 'data/companies/descriptions.json') {
  return [
    `-- Companies described as a whole in place of one site, from ${source},`,
    '-- generated by scripts/build-descriptions-sql.mjs. Edit the JSON and regenerate; do not edit this file by hand.',
    "-- A company's description is replaced only while it is still word for word one a research file wrote; one an admin",
    '-- wrote since is left and listed. Each replacement is a company line in the audit log with no person named.',
    "-- What it decided is in load_log (load 'company-descriptions'; the lines with look = true are the ones to read).",
    '-- Safe to run again: a description already replaced is left as it is, and nothing is written.',
    SQL.trimEnd(),
    '',
    `SELECT pg_temp.cd_apply(${quote(JSON.stringify({ companies: companiesForSql(file) }), 'cd_data')}::jsonb);`,
    '',
  ].join('\n');
}

/** The same SQL in a transaction that is rolled back, printing what it decided. Run it all at once, on one connection. */
export function rehearsalSql(file) {
  return [
    'BEGIN;',
    buildSql(file),
    "SELECT action, look, company, detail FROM load_log WHERE load = 'company-descriptions' AND run_at = now() ORDER BY id;",
    'ROLLBACK;',
    '',
  ].join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  let out = null;
  let check = false;
  let rehearse = false;
  let input = FILE;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--out') out = args[++i];
    else if (args[i] === '--check') check = true;
    else if (args[i] === '--rehearse') rehearse = true;
    else if (args[i].startsWith('--')) throw new Error(`unknown option ${args[i]}`);
    else input = args[i];
  }
  const file = JSON.parse(await readFile(input, 'utf8'));
  const problems = checkDescriptions(file, await readResearch());
  console.error(`${path.basename(input)}: ${file.companies?.length ?? 0} companies.`);
  for (const line of problems) console.error(`  problem: ${line}`);
  if (problems.length) process.exit(1);
  if (check) return;
  const sql = rehearse ? rehearsalSql(file) : buildSql(file, path.relative(ROOT, input));
  if (out) await writeFile(out, sql);
  else process.stdout.write(sql);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
