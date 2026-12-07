import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { INDUSTRIES } from '../../shared/industry.js';
import { filterTag, tagCaseSql, tagCodeCases } from '../../server/lib/tags.js';
import { COMPANY_TAGS, TAGS, TAG_BY_CODE, TAG_BY_SUBSECTOR, factoryTags, companyTagPool, companyTagsFrom, tagBySlug, tagLabel, type TagRef } from '../../shared/tags.js';

/*
 * The tags (shared/tags.ts) are a standard: each has one definition, every code and subsector reaches one that
 * exists, and real factories land where a person would put them. A change to a definition, a code or a company's
 * tags that moves one of the factories below fails here first.
 */

const known = (ref: TagRef) => {
  const tag = tagBySlug(ref.tag);
  return Boolean(tag) && (!ref.sub || Boolean(tag?.subs.some((sub) => sub.slug === ref.sub)));
};

test('every tag and sub-tag says what puts a factory under it', () => {
  assert.equal(TAGS.length, 15);
  const slugs = new Set<string>();
  for (const tag of TAGS) {
    assert.ok(!slugs.has(tag.slug), `${tag.slug} is defined once`);
    slugs.add(tag.slug);
    assert.ok(tag.definition.length > 20, `${tag.name} has a definition`);
    for (const sub of tag.subs) assert.ok(sub.definition.length > 10, `${tag.name} / ${sub.name} has a definition`);
  }
});

test('every code, subsector and company reaches a tag that exists', () => {
  for (const [prefix, ref] of TAG_BY_CODE) assert.ok(known(ref), `${prefix} → ${ref.tag}/${ref.sub ?? ''}`);
  for (const industry of INDUSTRIES) {
    const ref = TAG_BY_SUBSECTOR[industry.name];
    assert.ok(ref && known(ref), `${industry.name} has a tag`);
  }
  for (const [name, refs] of Object.entries(COMPANY_TAGS)) {
    assert.ok(refs.length > 0, `${name} has a tag`);
    for (const ref of refs) assert.ok(known(ref), `${name}: ${ref.tag}/${ref.sub ?? ''}`);
  }
  // No company is tagged Other: it is an admin's word, set on one record.
  assert.ok(!Object.values(COMPANY_TAGS).flat().some((ref) => ref.tag === 'other'));
  const file = JSON.parse(readFileSync(new URL('../../data/tags/companies.json', import.meta.url), 'utf8')) as { companies: Record<string, string[]> };
  assert.equal(Object.keys(file.companies).length, Object.keys(COMPANY_TAGS).length, 'no two companies of the file share a name');
});

const labels = (refs: TagRef[]) => refs.map(tagLabel);

test('real factories land where a person would put them', () => {
  const cases: [string, Parameters<typeof factoryTags>[0], string[]][] = [
    ['Boeing Everett (code 336411)', { naics: '336411', subsector: 'Transportation Equipment Manufacturing', companyName: 'Boeing' }, ['Aircraft']],
    ['a Boeing site with no code', { subsector: 'Transportation Equipment Manufacturing', companyName: 'Boeing' }, ['Aircraft', 'Space', 'Military']],
    ['SpaceX Hawthorne', { subsector: 'Transportation Equipment Manufacturing', companyName: 'SpaceX' }, ['Space']],
    ['Giga Texas', { subsector: 'Transportation Equipment Manufacturing', companyName: 'Tesla' }, ['Vehicles', 'Batteries']],
    ['an engine plant (336412)', { naics: '336412' }, ['Engines']],
    ['a satellite plant (336414)', { naics: '336414' }, ['Space']],
    ['a shipyard (336611)', { naics: '336611' }, ['Ships']],
    ['an ammunition plant (332992)', { naics: '332992', subsector: 'Fabricated Metal Product Manufacturing' }, ['Military']],
    ['a tank plant (336992)', { naics: '336992' }, ['Military']],
    ['Samsung Austin (334413)', { naics: '334413', companyName: 'Samsung Austin Semiconductor' }, ['Semiconductors']],
    ['Applied Materials', { subsector: 'Machinery Manufacturing', companyName: 'Applied Materials' }, ['Equipment']],
    ['a circuit board plant (334412)', { naics: '334412' }, ['Electronics']],
    ['a battery plant (335911)', { naics: '335911' }, ['Batteries']],
    ['a refinery (324110)', { naics: '324110' }, ['Refining']],
    ['a transformer plant (335311)', { naics: '335311' }, ['Energy']],
    ['a drug plant (325412)', { naics: '325412' }, ['Pharmaceuticals']],
    ['a device plant (339112)', { naics: '339112' }, ['Devices']],
    ['a machine shop (332710)', { naics: '332710' }, ['Machine shops']],
    ['a structural steel shop (332312)', { naics: '332312' }, ['Fab shops']],
    ['a forge (332111)', { naics: '332111' }, ['Fabrication']],
    ['a steel mill (331110)', { naics: '331110' }, ['Metals']],
    ['a cement plant (327310)', { naics: '327310' }, ['Building materials']],
    ['a box plant (322211)', { naics: '322211' }, ['Packaging']],
    ['a can plant (332431)', { naics: '332431' }, ['Packaging']],
    ['a resin plant (325211)', { naics: '325211' }, ['Plastics']],
    ['a gas plant (325120)', { naics: '325120' }, ['Chemicals']],
    ['a tire plant (326211)', { naics: '326211' }, ['Parts']],
    ['a meat plant (311611)', { naics: '311611' }, ['Food & Drink']],
    ['a brewery (312120)', { naics: '312120' }, ['Food & Drink']],
    ['a furniture plant (337122)', { naics: '337122' }, ['Consumer goods']],
    ['a tractor plant (333111)', { naics: '333111' }, ['Machinery']],
    ['a car plant (336111)', { naics: '336111' }, ['Vehicles']],
    ['a seat plant (336360)', { naics: '336360' }, ['Parts']],
    ['a bakery with no code', { subsector: 'Food Manufacturing', companyName: 'Bimbo Bakeries USA' }, ['Food & Drink']],
    ['an unknown chemical site', { subsector: 'Chemical Manufacturing' }, ['Chemicals']],
  ];
  for (const [what, factory, expected] of cases) assert.deepEqual(labels(factoryTags(factory)), expected, what);
  // A factory with nothing known has no tag, never a guess.
  assert.deepEqual(factoryTags({}), []);
});

test("a company's tags are its factories', the most common first", () => {
  const pool = companyTagPool([
    { naics: '336411', companyName: 'X' },
    { naics: '336411', companyName: 'X' },
    { naics: '336414', companyName: 'X' },
  ]);
  assert.deepEqual(labels(pool), ['Aircraft', 'Space']);
});

test("the server's SQL reads a factory's code as TAG_BY_CODE does: every prefix, longest first", () => {
  const sqlText = tagCaseSql('f.naics');
  const whens = [...sqlText.matchAll(/WHEN f\.naics LIKE '(\d+)%' THEN '([a-z-]+)'/g)].map((m) => [m[1], m[2]]);
  // Every prefix of the table, with its tag, and nothing else.
  assert.deepEqual(
    [...whens].sort((a, b) => a[0].localeCompare(b[0])),
    TAG_BY_CODE.map(([prefix, ref]) => [prefix, ref.tag]).sort((a, b) => a[0].localeCompare(b[0]))
  );
  assert.deepEqual(whens, tagCodeCases());
  // Longest first, so the first WHEN that matches is the longest prefix, as `factoryTags` picks it.
  for (let i = 1; i < whens.length; i++) assert.ok(whens[i - 1][0].length >= whens[i][0].length, `${whens[i - 1][0]} before ${whens[i][0]}`);
  for (const [prefix] of TAG_BY_CODE) {
    const code = prefix.padEnd(6, '9');
    const first = whens.find(([p]) => code.startsWith(p));
    assert.equal(first?.[1], factoryTags({ naics: code })[0]?.tag, code);
  }
  // A filter takes a tag's slug, never "Other", and nothing else.
  assert.equal(filterTag('aircraft'), 'aircraft');
  assert.equal(filterTag('other'), null);
  assert.equal(filterTag('Transportation Equipment Manufacturing'), null);
});

test("a company's line says what its factories' own codes say, as its page does, never its leading industry's alone", () => {
  // A shipbuilder files under Transportation Equipment, the industry Vehicles is read from when nothing else is known.
  const ships = companyTagsFrom({ name: 'Any Shipyard', industry: 'Transportation Equipment Manufacturing', codes: [{ naics: '336611', n: 2 }], uncoded: 0 });
  assert.equal(ships[0]?.tag, 'ships');
  assert.ok(!ships.some((ref) => ref.tag === 'vehicles'));
  // The most common first: two aircraft factories over one with no code of its own.
  const planes = companyTagsFrom({ name: 'Any Planemaker', industry: 'Transportation Equipment Manufacturing', codes: [{ naics: '336411', n: 2 }], uncoded: 1 });
  assert.equal(planes[0]?.tag, 'aircraft');
  // With no code given, the leading industry's tag, as before.
  assert.equal(companyTagsFrom({ name: 'Any Carmaker', industry: 'Transportation Equipment Manufacturing' })[0]?.tag, 'vehicles');
  // The same as the pool of the factories themselves.
  assert.deepEqual(
    companyTagsFrom({ name: 'Mixed', industry: 'Transportation Equipment Manufacturing', codes: [{ naics: '336611', n: 1 }, { naics: '336411', n: 3 }], uncoded: 0 }),
    companyTagPool([{ naics: '336611' }, { naics: '336411' }, { naics: '336411' }, { naics: '336411' }])
  );
});
