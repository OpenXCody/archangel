import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request, retryUnlessClientError } from './http';
import { accountKeys, invalidate } from './queryKeys';

/**
 * Agents and their proposals, an admin's alone (`/api/admin/agents`,
 * `/api/admin/proposals`): the accounts programs sign in with, their tokens
 * (each shown once, when it is made), and the changes they propose, which an
 * admin approves (the admin's own write is run) or turns down with a reason.
 */

export const LANES = ['records', 'careers', 'factories', 'postings', 'other'] as const;
export type Lane = (typeof LANES)[number];

/** What a lane holds, in a few words. */
export const LANE_SAYS: Record<Lane, string> = {
  records: 'Correct, add, merge and name records',
  careers: 'Ladder links and career paths',
  factories: 'Add factories',
  postings: 'Lines in the boards registry',
  other: 'Anything else',
};

export type ProposalStatus = 'open' | 'approved' | 'rejected' | 'stale' | 'withdrawn';

export interface Proposal {
  id: string;
  lane: Lane;
  kind: string;
  targetKind: string | null;
  targetId: string | null;
  change: unknown;
  before: unknown;
  why: string;
  evidence: unknown;
  status: ProposalStatus;
  createdAt: string;
  decidedAt: string | null;
  reason: string | null;
  author: string | null;
  reviewer: string | null;
}

export interface AgentToken {
  id: string;
  label: string;
  lanes: Lane[];
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdBy: string | null;
}

export interface Agent {
  id: string;
  name: string;
  createdAt: string;
  tokens: AgentToken[];
}

/** A proposal's kind in words. */
export const KIND_WORDS: Record<string, string> = {
  record_update: 'Correct a record',
  record_add: 'Add a record',
  merge: 'Merge two records',
  other_name: 'Another name',
  ladder_link: 'A ladder link',
  path_change: 'A career’s path',
  factory_add: 'Add a factory',
  board_line: 'A line for the boards registry',
  other: 'Something else',
};

/** A decided proposal's state in words. */
export const STATUS_WORDS: Record<ProposalStatus, string> = {
  open: 'Open',
  approved: 'Approved',
  rejected: 'Turned down',
  stale: 'The record changed first',
  withdrawn: 'Withdrawn',
};

const api = {
  proposals: async (state: 'open' | 'decided'): Promise<Proposal[]> => {
    if (state === 'open') return (await request<{ proposals: Proposal[] }>('/admin/proposals?status=open&limit=200')).proposals;
    const all = await request<{ proposals: Proposal[] }>('/admin/proposals?limit=100');
    return all.proposals.filter((row) => row.status !== 'open');
  },
  approve: (id: string) => request<{ status: string }>(`/admin/proposals/${id}/approve`, { method: 'POST' }),
  approveMany: (kind: string, ids: string[]) =>
    request<{ results: { id: string; status: 'approved' | 'stale' | 'refused'; error?: string }[]; approved: number }>('/admin/proposals/approve', { method: 'POST', body: { kind, ids } }),
  reject: (id: string, reason: string) => request<Proposal>(`/admin/proposals/${id}/reject`, { method: 'POST', body: { reason } }),
  agents: () => request<{ agents: Agent[] }>('/admin/agents').then((r) => r.agents),
  addAgent: (name: string) => request<{ id: string; name: string }>('/admin/agents', { method: 'POST', body: { name } }),
  addToken: (agentId: string, input: { label: string; lanes: Lane[]; days: number }) =>
    request<{ token: string; id: string }>(`/admin/agents/${agentId}/tokens`, { method: 'POST', body: input }),
  revokeToken: (agentId: string, tokenId: string) => request<AgentToken>(`/admin/agents/${agentId}/tokens/${tokenId}`, { method: 'DELETE' }),
};

export function useProposals(state: 'open' | 'decided') {
  return useQuery({ queryKey: accountKeys.adminProposals(state), queryFn: () => api.proposals(state), staleTime: 0, retry: retryUnlessClientError });
}

/** Approve or turn down: what changed is refreshed everywhere it is read (an approval writes a record). */
function useDecide<T, A>(run: (input: A) => Promise<T>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => invalidate(queryClient, accountKeys.admin),
  });
}

export const useApproveProposal = () => useDecide((id: string) => api.approve(id));
export const useApproveProposals = () => useDecide((input: { kind: string; ids: string[] }) => api.approveMany(input.kind, input.ids));
export const useRejectProposal = () => useDecide((input: { id: string; reason: string }) => api.reject(input.id, input.reason));

export function useAgents() {
  return useQuery({ queryKey: accountKeys.adminAgents, queryFn: api.agents, staleTime: 0, retry: retryUnlessClientError });
}

function useAgentWrite<T, A>(run: (input: A) => Promise<T>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: run, onSettled: () => invalidate(queryClient, accountKeys.adminAgents) });
}

export const useAddAgent = () => useAgentWrite((name: string) => api.addAgent(name));
export const useAddToken = () => useAgentWrite((input: { agentId: string; label: string; lanes: Lane[]; days: number }) => api.addToken(input.agentId, { label: input.label, lanes: input.lanes, days: input.days }));
export const useRevokeToken = () => useAgentWrite((input: { agentId: string; tokenId: string }) => api.revokeToken(input.agentId, input.tokenId));

/** A value of a change or of what it would touch, in words: plain values as they are, a list by its length past a few. */
export function valueWords(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return 'none';
    if (value.every((item) => typeof item === 'string' || typeof item === 'number')) return value.length > 6 ? `${value.slice(0, 6).join(', ')} and ${value.length - 6} more` : value.join(', ');
    return `${value.length} ${value.length === 1 ? 'item' : 'items'}`;
  }
  return JSON.stringify(value);
}

/** The fields a change sets, each with what stood before where the proposal kept it. */
export function changeLines(change: unknown, before: unknown): { field: string; before: string | null; after: string }[] {
  if (!change || typeof change !== 'object' || Array.isArray(change)) return [{ field: 'change', before: null, after: valueWords(change) }];
  const was = before && typeof before === 'object' && !Array.isArray(before) ? (before as Record<string, unknown>) : null;
  return Object.entries(change as Record<string, unknown>).map(([field, value]) => ({
    field,
    before: was && field in was ? valueWords(was[field]) : null,
    after: valueWords(value),
  }));
}
