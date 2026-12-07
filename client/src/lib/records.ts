import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { CountedNewIndustry, EntityType, SkillLevel, TaxonomyRef, ToolKind, ToolRow } from './api';
import type { NewIndustry } from '@shared/newIndustries';
import { ApiError, queryString, request, retryUnlessClientError } from './http';
import { accountKeys, publicKeys } from './queryKeys';

/**
 * Keeping records by hand, from Admin Tools: adding, correcting, merging and
 * deleting a company, a factory, a career or a skill, and the history of what
 * admins changed. Each kind is written through its own validated endpoint
 * (see server/lib/records.ts); the server refuses a duplicate with 409 and
 * says which record is already there, and names the field a refusal is about.
 */

export type RecordKind = 'company' | 'factory' | 'career' | 'skill';

export const RECORD_KINDS: { kind: RecordKind; label: string }[] = [
  { kind: 'company', label: 'Company' },
  // The kind, the route and the audit line say `factory`, and so does the screen.
  { kind: 'factory', label: 'Factory' },
  { kind: 'career', label: 'Career' },
  { kind: 'skill', label: 'Skill' },
];

/** Each kind as the API and the pages name it. A career is the occupation entity. */
const ENTITY: Record<RecordKind, EntityType> = {
  company: 'companies',
  factory: 'factories',
  career: 'occupations',
  skill: 'skills',
};

/** Where each kind is posted and browsed. */
const PATH: Record<RecordKind, string> = {
  company: `/${ENTITY.company}`,
  factory: `/${ENTITY.factory}`,
  career: `/${ENTITY.career}`,
  skill: `/${ENTITY.skill}`,
};

export type NewRecord =
  | { kind: 'company'; name: string; industry?: string }
  | {
      kind: 'factory';
      companyId: string;
      name: string;
      state: string;
      latitude: number;
      longitude: number;
      city?: string;
      address?: string;
      zip?: string;
    }
  | { kind: 'career'; title: string; description?: string; /** The slug of its home domain. */ home?: string }
  | { kind: 'skill'; name: string; /** The slug of its skill group, which fixes its domain. */ group: string; level: SkillLevel; description?: string; howLearned?: string; tools?: string[] };

/** A record as the page that links to it needs it. */
export interface RecordLink {
  kind: RecordKind;
  name: string;
  /** The record's own page. */
  href: string;
}

interface SavedRecord {
  id: string;
  name?: string;
  title?: string;
  slug?: string | null;
}

function linkTo(kind: RecordKind, record: SavedRecord): RecordLink {
  const page = kind === 'company' && record.slug ? record.slug : record.id;
  return { kind, name: record.name ?? record.title ?? '', href: `${PATH[kind]}/${page}` };
}

/**
 * The record a refused add would have repeated, when the server named it
 * (409 with `existing`). Null for any other failure.
 */
export function existingRecord(error: unknown, kind: RecordKind): RecordLink | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const existing = (error.payload as { existing?: unknown } | null)?.existing;
  if (!existing || typeof existing !== 'object') return null;
  const { id, name, slug } = existing as { id?: unknown; name?: unknown; slug?: unknown };
  if (typeof id !== 'string' || typeof name !== 'string') return null;
  return linkTo(kind, { id, name, slug: typeof slug === 'string' ? slug : null });
}

/** The field a refused write is about, when the server named one. */
export function refusedField(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const field = (error.payload as { field?: unknown } | null)?.field;
  return typeof field === 'string' ? field : null;
}

/** A record was added, changed, merged or deleted: everything that lists or shows records of its kind is stale. */
export function recordsChanged(queryClient: QueryClient, kind: RecordKind, goneId?: string): void {
  const entity = ENTITY[kind];
  const stale: (readonly unknown[])[] = [
    publicKeys.counts,
    publicKeys.exploreOverview,
    publicKeys.exploreFacets,
    publicKeys.exploreLists(entity),
    publicKeys.records(entity),
    publicKeys.pickers,
    publicKeys.search,
    publicKeys.mapSearch,
    accountKeys.adminRecords,
    accountKeys.adminAudit,
    accountKeys.adminOverview,
  ];
  // A company's new industries are said on its factories' pages and rows too, and counted in the labels' list.
  if (kind === 'company') stale.push(accountKeys.adminCompanies, publicKeys.records('factories'), publicKeys.exploreLists('factories'), publicKeys.newIndustries, accountKeys.jobs, accountKeys.employer);
  if (kind === 'company' || kind === 'factory') stale.push(publicKeys.pins, publicKeys.stateCounts, publicKeys.stateOverviews, publicKeys.areaOverviews);
  // A path that gained or lost a skill changes how many careers use it, which the taxonomy says.
  if (kind === 'career') stale.push(accountKeys.adminPaths, accountKeys.me, publicKeys.taxonomy);
  // A company's version of a career is read against the standard path, by the names of its company, career and skills.
  if (kind !== 'factory') stale.push(publicKeys.versions);
  // A skill's name, group or level shows in every path it is on and in the taxonomy.
  if (kind === 'skill') stale.push(publicKeys.records('occupations'), publicKeys.exploreLists('occupations'), publicKeys.taxonomy, accountKeys.me);
  for (const queryKey of stale) {
    // A record that was just deleted or merged away is not asked for again: its editor is about to close.
    void queryClient.invalidateQueries({ queryKey, predicate: (query) => !(goneId && query.queryKey[2] === 'one' && query.queryKey[4] === goneId) });
  }
}

/** Add one record. Lists, counts, pickers and the map's pins are refreshed so it shows where it belongs. */
export function useAddRecord() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, ...body }: NewRecord): Promise<RecordLink> =>
      linkTo(kind, await request<SavedRecord>(PATH[kind], { method: 'POST', body })),
    onSuccess: (_added, { kind }) => recordsChanged(queryClient, kind),
  });
}

/** A factory's place as a form sends it: the address as typed and the point it was found at. */
export interface NewFactoryPlace {
  /** Left out, the factory is named for its company and town: "Acme Austin". */
  name?: string;
  address?: string;
  city?: string;
  state: string;
  zip?: string;
  latitude: number;
  longitude: number;
}

/** A company to add, with its first factory when it has one. */
export interface NewCompany {
  name: string;
  domain?: string;
  description?: string;
  factory?: NewFactoryPlace;
}

/** What adding a company made: the company, and its first factory when one was given. */
export interface AddedCompany {
  company: RecordLink & { id: string };
  factory: (RecordLink & { id: string; city: string | null; state: string | null }) | null;
}

/** Add a company and, in the same write, its first factory. Both are there afterwards, or neither. */
export function useAddCompany() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: NewCompany): Promise<AddedCompany> => {
      const saved = await request<SavedRecord & { factory: (SavedRecord & { city: string | null; state: string | null }) | null }>(PATH.company, { method: 'POST', body });
      return {
        company: { ...linkTo('company', saved), id: saved.id },
        factory: saved.factory ? { ...linkTo('factory', saved.factory), id: saved.factory.id, city: saved.factory.city, state: saved.factory.state } : null,
      };
    },
    onSuccess: (added) => {
      recordsChanged(queryClient, 'company');
      if (added.factory) recordsChanged(queryClient, 'factory');
    },
  });
}

// ---------------------------------------------------------------------------
// Correcting, merging and deleting
// ---------------------------------------------------------------------------

/** Where a record is corrected: Admin Tools, Records, with the record in the address. */
export function editPath(kind: RecordKind, id: string): string {
  return `/admin/records?kind=${kind}&id=${id}`;
}

/** A record found by search, or one a name comes close to. */
export interface FoundRecord {
  id: string;
  name: string;
  /** One line that tells it from its neighbours. */
  detail: string | null;
  href: string;
  /** Skills: its level, so the path editor can show a skill it adds where it will sit. */
  level?: SkillLevel | null;
}

/** Counts of what points at a record: what a merge moves and a deletion takes. Zeroes are left out. */
export type Attached = Record<string, number>;

/** One record as its editor reads it. */
export interface RecordView {
  kind: RecordKind;
  id: string;
  name: string;
  /** The record's own page. */
  href: string;
  fields: Record<string, string | boolean | number | null>;
  /** Other names it is known by. */
  aliases: string[];
  attached: Attached;
  /** Factories: the industries a factory can be filed under. */
  industries?: string[];
  /** Careers: the skills on the path, each with its own level and group. */
  path?: PathSkill[];
  /** Careers: the careers this one leads to, in order. */
  leadsTo?: { id: string; title: string }[];
  /** Skills: the tools, machines or software it is done with. */
  tools?: string[];
  /** Skills: its tools in the order they are shown, each with how many people marked it. */
  toolsRun?: EditorTool[];
  /** Companies: its new industries, in order (two at most). */
  newIndustries?: NewIndustry[];
}

/** What the server says of a new industry's name as it is typed (`GET /api/admin/new-industries/similar`). */
export interface SimilarNewIndustries {
  /** The name as it would be kept, or null when it cannot be a label's. */
  name: string | null;
  /** Why it cannot be one: not a name, or a tag's or an industry's already. */
  problem: string | null;
  /** The label that already has this name, in any letter case. */
  existing: CountedNewIndustry | null;
  /** The labels it comes close to, the closest first; `near` marks the ones it may be a second spelling of. */
  similar: (CountedNewIndustry & { near: boolean })[];
}

/** One tool of a skill, as the skill's editor lists it. */
export interface EditorTool extends ToolRow {
  /** How many people marked it for this skill: what taking it off would take. */
  people: number;
}

/**
 * One skill on a career's path, as the path editor reads it. It sits at its
 * own level; a path sets none. (Level and group are null only for a skill no
 * migration has placed: see `SkillPlace` in lib/api.ts.)
 */
export interface PathSkill {
  id: string;
  name: string;
  level: SkillLevel | null;
  group: TaxonomyRef | null;
  domain?: TaxonomyRef | null;
}

export interface MergeResult {
  kept: { id: string; name: string; href: string };
  merged: { id: string; name: string };
  moved: Attached;
  /** Factories: the facts the kept row took from the other. */
  took?: string[];
}

/** One line of the record of what admins changed. */
export interface AuditEntry {
  id: string;
  at: string;
  actorName: string;
  /** company | factory | career | skill | person | access | invite | agent */
  kind: string;
  recordId: string | null;
  recordName: string;
  action: string;
  detail: Record<string, unknown> | null;
}

export const AUDIT_KINDS: { kind: string; label: string }[] = [
  { kind: 'company', label: 'Companies' },
  { kind: 'factory', label: 'Factories' },
  { kind: 'career', label: 'Careers' },
  { kind: 'skill', label: 'Skills' },
  { kind: 'person', label: 'People' },
  { kind: 'access', label: 'Company access' },
  { kind: 'invite', label: 'Invites' },
  { kind: 'agent', label: 'Agents' },
];

const HISTORY_PAGE = 30;

export const recordsApi = {
  search: (kind: RecordKind, q: string, noServices = false) =>
    request<{ records: FoundRecord[] }>(`/admin/records/${kind}${queryString({ q, service: noServices ? '0' : undefined })}`).then((r) => r.records),
  similar: (kind: RecordKind, params: { name: string; exclude?: string; company?: string; lat?: number; lng?: number }) =>
    request<{ records: FoundRecord[] }>(`/admin/records/${kind}/similar${queryString(params)}`).then((r) => r.records),
  newIndustriesSimilar: (name: string) => request<SimilarNewIndustries>(`/admin/new-industries/similar${queryString({ name })}`),
  get: (kind: RecordKind, id: string) => request<RecordView>(`/admin/records/${kind}/${id}`),
  change: (kind: RecordKind, id: string, body: Record<string, unknown>) =>
    request<SavedRecord>(`${PATH[kind]}/${id}`, { method: 'PUT', body }),
  remove: (kind: RecordKind, id: string) => request<{ id: string; removed: Attached }>(`${PATH[kind]}/${id}`, { method: 'DELETE' }),
  merge: (kind: RecordKind, id: string, into: string) =>
    request<MergeResult>(`/admin/records/${kind}/${id}/merge`, { method: 'POST', body: { into } }),
  audit: (params: { kind?: string; record?: string; offset?: number; limit?: number }) =>
    request<{ entries: AuditEntry[]; hasMore: boolean }>(`/admin/audit${queryString(params)}`),
  addTool: (skillId: string, body: { toolId: string } | { name: string; kind: ToolKind }) =>
    request<ToolRow>(`${PATH.skill}/${skillId}/tools`, { method: 'POST', body }),
  renameTool: (skillId: string, toolId: string, name: string) =>
    request<ToolRow>(`${PATH.skill}/${skillId}/tools/${toolId}`, { method: 'PATCH', body: { name } }),
  removeTool: (skillId: string, toolId: string) =>
    request<ToolRow & { people: number }>(`${PATH.skill}/${skillId}/tools/${toolId}`, { method: 'DELETE' }),
  orderTools: (skillId: string, order: string[]) =>
    request<{ tools: ToolRow[] }>(`${PATH.skill}/${skillId}/tools`, { method: 'PUT', body: { order } }),
  /** Sets a career's skills as a whole, and optionally the state of the path. Each skill sits at its own level. */
  savePath: (occupationId: string, body: { skills: { skillId: string }[]; replace?: boolean; status?: 'draft' | 'approved' }) =>
    request<{ occupationId: string }>(`/occupations/${occupationId}/path`, { method: 'PUT', body }),
};

/** Records of one kind by name, from two letters. */
export function useRecordSearch(kind: RecordKind, q: string, noServices = false) {
  return useQuery({
    queryKey: accountKeys.adminRecordSearch(kind, q, noServices),
    queryFn: () => recordsApi.search(kind, q, noServices),
    enabled: q.length >= 2,
    staleTime: 0,
    retry: retryUnlessClientError,
  });
}

/** Records a name comes close to. Asked only once there is enough of a name (or, for a factory, a place). */
export function useSimilarRecords(kind: RecordKind, params: { name: string; exclude?: string; company?: string; lat?: number; lng?: number }, enabled = true) {
  const ready = kind === 'factory' ? Boolean((params.company && params.name.length >= 3) || (params.lat !== undefined && params.lng !== undefined)) : params.name.length >= 3;
  return useQuery({
    queryKey: accountKeys.adminRecordSimilar(kind, params),
    queryFn: () => recordsApi.similar(kind, params),
    enabled: enabled && ready,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    retry: retryUnlessClientError,
  });
}

/** The new industries a typed name comes close to, and whether it could be a new one: from two letters. */
export function useSimilarNewIndustries(name: string) {
  return useQuery({
    queryKey: accountKeys.adminNewIndustriesSimilar(name),
    queryFn: () => recordsApi.newIndustriesSimilar(name),
    enabled: name.length >= 2,
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
}

/** One record with what hangs from it, for its editor. */
export function useRecord(kind: RecordKind, id: string) {
  return useQuery({
    queryKey: accountKeys.adminRecord(kind, id),
    queryFn: () => recordsApi.get(kind, id),
    staleTime: 0,
    retry: retryUnlessClientError,
  });
}

export function useChangeRecord(kind: RecordKind, id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: Record<string, unknown>): Promise<RecordLink> => linkTo(kind, await recordsApi.change(kind, id, body)),
    onSuccess: () => recordsChanged(queryClient, kind),
  });
}

export function useDeleteRecord(kind: RecordKind, id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => recordsApi.remove(kind, id),
    onSuccess: () => recordsChanged(queryClient, kind, id),
  });
}

export function useMergeRecord(kind: RecordKind, id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (into: string) => recordsApi.merge(kind, id, into),
    onSuccess: () => recordsChanged(queryClient, kind, id),
  });
}

export function useSavePath(occupationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof recordsApi.savePath>[1]) => recordsApi.savePath(occupationId, body),
    onSuccess: () => recordsChanged(queryClient, 'career'),
  });
}

/** One change to a skill's tools: add a listed one or a new one, rename one, take one off, or put them in a new order. */
export type ToolChange =
  | { act: 'add'; toolId: string }
  | { act: 'create'; name: string; kind: ToolKind }
  | { act: 'rename'; toolId: string; name: string }
  | { act: 'remove'; toolId: string }
  | { act: 'order'; order: string[] };

/** Change a skill's tools, one act at a time. The skill's page, the tools' pages, the taxonomy and people's lists follow. */
export function useChangeTools(skillId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: ToolChange): Promise<unknown> =>
      change.act === 'add'
        ? recordsApi.addTool(skillId, { toolId: change.toolId })
        : change.act === 'create'
          ? recordsApi.addTool(skillId, { name: change.name, kind: change.kind })
          : change.act === 'rename'
            ? recordsApi.renameTool(skillId, change.toolId, change.name)
            : change.act === 'remove'
              ? recordsApi.removeTool(skillId, change.toolId)
              : recordsApi.orderTools(skillId, change.order),
    onSuccess: () => {
      recordsChanged(queryClient, 'skill');
      void queryClient.invalidateQueries({ queryKey: publicKeys.records('tools') });
    },
  });
}

/** What admins changed, newest first; `kind` narrows it to one kind of record, `record` to one. */
export function useAudit(filter: { kind?: string; record?: string }, pages = 1) {
  return useQuery({
    queryKey: accountKeys.adminAuditFor(filter, pages),
    queryFn: () => recordsApi.audit({ ...filter, limit: HISTORY_PAGE * pages }),
    staleTime: 0,
    placeholderData: keepPreviousData,
    retry: retryUnlessClientError,
  });
}
