import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { currentTheme } from '../../lib/theme';
import { cn } from '@/lib/utils';

const STYLE = {
  dark: 'https://api.maptiler.com/maps/dataviz-dark/style.json',
  light: 'https://api.maptiler.com/maps/dataviz-light/style.json',
} as const;

/**
 * One factory in its own surroundings, a few miles across: the basemap the map page draws, still (no drag, no
 * zoom), with the factory as the accent's dot at its centre. Null where there is no map key or the basemap fails,
 * so the caller draws its outline of the country instead.
 */
export default function LocalMap({ latitude, longitude, dim, className, onUnavailable }: { latitude: number; longitude: number; dim?: boolean; className?: string; onUnavailable: () => void }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);
  const key = ((import.meta.env.VITE_MAP_TOKEN as string | undefined) ?? '').trim();

  useEffect(() => {
    if (!key || !box.current) {
      onUnavailable();
      return;
    }
    let map: maplibregl.Map | null = null;
    try {
      map = new maplibregl.Map({
        container: box.current,
        style: `${STYLE[currentTheme()]}?key=${key}`,
        center: [longitude, latitude],
        zoom: 11.5,
        interactive: false,
        attributionControl: false,
        fadeDuration: 0,
      });
      map.on('load', () => setReady(true));
      map.on('error', (event) => {
        // A tile that fails is the basemap's business; a style that fails means there is no map to show.
        if (!map?.isStyleLoaded()) onUnavailable();
        void event;
      });
    } catch {
      onUnavailable();
    }
    return () => map?.remove();
  }, [key, latitude, longitude, onUnavailable]);

  return (
    <span className={cn('relative block aspect-[2/1] w-full overflow-hidden', className)}>
      <span ref={box} className={cn('absolute inset-0 transition-opacity', ready ? 'opacity-100' : 'opacity-0', dim && ready && 'opacity-50')} />
      <span aria-hidden="true" className="absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-surface bg-accent" />
    </span>
  );
}
