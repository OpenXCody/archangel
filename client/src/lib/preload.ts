import type { QueryClient } from '@tanstack/react-query';
import { readJobNumber } from '@shared/jobs';
import { industryBySlug } from '@shared/industry';
import { accountQuery } from './account';
import { industriesApi, type DetailType } from './api';
import { jobListQuery, jobPageQuery, jobsSummaryQuery, readJobAddress } from './jobs';
import { countsQuery, exploreOverviewQuery, newIndustriesQuery, pinsQuery, recordQuery, statesOutlineQuery, taxonomyQuery } from './queries';
import { publicKeys } from './queryKeys';
import { isUuid } from './validation';

/**
 * A page's code and its data are asked for together, the moment the address is known, never one after the other.
 *
 * Left to itself the app runs a waterfall: the main code arrives, React draws, the route's lazy page is fetched, and
 * only once that has arrived does the page ask the API for what it shows. `preloadRoute` starts both at once: the
 * entry calls it for the address it opened on before React draws (main.tsx), and `listenForIntent` calls it for a
 * link a person points at, focuses or touches, so by the time they press it the page is on its way.
 *
 * Each read goes through the query the page itself uses (`recordQuery`, `jobListQuery`, ...), so the page finds it
 * in the cache, or in flight, under the same key and never asks twice.
 */

/** Load a module once; a failed load is forgotten, so the next ask tries again. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | undefined;
  return () =>
    (loading ??= load().catch((error: unknown) => {
      loading = undefined;
      throw error;
    }));
}

/** Every page's code, for `lazy` in App.tsx and for the preloads here: one import each. */
export const pageLoaders = {
  map: once(() => import('../pages/MapView')),
  explore: once(() => import('../pages/Explore')),
  atlas: once(() => import('../components/atlas/Atlas')),
  entity: once(() => import('../pages/EntityDetail')),
  signIn: once(() => import('../pages/SignIn')),
  me: once(() => import('../pages/Me')),
  jobs: once(() => import('../pages/Jobs')),
  jobDetail: once(() => import('../pages/JobDetail')),
  industry: once(() => import('../pages/Industry')),
  employer: once(() => import('../pages/Employer')),
  settings: once(() => import('../pages/Settings')),
  admin: once(() => import('../pages/Admin')),
  notFound: once(() => import('../pages/NotFound')),
};

const RECORD_PAGES: Record<string, DetailType> = {
  companies: 'companies',
  factories: 'factories',
  occupations: 'occupations',
  skills: 'skills',
  tools: 'tools',
};

/** A segment of an address as the router hands it to a page (`useParams` decodes). */
function segment(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * Start the code and the data of the page at an address. Safe to call again and again: what is loaded or in flight is
 * not asked for twice, and nothing it starts can fail loudly (the page asks again, and says so, if a read failed).
 */
export function preloadRoute(queryClient: QueryClient, pathname: string, search = ''): void {
  const parts = pathname.split('/').filter(Boolean);
  const params = new URLSearchParams(search);
  const code = (load: () => Promise<unknown>) => void load().catch(() => undefined);
  const read = (query: Parameters<QueryClient['prefetchQuery']>[0]) => void queryClient.prefetchQuery(query);
  const [first, second] = parts;

  if (first === 'map' || parts.length === 0) {
    code(pageLoaders.map);
    read(pinsQuery);
    read(statesOutlineQuery);
    return;
  }
  if (first === 'explore' && parts.length === 1) {
    code(pageLoaders.explore);
    // The overview is the view when the address names no list.
    if (!['companies', 'factories', 'occupations', 'skills'].includes(params.get('tab') ?? '')) {
      read(exploreOverviewQuery);
      read(countsQuery);
    }
    // The Companies list's filter offers the new industries, and reads one an address names.
    if (params.get('tab') === 'companies') read(newIndustriesQuery);
    return;
  }
  if (first === 'atlas' && parts.length === 1) {
    code(pageLoaders.explore);
    code(pageLoaders.atlas);
    read(taxonomyQuery);
    return;
  }
  if (first === 'industries') {
    if (parts.length === 1) {
      code(pageLoaders.explore);
      // The Industries view ends in the new industries, where there are any.
      read(newIndustriesQuery);
      return;
    }
    code(pageLoaders.industry);
    const industry = industryBySlug(segment(second));
    // The country's page; a state's or an area's is read by the page itself.
    if (industry && parts.length === 2 && !params.has('state') && !params.has('area')) {
      read({ queryKey: publicKeys.industry(industry.slug, null, null), queryFn: () => industriesApi.get(industry.slug, {}), staleTime: 5 * 60_000 });
    }
    return;
  }
  if (first in RECORD_PAGES && parts.length === 2) {
    code(pageLoaders.entity);
    const id = segment(second);
    if (id) read({ ...recordQuery(RECORD_PAGES[first], id) });
    return;
  }
  if (first === 'jobs') {
    if (parts.length === 1) {
      code(pageLoaders.jobs);
      void queryClient.prefetchInfiniteQuery(jobListQuery(readJobAddress(params).filters));
      read(jobsSummaryQuery);
      return;
    }
    code(pageLoaders.jobDetail);
    const serial = parts.length === 4 ? readJobNumber(parts[3]) : null;
    const id = parts.length === 2 ? segment(second) : null;
    const ref = serial !== null ? { serial } : id && isUuid(id) ? { id } : null;
    if (ref) read(jobPageQuery(ref));
    return;
  }
  const signedInPages: Record<string, () => Promise<unknown>> = {
    'sign-in': pageLoaders.signIn,
    me: pageLoaders.me,
    employer: pageLoaders.employer,
    settings: pageLoaders.settings,
    admin: pageLoaders.admin,
  };
  if (first in signedInPages) code(signedInPages[first]);
  // Your company's Roles view draws the wheel, which waits for the taxonomy.
  if (first === 'employer' && params.get('view') === 'roles') read(taxonomyQuery);
}

/**
 * The page the app opened on: its code and data, and who is signed in (the header asks, and a gated page waits for
 * it), all started before React draws.
 */
export function preloadFirstPage(queryClient: QueryClient): void {
  void queryClient.prefetchQuery(accountQuery);
  preloadRoute(queryClient, window.location.pathname, window.location.search);
}

/** How long a pointer rests on a link before its page is fetched: passing over a list on the way elsewhere asks nothing. */
const HOVER_MS = 80;

/**
 * Fetch a page when a person shows they mean to go there: a pointer resting on a link to it, the keyboard's focus on
 * one, or a finger touching one. One listener for the whole document, so every link in the app (the header, a
 * record's rows, a list) does it without each being taught to.
 */
export function listenForIntent(queryClient: QueryClient): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: HTMLAnchorElement | null = null;

  const linkOf = (target: EventTarget | null): HTMLAnchorElement | null => {
    const link = target instanceof Element ? target.closest('a[href]') : null;
    if (!(link instanceof HTMLAnchorElement) || link.target === '_blank' || link.hasAttribute('download')) return null;
    return link.origin === window.location.origin ? link : null;
  };
  const go = (link: HTMLAnchorElement) => {
    // The page already shown has what it needs.
    if (link.pathname === window.location.pathname && link.search === window.location.search) return;
    preloadRoute(queryClient, link.pathname, link.search);
  };

  document.addEventListener(
    'pointerover',
    (event) => {
      if (event.pointerType === 'touch') return;
      const link = linkOf(event.target);
      if (link === pending) return;
      clearTimeout(timer);
      pending = link;
      if (link) timer = setTimeout(() => go(link), HOVER_MS);
    },
    { passive: true },
  );
  document.addEventListener(
    'pointerdown',
    (event) => {
      const link = linkOf(event.target);
      if (link) go(link);
    },
    { passive: true },
  );
  document.addEventListener('focusin', (event) => {
    const link = linkOf(event.target);
    if (link) go(link);
  });
}
