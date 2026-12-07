import { useCallback, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight } from '@/components/ui/icons';
import { cn, focusRing, plural } from '@/lib/utils';
import {
  useCareersInReach,
  type NextSkill,
  useAddGoal,
  useMarkSkill,
  useMyGoals,
  useMySkills,
  useRemoveGoal,
  type GoalRouteSkill,
  type MyGoal,
  type SkillMark,
  type SkillStatus,
} from '../../lib/seeker';
import {
  CardNote,
  ErrorNote,
  LoadError,
  RowsSkeleton,
  busyButtonClass,
  rowClass,
  textButtonClass,
} from '../account/parts';
import { SkillHeldToggle } from '../account/SkillStatusButton';
import { PageSection } from '../layout/Page';
import { OpenChevron } from '../layout/Panel';
import GoalPlate, { GoalPlateGround } from '../atlas/GoalPlate';
import type { AtlasModel } from '../atlas/model';
import { useAtlasModel } from '../atlas/useAtlasModel';
import { ShareRing } from '../path/HeldShare';
import { SkillsLine } from '../path/SkillsLine';
import { ROUTE_WHOLE } from '../route/RouteCard';
import { accountKeys } from '../../lib/queryKeys';
import { useKept } from '../../lib/kept';
import { reachOrClosest } from '@shared/reach';
import { firstSentence, routeAhead } from '@shared/route';
import CareerPicker from '../account/CareerPicker';
import { RemovedRow } from './parts';

/** The id of the field that adds a goal: what an empty list's button and a new goal's focus point at. */
const ADD_GOAL_ID = 'add-goal';

/** Put the focus on a goal's row once it is drawn (the list is read again after the goal is added). */
function focusGoal(occupationId: string, tries = 20) {
  const row = document.querySelector<HTMLElement>(`[data-goal="${CSS.escape(occupationId)}"] [data-goal-open]`);
  if (row) row.focus();
  else if (tries > 0) window.setTimeout(() => focusGoal(occupationId, tries - 1), 100);
}

/**
 * Goals: the careers a person is aiming for, the newest first (a goal set on
 * a job's page a moment ago leads), each a row that opens here to its
 * directions (`GoalRow`). Under them the field that adds one, and the careers
 * within reach.
 */

export default function GoalsSection() {
  const queryClient = useQueryClient();
  const goals = useMyGoals();
  const removeGoal = useRemoveGoal();
  const addGoal = useAddGoal();
  // Goals removed while this page is open keep their place until it is left, with a way back.
  const [removed, setRemoved] = useState<MyGoal[]>([]);

  // Each goal's career as a small plate, filled as far as the person holds it. The plates read the taxonomy
  // and the person's skills, which the Skills section below reads too: no request of their own.
  const { model } = useAtlasModel();
  const mySkills = useMySkills();
  const statusById = useMemo(() => new Map((mySkills.data ?? []).map((skill) => [skill.skillId, skill.status])), [mySkills.data]);
  const statusOf = useCallback((skillId: string) => statusById.get(skillId), [statusById]);
  // A skill marked in a goal's rows keeps its row until the page is left: the rows hold still under the finger.
  const markSkill = useMarkSkill();
  const [marked, setMarked] = useState<ReadonlySet<string>>(() => new Set());
  const mark = (skill: { id: string; name: string }, next: SkillMark) => {
    setMarked((current) => new Set(current).add(skill.id));
    markSkill.mutate({ skillId: skill.id, name: skill.name, mark: next });
  };
  // Which goals are open: none on arrival, and as they were left on the way back.
  const [open, setOpen] = useKept<Record<string, boolean>>('goals', {});

  const refreshSuggestions = () => {
    void queryClient.invalidateQueries({ queryKey: accountKeys.suggestedSkills });
    // Careers within reach leave out the person's goals.
    void queryClient.invalidateQueries({ queryKey: accountKeys.reach });
  };
  // A goal is added at any time: from the field under the list, or from a career within reach.
  const goalIds = new Set((goals.data ?? []).map((goal) => goal.occupationId));
  const setGoal = (occupationId: string) => {
    if (goalIds.has(occupationId)) {
      focusGoal(occupationId);
      return;
    }
    if (addGoal.isPending) return;
    addGoal.mutate(occupationId, {
      onSuccess: () => {
        setRemoved((current) => current.filter((each) => each.occupationId !== occupationId));
        refreshSuggestions();
        focusGoal(occupationId);
      },
    });
  };
  const removedIds = new Set(removed.map((goal) => goal.occupationId));
  const listed = [
    ...(goals.data ?? []).filter((goal) => !removedIds.has(goal.occupationId)),
    ...removed,
    // The newest first, as the server lists them.
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.title.localeCompare(b.title));

  return (
    <PageSection title="Goals" description="Careers you are aiming for, and the skills you hold toward each.">
      {goals.isPending ? (
        <RowsSkeleton rows={2} />
      ) : goals.isError ? (
        <LoadError error={goals.error} onRetry={() => void goals.refetch()} retrying={goals.isFetching} />
      ) : listed.length === 0 ? (
        <CardNote>
          None yet.{' '}
          <button type="button" onClick={() => document.getElementById(ADD_GOAL_ID)?.focus()} className={textButtonClass}>
            Choose a career
          </button>
        </CardNote>
      ) : (
        <>
        {/* The ground every goal's small plate shows, drawn once. */}
        {model && model.N > 0 && <GoalPlateGround />}
        <ul>
          {listed.map((goal) => {
            if (removedIds.has(goal.occupationId)) {
              return (
                <RemovedRow
                  key={goal.occupationId}
                  name={goal.title}
                  busy={addGoal.isPending && addGoal.variables === goal.occupationId}
                  onUndo={() =>
                    addGoal.mutate(goal.occupationId, {
                      onSuccess: () => {
                        setRemoved((current) => current.filter((each) => each.occupationId !== goal.occupationId));
                        refreshSuggestions();
                      },
                    })
                  }
                />
              );
            }
            return (
              <GoalRow
                key={goal.occupationId}
                goal={goal}
                model={model && model.N > 0 ? model : null}
                statusOf={statusOf}
                marked={marked}
                onMark={mark}
                open={Boolean(open[goal.occupationId])}
                onToggle={() => setOpen((current) => ({ ...current, [goal.occupationId]: !current[goal.occupationId] }))}
                removing={removeGoal.isPending && removeGoal.variables === goal.occupationId}
                onRemove={() => {
                  if (removeGoal.isPending) return;
                  addGoal.reset();
                  removeGoal.mutate(goal.occupationId, {
                    onSuccess: () => {
                      setRemoved((current) => [...current, goal]);
                      refreshSuggestions();
                    },
                  });
                }}
              />
            );
          })}
        </ul>
        </>
      )}
      {!goals.isPending && !goals.isError && (
        <div className="mt-4" data-add-goal>
          <label htmlFor={ADD_GOAL_ID} className="mb-1.5 block text-[13px] text-text-3">
            Add a goal
          </label>
          <CareerPicker id={ADD_GOAL_ID} value={null} onChange={(career) => career && setGoal(career.id)} disabled={addGoal.isPending} flip />
        </div>
      )}
      <ErrorNote error={removeGoal.error ?? addGoal.error ?? markSkill.error} className="mt-2" />
      <CareersInReach onSetGoal={setGoal} busyId={addGoal.isPending ? addGoal.variables : undefined} />
    </PageSection>
  );
}

interface GoalRowProps {
  goal: MyGoal;
  /** The wheel the plate is cut from; null until it is read. */
  model: AtlasModel | null;
  /** The person's mark on a skill, live: the figure, the plate and the rows all follow it. */
  statusOf: (skillId: string) => SkillStatus | undefined;
  /** Skills marked from a goal's rows since the page was opened: each keeps its row. */
  marked: ReadonlySet<string>;
  onMark: (skill: { id: string; name: string }, next: SkillMark) => void;
  open: boolean;
  onToggle: () => void;
  removing: boolean;
  onRemove: () => void;
}

/**
 * One goal: a row that opens here. Closed, it is the career as a small plate,
 * its name and how much of it is held ("5 of 23 skills held" with the ring;
 * with none held the count alone, never "0 of"), all worked out from the
 * person's marks as they stand, so a tap on a mark moves them at once.
 *
 * Open, it gives directions: the first three skills of the route not held,
 * each with the person's mark as a toggle before its name (which opens the
 * skill's page) and how it is learned under it; a skill marked here keeps its
 * row, quiet, until the page is left, and the next one takes its place below.
 * Then "All 23 skills", the way to the career's page at its skills, and, where
 * the career has any, "12 open jobs", the way to Jobs narrowed to it. Removing
 * the goal is the panel's last line.
 */
function GoalRow({ goal, model, statusOf, marked, onMark, open, onToggle, removing, onRemove }: GoalRowProps) {
  const panelId = useId();
  const route: GoalRouteSkill[] = goal.route ?? [];
  // A goal set a moment ago, before the server has answered with its route, says its name alone.
  const total = route.length > 0 ? route.length : goal.totalSkills;
  const held = route.length > 0 ? route.filter((skill) => statusOf(skill.id) === 'held').length : goal.heldSkills;
  const ahead = routeAhead(route, (id) => statusOf(id) ?? 'none', undefined, marked);
  const openJobs = goal.openJobs ?? 0;

  return (
    <li className={rowClass} data-goal={goal.occupationId} data-open={open || undefined}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className={cn('flex w-full min-w-0 items-center gap-3 rounded-lg py-4 text-left', focusRing)}
        data-goal-open
      >
        {/* The career on the Atlas, small: how much of it is filled. */}
        {model && goal.skillIds && goal.skillIds.length > 0 && <GoalPlate model={model} skillIds={goal.skillIds} statusOf={statusOf} className="-my-1 h-16 w-16 shrink-0" />}
        <span className="min-w-0 flex-1">
          <span className={cn('block break-words text-sm text-text-1', open ? 'font-semibold' : 'font-medium')} data-goal-name>
            {goal.title}
          </span>
          {goal.provisional ? null : total === 0 ? (
            <span className="mt-1 block text-sm text-text-2">Path not written yet.</span>
          ) : held > 0 ? (
            // The same ring the career's own page carries on its route.
            <span className="mt-1 flex items-center gap-2 text-sm text-text-2" data-goal-held>
              <ShareRing share={{ held, learning: 0, total }} className="h-4 w-4" />
              <span>
                <span className="font-semibold tabular-nums text-text-1">
                  {held} of {total}
                </span>{' '}
                skills held
              </span>
            </span>
          ) : (
            <span className="mt-1 block text-sm tabular-nums text-text-2" data-goal-held>
              {plural(total, 'skill', 'skills')}
            </span>
          )}
        </span>
        <OpenChevron open={open} />
      </button>

      {open && (
        <div id={panelId} className="pb-2" data-goal-directions>
          <ul className="border-t border-line">
            {ahead.map((skill) => {
              const status = statusOf(skill.id) ?? 'none';
              const learned = firstSentence(skill.howLearned);
              return (
                <li key={skill.id} className={cn(rowClass, 'flex items-center gap-1 py-0.5')} data-goal-skill={skill.id} data-status={status}>
                  <SkillHeldToggle value={status} label={skill.name} onChange={(next) => onMark(skill, next)} className="-ml-3 self-start" />
                  <Link to={`/skills/${skill.id}`} className="group min-w-0 flex-1 py-2 text-sm">
                    <span className={cn('block break-words group-hover:underline', status === 'held' ? 'text-text-2' : 'font-medium text-text-1')}>{skill.name}</span>
                    {learned && <span className="mt-0.5 block break-words text-[13px] leading-5 text-text-3">{learned}</span>}
                  </Link>
                </li>
              );
            })}
            {total > 0 && held === total && (
              <li className={cn(rowClass, 'py-3 text-sm text-text-1')} data-goal-whole>
                {ROUTE_WHOLE}
              </li>
            )}
            {total > 0 && (
              <li className={rowClass}>
                <Link to={`/occupations/${goal.occupationId}#skills`} className={wayOnClass} data-goal-all>
                  All {plural(total, 'skill', 'skills')}
                  <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-text-3" />
                </Link>
              </li>
            )}
            {openJobs > 0 && (
              <li className={rowClass}>
                <Link to={`/jobs?career=${goal.occupationId}`} className={wayOnClass} data-goal-jobs>
                  {plural(openJobs, 'open job', 'open jobs')}
                  <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-text-3" />
                </Link>
              </li>
            )}
            <li className={rowClass}>
              <button
                type="button"
                aria-label={`Remove ${goal.title}`}
                aria-busy={removing}
                aria-disabled={removing || undefined}
                onClick={onRemove}
                className={cn(textButtonClass, busyButtonClass, 'min-h-11 text-text-2 hover:text-text-1')}
                data-goal-remove
              >
                Remove goal
              </button>
            </li>
          </ul>
        </div>
      )}
    </li>
  );
}

/** A row of an open goal that goes to another page: its words, and the chevron that points there. */
const wayOnClass = cn('flex min-h-11 w-full items-center justify-between gap-3 rounded-lg py-2 text-sm font-medium text-text-1 hover:underline', focusRing);

/** The skills to pick up next for a career within reach, in one line. */
function NextSkills({ next, className }: { next: NextSkill[]; className?: string }) {
  return <SkillsLine lead="Next" skills={next} className={className} />;
}

/** How many careers within reach are listed before "Show all". */
const REACH_SHOWN = 4;

/**
 * Careers the person's held skills already cover a third of, closest first:
 * the same rule a military career's page lists civilian careers by. With none
 * that near, the closest careers under their own heading. Renders nothing
 * until there is something to show: a person with no held skills sees no
 * heading and no placeholder.
 */
function CareersInReach({ onSetGoal, busyId }: { onSetGoal: (occupationId: string) => void; busyId?: string }) {
  const reach = useCareersInReach();
  const [showAll, setShowAll] = useState(false);

  if (reach.isError && !reach.data) {
    return (
      <div className="mt-8">
        <h3 className="mb-2 text-sm font-medium text-text-2">Within reach</h3>
        <LoadError error={reach.error} onRetry={() => void reach.refetch()} retrying={reach.isFetching} />
      </div>
    );
  }
  if (!reach.data || reach.data.length === 0) return null;
  // "Within reach" means one thing wherever it is said: a third of a path of five skills or more (shared/reach.ts).
  // A person whose skills reach no career yet is shown the closest ones, under those words.
  const listed = reachOrClosest(reach.data);
  const careers = showAll ? listed.careers : listed.careers.slice(0, REACH_SHOWN);

  return (
    <div className="mt-8" data-careers-in-reach={listed.within ? 'within' : 'closest'}>
      <h3 className="mb-2 text-sm font-medium text-text-2">{listed.within ? 'Within reach' : 'Closest careers'}</h3>
      <ul>
        {careers.map((career) => (
          <li key={career.id} className={cn(rowClass, 'py-3')}>
            <div className="flex items-baseline gap-3">
              <Link
                to={`/occupations/${career.id}`}
                className="min-w-0 flex-1 break-words text-sm font-medium text-text-1 hover:underline"
              >
                {career.title}
              </Link>
              <span className="inline-flex shrink-0 items-center gap-1.5 self-center text-sm tabular-nums text-text-2" aria-label={`${career.held} of ${career.total} skills held`}>
                {career.held} of {career.total}
                <ShareRing share={{ held: career.held, learning: 0, total: career.total }} className="h-3.5 w-3.5" />
              </span>
            </div>
            <NextSkills next={career.next} className="mt-0.5" />
            <div className="mt-0.5 flex flex-wrap items-center gap-x-4">
              {/* Where the work is: the jobs open for it now. */}
              {(career.openJobs ?? 0) > 0 && (
                <Link to={`/jobs?career=${career.id}`} className="inline-block py-1 text-xs text-text-2 underline hover:text-text-1" data-reach-jobs>
                  {plural(career.openJobs ?? 0, 'open job', 'open jobs')}
                </Link>
              )}
              <button
                type="button"
                aria-busy={busyId === career.id}
                aria-label={`Set ${career.title} as a goal`}
                onClick={() => onSetGoal(career.id)}
                className={cn('min-h-8 py-1 text-xs text-text-2 underline transition-colors hover:text-text-1', focusRing)}
                data-reach-goal
              >
                Set as goal
              </button>
            </div>
          </li>
        ))}
      </ul>
      {!showAll && listed.careers.length > REACH_SHOWN && (
        <button type="button" onClick={() => setShowAll(true)} className={cn(textButtonClass, 'mt-3')}>
          Show all
        </button>
      )}
    </div>
  );
}
