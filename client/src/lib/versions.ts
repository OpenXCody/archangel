import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { CareerJob, SkillPlace } from './api';
import { ApiError, request, retryUnlessClientError } from './http';
import { accountKeys, invalidate, publicKeys } from './queryKeys';

/**
 * A company's version of a career: how the career is done at that company,
 * as changes against the standard. The standard's skills, without the ones
 * the company leaves out, with the ones it adds; and for a skill that has
 * tools, the tools the company runs.
 *
 * Reads are public. One of the company's own people, or an admin, writes;
 * every save sends whole lists (`added`, `leftOut`, `tools`).
 */

export interface VersionCompany {
  id: string;
  name: string;
  slug: string | null;
  domain: string | null;
}

/** A version as a list names it. */
export interface VersionSummary {
  company: VersionCompany;
  occupation: { id: string; title: string };
  /** "Boeing CNC Operator". */
  title: string;
  /** How many skills it adds to the standard, and how many of the standard's it leaves out. */
  added: number;
  leftOut: number;
  /** The tools it runs, by name, each once. */
  tools: string[];
}

export interface VersionTool {
  id: string;
  name: string;
  slug: string;
  /** The company runs it. */
  runs: boolean;
}

/** A skill of a version. Its place can be null only where no taxonomy was loaded, as for any skill. */
export interface VersionSkill extends Omit<SkillPlace, 'level' | 'group' | 'domain'> {
  id: string;
  name: string;
  level: SkillPlace['level'] | null;
  group: SkillPlace['group'] | null;
  domain: SkillPlace['domain'] | null;
  /** How the skill is learned, in the catalogue's sentence. */
  howLearned?: string | null;
  /** What the skill is, in the catalogue's words. */
  description?: string | null;
  /** Not on the standard path: the company adds it. */
  added: boolean;
  /** Every tool of the skill, each saying whether the company runs it. */
  tools: VersionTool[];
  /** Where the skill stands among all the version names, kept and left out together, in path order. */
  order: number;
}

/** One version as a path ready to draw. */
export interface Version {
  company: VersionCompany;
  occupation: { id: string; title: string; description: string | null };
  title: string;
  origin: 'member' | 'admin' | 'source';
  updatedAt: string;
  /** The version's path: the standard's skills it keeps and the ones it adds, in path order. */
  skills: VersionSkill[];
  /** The standard's skills it leaves out. */
  leftOut: VersionSkill[];
  /** Open jobs for this career at this company (on a read, not on a save's answer). */
  jobs?: CareerJob[];
  /** The company's factories that have the role, and how many people each needs in it: for the company's people alone. */
  factories?: RoleFactory[];
  /** Published by the company; a draft is seen by its own people alone. */
  published: boolean;
}

/** One of a company's factories that has a role, and how many people it needs in it (null where not said). */
export interface RoleFactory {
  factoryId: string;
  people: number | null;
}

/**
 * One of a company's own roles: a role it hires for that is no career of the catalogue (a Design Architect). Read as a
 * version with no standard: every skill on it is the company's own (`added`) and none is left out. Seen in Your
 * company alone, by the company's people.
 */
export interface OwnRole extends Omit<Version, 'occupation' | 'jobs'> {
  occupation: null;
  role: { id: string; title: string };
}

/** What a save of an own role sends: its name, every skill on it, its tools; one not sent stays as it is. */
export interface OwnRoleChanges {
  title?: string;
  skills?: string[];
  tools?: { skillId: string; toolId: string }[];
  factories?: RoleFactory[];
}

/** What a save sends: each list whole. One left out stays as it is stored. */
export interface VersionChanges {
  added?: string[];
  leftOut?: string[];
  /** The tools it runs, each for one skill. */
  tools?: { skillId: string; toolId: string }[];
  /** The company's factories that have the role, each with how many people it needs: a whole list. */
  factories?: RoleFactory[];
  /** Publish it, or take it back to a draft. */
  published?: boolean;
}

const base = (company: string) => `/companies/${encodeURIComponent(company)}/careers`;

export const versionsApi = {
  ofCompany: (company: string) => request<{ company: VersionCompany; versions: VersionSummary[] }>(base(company)).then((r) => r.versions),
  get: (company: string, occupationId: string) => request<Version>(`${base(company)}/${occupationId}`),
  add: (companyId: string, occupationId: string) => request<Version>(base(companyId), { method: 'POST', body: { occupationId } }),
  save: (companyId: string, occupationId: string, changes: VersionChanges) =>
    request<Version>(`${base(companyId)}/${occupationId}`, { method: 'PUT', body: changes }),
  remove: (companyId: string, occupationId: string) => request<{ ok: true; title: string }>(`${base(companyId)}/${occupationId}`, { method: 'DELETE' }),
};

const ownBase = (companyId: string) => `/companies/${encodeURIComponent(companyId)}/roles`;

export const ownRolesApi = {
  get: (companyId: string, roleId: string) => request<OwnRole>(`${ownBase(companyId)}/${roleId}`),
  add: (companyId: string, title: string) => request<OwnRole>(ownBase(companyId), { method: 'POST', body: { title } }),
  save: (companyId: string, roleId: string, changes: OwnRoleChanges) => request<OwnRole>(`${ownBase(companyId)}/${roleId}`, { method: 'PUT', body: changes }),
  remove: (companyId: string, roleId: string) => request<{ ok: true; title: string }>(`${ownBase(companyId)}/${roleId}`, { method: 'DELETE' }),
};

/** One of a company's own roles. One the company does not have (or no longer has) is a 404. */
export function useOwnRole(companyId: string | null | undefined, roleId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: accountKeys.ownRole(companyId ?? '', roleId ?? ''),
    queryFn: () => ownRolesApi.get(companyId as string, roleId as string),
    enabled: enabled && Boolean(companyId) && Boolean(roleId),
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
}

/**
 * Add one of a company's own roles, by its name. A 409 names what has the name already: a career (`career`), which is
 * the role to take instead, or one of the company's own roles (`existing`).
 */
export function useAddOwnRole(companyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (title: string) => ownRolesApi.add(companyId, title),
    networkMode: 'always',
    onSuccess: (role) => {
      queryClient.setQueryData(accountKeys.ownRole(companyId, role.role.id), role);
      return invalidate(queryClient, accountKeys.employer);
    },
  });
}

/** Save an own role's changes. The answer is the role as it now stands. */
export function useSaveOwnRole(companyId: string, roleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: OwnRoleChanges) => ownRolesApi.save(companyId, roleId, changes),
    networkMode: 'always',
    onSuccess: (role) => {
      queryClient.setQueryData(accountKeys.ownRole(companyId, roleId), role);
      // Your company lists the roles with their counts, in the read the whole page makes.
      return invalidate(queryClient, accountKeys.employer);
    },
  });
}

export function useDeleteOwnRole(companyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (roleId: string) => ownRolesApi.remove(companyId, roleId),
    networkMode: 'always',
    onSuccess: (_gone, roleId) => {
      queryClient.removeQueries({ queryKey: accountKeys.ownRole(companyId, roleId) });
      return invalidate(queryClient, accountKeys.employer);
    },
  });
}

/** How a version differs, in a few words: "2 skills added · 1 left out". Empty when it does not. */
export function versionDifference(version: { added: number; leftOut: number }): string {
  return [version.added > 0 ? `${version.added} ${version.added === 1 ? 'skill' : 'skills'} added` : null, version.leftOut > 0 ? `${version.leftOut} left out` : null]
    .filter(Boolean)
    .join(' · ');
}

/** The one grey line under a version in a list: the tools it runs, or else how it differs from the standard. */
export function versionLine(version: VersionSummary, most = 4): string | null {
  if (version.tools.length > 0) {
    const shown = version.tools.length > most + 1 ? version.tools.slice(0, most) : version.tools;
    const more = version.tools.length - shown.length;
    return `${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
  }
  return versionDifference(version) || null;
}

/** A company's versions. Always asked afresh: the employer's page lists them right after one is added or deleted. */
export function useCompanyVersions(company: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: publicKeys.companyVersions(company ?? ''),
    queryFn: () => versionsApi.ofCompany(company as string),
    enabled: enabled && Boolean(company),
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
}

/** One version, by the company's id or slug and the career's id. A company with no version of the career is a 404. */
export function useVersion(company: string | null | undefined, occupationId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: publicKeys.version(company ?? '', occupationId ?? ''),
    queryFn: () => versionsApi.get(company as string, occupationId as string),
    enabled: enabled && Boolean(company) && Boolean(occupationId),
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
}

/** True for the answer "this company has no version of that career" (or no such company or career). */
export function isNoVersion(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 400);
}

/**
 * A version was added, changed or deleted: the lists that name versions (a
 * company's page, a career's page, the employer's page) and a job's link to
 * its version are stale. The version itself is written into the cache by
 * whoever saved it, so the editor is not read again under the person's hand.
 */
function versionsChanged(queryClient: QueryClient, occupationId: string, keepVersion?: readonly unknown[]): Promise<void> {
  void queryClient.invalidateQueries({
    queryKey: publicKeys.versions,
    predicate: (query) => !keepVersion || JSON.stringify(query.queryKey) !== JSON.stringify(keepVersion),
  });
  // The job form's starting skills are read through a picker's key.
  // Your company lists the roles with their counts, in the read the whole page makes.
  return invalidate(queryClient, publicKeys.records('companies'), publicKeys.record('occupations', occupationId), accountKeys.jobDetails, publicKeys.pickers, accountKeys.employer);
}

/** Add a company's version of a career, with no changes yet. A 409 means it already has one. */
export function useAddVersion(companyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (occupationId: string) => versionsApi.add(companyId, occupationId),
    networkMode: 'always',
    onSuccess: (version) => {
      const key = publicKeys.version(companyId, version.occupation.id);
      queryClient.setQueryData(key, version);
      return versionsChanged(queryClient, version.occupation.id, key);
    },
  });
}

/** Save a version's changes. The answer is the version as it now stands. */
export function useSaveVersion(companyId: string, occupationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: VersionChanges) => versionsApi.save(companyId, occupationId, changes),
    networkMode: 'always',
    onSuccess: (version) => {
      const key = publicKeys.version(companyId, occupationId);
      queryClient.setQueryData(key, (current: Version | undefined) => ({ ...version, jobs: current?.jobs }));
      return versionsChanged(queryClient, occupationId, key);
    },
  });
}

export function useDeleteVersion(companyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (occupationId: string) => versionsApi.remove(companyId, occupationId),
    networkMode: 'always',
    onSuccess: (_gone, occupationId) => {
      queryClient.removeQueries({ queryKey: publicKeys.version(companyId, occupationId) });
      return versionsChanged(queryClient, occupationId);
    },
  });
}
