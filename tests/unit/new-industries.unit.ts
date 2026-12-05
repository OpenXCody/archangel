import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { INDUSTRIES, industryLabel } from '../../shared/industry.js';
import { TAGS, factoryTags } from '../../shared/tags.js';
import {
  MAX_NEW_INDUSTRIES,
  NEW_INDUSTRY_NAME_MAX,
  cleanNewIndustryName,
  closestNewIndustries,
  madeTitle,
  makesLine,
  nearNewIndustry,
  newIndustryKey,
  newIndustryMatch,
  newIndustryPath,
  newIndustrySlug,
  reservedNewIndustry,
  saidToMake,
} from '../../shared/newIndustries.js';
import { readNewIndustries } from '../../server/lib/newIndustries.js';

/*
 * New industries (shared/newIndustries.ts; migration 0120): a label an admin gives a company by hand. The rules of a
 * name, which names are one label written twice, which names the product already says another way, and the one rule
 * of where a label shows: in place of the company's tags, never beside them.
 */

const name = (value: unknown) => cleanNewIndustryName(value).name ?? null;

test('a name is one or two words, kept in sentence case', () => {
  assert.equal(name('Housing'), 'Housing');
  assert.equal(name('  housing '), 'Housing');
  assert.equal(name('humanoid   robots'), 'Humanoid robots');
  assert.equal(name('Humanoid Robots'), 'Humanoid robots');
  // A word with capitals of its own is left as written.
  assert.equal(name('AI hardware'), 'AI hardware');
  assert.equal(name('eVTOL'), 'eVTOL');
  assert.equal(name('3D printing'), '3D printing');
  assert.equal(name('Agri-tech'), 'Agri-tech');
  for (const bad of ['', '   ', 'Three word label', 'x'.repeat(NEW_INDUSTRY_NAME_MAX + 1), '12345', 'Drones!', '<b>Drones</b>', 'Дроны', '-', null, undefined, 7, ['Drones']]) {
    assert.equal(name(bad), null, `${JSON.stringify(bad)} is no name`);
    assert.ok(cleanNewIndustryName(bad).problem, `${JSON.stringify(bad)} is told why`);
  }
  // Two labels typed as one are told so, in their own words.
  for (const two of ['Drones, Agriculture', 'Drones / Military', 'Drones; Housing']) {
    assert.match(cleanNewIndustryName(two).problem ?? '', /One new industry at a time/);
  }
  assert.equal(MAX_NEW_INDUSTRIES, 2);
});

test('a slug is the name in an address, and fits the database’s check', () => {
  assert.equal(newIndustrySlug('Housing'), 'housing');
  assert.equal(newIndustrySlug('Humanoid robots'), 'humanoid-robots');
  assert.equal(newIndustrySlug('AI hardware'), 'ai-hardware');
  assert.equal(newIndustrySlug('R&D tools'), 'r-and-d-tools');
  assert.equal(newIndustrySlug("Maker's kits"), 'maker-s-kits');
  assert.equal(newIndustryPath('humanoid-robots'), '/explore?tab=companies&industry=humanoid-robots');
  // Every name the rule passes makes a slug the table's CHECK takes (migration 0120).
  const sql = readFileSync(new URL('../../migrations/0120_new_industries.sql', import.meta.url), 'utf8');
  const check = /slug ~ '([^']+)'/.exec(sql)?.[1];
  assert.ok(check, 'the migration checks a slug');
  for (const given of ['Housing', 'humanoid robots', 'AI hardware', 'R&D tools', "Maker's kits", '3D printing', 'Agri-tech', 'eVTOL', 'A.I. chips', 'C++ tools']) {
    const cleaned = name(given);
    assert.ok(cleaned, `${given} is a name`);
    assert.match(newIndustrySlug(cleaned), new RegExp(check), `${given} has a slug the database takes`);
  }
});

test('two spellings of one label are near; two labels are not', () => {
  assert.equal(newIndustryKey('Drones'), newIndustryKey(' DRONE '));
  assert.equal(newIndustryKey('Humanoid robots'), newIndustryKey('humanoid-robot'));
  assert.equal(newIndustryKey('Batteries'), newIndustryKey('battery'));
  for (const [a, b] of [['Drone', 'Drones'], ['housing ', 'Housing'], ['Humanoid Robot', 'Humanoid robots'], ['Housng', 'Housing'], ['Agricuture', 'Agriculture'], ['Drones', 'drones']]) {
    assert.ok(nearNewIndustry(a, b), `${a} is near ${b}`);
    assert.ok(nearNewIndustry(b, a), `${b} is near ${a}`);
  }
  for (const [a, b] of [['Drones', 'Housing'], ['Drones', 'Agriculture'], ['Boats', 'Robots'], ['AI', 'EV'], ['Cars', 'Bars'], ['Humanoid robots', 'Industrial robots'], ['Housing', 'Hosting']]) {
    assert.ok(!nearNewIndustry(a, b), `${a} is not ${b}`);
  }
});

test('what is typed finds the closest labels first', () => {
  const labels = [{ name: 'Housing' }, { name: 'Humanoid robots' }, { name: 'Drones' }, { name: 'Robot arms' }, { name: 'Agriculture' }];
  const found = (typed: string) => closestNewIndustries(typed, labels).map((label) => label.name);
  assert.deepEqual(found('drones'), ['Drones']);
  assert.deepEqual(found(' DRONE'), ['Drones']);
  assert.deepEqual(found('hou'), ['Housing']);
  // A label that starts with what was typed, then one a later word of which does.
  assert.deepEqual(found('robot'), ['Robot arms', 'Humanoid robots']);
  assert.deepEqual(found('agricultur'), ['Agriculture']);
  assert.deepEqual(found('ships'), []);
  assert.deepEqual(found(''), []);
  assert.equal(newIndustryMatch('Housing', 'Housing'), 0);
  assert.equal(newIndustryMatch('housings', 'Housing'), 1);
  assert.equal(newIndustryMatch('hous', 'Housing'), 2);
});

test('a label takes no name the product already says another way', () => {
  // Every tag and sub-tag, by name and by slug, and every one of the 21 by its full name, short name and slug.
  for (const tag of TAGS) {
    assert.match(reservedNewIndustry(tag.name) ?? '', /is a tag already/, tag.name);
    assert.ok(reservedNewIndustry(tag.slug), tag.slug);
    assert.ok(reservedNewIndustry(tag.name.toUpperCase()), `${tag.name} in capitals`);
    for (const sub of tag.subs) {
      assert.match(reservedNewIndustry(sub.name) ?? '', new RegExp(`under ${tag.name}`), sub.name);
      assert.ok(reservedNewIndustry(sub.slug), sub.slug);
    }
  }
  for (const industry of INDUSTRIES) {
    assert.match(reservedNewIndustry(industry.name) ?? '', /is an industry already/, industry.name);
    assert.ok(reservedNewIndustry(industryLabel(industry.name)), industryLabel(industry.name));
    assert.ok(reservedNewIndustry(industry.slug), industry.slug);
  }
  // The owner's own second example: Military is a tag, so it is said as the tag, not made a label.
  assert.equal(reservedNewIndustry('Military'), '“Military” is a tag already.');
  assert.equal(reservedNewIndustry('vehicle'), '“Vehicles” is a tag already.');
  for (const free of ['Housing', 'Drones', 'Agriculture', 'Humanoid robots', 'Autonomy', 'Fusion']) {
    assert.equal(reservedNewIndustry(free), null, `${free} is free`);
  }
  // No label's slug can be read as a tag's: `?industry=` reads a tag first.
  for (const tag of TAGS) assert.ok(reservedNewIndustry(tag.slug.replace(/-/g, ' ')), `${tag.slug} cannot be a label's slug`);
});

test('labels are said in place of tags, never beside them', () => {
  const tags = factoryTags({ subsector: 'Transportation Equipment Manufacturing', companyName: 'Boeing' });
  assert.ok(tags.length >= 3, 'a company with three tags');
  // No label: exactly as before, the tags, each to the map.
  const plain = saidToMake([], tags);
  assert.deepEqual(plain.map((made) => made.name), ['Aircraft', 'Space', 'Military']);
  assert.ok(plain.every((made) => made.tag && !made.label && made.to.startsWith('/map?industry=')));
  assert.deepEqual(saidToMake(null, tags), plain);
  assert.deepEqual(saidToMake(undefined, tags), plain);
  assert.equal(makesLine([], tags), 'Aircraft · Space');
  assert.equal(makesLine(undefined, tags, 1), 'Aircraft');
  assert.equal(makesLine([], []), null);
  assert.ok(madeTitle(plain[0]), 'a tag’s chip says what puts a factory under it');

  // With labels: the labels alone, each to the Companies list narrowed to it, and no tag.
  const labels = [{ slug: 'drones', name: 'Drones' }, { slug: 'agriculture', name: 'Agriculture' }];
  const said = saidToMake(labels, tags);
  assert.deepEqual(said.map((made) => made.name), ['Drones', 'Agriculture']);
  assert.ok(said.every((made) => made.label && !made.tag));
  assert.deepEqual(said.map((made) => made.to), ['/explore?tab=companies&industry=drones', '/explore?tab=companies&industry=agriculture']);
  assert.equal(makesLine(labels, tags), 'Drones · Agriculture');
  // A line cut to one tag still says both labels: they are the company's whole answer.
  assert.equal(makesLine(labels, tags, 1), 'Drones · Agriculture');
  assert.equal(makesLine([labels[0]], []), 'Drones');
  assert.equal(madeTitle(said[0]), undefined);
  // Two at most, whatever a row carries.
  assert.equal(saidToMake([...labels, { slug: 'housing', name: 'Housing' }], tags).length, 2);
});

test('a write’s list is read whole or refused', () => {
  const read = (value: unknown) => {
    const wanted = readNewIndustries(value);
    return Array.isArray(wanted) ? wanted.map((label) => (label.insisted ? `${label.name}!` : label.name)) : wanted === undefined ? undefined : wanted.message;
  };
  assert.equal(read(undefined), undefined);
  assert.deepEqual(read(null), []);
  assert.deepEqual(read([]), []);
  assert.deepEqual(read(['drones', ' Humanoid  Robots ']), ['Drones', 'Humanoid robots']);
  assert.deepEqual(read([{ name: 'Drone', new: true }, 'Housing']), ['Drone!', 'Housing']);
  // The same label twice is said once.
  assert.deepEqual(read(['Drones', 'drones']), ['Drones']);
  assert.equal(read(['A', 'B', 'C']), 'A company takes up to two new industries.');
  assert.equal(read('Drones'), 'New industries are a list of up to two names.');
  assert.match(String(read(['Drones', 'Drone'])), /read as one new industry/);
  assert.match(String(read(['Three word label'])), /one or two words/);
  assert.match(String(read([42])), /one or two words/);
});

test('the migration is listed and safe to run again', () => {
  const runner = readFileSync(new URL('../../scripts/migrate.mjs', import.meta.url), 'utf8');
  const listed = [...runner.matchAll(/'(\d{4}_[a-z0-9_]+\.sql)'/g)].map((match) => match[1]);
  assert.ok(listed.includes('0120_new_industries.sql'), 'the runner lists it');
  // It writes to load_log and audit_log and names companies by name: after the migrations that made them.
  assert.ok(listed.indexOf('0120_new_industries.sql') > listed.findIndex((file) => file.startsWith('0117_')), 'after 0117');
  const sql = readFileSync(new URL('../../migrations/0120_new_industries.sql', import.meta.url), 'utf8');
  // Every statement that makes something says IF NOT EXISTS, OR REPLACE, or drops first.
  for (const line of sql.split('\n').filter((each) => /^CREATE /.test(each))) {
    assert.match(line, /IF NOT EXISTS|OR REPLACE|^CREATE TRIGGER/, line);
  }
  assert.match(sql, /DROP TRIGGER IF EXISTS company_new_industries_last/);
  // The one label it gives: the company by its exact name, only where it carries none, logged once.
  assert.match(sql, /c\.name = 'American Housing'/);
  assert.match(sql, /'new-industries'/);
  assert.equal((sql.match(/INSERT INTO company_new_industries/g) ?? []).length, 1);
  assert.equal(reservedNewIndustry('Housing'), null);
  assert.equal(name('Housing'), 'Housing');
});
