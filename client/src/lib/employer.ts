import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Membership, MembershipStatus } from './account';
import { request, retryUnlessClientError } from './http';
import type { JobStatus } from './jobs';
import { accountKeys, invalidate } from './queryKeys';

/**
 * The employer page's own data: a person's companies with their factories,
 * jobs and roles, and asking to join a company or leaving one. Finding a company and
 * asking for a missing one are in `employerCompanies.ts`; a job's edits and
 * applicants in `employerJobs.ts`.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface EmployerFactory {
  id: string;
  companyId: string;
  name: string;
  /** The street address, when on record. */
  address?: string | null;
  city: string | null;
  state: string | null;
  /** How many people work there, where it is recorded. */
  workforceSize?: number | null;
  /** How many jobs are open there, posted here or listed from the company's careers site. */
  openJobs?: number;
}

/**
 * One of a company's roles: its version of a career, as Your company lists it. The counts say how it stands against
 * the standard career, and `skillIds` are its skills in path order (what the company's atlas lays over the wheel).
 */
export interface EmployerRole {
  /** The role's own id. */
  id: string;
  /** Its name: its career's title, or the name the company gave its own role. */
  title: string;
  /** The career it is the company's take on; null for the company's own role, which is no career of the catalogue. */
  occupation: { id: string; title: string } | null;
  /** How many skills the standard career has. */
  standard: number;
  /** How many of the standard's the role uses. */
  used: number;
  /** How many skills it has beyond the standard. */
  own: number;
  skillIds: string[];
  /** The company's factories that have the role, each with how many people it needs there (null where not said). */
  factories: { factoryId: string; people: number | null }[];
  /** Published (a version of a career only): on the career's page, the company's and beside its jobs. */
  published: boolean;
}

export interface EmployerJob {
  id: string;
  serial: number;
  companyId: string;
  title: string;
  /** Always null here: the jobs a company posted have no name beside the one their poster wrote. */
  ownName?: string | null;
  status: JobStatus;
  postedAt: string;
  expiresAt: string;
  factoryName: string;
  city: string | null;
  state?: string | null;
  /** With the number, what the job's address is written from. */
  companyName?: string;
  companySlug?: string | null;
  occupationTitle?: string;
  applicants: number;
  newApplicants: number;
}

export interface EmployerCompany extends Membership {
  /** The company's slug, for its place in an address, and its domain, for its mark. */
  slug?: string | null;
  domain?: string | null;
  /** When an admin approved or declined the request. */
  decidedAt: string | null;
  /** For a declined request: when the person can ask again. */
  askAgainAt: string | null;
  factories: EmployerFactory[];
  /** The jobs the company's members posted here. */
  jobs: EmployerJob[];
  /** Open jobs that come from the company's own careers site: kept in step with it, not managed here. */
  listedJobs?: number;
  /** Its roles, by name. Only for a company the person has access to. */
  roles?: EmployerRole[];
}

// ---------------------------------------------------------------------------
// API functions
// ---------------------------------------------------------------------------

const employerApi = {
  get: () => request<{ companies: EmployerCompany[] }>('/employer').then((r) => r.companies),
  requestMembership: (companyId: string) =>
    request<{ companyId: string; status: MembershipStatus; role: string }>('/employer/memberships', {
      method: 'POST',
      body: { companyId },
    }),
  cancelMembership: (companyId: string) =>
    request<{ ok: true }>(`/employer/memberships/${companyId}`, { method: 'DELETE' }),
};

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

export function useEmployer(enabled = true) {
  return useQuery({
    queryKey: accountKeys.employer,
    queryFn: employerApi.get,
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: retryUnlessClientError,
  });
}

export function useRequestMembership() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (companyId: string) => employerApi.requestMembership(companyId),
    // Also when refused: a request declined a moment ago is only known once the list is read again.
    onSettled: () =>
      invalidate(queryClient, accountKeys.employer, accountKeys.account, accountKeys.admin, accountKeys.jobs, accountKeys.news),
  });
}

/** Cancel a pending request, or leave a company. */
export function useCancelMembership() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (companyId: string) => employerApi.cancelMembership(companyId),
    onSuccess: () =>
      invalidate(queryClient, accountKeys.employer, accountKeys.account, accountKeys.admin, accountKeys.jobs, accountKeys.news),
  });
}
