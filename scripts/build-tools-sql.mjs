// Turns the tools (data/tools/tools.json) into one idempotent SQL migration.
//
//   node scripts/build-tools-sql.mjs [tools.json] [makes.json] [catalogue.json] [output.sql]
//   node scripts/build-tools-sql.mjs --check [tools.json] [makes.json] [catalogue.json]
//
// A tool is a product line a person would name on a résumé (Siemens NX, Mazak
// machine tools, Fanuc CNC, Lincoln Electric welders, J-STD-001), never a model
// or a release: one record, joined to the skills it serves and, where we list
// the company that makes it, to that company. It replaces the makes of the
// skills (data/skills/makes.json, migrations 0050 to 0097), which stay as the
// history the tools were made from: each tool's `from` names the (skill, make)
// pairs it carries, every pair of the makes file in exactly one tool.
//
// --check validates the file and writes nothing. It fails unless:
//   - every tool has a name of 1 to 80 characters on one line, unique in any
//     letter case, and a slug (from the name) no other tool has;
//   - its kind is one of KINDS;
//   - it names its company (`company`, a company's exact name) or the maker's
//     name as text (`companyAs`), not both;
//   - its skills are catalogue skills, each once, and exactly the skills of its
//     `from` pairs;
//   - every `from` pair is a pair of the makes file, in exactly one tool, and
//     every pair of the makes file is in one;
//   - every other name is one tool's only, and no tool's name.
//
// The migration:
//   - creates tools, tool_skills (a skill's tools, in the order the skill shows
//     them), user_skill_tools (the tools a person has run, tied to their holding
//     of the skill), job_tools (the tools a job's posting names, each beside its
//     skill) and company_career_tools (the tools a company's version of a career
//     runs, for a skill on its path);
//   - stops before it loads anything when the file names a skill that is not
//     stored;
//   - loads each tool by its slug: a tool already stored keeps its id, and so
//     everything attached to it, and takes the file's name, kind, company and
//     other names. The company is found in the database it meets, by exact name,
//     else by name in any letter case when only one company has it; a company
//     not found is kept as the maker's name in text (`company_as`) and said in
//     load_log with look = true. A skill pair the file does not list (one an
//     admin added) stays, after the file's;
//   - where the makes are still stored (skill_makes), carries every job's,
//     company version's and person's make to its tool through `from` (two makes
//     of one job that are now one tool are one row), turns the readings staged
//     from employers' postings from makes into tools, and drops the four makes
//     tables. A make the file has no pair for (one an admin added) becomes a tool
//     of its own name, said with look = true;
//   - restates the three functions of the postings pipeline that wrote makes
//     (posting_job_snapshot, posting_job_wanted, posting_job_write).
// It never deletes a tool. Every step is a no-op once it has been done. What a
// run did is in load_log (load 'tools').
//
// 0103 is the first.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const [
  input = 'data/tools/tools.json',
  makesFile = 'data/skills/makes.json',
  catalogueFile = 'data/skills/catalogue.json',
  output = 'migrations/0103_tools.sql',
] = args.filter((arg) => arg !== '--check');

export const KINDS = ['machine', 'control', 'robot', 'instrument', 'software', 'standard'];
export const TOOL_NAME_MAX = 80;

/** A tool's slug: its name in lower case, letters and digits joined by hyphens. */
export function toolSlug(name) {
  return String(name)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' plus ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const oneLine = (value, max) =>
  typeof value === 'string' && value.length >= 1 && value.length <= max && value === value.trim() && !/[\n\r\t]/.test(value) && !/ {2}/.test(value);

/** Everything wrong with a tools file, as sentences. None means it can be loaded. */
export function toolsProblems(file, makes, catalogue) {
  const problems = [];
  const tools = Array.isArray(file?.tools) ? file.tools : null;
  if (!tools) return ['"tools" must be a list of tools'];
  if (tools.length === 0) problems.push('"tools" is empty');
  const known = new Set((catalogue?.skills ?? []).map((skill) => skill.name));
  const pairs = new Set();
  for (const entry of makes?.skills ?? []) for (const make of entry.makes ?? []) pairs.add(`${entry.skill}|${make}`);
  const names = new Map();
  const slugs = new Map();
  const aliasOf = new Map();
  const seenPairs = new Map();
  for (const tool of tools) {
    const name = tool?.name;
    if (!oneLine(name, TOOL_NAME_MAX)) {
      problems.push(`a tool has no name of 1 to ${TOOL_NAME_MAX} characters on one line: ${JSON.stringify(name)}`);
      continue;
    }
    const where = `"${name}"`;
    if (names.has(name.toLowerCase())) problems.push(`${where} is the name of two tools`);
    names.set(name.toLowerCase(), name);
    const slug = toolSlug(name);
    if (!slug) problems.push(`${where} has no slug`);
    else if (slugs.has(slug)) problems.push(`${where} and "${slugs.get(slug)}" have one slug, ${slug}`);
    slugs.set(slug, name);
    if (!KINDS.includes(tool.kind)) problems.push(`${where} has the kind ${JSON.stringify(tool.kind)}: it is one of ${KINDS.join(', ')}`);
    if (tool.company != null && !oneLine(tool.company, 200)) problems.push(`${where} names its company as something that is not a name`);
    if (tool.companyAs != null && !oneLine(tool.companyAs, 200)) problems.push(`${where} names its maker as something that is not a name`);
    if (tool.company != null && tool.companyAs != null) problems.push(`${where} names both a company and a maker's name`);
    const skills = Array.isArray(tool.skills) ? tool.skills : [];
    if (skills.length === 0) problems.push(`${where} has no skill`);
    if (new Set(skills).size !== skills.length) problems.push(`${where} lists a skill twice`);
    for (const skill of skills) if (!known.has(skill)) problems.push(`${where}: "${skill}" is not a skill in the catalogue`);
    const from = Array.isArray(tool.from) ? tool.from : [];
    if (from.length === 0) problems.push(`${where} is made from no make`);
    for (const pair of from) {
      const key = `${pair?.skill}|${pair?.make}`;
      if (!pairs.has(key)) problems.push(`${where} is made from ${pair?.make} of ${pair?.skill}, which the makes file does not have`);
      if (seenPairs.has(key)) problems.push(`${pair?.make} of ${pair?.skill} is in "${seenPairs.get(key)}" and ${where}`);
      seenPairs.set(key, name);
    }
    const fromSkills = [...new Set(from.map((pair) => pair?.skill))].sort();
    if (fromSkills.join('|') !== [...skills].sort().join('|')) problems.push(`${where}: its skills are not the skills of the makes it is made from`);
    const aliases = Array.isArray(tool.aliases) ? tool.aliases : null;
    if (!aliases) problems.push(`${where} has no "aliases" list`);
    const own = new Set();
    for (const alias of aliases ?? []) {
      if (!oneLine(alias, TOOL_NAME_MAX)) {
        problems.push(`${where} has another name that is not a name: ${JSON.stringify(alias)}`);
        continue;
      }
      const lower = alias.toLowerCase();
      if (lower === name.toLowerCase() || own.has(lower)) problems.push(`${where} lists "${alias}" twice`);
      own.add(lower);
      if (aliasOf.has(lower) && aliasOf.get(lower) !== name) problems.push(`"${alias}" is another name of "${aliasOf.get(lower)}" and ${where}`);
      aliasOf.set(lower, name);
    }
  }
  for (const [lower, owner] of aliasOf) if (names.has(lower) && names.get(lower) !== owner) problems.push(`"${names.get(lower)}" is a tool and another name of "${owner}"`);
  for (const pair of pairs) if (!seenPairs.has(pair)) {
    const [skill, make] = pair.split('|');
    problems.push(`${make} of ${skill} is in no tool`);
  }
  return problems;
}

const q = (value) => (value === null || value === undefined ? 'NULL' : `'${String(value).replace(/'/g, "''")}'`);
const arr = (values) => (values.length === 0 ? `'{}'::text[]` : `ARRAY[${values.map(q).join(', ')}]`);

/** Each tool's place in each of its skills' lists: the place of its first make there, then the file's order. */
export function toolPositions(file, makes) {
  const makeAt = new Map();
  for (const entry of makes.skills) entry.makes.forEach((make, i) => makeAt.set(`${entry.skill}|${make}`, i));
  const bySkill = new Map();
  file.tools.forEach((tool, order) => {
    for (const skill of tool.skills) {
      const at = Math.min(...tool.from.filter((pair) => pair.skill === skill).map((pair) => makeAt.get(`${pair.skill}|${pair.make}`) ?? Infinity));
      if (!bySkill.has(skill)) bySkill.set(skill, []);
      bySkill.get(skill).push({ slug: toolSlug(tool.name), at, order });
    }
  });
  const rows = [];
  for (const [skill, list] of bySkill) {
    list.sort((a, b) => a.at - b.at || a.order - b.order);
    list.forEach((entry, i) => rows.push({ slug: entry.slug, skill, position: i + 1 }));
  }
  return rows;
}

/** The migration's text. `source` is the file's name, for the header. */
export function toolsSql(file, makes, source) {
  const toolRows = file.tools.map((tool) => `  (${q(toolSlug(tool.name))}, ${q(tool.name)}, ${q(tool.kind)}, ${q(tool.company)}, ${q(tool.companyAs)}, ${arr(tool.aliases)})`);
  const skillRows = toolPositions(file, makes).map((row) => `  (${q(row.slug)}, ${q(row.skill)}, ${row.position})`);
  const fromRows = file.tools.flatMap((tool) => tool.from.map((pair) => `  (${q(toolSlug(tool.name))}, ${q(pair.skill)}, ${q(pair.make)})`));
  return [
    `-- The tools of the skills, generated from ${source} by scripts/build-tools-sql.mjs.`,
    '-- Edit the JSON and regenerate; do not edit this file by hand.',
    '-- Idempotent: each step does nothing once its rows are already as it leaves them.',
    '--',
    '-- A tool is a product line a person would name on a résumé: one record, joined to',
    '-- the skills it serves and, where we list its maker, to that company. It replaces',
    '-- the makes of the skills (0050 to 0097): every make a job, a company version or a',
    '-- person named is carried to its tool, and the makes tables are dropped.',
    '',
    '-- Tables ------------------------------------------------------------------------',
    '',
    '-- A tool. Its company is the company row that makes it, else its maker as text.',
    'CREATE TABLE IF NOT EXISTS tools (',
    '  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),',
    '  slug text NOT NULL,',
    '  name text NOT NULL,',
    '  kind text NOT NULL,',
    '  made_by uuid REFERENCES companies (id) ON DELETE SET NULL,',
    '  company_as text,',
    "  aliases text[] NOT NULL DEFAULT '{}',",
    '  created_at timestamp DEFAULT now() NOT NULL,',
    '  updated_at timestamp DEFAULT now() NOT NULL,',
    `  CONSTRAINT tools_kind_check CHECK (kind IN (${KINDS.map(q).join(', ')}))`,
    ');',
    'CREATE UNIQUE INDEX IF NOT EXISTS tools_slug_key ON tools (slug);',
    'CREATE UNIQUE INDEX IF NOT EXISTS tools_name_idx ON tools (lower(name));',
    'CREATE INDEX IF NOT EXISTS tools_made_by_idx ON tools (made_by) WHERE made_by IS NOT NULL;',
    'CREATE INDEX IF NOT EXISTS tools_name_trgm_idx ON tools USING gin (name gin_trgm_ops);',
    '',
    "-- A skill's tools, in the order the skill shows them. (skill_id, tool_id) is what",
    "-- a person's marks, a job's tools and a company version's tools name, so each of",
    '-- them can only be for a tool of that skill.',
    'CREATE TABLE IF NOT EXISTS tool_skills (',
    '  tool_id uuid NOT NULL REFERENCES tools (id) ON DELETE CASCADE,',
    '  skill_id uuid NOT NULL REFERENCES skills (id) ON DELETE CASCADE,',
    '  position integer NOT NULL,',
    '  PRIMARY KEY (tool_id, skill_id),',
    '  CONSTRAINT tool_skills_skill_tool_key UNIQUE (skill_id, tool_id)',
    ');',
    'CREATE INDEX IF NOT EXISTS tool_skills_skill_idx ON tool_skills (skill_id, position);',
    '',
    '-- The tools a person has run, for a skill on their list: taking the skill off',
    '-- their list takes its tools with it, and a mark is only for a tool of that skill.',
    'CREATE TABLE IF NOT EXISTS user_skill_tools (',
    '  user_id uuid NOT NULL,',
    '  skill_id uuid NOT NULL,',
    '  tool_id uuid NOT NULL,',
    '  created_at timestamp DEFAULT now() NOT NULL,',
    '  PRIMARY KEY (user_id, skill_id, tool_id),',
    '  CONSTRAINT user_skill_tools_holding_fkey FOREIGN KEY (user_id, skill_id) REFERENCES user_skills (user_id, skill_id) ON DELETE CASCADE,',
    '  CONSTRAINT user_skill_tools_tool_fkey FOREIGN KEY (skill_id, tool_id) REFERENCES tool_skills (skill_id, tool_id) ON UPDATE CASCADE ON DELETE CASCADE',
    ');',
    'CREATE INDEX IF NOT EXISTS user_skill_tools_tool_idx ON user_skill_tools (tool_id);',
    '',
    "-- The tools a job's posting names, each beside the skill it was read with.",
    'CREATE TABLE IF NOT EXISTS job_tools (',
    '  job_id uuid NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,',
    '  skill_id uuid NOT NULL,',
    '  tool_id uuid NOT NULL,',
    '  PRIMARY KEY (job_id, skill_id, tool_id),',
    '  CONSTRAINT job_tools_tool_fkey FOREIGN KEY (skill_id, tool_id) REFERENCES tool_skills (skill_id, tool_id) ON UPDATE CASCADE ON DELETE CASCADE',
    ');',
    'CREATE INDEX IF NOT EXISTS job_tools_tool_idx ON job_tools (tool_id);',
    '',
    "-- The tools a company's version of a career runs, for a skill on the version's path.",
    'CREATE TABLE IF NOT EXISTS company_career_tools (',
    '  company_career_id uuid NOT NULL REFERENCES company_careers (id) ON DELETE CASCADE,',
    '  skill_id uuid NOT NULL,',
    '  tool_id uuid NOT NULL,',
    '  created_at timestamptz NOT NULL DEFAULT now(),',
    '  PRIMARY KEY (company_career_id, skill_id, tool_id),',
    '  CONSTRAINT company_career_tools_tool_fkey FOREIGN KEY (skill_id, tool_id) REFERENCES tool_skills (skill_id, tool_id) ON UPDATE CASCADE ON DELETE CASCADE',
    ');',
    'CREATE INDEX IF NOT EXISTS company_career_tools_tool_idx ON company_career_tools (tool_id);',
    '',
    '-- The file, as rows ---------------------------------------------------------------',
    '',
    'DROP TABLE IF EXISTS pg_temp.tools_file;',
    'CREATE TEMP TABLE tools_file (slug text PRIMARY KEY, name text NOT NULL, kind text NOT NULL, company text, company_as text, aliases text[] NOT NULL);',
    'INSERT INTO tools_file (slug, name, kind, company, company_as, aliases) VALUES',
    `${toolRows.join(',\n')};`,
    '',
    'DROP TABLE IF EXISTS pg_temp.tool_skills_file;',
    'CREATE TEMP TABLE tool_skills_file (slug text NOT NULL, skill text NOT NULL, position integer NOT NULL, PRIMARY KEY (slug, skill));',
    'INSERT INTO tool_skills_file (slug, skill, position) VALUES',
    `${skillRows.join(',\n')};`,
    '',
    '-- Which make of which skill each tool was made from (data/skills/makes.json).',
    'DROP TABLE IF EXISTS pg_temp.tool_from_file;',
    'CREATE TEMP TABLE tool_from_file (slug text NOT NULL, skill text NOT NULL, make text NOT NULL, PRIMARY KEY (skill, make));',
    'INSERT INTO tool_from_file (slug, skill, make) VALUES',
    `${fromRows.join(',\n')};`,
    '',
    '-- Every skill the file names must be stored ----------------------------------------',
    '',
    `DO $check$
DECLARE
  missing_count integer;
  missing_names text;
BEGIN
  SELECT COUNT(*), string_agg(skill, ', ' ORDER BY skill) FILTER (WHERE n <= 10) INTO missing_count, missing_names
    FROM (SELECT f.skill, ROW_NUMBER() OVER (ORDER BY f.skill) AS n FROM (SELECT DISTINCT skill FROM tool_skills_file) f
          WHERE NOT EXISTS (SELECT 1 FROM skills s WHERE s.name = f.skill)) missing;
  IF missing_count > 0 THEN
    RAISE EXCEPTION 'tools: % of the skills the file names are not stored (%). No tool was loaded.', missing_count, missing_names;
  END IF;
END $check$;`,
    '',
    '-- The tools ------------------------------------------------------------------------',
    '',
    'DROP TABLE IF EXISTS pg_temp.tools_before;',
    'CREATE TEMP TABLE tools_before AS SELECT id, slug, name, kind, made_by, company_as, aliases FROM tools;',
    '',
    '-- Each tool\'s company as the database has it: by exact name, else by name in any',
    '-- letter case when only one company has it.',
    'DROP TABLE IF EXISTS pg_temp.tools_maker;',
    'CREATE TEMP TABLE tools_maker AS',
    '  SELECT f.slug, f.company,',
    '         COALESCE((SELECT c.id FROM companies c WHERE c.name = f.company),',
    '                  (SELECT min(c.id::text)::uuid FROM companies c WHERE lower(c.name) = lower(f.company)',
    '                    HAVING COUNT(*) = 1)) AS made_by',
    '  FROM tools_file f WHERE f.company IS NOT NULL;',
    '',
    "-- A tool already stored under the file's slug keeps its id and takes the file's values.",
    'UPDATE tools t SET name = f.name, kind = f.kind, aliases = f.aliases,',
    '    made_by = m.made_by,',
    '    company_as = CASE WHEN m.made_by IS NOT NULL THEN NULL ELSE COALESCE(f.company, f.company_as) END,',
    '    updated_at = now()',
    '  FROM tools_file f LEFT JOIN tools_maker m ON m.slug = f.slug',
    '  WHERE t.slug = f.slug',
    '    AND (t.name, t.kind, t.aliases, t.made_by, t.company_as)',
    '        IS DISTINCT FROM (f.name, f.kind, f.aliases, m.made_by, CASE WHEN m.made_by IS NOT NULL THEN NULL ELSE COALESCE(f.company, f.company_as) END);',
    'INSERT INTO tools (slug, name, kind, made_by, company_as, aliases)',
    '  SELECT f.slug, f.name, f.kind, m.made_by, CASE WHEN m.made_by IS NOT NULL THEN NULL ELSE COALESCE(f.company, f.company_as) END, f.aliases',
    '  FROM tools_file f LEFT JOIN tools_maker m ON m.slug = f.slug',
    '  WHERE NOT EXISTS (SELECT 1 FROM tools t WHERE t.slug = f.slug);',
    '',
    "-- A skill's tools in the file's order; a pair the file does not list stays, after the file's.",
    'INSERT INTO tool_skills (tool_id, skill_id, position)',
    '  SELECT t.id, s.id, f.position FROM tool_skills_file f',
    '  INNER JOIN tools t ON t.slug = f.slug INNER JOIN skills s ON s.name = f.skill',
    '  ON CONFLICT (tool_id, skill_id) DO UPDATE SET position = EXCLUDED.position',
    '    WHERE tool_skills.position IS DISTINCT FROM EXCLUDED.position;',
    'UPDATE tool_skills x SET position = placed.position FROM (',
    '  SELECT ts.tool_id, ts.skill_id, (SELECT COUNT(*) FROM tool_skills_file f WHERE f.skill = s.name)',
    '           + ROW_NUMBER() OVER (PARTITION BY ts.skill_id ORDER BY ts.position, ts.tool_id) AS position',
    '  FROM tool_skills ts INNER JOIN skills s ON s.id = ts.skill_id INNER JOIN tools t ON t.id = ts.tool_id',
    '  WHERE NOT EXISTS (SELECT 1 FROM tool_skills_file f WHERE f.skill = s.name AND f.slug = t.slug)',
    ') placed WHERE placed.tool_id = x.tool_id AND placed.skill_id = x.skill_id AND x.position IS DISTINCT FROM placed.position;',
    '',
    '-- The makes, carried to their tools ------------------------------------------------',
    "-- Only where they are still stored. A make the file has no pair for (one an admin",
    '-- added) becomes a tool of its own name, or joins the tool that has that name.',
    '',
    `DO $carry$
DECLARE
  job_rows integer;
  job_after integer;
  version_rows integer;
  version_after integer;
  mark_rows integer;
  mark_after integer;
  staged integer;
BEGIN
  IF to_regclass('public.skill_makes') IS NULL THEN RETURN; END IF;

  -- Makes the file does not have, as tools.
  INSERT INTO tools (slug, name, kind, aliases)
    SELECT DISTINCT ON (lower(m.name)) regexp_replace(regexp_replace(lower(m.name), '[^a-z0-9]+', '-', 'g'), '^-+|-+$', '', 'g'), m.name, 'machine', '{}'
    FROM skill_makes m INNER JOIN skills s ON s.id = m.skill_id
    WHERE NOT EXISTS (SELECT 1 FROM tool_from_file f WHERE f.skill = s.name AND lower(f.make) = lower(m.name))
      AND NOT EXISTS (SELECT 1 FROM tools t WHERE lower(t.name) = lower(m.name))
    ORDER BY lower(m.name), m.name
    ON CONFLICT DO NOTHING;

  DROP TABLE IF EXISTS pg_temp.make_tool;
  CREATE TEMP TABLE make_tool AS
    SELECT m.id AS make_id, m.skill_id, m.name AS make, s.name AS skill,
           COALESCE((SELECT t.id FROM tool_from_file f INNER JOIN tools t ON t.slug = f.slug
                      WHERE f.skill = s.name AND lower(f.make) = lower(m.name) LIMIT 1),
                    (SELECT t.id FROM tools t WHERE lower(t.name) = lower(m.name) LIMIT 1)) AS tool_id,
           NOT EXISTS (SELECT 1 FROM tool_from_file f WHERE f.skill = s.name AND lower(f.make) = lower(m.name)) AS by_hand,
           m.position
    FROM skill_makes m INNER JOIN skills s ON s.id = m.skill_id;
  INSERT INTO tool_skills (tool_id, skill_id, position)
    SELECT mt.tool_id, mt.skill_id, 1000 + mt.position FROM make_tool mt WHERE mt.tool_id IS NOT NULL
    ON CONFLICT DO NOTHING;
  INSERT INTO load_log (load, kind, action, look, detail, entity_id)
    SELECT 'tools', 'skill', 'make made a tool', true,
           format('%s of %s is in no tool of the file: it is the tool %s now (kind machine until a person says)', mt.make, mt.skill, t.name), mt.skill_id
    FROM make_tool mt INNER JOIN tools t ON t.id = mt.tool_id WHERE mt.by_hand ORDER BY mt.skill, mt.make;

  SELECT COUNT(*) INTO job_rows FROM job_makes;
  INSERT INTO job_tools (job_id, skill_id, tool_id)
    SELECT jm.job_id, mt.skill_id, mt.tool_id FROM job_makes jm INNER JOIN make_tool mt ON mt.make_id = jm.make_id
    WHERE mt.tool_id IS NOT NULL
    ON CONFLICT DO NOTHING;
  SELECT COUNT(*) INTO job_after FROM job_tools;

  SELECT COUNT(*) INTO version_rows FROM company_career_makes;
  INSERT INTO company_career_tools (company_career_id, skill_id, tool_id, created_at)
    SELECT cm.company_career_id, mt.skill_id, mt.tool_id, cm.created_at FROM company_career_makes cm INNER JOIN make_tool mt ON mt.make_id = cm.make_id
    WHERE mt.tool_id IS NOT NULL
    ON CONFLICT DO NOTHING;
  SELECT COUNT(*) INTO version_after FROM company_career_tools;

  SELECT COUNT(*) INTO mark_rows FROM user_skill_makes;
  INSERT INTO user_skill_tools (user_id, skill_id, tool_id, created_at)
    SELECT um.user_id, mt.skill_id, mt.tool_id, um.created_at FROM user_skill_makes um INNER JOIN make_tool mt ON mt.make_id = um.make_id
    WHERE mt.tool_id IS NOT NULL
    ON CONFLICT DO NOTHING;
  SELECT COUNT(*) INTO mark_after FROM user_skill_tools;

  -- The readings staged from employers' postings say tools now: each make read, as its tool's name.
  UPDATE intake_records r SET facts = jsonb_set(r.facts #- '{reading,makes}', '{reading,tools}', COALESCE((
      SELECT jsonb_agg(DISTINCT jsonb_build_object('skill', e->>'skill', 'tool', t.name, 'on', e->>'on'))
      FROM jsonb_array_elements(r.facts->'reading'->'makes') e
      INNER JOIN make_tool mt ON lower(mt.skill) = lower(e->>'skill') AND lower(mt.make) = lower(e->>'make')
      INNER JOIN tools t ON t.id = mt.tool_id), '[]'::jsonb))
    WHERE jsonb_typeof(r.facts->'reading'->'makes') = 'array';
  GET DIAGNOSTICS staged = ROW_COUNT;

  INSERT INTO load_log (load, kind, action, look, detail) VALUES
    ('tools', 'job', 'makes carried', false, format('%s rows of job_makes are %s rows of job_tools (two makes of one job that are one tool are one row)', job_rows, job_after)),
    ('tools', 'company', 'makes carried', false, format('%s rows of company_career_makes are %s rows of company_career_tools', version_rows, version_after)),
    ('tools', 'person', 'makes carried', false, format('%s rows of user_skill_makes are %s rows of user_skill_tools', mark_rows, mark_after)),
    ('tools', 'job', 'readings restated', false, format('%s staged readings of postings say tools in place of makes', staged));

  DROP TABLE job_makes;
  DROP TABLE company_career_makes;
  DROP TABLE user_skill_makes;
  DROP TABLE skill_makes;
  DROP TABLE pg_temp.make_tool;
END $carry$;`,
    '',
    '-- The postings pipeline writes tools -------------------------------------------------',
    '-- A job\'s tools in a snapshot are "skill:tool" pairs. A snapshot an earlier run',
    "-- journalled names makes and no tools: writing it back leaves the job's tools as they are.",
    '',
    POSTING_FUNCTIONS,
    '',
    '-- What this run did ----------------------------------------------------------------',
    '',
    'INSERT INTO load_log (load, kind, action, look, detail, entity_id)',
    "SELECT 'tools', 'tool', 'tool added', false, format('%s (%s)', t.name, t.kind), t.id",
    '  FROM tools t WHERE NOT EXISTS (SELECT 1 FROM tools_before b WHERE b.id = t.id)',
    ' ORDER BY t.name;',
    'INSERT INTO load_log (load, kind, action, look, detail, entity_id)',
    "SELECT 'tools', 'tool', 'tool restated', true, format('%s was written \"%s\" (%s) and is put back as the file has it', t.name, b.name, b.kind), t.id",
    '  FROM tools t INNER JOIN tools_before b ON b.id = t.id INNER JOIN tools_file f ON f.slug = t.slug',
    ' WHERE (b.name, b.kind, b.aliases) IS DISTINCT FROM (t.name, t.kind, t.aliases)',
    ' ORDER BY t.name;',
    'INSERT INTO load_log (load, kind, action, look, detail, entity_id)',
    "SELECT 'tools', 'tool', 'company not found', true, format('%s: no company is named %s, so its maker is kept as text', t.name, f.company), t.id",
    '  FROM tools t INNER JOIN tools_file f ON f.slug = t.slug',
    ' WHERE f.company IS NOT NULL AND t.made_by IS NULL',
    '   AND NOT EXISTS (SELECT 1 FROM tools_before b WHERE b.id = t.id AND b.made_by IS NULL AND b.company_as IS NOT DISTINCT FROM t.company_as)',
    ' ORDER BY t.name;',
    '',
    'DROP TABLE pg_temp.tools_file;',
    'DROP TABLE pg_temp.tool_skills_file;',
    'DROP TABLE pg_temp.tool_from_file;',
    'DROP TABLE pg_temp.tools_before;',
    'DROP TABLE pg_temp.tools_maker;',
    '',
  ].join('\n');
}

// posting_job_snapshot and posting_job_write as 0088 left them, and posting_job_wanted as
// 0054 did, with a job's tools where its makes were.
const POSTING_FUNCTIONS = `CREATE OR REPLACE FUNCTION posting_job_snapshot(p_job uuid) RETURNS jsonb LANGUAGE sql STABLE AS $f$
  SELECT jsonb_build_object(
    'company_id', j.company_id, 'factory_id', j.factory_id, 'occupation_id', j.occupation_id, 'title', coalesce(j.posted_as, j.title),
    'employment_type', j.employment_type, 'shift', j.shift, 'pay_min', j.pay_min, 'pay_max', j.pay_max, 'pay_period', j.pay_period,
    'apply_url', j.apply_url, 'posted_at', j.posted_at, 'undated', coalesce(j.undated, false),
    'level_word', j.level_word, 'level_rank', j.level_rank,
    'requirements', j.requirements, 'status', j.status, 'closed_reason', j.closed_reason,
    'skills', coalesce((SELECT jsonb_agg(s.skill_id ORDER BY s.skill_id) FROM job_skills s WHERE s.job_id = j.id), '[]'::jsonb),
    'tools', coalesce((SELECT jsonb_agg(x.pair ORDER BY x.pair)
                         FROM (SELECT t.skill_id::text || ':' || t.tool_id::text AS pair FROM job_tools t WHERE t.job_id = j.id) x), '[]'::jsonb))
  FROM jobs j WHERE j.id = p_job
$f$;

CREATE OR REPLACE FUNCTION posting_job_wanted(p_facts jsonb, p_company uuid, p_factory uuid, p_occupation uuid, p_job uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
  SELECT jsonb_build_object(
    'company_id', p_company, 'factory_id', p_factory, 'occupation_id', p_occupation,
    'title', left(btrim(p_facts->>'title'), 200),
    'employment_type', (SELECT t FROM (SELECT regexp_replace(lower(btrim(rd->'requirements'->>'employmentType')), '[ _]+', '-', 'g') AS t) e
                        WHERE t IN ('full-time', 'part-time', 'contract', 'apprenticeship')),
    -- The reader's word for a shift (day, swing, night, weekend, rotating) as it is shown; anything else as it was read.
    'shift', (SELECT CASE lower(w) WHEN 'day' THEN 'Day shift' WHEN 'swing' THEN 'Swing shift' WHEN 'night' THEN 'Night shift'
                                   WHEN 'weekend' THEN 'Weekend shift' WHEN 'rotating' THEN 'Rotating shifts' ELSE w END
              FROM (SELECT NULLIF(left(btrim(rd->'requirements'->>'shift'), 40), '') AS w) said),
    'pay_min', CASE WHEN pay.ok THEN round((rd->'pay'->>'min')::numeric * 100)::integer END,
    'pay_max', CASE WHEN pay.ok THEN round((rd->'pay'->>'max')::numeric * 100)::integer END,
    'pay_period', CASE WHEN pay.ok THEN rd->'pay'->>'period' ELSE 'hour' END,
    'apply_url', p_facts->>'url',
    'posted_at', CASE WHEN p_facts->>'postedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
                      THEN ((p_facts->>'postedAt')::timestamptz AT TIME ZONE 'UTC')
                      ELSE (SELECT j.posted_at FROM jobs j WHERE j.id = p_job) END,
    'undated', coalesce(p_facts->>'postedAt', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}',
    'level_word', NULLIF(left(btrim(rd->'level'->>'word'), 40), ''),
    'level_rank', CASE WHEN rd->'level'->>'rank' ~ '^[1-4]$' THEN (rd->'level'->>'rank')::integer END,
    'requirements', NULLIF(jsonb_strip_nulls(jsonb_build_object(
        'yearsMin', rd->'requirements'->'yearsMin', 'yearsMax', rd->'requirements'->'yearsMax',
        'education', rd->'requirements'->'education',
        'certifications', CASE WHEN jsonb_typeof(rd->'requirements'->'certifications') = 'array'
                                AND jsonb_array_length(rd->'requirements'->'certifications') > 0 THEN rd->'requirements'->'certifications' END,
        'clearance', rd->'requirements'->'clearance', 'citizenship', rd->'requirements'->'citizenship')), '{}'::jsonb),
    'status', 'open', 'closed_reason', NULL,
    -- The skills it asks for, by their catalogue names; a tool brings its skill with it.
    'skills', coalesce((
      SELECT jsonb_agg(s.id ORDER BY s.id) FROM skills s
      WHERE lower(s.name) IN (
        SELECT lower(e->>'name') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(rd->'skills') = 'array' THEN rd->'skills' ELSE '[]'::jsonb END) e
        UNION
        SELECT lower(e->>'skill') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(rd->'tools') = 'array' THEN rd->'tools' ELSE '[]'::jsonb END) e)), '[]'::jsonb),
    -- Its tools, each beside the skill it was read with, by the tool's name.
    'tools', coalesce((
      SELECT jsonb_agg(x.pair ORDER BY x.pair) FROM (
        SELECT DISTINCT ts.skill_id::text || ':' || ts.tool_id::text AS pair
        FROM tool_skills ts JOIN skills s ON s.id = ts.skill_id JOIN tools t ON t.id = ts.tool_id
        WHERE EXISTS (
          SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(rd->'tools') = 'array' THEN rd->'tools' ELSE '[]'::jsonb END) e
          WHERE lower(e->>'skill') = lower(s.name) AND lower(e->>'tool') = lower(t.name))) x), '[]'::jsonb))
  FROM (SELECT coalesce(p_facts->'reading', '{}'::jsonb) AS rd) x
  CROSS JOIN LATERAL (
    SELECT coalesce(rd->'pay'->>'period' IN ('hour', 'year')
             AND rd->'pay'->>'min' ~ '^[0-9]+([.][0-9]+)?$' AND rd->'pay'->>'max' ~ '^[0-9]+([.][0-9]+)?$'
             AND (rd->'pay'->>'min')::numeric > 0 AND (rd->'pay'->>'min')::numeric <= (rd->'pay'->>'max')::numeric
             AND (rd->'pay'->>'max')::numeric <= 1000000
             -- A band whose top is more than four times its bottom is a misprint in the posting ("$30 - $389hour"),
             -- not a band: no pay is said rather than a wrong one. The widest real bands read, across an
             -- employer's levels, run to a little over twice.
             AND (rd->'pay'->>'max')::numeric <= 4 * (rd->'pay'->>'min')::numeric, false) AS ok
  ) pay
$f$;

CREATE OR REPLACE FUNCTION posting_job_write(p_job uuid, p_want jsonb) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  UPDATE jobs SET
    company_id = (p_want->>'company_id')::uuid, factory_id = (p_want->>'factory_id')::uuid,
    occupation_id = coalesce((SELECT o.id FROM occupations o WHERE o.id = (p_want->>'occupation_id')::uuid), occupation_id),
    posted_as = p_want->>'title', employment_type = p_want->>'employment_type', shift = p_want->>'shift',
    pay_min = (p_want->>'pay_min')::integer, pay_max = (p_want->>'pay_max')::integer, pay_period = p_want->>'pay_period',
    apply_url = p_want->>'apply_url', posted_at = coalesce((p_want->>'posted_at')::timestamp, posted_at),
    undated = NULLIF(coalesce((p_want->>'undated')::boolean, false), false),
    level_word = p_want->>'level_word', level_rank = (p_want->>'level_rank')::smallint,
    requirements = NULLIF(p_want->'requirements', 'null'::jsonb),
    status = p_want->>'status', closed_reason = p_want->>'closed_reason', updated_at = now()
  WHERE id = p_job;
  IF p_want ? 'tools' THEN
    DELETE FROM job_tools WHERE job_id = p_job AND NOT (p_want->'tools' ? (skill_id::text || ':' || tool_id::text));
  END IF;
  DELETE FROM job_skills WHERE job_id = p_job AND NOT (p_want->'skills' ? skill_id::text);
  INSERT INTO job_skills (job_id, skill_id, required)
    SELECT p_job, s.id, true FROM skills s WHERE p_want->'skills' ? s.id::text
    ON CONFLICT (job_id, skill_id) DO NOTHING;
  IF p_want ? 'tools' THEN
    INSERT INTO job_tools (job_id, skill_id, tool_id)
      SELECT p_job, ts.skill_id, ts.tool_id FROM tool_skills ts WHERE p_want->'tools' ? (ts.skill_id::text || ':' || ts.tool_id::text)
      ON CONFLICT DO NOTHING;
  END IF;
END $f$;`;

async function main() {
  const file = JSON.parse(await readFile(input, 'utf8'));
  const makes = JSON.parse(await readFile(makesFile, 'utf8'));
  const catalogue = JSON.parse(await readFile(catalogueFile, 'utf8'));
  const problems = toolsProblems(file, makes, catalogue);
  if (problems.length > 0) {
    console.error(problems.join('\n'));
    console.error(`${input}: ${problems.length} problem${problems.length === 1 ? '' : 's'}.`);
    process.exit(1);
  }
  const pairs = file.tools.reduce((sum, tool) => sum + tool.skills.length, 0);
  const summary = `${file.tools.length} tools on ${new Set(file.tools.flatMap((tool) => tool.skills)).size} skills (${pairs} pairs)`;
  if (checkOnly) {
    console.log(`${input}: valid. ${summary}.`);
    return;
  }
  const sql = toolsSql(file, makes, input);
  await writeFile(output, sql);
  console.log(`${output}: ${sql.split('\n').length} lines. ${summary}.`);
}

// Run only when started as a script: the unit checks import the functions.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
