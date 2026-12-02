import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { type CareerJob, type MilitaryCareerRow } from '../../lib/api';
import type { JobListSays } from '../../lib/jobRow';
import { industryLabel, industryPath } from '@shared/industry';
import { kindLine } from '@shared/military';
import FootprintMap from './FootprintMap';
import { titleCase } from '../../lib/places';
import { DetailSection, RecordList, RecordRow, ShowAll } from '../layout/Page';
import { PanelFooterLink } from '../layout/Panel';
import { Link } from 'react-router-dom';
import { Map as MapIcon } from '@/components/ui/icons';
import { cn, focusRing } from '@/lib/utils';
import { JobRecordRow } from '../jobs/JobRow';

/*
 * What the four record pages share: the heading block's inputs, the footprint
 * card, open jobs, careers typical of an industry, the levels of a path and
 * industries as rows. Each page is its own file beside this one;
 * pages/EntityDetail.tsx picks which to draw from the address.
 */

/** What every view's heading block is given by the page: the way back and an admin's Edit. */
export interface Head {
  back: { fallback: string };
  edit?: React.ReactNode;
}

/** How many rows a list shows before "Show all" or "All N": five. */
export const CAREERS_SHOWN = 5;
const JOBS_SHOWN = 5;

/** A link inside a line of facts. The padding gives a finger room without moving the line. */
export const factLinkClass = 'py-[15px] text-text-1 underline';

/** A factory's street address as written: a curated factory's was typed by a person ("1530 FM 973") and is left as it is. */
export function streetAddress(plant: { address?: string | null; curated?: boolean }): string | null {
  if (!plant.address) return null;
  return plant.curated ? plant.address : titleCase(plant.address);
}

/**
 * One factory's surroundings are drawn by MapLibre, the largest code the app has. It is fetched only once the page has
 * been drawn and the browser is idle, so it never holds up the page or its data: until then its frame stands empty at
 * its own size, with the factory's dot, and nothing moves when the map arrives.
 */
const LocalMap = lazy(() => import('./LocalMap'));
/** Without a map key there is no local map to wait for: the outline of the country is drawn at once. */
const HAS_MAP_KEY = Boolean(((import.meta.env.VITE_MAP_TOKEN as string | undefined) ?? '').trim());

/** True once the browser has drawn the page and is idle (a moment later where it cannot say). */
function useWhenIdle(): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(() => setIdle(true), { timeout: 1500 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = setTimeout(() => setIdle(true), 300);
    return () => clearTimeout(timer);
  }, []);
  return idle;
}

/** The local map's frame, empty: the same box and dot as LocalMap, so the map arrives without moving anything. */
function LocalMapFrame() {
  return (
    <span className="relative block aspect-[2/1] w-full overflow-hidden" data-local-map-waiting>
      <span aria-hidden="true" className="absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-surface bg-accent" />
    </span>
  );
}

/**
 * The heading card's map: the record's factories on the country, framed, with the way to the full map on it.
 * Tapping the map itself opens the map there too.
 */
export function MapHero({ to, dim, near, ...map }: React.ComponentProps<typeof FootprintMap> & { to?: string; dim?: boolean; near?: { latitude: number; longitude: number } }) {
  // One factory is shown in its own surroundings, a few miles across; a company's factories on the country.
  const [failed, setFailed] = useState(false);
  const unavailable = useCallback(() => setFailed(true), []);
  const idle = useWhenIdle();
  const drawing =
    near && HAS_MAP_KEY && !failed ? (
      idle ? (
        <Suspense fallback={<LocalMapFrame />}>
          <LocalMap latitude={near.latitude} longitude={near.longitude} dim={dim} onUnavailable={unavailable} />
        </Suspense>
      ) : (
        <LocalMapFrame />
      )
    ) : (
      <span className="block px-3 py-3">
        <FootprintMap {...map} className={cn('mx-auto max-h-56 max-w-xl', dim && 'opacity-50')} />
      </span>
    );
  return (
    <div className="relative overflow-hidden rounded-xl bg-bg" data-map-hero>
      {to ? (
        <Link to={to} aria-label="Open the map here" className={cn('block', focusRing)}>
          {drawing}
        </Link>
      ) : (
        drawing
      )}
      {to && (
        <Link
          to={to}
          className={cn('absolute bottom-2.5 right-2.5 inline-flex min-h-9 items-center gap-1.5 rounded-[10px] bg-surface px-3 text-sm font-medium text-text-1 shadow-raise [@media(pointer:coarse)]:min-h-11', focusRing)}
          data-open-map
        >
          <MapIcon aria-hidden="true" className="h-4 w-4" />
          Open map
        </Link>
      )}
    </div>
  );
}

/**
 * Open jobs at a company, a factory, for a career or asking for a skill. Drawn only when there is one.
 * `said` is what the page has already said of every job in the list (its career, its company, its factory): a row's
 * first line is a job's name, always, with the opening's own name beside it, and it never repeats what the page has
 * said (`JobRecordRow`; `jobRow` in lib/jobRow.ts is the rule).
 */
export function OpenJobsSection({ jobs, said, total, all }: { jobs: CareerJob[]; said?: JobListSays; total?: number; all?: string }) {
  // The page lists the newest five. When more are open, one link leads to all of them on Jobs.
  const shown = jobs.slice(0, JOBS_SHOWN);
  const count = typeof total === 'number' ? total : jobs.length;
  const more = all && count > shown.length;
  return (
    <DetailSection id="jobs" title="Open jobs" note={typeof total === 'number' && total > 0 ? total.toLocaleString('en-US') : undefined}>
      <RecordList
        footer={
          more ? (
            <PanelFooterLink to={all} data-all-jobs="">
              All {count.toLocaleString('en-US')} open jobs
            </PanelFooterLink>
          ) : undefined
        }
      >
        {shown.map((job) => (
          <JobRecordRow key={job.id} job={job} said={{ ...said, among: shown }} />
        ))}
      </RecordList>
    </DetailSection>
  );
}

/** How many industries are listed before "Show all". */
const INDUSTRIES_SHOWN = 4;

/** Industries as rows, each leading to its page; with a figure (factories) when there is one to give. */
export function IndustryRows({ industries }: { industries: { name: string; factoryCount?: number }[] }) {
  const [showAll, setShowAll] = useState(false);
  // A list a row or two longer than the cut is shown whole.
  const cut = industries.length > INDUSTRIES_SHOWN + 2;
  return (
    <>
      <RecordList footer={cut && <ShowAll open={showAll} total={industries.length} onToggle={() => setShowAll((value) => !value)} />}>
        {(showAll || !cut ? industries : industries.slice(0, INDUSTRIES_SHOWN)).map((industry) => (
          <RecordRow
            key={industry.name}
            to={industryPath(industry.name) ?? '/industries'}
            title={industryLabel(industry.name)}
            figure={industry.factoryCount}
            figureLabel="factories"
          />
        ))}
      </RecordList>
    </>
  );
}

/** How many military careers a section lists before "Show all". */
const MILITARY_SHOWN = 5;

/**
 * Military careers as rows, each under its full title with its kind and code
 * in the grey line ("Navy rating · HT") and, where the section says how much
 * of a path each holds, that after it ("12 of 19 skills"). The page's last
 * section wherever it stands: a military career is where a person comes from.
 */
export function MilitaryCareerRows({ careers, ...rest }: { careers: (MilitaryCareerRow & { held?: number; total?: number })[] } & Record<`data-${string}`, string>) {
  const [showAll, setShowAll] = useState(false);
  // A list a row or two longer than the cut is shown whole.
  const cut = careers.length > MILITARY_SHOWN + 2;
  return (
    <>
      <RecordList {...rest} footer={cut && <ShowAll open={showAll} total={careers.length} onToggle={() => setShowAll((value) => !value)} />}>
        {(showAll || !cut ? careers : careers.slice(0, MILITARY_SHOWN)).map((career) => (
          <RecordRow
            key={career.id}
            to={`/occupations/${career.id}`}
            title={career.title}
            subtitle={[kindLine(career.kind, career.code), career.total ? `${career.held ?? 0} of ${career.total} skills` : null].filter(Boolean).join(' · ') || null}
            data-military-career={career.id}
          />
        ))}
      </RecordList>
    </>
  );
}
