import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { firstSentence, routeAhead } from '@shared/route';
import { cn, focusRing, plural } from '@/lib/utils';
import { useMyGoals, useSetGoal } from '../../lib/seeker';
import { ErrorNote, RowsSkeleton } from '../account/parts';
import { DetailSection, RecordList, RecordRow } from '../layout/Page';
import { secondaryActionClass } from '../layout/Panel';
import { ShareRing } from '../path/HeldShare';
import { shareOf, type SkillMarks } from '../path/model';

/** What a route says in place of skills ahead when the person holds every one: here, and on an open goal on Profile. */
export const ROUTE_WHOLE = 'You hold every skill on this route.';

/** A skill of a route, as the card lists it. */
export interface RouteSkill {
  id: string;
  name: string;
  /** How the skill is learned, in the catalogue's sentence. A row says its first sentence. */
  howLearned?: string | null;
}

interface RouteCardProps {
  /** The career the route leads to: what "Set as goal" sets. */
  career: { id: string; title: string };
  /**
   * The skills the route counts, in the route's order: on a job, the skills it
   * names, or its career's path where it names none; on a career's page, the
   * career's path.
   */
  skills: readonly RouteSkill[];
  /** The seeker's marks, read and never changed here. While they are being read the card holds its place. */
  marks: SkillMarks;
  className?: string;
}

/**
 * A seeker's route to a career, on a job's page and on a civilian career's:
 * where they stand and what comes after. One card, between the page's heading
 * and its skills, drawn for a signed-in seeker only: a visitor and someone
 * here to hire see the page without it, and nothing in it asks anyone to sign
 * in.
 *
 * - The heading, "Your route", with the figure beside it as a career's page
 *   says it: the ring and "5 of 12 held"; with none held the count alone
 *   ("12 skills"), never "0 of".
 * - The first three skills not held, in the route's order (`routeAhead`), each
 *   a row that opens the skill's page with how it is learned under its name
 *   (the catalogue's sentence, cut to its first). No row is numbered and none
 *   is called anything. With every skill held, one plain line and nothing more.
 * - One action at the card's foot: "Set as goal", a secondary button. Pressed,
 *   the career is a goal at once and the button gives way to the word "Goal"
 *   and the way to Profile, where the goal's skills are marked. A career that
 *   is a goal already says so from the start.
 *
 * Nothing here marks a skill: the page reads the person's marks (Profile is
 * where they are made).
 */
export function RouteCard({ career, skills, marks, className, ...rest }: RouteCardProps & Record<`data-${string}`, string | undefined>) {
  if (skills.length === 0) return null;
  const ready = !marks.pending;
  const share = shareOf(skills, marks);
  const whole = share.held === share.total;
  const ahead = routeAhead(skills, marks.statusOf);

  return (
    <DetailSection
      title="Your route"
      note={
        !ready ? undefined : share.held > 0 ? (
          <span className="inline-flex items-center gap-1.5 align-middle" data-route-figure>
            <ShareRing share={share} className="h-4 w-4" />
            {share.held} of {share.total} held
          </span>
        ) : (
          <span data-route-figure>{plural(share.total, 'skill', 'skills')}</span>
        )
      }
      className={className}
      {...rest}
      data-route-card={!ready ? 'reading' : whole ? 'whole' : 'ahead'}
    >
      {!ready ? (
        <RowsSkeleton rows={Math.min(skills.length, 3)} />
      ) : whole ? (
        <p className="text-sm text-text-1" data-route-whole>
          {ROUTE_WHOLE}
        </p>
      ) : (
        <RecordList data-route-ahead="" footer={<GoalFoot career={career} />}>
          {ahead.map((skill) => (
            <RouteSkillRow key={skill.id} skill={skill} />
          ))}
        </RecordList>
      )}
    </DetailSection>
  );
}

/**
 * One skill ahead on a route: its name, which opens the skill's page, and under it, quiet, how it is learned. The
 * sentence is said whole on any screen: it was cut to its first once, and is not cut again in the middle.
 */
function RouteSkillRow({ skill }: { skill: RouteSkill }) {
  return <RecordRow to={`/skills/${skill.id}`} title={skill.name} subtitle={firstSentence(skill.howLearned)} whole data-route-skill={skill.id} />;
}

/**
 * The card's one action. Until the person's goals are read the foot holds its
 * place and says nothing. Once the career is a goal by this button, the focus
 * moves to the way to Profile: the button that had it is gone.
 */
function GoalFoot({ career }: { career: { id: string; title: string } }) {
  const goals = useMyGoals();
  const setGoal = useSetGoal();
  const isGoal = goals.data?.some((goal) => goal.occupationId === career.id);
  const profile = useRef<HTMLAnchorElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!isGoal || !pressed.current) return;
    pressed.current = false;
    profile.current?.focus();
  }, [isGoal]);

  return (
    <div className="flex min-h-[60px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-4 py-2.5" data-route-goal={isGoal === undefined ? 'reading' : isGoal ? 'goal' : 'none'}>
      {isGoal === undefined ? null : isGoal ? (
        <>
          <span className="text-sm font-medium text-text-1">Goal</span>
          <Link ref={profile} to="/me" className={cn('rounded-sm py-2 text-sm text-text-1 underline underline-offset-2', focusRing)} data-route-profile>
            Profile
          </Link>
        </>
      ) : (
        <button
          type="button"
          className={secondaryActionClass}
          onClick={() => {
            pressed.current = true;
            setGoal.mutate({ occupationId: career.id, title: career.title });
          }}
          data-route-set-goal
        >
          Set as goal
        </button>
      )}
      <ErrorNote error={setGoal.error} />
    </div>
  );
}
