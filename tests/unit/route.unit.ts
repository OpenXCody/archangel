// A career's path, cut for drawing (shared/route.ts): into stops, by skill
// group, how much of it is held and what comes after what is held (a seeker's
// route card, a goal on Profile); and what a career's page must never draw
// again. `npm run test:unit`. No browser, no database.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRoute, firstSentence, groupRoute, ROUTE_AHEAD, routeAhead, routeSkills, shareOf, type RouteStatus } from '../../shared/route';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const group = (slug: string) => ({ slug, name: slug.replace(/-/g, ' ') });
const skill = (id: string, slug: string | null) => ({ id, group: slug ? group(slug) : null });
const shape = (skills: { id: string; group: { slug: string; name: string } | null }[]) =>
  buildRoute(skills).map((stop) => (stop.kind === 'section' ? `${stop.group.slug}[${stop.skills.map((each) => each.id).join(' ')}]` : stop.skill.id));

test('a run of two or more skills of one group is a section; a run of one is the skill by itself', () => {
  assert.deepEqual(
    shape([skill('a', 'safety'), skill('b', 'basics'), skill('c', 'basics'), skill('d', 'gauges'), skill('e', 'gauges'), skill('f', 'gauges'), skill('g', 'setup')]),
    ['a', 'basics[b c]', 'gauges[d e f]', 'g']
  );
  assert.deepEqual(shape([]), []);
  assert.deepEqual(shape([skill('a', 'safety')]), ['a']);
  assert.deepEqual(shape([skill('a', 'safety'), skill('b', 'safety')]), ['safety[a b]']);
});

test('a group the route comes back to is two stops with the same name, and nothing joins them', () => {
  const route = buildRoute([skill('a', 'cnc'), skill('b', 'cnc'), skill('c', 'inspection'), skill('d', 'cnc'), skill('e', 'cnc'), skill('f', 'inspection')]);
  assert.deepEqual(
    route.map((stop) => stop.kind),
    ['section', 'single', 'section', 'single']
  );
  const [first, , second] = route;
  assert.ok(first.kind === 'section' && second.kind === 'section');
  assert.equal(first.group.name, second.group.name);
  assert.notEqual(first.key, second.key, 'each stop has its own key, so one opens without the other');
  assert.equal(new Set(route.map((stop) => stop.key)).size, route.length);
});

test('the order that arrives is the order kept: stops never sort and never regroup', () => {
  const skills = [skill('z', 'b'), skill('y', 'a'), skill('x', 'b'), skill('w', 'b'), skill('v', 'a')];
  assert.deepEqual(routeSkills(buildRoute(skills)).map((each) => each.id), ['z', 'y', 'x', 'w', 'v']);
  assert.deepEqual(shape(skills), ['z', 'y', 'b[x w]', 'v']);
});

test('a skill no taxonomy placed is a stop of its own, even beside another', () => {
  assert.deepEqual(shape([skill('a', null), skill('b', null), skill('c', 'basics'), skill('d', 'basics'), skill('e', null)]), ['a', 'b', 'basics[c d]', 'e']);
});

test('a section\'s key holds while marks change: it is the group and the skill the run opens with', () => {
  const skills = [skill('a', 'basics'), skill('b', 'basics'), skill('c', 'gauges')];
  assert.deepEqual(buildRoute(skills).map((stop) => stop.key), ['basics:a', 'c']);
  assert.deepEqual(buildRoute(skills).map((stop) => stop.key), buildRoute([...skills]).map((stop) => stop.key));
});

const path6 = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id }));

test('the share counts held skills; learning is counted apart and never as held', () => {
  const status: Record<string, RouteStatus> = { a: 'held', b: 'held', c: 'learning' };
  assert.deepEqual(shareOf(path6, (id) => status[id] ?? 'none'), { held: 2, learning: 1, total: 6 });
  assert.deepEqual(shareOf([], () => 'held'), { held: 0, learning: 0, total: 0 });
  assert.deepEqual(shareOf(path6, () => 'held'), { held: 6, learning: 0, total: 6 });
  // A skill the person holds that is not on this path is not counted.
  assert.deepEqual(shareOf([{ id: 'a' }], (id) => (id === 'zz' || id === 'a' ? 'held' : 'none')), { held: 1, learning: 0, total: 1 });
});

// One function orders a path (server/lib/route.ts). A reader that sorts
// occupation_skills itself would draw or pick from a path in another order
// than the page shows, which is what this ship removed.
test('no reader of a path writes the derived order out for itself', () => {
  const files = (dir: string): string[] =>
    readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? files(path.join(dir, entry.name)) : entry.name.endsWith('.ts') ? [path.join(dir, entry.name)] : []
    );
  const own = /group_position\s+(ASC\s+)?NULLS LAST|groupPosition\}\s+ASC NULLS LAST/;
  const found = [...files('server/routes'), ...files('server/lib')]
    // The route's one fragment, and the two reads of one group's skills (the taxonomy's tree, a skill's page), which are no path.
    .filter((file) => !['server/lib/route.ts', 'server/lib/taxonomy.ts', 'server/routes/skills.ts'].includes(file.split(path.sep).join('/')))
    .filter((file) => own.test(readFileSync(path.join(root, file), 'utf8')));
  assert.deepEqual(found, []);
});

test('the flow is gone: nothing draws a path by level columns', () => {
  const client = (dir: string): string[] =>
    readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? client(path.join(dir, entry.name)) : /\.(tsx?|css)$/.test(entry.name) ? [path.join(dir, entry.name)] : []
    );
  const said = client('client/src').filter((file) => /PathFlow|buildPath\(|\.path-flow|path-level/.test(readFileSync(path.join(root, file), 'utf8')));
  // The admin's path editor still lays a path out by level; it is replaced by the builder, in its own ship.
  assert.deepEqual(said.map((file) => file.split(path.sep).join('/')), ['client/src/components/admin/PathEditor.tsx']);
});

test('by group, a path is each group once, where the route first reaches it, with its skills in the route\'s order', () => {
  const grouped = (skills: { id: string; group: { slug: string; name: string } | null }[]) =>
    groupRoute(skills).map((stop) => (stop.kind === 'section' ? `${stop.group.slug}[${stop.skills.map((each) => each.id).join(' ')}]` : stop.skill.id));
  // A group the route comes back to is one section, and a group of one skill is a section too.
  assert.deepEqual(
    grouped([skill('a', 'cnc'), skill('b', 'cnc'), skill('c', 'inspection'), skill('d', 'safety'), skill('e', 'cnc'), skill('f', 'inspection')]),
    ['cnc[a b e]', 'inspection[c f]', 'safety[d]']
  );
  // A skill no taxonomy placed stands by itself, where it is.
  assert.deepEqual(grouped([skill('a', 'cnc'), skill('x', null), skill('b', 'cnc')]), ['cnc[a b]', 'x']);
  assert.deepEqual(grouped([]), []);
  // Each section is keyed by its group, so what a person opened holds while the career's groups do.
  const route = groupRoute([skill('a', 'cnc'), skill('c', 'inspection'), skill('b', 'cnc')]);
  assert.deepEqual(route.map((stop) => stop.key), ['cnc', 'inspection']);
  // Every skill is there once.
  assert.deepEqual(routeSkills(route).map((each) => each.id).sort(), ['a', 'b', 'c']);
});

/** Every source file of the client, as paths from the repository's root with forward slashes. */
const clientFiles = (dir = 'client/src'): string[] =>
  readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? clientFiles(`${dir}/${entry.name}`) : /\.(tsx?|css)$/.test(entry.name) ? [`${dir}/${entry.name}`] : []
  );
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

// The owner found NEXT and THEN, the column beside a career's skills and the line above them confusing. They are
// gone from the client, not hidden: no part draws them and no style is kept for them.
test('no skill is called next: nothing in the client draws NEXT or THEN, a column beside a path or a line above it', () => {
  const said = clientFiles().filter((file) => /NextUp|RouteSide|RouteLadder|RouteRow\b|data-next(?![-\w])|data-next-up|data-route-aside|route-row-word|route-side|route-next/.test(read(file)));
  assert.deepEqual(said, []);
});

// A career's page, a company's version of it and the trees they are drawn with ask nobody to sign in: the owner
// asked for no sign-in prompt there at all, and a loose line of text that asks is the mistake he named.
test("a career's page and its trees hold no way to sign in", () => {
  const pages = [
    'client/src/components/entity/OccupationDetailView.tsx',
    'client/src/components/entity/CareerVersionView.tsx',
    'client/src/components/route/SkillGroups.tsx',
    'client/src/components/route/CareerLadder.tsx',
    'client/src/components/reach/CivilianReach.tsx',
    'client/src/components/layout/Tree.tsx',
    'client/src/components/layout/Panel.tsx',
  ];
  for (const file of pages) assert.doesNotMatch(read(file), /signInPath|canSignIn|sign-in|Sign in/, file);
});

// A tree's root is the page's own record. A tree of skills and of careers within reach says what hangs off it;
// a ladder says the career's own name, among the careers beside it (the owner's decision).
test("a tree's root says what hangs off it, and a ladder's the career's name", () => {
  const roots = clientFiles()
    .flatMap((file) => [...read(file).matchAll(/<TreeRoot\b[^>]*>([^<]*)<\/TreeRoot>/g)].map((match) => `${file}: ${match[1].trim()}`))
    .sort();
  assert.deepEqual(roots, [
    "client/src/components/reach/CivilianReach.tsx: {plural(careers.length, 'career', 'careers')}",
    'client/src/components/route/CareerLadder.tsx: {title}',
  ]);
  // A path's skills are a branched menu with no root (SkillGroups): its heading says how many.
  // And every root in the client is one of those: none is written another way.
  const written = clientFiles().reduce((count, file) => count + (read(file).match(/<TreeRoot\b/g) ?? []).length, 0);
  assert.equal(written, roots.length);
});

// Everything arrives closed. What a person opened is kept for the way back alone (`useKept`: in memory, by the
// entry of the browser's history), so a page loaded again starts closed: none of the parts that open in place
// reads or writes browser storage.
test('what a person opened on a tree or the Skills list is never put in browser storage', () => {
  const parts = [
    'client/src/lib/kept.ts',
    'client/src/components/route/SkillGroups.tsx',
    'client/src/components/route/CareerLadder.tsx',
    'client/src/components/reach/CivilianReach.tsx',
    'client/src/components/explorer/SkillTree.tsx',
    'client/src/components/layout/Tree.tsx',
    'client/src/components/layout/Panel.tsx',
  ];
  for (const file of parts) assert.doesNotMatch(read(file), /lib\/storage|readStored|writeStored|sessionStorage|localStorage/, file);
  for (const file of ['client/src/components/route/SkillGroups.tsx', 'client/src/components/reach/CivilianReach.tsx', 'client/src/components/explorer/SkillTree.tsx']) {
    assert.match(read(file), /useKept</, `${file} keeps what is open with useKept`);
  }
});

// Fill means one thing in a tree: the root, or a skill a seeker holds. An open node says so by its ring's ink,
// its name and its line, so no rule for an open node gives its ring a fill (an open skill read as a held one).
test("an open node's ring is never filled", () => {
  const css = read('client/src/styles/globals.css');
  const open = [...css.matchAll(/([^{}]*\[data-open\][^{}]*\.tree-dot[^{}]*)\{([^}]*)\}/g)];
  assert.ok(open.length > 0, 'the stylesheet says how an open node is marked');
  for (const [, selector, body] of open) assert.doesNotMatch(body, /background/, selector.trim());
});

// A seeker's route: on a job's page and a civilian career's (the route card) and under a goal on Profile, the
// skills named are the first three not held, in the route's order (`routeAhead`), each with how it is learned
// cut to its first sentence (`firstSentence`).
test('what comes after what a person holds is the first three skills not held, in the order given', () => {
  assert.equal(ROUTE_AHEAD, 3);
  const none = () => 'none' as RouteStatus;
  const ids = (skills: { id: string }[]) => skills.map((each) => each.id).join(' ');
  assert.equal(ids(routeAhead(path6, none)), 'a b c');
  // Held skills are passed over wherever they stand; one being learned is still ahead.
  const status: Record<string, RouteStatus> = { a: 'held', c: 'held', d: 'learning' };
  assert.equal(ids(routeAhead(path6, (id) => status[id] ?? 'none')), 'b d e');
  // Fewer than three left is what is left; all held is nothing.
  assert.equal(ids(routeAhead(path6, (id) => (id === 'f' ? 'none' : 'held'))), 'f');
  assert.deepEqual(routeAhead(path6, () => 'held'), []);
  assert.deepEqual(routeAhead([], none), []);
  assert.equal(ids(routeAhead(path6, none, 2)), 'a b');
  // The skills are handed back as given: the caller's rows, whatever else they carry.
  const rows = [{ id: 'a', name: 'Blueprint Reading' }];
  assert.equal(routeAhead(rows, none)[0], rows[0]);
});

test('a skill marked on the page keeps its row, in its place, and the next one not held joins below', () => {
  const ids = (skills: { id: string }[]) => skills.map((each) => each.id).join(' ');
  // a was marked held here a moment ago: it stays where it stood, and three not held are still named.
  const afterOne: Record<string, RouteStatus> = { a: 'held' };
  assert.equal(ids(routeAhead(path6, (id) => afterOne[id] ?? 'none', ROUTE_AHEAD, new Set(['a']))), 'a b c d');
  const afterTwo: Record<string, RouteStatus> = { a: 'held', b: 'held' };
  assert.equal(ids(routeAhead(path6, (id) => afterTwo[id] ?? 'none', ROUTE_AHEAD, new Set(['a', 'b']))), 'a b c d e');
  // Its mark taken off again, the rows are as they were: nothing is listed twice.
  assert.equal(ids(routeAhead(path6, () => 'none', ROUTE_AHEAD, new Set(['a']))), 'a b c');
  // A skill held before the page was opened has no row to keep.
  assert.equal(ids(routeAhead(path6, (id) => afterOne[id] ?? 'none', ROUTE_AHEAD, new Set())), 'b c d');
  // Every skill held, the ones marked here still stand.
  assert.equal(ids(routeAhead(path6, () => 'held', ROUTE_AHEAD, new Set(['e', 'f']))), 'e f');
});

test('how a skill is learned is said by its first sentence, and a short form inside it ends nothing', () => {
  assert.equal(
    firstSentence('Taught in the first term of machining, welding and drafting programs at community colleges, and in most apprenticeships. Shown by making or inspecting a part to print.'),
    'Taught in the first term of machining, welding and drafting programs at community colleges, and in most apprenticeships.'
  );
  // One sentence is itself; nothing is nothing, and never an empty line.
  assert.equal(firstSentence('On the job in the first weeks; shown by passing a station qualification.'), 'On the job in the first weeks; shown by passing a station qualification.');
  assert.equal(firstSentence('No full stop'), 'No full stop');
  assert.equal(firstSentence(''), null);
  assert.equal(firstSentence('   '), null);
  assert.equal(firstSentence(null), null);
  assert.equal(firstSentence(undefined), null);
  // A number, a clause of a code and initials carry full stops of their own.
  assert.equal(
    firstSentence('Employer training as an authorized employee under OSHA 1910.147, with a yearly check of each procedure. Shown on the floor.'),
    'Employer training as an authorized employee under OSHA 1910.147, with a yearly check of each procedure.'
  );
  assert.equal(firstSentence('Welding programs teach AWS D1.1 structural code work. Shown by a bend test.'), 'Welding programs teach AWS D1.1 structural code work.');
  assert.equal(
    firstSentence('A naval architecture degree (Webb Institute, the U.S. Naval Academy and others), then a shipyard. The society publishes the methods.'),
    'A naval architecture degree (Webb Institute, the U.S. Naval Academy and others), then a shipyard.'
  );
  assert.equal(firstSentence('Taught by makers such as Lincoln Electric Co. Inc. in their own schools. Then on the job.'), 'Taught by makers such as Lincoln Electric Co. Inc. in their own schools.');
  // A sentence that ends on a code's number ends there.
  assert.equal(firstSentence('Employer training under OSHA 1910.132. Refreshed each year.'), 'Employer training under OSHA 1910.132.');
  // Outer space is not part of the sentence.
  assert.equal(firstSentence('  Learned on the job. Then tested.  '), 'Learned on the job.');
});

// The route card (components/route/RouteCard.tsx) is a seeker's alone: it is drawn only where the person's marks
// are (`useSkillMarks`, null for a visitor and for someone here to hire), on a job's page and a civilian career's,
// and nothing in it asks anyone to sign in. Its one action sets the career as a goal; it marks no skill.
test("the route card is a seeker's: drawn from their marks alone, with one action and no way to sign in", () => {
  const card = read('client/src/components/route/RouteCard.tsx');
  const code = card.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.doesNotMatch(code, /signInPath|canSignIn|sign-in|Sign in/);
  // Its words (CLAUDE.md, "Words").
  assert.match(code, /title="Your route"/);
  assert.match(code, />\s*Set as goal\s*</);
  assert.match(code, />Goal</);
  assert.match(code, /to="\/me"[^>]*>\s*Profile\s*</);
  // With none held the count alone: the figure is written only where a skill is held.
  assert.match(code, /share\.held > 0 \? \([\s\S]*?\{share\.held\} of \{share\.total\} held[\s\S]*?\) : \([\s\S]*?plural\(share\.total, 'skill', 'skills'\)/);
  // It reads marks and changes none: no toggle, and nothing calls a mark.
  assert.doesNotMatch(code, /SkillHeldToggle|marks\.mark\(|useMarkSkill/);
  // The two pages that draw it hand it the seeker's marks and draw it only when there are some; a military career has none.
  const career = read('client/src/components/entity/OccupationDetailView.tsx');
  assert.match(career, /\{marks && !service && <RouteCard /);
  const job = read('client/src/components/jobs/JobSkills.tsx');
  assert.match(job, /const card = marks && route\.length > 0 \? \(\s*<RouteCard /);
  // The same figure is said once: the Skills heading under the card leaves it to the card.
  assert.match(career, /<SkillGroups [^>]*heldSaid=\{Boolean\(marks\) && !service\}/);
  assert.match(read('client/src/components/route/SkillGroups.tsx'), /share\.held > 0 && !onlyNamed && !heldSaid/);
  // No other page draws it: a company's version of a career, a skill's and a tool's page have none.
  const drawn = clientFiles().filter((file) => /<RouteCard\b/.test(read(file)));
  assert.deepEqual(drawn.sort(), ['client/src/components/entity/OccupationDetailView.tsx', 'client/src/components/jobs/JobSkills.tsx']);
});

// A goal on Profile is a row that opens here: closed on arrival, kept for the way back, its figure never "0 of".
test('a goal on Profile opens in place, is kept for the way back and never says "0 of"', () => {
  const goals = read('client/src/components/me/GoalsSection.tsx');
  assert.match(goals, /useKept<Record<string, boolean>>\('goals', \{\}\)/);
  assert.match(goals, /aria-expanded=\{open\}/);
  assert.match(goals, /held > 0 \? \([\s\S]*?\{held\} of \{total\}[\s\S]*?skills held[\s\S]*?\) : \([\s\S]*?plural\(total, 'skill', 'skills'\)/);
  // Its rows are the route's rule, with the skills marked on the page kept.
  assert.match(goals, /routeAhead\(route, \(id\) => statusOf\(id\) \?\? 'none', undefined, marked\)/);
  // The ways on: the career's page at its skills, and Jobs narrowed to the career.
  assert.match(goals, /to=\{`\/occupations\/\$\{goal\.occupationId\}#skills`\}/);
  assert.match(goals, /to=\{`\/jobs\?career=\$\{goal\.occupationId\}`\}/);
  assert.doesNotMatch(goals, /lib\/storage|readStored|writeStored|sessionStorage|localStorage/);
});
