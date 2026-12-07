import { Link, useSearchParams } from 'react-router-dom';
import { Check } from '@/components/ui/icons';
import { cn, companyFigure, focusRing, optionTileClass, plural } from '@/lib/utils';
import { industryLabel } from '@shared/industry';
import { WITHIN_CHOICES, milesWords, readWithin, useSupply, useTalent, type Within } from '../../lib/around';
import type { EmployerCompany } from '../../lib/employer';
import { CardNote, LoadError, RowsSkeleton, SegmentedChoice } from '../account/parts';
import CompanyLogo from '../CompanyLogo';
import { DetailSection, RecordList, RecordRow } from '../layout/Page';

/**
 * Your company's Talent and Supply (`?view=talent`, `?view=supply`): what
 * stands around the company's factories, from the data we hold
 * (server/lib/around.ts), for its own people. The distance is chosen once for
 * both (`&within=`, 25 to 200 miles, to the nearest of its factories).
 *
 * Talent: for each of its roles that is a career, where people do that work
 * nearby: the factories in the industries the career is typical of and the
 * people recorded there, the employers with the most, the open jobs for it at
 * other companies, the military careers that reach it.
 *
 * Supply: the factories nearby by industry, each of the 21 with how many; the
 * industries chosen (`&industries=`) list their factories, nearest first.
 */

const WITHIN_OPTIONS = WITHIN_CHOICES.map((miles) => ({ value: String(miles) as `${Within}`, label: `${miles} mi` }));

function useWithin(): [Within, (next: Within) => void] {
  const [params, setParams] = useSearchParams();
  const within = readWithin(params.get('within'));
  const set = (next: Within) =>
    setParams(
      (was) => {
        const now = new URLSearchParams(was);
        if (next === 50) now.delete('within');
        else now.set('within', String(next));
        return now;
      },
      { replace: true }
    );
  return [within, set];
}

function WithinChoice({ within, onChange }: { within: Within; onChange: (next: Within) => void }) {
  return <SegmentedChoice label="Within" options={WITHIN_OPTIONS} value={String(within) as `${Within}`} onChange={(next) => onChange(Number(next) as Within)} className="grid-cols-4" optionClassName="px-2.5" />;
}

function Unplaced() {
  return <CardNote className="py-3">None of the company’s factories is on the map yet, so nothing is near it.</CardNote>;
}

export function TalentView({ company }: { company: EmployerCompany }) {
  const [within, setWithin] = useWithin();
  const talent = useTalent(company.companyId, within);
  const roles = talent.data?.roles ?? [];
  return (
    <DetailSection title="Talent" note={`within ${within} miles of your factories`} action={<WithinChoice within={within} onChange={setWithin} />} className="mt-0" data-talent={company.companyId}>
      {talent.isPending ? (
        <div className="p-4">
          <RowsSkeleton rows={3} />
        </div>
      ) : talent.isError ? (
        <div className="p-4">
          <LoadError error={talent.error} onRetry={() => void talent.refetch()} retrying={talent.isFetching} />
        </div>
      ) : !talent.data?.placed ? (
        <Unplaced />
      ) : roles.length === 0 ? (
        <CardNote className="py-3">None yet. Add a role that is a career in Roles, and where people do that work near you is shown here.</CardNote>
      ) : (
        <ul className="divide-y divide-line" data-talent-roles>
          {roles.map((role) => {
            const facts = [
              role.factories > 0 ? plural(role.factories, 'factory', 'factories') : null,
              role.people ? `${role.people.toLocaleString('en-US')} people${role.counted < role.factories ? ` at ${role.counted} of ${role.factories}` : ''}` : null,
              role.openJobs > 0 ? `${plural(role.openJobs, 'open job', 'open jobs')} at others` : null,
              role.military > 0 ? `${plural(role.military, 'military career reaches', 'military careers reach')} it` : null,
            ].filter(Boolean);
            return (
              <li key={role.occupation.id} className="px-4 py-3" data-talent-role={role.occupation.id}>
                <p className="text-sm font-medium text-text-1">{role.occupation.title}</p>
                <p className="text-[13px] text-text-2">{facts.length ? facts.join(' · ') : 'No factory of its industries nearby.'}</p>
                <p className="text-[13px] text-text-3">{role.everywhere ? 'Found in factories of every industry.' : role.industries.length ? `In ${role.industries.map(industryLabel).join(', ')}.` : null}</p>
                {role.employers.length > 0 && (
                  <ul className="mt-2 flex flex-col gap-1.5" aria-label="Who does it near you">
                    {role.employers.map((employer) => (
                      <li key={employer.id} className="flex items-baseline justify-between gap-3 text-[13px]">
                        <Link to={`/companies/${employer.slug ?? employer.id}`} className="min-w-0 truncate text-text-1 underline">
                          {employer.name}
                        </Link>
                        <span className="shrink-0 tabular-nums text-text-3">{companyFigure({ people: employer.people, factories: employer.factories })}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </DetailSection>
  );
}

export function SupplyView({ company }: { company: EmployerCompany }) {
  const [within, setWithin] = useWithin();
  const [params, setParams] = useSearchParams();
  const chosen = (params.get('industries') ?? '').split(',').filter(Boolean);
  const supply = useSupply(company.companyId, within, chosen);
  const toggle = (slug: string) =>
    setParams(
      (was) => {
        const now = new URLSearchParams(was);
        const next = chosen.includes(slug) ? chosen.filter((each) => each !== slug) : [...chosen, slug];
        if (next.length) now.set('industries', next.join(','));
        else now.delete('industries');
        return now;
      },
      { replace: true }
    );
  const data = supply.data;

  return (
    <div className="flex flex-col gap-3">
      <DetailSection title="Supply" note={`within ${within} miles of your factories`} action={<WithinChoice within={within} onChange={setWithin} />} className="mt-0" data-supply={company.companyId}>
        {supply.isPending && !data ? (
          <div className="p-4">
            <RowsSkeleton rows={3} />
          </div>
        ) : supply.isError ? (
          <div className="p-4">
            <LoadError error={supply.error} onRetry={() => void supply.refetch()} retrying={supply.isFetching} />
          </div>
        ) : !data?.placed ? (
          <Unplaced />
        ) : data.industries.length === 0 ? (
          <CardNote className="py-3">No other factory within {within} miles.</CardNote>
        ) : (
          <div className="p-4">
            <p className="mb-3 text-[13px] text-text-3">Choose what you buy to list the factories that make it.</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" data-supply-industries>
              {data.industries.map((industry) => {
                const on = chosen.includes(industry.slug);
                return (
                  <button
                    key={industry.slug}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() => toggle(industry.slug)}
                    className={cn(optionTileClass(on), 'flex items-start gap-2 px-3 py-2 text-left', focusRing)}
                    data-supply-industry={industry.slug}
                  >
                    {on && <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />}
                    <span className="min-w-0">
                      <span className="block text-sm">{industryLabel(industry.name)}</span>
                      <span className="block text-[13px] tabular-nums text-text-3">{companyFigure({ people: industry.people, counted: industry.counted, factories: industry.factories })}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </DetailSection>

      {data?.placed && chosen.length > 0 && (
        <DetailSection title="Factories" note={data.total > data.factories.length ? `${data.factories.length} of ${data.total.toLocaleString('en-US')}, nearest first` : `${data.total.toLocaleString('en-US')}, nearest first`} className="mt-0">
          {data.factories.length === 0 ? (
            <CardNote className="py-3">None of these within {within} miles.</CardNote>
          ) : (
            <RecordList data-supply-factories>
              {data.factories.map((factory) => (
                <RecordRow
                  key={factory.id}
                  to={`/factories/${factory.id}`}
                  lead={<CompanyLogo name={factory.company.name} domain={factory.company.domain} size={32} />}
                  title={factory.name}
                  subtitle={[factory.company.name !== factory.name ? factory.company.name : null, factory.city && factory.state ? `${factory.city}, ${factory.state}` : factory.state, milesWords(factory.miles), factory.people ? `${factory.people.toLocaleString('en-US')} people` : null, factory.industry ? industryLabel(factory.industry) : null]
                    .filter(Boolean)
                    .join(' · ')}
                  data-supply-factory={factory.id}
                />
              ))}
            </RecordList>
          )}
        </DetailSection>
      )}
    </div>
  );
}
