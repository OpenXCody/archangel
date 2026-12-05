import { TAGS, tagBySlug } from '@shared/tags';
import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  useMemo,
  useId,
  type KeyboardEvent,
  type ElementType,
} from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Search, X, Building2, Briefcase, Loader2, Filter, Check, ChevronDown } from '@/components/ui/icons';
import { searchApi, type SearchEntityType } from '../../lib/api';
import { placeSearchAvailable, searchPlaces, type Place } from '../../lib/geocode';
import { useMapStore, type MapPlace } from '../../stores/mapStore';
import { US_STATES } from '@shared/states';
import { FOCUS_AREAS, type Bounds } from '@shared/scope';
import { industryLabel } from '@shared/industry';
import { readStored, writeStored } from '../../lib/storage';
import CompanyLogo from '../CompanyLogo';
import {
  groupHeading,
  groupRows,
  matchScore,
  noResults,
  recordRows,
  regionRows,
  ROWS_PER_GROUP,
  type SearchGroup,
  type SearchRow,
} from '../search/results';
import { LABEL_SMALL } from './panel/parts';
import { stateName } from '../../lib/places';
import { publicKeys } from '../../lib/queryKeys';

/** The sentence a first visit is given, once. */
// client/index.html carries the same sentence as the page's description.
const INTRODUCTION = 'Factories, careers and the skills they take, across US manufacturing.';
/** Set in this browser once the map has been used, so the introduction is not said again. */
const SEEN_KEY = 'archangel.map.seen';
/** Storage can be unavailable (private mode): then the introduction is said once per page load. */
let seenThisLoad = false;

function seenBefore(): boolean {
  return seenThisLoad || readStored(SEEN_KEY) !== null;
}

function markSeen(): void {
  seenThisLoad = true;
  writeStored(SEEN_KEY, '1');
}

/** What the API is asked for: the kinds the map can show. States, focus areas and places come from elsewhere. */
const ASKED: SearchEntityType[] = ['companies', 'factories', 'occupations', 'skills'];

/** A box about three miles across around a point, for a place that is only a point (a street address). */
function boxAround([lng, lat]: [number, number]): Bounds {
  const dLat = 0.022;
  const dLng = dLat / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  return [[lng - dLng, lat - dLat], [lng + dLng, lat + dLat]];
}

function toMapPlace(place: Place): MapPlace {
  return { name: place.name, context: place.context, bounds: place.bounds ?? boxAround(place.center) };
}

/** A chip under the search box: one or two buttons on one pill. */
function Chip({
  label,
  icon: Icon,
  pressed,
  title,
  onPress,
  onRemove,
  removeLabel,
}: {
  label: string;
  icon?: ElementType;
  pressed?: boolean;
  title?: string;
  onPress?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  return (
    <span className="map-chip text-[12px] font-medium">
      <span className="map-overlay map-chip-surface" aria-hidden="true" />
      <button
        type="button"
        onClick={onPress}
        aria-pressed={pressed}
        title={title}
        className={`max-w-[220px] gap-1.5 rounded-full pl-3 ${onRemove ? 'pr-1' : 'pr-3'}`}
      >
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
        <span className="truncate">{label}</span>
      </button>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={removeLabel} title={removeLabel} className="map-chip-close rounded-full">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </span>
  );
}

/**
 * Under the search box, in one row that scrolls sideways: what the map is
 * showing right now, each with the one control that turns it off, then the
 * focus areas, which are somewhere to go.
 */
function Chips() {
  const filters = useMapStore((s) => s.filters);
  const setFilters = useMapStore((s) => s.setFilters);
  const endSubject = useMapStore((s) => s.endSubject);
  const openSubject = useMapStore((s) => s.openSubject);
  const selectArea = useMapStore((s) => s.selectArea);
  const activeAreaId = useMapStore((s) => (s.selectedEntityType === 'area' ? s.selectedEntityId : null));
  const clearSelection = useMapStore((s) => s.clearSelection);
  const clearArea = () => clearSelection();

  const subject = filters.company
    ? { icon: Building2, name: filters.companyName ?? 'Company' }
    : filters.career
      ? { icon: Briefcase, name: filters.careerTitle ?? 'Career' }
      : null;

  return (
    <div className="map-chip-row">
      {(subject || filters.industry || filters.states.length > 0) && (
        <div role="group" aria-label="Showing on the map" className="flex gap-2">
          {subject && (
            <Chip
              icon={subject.icon}
              label={subject.name}
              pressed
              title={`Showing ${subject.name}`}
              onPress={openSubject}
              onRemove={endSubject}
              removeLabel={`Stop showing ${subject.name}`}
            />
          )}
          {filters.industry && (
            <Chip
              label={(tagBySlug(filters.industry)?.name ?? industryLabel(filters.industry))}
              pressed
              title={`Only ${(tagBySlug(filters.industry)?.name ?? industryLabel(filters.industry))} factories`}
              onRemove={() => setFilters({ industry: null })}
              removeLabel={`Show every industry, not only ${(tagBySlug(filters.industry)?.name ?? industryLabel(filters.industry))}`}
            />
          )}
          {filters.states.map((code) => (
            <Chip
              key={code}
              label={stateName(code)}
              pressed
              title={`Only factories in ${stateName(code)}`}
              onRemove={() => setFilters({ states: filters.states.filter((s) => s !== code) })}
              removeLabel={`Stop limiting the map to ${stateName(code)}`}
            />
          ))}
        </div>
      )}
      {activeAreaId && (
        <div role="group" aria-label="Area" className="flex gap-2">
          {FOCUS_AREAS.filter((area) => area.id === activeAreaId).map((area) => (
            <Chip key={area.id} label={area.name} pressed title={`Showing ${area.name}`} onPress={() => selectArea(area.id)} onRemove={clearArea} removeLabel={`Stop showing ${area.name}`} />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The filter panel: which factories are drawn at all. States (any number) and
 * one industry. Both are applied to pins the map already holds.
 */
/** How many industries the filters show before "All 14 industries". */
const FIRST_TAGS = 6;

function Filters({ id }: { id: string }) {
  const filters = useMapStore((s) => s.filters);
  const selectArea = useMapStore((s) => s.selectArea);
  const activeAreaId = useMapStore((s) => (s.selectedEntityType === 'area' ? s.selectedEntityId : null));
  const setFilters = useMapStore((s) => s.setFilters);
  const [stateQuery, setStateQuery] = useState('');
  // The first industries, the rest one press away, so the panel's other choices stay in sight.
  const allTags = TAGS.filter((tag) => tag.slug !== 'other');
  const chosenAt = allTags.findIndex((tag) => tag.slug === filters.industry);
  const [allIndustries, setAllIndustries] = useState(chosenAt >= FIRST_TAGS);
  const shownTags = allIndustries ? allTags : allTags.slice(0, FIRST_TAGS);


  const q = stateQuery.trim().toLowerCase();
  const matchingStates = q
    ? US_STATES.filter((s) => s.name.toLowerCase().startsWith(q) || s.code.toLowerCase() === q).slice(0, 6)
    : [];

  const toggleState = (code: string) => {
    const has = filters.states.includes(code);
    setFilters({ states: has ? filters.states.filter((s) => s !== code) : [...filters.states, code] });
    setStateQuery('');
  };

  // One kind of row for every choice: its name, and a check where it is chosen. No pills.
  // A choice is a tile with an edge, so it reads as something to press; the chosen one takes the ink edge and a check.
  const row = (chosen: boolean) =>
    `flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-lg border px-3 text-left text-[15px] text-text-1 transition-colors ${
      chosen ? 'border-text-1 bg-surface-hover font-medium' : 'border-line hover:border-line-strong'
    }`;
  // A section's name: small, spaced capitals, quieter than every choice under it.
  const heading = 'px-1 pb-2 text-[12px] font-medium uppercase tracking-[0.08em] text-text-3';

  return (
    <div id={id} className="border-t border-line px-3 pb-4 pt-4">
      <div role="group" aria-labelledby={`${id}-industry`}>
        <h4 id={`${id}-industry`} className={heading}>
          Industry
        </h4>
        <div className="grid grid-cols-2 gap-2">
          {shownTags.map((tag) => {
            const chosen = filters.industry === tag.slug;
            return (
              <button
                key={tag.slug}
                type="button"
                aria-pressed={chosen}
                title={tag.definition}
                onClick={() => setFilters({ industry: chosen ? null : tag.slug })}
                className={row(chosen)}
              >
                <span className="min-w-0 truncate">{tag.name}</span>
                {chosen && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        {allTags.length > FIRST_TAGS && (
          <button
            type="button"
            aria-expanded={allIndustries}
            onClick={() => setAllIndustries((all) => !all)}
            className="mt-2 flex min-h-10 items-center gap-1 px-1 text-sm text-text-2 hover:text-text-1"
          >
            {allIndustries ? 'Show fewer' : `Show all ${allTags.length}`}
            <ChevronDown aria-hidden="true" className={`h-4 w-4 text-text-3 ${allIndustries ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>

      <div role="group" aria-labelledby={`${id}-areas`} className="mt-6">
        <h4 id={`${id}-areas`} className={heading}>
          Area
        </h4>
        <div className="grid grid-cols-2 gap-2">
          {FOCUS_AREAS.map((area) => {
            const chosen = area.id === activeAreaId;
            return (
              <button key={area.id} type="button" aria-pressed={chosen} onClick={() => selectArea(area.id)} className={row(chosen)}>
                <span className="min-w-0 truncate">{area.name.replace(/, TX$/, '')}</span>
                {chosen && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </div>

      <div role="group" aria-labelledby={`${id}-states`} className="mt-6">
        <h4 id={`${id}-states`} className={heading}>
          States
        </h4>
        <input
          type="text"
          value={stateQuery}
          onChange={(e) => setStateQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && matchingStates[0]) toggleState(matchingStates[0].code);
          }}
          placeholder="Type a state"
          // With the keyboard up, the field stands at the top of the panel, its matches under it.
          onFocus={(e) => {
            const field = e.currentTarget;
            window.setTimeout(() => field.scrollIntoView({ block: 'start', behavior: 'smooth' }), 250);
          }}
          aria-label="Add a state to the filter"
          className="map-field map-row w-full rounded-lg border border-line-strong bg-bg px-3 text-text-1 placeholder:text-text-3"
        />
        {matchingStates.length > 0 && (
          <div className="mt-1">
            {matchingStates.map((state) => {
              const chosen = filters.states.includes(state.code);
              return (
                <button key={state.code} type="button" aria-pressed={chosen} onClick={() => toggleState(state.code)} className={row(chosen)}>
                  <span>{state.name}</span>
                  {chosen && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        )}
        {q && matchingStates.length === 0 && <p className="px-2 pt-2 text-[15px] text-text-2">No state starts with “{stateQuery.trim()}”.</p>}
        {filters.states.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {filters.states.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => toggleState(code)}
                aria-label={`Remove ${stateName(code)}`}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-surface-hover px-3 text-sm text-text-1"
              >
                {stateName(code)}
                <X className="h-3.5 w-3.5 text-text-3" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function MapSearch() {
  const baseId = useId();
  const listId = `${baseId}-results`;
  const filtersId = `${baseId}-filters`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [placeQuery, setPlaceQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isFocused, setIsFocused] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [introduce, setIntroduce] = useState(() => !seenBefore());

  const selectEntity = useMapStore((s) => s.selectEntity);
  const selectFactory = useMapStore((s) => s.selectFactory);
  const selectState = useMapStore((s) => s.selectState);
  const selectArea = useMapStore((s) => s.selectArea);
  const selectPlace = useMapStore((s) => s.selectPlace);
  const notice = useMapStore((s) => s.notice);
  const setNotice = useMapStore((s) => s.setNotice);
  const filtersActive = useMapStore((s) => s.filters.industry !== null || s.filters.states.length > 0);

  // The introduction is for the country with nothing chosen. A first visit
  // that arrives on a state, a company or a factory (a shared link) has a panel
  // saying what it is looking at; the sentence waits for the bare map. The
  // address is read as well as the store, which takes it up a moment after
  // the first paint.
  const { search: address } = useLocation();
  const nothingChosen = useMapStore(
    (s) => s.selectedEntityType === null && !s.filters.company && !s.filters.career && s.filters.industry === null && s.filters.states.length === 0
  );
  const bare = nothingChosen && !/[?&](factory|state|area|skill|place|company|career|industry)=/.test(address);

  // The introduction and any notice are said until the person does something.
  // Whatever they do first (a tap on the map, a key, the wheel) ends the
  // introduction for good in this browser.
  // The field says what it is by its placeholder; nothing is written inside it but a notice.
  void INTRODUCTION;
  void introduce;
  void bare;
  const caption = notice ?? null;
  useEffect(() => {
    if (!caption) return;
    // A notice raised by this very click or key press must outlive it.
    const armedAt = performance.now();
    const dismiss = () => {
      if (performance.now() - armedAt < 400) return;
      if (introduce && bare) {
        markSeen();
        setIntroduce(false);
      }
      if (notice) setNotice(null);
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const name of events) window.addEventListener(name, dismiss, { capture: true, passive: true });
    return () => {
      for (const name of events) window.removeEventListener(name, dismiss, { capture: true });
    };
  }, [caption, introduce, bare, notice, setNotice]);

  // Debounce the query: briefly for our own API, longer for the geocoder,
  // which is a metered third-party service.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    const timer = setTimeout(() => setPlaceQuery(query.trim()), 350);
    return () => clearTimeout(timer);
  }, [query]);

  const hasQuery = debouncedQuery.length >= 2;

  // Our own data: only the kinds the map can act on. States and focus areas
  // are short fixed lists the client already has, so they need no request.
  const { data: searchResults, isFetching: searching } = useQuery({
    queryKey: publicKeys.mapSearchFor(debouncedQuery),
    queryFn: () => searchApi.search(debouncedQuery, { limit: ROWS_PER_GROUP, types: ASKED }),
    enabled: hasQuery,
    staleTime: 30_000,
  });

  // Places (towns, counties, ZIP codes, addresses). Only with a map key. The
  // query function takes the signal, so a lookup the user has typed past is
  // cancelled; a failed lookup just leaves the group out.
  const placesEnabled = placeSearchAvailable() && placeQuery.length >= 3;
  const { data: places, isFetching: placesLoading } = useQuery({
    queryKey: publicKeys.mapPlaces(placeQuery),
    queryFn: ({ signal }) => searchPlaces(placeQuery, signal),
    enabled: placesEnabled,
    staleTime: 5 * 60_000,
    retry: false,
  });

  // A town typed by its exact name ("round rock") is what was asked for, so
  // its place row leads the list. Places arrive a moment after our own
  // results, though, and must not move a list that is already being read:
  // they lead only if nobody has moved the highlight by then.
  const listTouched = useRef(false);
  const [placesMayLead, setPlacesMayLead] = useState(true);
  useLayoutEffect(() => {
    setPlacesMayLead(!listTouched.current);
  }, [places]);

  // Results by group, in the words and the order every search here uses
  // (../search/results.ts). Places from the geocoder come last, with the one
  // exception above. Keyboard navigation walks the same order, so the first
  // row is what Enter takes.
  const groups = useMemo((): SearchGroup[] => {
    if (!hasQuery) return [];
    const q = debouncedQuery.toLowerCase();
    const own = groupRows({ regions: regionRows(q), ...recordRows(searchResults, q) });

    // Only places looked up for exactly what is typed now.
    const current = placesEnabled && placeQuery === debouncedQuery ? (places ?? []) : [];
    const placeRows: SearchRow[] = current.map((place) => ({
      kind: 'place',
      key: `place-${place.id}`,
      place,
      title: place.name,
      subtitle: place.context || undefined,
      score: matchScore(place.name, q),
    }));
    if (placeRows.length === 0) return own;
    const placeGroup: SearchGroup = { id: 'places', rows: placeRows };
    const ownBest = Math.max(0, ...own.flatMap((group) => group.rows.map((row) => row.score)));
    const namedExactly = placeRows[0].score === 4 && ownBest < 4;
    return namedExactly && placesMayLead ? [placeGroup, ...own] : [...own, placeGroup];
  }, [hasQuery, debouncedQuery, searchResults, places, placesEnabled, placeQuery, placesMayLead]);
  const rows = useMemo(() => groups.flatMap((group) => group.rows), [groups]);

  const close = useCallback(() => {
    setQuery('');
    setIsFocused(false);
    setShowFilters(false);
    inputRef.current?.blur();
  }, []);

  // Act on a result. Everything stays on the map.
  const chooseRow = useCallback(
    (row: SearchRow) => {
      close();
      switch (row.kind) {
        case 'area':
          selectArea(row.area.id);
          return;
        case 'state':
          // Same as clicking the state on the map: frame it and open its overview.
          selectState(row.code);
          return;
        case 'place':
          // Frame the place and open what is there.
          selectPlace(toMapPlace(row.place));
          return;
        case 'factory':
          selectFactory(row.id);
          return;
        case 'company':
          // The company becomes the map's subject: its factories alone, framed.
          selectEntity('company', row.id, row.title);
          return;
        case 'occupation':
          // The career becomes the map's subject: where its work is done.
          selectEntity('occupation', row.id, row.title);
          return;
        case 'skill':
          selectEntity('skill', row.id);
          return;
        case 'industry':
        case 'newIndustry':
        case 'job':
          // Not asked for here: the map has no panel for any of them.
          return;
      }
    },
    [close, selectArea, selectEntity, selectFactory, selectPlace, selectState]
  );

  const listOpen = isFocused && hasQuery;
  const stillSearching = searching || (placesEnabled && placesLoading);
  const activeRow = listOpen ? rows[selectedIndex] : undefined;
  const optionId = (row: SearchRow) => `${baseId}-${row.key}`;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'Escape':
        // Escape clears and closes in one press.
        e.stopPropagation();
        close();
        break;
      case 'ArrowDown':
        e.preventDefault();
        listTouched.current = true;
        setSelectedIndex((prev) => Math.min(prev + 1, Math.max(rows.length - 1, 0)));
        break;
      case 'ArrowUp':
        e.preventDefault();
        listTouched.current = true;
        setSelectedIndex((prev) => Math.max(prev - 1, 0));
        break;
      case 'Home':
        if (listOpen && rows.length > 0) {
          e.preventDefault();
          setSelectedIndex(0);
        }
        break;
      case 'End':
        if (listOpen && rows.length > 0) {
          e.preventDefault();
          setSelectedIndex(rows.length - 1);
        }
        break;
      case 'Enter':
        e.preventDefault();
        if (activeRow) chooseRow(activeRow);
        break;
    }
  };

  // The highlight starts on the first row of every new answer. Places
  // arriving a moment later are added below and do not move it.
  const leadingGroup = groups[0]?.id;
  useEffect(() => {
    setSelectedIndex(0);
  }, [debouncedQuery, searchResults, leadingGroup]);
  useEffect(() => {
    listTouched.current = false;
  }, [debouncedQuery]);

  // Keep the highlighted row in view when the arrow keys move it.
  useEffect(() => {
    if (!activeRow) return;
    document.getElementById(`${baseId}-${activeRow.key}`)?.scrollIntoView({ block: 'nearest' });
  }, [activeRow, baseId]);

  // Close when the pointer goes down anywhere else.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setIsFocused(false);
        setShowFilters(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  const expanded = listOpen || showFilters;

  return (
    <div className={`absolute left-4 right-4 top-4 sm:right-auto sm:w-[360px] ${expanded ? 'z-[60]' : 'z-40'}`} ref={rootRef} data-map-top-controls="" data-expanded={expanded || undefined}>
      <div className="map-overlay map-search-box rounded-2xl shadow-raise">
        {/* The field */}
        <div className="flex items-center gap-1 py-[5px] pl-4 pr-1.5 [@media(pointer:coarse)]:py-[3px]">
          <Search className="mr-2 h-5 w-5 shrink-0 text-text-1" aria-hidden="true" />
          <input
            ref={inputRef}
            id="map-search-input"
            type="text"
            role="combobox"
            aria-expanded={listOpen}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeRow ? optionId(activeRow) : undefined}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShowFilters(false);
            }}
            onFocus={() => setIsFocused(true)}
            onKeyDown={onKeyDown}
            placeholder="Place, company or career"
            // Heard as it is read.
            aria-label="Place, company or career"
            className="map-field map-search-input min-w-0 flex-1 text-ellipsis bg-transparent text-text-1 placeholder:text-text-2"
            style={{ outline: 'none', border: 'none', boxShadow: 'none', WebkitAppearance: 'none' }}
          />
          {stillSearching && hasQuery && <Loader2 className="mx-1 h-4 w-4 shrink-0 animate-spin text-text-2" aria-hidden="true" />}
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="map-search-button flex shrink-0 items-center justify-center rounded-lg text-text-1 transition-colors hover:bg-surface-hover"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowFilters((open) => !open);
              setQuery('');
            }}
            aria-label="Filter factories by industry and state"
            title="Filter"
            aria-expanded={showFilters}
            aria-controls={filtersId}
            // The funnel is quiet until a filter is set: its state is its brightness.
            className={`map-search-button flex shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-surface-hover hover:text-text-1 ${
              showFilters ? 'bg-surface-hover text-text-1' : filtersActive ? 'text-text-1' : 'text-text-2'
            }`}
          >
            <Filter className="h-4 w-4" />
          </button>
        </div>

        {/* One line, when there is one to say: what this is (a first visit), or what a link asked for that is not here. */}
        {caption && !expanded && (
          <p role="status" className="-mt-1 px-4 pb-3 text-[13px] leading-snug text-text-2 [text-wrap:balance]">
            {caption}
          </p>
        )}

        {showFilters && (
          <div className="max-sm:fixed max-sm:inset-x-0 max-sm:top-[var(--header-height)] max-sm:z-[70] max-sm:flex max-sm:h-[calc(100dvh-var(--header-height))] max-sm:flex-col max-sm:bg-surface" data-filters-sheet>
            <div className="flex items-center justify-between border-b border-line px-4 py-3 sm:hidden">
              <h2 className="text-[17px] font-semibold text-text-1">Filters</h2>
              <button
                type="button"
                onClick={() => setShowFilters(false)}
                aria-label="Close filters"
                className="-mr-2 flex h-11 w-11 items-center justify-center rounded-lg text-text-2 hover:text-text-1"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-sm:min-h-0 max-sm:flex-1 max-sm:overflow-y-auto max-sm:overscroll-contain">
              <Filters id={filtersId} />
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-line px-4 pb-[max(10px,env(safe-area-inset-bottom))] pt-2.5 sm:hidden">
              <button
                type="button"
                onClick={() => {
                  useMapStore.getState().setFilters({ industry: null, states: [] });
                }}
                className="-ml-2 inline-flex min-h-11 items-center justify-center rounded-lg px-2 text-[15px] text-text-2 hover:text-text-1"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setShowFilters(false)}
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-inverse-bg px-6 text-[15px] font-medium text-inverse-text"
              >
                Done
              </button>
            </div>
          </div>
        )}

        {/* Results */}
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Search results"
          hidden={!listOpen || rows.length === 0}
          className="max-h-[min(460px,58vh)] overflow-y-auto border-t border-line"
        >
          {listOpen && rows.length > 0 && (
            <div className="py-1.5">
              {groups.map((group) => {
                const headingId = `${baseId}-group-${group.id}`;
                return (
                  <div key={group.id} role="group" aria-labelledby={headingId} className="px-2 py-1.5">
                    <div id={headingId} role="presentation" className={`px-2 pb-1 ${LABEL_SMALL}`}>
                      {groupHeading(group.id)}
                    </div>
                    {group.rows.map((row) => {
                      const index = rows.indexOf(row);
                      const active = index === selectedIndex;
                      return (
                        <div
                          key={row.key}
                          id={optionId(row)}
                          role="option"
                          aria-selected={active}
                          // Keep the field focused: the pointer chooses, it does not move focus.
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => chooseRow(row)}
                          onMouseMove={() => {
                            listTouched.current = true;
                            if (!active) setSelectedIndex(index);
                          }}
                          className={`map-row flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 ${active ? 'bg-surface-hover' : ''}`}
                        >
                          {/* A company by its logo; every other row by the group it is in. */}
                          {row.kind === 'company' && <CompanyLogo name={row.title} domain={row.domain} size={32} />}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[15px] text-text-1">{row.title}</span>
                            {row.subtitle && <span className={`block truncate text-[13px] ${active ? 'text-text-2' : 'text-text-3'}`}>{row.subtitle}</span>}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {/* Said, not only shown: a screen reader hears how the search came out. */}
        <p role="status" className={listOpen && rows.length === 0 && !stillSearching ? 'border-t border-line px-4 py-3 text-[15px] text-text-2' : 'sr-only'}>
          {!listOpen ? '' : stillSearching && rows.length === 0 ? '' : rows.length === 0 ? noResults(debouncedQuery) : `${rows.length} ${rows.length === 1 ? 'result' : 'results'}.`}
        </p>
      </div>

      {/* What the map is showing, and the focus areas: out of the way while results or filters are open */}
      {!expanded && <Chips />}
    </div>
  );
}
