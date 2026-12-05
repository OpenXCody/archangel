import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MoreHorizontal } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { formatFactoryName } from '@shared/displayName';
import { jobPath } from '@shared/jobs';
import type { AccountUser } from '../../lib/account';
import { DAY_MS, formatDay } from '../../lib/dates';
import type { EmployerCompany, EmployerJob } from '../../lib/employer';
import { useDeleteJob } from '../../lib/employerJobs';
import { latestDraftCompany } from '../../lib/jobDraft';
import { isExpired } from '../../lib/jobFormat';
import { titleCase } from '../../lib/places';
import CompanyRequestForm from '../account/CompanyRequestForm';
import { Field, rowClass, selectContentClass, selectTriggerClass, textButtonClass } from '../account/parts';
import JobForm from '../jobs/JobForm';
import ConfirmDialog from '../layout/ConfirmDialog';
import { DetailSection } from '../layout/Page';

// ---------------------------------------------------------------------------
// A company's jobs
// ---------------------------------------------------------------------------

type JobState = 'Open' | 'Expired' | 'Closed' | 'Draft';

function jobState(job: EmployerJob): JobState {
  if (job.status === 'closed') return 'Closed';
  if (job.status === 'open') return isExpired(job.expiresAt) ? 'Expired' : 'Open';
  return 'Draft';
}

/** Open jobs first, then the rest; newest first within each (the server's order). */
const STATE_ORDER: Record<JobState, number> = { Open: 0, Draft: 1, Expired: 2, Closed: 3 };

/** "Open until Jan 15", or how soon it closes once that is within two weeks. */
function openUntil(expiresAt: string): string {
  const days = Math.ceil((new Date(expiresAt).getTime() - Date.now()) / DAY_MS);
  if (days > 14 || Number.isNaN(days)) return `Open until ${formatDay(expiresAt)}`;
  return days <= 1 ? 'Open, closes tomorrow' : `Open, closes in ${days} days`;
}

/** The factory a job is at, with its town when the factory's name does not already say it: "North Campus, Dallas". */
function plantAndTown(job: EmployerJob): string {
  const plant = formatFactoryName(job.factoryName);
  const town = job.city ? titleCase(job.city) : null;
  return town && !plant.toLowerCase().includes(town.toLowerCase()) ? `${plant}, ${town}` : plant;
}

const menuItemClass = 'cursor-pointer px-2.5 py-2.5 text-sm text-text-1 focus:bg-surface-hover';

/**
 * The open jobs a company has here that came from its own careers site: one line, with the way to them. They are
 * not managed on this page, and a member who has posted nothing still sees that their company is already listed.
 */
function ListedJobs({ company }: { company: EmployerCompany }) {
  const listed = company.listedJobs ?? 0;
  if (listed === 0) return null;
  return (
    <p className="px-1 text-sm text-text-2" data-listed-jobs>
      <Link to={`/companies/${company.slug ?? company.companyId}`} className="font-medium text-text-1 underline hover:no-underline">
        {listed.toLocaleString('en-US')} open {listed === 1 ? 'job' : 'jobs'}
      </Link>{' '}
      {listed === 1 ? 'comes' : 'come'} from the company's careers site and {listed === 1 ? 'is' : 'are'} kept in step with it.
    </p>
  );
}

/**
 * Your company's Jobs view: the jobs the company's people posted here, each with its state and its applicants, and
 * the way to post one. With nothing posted yet the form is the view; after that it is one press away, at the head
 * of the list. What is listed from the company's own careers site is said in one line.
 */
export default function JobsView({ user, company, postHref }: { user: AccountUser; company: EmployerCompany; postHref: string }) {
  const navigate = useNavigate();
  const remove = useDeleteJob();
  const [deleting, setDeleting] = useState<EmployerJob | null>(null);
  const jobs = company.jobs
    .map((job) => ({ job, state: jobState(job) }))
    .sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state]);

  if (jobs.length === 0) {
    return (
      <div data-company-jobs={company.companyId}>
        {/* What is already listed from the company's own careers site is said first: the page is not empty of jobs. */}
        {(company.listedJobs ?? 0) > 0 && (
          <div className="mb-4">
            <ListedJobs company={company} />
          </div>
        )}
        <DetailSection title="Post a job" description="Listed at once. Open for 60 days." className="mt-0 max-w-4xl">
          <PostJob user={user} companies={[company]} />
        </DetailSection>
      </div>
    );
  }

  return (
    <div data-company-jobs={company.companyId}>
      <DetailSection
        title="Jobs"
        note={jobs.length.toLocaleString('en-US')}
        className="mt-0"
        action={
          <Button asChild className="h-9 rounded-lg px-4 [@media(pointer:coarse)]:h-11">
            <Link to={postHref}>Post a job</Link>
          </Button>
        }
      >
        <ul className="-mx-4 -my-3">
          {jobs.map(({ job, state }) => (
            <li key={job.id} className={cn(rowClass, 'flex items-stretch')} data-job-row={job.id}>
              <Link
                to={jobPath(job)}
                className="grid min-w-0 flex-1 grid-cols-1 gap-x-4 gap-y-1 py-3 pl-4 pr-2 transition-colors hover:bg-surface-hover focus-visible:-outline-offset-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
              >
                <div className="min-w-0">
                  <p className={cn('break-words text-base font-medium leading-snug', state === 'Open' ? 'text-text-1' : 'text-text-2')}>{job.title}</p>
                  {/* The opening's own name, where the job has one beside its title (lib/jobRow.ts). */}
                  {job.ownName && <p className="mt-0.5 line-clamp-2 break-words text-sm text-text-2">{job.ownName}</p>}
                  <p className="mt-0.5 break-words text-sm text-text-2">
                    <span className={cn(state === 'Open' && 'text-text-1')} data-job-state={state.toLowerCase()}>
                      {state === 'Open' ? openUntil(job.expiresAt) : state}
                    </span>
                    {' · '}
                    {plantAndTown(job)}
                  </p>
                </div>
                <p className={cn('text-sm tabular-nums sm:text-right', job.newApplicants > 0 ? 'text-text-1' : 'text-text-2')}>
                  {job.applicants} {job.applicants === 1 ? 'applicant' : 'applicants'}
                  {job.newApplicants > 0 && `, ${job.newApplicants} new`}
                </p>
              </Link>
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={`Actions for job #${job.serial}, ${job.title}`}
                  className="flex w-12 shrink-0 items-center justify-center text-text-2 transition-colors hover:bg-surface-hover hover:text-text-1 focus-visible:-outline-offset-2"
                >
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 rounded-xl border-line-strong bg-surface p-1.5">
                  <DropdownMenuItem className={menuItemClass} onSelect={() => navigate(`/employer?edit=${job.id}`)}>
                    Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem className={menuItemClass} onSelect={() => navigate(`/employer?copy=${job.id}`)}>
                    Post another like this
                  </DropdownMenuItem>
                  {/* A job with applicants can only be closed, which is done on its page. */}
                  {job.applicants === 0 && (
                    <DropdownMenuItem
                      className={menuItemClass}
                      onSelect={() => {
                        remove.reset();
                        setDeleting(job);
                      }}
                    >
                      Delete
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      </DetailSection>
      {/* Jobs that come from the company's own careers site are not managed here: one line says they are listed. */}
      {(company.listedJobs ?? 0) > 0 && (
        <div className="mt-3">
          <ListedJobs company={company} />
        </div>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this job?"
        description={
          deleting && (
            <p>
              Job #{deleting.serial}, {deleting.title}, is removed for good. Nobody has applied to it.
            </p>
          )
        }
        confirmLabel="Delete job"
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) });
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Post a job
// ---------------------------------------------------------------------------

interface PostJobProps {
  user: AccountUser;
  /** The companies the job may be posted for: one on its Jobs view, each of the person's on the form's own page. */
  companies: EmployerCompany[];
  /** The company the form opens on, when the address names one; else the one whose job was being written last. */
  start?: string | null;
  onCancel?: () => void;
}

export function PostJob({ user, companies, start, onCancel }: PostJobProps) {
  const [companyId, setCompanyId] = useState(
    () => (start && companies.some((c) => c.companyId === start) ? start : null) ?? latestDraftCompany(user.id, companies.map((c) => c.companyId)) ?? companies[0].companyId
  );
  const company = companies.find((c) => c.companyId === companyId) ?? companies[0];
  // The form that asks for a factory that is not in the list.
  const [askingFor, setAskingFor] = useState<string | null>(null);
  const asking = askingFor === company.companyId;

  return (
    <>
      <div>
        {companies.length > 1 && (
          <Field label="Company" htmlFor="job-company" className="mb-4">
            <Select value={company.companyId} onValueChange={setCompanyId}>
              <SelectTrigger id="job-company" className={selectTriggerClass}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={selectContentClass}>
                {companies.map((c) => (
                  <SelectItem key={c.companyId} value={c.companyId} className="py-2.5">
                    {c.companyName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        {company.factories.length === 0 ? (
          <p className="text-sm text-text-2" data-no-factory>
            {company.companyName} has no factory on record. A job is posted at a factory, so one has to be added first.
          </p>
        ) : (
          // A form per company: its factories differ. What was typed for each is kept.
          <JobForm key={company.companyId} company={company} mode="post" onCancel={onCancel} />
        )}
      </div>
      {asking ? (
        <div className="mt-4">
          <CompanyRequestForm
            company={{ id: company.companyId, name: company.companyName }}
            onCancel={() => setAskingFor(null)}
            onDone={() => setAskingFor(null)}
          />
        </div>
      ) : (
        <p className="mt-3 text-sm text-text-2">
          {company.factories.length === 0 ? '' : 'Factory not in the list? '}
          <button type="button" onClick={() => setAskingFor(company.companyId)} className={textButtonClass} data-ask-for-plant>
            Ask for {company.factories.length === 0 ? 'a factory' : 'it'} to be added
          </button>
        </p>
      )}
    </>
  );
}
