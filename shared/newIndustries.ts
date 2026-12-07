/**
 * New industries: a short label an admin gives a company by hand where the fifteen tags say too little of it
 * ("Housing" for a company that builds houses in a factory, where its tag says Materials). A company carries two at
 * most; a label is shared by every company it is given to. The labels live in the database (`new_industries`,
 * `company_new_industries`, migration 0120), not in code: this file holds only their rules, which the server checks a
 * write by and the admin's field shows before one is made.
 *
 * Where a company has any, they are what it is said to make, in place of its tags, wherever its tags are said
 * (`saidToMake`, `makesLine`). Its tags stay in the data and in every filter.
 *
 * `tests/unit/new-industries.unit.ts` holds the rules.
 */
import { INDUSTRIES, industryLabel } from './industry.js';
import { TAGS, tagBySlug, tagLabel, type TagRef } from './tags.js';

/** A label as every answer gives it. */
export interface NewIndustry {
  slug: string;
  name: string;
}

/** The most labels one company carries. */
export const MAX_NEW_INDUSTRIES = 2;
/** The longest name a label takes. */
export const NEW_INDUSTRY_NAME_MAX = 30;

/** What a name that cannot be a label's is told. */
export const NEW_INDUSTRY_NAME_RULE = 'A new industry is one or two words, such as “Housing” or “Humanoid robots”.';

/** A later word written "Robots" is "robots" in sentence case; one with capitals of its own ("EV", "eVTOL") is left. */
const titled = (word: string): boolean => /^[A-Z][a-z]+$/.test(word);

/**
 * A label's name as it is kept: spaces collapsed, one or two words of letters and digits, in sentence case (the first
 * letter a capital, a later word's capital taken down unless the word has capitals of its own: "AI hardware").
 * `problem` says why a name cannot be one.
 */
export function cleanNewIndustryName(value: unknown): { name: string; problem?: undefined } | { name?: undefined; problem: string } {
  if (typeof value !== 'string') return { problem: NEW_INDUSTRY_NAME_RULE };
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return { problem: 'Enter a name.' };
  // "Drones, Agriculture" is two labels, each given on its own.
  if (/[,;/|]/.test(text)) return { problem: 'One new industry at a time: a company takes up to two.' };
  if (text.length > NEW_INDUSTRY_NAME_MAX || !/^[A-Za-z0-9][A-Za-z0-9 &'.+-]*$/.test(text) || !/[A-Za-z]/.test(text)) return { problem: NEW_INDUSTRY_NAME_RULE };
  const words = text.split(' ');
  if (words.length > 2) return { problem: NEW_INDUSTRY_NAME_RULE };
  const [first, ...rest] = words;
  const name = [/^[a-z]/.test(first) && first === first.toLowerCase() ? first[0].toUpperCase() + first.slice(1) : first, ...rest.map((word) => (titled(word) ? word.toLowerCase() : word))].join(' ');
  if (!newIndustrySlug(name)) return { problem: NEW_INDUSTRY_NAME_RULE };
  return { name };
}

/** A label's place in an address (`?industry=humanoid-robots`): its name in lower case, a hyphen for anything that is not a letter or a digit. */
export function newIndustrySlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** A word without its plural: "drones" is "drone", "batteries" is "battery". */
function singular(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(ch|sh|ss|x|z)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** A name for comparing: whatever its letter case, spacing, hyphens and plurals. "Drones", "drone" and " DRONE " are one. */
export function newIndustryKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(singular)
    .join('');
}

/** How many single letters added, dropped or changed turn one text into the other. */
function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/**
 * Whether two names are near enough to be one label written twice: the same but for case, spacing or a plural
 * ("Drone" beside "Drones"), or a letter or two apart in a longer word ("Housng" beside "Housing").
 */
export function nearNewIndustry(a: string, b: string): boolean {
  const x = newIndustryKey(a);
  const y = newIndustryKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const short = Math.min(x.length, y.length);
  return short >= 5 && editDistance(x, y) <= (short >= 9 ? 2 : 1);
}

/**
 * How well a label answers what is being typed, lower the closer, or null when it does not: 0 the name itself in any
 * letter case, 1 the same but for spacing or a plural, 2 it starts with what was typed, 3 one of its words does,
 * 4 a near name, 5 it holds what was typed.
 */
export function newIndustryMatch(typed: string, name: string): number | null {
  const term = typed.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!term) return null;
  const said = name.toLowerCase();
  if (said === term) return 0;
  const key = newIndustryKey(term);
  const of = newIndustryKey(name);
  if (!key) return null;
  if (of === key) return 1;
  if (of.startsWith(key) || said.startsWith(term)) return 2;
  if (said.split(/[^a-z0-9]+/).some((word) => word.startsWith(term) || singular(word).startsWith(key))) return 3;
  if (nearNewIndustry(term, name)) return 4;
  return key.length >= 3 && of.includes(key) ? 5 : null;
}

/** The labels a typed name comes close to, the closest first; ties in the order given. */
export function closestNewIndustries<T extends { name: string }>(typed: string, labels: readonly T[]): T[] {
  return labels
    .map((label, index) => ({ label, index, rank: newIndustryMatch(typed, label.name) }))
    .filter((entry): entry is { label: T; index: number; rank: number } => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.label);
}

/**
 * Why a name cannot be a label's because the product already says it another way: a tag's or a sub-tag's name or
 * slug, or the name or slug of one of the 21 industries. `?industry=` reads a tag's slug first, so a label never
 * takes one. Null when the name is free.
 */
export function reservedNewIndustry(name: string): string | null {
  const key = newIndustryKey(name);
  const slug = newIndustrySlug(name);
  const is = (other: string) => newIndustryKey(other) === key || newIndustrySlug(other) === slug;
  for (const tag of TAGS) {
    if (is(tag.name) || tag.slug === slug) return `“${tag.name}” is a tag already.`;
    for (const sub of tag.subs) {
      if (is(sub.name) || sub.slug === slug) return `“${sub.name}” is a tag already, under ${tag.name}.`;
    }
  }
  for (const industry of INDUSTRIES) {
    if (is(industry.name) || is(industryLabel(industry.name)) || industry.slug === slug) return `“${industryLabel(industry.name)}” is an industry already.`;
  }
  return null;
}

/** Where a label leads: the Companies list narrowed to it. */
export function newIndustryPath(slug: string): string {
  return `/explore?tab=companies&industry=${encodeURIComponent(slug)}`;
}

/** One thing a company or a factory is said to make: the word, where it leads, and whether it is a label or a tag. */
export type Made = { name: string; to: string } & ({ label: NewIndustry; tag?: undefined } | { tag: TagRef; label?: undefined });

/**
 * What a company, or one of its factories, is said to make: the company's new industries where it has any (two at
 * most), in place of the tags; otherwise the tags given. Never both.
 */
export function saidToMake(labels: readonly NewIndustry[] | null | undefined, tags: readonly TagRef[]): Made[] {
  const own = (labels ?? []).slice(0, MAX_NEW_INDUSTRIES);
  if (own.length > 0) return own.map((label) => ({ name: label.name, to: newIndustryPath(label.slug), label }));
  return tags.map((tag) => ({ name: tagLabel(tag), to: `/map?industry=${encodeURIComponent(tag.tag)}`, tag }));
}

/** The same in one line ("Drones · Agriculture"; of tags, the first `most`), or null when nothing is known. */
export function makesLine(labels: readonly NewIndustry[] | null | undefined, tags: readonly TagRef[], most = 2): string | null {
  const made = saidToMake(labels, tags);
  return (made[0]?.label ? made : made.slice(0, most)).map((each) => each.name).join(' · ') || null;
}

/** What puts a factory under a chip's tag, for its tooltip; a label has no definition. */
export function madeTitle(made: Made): string | undefined {
  return made.tag ? tagBySlug(made.tag.tag)?.definition : undefined;
}
