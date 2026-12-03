#!/usr/bin/env node
// Builds the migration that gives back the names the old legal-form rule cut: data/companies/names.json.
//
//   node scripts/build-company-names-sql.mjs --check
//   node scripts/build-company-names-sql.mjs migrations/0109_company_names.sql
//   node scripts/build-company-names-sql.mjs --rehearse rehearsal.sql   # the same, in a transaction rolled back
//
// The bulk import's name normaliser took a legal form off the end of a company's name with no space before it, so a
// name ending in the letters "co" lost them ("GRACO" became "Gra", "TYCO" "Ty"), and "& CO" left the "&" behind
// ("Benjamin Moore &", "Bama Co the"). shared/companyNormalization.ts no longer does either; this puts the stored
// names right. Each entry of the file is
//   was    the company's name as it is stored now, exactly
//   name   its name, read from its factories' names, its other names and, where they were not enough, its own site
//   why    one line: what the old rule did and anything a reader would question
// The migration decides in SQL on the database it meets and writes each decision to load_log (load `company-names`):
// a company is renamed only while its name is still exactly `was`, and only when no other company has the new name
// or carries it as another name (that one is the same company: the row waits for an admin's merge, logged with
// look = true); the name it gives up is kept as another name, as the employer loader keeps one, and the change is a
// `company` line in the audit log with no person named. Nothing is merged or deleted. Run twice, the second run
// changes nothing and writes nothing.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
export const FILE = path.join(ROOT, 'data', 'companies', 'names.json');
export const MIGRATION = path.join(ROOT, 'migrations', '0109_company_names.sql');
export const LOAD = 'company-names';

/** A name the old rule left hanging: it ends in "&", ",", "-", "and", "of" or "the". */
export const dangling = (name) => /[&,-]\s*$/.test(name) || /\s(and|of|the)\s*$/i.test(name);

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** What is wrong with the file, one line each: nothing when it can be built. */
export function checkNames(file) {
  const problems = [];
  const entries = Array.isArray(file?.companies) ? file.companies : null;
  if (!entries || entries.length === 0) return ['the file has no companies'];
  const seen = new Set();
  entries.forEach((e, i) => {
    const where = `company ${i + 1} (${e?.was ?? '?'})`;
    const was = typeof e?.was === 'string' && e.was.length > 0 ? e.was : null;
    const name = text(e?.name);
    if (!was) {
      problems.push(`${where}: says no name it replaces ("was")`);
      return;
    }
    if (seen.has(was)) problems.push(`${where}: in the file twice`);
    seen.add(was);
    if (!name) problems.push(`${where}: has no name`);
    else {
      if (name !== e.name) problems.push(`${where}: the name has space at an end`);
      if (/\s{2}/.test(name)) problems.push(`${where}: the name has two spaces together`);
      if (name === was) problems.push(`${where}: the name is the one it replaces`);
      if (dangling(name)) problems.push(`${where}: the name still ends in a word or mark left hanging`);
      if (name.length > 120) problems.push(`${where}: the name is longer than 120 characters`);
    }
    if (!text(e?.why)) problems.push(`${where}: says no why`);
  });
  // A name may stand twice only for two rows that are one company: the second waits for a merge, and says so.
  const byName = new Map();
  for (const e of entries) {
    const key = String(e?.name ?? '').toLowerCase();
    if (byName.has(key) && !/waits for a merge/.test(String(e?.why ?? ''))) {
      problems.push(`company ${e.was}: has the name ${byName.get(key)} has, and does not say it waits for a merge`);
    }
    if (!byName.has(key)) byName.set(key, e?.was);
  }
  return problems;
}

const SQL = String.raw`
-- One line in load_log. A line marked once is written only when the same line is not there yet, so a run that finds
-- nothing to do writes nothing.
CREATE OR REPLACE FUNCTION pg_temp.cn_log(p_action text, p_look boolean, p_company text, p_detail text, p_id uuid, p_evidence jsonb,
                                          p_once boolean)
RETURNS void LANGUAGE sql AS $f$
  INSERT INTO load_log (load, kind, action, look, company, detail, entity_id, evidence)
  SELECT 'company-names', 'company', p_action, p_look, p_company, p_detail, p_id, p_evidence
  WHERE NOT p_once OR NOT EXISTS (
    SELECT 1 FROM load_log l WHERE l.load = 'company-names' AND l.action = p_action AND l.entity_id IS NOT DISTINCT FROM p_id
      AND l.company IS NOT DISTINCT FROM p_company AND l.detail IS NOT DISTINCT FROM p_detail)
$f$;

CREATE OR REPLACE FUNCTION pg_temp.cn_apply(data jsonb) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  r jsonb;
  c record;
  v_name text;
  v_other record;
BEGIN
  PERFORM set_config('client_min_messages', 'warning', true);
  FOR r IN SELECT x FROM jsonb_array_elements(data->'companies') x LOOP
    v_name := r->>'name';
    SELECT co.id, co.name, co.aliases INTO c FROM companies co WHERE co.name = r->>'was';
    IF NOT FOUND THEN
      -- Renamed already, or by someone since, or not in this database: nothing to do.
      CONTINUE WHEN EXISTS (SELECT 1 FROM companies co WHERE co.name = v_name);
      PERFORM pg_temp.cn_log('not found', true, r->>'was', 'no company has this name: nothing done', NULL, NULL, true);
      CONTINUE;
    END IF;
    -- Another company has the name, or carries it as another name: the same company, for an admin to merge.
    SELECT co.id, co.name INTO v_other FROM companies co
      WHERE co.id <> c.id AND (lower(co.name) = lower(v_name) OR EXISTS (SELECT 1 FROM unnest(co.aliases) a WHERE lower(a) = lower(v_name)))
      ORDER BY (lower(co.name) = lower(v_name)) DESC, co.id LIMIT 1;
    IF FOUND THEN
      PERFORM pg_temp.cn_log('left for a merge', true, c.name,
        format('%s is already %s: not renamed; merge it into that company in Admin Tools', v_name,
               CASE WHEN lower(v_other.name) = lower(v_name) THEN 'a company' ELSE 'another name of ' || v_other.name END),
        c.id, jsonb_build_object('into', v_other.id, 'intoName', v_other.name, 'name', v_name), true);
      CONTINUE;
    END IF;
    UPDATE companies co SET
      name = v_name,
      -- Other names: what it had and the name it gives up, in alphabetical order, as the employer loader keeps them.
      aliases = (SELECT array_agg(a ORDER BY lower(a) COLLATE "C", a COLLATE "C") FROM (
                   SELECT DISTINCT ON (lower(a)) a FROM unnest(COALESCE(co.aliases, '{}') || ARRAY[c.name]) a
                   WHERE lower(a) <> lower(v_name) ORDER BY lower(a), a) s),
      updated_at = now()
    WHERE co.id = c.id;
    PERFORM pg_temp.cn_log('renamed', false, v_name, format('was %s', c.name), c.id,
      jsonb_build_object('was', c.name, 'now', v_name, 'why', r->>'why'), false);
    -- On the company's History as an admin's change of its name reads, with no person: the data's decision.
    INSERT INTO audit_log (actor_id, actor_name, kind, record_id, record_name, action, detail)
      VALUES (NULL, '', 'company', c.id, v_name, 'edited',
              jsonb_build_object('changes', jsonb_build_object('name', jsonb_build_array(c.name, v_name))));
  END LOOP;
END $f$;
`;

const quote = (body, tag) => {
  if (body.includes(`$${tag}$`)) throw new Error(`the text contains $${tag}$ and cannot be quoted with it`);
  return `$${tag}$${body}$${tag}$`;
};

/** What the migration carries for each company: only what the SQL reads. */
export const companiesForSql = (file) => file.companies.map((c) => ({ was: c.was, name: c.name, why: c.why }));

/** The migration's SQL for a file. */
export function buildSql(file, source = 'data/companies/names.json') {
  return [
    `-- Company names the old legal-form rule cut, given back, from ${source},`,
    '-- generated by scripts/build-company-names-sql.mjs. Edit the JSON and regenerate; do not edit this file by hand.',
    "-- A company is renamed only while its name is still exactly the cut one, and only when no other company has the",
    '-- new name or carries it as another name (that row waits for a merge, listed). The name given up is kept as',
    '-- another name; each rename is a company line in the audit log with no person named. Nothing is merged or deleted.',
    "-- What it decided is in load_log (load 'company-names'; the lines with look = true are the ones to read).",
    '-- Safe to run again: a company already renamed is left as it is, and nothing is written.',
    SQL.trimEnd(),
    '',
    `SELECT pg_temp.cn_apply(${quote(JSON.stringify({ companies: companiesForSql(file) }), 'cn_data')}::jsonb);`,
    '',
  ].join('\n');
}

/** The same SQL in a transaction that is rolled back, printing what it decided. Run it all at once, on one connection. */
export function rehearsalSql(file) {
  return [
    'BEGIN;',
    buildSql(file),
    "SELECT action, look, company, detail FROM load_log WHERE load = 'company-names' AND run_at = now() ORDER BY look DESC, id;",
    "SELECT action, look, count(*) FROM load_log WHERE load = 'company-names' AND run_at = now() GROUP BY 1, 2 ORDER BY 1;",
    'ROLLBACK;',
    '',
  ].join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  let check = false;
  let rehearse = false;
  const rest = [];
  for (const arg of args) {
    if (arg === '--check') check = true;
    else if (arg === '--rehearse') rehearse = true;
    else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`);
    else rest.push(arg);
  }
  const file = JSON.parse(await readFile(FILE, 'utf8'));
  const problems = checkNames(file);
  console.error(`${path.basename(FILE)}: ${file.companies?.length ?? 0} companies.`);
  for (const line of problems) console.error(`  problem: ${line}`);
  if (problems.length) process.exit(1);
  if (check) return;
  const out = rest.at(-1) ?? null;
  const sql = rehearse ? rehearsalSql(file) : buildSql(file, path.relative(ROOT, FILE));
  if (out) await writeFile(out, sql);
  else process.stdout.write(sql);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
