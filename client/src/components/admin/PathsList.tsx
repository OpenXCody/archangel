import { useState } from 'react';
import { Link } from 'react-router-dom';
import { reviewHref } from './PathReview';
import { cn } from '@/lib/utils';
import { useAdminPaths } from '../../lib/admin';
import { editPath } from '../../lib/records';
import { CardNote, LoadError, RowsSkeleton, SegmentedChoice, fieldClass, rowClass, rowHoverClass } from '../account/parts';
import { secondaryActionClass } from '../layout/Panel';
import Panel from './Panel';

const PATHS_SHOWN = 12;
type PathState = 'draft' | 'approved';
const PATH_STATES: readonly { value: PathState; label: string }[] = [
  { value: 'draft', label: 'Drafts' },
  { value: 'approved', label: 'Approved' },
];

/**
 * Career paths by state. A draft opens in the career's editor, where its
 * skills are read level by level, corrected, and approved; the approved ones
 * are listed too, so one approved by mistake can be found and returned.
 */
export default function PathsList() {
  const [state, setState] = useState<PathState>('draft');
  const paths = useAdminPaths(state);
  const [filter, setFilter] = useState('');
  const [showAll, setShowAll] = useState(false);
  const choose = (next: PathState) => {
    setState(next);
    setShowAll(false);
  };

  const wanted = filter.trim().toLowerCase();
  const matching = (paths.data ?? []).filter((path) => !wanted || path.title.toLowerCase().includes(wanted));
  const shown = showAll || wanted ? matching : matching.slice(0, PATHS_SHOWN);
  const total = paths.data?.length ?? 0;

  return (
    <Panel
      title="Career paths"
      description={
        state === 'draft'
          ? 'Drafts are written but not yet reviewed. Open one to read its skills by level, correct it and approve it.'
          : 'Paths a person has reviewed.'
      }
      data-paths-list={state}
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SegmentedChoice label="Paths shown" options={PATH_STATES} value={state} onChange={choose} className="grid-cols-2" optionClassName="px-4" />
        {total > PATHS_SHOWN && (
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by career"
            aria-label="Filter paths by career"
            className={cn(fieldClass, 'w-auto min-w-[9rem] flex-1 sm:max-w-xs')}
          />
        )}
        {paths.data && (
          <p className="text-xs tabular-nums text-text-3" data-path-count>
            {total.toLocaleString('en-US')}
          </p>
        )}
        {state === 'draft' && matching.length > 0 && (
          <Link to={reviewHref(matching[0].id)} className={cn(secondaryActionClass, 'ml-auto h-9 rounded-lg px-3 text-sm')} data-review-start>
            Review in turn
          </Link>
        )}
      </div>
      {paths.isPending ? (
        <RowsSkeleton rows={3} />
      ) : paths.isError ? (
        <LoadError error={paths.error} onRetry={() => void paths.refetch()} retrying={paths.isFetching} />
      ) : total === 0 ? (
        <CardNote>None yet.</CardNote>
      ) : matching.length === 0 ? (
        <CardNote>No match.</CardNote>
      ) : (
        <>
          <ul>
            {shown.map((path) => (
              <li key={path.id} className={rowClass} data-path-row={path.id}>
                <Link to={`${editPath('career', path.id)}#path`} className={cn(rowHoverClass, 'flex items-center justify-between gap-4 py-3')}>
                  <span className="min-w-0 break-words text-sm text-text-1">{path.title}</span>
                  <span className="shrink-0 text-xs tabular-nums text-text-3">
                    {path.skillCount} {path.skillCount === 1 ? 'skill' : 'skills'}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {!showAll && !wanted && matching.length > PATHS_SHOWN && (
            <button type="button" onClick={() => setShowAll(true)} className="mt-3 flex min-h-9 items-center text-sm font-medium text-text-1 underline">
              Show all {matching.length.toLocaleString('en-US')}
            </button>
          )}
        </>
      )}
    </Panel>
  );
}
