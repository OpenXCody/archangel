import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { industriesApi, type IndustryList as Industries } from '../../lib/api';
import { useNewIndustries } from '../../lib/queries';
import { newIndustryPath } from '@shared/newIndustries';
import { industryLabel } from '@shared/industry';
import { cn, focusRing, plural } from '@/lib/utils';
import { ChevronRight } from '@/components/ui/icons';
import { TAGS } from '@shared/tags';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, PageSection, detailActionClass } from '../layout/Page';
import { LoadError } from '../account/parts';
import {
  FigureList,
  Figures,
  PlaceChoice,
  SourceLine,
  officialFigures,
  placeQuery,
  placeSearch,
  readPlace,
  type PagePlace,
} from '../industry/parts';
import { publicKeys } from '../../lib/queryKeys';

function Body({ data, place }: { data: Industries; place: PagePlace }) {
  const figures = [
    ...officialFigures(data.manufacturing),
    ...(data.plants > 0 ? [{ label: 'Factories listed', value: data.plants.toLocaleString() }] : []),
  ];
  const search = placeSearch(place);
  if (data.industries.length === 0) {
    return <p className="mt-6 text-sm text-text-2">No factories are listed in {data.place.name}.</p>;
  }
  return (
    <>
      <Figures items={figures} />
      {data.manufacturing && <SourceLine stats={data.manufacturing} />}
      <div className="mt-8">
        <FigureList
          rows={data.industries.map((industry) => ({
            key: industry.slug,
            to: `/industries/${industry.slug}${search}`,
            label: industryLabel(industry.name),
            people: industry.employment,
            plants: industry.plants,
          }))}
        />
      </div>
    </>
  );
}

/** The same shape while the first answer is on its way: four figures, then rows. */
function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[4.5rem] rounded-xl" />
        ))}
      </div>
      <div className="mt-12 space-y-7">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex items-center justify-between gap-4">
            <Skeleton className="h-4" style={{ width: `${30 + ((i * 17) % 30)}%` }} />
            <Skeleton className="h-3 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Explore's Industries view (/industries): every manufacturing industry,
 * largest first, for the country or narrowed to a state or a focus area from
 * the address (?state=TX, ?area=austin). Above the list: manufacturing as a
 * whole in that place.
 */
/** One row of the Industries view: a name, what it is in a line, and the way on. A tag's and a new industry's alike. */
const ROW = cn('flex items-start gap-3 px-4 py-3.5 transition-colors hover:bg-surface-hover sm:px-5', focusRing);
const CARD = 'max-w-3xl overflow-hidden rounded-2xl bg-surface shadow-raise';

/**
 * The Industries tab: the tags, each with what puts a factory under it and its sub-tags, each opening the map
 * narrowed to it. The 21 official subsectors and their figures (`OfficialIndustries`) stay reachable at their own
 * addresses (/industries/<slug>), and are listed no longer here.
 *
 * It ends in one more section, "New industries", only while some company carries one: each label a row in the
 * tags' grammar, with how many companies carry it, opening the Companies list narrowed to it. With none the view is
 * the tags alone, as it was.
 */
export default function IndustryList() {
  useEffect(() => {
    document.title = 'Industries · Archangel';
  }, []);
  const labels = useNewIndustries().data ?? [];
  return (
    <>
      <ul className={cn(CARD, 'mt-2 sm:mt-4')} data-industries-view>
        {TAGS.filter((tag) => tag.slug !== 'other').map((tag) => (
          <li key={tag.slug} className="border-t border-line first:border-t-0">
            <Link to={`/map?industry=${encodeURIComponent(tag.slug)}`} className={ROW} data-tag={tag.slug}>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-medium text-text-1">{tag.name}</span>
                <span className="mt-0.5 block text-sm leading-snug text-text-2">{tag.definition}</span>
                {tag.subs.length > 0 && (
                  <span className="mt-1.5 block text-[13px] leading-snug text-text-3">{tag.subs.map((sub) => sub.name).join(' · ')}</span>
                )}
              </span>
              <ChevronRight aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-text-3" />
            </Link>
          </li>
        ))}
      </ul>
      {labels.length > 0 && (
        <PageSection plain title="New industries" className="mt-8 max-w-3xl">
          <ul className={CARD} data-new-industries>
            {labels.map((label) => (
              <li key={label.slug} className="border-t border-line first:border-t-0">
                <Link to={newIndustryPath(label.slug)} className={ROW} data-new-industry={label.slug}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-medium text-text-1">{label.name}</span>
                    <span className="mt-0.5 block text-sm leading-snug tabular-nums text-text-2">{plural(label.companies, 'company', 'companies')}</span>
                  </span>
                  <ChevronRight aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-text-3" />
                </Link>
              </li>
            ))}
          </ul>
        </PageSection>
      )}
    </>
  );
}

export function OfficialIndustries() {
  const [params] = useSearchParams();
  const place = readPlace(params);
  const where = placeQuery(place);

  const placeTitle = place.kind === 'state' || place.kind === 'area' ? place.name : null;
  useEffect(() => {
    document.title = placeTitle ? `Industries in ${placeTitle} · Archangel` : 'Industries · Archangel';
  }, [placeTitle]);

  const query = useQuery({
    queryKey: publicKeys.industries(where.state ?? null, where.area ?? null),
    queryFn: () => industriesApi.list(where),
    enabled: place.kind !== 'unknown',
    staleTime: 5 * 60_000,
    // Changing the place keeps the list drawn until the new place's figures arrive.
    placeholderData: (previous) => previous,
  });
  const data = query.data;

  return (
    // The figures read across a column, not across the whole page.
    <div className="max-w-3xl">
      <div className="my-2 sm:my-4">
        <PlaceChoice place={place} />
      </div>

      {place.kind === 'unknown' ? (
        <EmptyState
          title="That place is not listed"
          description={`“${place.asked}” is not a state.`}
          action={
            <Link to="/industries" className={detailActionClass}>
              Industries everywhere
            </Link>
          }
        />
      ) : data ? (
        <div className={cn('transition-opacity', query.isPlaceholderData && 'opacity-60')} aria-busy={query.isPlaceholderData || undefined} data-industries-view>
          <Body data={data} place={place} />
        </div>
      ) : query.isError ? (
        <LoadError error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} className="mt-6" />
      ) : (
        <Loading />
      )}
    </div>
  );
}
