import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from '@/components/ui/icons';
import { cn, focusRing } from '@/lib/utils';
import { DetailSection } from './Page';
import type { TagRef } from '@shared/tags';
import { madeTitle, saidToMake, type NewIndustry } from '@shared/newIndustries';

/*
 * The parts of a record's heading card and its last card:
 *
 * - `StatusPill`: a factory's status, short, in its own colour with its word: Active, Construction, Inactive.
 * - `Figures`: what people come to the page for, as one row of at most three figures at the foot of the heading
 *   card (People, Open jobs, Careers). A figure that is not known, or is nought, is left out, never shown as 0.
 * - `DetailsSection`: the record's details (address, the year it opened, its industry) as label and value rows,
 *   the page's last card. A detail is something a person looks up, not why they came.
 */

export type Status = 'operating' | 'under construction' | 'inactive' | string | null | undefined;

const STATUS: Record<string, { word: string; tone: string }> = {
  operating: { word: 'Active', tone: 'bg-ok/[0.14] text-ok' },
  'under construction': { word: 'Construction', tone: 'bg-warn/[0.15] text-warn' },
  inactive: { word: 'Inactive', tone: 'bg-bad/[0.15] text-bad' },
  closed: { word: 'Inactive', tone: 'bg-bad/[0.15] text-bad' },
};

export function StatusPill({ status, className }: { status: Status; className?: string }) {
  const known = status ? STATUS[status] : undefined;
  if (!known) return null;
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full py-1 pl-2 pr-2.5 text-[13px] font-medium leading-none', known.tone, className)} data-status={status ?? ''}>
      <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-current" />
      {known.word}
    </span>
  );
}

export interface Figure {
  /** The figure, as it is said: "16,506", "2026". */
  value: ReactNode;
  label: string;
  /** Where the figure leads: a part of the page (#jobs) or another page. */
  to?: string;
}

/** At most three figures, side by side under a hairline, at the foot of the heading card. */
export function Figures({
  figures,
  facts = [],
  className,
}: {
  figures: (Figure | null | false | undefined)[];
  /** Facts said in words (what it makes, its address), each a full row under the figures, its label beneath it. */
  facts?: [string, ReactNode][];
  className?: string;
}) {
  const shown = figures.filter((figure): figure is Figure => Boolean(figure)).slice(0, 3);
  const said = facts.filter(([, value]) => value !== null && value !== undefined && value !== '' && value !== false);
  if (shown.length === 0 && said.length === 0) return null;
  return (
    <div className={cn('-mx-4 -mb-4 mt-4 border-t border-line sm:-mx-5 sm:-mb-5', className)} data-figures>
      {shown.length > 0 && (
    <div className={cn('grid', shown.length === 1 ? 'grid-cols-1' : shown.length === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
      {shown.map((figure, index) => {
        const body = (
          <>
            <span className="block text-[22px] font-medium leading-7 tabular-nums text-text-1">{figure.value}</span>
            <span className="mt-0.5 flex items-center gap-1 text-[13px] leading-4 text-text-3">
              {figure.label}
              {figure.to && <ChevronRight aria-hidden="true" className="h-3 w-3" />}
            </span>
          </>
        );
        const cell = cn('min-w-0 px-4 py-3 sm:px-5', index > 0 && 'border-l border-line');
        if (!figure.to) return <div key={figure.label} className={cell}>{body}</div>;
        const link = cn(cell, 'transition-colors hover:bg-surface-hover focus-visible:-outline-offset-2', focusRing);
        return figure.to.startsWith('#') ? (
          <a key={figure.label} href={figure.to} className={link}>
            {body}
          </a>
        ) : (
          <Link key={figure.label} to={figure.to} className={link}>
            {body}
          </Link>
        );
      })}
    </div>
      )}
      {said.map(([label, value], index) => (
        <div key={label} className={cn('min-w-0 px-4 py-3 sm:px-5', (index > 0 || shown.length > 0) && 'border-t border-line')} data-fact={label.toLowerCase()}>
          <div className="break-words text-base leading-snug text-text-1">{value}</div>
          <div className="mt-0.5 text-[13px] leading-4 text-text-3">{label}</div>
        </div>
      ))}
    </div>
  );
}

/** "16,506", or null for a figure that is not known or is nought. */
export function figureOf(value: number | null | undefined): string | null {
  return typeof value === 'number' && value > 0 ? value.toLocaleString('en-US') : null;
}

/** The record's details as label and value rows: the page's last card. Rows with no value are left out. */
export function DetailsSection({ rows, children }: { rows: [string, ReactNode][]; children?: ReactNode }) {
  const shown = rows.filter(([, value]) => value !== null && value !== undefined && value !== '' && value !== false);
  if (shown.length === 0 && !children) return null;
  return (
    <DetailSection id="details" title="Details">
      <dl className="-my-3">
        {shown.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 border-t border-line py-3 text-[15px] first:border-t-0">
            <dt className="shrink-0 text-text-3">{label}</dt>
            <dd className="min-w-0 break-words text-right text-text-1">{value}</dd>
          </div>
        ))}
      </dl>
      {children && <div className={cn('text-sm text-text-2 empty:hidden', shown.length > 0 && '-mx-4 mt-3 border-t border-line px-4 pt-3')}>{children}</div>}
    </DetailSection>
  );
}

/**
 * What a record makes, as chips. Where its company carries new industries (`labels`: given by hand, two at most)
 * the chips are those, each opening the Companies list narrowed to it, in place of the tags. Otherwise its tags,
 * three at most, each opening the map narrowed to it. Never both, and one chip for either (`saidToMake`).
 */
export function TagChips({ tags, labels, className }: { tags: TagRef[]; labels?: readonly NewIndustry[] | null; className?: string }) {
  const shown = saidToMake(labels, tags).slice(0, 3);
  if (shown.length === 0) return null;
  return (
    <ul className={cn('mt-3 flex flex-wrap gap-1.5', className)} data-tags>
      {shown.map((made) => (
        <li key={made.label ? `new/${made.label.slug}` : `${made.tag.tag}/${made.tag.sub ?? ''}`}>
          <Link
            to={made.to}
            title={madeTitle(made)}
            className={cn('inline-flex min-h-8 items-center rounded-lg bg-surface-hover px-2.5 text-sm text-text-1 [@media(pointer:coarse)]:min-h-10', focusRing)}
            {...(made.label ? { 'data-new-industry': made.label.slug } : { 'data-tag': made.tag.tag })}
          >
            {made.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}
