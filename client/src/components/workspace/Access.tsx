import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Search, X } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { cn, companyFigure } from '@/lib/utils';
import { useEmailOn, useUpdateProfile, type AccountUser } from '../../lib/account';
import { useCancelMembership, useRequestMembership, type EmployerCompany } from '../../lib/employer';
import { COMPANY_SEARCH_LIMIT, useCompanySearch, useWithdrawCompanyRequest, type CompanyRequest } from '../../lib/employerCompanies';
import { formatDay, formatOnDay } from '../../lib/dates';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import CompanyRequestForm from '../account/CompanyRequestForm';
import { ErrorNote, KIND_ICON, busyButtonClass, fieldClass, outlineButtonClass, rowClass, textButtonClass } from '../account/parts';
import ConfirmDialog from '../layout/ConfirmDialog';
import { DetailSection } from '../layout/Page';

/**
 * Who may act for which company, on Your company: the companies a person has
 * access to and the way out of each, the finder that asks for access to
 * another, and the requests that wait for an admin or were declined. For a
 * person with a company these stand under its views, quietly; for a person
 * with none the finder is the page.
 */

/**
 * The companies a person has access to, each with the way out: a quiet
 * "Leave", asked about first. Leaving removes only the person's own access:
 * the company's jobs and their applicants stay with the company. `instant`
 * is an admin, who can join again at once.
 */
export function YourCompanies({ companies, instant }: { companies: EmployerCompany[]; instant: boolean }) {
  const leave = useCancelMembership();
  const [leaving, setLeaving] = useState<EmployerCompany | null>(null);
  return (
    <>
      <ul data-company-access>
        {companies.map((company) => (
          <li key={company.companyId} className={cn(rowClass, 'flex min-h-11 items-center justify-between gap-4 py-1')} data-access-row={company.companyId}>
            <Link to={`/companies/${company.companyId}`} className="min-w-0 break-words text-sm text-text-1 hover:underline">
              {company.companyName}
            </Link>
            <button
              type="button"
              onClick={() => {
                leave.reset();
                setLeaving(company);
              }}
              className={cn(textButtonClass, 'min-h-11 shrink-0')}
              data-leave-company
            >
              Leave<span className="sr-only"> {company.companyName}</span>
            </button>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={leaving !== null}
        title={`Leave ${leaving?.companyName ?? 'this company'}?`}
        description={
          instant
            ? 'You will no longer post its jobs, read its applicants or change its roles from Your company. Its jobs, applicants and roles stay. As an admin you can add it again at once.'
            : 'You will no longer post its jobs, read its applicants or change its roles. Its jobs, applicants and roles stay with the company. To come back you ask for access again, and an admin approves it.'
        }
        confirmLabel="Leave"
        busy={leave.isPending}
        error={leave.error}
        onConfirm={() => {
          if (leaving && !leave.isPending) leave.mutate(leaving.companyId, { onSuccess: () => setLeaving(null) });
        }}
        onCancel={() => setLeaving(null)}
      />
    </>
  );
}

/**
 * One line for a person whose account is for finding a career and who has
 * opened the employer page: one press makes the account one for hiring, so
 * the header and the menu lead here. Nothing of theirs is removed, and
 * settings changes it back.
 */
export function HiringSwitch() {
  const update = useUpdateProfile();
  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3" data-hiring-switch>
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-sm text-text-1">This account is set to find a career.</p>
        <p className="mt-0.5 text-sm text-text-2">Set it to hire and this page leads your menu. Nothing is removed.</p>
        <ErrorNote error={update.error} className="mt-2" />
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-busy={update.isPending}
        aria-disabled={update.isPending}
        onClick={() => {
          if (!update.isPending) update.mutate({ purpose: 'hire' });
        }}
        className={cn('h-9', outlineButtonClass, busyButtonClass)}
      >
        {update.isPending && <Loader2 className="animate-spin" />}
        Set to hire
      </Button>
    </div>
  );
}

/**
 * The last card of Your company, under its views: the companies the person has access to, each with its way out,
 * and the way to ask for another.
 */
export function CompanyAccess({ companies, memberships, instant }: { companies: EmployerCompany[]; memberships: EmployerCompany[]; instant: boolean }) {
  const [joining, setJoining] = useState(false);
  return (
    <DetailSection title="Company access">
      <YourCompanies companies={companies} instant={instant} />
      <div className="mt-3">
        {joining ? (
          <CompanySearch memberships={memberships} instant={instant} />
        ) : (
          <Button type="button" variant="outline" onClick={() => setJoining(true)} className={cn('h-10 rounded-lg [@media(pointer:coarse)]:h-11', outlineButtonClass)} data-add-company>
            Add a company
          </Button>
        )}
      </div>
    </DetailSection>
  );
}

// ---------------------------------------------------------------------------
// Requests waiting for an admin
// ---------------------------------------------------------------------------

/** What a request to add something is about: the company, or a factory of it and where. */
function requestSubject(request: CompanyRequest): string {
  return request.companyId ? `${request.name}, factory at ${request.place}` : request.name;
}

interface PendingRequestsProps {
  user: AccountUser;
  /** Companies the person asked to join. */
  companies: EmployerCompany[];
  /** Companies and factories the person asked to have added. */
  requests: CompanyRequest[];
}

export function PendingRequests({ user, companies, requests }: PendingRequestsProps) {
  const cancel = useCancelMembership();
  const withdraw = useWithdrawCompanyRequest();
  const emailOn = useEmailOn();
  // Said once, under the list: how the person will hear.
  const hears = emailOn && user.emailNotices ? `An email goes to ${user.email} when an admin answers.` : 'The answer shows here.';
  return (
    <DetailSection title="Waiting for approval" description={hears}>
      <ul>
        {companies.map((company) => {
          const cancelling = cancel.isPending && cancel.variables === company.companyId;
          return (
            <li key={company.companyId} className={cn(rowClass, 'flex flex-wrap items-center gap-x-4 gap-y-3 py-4')} data-pending-company={company.companyId}>
              <div className="min-w-0 flex-1 basis-56">
                <p className="break-words text-sm text-text-1">{company.companyName}</p>
                <p className="mt-0.5 text-sm text-text-2">Posting opens once approved.</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-busy={cancelling}
                aria-disabled={cancel.isPending}
                onClick={() => {
                  if (!cancel.isPending) cancel.mutate(company.companyId);
                }}
                className={cn('h-9', outlineButtonClass, busyButtonClass)}
              >
                {cancelling && <Loader2 className="animate-spin" />}
                Cancel request
              </Button>
            </li>
          );
        })}
        {requests.map((request) => {
          const withdrawing = withdraw.isPending && withdraw.variables === request.id;
          return (
            <li key={request.id} className={cn(rowClass, 'flex flex-wrap items-center gap-x-4 gap-y-3 py-4')} data-company-request-row={request.id}>
              <div className="min-w-0 flex-1 basis-56">
                <p className="break-words text-sm text-text-1">{requestSubject(request)}</p>
                <p className="mt-0.5 text-sm text-text-2">
                  {request.companyId
                    ? `Asked ${formatOnDay(request.createdAt)} for this factory to be added.`
                    : `Asked ${formatOnDay(request.createdAt)} for this company to be added. Posting opens once it is.`}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-busy={withdrawing}
                aria-disabled={withdraw.isPending}
                onClick={() => {
                  if (!withdraw.isPending) withdraw.mutate(request.id);
                }}
                className={cn('h-9', outlineButtonClass, busyButtonClass)}
              >
                {withdrawing && <Loader2 className="animate-spin" />}
                Cancel request
              </Button>
            </li>
          );
        })}
      </ul>
      <ErrorNote error={cancel.error ?? withdraw.error} className="mt-2" />
    </DetailSection>
  );
}

/** A declined request can be made again once its week is up. */
function canAskAgain(company: EmployerCompany): boolean {
  return !company.askAgainAt || new Date(company.askAgainAt).getTime() <= Date.now();
}

// ---------------------------------------------------------------------------
// Requests an admin declined
// ---------------------------------------------------------------------------

export function DeclinedRequests({ companies, requests }: { companies: EmployerCompany[]; requests: CompanyRequest[] }) {
  const request = useRequestMembership();
  return (
    <DetailSection title="Declined">
      <ul>
        {companies.map((company) => {
          const again = canAskAgain(company);
          const asking = request.isPending && request.variables === company.companyId;
          return (
            <li key={company.companyId} className={cn(rowClass, 'flex flex-wrap items-center gap-x-4 gap-y-3 py-4')} data-declined-company={company.companyId}>
              <div className="min-w-0 flex-1 basis-56">
                <p className="break-words text-sm text-text-1">{company.companyName}</p>
                <p className="mt-0.5 text-sm text-text-2">
                  An admin declined this request{company.decidedAt && ` ${formatOnDay(company.decidedAt)}`}.
                  {!again && company.askAgainAt && ` It can be made again from ${formatDay(company.askAgainAt)}.`}
                </p>
              </div>
              {again && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-busy={asking}
                  aria-disabled={request.isPending}
                  onClick={() => {
                    if (!request.isPending) request.mutate(company.companyId);
                  }}
                  className={cn('h-9', outlineButtonClass, busyButtonClass)}
                >
                  {asking && <Loader2 className="animate-spin" />}
                  Request access again
                </Button>
              )}
            </li>
          );
        })}
        {requests.map((asked) => (
          <li key={asked.id} className={cn(rowClass, 'py-4')} data-company-request-row={asked.id}>
            <p className="break-words text-sm text-text-1">{requestSubject(asked)}</p>
            <p className="mt-0.5 text-sm text-text-2">
              An admin declined the request to add this {asked.companyId ? 'factory' : 'company'}
              {asked.decidedAt && ` ${formatOnDay(asked.decidedAt)}`}.
            </p>
          </li>
        ))}
      </ul>
      <ErrorNote error={request.error} className="mt-2" />
    </DetailSection>
  );
}

// ---------------------------------------------------------------------------
// Join a company
// ---------------------------------------------------------------------------

export function CompanySearch({ memberships, instant }: { memberships: EmployerCompany[]; instant: boolean }) {
  const [term, setTerm] = useState('');
  // The form that asks for a company that is not listed.
  const [asking, setAsking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const query = useDebouncedValue(term.trim());
  const request = useRequestMembership();
  const results = useCompanySearch(query);
  const showResults = term.trim().length >= 2 && query.length >= 2;
  const CompanyIcon = KIND_ICON.company;
  const found = results.data;

  const askToAdd = (
    <button type="button" onClick={() => setAsking(true)} className={textButtonClass} data-ask-to-add>
      Ask for it to be added
    </button>
  );

  if (asking) {
    return (
      <CompanyRequestForm
        initialName={term.trim()}
        onCancel={() => setAsking(false)}
        onDone={() => {
          setAsking(false);
          setTerm('');
        }}
      />
    );
  }

  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-2" />
        <input
          ref={inputRef}
          type="text"
          role="searchbox"
          enterKeyHint="search"
          aria-label="Search companies"
          placeholder="Company name"
          autoComplete="off"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          className={cn(fieldClass, 'h-11 pl-9 pr-10')}
        />
        {term && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setTerm('');
              inputRef.current?.focus();
            }}
            className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-text-2 hover:text-text-1"
          >
            {results.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
          </button>
        )}
      </div>

      {!showResults ? (
        <p className="mt-2 text-sm text-text-2">Enter at least two letters.</p>
      ) : (
        <div aria-live="polite">
          {found?.close && (
            <p className="mt-3 text-sm text-text-2" data-company-close>
              No company is named “{query}”. The closest:
            </p>
          )}
          <div className="mt-2">
            {results.isPending ? (
              <p className="flex items-center gap-2 py-3 text-sm text-text-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Searching companies
              </p>
            ) : results.isError ? (
              <ErrorNote error={results.error} className="py-3" />
            ) : !found || found.companies.length === 0 ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3" data-company-none>
                <p className="min-w-0 flex-1 basis-48 break-words text-sm text-text-2">No company matches “{query}”.</p>
                {askToAdd}
              </div>
            ) : (
              <ul>
                {found.companies.map((company) => {
                  const membership = memberships.find((m) => m.companyId === company.id);
                  const busy = request.isPending && request.variables === company.id;
                  return (
                    <li key={company.id} className={cn(rowClass, 'flex flex-wrap items-center gap-x-4 gap-y-3 py-4')} data-company-result={company.id}>
                      <div className="flex min-w-0 flex-1 basis-48 items-start gap-3">
                        <CompanyIcon className="mt-0.5 h-4 w-4 shrink-0 text-text-2" />
                        <div className="min-w-0">
                          {/* The company's page, to check it is the right one; in a new tab so the search stays. */}
                          <a
                            href={`/companies/${company.slug ?? company.id}`}
                            target="_blank"
                            rel="noopener"
                            className="break-words text-sm font-medium text-text-1 hover:underline"
                          >
                            {company.name}
                          </a>
                          <p className="mt-0.5 break-words text-xs text-text-3">
                            {[
                              companyFigure({ people: company.people, counted: company.counted, openJobs: company.openJobs, factories: company.factoryCount }),
                              company.where,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </div>
                      {membership && !(membership.status === 'declined' && canAskAgain(membership)) ? (
                        <span className="shrink-0 text-xs text-text-3">
                          {membership.status === 'active' ? 'Member' : membership.status === 'declined' ? 'Declined' : 'Waiting for approval'}
                        </span>
                      ) : (
                        // Marked, not disabled, while it saves; focus then returns to the search box,
                        // since the button gives way to the request's state.
                        <Button
                          type="button"
                          size="sm"
                          aria-busy={busy}
                          aria-disabled={request.isPending}
                          onClick={() => {
                            if (request.isPending) return;
                            request.mutate(company.id, { onSuccess: () => inputRef.current?.focus() });
                          }}
                          aria-label={`${instant ? 'Join' : 'Request access to'} ${company.name}`}
                          className={cn('h-9', busyButtonClass)}
                        >
                          {busy && <Loader2 className="animate-spin" />}
                          {instant ? 'Join' : 'Request access'}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {found && found.companies.length > 0 && (
            <p className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-text-2">
              {!found.close && found.total > found.companies.length && (
                <span data-company-more>
                  {Math.min(found.companies.length, COMPANY_SEARCH_LIMIT)} of {found.total.toLocaleString('en-US')}. Type more of the name to narrow the list.
                </span>
              )}
              <span>Not listed? {askToAdd}</span>
            </p>
          )}
        </div>
      )}
      <ErrorNote error={request.error} className="mt-2" />
    </div>
  );
}
