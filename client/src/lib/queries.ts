import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  companiesApi,
  exploreApi,
  factoriesApi,
  mapApi,
  newIndustriesApi,
  occupationsApi,
  skillsApi,
  statsApi,
  toolsApi,
  type CompanyDetail,
  type DetailType,
  type FactoryDetail,
  type PinsData,
  PinsChanged,
  type OccupationDetail,
  type SkillDetail,
  type ToolDetail,
} from './api';
import { publicKeys } from './queryKeys';

/**
 * Public reads that more than one component makes. Each is declared once
 * here, so the components that ask share one cached answer and nothing is
 * fetched twice because two files spelled a key differently.
 */

/** What each kind of record's own endpoint answers with. */
export interface RecordOf {
  companies: CompanyDetail;
  factories: FactoryDetail;
  occupations: OccupationDetail;
  skills: SkillDetail;
  tools: ToolDetail;
}

const GET_RECORD: { [E in DetailType]: (id: string) => Promise<RecordOf[E]> } = {
  companies: companiesApi.get,
  factories: factoriesApi.get,
  occupations: occupationsApi.get,
  skills: skillsApi.get,
  tools: toolsApi.get,
};

/**
 * One company, factory, career, skill or tool, by id (or a company's or a tool's slug). Spread
 * into `useQuery` or `prefetchQuery`; the caller adds what is its own
 * (`enabled`, `retry`, `staleTime`).
 */
export function recordQuery<E extends DetailType>(entity: E, id: string | null | undefined) {
  return {
    queryKey: publicKeys.record(entity, id),
    queryFn: (): Promise<RecordOf[E]> => GET_RECORD[entity](id as string),
  };
}

/** Every factory in the country as the map's pins. Loaded once; filters never refetch it. */
export const pinsQuery = {
  queryKey: publicKeys.pins,
  queryFn: () => factoriesApi.pins(),
  staleTime: 5 * 60_000,
};

export function usePins() {
  return useQuery(pinsQuery);
}

/**
 * The pins' labels (ids, names, towns, companies' names), asked for once the points are in, so the map draws
 * first. When the data changed between the two, the points are read again and the labels with them.
 */
export function usePinLabels(version: string | undefined) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: publicKeys.pinLabels,
    enabled: Boolean(version),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const current = queryClient.getQueryData<PinsData>(publicKeys.pins)?.version ?? version ?? '';
      try {
        return await factoriesApi.pinLabels(current);
      } catch (error) {
        if (!(error instanceof PinsChanged) || !error.version) throw error;
        const fresh = await factoriesApi.pins(error.version);
        queryClient.setQueryData(publicKeys.pins, fresh);
        return factoriesApi.pinLabels(fresh.version);
      }
    },
  });
}

/**
 * The skill taxonomy: every domain with its groups and their skills, each
 * skill with its level and how many careers use it. One answer, shared by
 * whatever draws it. It changes only with a deploy or an admin's edit, so it
 * is kept for the visit; an admin's change to a skill refreshes it
 * (`recordsChanged` in lib/records.ts).
 */
export function useTaxonomy(enabled = true) {
  return useQuery({ ...taxonomyQuery, enabled });
}

/** The taxonomy's read, for `prefetchQuery`: the Atlas asks for it before its own code has arrived (App.tsx). */
export const taxonomyQuery = {
  queryKey: publicKeys.taxonomy,
  queryFn: skillsApi.taxonomy,
  staleTime: 60 * 60_000,
  gcTime: Infinity,
};

/** The industries, and the skill domains and groups, in use: what the browse lists filter by. */
export function useExploreFacets(enabled = true) {
  return useQuery({
    queryKey: publicKeys.exploreFacets,
    queryFn: exploreApi.facets,
    staleTime: 10 * 60_000,
    enabled,
  });
}

/** Everything the Explore overview shows, in one answer. */
export const exploreOverviewQuery = {
  queryKey: publicKeys.exploreOverview,
  queryFn: () => exploreApi.overview(),
  staleTime: 5 * 60_000,
};

export function useExploreOverview() {
  return useQuery(exploreOverviewQuery);
}

/**
 * The new industries: the labels an admin gave companies by hand, each with how many companies carry it. Explore's
 * Industries view ends in them, and the Companies list's filter offers them, only when there are any. An admin's
 * change to a company refreshes it (`recordsChanged` in lib/records.ts).
 */
export const newIndustriesQuery = {
  queryKey: publicKeys.newIndustries,
  queryFn: newIndustriesApi.list,
  staleTime: 5 * 60_000,
};

export function useNewIndustries(enabled = true) {
  return useQuery({ ...newIndustriesQuery, enabled });
}

/** How many companies, factories, careers and skills there are: Explore's first line. */
export const countsQuery = {
  queryKey: publicKeys.counts,
  queryFn: () => statsApi.counts(),
  staleTime: 10 * 60_000,
};

/**
 * The county a factory stands in, with the official figures for manufacturing
 * there. Read by the factory's page and its panel on the map; it changes with a
 * yearly load, so it is kept for the visit.
 */
export function usePlantCounty(factoryId: string) {
  return useQuery({
    queryKey: publicKeys.plantCounty(factoryId),
    queryFn: () => mapApi.plantCounty(factoryId),
    staleTime: 60 * 60_000,
    retry: false,
  });
}

const STATES_OUTLINE_URL = '/data/us-states.geojson';

/** The outline of the states: a static file the map and a company's footprint both draw from. */
export const statesOutlineQuery = {
  queryKey: publicKeys.statesOutline,
  queryFn: async (): Promise<GeoJSON.FeatureCollection> => {
    const response = await fetch(STATES_OUTLINE_URL);
    if (!response.ok) throw new Error(`States outline failed to load (${response.status})`);
    return (await response.json()) as GeoJSON.FeatureCollection;
  },
  staleTime: Infinity,
};

export function useStatesOutline() {
  return useQuery(statesOutlineQuery);
}
