import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { type CompanyDetail } from '../../lib/api';
import { formatFactoryName, formatCompanyName } from '@shared/displayName';
import { everydayIndustry, industryByName, industryPath } from '@shared/industry';
import { versionPath } from '@shared/versions';
import { factoryNameUnderCompany } from '@shared/factoryName';
import { versionLine } from '../../lib/versions';
import { TOOL_KIND_WORD, toolPath } from '../../lib/tools';
import CompanyLogo from '../CompanyLogo';
import { CompanyFamily, ownCareerLine, placeOf } from './RecordFacts';
import { DetailsSection, Figures, StatusPill, figureOf } from '../layout/Facts';
import { cityState, stateName } from '../../lib/places';
import {
  DetailHeader,
  DetailSection,
  RecordList,
  RecordRow,
  ShowAll,
} from '../layout/Page';
import { cn } from '@/lib/utils';
import { type Head, streetAddress, factLinkClass, MapHero, OpenJobsSection, CAREERS_SHOWN } from './parts';

/** How many of the tools a company makes are listed before "Show all". */
const TOOLS_SHOWN = 5;

/** How many factories are listed before "Show all". */
const PLANTS_SHOWN = 5;

/**
 * A company's page. Who it is, where it is, whether it is hiring, its factories
 * and the careers at them. About seven companies in ten have one factory: for
 * those the page leads with that factory's own facts and address, in place of
 * counting to one and listing one row.
 *
 * A military service is an employer with no factories: its page has no footprint
 * and no map action, and lists its careers (the ratings, MOS or specialties
 * that are its own) in place of factories.
 */
export default function CompanyDetailView({ data, head }: { data: CompanyDetail; head: Head }) {
  const [showAllPlants, setShowAllPlants] = useState(false);
  const [showAllCareers, setShowAllCareers] = useState(false);
  const [showAllTools, setShowAllTools] = useState(false);
  const tools = data.tools ?? [];
  const name = formatCompanyName(data.name);
  const plants = useMemo(() => data.factories ?? [], [data.factories]);
  const jobs = data.jobs ?? [];
  const only = plants.length === 1 ? plants[0] : null;

  // Factories that can be placed, for the footprint and for framing them on the map.
  const placed = useMemo(
    () =>
      plants
        .map((plant) => ({ plant, latitude: parseFloat(plant.latitude ?? ''), longitude: parseFloat(plant.longitude ?? '') }))
        .filter((entry) => Number.isFinite(entry.latitude) && Number.isFinite(entry.longitude)),
    [plants]
  );

  // Factories per state, most first: "Texas 6 · California 2".
  const byState = useMemo(() => {
    const counts = new Map<string, number>();
    for (const plant of plants) if (plant.state) counts.set(plant.state, (counts.get(plant.state) ?? 0) + 1);
    return [...counts.entries()]
      .map(([code, count]) => ({ code, count, name: stateName(code) }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [plants]);

  // Factories whose size is known come first, the largest first; the rest by state and name.
  const sortedPlants = useMemo(
    () =>
      [...plants].sort(
        (a, b) =>
          (b.workforceSize ?? 0) - (a.workforceSize ?? 0) ||
          (a.state ?? 'ZZ').localeCompare(b.state ?? 'ZZ') ||
          formatFactoryName(a.name).localeCompare(formatFactoryName(b.name))
      ),
    [plants]
  );
  const shownPlants = showAllPlants ? sortedPlants : sortedPlants.slice(0, PLANTS_SHOWN);

  // A company's industries are the ones its factories are in (the 21), the one
  // with most of its factories first. Each is a page of its own; where the factories
  // are all in one state, that state's page of it.
  // In everyday words (Aerospace, Semiconductors), each leading to the subsector's page it belongs to.
  const industries = useMemo(() => {
    const counts = new Map<string, { count: number; subsector: string }>();
    for (const plant of plants) {
      const industry = industryByName(plant.industry);
      const word = everydayIndustry(plant.naics, plant.industry);
      if (!industry || !word) continue;
      const entry = counts.get(word) ?? { count: 0, subsector: industry.name };
      entry.count += 1;
      counts.set(word, entry);
    }
    return [...counts.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0])).map(([word, entry]) => ({ word, subsector: entry.subsector }));
  }, [plants]);
  const oneState = byState.length === 1 ? byState[0].code : null;

  // Its own careers, as the server orders them: those of its open jobs (with how many are open), then the
  // ones it has its own version of, then those recorded at its factories. A career it has a version of opens
  // that version. The careers typical of its industry are not the company's and are not listed here.
  const versions = new Map((data.versions ?? []).map((version) => [version.occupation.id, version]));
  const careers = (data.careers ?? []).map((career) => {
    const version = versions.get(career.id);
    return {
      id: career.id,
      title: career.title,
      to: version ? versionPath(career.id, data) : `/occupations/${career.id}`,
      line: [ownCareerLine(career), version ? versionLine(version) : null].filter(Boolean).join(' · ') || null,
      version: Boolean(version),
    };
  });
  // A military service: its careers are the page. Each keeps its full title, with its code and home in the grey line.
  const service = data.service ?? null;
  const serviceCareers = data.serviceCareers ?? [];
  const onlyStreet = only ? streetAddress(only) : null;

  const heroPoints = placed.map((entry) => ({
    id: entry.plant.id,
    latitude: entry.latitude,
    longitude: entry.longitude,
    label: formatFactoryName(entry.plant.name),
  }));
  const headquarters = data.headquarters ?? null;
  const parent = data.parent ?? null;

  return (
    <>
      <DetailHeader
        {...head}
        kind={service ? 'Military service' : 'Company'}
        title={name}
        status={only ? <StatusPill status={only.status ?? 'operating'} /> : undefined}
        hero={placed.length > 0 ? <MapHero points={heroPoints} to={`/map?company=${data.slug ?? data.id}`} /> : undefined}
        mark={<CompanyLogo name={name} domain={data.domain} size={40} />}
        qualifier={
          <>
            {only && cityState(only.city, only.state) && <p className="mt-1 text-[15px] text-text-2">{cityState(only.city, only.state)}</p>}
            {industries.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-1.5" data-company-industries>
                {industries.slice(0, 2).map((industry) => (
                  <li key={industry.word}>
                    <Link
                      to={industryPath(industry.subsector, { state: oneState }) ?? '/industries'}
                      className="inline-flex min-h-8 items-center rounded-lg bg-surface-hover px-2.5 text-sm text-text-1 [@media(pointer:coarse)]:min-h-10"
                    >
                      {industry.word}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        }
        description={data.description}
      >
        <Figures
          figures={[
            service && serviceCareers.length > 0 ? { value: serviceCareers.length.toLocaleString('en-US'), label: 'Careers', to: '#occupations' } : null,
            figureOf(only ? only.workforceSize : data.totalWorkforce) ? { value: figureOf(only ? only.workforceSize : data.totalWorkforce), label: 'People' } : null,
            (data.openJobCount ?? 0) > 0 ? { value: (data.openJobCount ?? 0).toLocaleString('en-US'), label: 'Open jobs', to: '#jobs' } : null,
            plants.length > 1 ? { value: plants.length.toLocaleString('en-US'), label: 'Factories', to: '#factories' } : null,
          ]}
        />
      </DetailHeader>

      {/* Open jobs: said only when there are some */}
      {jobs.length > 0 && <OpenJobsSection jobs={jobs} said={{ company: true }} total={data.openJobCount} all={`/jobs?company=${data.id}`} />}

      {/* The companies that are part of this one */}
      {(data.subsidiaries?.length ?? 0) > 0 && (
        <DetailSection id="companies" title="Companies">
          <CompanyFamily companies={data.subsidiaries ?? []} />
        </DetailSection>
      )}

      {/* Under the heading and the map, the page's two lists stand side by side on a desktop: its factories on
          the left and its own careers on the right. One column on a phone. With no careers of its own there is
          no Careers section, and the factories take the width. */}
      <div className={cn('grid grid-cols-1 gap-x-3', plants.length > 1 && careers.length > 0 && 'lg:grid-cols-2')} data-company-lists>
        {/* Every factory: where it is and what it makes */}
        {plants.length > 1 && (
          <DetailSection id="factories" title="Factories" note={plants.length.toLocaleString('en-US')} className="min-w-0">
            <RecordList
              footer={
                sortedPlants.length > PLANTS_SHOWN && (
                  <ShowAll open={showAllPlants} total={sortedPlants.length} onToggle={() => setShowAllPlants((value) => !value)} />
                )
              }
            >
              {shownPlants.map((plant) => (
                <RecordRow
                  key={plant.id}
                  to={`/factories/${plant.id}`}
                  title={factoryNameUnderCompany(plant, data)}
                  subtitle={[cityState(plant.city, plant.state), plant.status === 'under construction' ? 'Construction' : null].filter(Boolean).join(' · ') || null}
                  figure={plant.workforceSize ?? null}
                  figureLabel="people"
                />
              ))}
            </RecordList>
          </DetailSection>
        )}
        {careers.length > 0 && (
          <div className="min-w-0">
            {/* Its careers: the ones it has its own version of, then those recorded across its factories */}
            {careers.length > 0 && (
              <DetailSection id="occupations" title="Careers" note={careers.length.toLocaleString('en-US')}>
                <RecordList footer={careers.length > CAREERS_SHOWN && <ShowAll open={showAllCareers} total={careers.length} onToggle={() => setShowAllCareers((value) => !value)} />}>
                  {(showAllCareers ? careers : careers.slice(0, CAREERS_SHOWN)).map((career) => (
                    <RecordRow
                      key={career.id}
                      to={career.to}
                      title={career.title}
                      subtitle={career.line}
                      data-company-version={career.version ? career.id : undefined}
                    />
                  ))}
                </RecordList>
              </DetailSection>
            )}
          </div>
        )}
      </div>
      {/* The tools it makes: each opens the tool's page, with the jobs that name it. */}
      {tools.length > 0 && (
        <DetailSection id="tools" title="Tools">
          <RecordList data-company-tools="" footer={tools.length > TOOLS_SHOWN && <ShowAll open={showAllTools} total={tools.length} onToggle={() => setShowAllTools((value) => !value)} />}>
            {(showAllTools ? tools : tools.slice(0, TOOLS_SHOWN)).map((tool) => (
              <RecordRow key={tool.id} to={toolPath(tool)} title={tool.name} subtitle={TOOL_KIND_WORD[tool.kind]} data-tool={tool.id} />
            ))}
          </RecordList>
        </DetailSection>
      )}

      {/* A service's careers: the ratings, MOS or specialties that are its own. One that has none yet says so. */}
      {service && (
        <DetailSection id="occupations" title="Careers">
          {serviceCareers.length === 0 ? (
            <p className="text-sm text-text-2" data-service-careers="">
              None yet.
            </p>
          ) : (
            <>
              <RecordList data-service-careers="" footer={serviceCareers.length > CAREERS_SHOWN && <ShowAll open={showAllCareers} total={serviceCareers.length} onToggle={() => setShowAllCareers((value) => !value)} />}>
                {(showAllCareers ? serviceCareers : serviceCareers.slice(0, CAREERS_SHOWN)).map((career) => (
                  <RecordRow
                    key={career.id}
                    to={`/occupations/${career.id}`}
                    title={career.title}
                    subtitle={[career.code, career.home].filter(Boolean).join(' · ') || null}
                    data-service-career={career.id}
                  />
                ))}
              </RecordList>
            </>
          )}
        </DetailSection>
      )}

      {/* Details last: what a person looks up, not why they came. */}
      <DetailsSection
        rows={[
          [
            'Part of',
            parent ? (
              <Link to={`/companies/${parent.slug ?? parent.id}`} className={factLinkClass}>
                {formatCompanyName(parent.name)}
              </Link>
            ) : null,
          ],
          ['Headquarters', headquarters ? placeOf(headquarters) : null],
          ['Address', only && onlyStreet ? [onlyStreet, cityState(only.city, only.state)].filter(Boolean).join(', ') : null],
          ['Products', only?.products ?? null],
          ['Opened', only?.openedYear ? String(only.openedYear) : null],
          ['States', !only && byState.length > 1 ? byState.slice(0, 4).map((state) => `${state.name} ${state.count}`).join(' · ') + (byState.length > 4 ? ` · ${byState.length - 4} more` : '') : null],
        ]}
      />
    </>
  );
}
