// What the posting adapters share: the shape they return and the small
// readings every feed needs.
//
// An adapter (systems/<system>.mjs) exports:
//   name       the hiring system, as a person writes it
//   how        one line: how many requests a board costs
//   pace       the least milliseconds between two requests to its host
//   feed(board)                 the address of the board's first request (what the registry's check and a person read)
//   async *pages(board, { get, post, today }, from)   the board's listing, a request at a time: each page is
//                                             { postings, next }, `next` being where the listing carries on from
//                                             (null after the last page). `from` is a `next` an earlier run was
//                                             cut at, for a system whose listing can be taken up again; else null
//   async text(board, listed, { get })        optional: the text of one listed posting, where the list has none
//   textsPerRun                               optional: the most texts asked of one employer in one run
//   rereadDays                                optional: after how many days a text is read again though its listing is the same (30)
//   budget                                    optional: { platform, requests }: the most requests to the system's
//                                             platform in one run, across every employer on it
//   resumes                                   optional: true when a listing cut short is taken up where it stopped
//
// A listed posting is
//   { id, title, location, locations, address, department, url, postedAt, updatedAt, country, text, hints }
// `id` is the system's own, stable while the posting is up. `location` is the
// line the feed gives for where the work is and `locations` every such line
// (the first is `location`). `country` is the country of that first line as
// the feed writes it ("US", "United States"), or null when the feed gives
// none: `isUnitedStates` reads it. `text` is the description, HTML or plain, or null where it costs
// a request. `hints` is what the feed states as fields of its own:
// { pay: { min, max, period }, employmentType, shift }. Nothing an adapter
// returns is written anywhere by the adapter: it decides nothing.
import { FeedError } from '../fetch.mjs';

/** Whether a country, as a feed writes it, is the United States. */
export function isUnitedStates(country) {
  return /^(us|usa|u\.s\.a?\.?|united states|united states of america)$/i.test(String(country ?? '').trim());
}

/** A board's whole listing, read to its end: every page's postings. For a check or a test; a run reads the pages itself. */
export async function listAll(adapter, board, tools) {
  const out = [];
  for await (const page of adapter.pages(board, tools, null)) out.push(...page.postings);
  return out;
}

/** A feed whose answer is not the shape the adapter reads: the run fails for that employer and says what was missing. */
export function shape(condition, what, url) {
  if (condition) return;
  const error = new FeedError(`the feed's shape changed: ${what}`, { url });
  error.shape = true;
  throw error;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** One level of HTML entities undone (Greenhouse sends its HTML escaped). */
export function unescapeHtml(text) {
  return String(text ?? '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, name) => {
    if (name[0] === '#') {
      const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** A web address as kept: https only, at most 500 characters; null for anything else. */
export function webAddress(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/^http:\/\//i, 'https://');
  if (text.length > 500 || !/^https:\/\//i.test(text)) return null;
  try {
    const url = new URL(text);
    return url.hostname.includes('.') && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** A moment or a day as ISO text, or null: from ISO text, or milliseconds or seconds since 1970. */
export function isoTime(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = typeof value === 'number' ? new Date(value < 1e11 ? value * 1000 : value) : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** A trimmed string, or null when there is none. */
export function words(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim().replace(/\s+/g, ' ') : null;
}

/** The lines of a list without blanks and repeats, in order. */
export function distinct(values) {
  return [...new Set(values.map(words).filter(Boolean))];
}

/**
 * Pay a feed states as a field of its own: dollars a year or an hour, or null when it is not that. The feed's
 * word for the period is an employer's choice from a menu, and is sometimes the wrong one: figures that can only
 * be an hourly wage ($39.55 to $46.74 "per-year-salary") are read as one, and the reader's own floors
 * (`readPay`) leave out a wage under the federal minimum and a salary no one is paid ($12,100 to $143,000).
 */
export function statedPay(min, max, interval, currency = 'USD') {
  const low = Number(min);
  const high = Number(max);
  const said = String(interval ?? '');
  // A month's, a week's or a day's pay, or a sum paid once, is not a band this product states.
  if (/month|week|day|one[- ]?time/i.test(said)) return null;
  let per = /year|annual|salary/i.test(said) ? 'year' : /hour/i.test(said) ? 'hour' : null;
  if (!per || (currency && currency !== 'USD') || !(low > 0) || !(high >= low)) return null;
  if (per === 'year' && high < 500) per = 'hour';
  else if (per === 'hour' && low >= 15000) per = 'year';
  if (per === 'hour' ? low < 7.25 || high > 500 : low < 15000 || high > 2000000) return null;
  return { min: low, max: high, period: per };
}
