import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { type FactoryDetail } from '../../lib/api';
import { formatFactoryName, formatCompanyName } from '@shared/displayName';
import { industryPath } from '@shared/industry';
import { versionPath } from '@shared/versions';
import CompanyLogo from '../CompanyLogo';
import { ownCareerLine } from './RecordFacts';
import CountyLine from './CountyLine';
import { cityState } from '../../lib/places';
import {
  DetailHeader,
  DetailSection,
  RecordList,
  RecordRow,
  ShowAll,
} from '../layout/Page';
import { DetailsSection, Figures, StatusPill, TagChips, figureOf } from '../layout/Facts';
import { factoryTags, tagLabel } from '@shared/tags';
import { newIndustryPath } from '@shared/newIndustries';
import { CompanyTag, RecordTags } from '../layout/RecordTag';
import { type Head, streetAddress, factLinkClass, MapHero, OpenJobsSection, CAREERS_SHOWN } from './parts';

/**
 * A factory's page. It is about this factory and shows only what is known of
 * it: headed Factory, with its company as a tag under the name (the way to
 * the company's page); how many people, what it makes; where it is, drawn
 * alone on the map so the page is not taken for the company's; its open jobs;
 * its own careers (of its open jobs, its company's versions, those recorded
 * for it); more of the company's factories. Nothing about its industry in
 * general, and nothing about other companies. The same story its panel on the
 * map tells, with room for all of it.
 */
export default function FactoryDetailView({ data, head }: { data: FactoryDetail; head: Head }) {
  const [showAllCareers, setShowAllCareers] = useState(false);
  const name = formatFactoryName(data.name);
  const company = data.company;
  const companyName = company ? formatCompanyName(company.name) : null;
  const place = cityState(data.city, data.state);
  // What it makes: its first tag, or nothing.
  const firstTag = factoryTags({ naics: data.naics, subsector: data.industry, companyName: data.company?.name })[0];
  const industry = firstTag ? tagLabel(firstTag) : null;
  // The factory's industry is a page of its own, for the factory's state.
  const industryPage = industryPath(data.industry, { state: data.state });
  // Its company's new industries, given by hand: where there are any they are what it is said to make, in place of its tags.
  const labels = data.newIndustries ?? [];
  const underConstruction = data.status === 'under construction';
  const jobs = data.jobs ?? [];
  const nearby = useMemo(() => data.nearby ?? [], [data.nearby]);
  const latitude = parseFloat(data.latitude);
  const longitude = parseFloat(data.longitude);
  const located = Number.isFinite(latitude) && Number.isFinite(longitude);
  const plantCount = company?.siteCount ?? 0;
  // A company whose one factory this is, under the same name, would only repeat the heading.
  const companyIsThisPlant =
    companyName !== null && plantCount <= 1 && !company?.description && name.toLowerCase().startsWith(companyName.toLowerCase());
  const street = streetAddress(data);
  const careers = data.careers ?? [];

  // This factory alone: a map of the company's factories is the company's page.
  const points = useMemo(
    () => (located ? [{ id: data.id, latitude, longitude, label: formatFactoryName(data.name) }] : []),
    [data.id, data.name, located, latitude, longitude]
  );

  const products = data.products?.trim() || null;
  // What it is, in a sentence: its own description, else what it turns out.
  const sentence = data.description || products;
  const openJobs = data.openJobCount ?? jobs.length;

  return (
    <>
      <DetailHeader
        {...head}
        kind="Factory"
        title={name}
        status={<StatusPill status={data.status ?? 'operating'} />}
        hero={located ? <MapHero points={points} emphasis={data.id} near={{ latitude, longitude }} to={`/map?factory=${data.id}`} /> : undefined}
        // The company's mark stands before the name only where no tag under it names the company.
        mark={companyName && companyIsThisPlant ? <CompanyLogo name={companyName} domain={company?.domain} size={40} /> : undefined}
        qualifier={
          <>
            {place && <p className="mt-1 text-[15px] text-text-2" data-factory-place>{place}</p>}
            {/* Who runs it: the company, as a chip with its mark. */}
            {company && !companyIsThisPlant && (
              <RecordTags>
                <CompanyTag company={company} data-factory-company="" />
              </RecordTags>
            )}
            <TagChips tags={factoryTags({ naics: data.naics, subsector: data.industry, companyName: company?.name })} labels={labels} />
          </>
        }
        description={sentence}
      >
        <Figures
          figures={[
            !underConstruction && figureOf(data.workforceSize) ? { value: figureOf(data.workforceSize), label: 'People' } : null,
            openJobs > 0 && { value: openJobs.toLocaleString('en-US'), label: 'Open jobs', to: '#jobs' },
            underConstruction && data.openedYear ? { value: String(data.openedYear), label: 'Opens' } : null,
            !underConstruction && careers.length > 0 && { value: careers.length.toLocaleString('en-US'), label: careers.length === 1 ? 'Career' : 'Careers', to: '#occupations' },
          ]}
        />
      </DetailHeader>

      {/* Open jobs: said only when there are some */}
      {jobs.length > 0 && <OpenJobsSection jobs={jobs} said={{ factory: true }} total={data.openJobCount} all={`/jobs?plant=${data.id}`} />}

      {/* Its own careers: of its open jobs (with how many are open), its company's versions, those recorded for it */}
      {careers.length > 0 && (
        <DetailSection id="occupations" title="Careers here" note={careers.length.toLocaleString('en-US')}>
          <RecordList footer={careers.length > CAREERS_SHOWN && <ShowAll open={showAllCareers} total={careers.length} onToggle={() => setShowAllCareers((value) => !value)} />}>
            {(showAllCareers ? careers : careers.slice(0, CAREERS_SHOWN)).map((career) => (
              <RecordRow
                key={career.id}
                to={career.version && company ? versionPath(career.id, company) : `/occupations/${career.id}`}
                title={career.title}
                subtitle={ownCareerLine(career)}
              />
            ))}
          </RecordList>
        </DetailSection>
      )}

      {/* More of the same company, nearest first. Never another company's. */}
      {nearby.length > 0 && companyName && (
        <DetailSection title={`More ${companyName} factories`}>
          <RecordList>
            {nearby.map((plant) => (
              <RecordRow key={plant.id} to={`/factories/${plant.id}`} title={formatFactoryName(plant.name)} subtitle={cityState(plant.city, plant.state) || null} />
            ))}
          </RecordList>
        </DetailSection>
      )}

      {/* Details last: what a person looks up, not why they came. */}
      <DetailsSection
        rows={[
          ['Address', street ? [street, place].filter(Boolean).join(', ') : null],
          ['Opened', !underConstruction && data.openedYear ? String(data.openedYear) : null],
          labels.length > 0
            ? [
                labels.length > 1 ? 'New industries' : 'New industry',
                labels.map((label, i) => (
                  <Fragment key={label.slug}>
                    {i > 0 && ' · '}
                    <Link to={newIndustryPath(label.slug)} className={factLinkClass}>
                      {label.name}
                    </Link>
                  </Fragment>
                )),
              ]
            : [
                'Industry',
                industry ? (
                  industryPage ? (
                    <Link to={industryPage} className={factLinkClass}>
                      {industry}
                    </Link>
                  ) : (
                    industry
                  )
                ) : null,
              ],
          ['Products', data.description && products ? products : null],
        ]}
      >
        {located && <CountyLine factoryId={data.id} />}
      </DetailsSection>
    </>
  );
}
