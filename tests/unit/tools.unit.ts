// The tools of the skills (data/tools/tools.json), the checks their builder
// makes (scripts/build-tools-sql.mjs) and the migration made from them; and the
// makes they were made from (data/skills/makes.json), kept as history.
// `npm run test:unit`. No browser, no database.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MIGRATIONS } from '../../scripts/migrate.mjs';

interface Tool {
  name: string;
  kind: string;
  company: string | null;
  companyAs: string | null;
  skills: string[];
  from: { skill: string; make: string }[];
  aliases: string[];
}
interface ToolsFile {
  note: string;
  kinds: string[];
  tools: Tool[];
}
interface MakesFile {
  skills: { skill: string; makes: string[] }[];
}

const BUILDER = 'scripts/build-tools-sql.mjs';
const TOOLS = 'data/tools/tools.json';
const MAKES = 'data/skills/makes.json';
const CATALOGUE = 'data/skills/catalogue.json';
// The tools' latest migration. 0103 is the first.
const MIGRATION = 'migrations/0103_tools.sql';

const tools = JSON.parse(readFileSync(TOOLS, 'utf8')) as ToolsFile;
const makes = JSON.parse(readFileSync(MAKES, 'utf8')) as MakesFile;
const catalogue = JSON.parse(readFileSync(CATALOGUE, 'utf8')) as { skills: { name: string; tools?: string[] }[] };
const copy = (): ToolsFile => JSON.parse(JSON.stringify(tools)) as ToolsFile;

/** Runs the builder's --check over a tools file and gives back how it ended and what it said. */
function check(file: ToolsFile): { ok: boolean; said: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'tools-check-'));
  try {
    const input = path.join(dir, 'tools.json');
    writeFileSync(input, JSON.stringify(file));
    const run = spawnSync(process.execPath, [BUILDER, '--check', input, MAKES, CATALOGUE], { encoding: 'utf8' });
    return { ok: run.status === 0, said: `${run.stdout}${run.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the tools migration is what the tools file generates', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tools-sql-'));
  try {
    const out = path.join(dir, 'out.sql');
    execFileSync(process.execPath, [BUILDER, TOOLS, MAKES, CATALOGUE, out], { stdio: 'pipe' });
    assert.equal(readFileSync(out, 'utf8'), readFileSync(MIGRATION, 'utf8'), 'run `node scripts/build-tools-sql.mjs` after editing data/tools/tools.json');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the last makes migration is still what the makes file generates: the history the tools point at', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'makes-sql-'));
  try {
    const out = path.join(dir, 'out.sql');
    execFileSync(process.execPath, ['scripts/history/build-makes-sql.mjs', MAKES, CATALOGUE, out], { stdio: 'pipe' });
    assert.equal(readFileSync(out, 'utf8'), readFileSync('migrations/0097_skill_makes_4.sql', 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the tools file passes the builder's check", () => {
  const result = check(tools);
  assert.ok(result.ok, result.said);
  assert.match(result.said, /valid\. 780 tools on 288 skills/);
});

test('every make of the makes file is in exactly one tool, and a tool serves the skills of its makes', () => {
  const pairs = new Map<string, string>();
  for (const tool of tools.tools) {
    for (const pair of tool.from) {
      const key = `${pair.skill}|${pair.make}`;
      assert.ok(!pairs.has(key), `${pair.make} of ${pair.skill} is in ${pairs.get(key)} and ${tool.name}`);
      pairs.set(key, tool.name);
    }
    assert.deepEqual([...new Set(tool.from.map((pair) => pair.skill))].sort(), [...tool.skills].sort(), tool.name);
  }
  const all = makes.skills.flatMap((entry) => entry.makes.map((make) => `${entry.skill}|${make}`));
  assert.equal(all.length, 1102);
  for (const key of all) assert.ok(pairs.has(key), `${key} is in a tool`);
  assert.equal(pairs.size, all.length);
});

test('names are unique in any letter case, each other name is one tool\'s, kinds are the six, and the small depth is all there is', () => {
  const names = new Set<string>();
  const aliases = new Map<string, string>();
  for (const tool of tools.tools) {
    assert.ok(!names.has(tool.name.toLowerCase()), `${tool.name} twice`);
    names.add(tool.name.toLowerCase());
    assert.ok(['machine', 'control', 'robot', 'instrument', 'software', 'standard'].includes(tool.kind), `${tool.name}: ${tool.kind}`);
    assert.ok(!(tool.company && tool.companyAs), `${tool.name} names a company and a maker`);
    // Name, kind, company, skills, other names, and where it came from: nothing more (the owner's decision).
    assert.deepEqual(Object.keys(tool).sort(), ['aliases', 'company', 'companyAs', 'from', 'kind', 'name', 'skills']);
    for (const alias of tool.aliases) {
      const owner = aliases.get(alias.toLowerCase());
      assert.ok(!owner || owner === tool.name, `${alias} is a name of ${owner} and ${tool.name}`);
      aliases.set(alias.toLowerCase(), tool.name);
    }
  }
  for (const [alias, owner] of aliases) assert.ok(!names.has(alias) || tools.tools.find((tool) => tool.name.toLowerCase() === alias)?.name === owner, `${alias} is a tool and a name of ${owner}`);
});

test('a skill that has tools does not also name them in what it is done with', () => {
  const doneWith = new Map(catalogue.skills.map((skill) => [skill.name, skill.tools ?? []]));
  for (const tool of tools.tools) {
    for (const pair of tool.from) {
      const named = (doneWith.get(pair.skill) ?? []).filter((line) => line.toLowerCase().includes(pair.make.toLowerCase()) || line.toLowerCase().includes(tool.name.toLowerCase()));
      assert.deepEqual(named, [], `${pair.skill}: "${named[0]}" names ${tool.name}; tools.json is where it is said`);
    }
  }
});

test('the check refuses a tools file that is not whole', async (t) => {
  const refused = (name: string, change: (file: ToolsFile) => void, saying: RegExp) =>
    t.test(name, () => {
      const file = copy();
      change(file);
      const result = check(file);
      assert.ok(!result.ok, `${name}: the check passed`);
      assert.match(result.said, saying);
    });
  await refused('a make that is in no tool', (file) => { file.tools[0].from = file.tools[0].from.slice(1); file.tools[0].from.length === 0 && file.tools.shift(); }, /is in no tool|made from no make/);
  await refused('a make in two tools', (file) => { file.tools[1].from.push(file.tools[0].from[0]); file.tools[1].skills = [...new Set([...file.tools[1].skills, file.tools[0].from[0].skill])]; }, /is in "/);
  await refused('a make the makes file does not have', (file) => { file.tools[0].from.push({ skill: file.tools[0].skills[0], make: 'No Such Make' }); }, /which the makes file does not have/);
  await refused('skills that are not the makes\' skills', (file) => { file.tools[0].skills.push('Blueprint Reading'); }, /are not the skills of the makes/);
  await refused('a skill the catalogue does not have', (file) => { file.tools[0].skills[0] = 'Not A Catalogue Skill'; }, /is not a skill in the catalogue/);
  await refused('a kind that is not one of the six', (file) => { file.tools[0].kind = 'gadget'; }, /has the kind "gadget"/);
  await refused('a name two tools have, in other letters', (file) => { file.tools[1].name = file.tools[0].name.toUpperCase(); }, /is the name of two tools|have one slug/);
  await refused('another name two tools have', (file) => { file.tools[0].aliases.push('Shared Name'); file.tools[1].aliases.push('shared name'); }, /is another name of/);
  await refused('a company and a maker both', (file) => { file.tools[0].company = 'Siemens'; file.tools[0].companyAs = 'Siemens'; }, /names both a company and a maker/);
  await refused('no list at all', (file) => { (file as { tools: unknown }).tools = {}; }, /"tools" must be a list/);
});

test('the migration carries the makes to tools, ties every row to its tool of its skill, stops before it loads, and keeps ids', () => {
  const sql = readFileSync(MIGRATION, 'utf8');
  const at = (text: string) => {
    const index = sql.indexOf(text);
    assert.ok(index >= 0, `the migration has: ${text}`);
    return index;
  };
  at('CREATE TABLE IF NOT EXISTS tools (');
  at('CREATE UNIQUE INDEX IF NOT EXISTS tools_slug_key ON tools (slug);');
  at('made_by uuid REFERENCES companies (id) ON DELETE SET NULL');
  at('CONSTRAINT tool_skills_skill_tool_key UNIQUE (skill_id, tool_id)');
  // A person's tool is of a skill they hold; a job's and a version's tool is of its skill.
  at('CONSTRAINT user_skill_tools_holding_fkey FOREIGN KEY (user_id, skill_id) REFERENCES user_skills (user_id, skill_id) ON DELETE CASCADE');
  at('CONSTRAINT user_skill_tools_tool_fkey FOREIGN KEY (skill_id, tool_id) REFERENCES tool_skills (skill_id, tool_id)');
  at('CONSTRAINT job_tools_tool_fkey FOREIGN KEY (skill_id, tool_id) REFERENCES tool_skills (skill_id, tool_id)');
  at('CONSTRAINT company_career_tools_tool_fkey FOREIGN KEY (skill_id, tool_id) REFERENCES tool_skills (skill_id, tool_id)');
  // The loud stop comes before the first tool is written; a stored tool is found by its slug and keeps its id.
  const stop = at('RAISE EXCEPTION');
  assert.ok(stop < at('INSERT INTO tools (slug, name, kind, made_by, company_as, aliases)'));
  at('WHERE NOT EXISTS (SELECT 1 FROM tools t WHERE t.slug = f.slug);');
  // The company is found in the database it meets, and a company that is not found is said.
  at('(SELECT c.id FROM companies c WHERE c.name = f.company)');
  at("'company not found', true");
  // Only where the makes are still stored: then carried and dropped.
  const carry = at("IF to_regclass('public.skill_makes') IS NULL THEN RETURN; END IF;");
  for (const step of ['INSERT INTO job_tools', 'INSERT INTO company_career_tools', 'INSERT INTO user_skill_tools', 'UPDATE intake_records r SET facts', 'DROP TABLE skill_makes;']) {
    assert.ok(carry < at(step), `${step} is inside the carry`);
  }
  assert.ok(at('DROP TABLE job_makes;') < at('DROP TABLE skill_makes;'));
  assert.ok(!/DELETE FROM tools\b/.test(sql), 'the migration deletes no tool');
  // The pipeline's three functions write tools, and a snapshot that names none leaves a job's tools alone.
  for (const fn of ['posting_job_snapshot', 'posting_job_wanted', 'posting_job_write']) at(`CREATE OR REPLACE FUNCTION ${fn}(`);
  at("IF p_want ? 'tools' THEN");
  assert.ok(!/job_makes|skill_makes/.test(sql.slice(at('CREATE OR REPLACE FUNCTION posting_job_snapshot('))), 'no function names a makes table');
  // One row per tool, in the file's order.
  const rows = sql.slice(at('INSERT INTO tools_file'), at('DROP TABLE IF EXISTS pg_temp.tool_skills_file')).split('\n').filter((line) => line.startsWith('  ('));
  assert.equal(rows.length, tools.tools.length);
});

test("the migration is in the runner's list after 0102, and the tables are in the schema", () => {
  // Straight after 0102; what follows it may change.
  const runner = readFileSync('scripts/migrate.mjs', 'utf8');
  assert.match(runner, /'0102_texas_hubs_3\.sql',\s*(\/\/[^\n]*\n\s*)*'0103_tools\.sql'[,\]]/);
  assert.ok(MIGRATIONS.indexOf('0103_tools.sql') > MIGRATIONS.indexOf('0102_texas_hubs_3.sql'));
  const schema = readFileSync('server/db/schema.ts', 'utf8');
  for (const table of ['tools', 'tool_skills', 'user_skill_tools', 'job_tools', 'company_career_tools']) assert.match(schema, new RegExp(`pgTable\\(\\s*'${table}'`), table);
  for (const table of ['skill_makes', 'user_skill_makes', 'job_makes', 'company_career_makes']) assert.doesNotMatch(schema, new RegExp(`pgTable\\(\\s*'${table}'`), table);
});

test("a tool's slug is the server's and the builder's alike", async () => {
  const { toolSlug: built } = (await import('../../scripts/build-tools-sql.mjs')) as { toolSlug: (name: string) => string };
  const { toolSlug: served } = await import('../../server/lib/tools.js');
  for (const tool of tools.tools) assert.equal(served(tool.name), built(tool.name), tool.name);
  assert.equal(built('Bühler die casting machines'), 'buhler-die-casting-machines');
  assert.equal(built('STAR-CCM+'), 'star-ccm-plus');
});
