import { useMemo, type ReactNode } from 'react';
import { ChevronDown } from '@/components/ui/icons';
import { US_STATES, type StateCode } from '@shared/states';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { industryLabel } from '@shared/industry';
import { TAGS, tagBySlug } from '@shared/tags';
import { SERVICES, serviceShortName, type ServiceKey } from '@shared/military';
import { SegmentedChoice } from '../account/parts';
import { cn, focusRing, labelClass } from '@/lib/utils';
import type { BrowseTab } from './ExploreNav';
import type { NewIndustry } from '@shared/newIndustries';

// Sort options per list
type SortOption = {
  value: string;
  label: string;
  field: string;
  order: 'asc' | 'desc';
};

const BY_NAME: SortOption[] = [
  { value: 'name-asc', label: 'Name A-Z', field: 'name', order: 'asc' },
  { value: 'name-desc', label: 'Name Z-A', field: 'name', order: 'desc' },
];
const BY_TITLE: SortOption[] = [
  { value: 'name-asc', label: 'Name A-Z', field: 'title', order: 'asc' },
  { value: 'name-desc', label: 'Name Z-A', field: 'title', order: 'desc' },
];

/** The Skills list's first order: not a sort of rows but the taxonomy's tree. */
export const SKILLS_BY_DOMAIN = 'domain';

export const SORT_OPTIONS: Record<BrowseTab, SortOption[]> = {
  // Companies have one order and no sort: most people, then open jobs, then
  // factories (the server's `byCompanyStanding`). A company is found by search.
  companies: [],
  // Most people first by default: the factories whose size is known lead, the
  // largest first, and the rest follow by name.
  factories: [{ value: 'people-desc', label: 'Most people', field: 'workforceSize', order: 'desc' }, ...BY_NAME],
  // Careers with a path first, the fullest first: the list opens on the ones
  // with something to follow, and a career that is only a title comes last.
  occupations: [{ value: 'skills-desc', label: 'Most skills', field: 'skillCount', order: 'desc' }, ...BY_TITLE],
  // By domain first: the taxonomy's own order, domain by domain and group by
  // group, which is the Atlas as a list (SkillTree). Then the skills most
  // careers use, and the alphabet.
  skills: [
    { value: SKILLS_BY_DOMAIN, label: 'By domain', field: 'domain', order: 'asc' },
    { value: 'careers-desc', label: 'Most careers', field: 'occupationCount', order: 'desc' },
    ...BY_NAME,
  ],
};

export interface FilterState {
  state?: StateCode;
  industry?: string;
  /** Skills: a domain's slug, and the slug of one of its groups. Careers: the slug of their home domain. */
  domain?: string;
  group?: string;
  /** Careers: the military careers in place of the civilian ones, all of them or one service's. */
  military?: MilitaryChoice;
}

/** What the Careers list's Military filter is set to: every military career, or one service's. */
export type MilitaryChoice = 'all' | ServiceKey;

/** The two sides of the Careers list: the careers of industry (the default) and the military ones. */
const SIDES = [
  { value: 'industry', label: 'Industry' },
  { value: 'military', label: 'Military' },
] as const;

/** The branches the military side can be narrowed to. */
const BRANCH_OPTIONS: { value: ServiceKey; label: string }[] = SERVICES.map((service) => ({
  value: service.key,
  label: serviceShortName(service.key) ?? service.name,
}));

/** A domain a list can be narrowed to, in the taxonomy's order: for Skills with its groups, for Careers alone. */
export interface DomainChoice {
  slug: string;
  name: string;
  groups?: { slug: string; name: string }[];
}

interface FilterBarProps {
  activeTab: BrowseTab;
  /** The chosen sort; a list with one order (Companies) has none. */
  sortValue: string | undefined;
  onSortChange: (value: string) => void;
  filters: FilterState;
  onFilterChange: (filters: FilterState) => void;
  /** Skills: the domains to offer, each with its groups. Careers: the domains that are some career's home. */
  domains?: DomainChoice[];
  /** Companies: the new industries to offer after the tags, under their own quiet heading. None, and the filter is the tags alone. */
  newIndustries?: readonly NewIndustry[];
  /** Leads the bar (the Skills list's switch to the Atlas). On a phone it shares the first line with the sort, and the filters follow. */
  leading?: ReactNode;
}

const ALL = '__all__';

const TRIGGER = `inline-flex h-11 min-w-0 items-center gap-1.5 text-sm transition-colors sm:h-9 ${focusRing}`;

/** A choice shown as text: the current value and a chevron. No box. */
function Choice({
  label,
  value,
  options,
  onChange,
  allLabel,
  align = 'start',
  more,
}: {
  label: string;
  value: string | undefined;
  options: { value: string; label: string }[];
  onChange: (value: string | undefined) => void;
  /** The entry that clears the choice ("All states"). Omit when one option is always chosen. */
  allLabel?: string;
  align?: 'start' | 'end';
  /** A second run of options after the first, under a quiet heading of its own (the new industries after the tags). */
  more?: { heading: string; options: { value: string; label: string }[] };
}) {
  const selected = [...options, ...(more?.options ?? [])].find((o) => o.value === value)?.label;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${label}: ${selected ?? allLabel ?? ''}`}
          className={cn(TRIGGER, selected && allLabel ? 'font-medium text-text-1' : 'text-text-2 hover:text-text-1')}
        >
          <span className="min-w-0 truncate">{selected ?? allLabel}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-text-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="max-h-[min(22rem,var(--radix-dropdown-menu-content-available-height))] min-w-[12rem]">
        <DropdownMenuRadioGroup value={value ?? ALL} onValueChange={(next) => onChange(next === ALL ? undefined : next)}>
          {allLabel && (
            <DropdownMenuRadioItem value={ALL} className="min-h-11 sm:min-h-9">
              {allLabel}
            </DropdownMenuRadioItem>
          )}
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value} className="min-h-11 sm:min-h-9">
              {option.label}
            </DropdownMenuRadioItem>
          ))}
          {more && more.options.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className={cn(labelClass, 'px-2 pb-1 pt-2')}>{more.heading}</DropdownMenuLabel>
              {more.options.map((option) => (
                <DropdownMenuRadioItem key={option.value} value={option.value} className="min-h-11 sm:min-h-9" data-new-industry={option.value}>
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </>
          )}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Filters on the left, sort on the right, all as plain text (the Careers
 * list's two sides are the product's segmented control). Companies have one
 * order, so their Industry filter stands where the sort would. A filter that
 * is set reads as its value; "Clear" puts the list back. How many rows match is
 * the list's own line, under this one.
 */
export default function FilterBar({
  activeTab,
  sortValue,
  onSortChange,
  filters,
  onFilterChange,
  domains = [],
  newIndustries = [],
  leading,
}: FilterBarProps) {
  const sortOptions = SORT_OPTIONS[activeTab];
  const stateOptions = useMemo(() => US_STATES.map((s) => ({ value: s.code as string, label: s.name as string })), []);
  // An industry is a tag, offered in the tags' order. One of the 21 an old link names stays choosable by its short name.
  const industryOptions = useMemo(() => {
    const tags = TAGS.filter((tag) => tag.slug !== 'other').map((tag) => ({ value: tag.slug, label: tag.name }));
    const current = filters.industry;
    return current && !tagBySlug(current) && !newIndustries.some((label) => label.slug === current) ? [...tags, { value: current, label: industryLabel(current) }] : tags;
  }, [filters.industry, newIndustries]);
  // The new industries, given to companies by hand, follow the tags on the Companies list, in the order their list has.
  const newIndustryOptions = useMemo(
    () => (activeTab === 'companies' ? newIndustries.map((label) => ({ value: label.slug, label: label.name })) : []),
    [activeTab, newIndustries]
  );
  // Domains and groups keep the taxonomy's order. A group is offered once its domain is chosen.
  const domainOptions = useMemo(() => domains.map((domain) => ({ value: domain.slug, label: domain.name })), [domains]);
  const groupOptions = useMemo(
    () => (domains.find((domain) => domain.slug === filters.domain)?.groups ?? []).map((group) => ({ value: group.slug, label: group.name })),
    [domains, filters.domain]
  );

  const showState = activeTab === 'factories';
  const showIndustry = (activeTab === 'companies' || activeTab === 'factories') && industryOptions.length > 0;
  const showDomain = (activeTab === 'skills' || activeTab === 'occupations') && domainOptions.length > 0;
  const showGroup = activeTab === 'skills' && showDomain && groupOptions.length > 0;
  // The Careers list is of civilian careers until it is asked for the military ones, all or one service's.
  const showMilitary = activeTab === 'occupations';
  // The switch between the two sides is not a filter to clear: Clear puts back what narrows the side that is on.
  const filtered = Boolean(filters.state || filters.industry || filters.domain || filters.group || (filters.military && filters.military !== 'all'));
  // Companies have no sort, so their one filter takes the sort's place on the right.
  const industryAtEnd = activeTab === 'companies';
  const industryChoice = showIndustry && (
    <Choice
      label="Industry"
      value={filters.industry}
      options={industryOptions}
      onChange={(value) => onFilterChange({ ...filters, industry: value })}
      allLabel="All industries"
      align={industryAtEnd ? 'end' : 'start'}
      more={{ heading: 'New industries', options: newIndustryOptions }}
    />
  );

  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-x-6 sm:mt-4">
      {leading}
      <div className={cn('flex min-w-0 flex-wrap items-center gap-x-6', leading && 'order-3 w-full sm:order-none sm:w-auto sm:flex-1')}>
        {showState && (
          <Choice
            label="State"
            value={filters.state}
            options={stateOptions}
            onChange={(value) => onFilterChange({ ...filters, state: value as StateCode | undefined })}
            allLabel="All states"
          />
        )}
        {!industryAtEnd && industryChoice}
        {showMilitary && (
          <SegmentedChoice
            label="Careers"
            options={SIDES}
            value={filters.military ? 'military' : 'industry'}
            // The two lists have different homes: a domain chosen for one is not kept for the other.
            onChange={(side) => onFilterChange({ ...filters, military: side === 'military' ? 'all' : undefined, domain: undefined })}
            className="my-1 h-9 w-44 shrink-0 grid-cols-2"
          />
        )}
        {showMilitary && filters.military && (
          <Choice
            label="Branch"
            value={filters.military === 'all' ? undefined : filters.military}
            options={BRANCH_OPTIONS}
            // A home one branch has may not be another's: the domain is chosen again.
            onChange={(value) => onFilterChange({ ...filters, military: (value as ServiceKey | undefined) ?? 'all', domain: undefined })}
            allLabel="All branches"
          />
        )}
        {showDomain && (
          <Choice
            label="Domain"
            value={filters.domain}
            options={domainOptions}
            // A group belongs to one domain: another domain, or none, clears it.
            onChange={(value) => onFilterChange({ ...filters, domain: value, group: undefined })}
            allLabel="All domains"
          />
        )}
        {showGroup && (
          <Choice
            label="Group"
            value={filters.group}
            options={groupOptions}
            onChange={(value) => onFilterChange({ ...filters, group: value })}
            allLabel="All groups"
          />
        )}
        {filtered && (
          <button type="button" onClick={() => onFilterChange(filters.military ? { military: 'all' } : {})} className={cn(TRIGGER, 'text-text-1 underline')}>
            Clear
          </button>
        )}
      </div>

      {industryAtEnd
        ? industryChoice
        : sortOptions.length > 0 && <Choice label="Sort" value={sortValue} options={sortOptions} onChange={(value) => value && onSortChange(value)} align="end" />}
    </div>
  );
}
