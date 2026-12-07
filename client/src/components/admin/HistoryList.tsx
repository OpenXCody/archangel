import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { editPath, useAudit, type AuditEntry, type RecordKind } from '../../lib/records';
import { CardNote, LoadError, RowsSkeleton, outlineButtonClass, rowClass } from '../account/parts';

/** What each stored action reads as at the start of a line. */
const ACTION: Record<string, string> = {
  added: 'Added',
  edited: 'Edited',
  deleted: 'Deleted',
  merged: 'Merged',
  'path edited': 'Path edited',
  'path approved': 'Path approved',
  'path returned to draft': 'Path returned to draft',
  'tool added': 'Tool added',
  'tool created': 'Tool added',
  'tool renamed': 'Tool renamed',
  'tool removed': 'Tool taken off',
  'tools reordered': 'Tools reordered',
  // Lines written before makes became tools (0103), in today's words.
  'make added': 'Tool added',
  'make renamed': 'Tool renamed',
  'make removed': 'Tool taken off',
  'makes reordered': 'Tools reordered',
  // A company's version of a career, written by an admin.
  'career version added': 'Career version added',
  'career version changed': 'Career version changed',
  'career version deleted': 'Career version deleted',
  // A company's mark, set by hand in its editor.
  'mark set by hand': 'Mark set by hand',
  'mark replaced': 'Mark replaced',
  'mark back to automatic': 'Mark back to automatic',
  'made admin': 'Made admin',
  'admin role removed': 'Admin role removed',
  'password reset link': 'Password reset link made',
  'sessions ended': 'Signed out everywhere',
  'added to company': 'Access given',
  approved: 'Request approved',
  declined: 'Request declined',
  'decision taken back': 'Decision taken back',
  'removed from company': 'Access removed',
  'request cleared': 'Request cleared',
  invited: 'Invited',
  'invite revoked': 'Invite revoked',
  'company request declined': 'Company request declined',
  'factory request declined': 'Factory request declined',
  'factory request marked added': 'Factory request marked added',
  // The same two as they were stored before the screen said factory.
  'plant request declined': 'Factory request declined',
  'plant request marked added': 'Factory request marked added',
  'company request answered, access given': 'Company added, access given',
  'kept apart': 'Kept as a separate factory:',
  'no longer kept apart': 'No longer kept as a separate factory:',
  // A place employers' postings name, decided in Review or by the data (data/employers/places.json).
  'postings pointed here': 'Postings pointed here:',
  'postings place left': 'Postings place left:',
  'postings place waits again': 'Postings place waits again:',
};

/** Who made a change. A line with no person is a decision the data made (a migration), never a person's. */
function actorWords(actorName: string): string {
  return actorName.trim() ? actorName : 'The data';
}

const FIELD: Record<string, string> = {
  name: 'name',
  title: 'title',
  industry: 'industry',
  description: 'description',
  domain: 'domain',
  featured: 'featured',
  aliases: 'other names',
  headquartersLat: 'headquarters latitude',
  headquartersLng: 'headquarters longitude',
  company: 'company',
  state: 'state',
  latitude: 'latitude',
  longitude: 'longitude',
  city: 'city',
  address: 'address',
  zipCode: 'ZIP code',
  onetCode: 'O*NET code',
  // `category` is in lines written before skills had groups.
  category: 'category',
  // A skill's group and level; its domain reads under `domain` above.
  group: 'group',
  level: 'level',
  // A skill's tools: one renamed, or all of them in a new order (`make` and `makeOrder` in lines from before 0103).
  tool: 'tool',
  toolOrder: 'order',
  make: 'tool',
  makeOrder: 'order',
  pathStatus: 'path',
  // A company's version of a career: the skills it adds and leaves out, and the tools it runs.
  adds: 'adds',
  leavesOut: 'leaves out',
  runs: 'runs',
  // A career's home domain, and the careers it leads to, by title.
  home: 'home',
  leadsTo: 'leads to',
  email: 'email',
  specialization: 'specialization',
  workforceSize: 'people',
  openPositions: 'open jobs',
  workforceYear: 'year of the people figure',
  workforceSource: 'source of the people figure',
  workforceNote: 'note on the people figure',
  products: 'products',
  openedYear: 'opened',
  status: 'status',
  parent: 'part of',
  // A company's new industries, by name, in order.
  newIndustries: 'new industries',
  headquartersCity: 'headquarters city',
  headquartersState: 'headquarters state',
  headquartersCountry: 'headquarters country',
};

/** What a count of attached things is called, one and many. */
const ATTACHED: Record<string, [string, string]> = {
  factories: ['factory', 'factories'],
  jobs: ['job', 'jobs'],
  applications: ['application', 'applications'],
  members: ['person with access', 'people with access'],
  requests: ['access request', 'access requests'],
  invites: ['pending invite', 'pending invites'],
  careers: ['career', 'careers'],
  skills: ['skill on its path', 'skills on its path'],
  goals: ['person aiming at it', 'people aiming at it'],
  industries: ['industry', 'industries'],
  links: ['link on its ladder', 'links on its ladder'],
  people: ['person who marked it', 'people who marked it'],
  tools: ['tool', 'tools'],
  makes: ['tool', 'tools'],
  // Companies' versions of careers: a company's own, a career's, or the ones that add or leave out a skill.
  versions: ['version of a career', 'versions of careers'],
  memberships: ['company membership', 'company memberships'],
  // A company's new industries: what a delete takes and a merge moves.
  newIndustries: ['new industry', 'new industries'],
  // What a factory merge gathers on the kept factory.
  citations: ['source', 'sources'],
  ids: ['outside id', 'outside ids'],
  records: ['staged record', 'staged records'],
};

/** The facts a kept factory takes in a merge, as the audit line names them. */
const FACT: Record<string, string> = {
  address: 'address',
  city: 'city',
  zip: 'ZIP code',
  industry: 'industry',
  headcount: 'people',
  products: 'what it makes',
  opened: 'year opened',
};

/** "12 factories, 3 jobs": what hangs from a record, in words. Empty when nothing does. */
export function attachedWords(attached: Record<string, number> | null | undefined): string {
  return Object.entries(attached ?? {})
    .filter(([, count]) => count > 0)
    .map(([key, count]) => {
      const [one, many] = ATTACHED[key] ?? [key, key];
      return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
    })
    .join(', ');
}

function value(input: unknown): string {
  if (input === null || input === undefined || input === '') return 'none';
  if (typeof input === 'boolean') return input ? 'yes' : 'no';
  if (Array.isArray(input)) return input.length > 0 ? input.map(String).join(', ') : 'none';
  return String(input);
}

function names(input: unknown): string {
  return Array.isArray(input) ? input.map(String).join(', ') : '';
}

/** The short before and after of one line, in words. Null when the line has none. */
function detailWords(entry: AuditEntry): string | null {
  const detail = entry.detail;
  if (!detail) return null;
  const parts: string[] = [];
  // A skill's tool that was added or taken off, by name (`make` in lines from before 0103).
  if (typeof detail.tool === 'string') parts.push(detail.tool);
  else if (typeof detail.make === 'string') parts.push(detail.make);
  const changes = detail.changes as Record<string, [unknown, unknown]> | undefined;
  if (changes && typeof changes === 'object') {
    for (const [field, pair] of Object.entries(changes)) {
      if (!Array.isArray(pair)) continue;
      parts.push(`${FIELD[field] ?? field}: ${value(pair[0])} → ${value(pair[1])}`);
    }
  }
  // A factory merge: what the kept row took from the other. Kept apart: the factory it is not.
  if (Array.isArray(detail.took) && detail.took.length > 0) parts.push(`took ${detail.took.map((fact) => FACT[String(fact)] ?? String(fact)).join(', ')}`);
  // A mark set by hand: the kind of image and its size.
  const mark = detail.mark as { type?: unknown; kb?: unknown } | undefined;
  if (mark && typeof mark.type === 'string') parts.push(`${mark.type}${typeof mark.kb === 'number' ? `, ${mark.kb} KB` : ''}`);
  const other = (detail.other as { name?: unknown } | undefined)?.name;
  if (typeof other === 'string') parts.push(`from ${other}`);
  const moved = attachedWords(detail.moved as Record<string, number> | undefined);
  if (moved) parts.push(`moved ${moved}`);
  // A company merge: the merged company's new industries the kept one had no room for (it takes two at most).
  if (names(detail.newIndustriesLeft)) parts.push(`no room for ${names(detail.newIndustriesLeft)}`);
  if (detail.removed && typeof detail.removed === 'object') {
    const removed = attachedWords(detail.removed as Record<string, number>);
    if (removed) parts.push(`with ${removed}`);
  }
  // What a deleted version of a career held.
  for (const key of ['adds', 'leavesOut', 'runs'] as const) {
    if (names(detail[key])) parts.push(`${FIELD[key]} ${names(detail[key])}`);
  }
  if (names(detail.skillsAdded)) parts.push(`added ${names(detail.skillsAdded)}`);
  if (names(detail.skillsRemoved)) parts.push(`removed ${names(detail.skillsRemoved)}`);
  // Written before a skill had one level everywhere, when a path placed each skill itself.
  if (names(detail.skillsMoved)) parts.push(`moved: ${names(detail.skillsMoved)}`);
  if (typeof detail.role === 'string') parts.push(`as ${detail.role}${typeof detail.company === 'string' ? ` of ${detail.company}` : ''}`);
  if (detail.replacedEarlier === true) parts.push('replaced an earlier invite');
  if (typeof detail.ended === 'number') parts.push(`${detail.ended} ${detail.ended === 1 ? 'session' : 'sessions'}`);
  if (typeof detail.name === 'string' && entry.kind === 'person') parts.push(detail.name);
  // A place employers' postings name: where, and whose postings; what kind of site a place left is, where the data says.
  // On a company's line the record already is the employer, so it is not said twice.
  if (typeof detail.place === 'string') {
    const employer = typeof detail.employer === 'string' && entry.kind !== 'company' ? detail.employer : null;
    parts.push([detail.place, employer, typeof detail.kind === 'string' ? detail.kind : null].filter(Boolean).join(', '));
  }
  if (typeof detail.jobs === 'number' && detail.jobs > 0) parts.push(`${detail.jobs} ${detail.jobs === 1 ? 'job' : 'jobs'}`);
  return parts.length > 0 ? parts.join('; ') : null;
}

const KIND_WORD: Record<string, string> = {
  company: 'Company',
  factory: 'Factory',
  career: 'Career',
  skill: 'Skill',
  person: 'Person',
  access: 'Company access',
  invite: 'Invite',
};

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function isRecordKind(kind: string): kind is RecordKind {
  return kind === 'company' || kind === 'factory' || kind === 'career' || kind === 'skill';
}

interface HistoryListProps {
  /** Narrow the list to one kind of record, or to one record. */
  filter?: { kind?: string; record?: string };
  /** On a record's own editor the record is not named again on every line. */
  ownRecord?: boolean;
  /** What to say when there is nothing. */
  empty?: string;
}

/** What admins changed, newest first: who, when, what, and a short before and after. */
export default function HistoryList({ filter = {}, ownRecord = false, empty = 'None yet.' }: HistoryListProps) {
  const [pages, setPages] = useState(1);
  const audit = useAudit(filter, pages);

  if (audit.isPending) return <RowsSkeleton rows={3} />;
  if (audit.isError) return <LoadError error={audit.error} onRetry={() => void audit.refetch()} retrying={audit.isFetching} />;
  if (audit.data.entries.length === 0) return <CardNote>{empty}</CardNote>;

  return (
    <>
      <ul className={cn(audit.isPlaceholderData && 'opacity-60')} data-history>
        {audit.data.entries.map((entry) => {
          const words = detailWords(entry);
          const merged = entry.action === 'merged' ? (entry.detail?.merged as { name?: unknown } | undefined)?.name : null;
          // A record that still exists links to where it is corrected. One deleted since simply will not open.
          const linked = !ownRecord && entry.recordId && isRecordKind(entry.kind) && entry.action !== 'deleted';
          return (
            <li key={entry.id} className={cn(rowClass, 'py-3')} data-history-action={entry.action}>
              <p className="break-words text-sm text-text-2">
                {ACTION[entry.action] ?? entry.action}
                {typeof merged === 'string' && <span className="text-text-1"> {merged}</span>}
                {typeof merged === 'string' && (ownRecord ? ' into this' : ' into')}
                {!ownRecord && (
                  <>
                    {' '}
                    {linked ? (
                      <Link to={editPath(entry.kind as RecordKind, entry.recordId as string)} className="font-medium text-text-1 hover:underline">
                        {entry.recordName}
                      </Link>
                    ) : (
                      <span className="font-medium text-text-1">{entry.recordName}</span>
                    )}
                  </>
                )}
              </p>
              {words && <p className="mt-0.5 break-words text-xs text-text-3">{words}</p>}
              <p className="mt-0.5 break-words text-xs text-text-3">
                {!ownRecord && `${KIND_WORD[entry.kind] ?? entry.kind} · `}
                {actorWords(entry.actorName)} · {when(entry.at)}
              </p>
            </li>
          );
        })}
      </ul>
      {audit.data.hasMore && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-disabled={audit.isFetching}
          onClick={() => {
            if (!audit.isFetching) setPages((value) => value + 1);
          }}
          className={cn('mt-3 h-9', outlineButtonClass)}
        >
          {audit.isFetching && <Loader2 className="animate-spin" />}
          More
        </Button>
      )}
    </>
  );
}

