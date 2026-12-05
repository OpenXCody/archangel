import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorNote } from '../account/parts';
import { type CareerService, type OccupationDetail } from '../../lib/api';
import { cn, focusRing } from '@/lib/utils';
import { serviceShortName } from '@shared/military';
import { formatFactoryName, formatCompanyName } from '@shared/displayName';
import { versionPath } from '@shared/versions';
import CompanyLogo from '../CompanyLogo';
import { Figures } from '../layout/Facts';
import { versionLine } from '../../lib/versions';
import { cityState } from '../../lib/places';
import { DetailHeader, DetailSection, RecordList, RecordRow, ShowAll } from '../layout/Page';
import { CivilianReach } from '../reach/CivilianReach';
import { useSkillMarks } from '../path/useSkillMarks';
import { CareerLadderSection } from '../route/CareerLadder';
import { RouteCard } from '../route/RouteCard';
import { SkillGroups } from '../route/SkillGroups';
import { type Head, OpenJobsSection, MilitaryCareerRows } from './parts';

/**
 * Career (occupation) detail. One story, told once, the same for a civilian
 * and a military career, in the contained system (`components/layout/Panel.tsx`):
 *
 * 1. What it is: the way back, the kind above the name, the name, and one or
 *    two sentences. Nothing else stands in the heading block. A military
 *    career's kind says its service, with the service's mark, and the
 *    service's word is the way to its page ("Air Force specialty · 2A7X1");
 *    its name is the service's own title for the job.
 * 2. Its skills, straight after (`SkillGroups`): one card holding the parts
 *    of the Atlas the path reaches as branches, every one open when the page
 *    arrives, each skill hanging off its part by a rounded elbow and opening
 *    the skill's page. Nothing asks anyone to sign in. For a seeker a
 *    civilian career's route stands between the two (`RouteCard`): how many
 *    of its skills they hold, the first three they do not, and "Set as goal".
 *    A military career has no card (it is where a person comes from, never a
 *    goal) and says a seeker's count beside the Skills heading instead.
 * 3. Where it leads (a civilian career on a ladder): one frame, where people
 *    come from, this career, where it leads, as the same connector tree
 *    (`CareerLadder`).
 * 4. What else a person can do with it. A military career: the civilian
 *    careers within reach (`CivilianReach`), the same connector tree, each
 *    civilian career a node that opens to what it asks that this path does
 *    not. A civilian career: its open jobs, the companies with their own
 *    version of it, the factories that have it on record, and last the
 *    military careers that reach it. Each a panel of rows. A section with
 *    nothing in it is not drawn, and nothing is listed twice.
 *
 * The page's name is said once, in its heading: no tree's root says it again.
 * No section carries a sentence about itself: a heading, then what it heads.
 * The page reads a person's marks and changes none: a skill is marked on
 * Profile, never here. Its one action is the route card's "Set as goal".
 */

export default function OccupationDetailView({ data, head }: { data: OccupationDetail; head: Head }) {
  // Marks and progress are a seeker's: a visitor, or someone here to hire, reads the same skills without them.
  const { marks, error: markError } = useSkillMarks();

  const skills = useMemo(() => data.skills ?? [], [data.skills]);
  const jobs = data.jobs ?? [];
  const plants = data.factories ?? [];
  const counted = plants.some((plant) => (plant.headcount ?? 0) > 0);
  // Any career with skills has a path to draw, whether or not anyone has written one for it. Whether a
  // person has reviewed it (`pathStatus`) is said inside the admin's editor, behind Edit, never on the page.
  // The skills arrive in the route's order.
  // Companies that say how this career is done with them: each row opens that company's version.
  const versions = data.versions ?? [];
  // Where people come to this career from the services: computed from the two paths, never stored.
  const reachedBy = data.reachedBy ?? [];
  const [showAllVersions, setShowAllVersions] = useState(false);
  // A military career: the service it belongs to, and the civilian careers its path covers.
  const service = data.service ?? null;
  const withinReach = data.withinReach ?? [];

  return (
    <>
      <DetailHeader
        {...head}
        kind={service ? <ServiceKind service={service} kind={data.kind} code={data.code} /> : 'Career'}
        // "Navy rating · HT" says the service once, so the name under it is the service's own title for the job.
        title={service ? (data.officialTitle ?? data.title) : data.title}
        // A service's title for a job can run far past any career's of the catalogue ("Test, Measurement and
        // Diagnostic Equipment Maintenance Support Specialist"): at the page-title size it fills a phone's screen.
        longTitle={Boolean(service) && (data.officialTitle ?? data.title).length > LONG_TITLE}
        description={data.description}
      >
        <Figures
          figures={[
            skills.length > 0 ? { value: skills.length.toLocaleString('en-US'), label: 'Skills', to: '#skills' } : null,
            (data.openJobCount ?? jobs.length) > 0 ? { value: (data.openJobCount ?? jobs.length).toLocaleString('en-US'), label: 'Open jobs', to: '#jobs' } : null,
            service && withinReach.length > 0 ? { value: withinReach.length.toLocaleString('en-US'), label: 'Careers within reach' } : null,
          ]}
        />
      </DetailHeader>

      {/* What it takes: its skills, by group, straight after what it is. */}
      {skills.length === 0 ? (
        <DetailSection id="skills" title="Skills">
          <p className="text-sm text-text-2">None yet.</p>
        </DetailSection>
      ) : (
        <>
          {/* A seeker's route to it: where they stand, what comes after, and the way to make it a goal. */}
          {marks && !service && <RouteCard career={{ id: data.id, title: data.title }} skills={skills} marks={marks} />}
          {/* The route card counts the same skills: how many are held is said there. */}
          <SkillGroups skills={skills} marks={marks} keepAs={data.id} heldSaid={Boolean(marks) && !service} before={marks && <ErrorNote error={markError} className="mb-3" />} />
        </>
      )}

      {/* Where it stands among careers: where people come to it from, and where it leads. */}
      <CareerLadderSection title={data.title} comesFrom={data.comesFrom} leadsTo={data.leadsTo} />

      {/* A military career: what else its skills are for, the civilian careers they reach. */}
      {service && <CivilianReach careers={withinReach} keepAs={data.id} />}

      {/* Like the company and factory pages: a section only when there is a job to show. */}
      {/* The newest five; "All N" leads to the rest on Jobs. */}
      {jobs.length > 0 && <OpenJobsSection jobs={jobs.slice(0, JOBS_SHOWN)} said={{ career: true }} total={data.openJobCount ?? jobs.length} all={`/jobs?career=${data.id}`} />}

      {/* Companies with their own version of this career: the page stays the standard, and says where it differs. */}
      {versions.length > 0 && (
        <DetailSection id="companies" title="Companies">
          <RecordList
            data-career-versions=""
            footer={
              versions.length > VERSIONS_SHOWN && (
                <ShowAll open={showAllVersions} total={versions.length} onToggle={() => setShowAllVersions((value) => !value)} />
              )
            }
          >
            {(showAllVersions ? versions : versions.slice(0, VERSIONS_SHOWN)).map((version) => {
              const company = formatCompanyName(version.company.name);
              return (
                <RecordRow
                  key={version.company.id}
                  to={versionPath(data.id, version.company)}
                  lead={<CompanyLogo name={company} domain={version.company.domain} size={32} />}
                  title={company}
                  subtitle={versionLine(version)}
                  data-career-version={version.company.id}
                />
              );
            })}
          </RecordList>
        </DetailSection>
      )}

      {/* Factories where this career is on record */}
      {plants.length > 0 && (
        <DetailSection id="factories" title="Factories with this career" column={counted ? 'People' : undefined}>
          <RecordList>
            {plants.map((plant) => {
              const plantName = formatFactoryName(plant.name);
              const company = plant.companyName ? formatCompanyName(plant.companyName) : null;
              return (
                <RecordRow
                  key={plant.id}
                  to={`/factories/${plant.id}`}
                  title={plantName}
                  // The company is said only when the factory is not simply named after it.
                  subtitle={
                    [company && !plantName.toLowerCase().startsWith(company.toLowerCase()) ? company : null, cityState(plant.city, plant.state)]
                      .filter(Boolean)
                      .join(' · ') || null
                  }
                  figure={counted ? (plant.headcount ?? 0) || null : undefined}
                  figureLabel="people"
                />
              );
            })}
          </RecordList>
        </DetailSection>
      )}

      {/* Last, and only when some do: the military careers whose path covers a third or more of this one's. */}
      {reachedBy.length > 0 && (
        <DetailSection id="military" title="Military careers that reach this">
          <MilitaryCareerRows careers={reachedBy} data-reached-by="" />
        </DetailSection>
      )}
    </>
  );
}

/**
 * A military career's kind, above its name: the service's mark, then "Air
 * Force specialty · 2A7X1", the service's word the way to its page. The
 * mark is the service's as every company's is drawn (`CompanyLogo`).
 */
function ServiceKind({ service, kind, code }: { service: CareerService; kind?: string | null; code?: string | null }) {
  const short = serviceShortName(service.key) ?? service.name;
  const words = kind ?? short;
  // "Air Force" of "Air Force specialty" is the link; a kind that does not start with it is the link whole.
  const rest = words.startsWith(short) ? words.slice(short.length) : null;
  return (
    <span className="inline-flex max-w-full items-center gap-2">
      <CompanyLogo name={service.name} domain={service.domain} size={20} className="rounded" />
      <span className="min-w-0">
        <Link
          to={`/companies/${service.slug ?? service.id}`}
          className={cn('-my-2 py-2 underline decoration-line-strong underline-offset-2 transition-colors hover:text-text-1', focusRing)}
          data-career-service=""
        >
          {rest === null ? words : short}
        </Link>
        {rest ?? ''}
        {code ? ` · ${code}` : ''}
      </span>
    </span>
  );
}

/** The longest title a career of the catalogue has, in letters: a military career's own title past this is set smaller on a phone. */
const LONG_TITLE = 40;

/** How many open jobs a career's page lists before "All N". */
const JOBS_SHOWN = 5;

/** How many companies with a version are listed before "Show all". */
const VERSIONS_SHOWN = 5;
