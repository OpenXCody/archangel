import { Factory } from '@/components/ui/icons';
import { type CompanyDetail } from '../../../lib/api';
import { useMapStore } from '../../../stores/mapStore';
import { cityState } from '../../../lib/places';
import { formatFactoryName, formatCompanyName } from '@shared/displayName';
import CompanyLogo from '../../CompanyLogo';
import { companyTagPool, factoryTags } from '@shared/tags';
import { makesLine } from '@shared/newIndustries';
import { Heading, Section, JobRows, CareerRows, More, RowList, NodeRow, PageLinks, ListLink, Figures, SECONDARY_BUTTON, ownCareerLine } from './parts';

export default function CompanyView({ company }: { company: CompanyDetail }) {
  const { flyTo, selectFactory, setHoveredFactory } = useMapStore();
  const name = formatCompanyName(company.name);
  const plants = company.factories ?? [];
  // Its new industries, given by hand: where it has any they stand under its name in place of its tags.
  const labelled = (company.newIndustries ?? []).length > 0;
  const states = new Set(plants.map((f) => f.state).filter(Boolean));
  const jobs = company.jobs ?? [];
  // The record lists the first few open jobs and says how many there are in all.
  const openJobs = company.openJobCount ?? jobs.length;
  const careers = company.careers ?? [];
  const points = plants
    .filter((f) => f.latitude && f.longitude)
    .map((f): [number, number] => [parseFloat(f.longitude as string), parseFloat(f.latitude as string)])
    .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat));

  return (
    <>
      {/* What is this */}
      <Heading
        title={name}
        logo={<CompanyLogo name={name} domain={company.domain} size={44} />}
        // What it makes: its new industries where it has any, else the tags its factories fall under.
        subtitle={makesLine(company.newIndustries, companyTagPool(plants.map((plant) => ({ naics: plant.naics, subsector: plant.industry, companyName: company.name })))) ?? undefined}
      />
      {/* The way on, at the top, named for where it goes; what the company is, with it. */}
      <PageLinks links={[{ to: `/companies/${company.slug || company.id}`, label: 'Company page' }]} />
      {company.description && <p className="-mt-2 mb-6 text-[15px] leading-relaxed text-text-2">{company.description}</p>}
      <Figures
        items={[
          ...(plants.length > 0 ? [{ label: 'Factories', value: plants.length }] : []),
          ...(states.size > 1 ? [{ label: 'States', value: states.size }] : []),
          ...(openJobs > 0 ? [{ label: 'Open jobs', value: openJobs }] : []),
        ]}
      />
      {plants.length === 0 && <p className="mb-8 text-[15px] text-text-2">No factories are listed for this company.</p>}

      {/* What work is here */}
      {jobs.length > 0 && (
        <Section title="Open jobs">
          <JobRows jobs={jobs} limit={4} said={{ company: true }} />
          {openJobs > 4 && <ListLink to={`/jobs?company=${company.id}`}>All {openJobs.toLocaleString()} open jobs</ListLink>}
        </Section>
      )}

      {/* Its own careers: of its open jobs, its versions, those recorded at its factories. None of its own, no section. */}
      {careers.length > 0 && (
        <Section title="Careers">
          <CareerRows careers={careers.map((career) => ({ id: career.id, title: career.title, subtitle: ownCareerLine(career) }))} limit={6} />
          <More shown={Math.min(6, careers.length)} total={careers.length} noun="on the company's page" />
        </Section>
      )}

      {/* Where */}
      {plants.length > 0 && (
        <Section title="Factories">
          <RowList>
            {plants.slice(0, 6).map((plant) => (
              <NodeRow
                key={plant.id}
                icon={Factory}
                title={formatFactoryName(plant.name)}
                // Its place, and its first tag. A company with new industries says them once, under its name: its
                // factories' rows do not say them again, and say no tag in their place.
                subtitle={[cityState(plant.city, plant.state), labelled ? null : makesLine(null, factoryTags({ naics: plant.naics, subsector: plant.industry, companyName: company.name }), 1)].filter(Boolean).join(' · ') || undefined}
                onPress={() => {
                  selectFactory(plant.id);
                  if (plant.latitude && plant.longitude) {
                    flyTo({ kind: 'point', lat: parseFloat(plant.latitude), lng: parseFloat(plant.longitude), zoom: 10 });
                  }
                }}
                onHover={(over) => setHoveredFactory(over ? plant.id : null)}
              />
            ))}
          </RowList>
          <More shown={Math.min(6, plants.length)} total={plants.length} noun="on the map" />
          {points.length > 1 && (
            <button
              type="button"
              onClick={() => flyTo({ kind: 'points', points })}
              className={`mt-3 flex w-full px-4 py-2.5 ${SECONDARY_BUTTON}`}
            >
              Show all {points.length.toLocaleString()} on the map
            </button>
          )}
        </Section>
      )}

    </>
  );
}
