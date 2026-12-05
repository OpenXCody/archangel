import type { JobDetail, JobPath, JobPathSkill } from '../../lib/jobs';
import { toolPath } from '../../lib/tools';
import { jobSkillParts } from '../../lib/jobSkills';
import { DetailSection, RecordList, RecordRow } from '../layout/Page';
import type { SkillMarks } from '../path/model';
import { useSkillMarks } from '../path/useSkillMarks';
import { RouteCard } from '../route/RouteCard';
import { SkillGroups } from '../route/SkillGroups';

/*
 * A job's skills, as its page draws them (`path` on GET /api/jobs/:id).
 *
 * A career is a template with a wide range of skills; a job has its own
 * combination of them. So a job from a company's careers site is drawn in two
 * parts, and the career's whole path is never said to be what the job takes:
 *
 * 1. the job's own skills: every skill its posting names, as rows, the ones
 *    on the career's path first in the route's order, then the others;
 * 2. one closed line for the rest of the career's range ("Welder career · 19
 *    more"; the company's version of the career where it has one), which
 *    opens to the rest of the path by skill group, as the career's page draws
 *    it, and the way to that page.
 *
 * A job a company posted here by hand shows the skills it chose, as the same
 * tree.
 * The tools a posting names follow in their own section, each a row that
 * opens the tool's page, with the skill it was named for.
 *
 * A seeker's route stands first (`RouteCard`; `path.route`): how many of the
 * skills the job names they hold, the first three they do not, and "Set as
 * goal" for the job's career. A job that names no skill counts its career's
 * path (the company's version of it where there is one), and is the one job
 * whose page has the card and no skills under it. Only a seeker has it: a
 * visitor, someone here to hire and the people who manage the job read the
 * page without.
 *
 * The page is read, not worked on: a seeker's held skills carry the product's
 * tick, and no skill is marked here. Skills are marked on Profile. How many
 * are held is said once: by the route card where it counts the list under it
 * (a job posted here; a posting that names no skill), by the heading of the
 * career's whole path where the card counts only what the posting names. A visitor reads the same skills
 * with no line above them: nothing here asks anyone to sign in (the owner's
 * decision).
 */

/** A section of the job's page: set apart by a hairline over its heading, so no block floats between two others. */
export const jobSectionClass = 'mt-3 rounded-2xl bg-surface px-4 py-3 shadow-raise [&_[data-record-list]]:-mx-4 [&_[data-record-list]]:rounded-none [&_[data-record-list]]:shadow-none [&_[data-panel]]:shadow-none';

interface JobSkillsProps {
  job: JobDetail;
  path: JobPath;
  /**
   * The reader is here as someone who might apply: a seeker is told how many
   * of the skills they hold and given their route. Off for the people who
   * manage the job, who read the listing as the company wrote it.
   */
  forApplicant: boolean;
}

export default function JobSkills({ job, path, forApplicant }: JobSkillsProps) {
  const found = useSkillMarks();
  // The person's own list is the live answer; the job's copy stands in until it has loaded.
  const route = path.route?.skills ?? [];
  const held = new Set([...path.skills, ...path.alsoNamed, ...route].filter((skill) => skill.held).map((skill) => skill.id));
  const marks: SkillMarks | null =
    forApplicant && found.marks
      ? {
          statusOf: (id) => (found.marks?.pending ? (held.has(id) ? 'held' : 'none') : (found.marks?.statusOf(id) ?? 'none')),
          // Nothing is marked from this page.
          mark: () => undefined,
          pending: false,
        }
      : null;

  // A seeker's route to the job's career: what the job names, or its career's path where it names none.
  const card = marks && route.length > 0 ? (
    <RouteCard career={{ id: job.occupationId, title: job.occupationTitle }} skills={route} marks={marks} className="mt-10" data-route-of={path.route?.of} />
  ) : null;

  if (path.skills.length === 0 && path.alsoNamed.length === 0) return card;

  const part = { job, path, marks, counted: card ? route.length : null };
  // The tools the posting names: each once, on its own row, beside the skills it was named for, in the order first named.
  const named: { tool: (typeof path.skills)[number]['tools'][number]; skills: string[] }[] = [];
  for (const skill of path.skills.concat(path.alsoNamed)) {
    for (const tool of skill.tools) {
      const seen = named.find((each) => each.tool.id === tool.id);
      if (seen) {
        if (!seen.skills.includes(skill.name)) seen.skills.push(skill.name);
      } else named.push({ tool, skills: [skill.name] });
    }
  }

  return (
    <>
      {card}
      {path.of === 'job' ? <ChosenSkills {...part} /> : <PostingSkills {...part} />}

      {named.length > 0 && (
        <DetailSection id="tools" title="Tools" className={jobSectionClass} description="The tools the posting names.">
          <RecordList data-job-tools="">
            {named.map(({ tool, skills }) => {
              // For a seeker, a tool they have run stands in full ink among the rest.
              const lit = Boolean(marks) && found.ranTools.has(tool.id);
              return (
                <RecordRow
                  key={tool.id}
                  to={toolPath(tool)}
                  title={tool.name}
                  quiet={Boolean(marks) && !lit}
                  subtitle={skills.join(' · ')}
                  data-tool={lit ? 'lit' : ''}
                />
              );
            })}
          </RecordList>
        </DetailSection>
      )}
    </>
  );
}

/** What a skill's row says when the posting itself names the skill. */
const IN_POSTING = 'In this posting';

interface PartProps {
  job: JobDetail;
  path: JobPath;
  /** A seeker's marks, read and never changed here. */
  marks: SkillMarks | null;
  /**
   * How many skills the seeker's route card, straight above, counts; null when there is no card. Where it counts
   * every skill listed here, the card has said how many are held and the heading does not say it again.
   */
  counted: number | null;
}

/** The skills stand apart from the job's facts; under a seeker's route card it is the card that stands apart. */
const apart = (counted: number | null) => (counted === null ? '[&>section]:mt-10' : undefined);

/**
 * A job from a company's careers site: the skills its posting names, as the
 * same tree a career's page draws (skill groups, then their skills), and under
 * it one link to the rest of its career's range. Nothing here says the
 * career's whole path is what the job takes.
 */
function PostingSkills({ job, path, marks, counted }: PartProps) {
  // The job's own skills (`jobSkillParts` in lib/jobSkills.ts is the rule): the ones its posting names.
  const { own } = jobSkillParts(path);
  const named = new Set(own.map((skill) => skill.id));
  // The career's whole path in the route's order, then what the posting names beyond it; a named skill says so
  // under its name, and its group arrives open.
  const all = path.skills.concat(path.alsoNamed).map((skill) => ({ ...skill, added: undefined, tools: undefined, note: named.has(skill.id) ? IN_POSTING : null }));
  if (all.length === 0) return null;
  return (
    <div className={apart(counted)} data-job-path={path.of} data-job-own="">
      {/* A posting that names no skill: the route card counts the career's path, which is this list. */}
      <SkillGroups skills={all} marks={marks} keepAs={`job ${job.id}`} named={named} namedBy={job.companyName} heldSaid={counted === all.length} />
    </div>
  );
}

/** What a skill's node says under its name, on a job posted here. */
function secondLine(skill: JobPathSkill): string | null {
  const words = [skill.added ? 'Added' : null, skill.optional ? 'Optional' : null].filter(Boolean);
  return words.length > 0 ? words.join(' · ') : null;
}

/**
 * A job a company posted here by hand: the skills it chose, as the same tree
 * (skill groups, then their skills, in the route's order), an optional one
 * saying so under its name.
 */
function ChosenSkills({ job, path, marks, counted }: PartProps) {
  // "Added" is said in the second line with "Optional", so the tree is not asked to say it again.
  const chosen = path.skills.map((skill) => ({ ...skill, added: undefined, tools: undefined, note: secondLine(skill) }));
  return (
    <div className={apart(counted)} data-job-path={path.of}>
      {/* The route card above counts these same skills: how many are held is said there. */}
      <SkillGroups skills={chosen} marks={marks} keepAs={`job ${job.id}`} heldSaid={counted === chosen.length} />
    </div>
  );
}
