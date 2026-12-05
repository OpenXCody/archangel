import type { EntityType } from '../../lib/api';
import TabRow, { type TabItem } from '../layout/TabRow';

/** What can be browsed as a list. */
export type BrowseTab = EntityType;
/** A view of Explore: the overview, the industries, one of the lists, or the skills drawn as the Atlas. */
export type ExploreView = 'overview' | 'industries' | BrowseTab | 'atlas';

/** A tab of the row. The Atlas has none of its own: it is the Skills tab's other view (`SkillsViewSwitch`). */
type ExploreTab = Exclude<ExploreView, 'atlas'>;

const BROWSE_LABEL: Record<BrowseTab, string> = {
  companies: 'Companies',
  factories: 'Factories',
  occupations: 'Careers',
  skills: 'Skills',
};

// The order the product is explored in: an industry, its companies, their factories, the careers there, their skills.
const VIEWS: ExploreTab[] = ['overview', 'industries', 'companies', 'factories', 'occupations', 'skills'];

export const isBrowseTab = (value: string | null): value is BrowseTab =>
  value !== null && Object.prototype.hasOwnProperty.call(BROWSE_LABEL, value);

/** A view's address. Industries keep their own (/industries), where their pages hang; the lists are tabs of /explore. */
export const exploreHref = (view: ExploreView) =>
  view === 'overview' ? '/explore' : view === 'industries' ? '/industries' : view === 'atlas' ? '/atlas' : `/explore?tab=${view}`;

const exploreLabel = (view: ExploreTab) =>
  view === 'overview' ? 'Overview' : view === 'industries' ? 'Industries' : BROWSE_LABEL[view];

/** Explore's six views in their order, each with its word and its address: the tab row here, and the header's menu. */
export const EXPLORE_VIEWS = VIEWS.map((view) => ({ view, label: exploreLabel(view), href: exploreHref(view) }));
const TABS: TabItem<ExploreTab>[] = EXPLORE_VIEWS.map(({ view, label, href }) => ({ key: view, label, href }));

/** Which of the six an address is, or null when it is none of them (the Atlas is the Skills view's). */
export function exploreViewAt(pathname: string, tab: string | null): ExploreTab | null {
  if (pathname === '/industries') return 'industries';
  if (pathname === '/atlas') return 'skills';
  if (pathname !== '/explore') return null;
  return isBrowseTab(tab) ? tab : 'overview';
}

/**
 * The Explore page's own navigation: the overview, then each level of the
 * product, as the page's tab row (`TabRow`). Six labels do not fit a phone:
 * the row is spread there and scrolls sideways inside itself.
 */
export default function ExploreNav({ active }: { active: ExploreView }) {
  // The Atlas is the skills, drawn: the Skills tab is where it lives.
  return <TabRow label="Explore" items={TABS} active={active === 'atlas' ? 'skills' : active} spread />;
}
