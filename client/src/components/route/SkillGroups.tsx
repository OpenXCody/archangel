import { useId, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight } from '@/components/ui/icons';
import { SkillMark } from '../account/SkillStatusButton';
import { atlasSections } from '@shared/atlas';
import { groupRoute } from '@shared/route';
import { cn, focusRing } from '@/lib/utils';
import { useKept } from '../../lib/kept';
import { SecondLine } from '../path/SkillTag';
import { shareOf, type MarkStatus, type PlacedSkill, type SkillMarks } from '../path/model';

interface Group {
  key: string;
  name: string;
  skills: PlacedSkill[];
}

/** What a person has open: the parts of the Atlas by key, and a version's left-out skills. */
interface Opened {
  groups: Record<string, boolean>;
  leftOut: boolean;
}

const CLOSED: Opened = { groups: {}, leftOut: false };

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
  /** On a job: the company whose posting names them, so the heading says who asks ("American Housing asks for"). */
  namedBy?: string;
  /**
   * A seeker's route card stands above and counts these same skills: how many
   * are held is said there, once, and the heading here keeps to the count.
   */
  heldSaid?: boolean;
}

/**
 * A career's skills (`#skills`), on a career's page, a company's version and
 * a job's page: one card, its heading with the count beside it ("Skills ·
 * 24"; a seeker's "2 of 24 held" once they hold one, never "0 of", and not
 * where the route card above has said the same figure, `heldSaid`) and, where
 * there is more than one part, "Collapse all" / "Expand all" at its right.
 * Nothing else: no sentence, and nothing that asks anyone to sign in.
 *
 * Under it the parts of the Atlas the path reaches (`atlasSections`:
 * Fundamentals, then each field in the wheel's order), each a branch: its
 * name with a short bar at its left (bright while open) and how many skills
 * it holds ("1 of 4" for a seeker who holds some of it). Its skills hang off
 * one trunk by rounded elbows, in the route's order, each a link to the
 * skill's page with the seeker's mark after its name and its second line (a
 * company's tools, "Added", "In this posting"). Every part arrives open;
 * going Back to the page returns it as it was left (`useKept`).
 *
 * On a job whose posting names skills, the posting's own skills come first,
 * and the career's whole list is one press away at the foot of the card.
 *
 * A company's version that leaves skills of the standard out ends in one more
 * branch, "Left out of the standard", which opens their names.
 *
 * No skill is called next or then.
 */
export function SkillGroups({ skills, marks, keepAs, leftOut = [], before, named, namedBy, heldSaid = false }: SkillGroupsProps) {
  const headingId = useId();
  const base = useId();
  const route = useMemo(() => groupRoute(skills), [skills]);
  const groups: Group[] = useMemo(
    () =>
      route.map((stop) =>
        stop.kind === 'section'
          ? { key: stop.key, name: stop.group.name, skills: [...stop.skills] }
          : { key: stop.key, name: stop.skill.name, skills: [stop.skill] }
      ),
    [route]
  );
  // The parts of the Atlas the path reaches (Fundamentals, then each field in the wheel's order). A part is the
  // branch: its skills hang straight off it, its groups' order kept, so no group of one skill stands on its own.
  const parts = useMemo(
    () =>
      atlasSections(groups).map((section) => ({
        key: section.key ?? 'other',
        name: section.name ?? 'Other',
        skills: section.groups.flatMap((group) => group.skills),
      })),
    [groups]
  );
  const ready = marks && !marks.pending ? marks : null;
  const share = ready ? shareOf(skills, ready) : null;

  // Every part arrives open; going Back returns the page as it was left (`useKept`).
  const arrives: Opened = { ...CLOSED, groups: Object.fromEntries(parts.map((part) => [part.key, true])) };
  const [opened, setOpened] = useKept<Opened>(`skills ${keepAs}`, arrives);
  const allOpen = parts.every((part) => opened.groups[part.key]);
  const togglePart = (key: string) => setOpened((current) => ({ ...current, groups: { ...current.groups, [key]: !current.groups[key] } }));
  const toggleAll = () => setOpened((current) => ({ ...current, groups: Object.fromEntries(parts.map((part) => [part.key, !allOpen])) }));
  const toggleLeftOut = () => setOpened((current) => ({ ...current, leftOut: !current.leftOut }));

  // On a job: the posting's own skills, and the career's whole path one press away at the foot of the list.
  const hasNamed = Boolean(named && named.size > 0);
  const [onlyNamed, setOnlyNamed] = useState(hasNamed);
  const showing = (list: PlacedSkill[]) =>
    onlyNamed && named ? list.filter((skill) => named.has(skill.id)).map((skill) => ({ ...skill, note: null })) : list;

  return (
    <section id="skills" aria-labelledby={headingId} className="mt-3 min-w-0 scroll-mt-20 overflow-clip rounded-2xl bg-surface shadow-raise" data-skills-section>
      {before}
      <div className="flex items-center justify-between gap-3 px-4 pb-1 pt-3 sm:px-5">
        <h2 id={headingId} className="text-[15px] font-medium text-text-3">
          {onlyNamed ? (namedBy ? `${namedBy} asks for` : 'Skills in this posting') : 'Skills'} <span className="tabular-nums">· {onlyNamed && named ? named.size : skills.length}</span>
          {share && share.held > 0 && !onlyNamed && !heldSaid && (
            <span className="ml-2 text-sm font-normal tabular-nums text-text-3" data-held-count>
              {share.held} of {share.total} held
            </span>
          )}
        </h2>
        {parts.length > 1 && (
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
      <div className="min-w-0 px-4 pb-3 sm:px-5" data-skill-groups="" data-skill-tree="">
        {parts.map((part, index) => {
          const shown = showing(part.skills);
          if (shown.length === 0) return null;
          const isOpen = Boolean(opened.groups[part.key]);
          const branchId = `${base}-part-${index}`;
          const held = ready ? shareOf(part.skills, ready).held : 0;
          return (
            <div key={part.key} className="branch-group" data-atlas-section={part.key} data-open={isOpen || undefined}>
              <h3>
                <button type="button" className={cn('branch-group-head', focusRing)} aria-expanded={isOpen} aria-controls={branchId} onClick={() => togglePart(part.key)}>
                  <span className="min-w-0 break-words">{part.name}</span>
                  <span className="shrink-0 text-[13px] font-normal tabular-nums text-text-3" data-group-figure>
                    {held > 0 && !onlyNamed ? `${held} of ${part.skills.length}` : shown.length}
                  </span>
                  <ChevronDown aria-hidden="true" className={cn('ml-auto h-4 w-4 shrink-0 text-text-3 transition-transform', isOpen && 'rotate-180')} />
                </button>
              </h3>
              {isOpen && (
                <ul id={branchId} className="branch" aria-label={part.name}>
                  {shown.map((skill) => (
                    <SkillRow key={skill.id} skill={skill} status={ready ? ready.statusOf(skill.id) : null} />
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        {leftOut.length > 0 && !onlyNamed && (
          <div className="branch-group" data-left-out="" data-open={opened.leftOut || undefined}>
            <h3>
              <button type="button" className={cn('branch-group-head', focusRing)} aria-expanded={opened.leftOut} aria-controls={`${base}-left-out`} onClick={toggleLeftOut}>
                <span className="min-w-0">Left out of the standard</span>
                <span className="shrink-0 text-[13px] font-normal tabular-nums text-text-3">{leftOut.length}</span>
                <ChevronDown aria-hidden="true" className={cn('ml-auto h-4 w-4 shrink-0 text-text-3 transition-transform', opened.leftOut && 'rotate-180')} />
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
      {hasNamed && (
        <button
          type="button"
          onClick={() => setOnlyNamed((only) => !only)}
          className={cn('flex min-h-12 w-full items-center justify-center gap-1 border-t border-line px-4 text-sm font-medium text-text-1 transition-colors hover:bg-surface-hover', focusRing)}
          data-skills-scope=""
        >
          {onlyNamed ? `All ${skills.length} skills of the career` : `Only the ${named?.size} in this posting`}
          <ChevronDown aria-hidden="true" className={cn('h-4 w-4 text-text-3', !onlyNamed && 'rotate-180')} />
        </button>
      )}
    </section>
  );
}

/** What a screen reader hears after a skill's name, for a seeker. */
const SAID: Record<MarkStatus, string> = { held: ', held', learning: ', learning', none: ', not held' };

/**
 * One skill, hung off its part's trunk by a rounded elbow: its name, the seeker's mark after it where they hold it
 * or are learning it, and its second line (a company's tools, "Added", "In this posting"). It opens the skill's page.
 */
function SkillRow({ skill, status }: { skill: PlacedSkill; status: MarkStatus | null }) {
  return (
    <li className="branch-item" data-skill-tag={skill.id} data-status={status ?? undefined} data-added={skill.added || undefined}>
      <Link to={`/skills/${skill.id}`} className={cn('branch-skill', focusRing)}>
        <span className="min-w-0 flex-1">
          <span className="inline-flex flex-wrap items-center gap-x-2 [overflow-wrap:anywhere]">
            {skill.name}
            {status && status !== 'none' && <SkillMark status={status} />}
            {status && <span className="sr-only">{SAID[status]}</span>}
          </span>
          <SecondLine skill={skill} />
        </span>
        <ChevronRight aria-hidden="true" className="ml-2 h-4 w-4 shrink-0 text-text-3" />
      </Link>
    </li>
  );
}
