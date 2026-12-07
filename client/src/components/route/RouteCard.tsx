import { firstSentence, routeAhead } from '@shared/route';
import { plural } from '@/lib/utils';
import { RowsSkeleton } from '../account/parts';
import { DetailSection, RecordList, RecordRow } from '../layout/Page';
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
 *
 * It has no action (the owner's decision, Nov 23): a goal is set on Profile,
 * never offered on a career's or a job's page, and nothing here marks a skill.
 * The page reads the person's marks; Profile is where they are made.
 */
export function RouteCard({ skills, marks, className, ...rest }: RouteCardProps & Record<`data-${string}`, string | undefined>) {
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
        <RecordList data-route-ahead="">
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
