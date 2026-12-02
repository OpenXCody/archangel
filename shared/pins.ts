/**
 * The map's pins on the wire.
 *
 * Every factory in the country travels to the map, so the shape matters. As GeoJSON it was 22 MB; as rows of id,
 * name, place and codes it was 5.9 MB (2.5 MB compressed) and held the map up for seconds on every visit. Now it
 * comes in two parts (below): the points the map draws, small and first, and the labels a hover card and a click
 * need, behind them.
 */
import { factoryTags, TAGS } from './tags.js';

/**
 * The pins in two parts, so the map draws before the names arrive.
 *
 * `PinPoints` is what draws and filters a pin: where it is, its company's tier, its tags, industry, state and open
 * jobs. Columns, not rows, and the longitudes as differences in the order the pins are sorted, so it compresses to a
 * fraction of the rows it replaced (the ids alone were 44% of the old payload). `PinLabels` is what a hover card and
 * a click need: each pin's id, name and town, and the companies' names, in the same order. The map asks for the
 * labels once the points are drawn; the two carry one `version` (a hash of the ids in order), and a labels answer of
 * another version is asked for again.
 */
export interface PinPoints {
  version: string;
  /** The tag slugs a pin's `t` bits stand for, in order (bit 0 the first). */
  tags: string[];
  industries: string[];
  states: string[];
  /** Each company's tier, by its position. 2: featured employer. 1: established company. 0: other. */
  tiers: number[];
  /** Longitude times 1e5: the first pin's, then each pin's difference from the one before. */
  x: number[];
  /** Latitude times 1e5. */
  y: number[];
  /** Company, industry and state as positions in their lists, -1 for none. */
  c: number[];
  i: number[];
  s: number[];
  /** Tags as bits over `tags`. */
  t: number[];
  /** Open jobs. */
  j: number[];
}

export interface PinLabels {
  version: string;
  ids: string[];
  names: string[];
  cities: (string | null)[];
  /** Company names, by the position `PinPoints.c` gives. */
  companies: string[];
}

/** One factory as the server reads it, before packing. */
export interface PinSource {
  id: string;
  name: string;
  latitude: string;
  longitude: string;
  companyId: string | null;
  companyName: string | null;
  tier: number;
  industry: string | null;
  city: string | null;
  state: string | null;
  openJobs: number;
  naics?: string | null;
}

/** What a pin's GeoJSON feature carries once unpacked: what the map draws and filters by. */
export interface PinProperties {
  /** The pin's position in both parts: its labels are `labels.ids[i]` and so on. */
  i: number;
  /** Its company's position, -1 for none. */
  company: number;
  tier: number;
  industry: string | null;
  /** Its tags as one string the map can test: "|aircraft|space|military|" (shared/tags.ts). */
  tags: string;
  state: string | null;
  openJobs: number;
}

/** What a hover card shows of a pin, from both parts. */
export interface PinLabel {
  id: string;
  name: string;
  companyName: string | null;
  city: string | null;
}

const SCALE = 1e5;

/** FNV-1a over the ids in order: the same pins in the same order give the same version. */
function versionOf(ids: string[]): string {
  let hash = 0x811c9dc5;
  for (const id of ids) {
    for (let k = 0; k < id.length; k++) {
      hash ^= id.charCodeAt(k);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  }
  return `${ids.length.toString(36)}-${hash.toString(36)}`;
}

/** Pack factories into the two parts. Rows without usable coordinates are left out. */
export function packPins(rows: PinSource[]): { points: PinPoints; labels: PinLabels } {
  const tagSlugs = TAGS.map((tag) => tag.slug);
  const bitOf = new Map(tagSlugs.map((slug, bit) => [slug, bit]));
  const placed = rows
    .map((row) => ({ row, x: Math.round(parseFloat(row.longitude) * SCALE), y: Math.round(parseFloat(row.latitude) * SCALE) }))
    .filter((pin) => Number.isFinite(pin.x) && Number.isFinite(pin.y))
    .sort((a, b) => a.x - b.x || a.y - b.y || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0));

  const companyAt = new Map<string, number>();
  const industryAt = new Map<string, number>();
  const stateAt = new Map<string, number>();
  const points: PinPoints = { version: '', tags: tagSlugs, industries: [], states: [], tiers: [], x: [], y: [], c: [], i: [], s: [], t: [], j: [] };
  const labels: PinLabels = { version: '', ids: [], names: [], cities: [], companies: [] };
  const at = (index: Map<string, number>, list: string[], key: string | null, value: string | null): number => {
    if (!key || !value) return -1;
    let position = index.get(key);
    if (position === undefined) {
      position = list.push(value) - 1;
      index.set(key, position);
    }
    return position;
  };

  let lastX = 0;
  for (const { row, x, y } of placed) {
    let company = -1;
    if (row.companyId && row.companyName) {
      company = companyAt.get(row.companyId) ?? -1;
      if (company === -1) {
        company = labels.companies.push(row.companyName) - 1;
        points.tiers.push(row.tier);
        companyAt.set(row.companyId, company);
      }
    }
    let bits = 0;
    for (const ref of factoryTags({ naics: row.naics ?? null, subsector: row.industry, companyName: row.companyName })) {
      const bit = bitOf.get(ref.tag);
      if (bit !== undefined) bits |= 1 << bit;
    }
    points.x.push(x - lastX);
    lastX = x;
    points.y.push(y);
    points.c.push(company);
    points.i.push(at(industryAt, points.industries, row.industry, row.industry));
    points.s.push(at(stateAt, points.states, row.state, row.state));
    points.t.push(bits);
    points.j.push(row.openJobs);
    labels.ids.push(row.id);
    labels.names.push(row.name);
    labels.cities.push(row.city);
  }
  points.version = labels.version = versionOf(labels.ids);
  return { points, labels };
}

/** Unpack the points into the GeoJSON the map's source takes. */
export function unpackPins(points: PinPoints): GeoJSON.FeatureCollection<GeoJSON.Point, PinProperties> {
  const tagsOf = new Map<number, string>();
  const tagString = (bits: number): string => {
    let text = tagsOf.get(bits);
    if (text === undefined) {
      const slugs = points.tags.filter((_, bit) => bits & (1 << bit));
      text = slugs.length > 0 ? `|${slugs.join('|')}|` : '';
      tagsOf.set(bits, text);
    }
    return text;
  };
  const features: GeoJSON.Feature<GeoJSON.Point, PinProperties>[] = new Array(points.x.length);
  let x = 0;
  for (let k = 0; k < points.x.length; k++) {
    x += points.x[k];
    const company = points.c[k];
    features[k] = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [x / SCALE, points.y[k] / SCALE] },
      properties: {
        i: k,
        company,
        tier: company >= 0 ? (points.tiers[company] ?? 0) : 0,
        industry: points.i[k] >= 0 ? (points.industries[points.i[k]] ?? null) : null,
        tags: tagString(points.t[k]),
        state: points.s[k] >= 0 ? (points.states[points.s[k]] ?? null) : null,
        openJobs: points.j[k],
      },
    };
  }
  return { type: 'FeatureCollection', features };
}

/** A pin's id, name, town and company, from the labels and the company position its feature carries. */
export function pinLabel(labels: PinLabels, i: number, company: number): PinLabel | null {
  const id = labels.ids[i];
  if (id === undefined) return null;
  return { id, name: labels.names[i] ?? '', companyName: company >= 0 ? (labels.companies[company] ?? null) : null, city: labels.cities[i] ?? null };
}
