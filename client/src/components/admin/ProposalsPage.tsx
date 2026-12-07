import { useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Check } from '@/components/ui/icons';
import { cn, labelClass, optionTileClass } from '@/lib/utils';
import { formatDay } from '../../lib/dates';
import { editPath, type RecordKind } from '../../lib/records';
import {
  KIND_WORDS,
  LANES,
  LANE_SAYS,
  STATUS_WORDS,
  changeLines,
  useAddAgent,
  useAddToken,
  useAgents,
  useApproveProposal,
  useApproveProposals,
  useProposals,
  useRejectProposal,
  useRevokeToken,
  type Agent,
  type Lane,
  type Proposal,
} from '../../lib/agents';
import { CardNote, ErrorNote, Field, LoadError, RowsSkeleton, SegmentedChoice, busyButtonClass, fieldClass, outlineButtonClass, textButtonClass } from '../account/parts';
import ConfirmDialog from '../layout/ConfirmDialog';
import Panel from './Panel';
import { useAdminNotice } from './AdminNotice';

/**
 * Proposals (`/admin/proposals`): the changes agents propose, each with why
 * and what it would change, approved (the admin's own write is run, in the
 * agent's stead) or turned down with a reason; `?show=decided` lists the ones
 * decided. Under them, the agents and their tokens: a token is made with its
 * lanes and shown once.
 */
const RECORD_KINDS: readonly string[] = ['company', 'factory', 'career', 'skill'];
const SHOWN: readonly { value: 'open' | 'decided'; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'decided', label: 'Decided' },
];

export default function ProposalsPage() {
  const [params, setParams] = useSearchParams();
  const state = params.get('show') === 'decided' ? 'decided' : 'open';
  const proposals = useProposals(state);
  const approveMany = useApproveProposals();
  const notice = useAdminNotice();
  const [batch, setBatch] = useState<{ kind: string; ids: string[] } | null>(null);

  const rows = proposals.data ?? [];
  const kinds = state === 'open' ? [...new Set(rows.map((row) => row.kind))].map((kind) => ({ kind, ids: rows.filter((row) => row.kind === kind).map((row) => row.id) })).filter((group) => group.ids.length > 1) : [];

  return (
    <div className="flex flex-col gap-5">
      <Panel
        title="Proposals"
        description={state === 'open' ? 'Each is applied as your own change when you approve it, and written to the history.' : 'The last hundred decided.'}
        actions={
          <SegmentedChoice
            label="Proposals shown"
            options={SHOWN}
            value={state}
            onChange={(next) => setParams(next === 'decided' ? { show: 'decided' } : {}, { replace: true })}
            className="grid-cols-2"
            optionClassName="px-4"
          />
        }
        data-proposals={state}
      >
        {kinds.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2">
            {kinds.map((group) => (
              <Button key={group.kind} type="button" variant="outline" onClick={() => setBatch(group)} className={cn('h-9', outlineButtonClass)} data-approve-kind={group.kind}>
                Approve all {group.ids.length}: {KIND_WORDS[group.kind] ?? group.kind}
              </Button>
            ))}
          </div>
        )}
        {proposals.isPending ? (
          <RowsSkeleton rows={3} />
        ) : proposals.isError ? (
          <LoadError error={proposals.error} onRetry={() => void proposals.refetch()} retrying={proposals.isFetching} />
        ) : rows.length === 0 ? (
          <CardNote>None yet.</CardNote>
        ) : (
          <ul className="divide-y divide-line" data-proposal-list>
            {rows.map((row) => (
              <ProposalItem key={row.id} proposal={row} />
            ))}
          </ul>
        )}
      </Panel>

      <AgentsPanel />

      <ConfirmDialog
        open={batch !== null}
        title={batch ? `Approve all ${batch.ids.length}?` : ''}
        description={<p>Each is applied as your own change, one after another. One whose record has changed since is left, and said.</p>}
        confirmLabel="Approve all"
        tone="plain"
        busy={approveMany.isPending}
        error={approveMany.error}
        onConfirm={() =>
          batch &&
          approveMany.mutate(batch, {
            onSuccess: (answer) => {
              const left = answer.results.length - answer.approved;
              notice.say(`Approved ${answer.approved} of ${answer.results.length}.${left > 0 ? ` ${left} could not be applied and stay to look at.` : ''}`);
              setBatch(null);
            },
          })
        }
        onCancel={() => {
          approveMany.reset();
          setBatch(null);
        }}
      />
    </div>
  );
}

function ProposalItem({ proposal }: { proposal: Proposal }) {
  const notice = useAdminNotice();
  const approve = useApproveProposal();
  const reject = useRejectProposal();
  const [turning, setTurning] = useState(false);
  const [reason, setReason] = useState('');
  const base = useId();
  const lines = changeLines(proposal.change, proposal.before);
  const what = KIND_WORDS[proposal.kind] ?? proposal.kind;
  const evidence = Array.isArray(proposal.evidence) ? proposal.evidence.filter((item): item is string => typeof item === 'string') : typeof proposal.evidence === 'string' ? [proposal.evidence] : [];
  const record = proposal.targetKind && proposal.targetId && RECORD_KINDS.includes(proposal.targetKind) ? editPath(proposal.targetKind as RecordKind, proposal.targetId) : null;

  return (
    <li className="py-4" data-proposal={proposal.id} data-proposal-status={proposal.status}>
      <p className={labelClass}>
        {what}
        {proposal.author ? ` · ${proposal.author}` : ''} · {formatDay(proposal.createdAt)}
      </p>
      <p className="mt-1 max-w-3xl text-sm text-text-1" data-proposal-why>
        {proposal.why}
      </p>
      <dl className="mt-3 grid max-w-3xl grid-cols-1 gap-x-4 gap-y-1 text-[13px] sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]" data-proposal-change>
        {lines.map((line) => (
          <div key={line.field} className="contents">
            <dt className="text-text-3">{line.field}</dt>
            <dd className="min-w-0 break-words text-text-1">
              {line.before !== null && (
                <>
                  <span className="text-text-3 line-through">{line.before}</span>{' '}
                  <span aria-hidden="true" className="text-text-3">
                    →
                  </span>
                  <span className="sr-only">becomes</span>{' '}
                </>
              )}
              {line.after}
            </dd>
          </div>
        ))}
      </dl>
      {evidence.length > 0 && (
        <ul className="mt-2 flex flex-col gap-0.5 text-[13px] text-text-2">
          {evidence.map((item) =>
            /^https?:\/\//.test(item) ? (
              <li key={item} className="min-w-0 truncate">
                <a href={item} target="_blank" rel="noreferrer noopener" className="underline">
                  {item}
                </a>
              </li>
            ) : (
              <li key={item}>{item}</li>
            )
          )}
        </ul>
      )}

      {proposal.status === 'open' ? (
        turning ? (
          <form
            className="mt-3 flex max-w-xl flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!reason.trim() || reject.isPending) return;
              // Said from the promise, not the call's own onSuccess: the refreshed list drops this row first, and a
              // call's callbacks do not run once its row is gone.
              reject
                .mutateAsync({ id: proposal.id, reason: reason.trim() })
                .then(() => notice.say(`Turned down: ${what}.`))
                .catch(() => undefined);
            }}
          >
            <Field label="Why not" htmlFor={`${base}-reason`}>
              <textarea id={`${base}-reason`} value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={500} className={cn(fieldClass, 'h-auto py-2')} autoFocus />
            </Field>
            {reject.isError && <ErrorNote error={reject.error} />}
            <div className="flex items-center gap-3">
              <Button type="submit" variant="outline" aria-disabled={!reason.trim() || reject.isPending} aria-busy={reject.isPending} className={cn('h-9', outlineButtonClass, busyButtonClass)}>
                Turn down
              </Button>
              <button type="button" onClick={() => setTurning(false)} className={textButtonClass}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              aria-disabled={approve.isPending}
              aria-busy={approve.isPending}
              onClick={() => {
                if (approve.isPending) return;
                approve
                  .mutateAsync(proposal.id)
                  .then(() => notice.say(`Approved: ${what}.`, record ? { links: [{ to: record, label: 'The record' }] } : undefined))
                  .catch(() => undefined);
              }}
              className={cn('h-9', busyButtonClass)}
              data-proposal-approve
            >
              Approve
            </Button>
            <Button type="button" variant="outline" onClick={() => setTurning(true)} className={cn('h-9', outlineButtonClass)} data-proposal-reject>
              Turn down
            </Button>
            {record && (
              <Link to={record} className={textButtonClass}>
                The record
              </Link>
            )}
            {approve.isError && <ErrorNote error={approve.error} className="basis-full" />}
          </div>
        )
      ) : (
        <p className="mt-3 text-[13px] text-text-3" data-proposal-decided>
          {STATUS_WORDS[proposal.status]}
          {proposal.reviewer ? ` by ${proposal.reviewer}` : ''}
          {proposal.decidedAt ? `, ${formatDay(proposal.decidedAt)}` : ''}
          {proposal.reason ? `: ${proposal.reason}` : ''}
        </p>
      )}
    </li>
  );
}

function AgentsPanel() {
  const agents = useAgents();
  const addAgent = useAddAgent();
  const list = agents.data ?? [];
  return (
    <Panel
      title="Agents"
      description="Programs that propose changes, Claude among them. Each signs in with a token you make here, which can propose only in its lanes."
      data-agents
    >
      {agents.isPending ? (
        <RowsSkeleton rows={2} />
      ) : agents.isError ? (
        <LoadError error={agents.error} onRetry={() => void agents.refetch()} retrying={agents.isFetching} />
      ) : list.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <CardNote>None yet.</CardNote>
          <Button type="button" aria-busy={addAgent.isPending} onClick={() => !addAgent.isPending && addAgent.mutate('Claude')} className={cn('h-9', busyButtonClass)} data-add-agent>
            Add Claude as an agent
          </Button>
          {addAgent.isError && <ErrorNote error={addAgent.error} />}
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {list.map((agent) => (
            <AgentItem key={agent.id} agent={agent} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function AgentItem({ agent }: { agent: Agent }) {
  const addToken = useAddToken();
  const revoke = useRevokeToken();
  const notice = useAdminNotice();
  const base = useId();
  const [making, setMaking] = useState(false);
  const [label, setLabel] = useState('');
  const [lanes, setLanes] = useState<Lane[]>(['records', 'careers']);
  const [days, setDays] = useState(90);
  const [made, setMade] = useState<string | null>(null);
  const live = agent.tokens.filter((token) => !token.revokedAt && new Date(token.expiresAt).getTime() > Date.now());

  return (
    <li className="py-4" data-agent={agent.id}>
      <p className="text-sm font-medium text-text-1">{agent.name}</p>
      {live.length === 0 ? (
        <p className="mt-1 text-[13px] text-text-3">No token works now.</p>
      ) : (
        <ul className="mt-1 flex flex-col gap-1">
          {live.map((token) => (
            <li key={token.id} className="flex flex-wrap items-baseline gap-x-3 text-[13px] text-text-2" data-agent-token={token.id}>
              <span className="text-text-1">{token.label}</span>
              <span>{token.lanes.join(', ')}</span>
              <span className="text-text-3">
                {token.lastUsedAt ? `used ${formatDay(token.lastUsedAt)}` : 'not used yet'} · runs out {formatDay(token.expiresAt)}
              </span>
              <button
                type="button"
                className={textButtonClass}
                onClick={() =>
                  revoke
                    .mutateAsync({ agentId: agent.id, tokenId: token.id })
                    .then(() => notice.say(`Revoked ${token.label}. It stopped working at once.`))
                    .catch(() => undefined)
                }
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}

      {made ? (
        <TokenShownOnce token={made} onDone={() => setMade(null)} />
      ) : making ? (
        <form
          className="mt-3 flex max-w-xl flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!label.trim() || lanes.length === 0 || addToken.isPending) return;
            addToken.mutate(
              { agentId: agent.id, label: label.trim(), lanes, days },
              {
                onSuccess: (answer) => {
                  setMade(answer.token);
                  setMaking(false);
                  setLabel('');
                },
              }
            );
          }}
          data-token-form
        >
          <Field label="Label" htmlFor={`${base}-label`} hint="Where it will be used, so it can be found and revoked.">
            <input id={`${base}-label`} value={label} onChange={(event) => setLabel(event.target.value)} maxLength={80} className={fieldClass} placeholder="Claude, cloud sessions" autoFocus />
          </Field>
          <fieldset>
            <legend className={cn(labelClass, 'mb-2')}>Lanes</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {LANES.map((lane) => {
                const on = lanes.includes(lane);
                return (
                  <button
                    key={lane}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() => setLanes((was) => (on ? was.filter((each) => each !== lane) : [...was, lane]))}
                    className={cn(optionTileClass(on), 'flex items-start gap-2 text-left')}
                    data-lane={lane}
                  >
                    {on && <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />}
                    <span className="min-w-0">
                      <span className="block text-sm capitalize">{lane}</span>
                      <span className="block text-[13px] text-text-3">{LANE_SAYS[lane]}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>
          <Field label="Days it lasts" htmlFor={`${base}-days`}>
            <input id={`${base}-days`} type="number" min={1} max={365} value={days} onChange={(event) => setDays(Math.max(1, Math.min(365, Math.round(Number(event.target.value) || 1))))} className={cn(fieldClass, 'w-28')} />
          </Field>
          {addToken.isError && <ErrorNote error={addToken.error} />}
          <div className="flex items-center gap-3">
            <Button type="submit" aria-disabled={!label.trim() || lanes.length === 0 || addToken.isPending} aria-busy={addToken.isPending} className={cn('h-9', busyButtonClass)}>
              Make the token
            </Button>
            <button type="button" onClick={() => setMaking(false)} className={textButtonClass}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <Button type="button" variant="outline" onClick={() => setMaking(true)} className={cn('mt-3 h-9', outlineButtonClass)} data-make-token>
          Make a token
        </Button>
      )}
    </li>
  );
}

/** A token as it is made: shown here once and never again, with Copy. */
function TokenShownOnce({ token, onDone }: { token: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div className="mt-3 flex max-w-xl flex-col gap-2" data-token-made>
      <p className="text-sm text-text-1">The token, shown this once:</p>
      <div className="flex gap-2">
        <input readOnly value={token} onFocus={(event) => event.target.select()} className={cn(fieldClass, 'font-mono text-[13px]')} aria-label="The token" />
        <Button
          type="button"
          variant="outline"
          className={cn('h-10 shrink-0', outlineButtonClass)}
          onClick={() => {
            void navigator.clipboard
              .writeText(token)
              .then(() => setCopied(true))
              .catch(() => setCopied(false));
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <p className="text-[13px] text-text-3">Give it to the agent where it keeps its keys: for Claude in a cloud session, the credential it asks for, for this site. It is not shown again.</p>
      <button type="button" onClick={onDone} className={cn(textButtonClass, 'self-start')}>
        Done
      </button>
    </div>
  );
}
