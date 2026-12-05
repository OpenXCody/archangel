// The skills catalogue (data/skills/catalogue.json) and the migration made
// from it. `npm run test:unit`. No browser, no database.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MIGRATIONS } from '../../scripts/migrate.mjs';

interface CatalogueSkill {
  name: string;
  category: string;
  was?: string[];
  aliases?: string[];
  what: string;
  learned: string;
  tools?: string[];
}
interface Catalogue {
  categories: string[];
  skills: CatalogueSkill[];
  removed: { why: string; names: string[] }[];
}

const catalogue = JSON.parse(readFileSync('data/skills/catalogue.json', 'utf8')) as Catalogue;
// The catalogue's latest migration. 0033 was the first, 0048 the second, 0057 the third, 0059 the fourth, 0070 the
// fifth and 0095 the sixth; each is as it was applied.
const MIGRATION = 'migrations/0121_skills_catalogue_7.sql';
const SIXTH_MIGRATION = 'migrations/0095_skills_catalogue_6.sql';
const FIFTH_MIGRATION = 'migrations/0070_skills_catalogue_5.sql';
/** The skills a catalogue migration keeps, by name as its SQL writes them. */
const keptBy = (sql: string) => new Set([...sql.matchAll(/^INSERT INTO skills \(name, category\) SELECT '((?:[^']|'')+)',/gm)].map((m) => m[1]));

test('the skills migration is what the catalogue generates', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'skills-sql-'));
  try {
    // Named as the migration is: the builder writes a merge's makes step up to 0103 and its tools step after.
    const out = path.join(dir, path.basename(MIGRATION));
    execFileSync(process.execPath, ['scripts/build-skills-sql.mjs', 'data/skills/catalogue.json', out], { stdio: 'pipe' });
    assert.equal(
      readFileSync(out, 'utf8'),
      readFileSync(MIGRATION, 'utf8'),
      'run `node scripts/build-skills-sql.mjs` after editing data/skills/catalogue.json'
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a catalogue migration after 0103 moves a merged skill\'s tools, not its makes', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'skills-sql-'));
  try {
    const out = path.join(dir, '0999_skills_catalogue_next.sql');
    execFileSync(process.execPath, ['scripts/build-skills-sql.mjs', 'data/skills/catalogue.json', out], { stdio: 'pipe' });
    const sql = readFileSync(out, 'utf8');
    assert.doesNotMatch(sql, /skill_makes/);
    for (const table of ['tool_skills', 'user_skill_tools', 'job_tools', 'company_career_tools']) {
      assert.match(sql, new RegExp(`(UPDATE|INSERT INTO) ${table}\\b`), `the merge moves ${table}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every kept skill says what it is, how it is learned, and sits in a listed category', () => {
  const names = new Set<string>();
  for (const skill of catalogue.skills) {
    assert.ok(!names.has(skill.name), `${skill.name} is listed twice`);
    names.add(skill.name);
    assert.ok(catalogue.categories.includes(skill.category), `${skill.name}: unknown category ${skill.category}`);
    // What it is, then what a person who has it can do: two sentences at least.
    assert.match(skill.what, /\. A person who has it /, `${skill.name}: "what" says what a person who has it can do`);
    assert.ok(skill.learned.trim().endsWith('.'), `${skill.name}: "learned" is a sentence`);
    assert.ok((skill.tools ?? []).length <= 12, `${skill.name}: at most 12 tools`);
  }
  for (const category of catalogue.categories) {
    assert.ok(catalogue.skills.some((skill) => skill.category === category), `no skill in ${category}`);
  }
});

test('a stored skill is decided once: kept, merged into one skill, or removed', () => {
  const decided = new Map<string, string>();
  const decide = (name: string, how: string) => {
    assert.ok(!decided.has(name), `${name} is ${decided.get(name)} and also ${how}`);
    decided.set(name, how);
  };
  for (const skill of catalogue.skills) for (const was of skill.was ?? []) decide(was, `merged into ${skill.name}`);
  for (const group of catalogue.removed) {
    assert.ok(group.why.length > 20, 'a removal says why');
    for (const name of group.names) decide(name, 'removed');
  }
  // A kept name may not also be merged away or removed.
  for (const skill of catalogue.skills) assert.ok(!decided.has(skill.name), `${skill.name} is kept and ${decided.get(skill.name)}`);
});

test('the migration knows every stored name before it changes anything, adds what is missing and attaches nothing to a career', () => {
  const sql = readFileSync(MIGRATION, 'utf8');
  const at = (text: string) => {
    const index = sql.indexOf(text);
    assert.ok(index >= 0, `the migration has: ${text}`);
    return index;
  };
  // The loud stop comes before the first rename, removal, addition or change.
  const stop = at('RAISE EXCEPTION');
  for (const change of ['SELECT pg_temp.rename_skill(', 'DELETE FROM skills WHERE name IN', 'INSERT INTO skills (name, category)', 'UPDATE skills SET description']) {
    assert.ok(stop < at(change), `the check comes before: ${change}`);
  }
  at("IF current_setting('archangel.from_nothing', true) = 'on' THEN RETURN; END IF;");
  // Every kept skill is added when it is not stored, and every name the file decides is one the check knows.
  for (const skill of catalogue.skills) {
    const name = skill.name.replace(/'/g, "''");
    at(`INSERT INTO skills (name, category) SELECT '${name}',`);
    assert.match(sql, new RegExp(`INSERT INTO catalogue_names \\(name\\) VALUES .*\\('${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'\\)`), `${skill.name} is a known name`);
  }
  // A path is written in data/careers/paths.json: this migration writes none.
  assert.ok(!sql.includes('INSERT INTO occupation_skills'), 'the migration attaches no skill to a career');
  assert.ok(catalogue.skills.every((skill) => !('careers' in skill)), 'no skill carries "careers"');
  // A merge takes the merged skill's tools and the marks people put on them (a catalogue after 0103; its makes before).
  at('UPDATE tool_skills x SET skill_id = k,');
  // Next to each other, the catalogue first: the taxonomy places exactly the skills this one leaves.
  assert.match(readFileSync('scripts/migrate.mjs', 'utf8'), /'0048_skills_catalogue_2\.sql', '0049_skill_taxonomy_2\.sql'/);
  // The third restated the catalogue after the paths: it added other names and no skill, so no taxonomy follows it.
  const list = MIGRATIONS as string[];
  assert.ok(list.indexOf('0057_skills_catalogue_3.sql') > list.indexOf('0052_career_paths.sql'));
  // The fourth adds skills, so the taxonomy that places them is the next migration; so does the fifth.
  assert.match(readFileSync('scripts/migrate.mjs', 'utf8'), /'0059_skills_catalogue_4\.sql', '0060_skill_taxonomy_3\.sql'/);
  assert.match(readFileSync('scripts/migrate.mjs', 'utf8'), /'0070_skills_catalogue_5\.sql', '0071_skill_taxonomy_5\.sql'/);
  assert.match(readFileSync('scripts/migrate.mjs', 'utf8'), /'0095_skills_catalogue_6\.sql', '0096_skill_taxonomy_7\.sql'/);
  assert.match(readFileSync('scripts/migrate.mjs', 'utf8'), /'0121_skills_catalogue_7\.sql', '0122_skill_taxonomy_8\.sql'/);
});

test('the third migration added other names only: every skill it keeps was kept by the one before', () => {
  const before = readFileSync('migrations/0048_skills_catalogue_2.sql', 'utf8');
  const after = readFileSync('migrations/0057_skills_catalogue_3.sql', 'utf8');
  const kept = keptBy;
  assert.deepEqual([...kept(after)].sort(), [...kept(before)].sort());
  const lines = new Set(before.split('\n'));
  const fresh = after.split('\n').filter((line) => !lines.has(line));
  // What is new is other names, and the log of what a run did.
  const names = fresh.filter((line) => line.startsWith('INSERT INTO skill_aliases (alias_text, canonical_skill_id) SELECT '));
  assert.ok(names.length > 0 && names.length <= 40, `${names.length} other names added`);
  for (const line of fresh) assert.ok(!/^(UPDATE skills SET|DELETE FROM skills|SELECT pg_temp\.rename_skill)/.test(line), `nothing but names is new: ${line}`);
  // Said in the log: each name added, each one stored for another skill, and anything a restated catalogue put back.
  for (const action of ['name added', 'name not added', 'details restated', 'renamed, merged or removed']) assert.ok(after.includes(`'skills-catalogue', 'skill', '${action}'`), action);
});

// Read from the fourth's own file: the latest restates it with the fifth's skills added.
test('the fourth migration adds the skills of the military careers and changes no skill that was there', () => {
  const before = readFileSync('migrations/0057_skills_catalogue_3.sql', 'utf8');
  const after = readFileSync('migrations/0059_skills_catalogue_4.sql', 'utf8');
  const was = keptBy(before);
  const now = keptBy(after);
  for (const name of was) assert.ok(now.has(name), `${name} is still kept`);
  const added = [...now].filter((name) => !was.has(name));
  assert.equal(added.length, 66);
  assert.equal(now.size, 722);
  // Nothing is renamed, merged or removed that was not before: the lines that do so are the same lines.
  const acts = (sql: string) => sql.split('\n').filter((line) => /^(DELETE FROM skills WHERE name IN|SELECT pg_temp\.rename_skill)/.test(line));
  assert.deepEqual(acts(after), acts(before));
  // No skill that was there has its details restated: every new UPDATE is one of the added skills'.
  const lines = new Set(before.split('\n'));
  const fresh = after.split('\n').filter((line) => !lines.has(line));
  const updates = fresh.filter((line) => line.startsWith('  WHERE name = '));
  assert.equal(updates.length, 66);
  for (const line of updates) assert.ok(added.some((name) => line === `  WHERE name = '${name}'`), `only an added skill is described: ${line}`);
  // Two delivered skills were another name of one the catalogue has or adds: kept as other names.
  const also = (name: string) => catalogue.skills.find((skill) => skill.name === name)?.aliases ?? [];
  assert.ok(also('Bulk Chemical Transfer').includes('Bulk Fuel Handling'));
  assert.ok(also('Munitions Assembly').includes('Naval Mine Assembly'));
  // Each says how it is learned in its own words: the delivered file gave all of them one sentence.
  const learned = new Set(added.map((name) => catalogue.skills.find((skill) => skill.name === name.replace(/''/g, "'"))?.learned));
  assert.equal(learned.size, 66);
  for (const name of ['Diesel Engine Maintenance', 'Refrigeration System Repair', 'Radar System Maintenance', 'Steering and Suspension Repair', 'Munitions Serviceability Inspection']) {
    assert.ok(now.has(name), `${name} is in the catalogue`);
  }
  // The broad or misnamed ones were narrowed before they were loaded.
  for (const name of ['Wheeled Vehicle Maintenance', 'Powertrain and Drivetrain Repair', 'Munitions Inspection']) assert.ok(!now.has(name), `${name} is not a skill`);
});

test('the fifth migration adds the trades of the industries the catalogue lacked and changes no skill that was there but one tools line', () => {
  const before = readFileSync('migrations/0059_skills_catalogue_4.sql', 'utf8');
  const after = readFileSync(FIFTH_MIGRATION, 'utf8');
  const was = keptBy(before);
  const now = keptBy(after);
  for (const name of was) assert.ok(now.has(name), `${name} is still kept`);
  const added = [...now].filter((name) => !was.has(name));
  assert.equal(added.length, 301);
  assert.equal(now.size, 1023);
  // Five names come back from the removed list, three as skills of their own and two as earlier names
  // (renamed if a database still stores them); nothing else is renamed, merged or removed.
  const back = ['Sensory Evaluation', 'Capsule Filling', 'Shelf Life Testing', 'Extrusion Food', 'Mass Properties'];
  const removedBy = (sql: string) => new Set(sql.split('\n').filter((line) => line.startsWith('DELETE FROM skills WHERE name IN')).flatMap((line) => [...line.matchAll(/'((?:[^']|'')+)'/g)].map((m) => m[1])));
  assert.deepEqual([...removedBy(before)].filter((name) => !removedBy(after).has(name)).sort(), [...back].sort());
  assert.deepEqual([...removedBy(after)].filter((name) => !removedBy(before).has(name)), []);
  for (const name of ['Sensory Evaluation', 'Capsule Filling']) assert.ok(added.includes(name), `${name} is a skill again`);
  const renames = (sql: string) => sql.split('\n').filter((line) => line.startsWith('SELECT pg_temp.rename_skill('));
  const lines = new Set(before.split('\n'));
  assert.deepEqual(renames(after).filter((line) => !lines.has(line)).sort(), [
    "SELECT pg_temp.rename_skill('Extrusion Food', 'Food Extrusion Cooking');",
    "SELECT pg_temp.rename_skill('Mass Properties', 'Mass Properties Control');",
    "SELECT pg_temp.rename_skill('Shelf Life Testing', 'Shelf-Life Testing');",
  ]);
  assert.equal(renames(before).filter((line) => !renames(after).includes(line)).length, 0);
  // Every new description is an added skill's, but one: a tools line that named makes now names kinds of thing.
  const all = after.split('\n');
  const described = all
    .map((line, i) => ({ line, i }))
    .filter(({ line, i }) => line.startsWith('  WHERE name = ') && all.slice(i - 2, i + 2).some((part) => !lines.has(part)))
    .map(({ line }) => line.slice("  WHERE name = '".length, -1).replace(/''/g, "'"));
  assert.deepEqual(described.filter((name) => !added.includes(name.replace(/'/g, "''"))), ['Industrial Network Troubleshooting']);
  // The owner's word: a safety skill is not added (safety is ancillary).
  for (const name of ['Combustible Dust Control', 'Molten Metal Safety', 'Job Hazard Analysis', 'Process Hazard Analysis']) assert.ok(!now.has(name), `${name} is held back`);
  // A skill is the standard one; a brand is a make of it.
  for (const name of ['Banbury Mixing', 'Ultrasonic Welding', 'CNC Routing']) assert.ok(!now.has(name), `${name} is not a skill of its own`);
});

test('the sixth migration adds the skills the rebuilt areas found missing, takes one back from the removed list and folds J-STD-001 Soldering into Through-Hole Soldering', () => {
  const before = readFileSync(FIFTH_MIGRATION, 'utf8');
  const after = readFileSync(SIXTH_MIGRATION, 'utf8');
  const [was, now] = [keptBy(before), keptBy(after)];
  const added = [...now].filter((name) => !was.has(name));
  assert.equal(added.length, 136);
  assert.equal(now.size, 1158);
  assert.deepEqual([...was].filter((name) => !now.has(name)), ['J-STD-001 Soldering'], 'one skill leaves, into another');
  // Production Scheduling comes back from the removed list (the owner's decision), and no other removed name does:
  // the four others the areas proposed (Boring Mill Operation, Cycle Counting, Fatigue Testing, Fault Tree Analysis)
  // are still removed, and are on no path, until the owner says.
  const removedBy = (sql: string) => new Set(sql.split('\n').filter((line) => line.startsWith('DELETE FROM skills WHERE name IN')).flatMap((line) => [...line.matchAll(/'((?:[^']|'')+)'/g)].map((m) => m[1])));
  assert.deepEqual([...removedBy(before)].filter((name) => !removedBy(after).has(name)), ['Production Scheduling']);
  assert.deepEqual([...removedBy(after)].filter((name) => !removedBy(before).has(name)), []);
  for (const name of ['Boring Mill Operation', 'Cycle Counting', 'Fatigue Testing', 'Fault Tree Analysis']) assert.ok(removedBy(after).has(name), `${name} is still removed`);
  assert.ok(added.includes('Production Scheduling'));
  // The merge: the soldering standard is a make of both soldering skills now (data/skills/makes.json), and its old
  // skill's name and the name it was first loaded under find Through-Hole Soldering.
  const renames = (sql: string) => sql.split('\n').filter((line) => line.startsWith('SELECT pg_temp.rename_skill('));
  const lines = new Set(before.split('\n'));
  assert.deepEqual(renames(after).filter((line) => !lines.has(line)).sort(), [
    "SELECT pg_temp.rename_skill('IPC J-STD-001 Certification', 'Through-Hole Soldering');",
    "SELECT pg_temp.rename_skill('J-STD-001 Soldering', 'Through-Hole Soldering');",
  ]);
  const makes = JSON.parse(readFileSync('data/skills/makes.json', 'utf8')) as { skills: { skill: string; makes: string[] }[] };
  for (const skill of ['Through-Hole Soldering', 'Surface-Mount Soldering']) assert.ok(makes.skills.find((each) => each.skill === skill)?.makes.includes('J-STD-001'), `J-STD-001 is a make of ${skill}`);
  // Every new description is an added skill's, but one: a tools line that named the standard now names a kind of thing.
  const all = after.split('\n');
  const described = all
    .map((line, i) => ({ line, i }))
    .filter(({ line, i }) => line.startsWith('  WHERE name = ') && all.slice(i - 2, i + 2).some((part) => !lines.has(part)))
    .map(({ line }) => line.slice("  WHERE name = '".length, -1).replace(/''/g, "'"));
  assert.deepEqual(described.filter((name) => !added.includes(name.replace(/'/g, "''"))), ['IPC-A-610 Workmanship Inspection']);
  // A name that was another skill's other name and is a skill of its own now is that skill's alone.
  const also = (name: string) => catalogue.skills.find((skill) => skill.name === name)?.aliases ?? [];
  assert.ok(!also('Weld Joint Fit-Up').includes('Tack Welding'));
  assert.ok(!also('Circuit Design and Schematic Capture').includes('Circuit Simulation'));
});

test('the pass kept every name it folded or renamed, as an earlier name of the skill it became', () => {
  const became = new Map<string, string>();
  for (const skill of catalogue.skills) for (const was of skill.was ?? []) became.set(was, skill.name);
  const expected: [string, string][] = [
    ['Mastercam', 'CAM Programming'],
    ['Allen-Bradley PLC Programming', 'PLC Programming'],
    ['PLC Ladder Logic Programming', 'PLC Programming'],
    ['FANUC Robot Programming', 'Robot Programming'],
    ['KUKA Robot Programming', 'Robot Programming'],
    ['SolidWorks', '3D CAD Modeling'],
    ['CATIA', '3D CAD Modeling'],
    ['AutoCAD', '2D CAD Drafting'],
    ['LabVIEW Programming', 'Test Automation Programming'],
    ['Vericut Simulation', 'CNC Program Verification'],
    ['MT Yoke Technique', 'Magnetic Particle Testing'],
    ['AS9100 Quality System Requirements', 'Quality System Auditing'],
  ];
  for (const [was, name] of expected) assert.equal(became.get(was), name, `${was} became ${name}`);
  const names = new Set(catalogue.skills.map((skill) => skill.name));
  for (const added of ['CNC Turning', 'Injection Molding Machine Operation', 'Shot Peening', 'Thermal Spray Coating', 'Powder Coating', 'Control Panel Building', 'Dial Indicator Measurement', 'Pin and Plug Gauge Use', 'Surface Plate Inspection', 'Distributed Control System Operation']) {
    assert.ok(names.has(added), `${added} is in the catalogue`);
  }
  // No kept skill is named for one maker's product.
  for (const brand of ['FANUC', 'Allen-Bradley', 'Siemens', 'Mastercam', 'SolidWorks', 'AutoCAD', 'CATIA', 'LabVIEW', 'Vericut', 'KUKA', 'ABB ']) {
    assert.ok(![...names].some((name) => name.includes(brand)), `no skill is named for ${brand.trim()}`);
  }
});

const MEAT = ['Knife Sharpening and Steeling', 'Carcass Dressing', 'Carcass Fabrication', 'Humane Handling and Stunning', 'Meat Deboning and Trimming'];

test('the seventh migration removes the kill floor\'s and the meat cutter\'s skills and changes nothing else', () => {
  const before = readFileSync(SIXTH_MIGRATION, 'utf8');
  const after = readFileSync(MIGRATION, 'utf8');
  const [was, now] = [keptBy(before), keptBy(after)];
  assert.deepEqual([...now].filter((name) => !was.has(name)), [], 'no skill added');
  assert.deepEqual([...was].filter((name) => !now.has(name)).sort(), [...MEAT].sort());
  assert.equal(now.size, 1153);
  assert.equal(catalogue.skills.length, 1153);
  const removedBy = (sql: string) => new Set(sql.split('\n').filter((line) => line.startsWith('DELETE FROM skills WHERE name IN')).flatMap((line) => [...line.matchAll(/'((?:[^']|'')+)'/g)].map((m) => m[1])));
  assert.deepEqual([...removedBy(after)].filter((name) => !removedBy(before).has(name)).sort(), [...MEAT].sort());
  assert.deepEqual([...removedBy(before)].filter((name) => !removedBy(after).has(name)), [], 'nothing comes back from the removed list');
  const renames = (sql: string) => sql.split('\n').filter((line) => line.startsWith('SELECT pg_temp.rename_skill(')).sort();
  assert.deepEqual(renames(after), renames(before), 'no skill renamed or merged');
  // Work that is never ours (CLAUDE.md, "Coverage"): no career, military career, tool or path names these skills.
  const named = JSON.stringify([readFileSync('data/careers/paths.json', 'utf8'), readFileSync('data/careers/military/paths.json', 'utf8'), readFileSync('data/tools/tools.json', 'utf8')]);
  for (const name of MEAT) assert.ok(!named.includes(`"${name}"`), `${name} is named nowhere`);
  // The catalogue migration comes straight before its taxonomy's.
  const list = MIGRATIONS as string[];
  assert.equal(list.indexOf('0122_skill_taxonomy_8.sql'), list.indexOf('0121_skills_catalogue_7.sql') + 1);
});
