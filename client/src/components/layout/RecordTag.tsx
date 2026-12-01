import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from '@/components/ui/icons';
import { formatCompanyName, formatFactoryName } from '@shared/displayName';
import { factoryNameBesideCompany } from '@shared/factoryName';
import { cn, focusRing } from '@/lib/utils';
import { cityState } from '../../lib/places';
import CompanyLogo from '../CompanyLogo';

/*
 * A record named in a page's heading block, as a tag that opens it: the
 * company a job or a factory belongs to, the factory a job is at, the career
 * it is for. One shape wherever a heading says whose or where: a hairline
 * edge, an 8px corner, no fill; the name in full ink, at most a few quiet
 * words after it. 44px tall under a finger, 36px under a pointer.
 *
 * The kind of record is said to a screen reader ("Company: Caterpillar"); on
 * screen a company is told by its mark, a factory by its place.
 */

interface RecordTagProps {
  to: string;
  /** What kind of record it is, for a screen reader: "Company", "Factory", "Career". */
  kind: string;
  /** A company's mark. */
  lead?: ReactNode;
  name: ReactNode;
  /** A few quiet words after the name: a factory's "City, ST". */
  detail?: ReactNode;
  /** Drawn after the name: the chevron of a tag that is a page's one way to another record (a job's career). */
  trail?: ReactNode;
  className?: string;
}

export function RecordTag({ to, kind, lead, name, detail, trail, className, ...rest }: RecordTagProps & Record<`data-${string}`, string | undefined>) {
  return (
    <li className="min-w-0 max-w-full">
      <Link
        to={to}
        className={cn(
          'inline-flex min-h-10 max-w-full items-center gap-2 rounded-xl border border-line-strong py-1 text-sm leading-snug text-text-1 transition-colors hover:bg-surface-hover [@media(pointer:coarse)]:min-h-11',
          lead ? 'pl-1.5 pr-2.5' : 'px-3',
          focusRing,
          className
        )}
        data-record-tag={kind.toLowerCase()}
        {...rest}
      >
        {lead}
        <span className="min-w-0 break-words">
          <span className="sr-only">{kind}: </span>
          {name}
          {detail && <span className="text-text-3"> · {detail}</span>}
        </span>
        {trail}
      </Link>
    </li>
  );
}

/** The tags of a heading block, in a row that wraps. */
export function RecordTags({ children, className, ...rest }: { children: ReactNode; className?: string } & Record<`data-${string}`, string | undefined>) {
  return (
    <ul className={cn('mt-3 flex flex-wrap gap-2', className)} data-record-tags {...rest}>
      {children}
    </ul>
  );
}

/** A company, by its mark and name. */
export function CompanyTag({ company, className, ...rest }: { company: { id: string; slug?: string | null; name: string; domain?: string | null }; className?: string } & Record<`data-${string}`, string | undefined>) {
  const name = formatCompanyName(company.name);
  return (
    <RecordTag
      to={`/companies/${company.slug ?? company.id}`}
      kind="Company"
      lead={<CompanyLogo name={name} domain={company.domain} size={26} />}
      name={name}
      trail={<ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-text-3" />}
      className={className}
      {...rest}
    />
  );
}

/**
 * A factory, by its name and "City, ST". `beside` is the company whose tag stands before this one (a job's page):
 * the factory is then named without the company a second time ("Des Moines Works · Ankeny, IA"), and by its place
 * alone where its name says nothing more than the company and the town ("Bastrop, TX").
 */
export function FactoryTag({ factory, beside, className, trail }: { factory: { id: string; name: string; city?: string | null; state?: string | null }; beside?: string | null; className?: string; trail?: ReactNode }) {
  const place = cityState(factory.city, factory.state);
  const name = beside ? factoryNameBesideCompany(factory, beside) : formatFactoryName(factory.name);
  // A factory named for its town alone says the town once.
  const said = name && name.toLowerCase() !== place.toLowerCase() ? name : null;
  return (
    <RecordTag
      to={`/factories/${factory.id}`}
      kind="Factory"
      // With no town on record there is only the name to go by.
      name={said ?? (factory.city?.trim() ? place : formatFactoryName(factory.name))}
      detail={said && place ? place : undefined}
      className={className}
      trail={trail}
    />
  );
}

/** A career, by its title; `to` where the tag leads to a company's version of it. */
export function CareerTag({ career, to, goes, ...rest }: { career: { id: string; title: string }; to?: string; goes?: boolean } & Record<`data-${string}`, string | undefined>) {
  return <RecordTag to={to ?? `/occupations/${career.id}`} kind="Career" name={career.title} trail={goes ? <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-text-2" /> : undefined} {...rest} />;
}
