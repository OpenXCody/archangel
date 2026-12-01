import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Merge Tailwind classes with conflict resolution (shadcn convention). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/**
 * The outline a link or button shows when the keyboard reaches it. Every
 * interactive element has it from the page's own rule (`:focus-visible` in
 * globals.css): this says the same thing where a component wants it written.
 */
export const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/*
 * Type (the hierarchy pass, step 5). A page title is 40px / 600, a section
 * heading 20px / 600, body and values 15px / 400 (`text-sm`) in full or
 * secondary ink, meta 13px / 400 (`text-xs`) in the quietest. Numbers are
 * tabular and a text link is underlined in its own ink, 1px, 3px below the
 * words: both are the page's rules (globals.css).
 */

/** A label: a field's name, the word above a page's name, a card's heading. 13px in meta ink, sentence case, no capitals. */
export const labelClass = 'text-[13px] font-normal leading-[18px] text-text-3';

/** A page's title. */
export const pageTitleClass = 'text-[28px] font-semibold leading-[1.15] text-text-1 sm:text-[32px]';

/** A section's heading, on the pages a person works in. */
export const sectionHeadingClass = 'text-[15px] font-medium leading-5 text-text-3';

/*
 * States (the hierarchy pass, step 4). A state is carried by ink, a mark or a
 * line, never by a darker grey fill.
 */

/** A segmented control's frame: a hairline around the choices. */
export const segmentedClass = 'rounded-xl bg-surface p-[3px] shadow-raise';

/** One choice of a segmented control: the chosen one is the inverse pair, the rest are secondary ink on nothing. */
export const segmentClass = (selected: boolean): string =>
  selected ? '[@media(pointer:coarse)]:min-h-10 rounded-[9px] bg-inverse-bg font-medium text-inverse-text' : '[@media(pointer:coarse)]:min-h-10 rounded-[9px] text-text-2 hover:text-text-1';

/**
 * An option tile (Appearance, This account is for, View as): the chosen one
 * has a 2px edge in full ink and no fill. The second pixel is drawn inside
 * the tile, so choosing one moves nothing.
 */
export const optionTileClass = (selected: boolean): string =>
  cn(
    'rounded-lg border text-left transition-colors',
    selected ? 'border-text-1 shadow-[inset_0_0_0_1px_var(--text-1)]' : 'border-line-strong hover:bg-surface-hover'
  );
/** An option tile's title and the line under it. */
export const optionTitleClass = (selected: boolean): string => (selected ? 'text-text-1' : 'text-text-2');
export const optionDetailClass = (selected: boolean): string => (selected ? 'text-text-2' : 'text-text-3');

/** "1 factory", "2,340 factories". */
export function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/**
 * What a row says about a company's size, wherever companies are listed: its
 * people where a headcount is recorded, else its open jobs, else its
 * factories. The same three figures, in the same order, that rank the list
 * (`byCompanyStanding` on the server). Null when there is nothing to say.
 *
 * People recorded at only some of its factories (`counted` of `factories`)
 * say so ("236 people at 1 of 86 factories"), so a partial sum is never read
 * as the company's size.
 */
export function companyFigure(company: { people?: number | null; counted?: number | null; openJobs?: number | null; factories?: number | null }): string | null {
  if (company.people) {
    const people = `${company.people.toLocaleString()} people`;
    const { counted, factories } = company;
    return counted && factories && counted < factories ? `${people} at ${counted.toLocaleString()} of ${plural(factories, 'factory', 'factories')}` : people;
  }
  if (company.openJobs) return plural(company.openJobs, 'open job', 'open jobs');
  if (company.factories) return plural(company.factories, 'factory', 'factories');
  return null;
}
