import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { SearchX } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { cn, labelClass } from '@/lib/utils';
import type { AccountUser } from '../lib/account';
import { useQuery } from '@tanstack/react-query';
import { useEmployer } from '../lib/employer';
import { recordQuery } from '../lib/queries';
import { useJob, type JobDetailResponse } from '../lib/jobs';
import { ApiError } from '../lib/http';
import { useCompanyRequests } from '../lib/employerCompanies';
import { useViewer } from '../lib/viewer';
import { companyAt, readCompanyView, yourCompanyHref } from '../lib/yourCompany';
import JobForm, { type JobFormCompany } from '../components/jobs/JobForm';
import VersionEditor, { type RoleSubject } from '../components/versions/VersionEditor';
import { AccountGate, LoadError, PageLoading, RowsSkeleton } from '../components/account/parts';
import { DetailSection, EmptyState, PageContainer, PageHeader } from '../components/layout/Page';
import { CompanyAccess, CompanySearch, DeclinedRequests, HiringSwitch, PendingRequests } from '../components/workspace/Access';
import CompanyHeading, { companyInAddress } from '../components/workspace/CompanyHeading';
import FactoriesView from '../components/workspace/FactoriesView';
import { SupplyView, TalentView } from '../components/workspace/AroundViews';
import JobsView, { PostJob } from '../components/workspace/JobsView';
import RolesView from '../components/workspace/RolesView';
import { jobPath } from '@shared/jobs';

export default function Employer() {
  return <AccountGate>{(account) => <EmployerPage user={account.user} />}</AccountGate>;
}

/**
 * "Your company": the workspace of a person here to hire. It is about one
 * company at a time (`?company=<id or slug>`; without it, the person's first)
 * and has three views of it, each at its own address: Jobs (the page as it
 * opens), Roles (`?view=roles`) and Factories (`?view=factories`). A person
 * with no company yet is given the finder as the page.
 *
 * The job form takes the page over when asked for in the address: `?post=1`
 * for a new job, `?copy=<job>` for another like an existing one, `?edit=<job>`
 * to change one. `&from=job` says the form was opened from the job's own page.
 * `?company=<id>&career=<id>` is the editor of that company's role for the
 * career, and `?company=<id>&role=<id>` the editor of one of its own roles.
 */
function EmployerPage({ user }: { user: AccountUser }) {
  const [params] = useSearchParams();
  const versionCompany = params.get('company');
  const versionCareer = params.get('career');
  const ownRole = params.get('role');
  if (versionCompany && versionCareer) return <VersionEditorPage key={`${versionCompany}:${versionCareer}`} user={user} companyId={versionCompany} subject={{ career: versionCareer }} />;
  if (versionCompany && ownRole) return <VersionEditorPage key={`${versionCompany}:role:${ownRole}`} user={user} companyId={versionCompany} subject={{ role: ownRole }} />;
  const editId = params.get('edit');
  const copyId = params.get('copy');
  const sourceId = editId ?? copyId;
  if (sourceId) {
    return <JobFormPage key={sourceId} mode={editId ? 'edit' : 'copy'} jobId={sourceId} fromJob={params.get('from') === 'job'} />;
  }
  return <EmployerHome user={user} posting={params.has('post')} />;
}

/** The page has one name, here as in the header, the menu and the links back to it. */
function useYourCompanyTitle(key?: unknown) {
  useEffect(() => {
    // After the layout has named the page, which it does on arrival.
    const timer = window.setTimeout(() => {
      document.title = 'Your company · Archangel';
    }, 0);
    return () => window.clearTimeout(timer);
  }, [key]);
}

function EmployerHome({ user, posting }: { user: AccountUser; posting: boolean }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const employer = useEmployer();
  const asked = useCompanyRequests();
  const companies = employer.data ?? [];
  const active = companies.filter((company) => company.status === 'active');
  const pending = companies.filter((company) => company.status === 'requested');
  const declined = companies.filter((company) => company.status === 'declined');
  // Companies and factories the person asked to have added.
  const requests = asked.data ?? [];
  const waiting = requests.filter((request) => request.status === 'requested');
  const refused = requests.filter((request) => request.status === 'declined');
  const viewer = useViewer();

  // The company the page is about: the one the address names, else the person's first.
  const named = params.get('company');
  const chosen = companyAt(active, named);
  const company = chosen ?? active[0] ?? null;
  const viewNamed = params.get('view');
  const view = readCompanyView(viewNamed);
  useYourCompanyTitle(`${posting}:${view}:${company?.companyId ?? ''}`);

  // What the address names that is not there is cleaned from it: a company that is not the person's, a view that
  // is none (Jobs is the page as it opens, and is not written).
  const loaded = !employer.isPending && !employer.isError;
  const strayCompany = loaded && named !== null && !chosen;
  const strayView = viewNamed !== null && (loaded ? !company || viewNamed !== view || view === 'jobs' || posting : viewNamed !== view);
  useEffect(() => {
    if (!strayCompany && !strayView) return;
    const next = new URLSearchParams(params);
    if (strayCompany) next.delete('company');
    if (strayView) next.delete('view');
    const query = next.toString();
    navigate(query ? `/employer?${query}` : '/employer', { replace: true });
  }, [strayCompany, strayView, params, navigate]);

  const home = yourCompanyHref({ company: company ? companyInAddress(company, active) : null });

  if (posting && active.length > 0) {
    return (
      <PageContainer size="narrow">
        <PageHeader backTo={{ to: home, label: 'Your company' }} title="Post a job" description="Listed at once. Open for 60 days." />
        <PostJob user={user} companies={active} start={chosen?.companyId} onCancel={() => navigate(home)} />
      </PageContainer>
    );
  }

  // Reached by its address from an account that is for finding a career: the page works, and says how to keep it.
  const hiringSwitch = viewer.seeker && !viewer.viewingAs && <HiringSwitch />;
  const requestCards = (
    <>
      {(pending.length > 0 || waiting.length > 0) && <PendingRequests user={user} companies={pending} requests={waiting} />}
      {(declined.length > 0 || refused.length > 0) && <DeclinedRequests companies={declined} requests={refused} />}
    </>
  );
  // For someone here to hire, the header's jobs item is this page: the open list is one link away.
  const allJobs = viewer.employer && (
    <p className="mt-6 px-1 text-sm text-text-2" data-all-jobs>
      <Link to="/jobs" className="underline hover:text-text-1">
        All open jobs
      </Link>
    </p>
  );

  // The workspace: one company, its three views, and under them who has access.
  if (company) {
    return (
      <PageContainer>
        <CompanyHeading company={company} companies={active} view={view} />
        <div className="mt-4 sm:mt-5" data-company-view={view}>
          {hiringSwitch}
          {view === 'roles' ? (
            <RolesView key={company.companyId} company={company} />
          ) : view === 'factories' ? (
            <FactoriesView key={company.companyId} company={company} />
          ) : view === 'talent' ? (
            <TalentView key={company.companyId} company={company} />
          ) : view === 'supply' ? (
            <SupplyView key={company.companyId} company={company} />
          ) : (
            <JobsView key={company.companyId} user={user} company={company} postHref={yourCompanyHref({ company: companyInAddress(company, active), post: true })} />
          )}
        </div>
        <div className="mt-8" data-company-access-cards>
          {requestCards}
          <CompanyAccess companies={active} memberships={companies} instant={user.isAdmin} />
        </div>
        {allJobs}
      </PageContainer>
    );
  }

  // Not known yet whose company it is: the page's name, and room for what follows, at the workspace's own width.
  if (employer.isPending) {
    return (
      <PageContainer>
        <p className={cn(labelClass, 'mb-1.5')}>Your company</p>
        <RowsSkeleton rows={3} className="mt-6" />
      </PageContainer>
    );
  }

  // No company yet: the finder is the page.
  return (
    <PageContainer size="narrow">
      <PageHeader title="Your company" description="Post jobs at a company's factories and review applicants." />
      {hiringSwitch}
      {employer.isError ? (
        <LoadError error={employer.error} onRetry={() => void employer.refetch()} retrying={employer.isFetching} />
      ) : (
        <>
          {requestCards}
          <DetailSection
            title="Company"
            description={
              viewer.viewingAs === 'employer'
                ? "Join a company to see its employer's page. Admins join at once."
                : user.isAdmin
                  ? 'Admins join at once.'
                  : 'Find your company and request access. An admin approves each request.'
            }
          >
            <CompanySearch memberships={companies} instant={user.isAdmin} />
          </DetailSection>
          {allJobs}
        </>
      )}
    </PageContainer>
  );
}

// ---------------------------------------------------------------------------
// A company's role, as a page
// ---------------------------------------------------------------------------

/**
 * The editor of one company's role for one career (its version of the
 * career). For the company's own people and for an admin; to anyone else it
 * is not theirs, said plainly. (The server refuses their saves whatever is
 * drawn here.)
 */
function VersionEditorPage({ user, companyId, subject }: { user: AccountUser; companyId: string; subject: RoleSubject }) {
  const employer = useEmployer();
  useYourCompanyTitle();
  const inYours = (employer.data ?? []).some((company) => company.companyId === companyId);
  const publicFactories = useQuery({
    ...recordQuery('companies', companyId),
    enabled: !employer.isPending && !inYours,
    select: (company) => (company.factories ?? []).map((factory) => ({ id: factory.id, name: factory.name, city: factory.city ?? null, state: factory.state ?? null })),
  });
  if (employer.isPending) return <PageLoading label="Loading role" />;
  const member = (employer.data ?? []).some((company) => company.companyId === companyId && company.status === 'active');
  if (!member && !user.isAdmin) {
    return (
      <PageContainer size="narrow">
        <EmptyState
          icon={SearchX}
          title="This role is not yours to change"
          description="A company's roles are changed by the company's own people."
          action={
            <Button asChild className="h-10 rounded-lg">
              <Link to="/employer">Your company</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }
  // The company's factories, which a role is placed at: Your company's own read, or for an admin who is not one of its
  // people, the company's public record.
  const factories = (employer.data ?? []).find((company) => company.companyId === companyId)?.factories ?? publicFactories.data ?? [];
  return <VersionEditor companyId={companyId} subject={subject} factories={factories} />;
}

// ---------------------------------------------------------------------------
// The job form as a page: edit a job, or post another like it
// ---------------------------------------------------------------------------

function JobFormPage({ mode, jobId, fromJob }: { mode: 'edit' | 'copy'; jobId: string; fromJob: boolean }) {
  const navigate = useNavigate();
  const job = useJob(jobId);
  const employer = useEmployer();
  // The form starts from the job as it was when the page opened. A refetch
  // while the person is typing must not start it again.
  const [source, setSource] = useState<JobDetailResponse | null>(null);
  useEffect(() => {
    if (job.data) setSource((current) => current ?? job.data);
  }, [job.data]);

  const back = fromJob ? { to: job.data ? jobPath(job.data.job) : `/jobs/${jobId}`, label: 'Job' } : { to: '/employer', label: 'Your company' };

  if (job.isError || (job.data && !job.data.canManage)) {
    const gone = !job.isError || (job.error instanceof ApiError && (job.error.status === 404 || job.error.status === 400));
    return (
      <PageContainer size="narrow">
        {gone ? (
          <EmptyState
            icon={SearchX}
            title="This job is not available"
            description="It may have been deleted, or it belongs to another company."
            action={
              <Button asChild className="h-10 rounded-lg">
                <Link to="/employer">Your company</Link>
              </Button>
            }
          />
        ) : (
          <LoadError error={job.error} onRetry={() => void job.refetch()} retrying={job.isFetching} />
        )}
      </PageContainer>
    );
  }
  // A copy needs the company's factories; an edit keeps the job's own.
  if (!source || (mode === 'copy' && employer.isPending)) return <PageLoading label="Loading job" />;

  const { job: from } = source;
  const membership = (employer.data ?? []).find((company) => company.companyId === from.companyId && company.status === 'active');
  // An admin can manage a job without belonging to its company: the copy then stays at the same factory.
  const company: JobFormCompany = membership ?? {
    companyId: from.companyId,
    companyName: from.companyName,
    factories: [{ id: from.factoryId, companyId: from.companyId, name: from.factoryName, city: from.city, state: from.state }],
  };

  return (
    <PageContainer size="narrow">
      <PageHeader
        backTo={back}
        eyebrow={mode === 'edit' ? `Job #${from.serial}` : undefined}
        title={mode === 'edit' ? 'Edit job' : 'Post a job'}
        description={
          mode === 'edit'
            ? 'Changes show on the listing at once.'
            : `Copied from job #${from.serial}, ${from.title}. Posted as a new job, open for 60 days.`
        }
      />
      <div>
        <JobForm company={company} mode={mode} source={source} onCancel={() => navigate(back.to)} />
      </div>
    </PageContainer>
  );
}
