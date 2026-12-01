import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { formatFactoryName } from '@shared/displayName';
import { Loader2 } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { AdminCompany } from '../../lib/admin';
import { useAdminCompanyRequests, useAnswerCompanyRequest, type AdminCompanyRequest } from '../../lib/employerCompanies';
import { ErrorNote, busyButtonClass, outlineButtonClass, rowClass, Dot } from '../account/parts';
import { formatOnDay } from '../../lib/dates';
import Panel from './Panel';
import CompanyPicker from './CompanyPicker';
import PlantPicker from '../jobs/PlantPicker';
import { recordQuery } from '../../lib/queries';
import type { EmployerFactory } from '../../lib/employer';
import { useAdminNotice } from './AdminNotice';

/**
 * Requests to add what is not in the data: a company (from someone who could
 * not find theirs on the employer page), or a factory of a company (from one of
 * its members). Shown on the Access tab under the requests to join, and only
 * when there is one.
 *
 * A company is added under Add (with its first factory), then chosen here:
 * that gives the person access to it. A factory is added under Add, then
 * chosen here from the company's factories and the request marked added: the
 * email names that factory and links its page. Either can be declined. The
 * person is told by email.
 */
export default function CompanyRequests() {
  const requests = useAdminCompanyRequests();
  if (!requests.data || requests.data.length === 0) return null;
  return (
    <Panel
      title="Companies and factories to add"
      description={
        <>
          Asked for by people who could not find them. Add the record under{' '}
          <Link to="/admin/add" className="font-medium text-text-1 underline hover:no-underline">
            Add
          </Link>
          , then answer the request here.
        </>
      }
    >
      <ul data-company-requests>
        {requests.data.map((request) => (
          <RequestRow key={request.id} request={request} />
        ))}
      </ul>
    </Panel>
  );
}

function RequestRow({ request }: { request: AdminCompanyRequest }) {
  const answer = useAnswerCompanyRequest();
  const notice = useAdminNotice();
  const [company, setCompany] = useState<AdminCompany | null>(null);
  const [factoryId, setFactoryId] = useState('');
  const plant = request.companyId !== null;
  const pickerId = `company-request-${request.id}`;
  const doing = (decision: 'add' | 'decline') => answer.isPending && answer.variables?.decision === decision;

  // A factory request is answered with the factory that was added: one of the company's, those in the town asked for first.
  const record = useQuery({ ...recordQuery('companies', request.companyId), enabled: plant });
  const town = request.place.split(',')[0]?.trim().toLowerCase() ?? '';
  const factories: EmployerFactory[] = useMemo(
    () =>
      (record.data?.factories ?? [])
        .map((factory) => ({ id: factory.id, companyId: request.companyId ?? '', name: formatFactoryName(factory.name), city: factory.city ?? null, state: factory.state }))
        .sort((a, b) => Number((b.city ?? '').toLowerCase() === town) - Number((a.city ?? '').toLowerCase() === town)),
    [record.data, request.companyId, town]
  );
  const chosen = factories.find((factory) => factory.id === factoryId);

  const add = () => {
    if (answer.isPending || (!plant && !company) || (plant && !factoryId)) return;
    answer.mutate(
      { id: request.id, decision: 'add', companyId: company?.id, factoryId: plant ? factoryId : undefined },
      {
        onSuccess: (outcome) => {
          if (outcome.factory) {
            notice.say(`Marked added: ${formatFactoryName(outcome.factory.name)}. ${request.userName} is told.`, {
              links: [{ label: 'Factory page', to: outcome.factory.path }],
            });
          }
        },
      }
    );
  };

  return (
    <li className={cn(rowClass, 'space-y-3 py-4')} data-company-request-email={request.userEmail}>
      <div className="min-w-0">
        <p className="break-words text-sm text-text-1">
          {plant ? (
            <>
              Factory for{' '}
              <Link to={`/companies/${request.companyId}`} className="hover:underline">
                {request.companyName ?? request.name}
              </Link>
            </>
          ) : (
            request.name
          )}
        </p>
        <p className="mt-0.5 break-words text-sm text-text-2">
          {request.place}
          {request.website && (
            <>
              <Dot />
              <a href={`https://${request.website}`} target="_blank" rel="noopener noreferrer" className="underline hover:no-underline">
                {request.website}
              </a>
            </>
          )}
        </p>
        <p className="mt-1 break-words text-xs text-text-3">
          {request.userName}
          <Dot />
          <span className="break-all">{request.userEmail}</span>
          <Dot />
          Asked {formatOnDay(request.createdAt)}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {plant && (
          <div className="min-w-0 flex-1 basis-56">
            <label htmlFor={pickerId} className="sr-only">
              The factory that was added
            </label>
            <PlantPicker id={pickerId} factories={factories} value={factoryId} onChange={setFactoryId} />
          </div>
        )}
        {!plant && (
          <div className="min-w-0 flex-1 basis-56">
            <label htmlFor={pickerId} className="sr-only">
              The company, once it is in the data
            </label>
            <CompanyPicker id={pickerId} value={company} onChange={setCompany} disabled={answer.isPending} />
          </div>
        )}
        <Button
          type="button"
          size="sm"
          aria-busy={doing('add')}
          aria-disabled={answer.isPending || (!plant && !company) || (plant && !factoryId)}
          onClick={add}
          aria-label={
            plant
              ? chosen
                ? `Mark ${chosen.name} as the factory added for ${request.name}`
                : `Choose the factory added for ${request.name} first`
              : `Give ${request.userName} access to the chosen company`
          }
          className={cn('h-[42px] px-4', busyButtonClass)}
        >
          {doing('add') && <Loader2 className="animate-spin" />}
          {plant ? 'Mark added' : 'Give access'}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-busy={doing('decline')}
          aria-disabled={answer.isPending}
          onClick={() => {
            if (!answer.isPending) answer.mutate({ id: request.id, decision: 'decline' });
          }}
          aria-label={`Decline the request from ${request.userName}`}
          className={cn('h-[42px] px-4', outlineButtonClass, busyButtonClass)}
        >
          {doing('decline') && <Loader2 className="animate-spin" />}
          Decline
        </Button>
      </div>
      <ErrorNote error={answer.error} />
    </li>
  );
}
