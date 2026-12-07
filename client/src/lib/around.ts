import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { request, retryUnlessClientError } from './http';
import { accountKeys } from './queryKeys';

/**
 * What stands around a company's factories, for Your company's Talent and
 * Supply views (`/api/employer/talent`, `/api/employer/supply`,
 * server/lib/around.ts): other companies' factories within a distance of its
 * own. Read by the company's own people and admins alone.
 */

export const WITHIN_CHOICES = [25, 50, 100, 200] as const;
export type Within = (typeof WITHIN_CHOICES)[number];
export const WITHIN_DEFAULT: Within = 50;

export function readWithin(value: string | null): Within {
  const n = Number(value);
  return (WITHIN_CHOICES as readonly number[]).includes(n) ? (n as Within) : WITHIN_DEFAULT;
}

export interface NearCompany {
  id: string;
  name: string;
  slug: string | null;
  domain: string | null;
}

export interface TalentRole {
  occupation: { id: string; title: string };
  industries: string[];
  everywhere: boolean;
  factories: number;
  people: number | null;
  counted: number;
  employers: (NearCompany & { people: number | null; factories: number })[];
  openJobs: number;
  military: number;
}

export interface NearFactory {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  industry: string | null;
  people: number | null;
  miles: number;
  company: NearCompany;
}

export interface SupplyAnswer {
  within: number;
  placed: boolean;
  industries: { slug: string; name: string; factories: number; people: number | null; counted: number }[];
  factories: NearFactory[];
  total: number;
}

export function useTalent(companyId: string, within: Within) {
  return useQuery({
    queryKey: [...accountKeys.employer, 'talent', companyId, within],
    queryFn: () => request<{ within: number; placed: boolean; roles: TalentRole[] }>(`/employer/talent?company=${companyId}&within=${within}`),
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
    retry: retryUnlessClientError,
  });
}

export function useSupply(companyId: string, within: Within, industries: readonly string[]) {
  const named = [...industries].sort().join(',');
  return useQuery({
    queryKey: [...accountKeys.employer, 'supply', companyId, within, named],
    queryFn: () => request<SupplyAnswer>(`/employer/supply?company=${companyId}&within=${within}${named ? `&industries=${named}` : ''}`),
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
    retry: retryUnlessClientError,
  });
}

/** A distance in words: "4 mi", "0.6 mi". */
export const milesWords = (miles: number): string => `${miles < 10 ? miles.toFixed(1).replace(/\.0$/, '') : Math.round(miles)} mi`;
