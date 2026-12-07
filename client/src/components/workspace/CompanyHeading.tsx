import { Link } from 'react-router-dom';
import { Check, ChevronDown } from '@/components/ui/icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn, labelClass, pageTitleClass } from '@/lib/utils';
import { formatCompanyName } from '@shared/displayName';
import type { EmployerCompany } from '../../lib/employer';
import { COMPANY_VIEWS, COMPANY_VIEW_LABEL, yourCompanyHref, type CompanyView } from '../../lib/yourCompany';
import CompanyLogo from '../CompanyLogo';
import { secondaryActionClass } from '../layout/Panel';
import TabRow, { type TabItem } from '../layout/TabRow';

/**
 * The head of Your company: the page's name in label type over the company's
 * own, its mark before it, as a record's page is headed; with several
 * companies, one quiet control at its right that switches between them; and
 * under it the workspace's views as a row of words (Jobs, Roles, Factories),
 * each a link to the view's address.
 */

/** How a company is named in the address: its slug, else its id; nothing for the person's first, which the page opens on. */
export function companyInAddress(company: EmployerCompany, companies: readonly EmployerCompany[]): string | null {
  return companies[0]?.companyId === company.companyId ? null : (company.slug ?? company.companyId);
}

interface CompanyHeadingProps {
  company: EmployerCompany;
  /** Every company the person has access to, in the page's order: the first is the one it opens on. */
  companies: readonly EmployerCompany[];
  view: CompanyView;
}

export default function CompanyHeading({ company, companies, view }: CompanyHeadingProps) {
  const at = companyInAddress(company, companies);
  const tabs: TabItem<CompanyView>[] = COMPANY_VIEWS.map((key) => ({ key, label: COMPANY_VIEW_LABEL[key], href: yourCompanyHref({ company: at, view: key }) }));
  return (
    <>
      <header className="mb-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 sm:mb-4" data-company-heading={company.companyId}>
        <div className="min-w-0">
          <p className={cn(labelClass, 'mb-1.5')} data-page-name>
            Your company
          </p>
          <div className="flex min-w-0 items-center gap-3">
            <CompanyLogo name={company.companyName} domain={company.domain} size={40} />
            <h1 className={cn(pageTitleClass, 'min-w-0 break-words [text-wrap:balance]')}>{formatCompanyName(company.companyName)}</h1>
          </div>
        </div>
        {companies.length > 1 && (
          <DropdownMenu>
            <DropdownMenuTrigger className={cn(secondaryActionClass, 'shrink-0')} data-company-switch>
              Switch company
              <ChevronDown className="h-4 w-4 text-text-2" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border-line-strong bg-surface p-1.5">
              {companies.map((each) => {
                const current = each.companyId === company.companyId;
                return (
                  <DropdownMenuItem key={each.companyId} asChild className="cursor-pointer px-2.5 py-2.5 text-sm focus:bg-surface-hover">
                    {/* The view stays as it is: the same list, of another company. */}
                    <Link to={yourCompanyHref({ company: companyInAddress(each, companies), view })} aria-current={current ? 'true' : undefined} data-company-option={each.companyId}>
                      <span className={cn('min-w-0 flex-1 break-words', current ? 'font-medium text-text-1' : 'text-text-2')}>{formatCompanyName(each.companyName)}</span>
                      {current && <Check className="h-4 w-4 shrink-0 text-text-1" aria-hidden="true" />}
                    </Link>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>
      <TabRow label="Your company" items={tabs} active={view} />
    </>
  );
}
