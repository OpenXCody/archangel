import { useState } from 'react';
import { cn } from '@/lib/utils';
import type { EmployerCompany } from '../../lib/employer';
import { factoriesInOrder, factoryRoles, factoryRow } from '../../lib/yourCompany';
import CompanyRequestForm from '../account/CompanyRequestForm';
import { CardNote } from '../account/parts';
import { DetailSection, RecordList, RecordRow } from '../layout/Page';
import { panelRowClass } from '../layout/Panel';

/**
 * Your company's Factories view: the company's factories, most people first, each a row that opens the factory's
 * page: its own name beside the company's, its town, its people where known and its open jobs; under it, quiet, the
 * roles the company placed there and how many people each needs (set in a role's editor). The card's last row asks
 * for a factory that is not listed.
 */
export default function FactoriesView({ company }: { company: EmployerCompany }) {
  const [asking, setAsking] = useState(false);
  const factories = factoriesInOrder(company.factories, company.companyName);

  const ask = asking ? (
    <div className="border-t border-line px-4 py-3" data-ask-for-factory-form>
      <CompanyRequestForm company={{ id: company.companyId, name: company.companyName }} onCancel={() => setAsking(false)} onDone={() => setAsking(false)} />
    </div>
  ) : (
    <button type="button" onClick={() => setAsking(true)} className={cn(panelRowClass, 'border-t border-line text-sm text-text-2 hover:text-text-1')} data-ask-for-factory>
      Ask for a factory to be added
    </button>
  );

  return (
    <DetailSection title="Factories" note={factories.length > 0 ? factories.length.toLocaleString('en-US') : undefined} className="mt-0">
      {factories.length === 0 && <CardNote className="pb-3">None yet.</CardNote>}
      <RecordList footer={ask} data-factories={company.companyId}>
        {factories.map((factory) => {
          const row = factoryRow(factory, company.companyName);
          const roles = factoryRoles(factory.id, company.roles ?? []);
          return (
            <RecordRow
              key={factory.id}
              to={`/factories/${factory.id}`}
              title={row.name}
              subtitle={row.line}
              below={roles ? <p className="text-[13px] leading-[18px] text-text-3" data-factory-roles>{roles}</p> : undefined}
              data-factory-row={factory.id}
            />
          );
        })}
      </RecordList>
    </DetailSection>
  );
}
