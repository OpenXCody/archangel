// Companies described as a whole: data/companies/descriptions.json held to the migration its builder generates
// (scripts/build-descriptions-sql.mjs, migrations/0105_company_descriptions.sql), and laid over every research file
// by the employer builder, so no later load puts back a description a research file wrote from one site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { applyDescriptions, buildSql, checkDescriptions, layDescriptions } from '../../scripts/build-descriptions-sql.mjs';
import { MIGRATIONS } from '../../scripts/migrate.mjs';

const FILE = 'data/companies/descriptions.json';
const MIGRATION = 'migrations/0105_company_descriptions.sql';
const DIR = 'data/employers';

interface Entry {
  name: string;
  description: string;
  was: string[];
}
interface Research {
  companies: { name: string; alsoKnownAs?: string[] | null; description?: string | null }[];
}
const file = JSON.parse(readFileSync(FILE, 'utf8')) as { companies: Entry[] };
const research: Record<string, Research> = Object.fromEntries(
  readdirSync(DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => [name, JSON.parse(readFileSync(`${DIR}/${name}`, 'utf8'))] as const)
    .filter(([, json]) => Array.isArray(json?.companies)),
);

test('the file is usable, and every description a research file gives one of its companies is one it replaces', () => {
  assert.deepEqual(checkDescriptions(file, research), []);
});

test('0105 is what the builder makes of the file, and stands in the runner after 0104', () => {
  assert.equal(readFileSync(MIGRATION, 'utf8'), buildSql(file), `run: node scripts/build-descriptions-sql.mjs --out ${MIGRATION}`);
  assert.equal(MIGRATIONS.indexOf('0105_company_descriptions.sql'), MIGRATIONS.indexOf('0104_points_replaced.sql') + 1);
});

test('0105 replaces only a description still word for word one a research file wrote, and deletes nothing', () => {
  const sql = readFileSync(MIGRATION, 'utf8');
  assert.match(sql, /IF btrim\(coalesce\(c\.description, ''\)\) IN \(SELECT jsonb_array_elements_text\(r->'was'\)\) THEN/);
  assert.equal(/\bDELETE\b/i.test(sql), false);
});

test('a description names no place a factory stands in that the one it replaces named', () => {
  // The words of a place in a replaced description (a capitalised word after "in", "at" or "near") are not in ours,
  // unless ours names the company's headquarters on purpose ("headquartered in").
  for (const e of file.companies) {
    const ours = e.description.replace(/headquartered in [A-Z][\w ]+/g, '');
    for (const was of e.was) {
      for (const [, place] of was.matchAll(/\b(?:in|at|near) (?:the |its |a )?([A-Z][a-z]+(?: [A-Z][a-z]+)*)/g)) {
        if (/^(Texas|East|Central|West|Americas)$/.test(place)) continue;
        assert.equal(ours.includes(place), false, `${e.name}: still names ${place}`);
      }
    }
    assert.equal(/\bTexas\b/.test(e.description) && e.name !== 'H-E-B', false, `${e.name}: names Texas`);
  }
});

test('the employer builder loads each company with its description, by its name or another name', () => {
  const raw = {
    companies: [
      { name: 'general motors', description: 'Builds SUVs at one plant in Arlington.' },
      { name: 'GM Arlington', alsoKnownAs: ['General Motors'], description: null },
      { name: 'Someone Else', description: 'Makes things.' },
    ],
  };
  const gm = file.companies.find((c) => c.name === 'General Motors');
  assert.ok(gm);
  const { raw: laid, used } = applyDescriptions(raw, file);
  assert.deepEqual(laid.companies.map((c: { description?: string | null }) => c.description), [gm.description, gm.description, 'Makes things.']);
  assert.deepEqual([...used], ['general motors']);
  assert.deepEqual(layDescriptions({ files: [raw] }, file).files[0], laid);
});
