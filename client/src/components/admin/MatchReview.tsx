import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { cn, optionTileClass } from '@/lib/utils';
import { REVIEW_PAGE, distance, useDecideReview, useReviewQueue, type ReviewCandidate, type ReviewDecision, type ReviewItem, type ReviewPlant } from '../../lib/intake';
import { cityState } from '../../lib/places';
import { onGroupArrowKeys } from '../../lib/roving';
import { shownIndustry } from '@shared/industry';
import { CardNote, Dot, ErrorNote, LoadError, RowsSkeleton, busyButtonClass, cardClass, outlineButtonClass } from '../account/parts';
import Panel from './Panel';
import { useAdminNotice } from './AdminNotice';

/** The facts a source fills, in the words the pages use for them. */
export const FACT_WORD: Record<string, string> = {
  industry: 'industry',
  address: 'address',
  city: 'city',
  zip: 'ZIP code',
  coordinates: 'place on the map',
  headcount: 'people',
  products: 'what it makes',
  opened: 'year opened',
  status: 'status',
};

const labelClass = 'text-[11px] font-medium uppercase tracking-[0.08em] text-text-2';

/** One side of the comparison: the name, then the lines that tell one factory from another. */
export function PlantFacts({ plant, name }: { plant: ReviewPlant; name: React.ReactNode }) {
  const place = [plant.address, [cityState(plant.city, plant.state), plant.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const industry = plant.industry ? shownIndustry(plant.industry) ?? plant.industry : null;
  return (
    <>
      <p className="break-words text-sm text-text-1">{name}</p>
      {plant.company && <p className="break-words text-sm text-text-2">{plant.company}</p>}
      {place && <p className="mt-1 break-words text-xs text-text-3">{place}</p>}
      {(industry || plant.people !== null) && (
        <p className="break-words text-xs text-text-3">
          {industry}
          {industry && plant.people !== null && <Dot />}
          {plant.people !== null && `${plant.people.toLocaleString('en-US')} people`}
        </p>
      )}
    </>
  );
}

/** The rule that found a candidate, as a person would say it. */
const FOUND_BY: Record<string, string> = {
  'same name': 'The same name',
  'shared word': 'A word of the name in common',
  near: 'Close by',
  'near, unrelated name': 'Close by, under an unrelated name',
};

/** How a candidate was found, and how far it is from where the source puts the record. */
function found(candidate: ReviewCandidate): string {
  const rule = FOUND_BY[candidate.rule] ?? candidate.rule.charAt(0).toUpperCase() + candidate.rule.slice(1);
  return candidate.metres === null ? rule : `${rule}, ${distance(candidate.metres)} away`;
}

function MatchRow({ item, next }: { item: ReviewItem; next: ReviewItem | undefined }) {
  const decide = useDecideReview();
  const notice = useAdminNotice();
  const [chosen, setChosen] = useState(item.candidates[0]?.id ?? '');
  const candidate = item.candidates.find((option) => option.id === chosen) ?? item.candidates[0];
  const recordName = item.record.name ?? item.sourceId;
  const doing = (decision: ReviewDecision) => decide.isPending && decide.variables?.decision === decision;

  const act = (decision: ReviewDecision) => {
    if (decide.isPending || (decision === 'same' && !candidate)) return;
    decide.mutate(
      { id: item.id, decision, plantId: decision === 'same' ? candidate?.id : undefined },
      {
        onSuccess: (outcome) => {
          const said =
            decision === 'skip'
              ? `Skipped ${recordName}. It is still waiting.`
              : outcome.status === 'same'
                ? `${recordName} is ${outcome.plant?.name ?? 'that factory'}.${outcome.filled.length > 0 ? ` Filled: ${outcome.filled.map((fact) => FACT_WORD[fact] ?? fact).join(', ')}.` : ''}`
                : outcome.added
                  ? `Added ${outcome.plant?.name ?? recordName} as a new factory.`
                  : `Kept ${recordName} apart.`;
          // The row leaves, or goes to the end: focus goes to the one that takes its place.
          notice.say(said, { focus: next ? `[data-match="${next.id}"] button` : undefined });
        },
      }
    );
  };

  return (
    <li className={cardClass} data-match={item.id} data-match-record={recordName}>
      <p className="break-words text-xs text-text-3" data-match-reason>
        {item.sourceName}
        <Dot />
        <span className="text-text-1">{item.reason.charAt(0).toUpperCase() + item.reason.slice(1)}</span>
      </p>
      <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
        <div className="min-w-0" data-match-theirs>
          <p className={cn(labelClass, 'mb-1.5')}>The source says</p>
          <PlantFacts
            plant={item.record}
            name={
              item.sourceUrl ? (
                <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">
                  {recordName}
                </a>
              ) : (
                recordName
              )
            }
          />
        </div>
        <div className="min-w-0" data-match-ours>
          <p className={cn(labelClass, 'mb-1.5')}>{item.candidates.length > 1 ? 'Our factories' : 'Our factory'}</p>
          {item.candidates.length === 0 ? (
            <p className="text-sm text-text-2">The factory it might have been is no longer there.</p>
          ) : item.candidates.length === 1 ? (
            <div>
              <PlantFacts plant={item.candidates[0]} name={<PlantLink candidate={item.candidates[0]} />} />
              <p className="mt-1 text-xs text-text-1">{found(item.candidates[0])}</p>
            </div>
          ) : (
            <div
              role="radiogroup"
              aria-label={`Which factory ${recordName} is`}
              className="space-y-2"
              onKeyDown={(event) => onGroupArrowKeys(event, item.candidates.map((option) => option.id), chosen, setChosen)}
            >
              {item.candidates.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={option.id === chosen}
                  tabIndex={option.id === chosen ? 0 : -1}
                  onClick={() => setChosen(option.id)}
                  className={cn(
                    'block w-full px-3 py-2',
                    optionTileClass(option.id === chosen)
                  )}
                >
                  <PlantFacts plant={option} name={option.name} />
                  <p className={cn('mt-1 text-xs', option.id === chosen ? 'text-text-1' : 'text-text-2')}>{found(option)}</p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          aria-busy={doing('same')}
          aria-disabled={decide.isPending || !candidate}
          onClick={() => act('same')}
          aria-label={candidate ? `${recordName} is the same factory as ${candidate.name}` : 'Same'}
          className={cn('h-10 px-4 sm:h-9', busyButtonClass)}
        >
          {doing('same') && <Loader2 className="animate-spin" />}
          Same
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-busy={doing('different')}
          aria-disabled={decide.isPending}
          onClick={() => act('different')}
          aria-label={`${recordName} is a different factory`}
          className={cn('h-10 px-4 sm:h-9', outlineButtonClass, busyButtonClass)}
        >
          {doing('different') && <Loader2 className="animate-spin" />}
          Different
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-busy={doing('skip')}
          aria-disabled={decide.isPending}
          onClick={() => act('skip')}
          aria-label={`Skip ${recordName} for now`}
          className={cn('h-10 px-4 sm:h-9', outlineButtonClass, busyButtonClass)}
        >
          {doing('skip') && <Loader2 className="animate-spin" />}
          Skip
        </Button>
        <p className="min-w-0 basis-full text-xs text-text-3 sm:ml-2 sm:basis-auto">
          {item.ifDifferent === 'add' ? 'Different adds it as a new factory.' : 'Different keeps it out: this source adds no factories.'}
        </p>
      </div>
      <ErrorNote error={decide.error} className="mt-2" />
    </li>
  );
}

function PlantLink({ candidate }: { candidate: ReviewCandidate }) {
  return (
    <Link to={`/factories/${candidate.id}`} className="hover:underline">
      {candidate.name}
    </Link>
  );
}

/**
 * Matches waiting for a person: a source's record that may be one of our
 * factories, set beside the factory, with how far apart they are and why the run
 * was not sure. Same ties the record to the factory: the source's id is kept
 * against it and the record's facts fill what the factory lacks. Different
 * keeps them apart for good. Skip leaves it for later, after the rest.
 * Drawn only when something waits, unless `always`: Review's own list says when none does.
 */
export default function MatchReview({ always = false }: { always?: boolean } = {}) {
  const queue = useReviewQueue();
  if (queue.isPending) return always ? <RowsSkeleton rows={2} /> : null;
  if (queue.isError) {
    return (
      <Panel title="Uncertain matches">
        <LoadError error={queue.error} onRetry={() => void queue.refetch()} retrying={queue.isFetching} />
      </Panel>
    );
  }
  const { items, total } = queue.data;
  if (total === 0) {
    return always ? (
      <Panel title="Uncertain matches">
        <CardNote>None waiting.</CardNote>
      </Panel>
    ) : null;
  }
  return (
    <Panel
      title="Uncertain matches"
      description="A source's record that may be one of our factories. Same keeps the source's id against the factory and fills what the factory lacks."
    >
      <div id="matches" className="scroll-mt-24">
        {items.length === 0 ? (
          <RowsSkeleton rows={1} />
        ) : (
          <ul className="space-y-3" data-matches>
            {items.map((item, index) => (
              // A new key once it is skipped, so the row that comes back at the end starts fresh.
              <MatchRow key={`${item.id}:${item.skipped}`} item={item} next={items[index + 1]} />
            ))}
          </ul>
        )}
        {total > items.length && (
          <p className="mt-3 text-xs tabular-nums text-text-3" data-matches-more>
            The first {Math.min(REVIEW_PAGE, items.length)} of {total.toLocaleString('en-US')}. The next come up as these are decided.
          </p>
        )}
      </div>
    </Panel>
  );
}
