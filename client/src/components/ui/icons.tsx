import { forwardRef, type ReactNode, type SVGProps } from 'react';

/*
 * Archangel's own icons, for controls: a 24 grid, 2px strokes (2.75 on the arrows that say where a row goes), square
 * ends, mitred joins, corners cut at 45 degrees as Oxanium cuts its letters, and squares where a dot would be.
 *
 * Icons stand on controls (search, filters, close, back, the chevrons, open the map) and beside a place. A thing is
 * named by its word and a company by its logo: no icon beside a label, a figure or a row's name.
 *
 * Every other name is lucide's, re-exported unchanged, until it is drawn here or taken off the screen.
 */
export * from 'lucide-react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number | string; strokeWidth?: number | string; absoluteStrokeWidth?: boolean };

function make(name: string, body: ReactNode, weight = 2) {
  const Icon = forwardRef<SVGSVGElement, IconProps>(function Icon({ size = 24, strokeWidth, absoluteStrokeWidth: _absolute, className, ...rest }, ref) {
    return (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth ?? weight}
        strokeLinecap="square"
        strokeLinejoin="miter"
        className={className}
        data-icon={name}
        {...rest}
      >
        {body}
      </svg>
    );
  });
  Icon.displayName = name;
  return Icon;
}

const dot = (x: number, y: number, s = 3) => <rect x={x} y={y} width={s} height={s} fill="currentColor" stroke="none" />;

export const ChevronRight = make('ChevronRight', <path d="M9 5l7 7-7 7" />, 2.75);
export const ChevronLeft = make('ChevronLeft', <path d="M15 5l-7 7 7 7" />, 2.75);
export const ChevronDown = make('ChevronDown', <path d="M5 9l7 7 7-7" />, 2.75);
export const ChevronUp = make('ChevronUp', <path d="M5 15l7-7 7 7" />, 2.75);
export const ArrowLeft = make('ArrowLeft', <><path d="M20 12H5" /><path d="M11 6l-6 6 6 6" /></>, 2.5);
export const ArrowRight = make('ArrowRight', <><path d="M4 12h15" /><path d="M13 6l6 6-6 6" /></>, 2.5);
export const X = make('X', <path d="M6 6l12 12M18 6L6 18" />);
export const Plus = make('Plus', <path d="M12 5v14M5 12h14" />);
export const Minus = make('Minus', <path d="M5 12h14" />);
export const Check = make('Check', <path d="M4.5 12.5l5 5L19.5 7" />);
export const Search = make('Search', <><path d="M7.5 3.5h5l4 4v5l-4 4h-5l-4-4v-5z" /><path d="M16 16l4.5 4.5" /></>);
/** Filters: three lines, each shorter than the last. */
export const Filter = make('Filter', <path d="M3 6h18M6.5 12h11M10 18h4" />);
export const SlidersHorizontal = Filter;
export const ListFilter = Filter;
export const MapPin = make('MapPin', <><path d="M12 21.5l-6.5-8V7.5l3-4h7l3 4v6z" />{dot(10.5, 8.5)}</>);
export const Map = make('Map', <><path d="M3 6l6-2.5 6 2.5 6-2.5v14.5l-6 2.5-6-2.5-6 2.5z" /><path d="M9 3.5v14.5M15 6v14.5" /></>);
export const ExternalLink = make('ExternalLink', <><path d="M13.5 4H20v6.5" /><path d="M20 4l-9 9" /><path d="M17 14v6H4V7h6" /></>);
