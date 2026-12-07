/**
 * A career's path, cut for drawing: by skill group (`groupRoute`: a career's
 * page and a company's version of it, as the connector tree) or into stops
 * down one line (`buildRoute`: the employer's editor of a version). Pure.
 *
 * The order itself is not decided here: the skills arrive in it (the server's
 * `routeOf`). What is derived here is never stored: the stops, and how much
 * is held.
 */

/** What a route needs of a skill: who it is, and the skill group it belongs to. */
export interface RouteSkillLike {
  id: string;
  group: { slug: string; name: string } | null;
}

/** Two or more neighbouring skills of one skill group: one line that opens and closes, its skills under it. */
export interface RouteSection<S> {
  kind: 'section';
  /** Steady for a path while its order holds: the group, and the skill the run opens with. */
  key: string;
  group: { slug: string; name: string };
  skills: S[];
}

/** A run of one: the skill's own row, with its group under its name. */
export interface RouteSingle<S> {
  kind: 'single';
  key: string;
  skill: S;
}

export type RouteStop<S> = RouteSection<S> | RouteSingle<S>;

/**
 * Cut a path into its stops. A section is a longest run of neighbouring skills
 * that share a skill group; a run of one is the skill by itself. A group the
 * route comes back to later is two stops with the same name. A skill no
 * taxonomy placed (no group) is always a stop of its own.
 */
export function buildRoute<S extends RouteSkillLike>(skills: readonly S[]): RouteStop<S>[] {
  const stops: RouteStop<S>[] = [];
  let run: S[] = [];
  const close = () => {
    if (run.length === 0) return;
    const first = run[0];
    if (run.length === 1 || !first.group) stops.push({ kind: 'single', key: first.id, skill: first });
    else stops.push({ kind: 'section', key: `${first.group.slug}:${first.id}`, group: first.group, skills: run });
    run = [];
  };
  for (const skill of skills) {
    const last = run[run.length - 1];
    if (last && (!skill.group || !last.group || skill.group.slug !== last.group.slug)) close();
    run.push(skill);
  }
  close();
  return stops;
}

/**
 * A path by skill group, as a career's page lists it: each group once, where
 * the route first reaches it, with its skills in the route's order under it.
 * Every group is a section, however few skills it holds, so the path reads as
 * one line per group; a skill no taxonomy placed (no group) is a stop of its
 * own. The key is the group's, steady while the career's groups are.
 */
export function groupRoute<S extends RouteSkillLike>(skills: readonly S[]): RouteStop<S>[] {
  const stops: RouteStop<S>[] = [];
  const sections = new Map<string, RouteSection<S>>();
  for (const skill of skills) {
    if (!skill.group) {
      stops.push({ kind: 'single', key: skill.id, skill });
      continue;
    }
    const found = sections.get(skill.group.slug);
    if (found) {
      found.skills.push(skill);
      continue;
    }
    const section: RouteSection<S> = { kind: 'section', key: skill.group.slug, group: skill.group, skills: [skill] };
    sections.set(skill.group.slug, section);
    stops.push(section);
  }
  return stops;
}

/** A route's skills again, in order. */
export function routeSkills<S>(route: readonly RouteStop<S>[]): S[] {
  return route.flatMap((stop) => (stop.kind === 'section' ? stop.skills : [stop.skill]));
}

/** A person's standing in a skill. */
export type RouteStatus = 'held' | 'learning' | 'none';

/** How much of a set of skills is held. Learning is counted apart and never as held. */
export interface Share {
  held: number;
  learning: number;
  total: number;
}

export function shareOf(skills: readonly { id: string }[], statusOf: (skillId: string) => RouteStatus): Share {
  let held = 0;
  let learning = 0;
  for (const skill of skills) {
    const status = statusOf(skill.id);
    if (status === 'held') held += 1;
    else if (status === 'learning') learning += 1;
  }
  return { held, learning, total: skills.length };
}

/** How many skills a route names as what comes after what a person holds: a route card, a goal on Profile, a career within reach. */
export const ROUTE_AHEAD = 3;

/**
 * What comes after what a person holds on a route: its first skills not held,
 * in the order they arrive (the route's). A skill being learned is not held,
 * so it can be one of them. With every skill held, nothing.
 *
 * `kept` are skills that keep their row whatever their standing: one marked a
 * moment ago on the page that lists them, so the list does not move under the
 * finger. A kept skill stands where the route has it; held, it is not one of
 * the `count`, so the skill after the last one listed comes into view.
 */
export function routeAhead<S extends { id: string }>(
  skills: readonly S[],
  statusOf: (skillId: string) => RouteStatus,
  count: number = ROUTE_AHEAD,
  kept?: ReadonlySet<string>
): S[] {
  const ahead: S[] = [];
  let taken = 0;
  for (const skill of skills) {
    const takes = statusOf(skill.id) !== 'held' && taken < count;
    if (takes) taken += 1;
    if (takes || kept?.has(skill.id)) ahead.push(skill);
  }
  return ahead;
}

/**
 * The first sentence of a line of the catalogue ("How it is learned"), for a
 * row that has room for one: up to the first full stop that ends a sentence.
 * A stop inside a number or a standard's name ("AWS D1.1", "OSHA 1910.132")
 * ends nothing, nor does one after a single letter ("U.S. Naval Academy") or
 * before a word that does not open a sentence. Null for nothing.
 */
export function firstSentence(text: string | null | undefined): string | null {
  const said = (text ?? '').trim();
  if (!said) return null;
  for (let at = said.indexOf('.'); at !== -1; at = said.indexOf('.', at + 1)) {
    const after = said.slice(at + 1);
    if (after === '') break;
    // A sentence ends at a stop followed by a space and a capital, a figure or an opening quote.
    if (!/^\s+["'“‘(]?[A-Z0-9]/.test(after)) continue;
    // "U.S." and "No." are no end: the word the stop closes is one letter, or a short form written with a stop.
    const word = /([A-Za-z]+)$/.exec(said.slice(0, at))?.[1] ?? '';
    const shortForm = /(^|[\s(.])([A-Za-z]\.)*[A-Za-z]$/.test(said.slice(0, at)) && word.length === 1;
    if (shortForm || SHORT_FORMS.has(word.toLowerCase())) continue;
    return said.slice(0, at + 1);
  }
  return said;
}

/** Words written with a stop that end no sentence. */
const SHORT_FORMS = new Set(['no', 'nos', 'vs', 'etc', 'inc', 'co', 'corp', 'ltd', 'st', 'mt', 'dr', 'mr', 'ms', 'sec', 'fig', 'approx']);
