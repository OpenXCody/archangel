import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';

/**
 * A page's own navigation: its views as a row of plain words under its
 * heading, each a link to the view's address (Explore's six, Your company's
 * three). Position on the page and weight say where you are: the current view
 * is heavier and underlined, and its underline sits on the row's hairline.
 *
 * Where the labels do not fit (six on a phone) the row scrolls sideways
 * inside itself, the current view is brought into sight, and an edge with
 * more beyond it fades out, so a label is never cut mid-word against the
 * screen's edge.
 */

export interface TabItem<T extends string> {
  key: T;
  label: string;
  href: string;
}

// Every label reserves its heavier width (the hidden copy), so choosing one never nudges its neighbours.
const ITEM =
  'relative inline-flex h-11 shrink-0 flex-col items-center justify-center border-b-2 text-sm transition-colors ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent';
const ITEM_ON = 'border-text-1 font-semibold text-text-1';
const ITEM_OFF = 'border-transparent text-text-2 hover:text-text-1';

function Reserve({ text }: { text: string }) {
  return (
    <span aria-hidden="true" className="invisible block h-0 overflow-hidden font-semibold">
      {text}
    </span>
  );
}

/** How far the row fades at an edge it continues past. */
const FADE = '2.5rem';
/** The opaque stop of the row's mask: a mask is never painted, so its colour is only how solid it is. */
const SOLID = 'var(--mask)';

interface TabRowProps<T extends string> {
  /** What the row is, for a screen reader: the page's name. */
  label: string;
  items: readonly TabItem<T>[];
  active: T;
  /**
   * On a phone the labels are spread over the row's width, a little closer together: a row of many (Explore's
   * six), which then rests with as many whole as fit. A row of few stands at the left.
   */
  spread?: boolean;
  className?: string;
}

export default function TabRow<T extends string>({ label, items, active, spread = false, className }: TabRowProps<T>) {
  const navRef = useRef<HTMLElement>(null);
  const [more, setMore] = useState({ before: false, after: false });

  const measure = useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;
    const before = nav.scrollLeft > 1;
    const after = nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 1;
    setMore((current) => (current.before === before && current.after === after ? current : { before, after }));
  }, []);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    if (nav.scrollWidth > nav.clientWidth) {
      const current = nav.querySelector<HTMLElement>('[aria-current="page"]');
      // Centred where there is room to; the first and the last rest against their edge.
      if (current) nav.scrollLeft = current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
    }
    measure();
  }, [active, measure]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [measure]);

  const mask =
    more.before || more.after
      ? `linear-gradient(to right, ${more.before ? 'transparent' : SOLID}, ${SOLID} ${FADE}, ${SOLID} calc(100% - ${FADE}), ${more.after ? 'transparent' : SOLID})`
      : undefined;

  return (
    // The hairline belongs to the frame, so it runs the full width while the labels fade.
    <div className={cn('border-b border-line', className)}>
      <nav
        ref={navRef}
        aria-label={label}
        onScroll={measure}
        data-more-before={more.before || undefined}
        data-more-after={more.after || undefined}
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        // The current view's underline sits on the frame's hairline. Spread, the labels stand a little closer on a
        // phone, so on a 375 px screen Explore's row rests with its first four whole: "Factories" is not cut at the edge.
        className={cn(
          '-mb-px flex items-center overflow-x-auto [scrollbar-width:none] sm:justify-start sm:gap-x-8 [&::-webkit-scrollbar]:hidden',
          spread ? 'justify-between gap-x-4' : 'justify-start gap-x-7'
        )}
      >
        {items.map((item) => {
          const on = item.key === active;
          return (
            <Link key={item.key} to={item.href} aria-current={on ? 'page' : undefined} className={cn(ITEM, on ? ITEM_ON : ITEM_OFF)}>
              {item.label}
              <Reserve text={item.label} />
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
