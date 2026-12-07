import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request, retryUnlessClientError } from './http';
import { accountKeys, invalidate } from './queryKeys';

/**
 * The roles a person has held, on their Skill Profile (`/api/me/experiences`,
 * server/lib/experience.ts): what they were called, the career it is, who
 * they worked for, the factory, the years, and the skills and tools it took.
 * Saving one marks its skills held: the role is the proof.
 */

export interface Experience {
  id: string;
  title: string;
  occupation: { id: string; title: string } | null;
  company: { id: string; name: string; slug: string | null; domain: string | null } | null;
  employer: string | null;
  factory: { id: string; name: string; city: string | null; state: string | null } | null;
  startedYear: number | null;
  endedYear: number | null;
  skills: { id: string; name: string }[];
  tools: { id: string; name: string; slug: string }[];
}

export interface ExperienceInput {
  title?: string;
  occupationId?: string | null;
  companyId?: string | null;
  employer?: string | null;
  factoryId?: string | null;
  startedYear?: number | null;
  endedYear?: number | null;
  skills: string[];
  tools: string[];
}

const api = {
  list: () => request<{ experiences: Experience[] }>('/me/experiences').then((r) => r.experiences),
  add: (input: ExperienceInput) => request<Experience>('/me/experiences', { method: 'POST', body: input }),
  change: (id: string, input: ExperienceInput) => request<Experience>(`/me/experiences/${id}`, { method: 'PUT', body: input }),
  remove: (id: string) => request<{ ok: true }>(`/me/experiences/${id}`, { method: 'DELETE' }),
};

export function useMyExperiences(enabled = true) {
  return useQuery({ queryKey: accountKeys.experiences, queryFn: api.list, enabled, retry: retryUnlessClientError });
}

/** A role saved changes the person's skills (its skills are held) and everything read from them. */
function useExperienceWrite<T, A>(run: (input: A) => Promise<T>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    networkMode: 'always',
    onSettled: () => invalidate(queryClient, accountKeys.experiences, accountKeys.skills, accountKeys.goals, accountKeys.jobDetails),
  });
}

export const useSaveExperience = () => useExperienceWrite((input: { id: string | null; body: ExperienceInput }) => (input.id ? api.change(input.id, input.body) : api.add(input.body)));
export const useRemoveExperience = () => useExperienceWrite((id: string) => api.remove(id));

/** The years of a role in words: "2016–2020", "2021 to now", "Since 2021"; null when none is given. */
export function yearsOf(role: Pick<Experience, 'startedYear' | 'endedYear'>): string | null {
  const { startedYear: from, endedYear: to } = role;
  if (from && to) return from === to ? String(from) : `${from}–${to}`;
  if (from) return `${from} to now`;
  if (to) return `Until ${to}`;
  return null;
}

/** Whole years a person's roles cover, counting each year once however many roles fill it; up to this year for one held now. */
export function yearsCovered(roles: readonly Pick<Experience, 'startedYear' | 'endedYear'>[], now = new Date().getFullYear()): number {
  const years = new Set<number>();
  for (const role of roles) {
    if (!role.startedYear) continue;
    const last = role.endedYear ?? now;
    for (let y = role.startedYear; y <= last && y <= now; y++) years.add(y);
  }
  return years.size;
}

/** Who a role was for, in words: the company we list, else the name as written. */
export const employerOf = (role: Pick<Experience, 'company' | 'employer'>): string | null => role.company?.name ?? role.employer ?? null;
