import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { cn, labelClass } from '@/lib/utils';
import { useAdminPaths, type DraftPath } from '../../lib/admin';
import { recordQuery } from '../../lib/queries';
import { editPath, recordsApi, recordsChanged } from '../../lib/records';
import { LEVELS } from '../../lib/stages';
import { CardNote, ErrorNote, LoadError, RowsSkeleton, busyButtonClass, outlineButtonClass, textButtonClass } from '../account/parts';
import Panel from './Panel';
import { useAdminNotice } from './AdminNotice';

/** The reviewer's address for one career's draft path. */
export const reviewHref = (careerId: string) => `/admin/review?list=paths&career=${careerId}`;

/**
 * Draft career paths reviewed in turn (`/admin/review?list=paths&career=<id>`):
 * one career at a time, what it is and its skills under their three levels,
 * each with its group, and three ways on: Approve (the path as it stands),
 * Skip, and Correct it (the career's editor, at its path). The drafts are
 * taken in the order they were listed when the review began, so approving one
 * does not shift the rest; the next career is read before it is asked for.
 * Keys: A approves, J or → skips, K or ← goes back, E corrects.
 */
export default function PathReview({ careerId }: { careerId: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const notice = useAdminNotice();
  const drafts = useAdminPaths('draft');

  // The order the review began in, kept while the page is open.
  const order = useRef<DraftPath[] | null>(null);
  if (!order.current && drafts.data) order.current = drafts.data;
  const [approved, setApproved] = useState<string[]>([]);
  const list = order.current ?? [];
  const at = list.findIndex((row) => row.id === careerId);
  const left = list.filter((row) => !approved.includes(row.id));
  const after = (from: number, step: 1 | -1) => {
    for (let i = from + step; i >= 0 && i < list.length; i += step) if (!approved.includes(list[i].id)) return list[i];
    return null;
  };
  const next = at >= 0 ? after(at, 1) : (left[0] ?? null);
  const previous = at >= 0 ? after(at, -1) : null;

  const career = useQuery({ ...recordQuery('occupations', careerId), staleTime: 60_000 });
  useEffect(() => {
    if (next) void queryClient.prefetchQuery({ ...recordQuery('occupations', next.id), staleTime: 60_000 });
  }, [next, queryClient]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const go = (row: { id: string } | null) => {
    setError(null);
    navigate(row ? reviewHref(row.id) : '/admin/review?list=paths', { replace: true });
  };
  const title = career.data?.title ?? list[at]?.title ?? '';
  const isApproved = approved.includes(careerId);

  const approve = async () => {
    if (busy || isApproved || !career.data || career.data.skills.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await recordsApi.savePath(careerId, { skills: [], status: 'approved' });
      setApproved((was) => [...was, careerId]);
      recordsChanged(queryClient, 'career');
      const name = title;
      notice.say(`Approved the path for ${name}.`, {
        undo: () => {
          void recordsApi.savePath(careerId, { skills: [], status: 'draft' }).then(() => {
            setApproved((was) => was.filter((id) => id !== careerId));
            recordsChanged(queryClient, 'career');
            notice.say(`Returned the path for ${name} to draft.`, { links: [{ to: reviewHref(careerId), label: 'Review it' }] });
          });
        },
      });
      go(after(at, 1));
    } catch (failed) {
      setError(failed);
    } finally {
      setBusy(false);
    }
  };

  // Keys, while the keyboard is not in a field.
  const keys = useRef({ approve, skip: () => go(next), back: () => previous && go(previous), correct: () => navigate(`${editPath('career', careerId)}#path`) });
  keys.current = { approve, skip: () => go(next), back: () => previous && go(previous), correct: () => navigate(`${editPath('career', careerId)}#path`) };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.closest('input, textarea, select, [contenteditable="true"]') || target.closest('[role="dialog"], [role="alertdialog"]'))) return;
      const key = event.key.toLowerCase();
      if (key === 'a') void keys.current.approve();
      else if (key === 'j' || key === 'arrowright') keys.current.skip();
      else if (key === 'k' || key === 'arrowleft') keys.current.back();
      else if (key === 'e') keys.current.correct();
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const byLevel = useMemo(() => {
    const skills = career.data?.skills ?? [];
    return [...LEVELS.map(({ id, name }) => ({ key: String(id), name, skills: skills.filter((skill) => skill.level === id) })), { key: 'none', name: 'Not yet placed', skills: skills.filter((skill) => !skill.level) }].filter(
      (column) => column.skills.length > 0
    );
  }, [career.data]);

  const place = at >= 0 ? `${list.slice(0, at + 1).filter((row) => !approved.includes(row.id) || row.id === careerId).length} of ${left.length + (isApproved ? 1 : 0)}` : null;

  return (
    <Panel
      title="Review career paths in turn"
      description={
        <>
          {place && (
            <span className="tabular-nums" data-review-place>
              {place} drafts.{' '}
            </span>
          )}
          A approves, J skips, K goes back, E corrects.
        </>
      }
      data-path-review={careerId}
    >
      {drafts.isPending || career.isPending ? (
        <RowsSkeleton rows={4} />
      ) : career.isError ? (
        <LoadError error={career.error} onRetry={() => void career.refetch()} retrying={career.isFetching} />
      ) : !career.data ? (
        <CardNote>None yet.</CardNote>
      ) : (
        <div className="flex flex-col gap-5">
          <div>
            <p className={labelClass}>{career.data.kind ?? 'Career'}</p>
            <h3 className="mt-1 text-[22px] font-semibold leading-tight text-text-1" data-review-title>
              <Link to={`/occupations/${careerId}`} className="hover:underline">
                {title}
              </Link>
            </h3>
            {career.data.description && <p className="mt-2 max-w-3xl text-sm text-text-2">{career.data.description}</p>}
            <p className="mt-2 text-[13px] tabular-nums text-text-3">
              {career.data.skills.length} {career.data.skills.length === 1 ? 'skill' : 'skills'}
              {career.data.leadsTo && career.data.leadsTo.length > 0 ? ` · leads to ${career.data.leadsTo.map((other) => other.title).join(', ')}` : ''}
            </p>
          </div>

          {error !== null && <ErrorNote error={error} />}

          <div className="flex flex-wrap items-center gap-3 border-b border-line pb-4">
            {isApproved ? (
              <p className="text-sm text-text-2" data-review-approved>
                Approved.
              </p>
            ) : (
              <Button
                type="button"
                aria-disabled={busy || career.data.skills.length === 0}
                aria-busy={busy}
                aria-keyshortcuts="A"
                onClick={() => void approve()}
                className={cn('h-10', busyButtonClass)}
                data-review-approve
              >
                Approve
              </Button>
            )}
            <Button type="button" variant="outline" aria-disabled={!next} aria-keyshortcuts="J ArrowRight" onClick={() => next && go(next)} className={cn('h-10', outlineButtonClass)} data-review-skip>
              {next ? 'Skip' : 'Last draft'}
            </Button>
            <Link to={`${editPath('career', careerId)}#path`} aria-keyshortcuts="E" className={cn(textButtonClass, 'flex min-h-10 items-center')} data-review-correct>
              Correct it
            </Link>
            {previous && (
              <button type="button" aria-keyshortcuts="K ArrowLeft" onClick={() => go(previous)} className={cn(textButtonClass, 'ml-auto flex min-h-10 items-center')} data-review-back>
                Back to {previous.title}
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3" data-review-skills>
            {byLevel.map((column) => (
              <section key={column.key} aria-label={column.name} className="min-w-0">
                <h4 className="border-b border-line pb-1.5 text-[13px] font-medium text-text-3">
                  {column.name} <span className="tabular-nums">· {column.skills.length}</span>
                </h4>
                <ul>
                  {column.skills.map((skill) => (
                    <li key={skill.id} className="border-b border-line py-1 last:border-b-0" data-review-skill={skill.id}>
                      <Link to={`/skills/${skill.id}`} className="text-sm text-text-1 hover:underline">
                        {skill.name}
                      </Link>
                      {skill.group && <span className="text-[13px] text-text-3"> · {skill.group.name}</span>}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

        </div>
      )}
    </Panel>
  );
}
