import { useId, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight } from '@/components/ui/icons';
import { levelName } from '../../lib/stages';
import { SkillMark } from '../account/SkillStatusButton';
import { atlasSections } from '@shared/atlas';
import { groupRoute } from '@shared/route';
import { cn, focusRing, segmentClass, segmentedClass } from '@/lib/utils';
import { useKept } from '../../lib/kept';
import { SecondLine } from '../path/SkillTag';
import { shareOf, type MarkStatus, type PlacedSkill, type SkillMarks } from '../path/model';

interface Group {
  key: string;
  name: string;
  skills: PlacedSkill[];
}

/** What a person has open in the tree: skill groups by key, skills' cards by skill, and a version's left-out skills. */
interface Opened {
  groups: Record<string, boolean>;
  cards: Record<string, boolean>;
  leftOut: boolean;
}

const CLOSED: Opened = { groups: {}, cards: {}, leftOut: false };

/** The open cards, without those of these skills. */
function without(cards: Record<string, boolean>, skills: readonly PlacedSkill[]): Record<string, boolean> {
  const gone = new Set(skills.map((skill) => skill.id));
  return Object.fromEntries(Object.entries(cards).filter(([skillId]) => !gone.has(skillId)));
}

interface SkillGroupsProps {
  /** The path's skills, in the route's order (the server's `routeOf`): never reordered here. */
  skills: readonly PlacedSkill[];
  /** A seeker's marks, read and never changed: without them no mark and no figure but a group's size. */
  marks: SkillMarks | null;
  /** Whose tree this is, for the way back to it (`useKept`): the career, or the career at a company. */
  keepAs: string;
  /**
   * A company's version: the skills of the standard path it leaves out. They
   * are the root's last node, "Left out of the standard", which opens its
   * card of their names.
   */
  leftOut?: readonly { id: string; name: string }[];
  /** What stands above the heading inside the section (a note that the marks could not be read). */
  before?: ReactNode;
  /** On a job: the skills its posting names. With some, a switch shows them first and the whole path a tap away. */
  named?: ReadonlySet<string>;
}

/**
 * A career's skills (`#skills`), drawn as the same connector tree as where it
 * leads (`Tree`, `components/layout/Tree.tsx`): the heading, with a seeker's
 * count beside it once they hold a skill ("2 of 24 held"; never "0 of") and
 * "Open all" at its right, then one frame holding the tree. Nothing else:
 * no sentence, and nothing that asks anyone to sign in.
 *
 * The root is the career, said as what hangs off it ("24 skills": the page's
 * heading has its name). An elbow runs to each skill group, in the order the
 * route first reaches it, each one row: the group's name and its size
 * straight after it ("Shop basics · 2 skills"; "1 of 2 held" for a seeker
 * who holds some of it).
 *
 * A group is a node that opens its own branch: its skills, in the route's
 * order, each on an elbow off the group's own spine, straight under the group
 * and indented, at every width, the groups after it following straight after
 * its last skill. A skill is a node that opens its card under itself
 * (`SkillPreview`), the skill's line running into the card. Opening one
 * closes no other, so nothing a person presses moves from under their finger;
 * a card closes with its group. Every group arrives open and every card closed,
 * for everyone; going Back to the page returns it as it was left (`useKept`).
 *
 * A company's version that leaves skills of the standard out ends in one more
 * node off the root, "Left out of the standard", which opens their names as
 * its card.
 *
 * A seeker's held skills carry the product's mark on their node in place of
 * the ring; nothing else about them changes. No skill is called next or then.
 */
export function SkillGroups({ skills, marks, keepAs, leftOut = [], before, named }: SkillGroupsProps) {
  const headingId = useId();
  const base = useId();
  const route = useMemo(() => groupRoute(skills), [skills]);
  const groups: Group[] = useMemo(
    () =>
      route.map((stop) =>
        stop.kind === 'section'
          ? { key: stop.key, name: stop.group.name, skills: [...stop.skills] }
          : // A skill no taxonomy placed stands in a group of its own name.
            { key: stop.key, name: stop.skill.name, skills: [stop.skill] }
      ),
    [route]
  );
  // The groups as the Atlas places them: Fundamentals, then each field the path reaches, in the wheel's order.
  const sections = useMemo(() => atlasSections(groups), [groups]);
  const ready = marks && !marks.pending ? marks : null;
  const share = ready ? shareOf(skills, ready) : null;

  // What is open: every group when the page arrives, and as the person left it when they come Back to it.
  // Every group arrives open (the owner's decision: a group holds one to three skills more often than not, and a
  // page of closed groups shows the word "skills" and no skill). A skill's card arrives closed.
  const arrives: Opened = { ...CLOSED, groups: Object.fromEntries(groups.map((group) => [group.key, true])) };
  const [opened, setOpened] = useKept<Opened>(`skills ${keepAs}`, arrives);
  const allOpen = groups.every((group) => opened.groups[group.key]);
  const toggleGroup = (group: Group) =>
    setOpened((current) => {
      const closing = Boolean(current.groups[group.key]);
      return {
        ...current,
        groups: { ...current.groups, [group.key]: !closing },
        // A group that closes closes the cards inside it, so it opens again as it arrived.
        cards: closing ? without(current.cards, group.skills) : current.cards,
      };
    });
  const toggleAll = () =>
    setOpened((current) => ({
      ...current,
      groups: Object.fromEntries(groups.map((group) => [group.key, !allOpen])),
      cards: allOpen ? {} : current.cards,
    }));
  const toggleSkill = (skillId: string) => setOpened((current) => ({ ...current, cards: { ...current.cards, [skillId]: !current.cards[skillId] } }));
  const toggleLeftOut = () => setOpened((current) => ({ ...current, leftOut: !current.leftOut }));

  // On a job: the posting's own skills first, the whole path a tap away.
  const [onlyNamed, setOnlyNamed] = useState(Boolean(named && named.size > 0));
  // Showing the posting's own, each would say "In this posting" again: the switch has said it.
  const showing = (group: Group) =>
    onlyNamed && named ? group.skills.filter((skill) => named.has(skill.id)).map((skill) => ({ ...skill, note: null })) : group.skills;

  const groupBlock = (group: Group) => {
    const shown = showing(group);
    if (shown.length === 0) return null;
    const index = groups.indexOf(group);
    const isOpen = Boolean(opened.groups[group.key]);
    const held = ready ? shareOf(group.skills, ready).held : 0;
    const branchId = `${base}-group-${index}`;
    // The trunk is lit down to the last skill opened, so the line runs to what was picked.
    const lastOpen = shown.reduce((last, skill, i) => (opened.cards[skill.id] ? i : last), -1);
    return (
      <div key={group.key} className="branch-group" data-route-section={group.key} data-open={isOpen || undefined}>
        <h3>
          <button
            type="button"
            className={cn('branch-group-head', focusRing)}
            aria-expanded={isOpen}
            aria-controls={branchId}
            onClick={() => toggleGroup(group)}
          >
            <span className="min-w-0 break-words">{group.name}</span>
            <span className="shrink-0 text-[13px] font-normal tabular-nums text-text-3" data-group-figure>
              {held > 0 ? `${held} of ${group.skills.length}` : group.skills.length}
            </span>
            {!isOpen && <ChevronDown aria-hidden="true" className="ml-auto h-4 w-4 shrink-0 text-text-3" />}
          </button>
        </h3>
        {isOpen && (
          <ul id={branchId} className="branch" aria-label={group.name}>
            {shown.map((skill, i) => (
              <SkillRow
                key={skill.id}
                skill={skill}
                status={ready ? ready.statusOf(skill.id) : null}
                open={Boolean(opened.cards[skill.id])}
                lit={i < lastOpen}
                detailId={`${base}-skill-${skill.id}`}
                onToggle={() => toggleSkill(skill.id)}
              />
            ))}
          </ul>
        )}
      </div>
    );
  };

  return (
    <section id="skills" aria-labelledby={headingId} className="mt-3 min-w-0 scroll-mt-20 overflow-clip rounded-2xl bg-surface shadow-raise" data-skills-section>
      {before}
      <div className="flex items-center justify-between gap-3 px-4 pb-1 pt-3 sm:px-5">
        <h2 id={headingId} className="text-[15px] font-medium text-text-3">
          Skills <span className="tabular-nums">· {skills.length}</span>
          {share && share.held > 0 && (
            <span className="ml-2 text-sm font-normal tabular-nums text-text-3" data-held-count>
              {share.held} of {share.total} held
            </span>
          )}
        </h2>
        {groups.length > 1 && (
          <button
            type="button"
            aria-expanded={allOpen}
            onClick={toggleAll}
            className={cn('-mr-2 min-h-10 rounded-lg px-2 text-[13px] font-medium text-text-2 transition-colors hover:text-text-1', focusRing)}
            data-route-open-all
          >
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>
      {named && named.size > 0 && (
        <div className={cn(segmentedClass, 'mx-4 mt-2 flex sm:mx-5')} role="group" aria-label="Which skills">
          {[true, false].map((only) => (
            <button
              key={String(only)}
              type="button"
              aria-pressed={onlyNamed === only}
              onClick={() => setOnlyNamed(only)}
              className={cn(segmentClass, 'flex-1')}
            >
              {only ? `In this posting · ${named.size}` : `All ${skills.length}`}
            </button>
          ))}
        </div>
      )}
      <div className="min-w-0 px-4 pb-4 sm:px-5" data-skill-groups="" data-skill-tree="">
        {sections.map((section) => {
          const blocks = section.groups.map((group) => groupBlock(group)).filter(Boolean);
          if (blocks.length === 0) return null;
          return (
            <div key={section.key ?? 'unplaced'} data-atlas-section={section.key ?? undefined}>
              {section.name !== null && <p className="branch-part">{section.name}</p>}
              {blocks}
            </div>
          );
        })}
        {leftOut.length > 0 && !onlyNamed && (
          <div className="branch-group" data-left-out="" data-open={opened.leftOut || undefined}>
            <h3>
              <button type="button" className={cn('branch-group-head', focusRing)} aria-expanded={opened.leftOut} aria-controls={`${base}-left-out`} onClick={toggleLeftOut}>
                <span className="min-w-0">Left out of the standard</span>
                <span className="shrink-0 text-[13px] font-normal tabular-nums text-text-3">{leftOut.length}</span>
                {!opened.leftOut && <ChevronDown aria-hidden="true" className="ml-auto h-4 w-4 shrink-0 text-text-3" />}
              </button>
            </h3>
            {opened.leftOut && (
              <p id={`${base}-left-out`} className="pb-2 pl-3.5 text-sm leading-relaxed text-text-2" data-left-out-names="">
                {leftOut.map((skill) => skill.name).join(' · ')}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** What a screen reader hears after a skill's name, for a seeker. */
const SAID: Record<MarkStatus, string> = { held: ', held', learning: ', learning', none: ', not held' };

/**
 * One skill, hung off its group's trunk by a rounded elbow: its name, the seeker's mark after it where they hold it
 * or are learning it, and its second line (a company's tools, "Added", "In this posting"). Pressed, its elbow lights
 * and what it is opens straight under it, with no frame.
 */
function SkillRow({
  skill,
  status,
  open,
  lit,
  detailId,
  onToggle,
}: {
  skill: PlacedSkill;
  status: MarkStatus | null;
  open: boolean;
  /** The trunk beside this row is lit: a skill further down is open. */
  lit: boolean;
  detailId: string;
  onToggle: () => void;
}) {
  const level = levelName(skill.level);
  return (
    <li
      className="branch-item"
      data-skill-tag={skill.id}
      data-status={status ?? undefined}
      data-added={skill.added || undefined}
      data-chosen={open || undefined}
      data-lit={lit || undefined}
    >
      <button type="button" className={cn('branch-skill', focusRing)} aria-expanded={open} aria-controls={detailId} onClick={onToggle}>
        <span className="min-w-0">
          <span className="inline-flex flex-wrap items-center gap-x-2 [overflow-wrap:anywhere]">
            {skill.name}
            {status && status !== 'none' && <SkillMark status={status} />}
            {status && <span className="sr-only">{SAID[status]}</span>}
          </span>
          <SecondLine skill={skill} />
        </span>
      </button>
      {open && (
        <div id={detailId} className="branch-detail" data-skill-preview={skill.id}>
          {skill.description && <p data-preview-description="">{skill.description}</p>}
          {skill.howLearned && (
            <>
              <p className="mt-2 text-[12px] font-medium text-text-3">How it is learned</p>
              <p data-preview-learned="">{skill.howLearned}</p>
            </>
          )}
          {level && (
            <p className="mt-2 text-[12px] text-text-3" data-preview-level>
              {level}
            </p>
          )}
          <Link to={`/skills/${skill.id}`} className={cn('mt-2 inline-flex min-h-10 items-center gap-1 text-sm font-medium text-text-1 underline decoration-line-strong underline-offset-4 hover:decoration-text-1', focusRing)} data-preview-open="">
            <span className="sr-only">{skill.name}: </span>
            Skill page
            <ChevronRight aria-hidden="true" className="h-4 w-4 text-text-2" />
          </Link>
        </div>
      )}
    </li>
  );
}
