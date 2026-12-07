import { EDGE, HEAD, RIM, RR } from '../atlas/camera';
import { at as drawnAt, tableFor, type Seg } from '../atlas/lens';
import { TAU, type AtlasModel } from '../atlas/model';

/**
 * The designer's flow as numbers. Pure: no DOM, no React.
 *
 * The bits of a career stand at the left as named sources (its skill groups,
 * and under them a tray of groups that could be linked). From each skill one
 * fine filament runs right, into the Atlas's wheel seen at an angle, as a
 * lens: the filament lands where the skill stands on the wheel, runs the
 * Atlas's own route in (its line, its group's bar, the spoke to the group it
 * is built on) down to the centre ring, which is always whole, through the
 * hub, along the core, and out at the right to its level. A strand is as
 * thick as the skills it carries, because it IS those skills.
 *
 * The wheel is the Atlas's (model.ts): the same rings, the same angles, and
 * the Atlas's own lens (lens.ts) opens the fields the career reaches wider
 * while the rest closes up, so the wheel stays one whole turn and the centre
 * ring stays whole. Here it is turned to face the career and seen from the
 * side the light leaves by, a little way round, so it reads as a funnel: the
 * rim nearest, the centre ring deepest.
 */

/** The wheel as the stage sees it. */
export interface Lens {
  cx: number;
  cy: number;
  /** The plate's radius: the Atlas's measures are parts of it. */
  R: number;
  /** How far round it is seen: the wheel's width as a part of its height. */
  k: number;
  /** How deep the funnel is: the centre lies this part of R past the rim. */
  d: number;
  /** Where each true angle is drawn (the Atlas's lens: a table), and the drawn angle the table's own zero stands at. */
  table: Float64Array;
  face: number;
}

/** Where a true angle is drawn: 0 at twelve o'clock, growing down the left side. */
export const angleOf = (lens: Lens, a: number): number => drawnAt(lens.table, a) + lens.face;

/** How far past the rim's plane a ring lies, in pixels to the right. */
export const depthOf = (lens: Lens, rho: number): number => lens.d * lens.R * (EDGE - rho);

/**
 * Where a point of the wheel is drawn: true angle `a`, radius `rho` (a part of
 * R). Seen from behind the glass: the wheel runs down the left side, so the
 * sources, which stand in the wheel's order, meet it without crossing.
 */
export function place(lens: Lens, a: number, rho: number, out: [number, number] = [0, 0]): [number, number] {
  const th = angleOf(lens, a);
  out[0] = lens.cx - lens.k * rho * lens.R * Math.sin(th) + depthOf(lens, rho);
  out[1] = lens.cy - rho * lens.R * Math.cos(th);
  return out;
}

/** The hub: where every route leaves the centre ring for the core. */
export const hubOf = (lens: Lens): [number, number] => [lens.cx + depthOf(lens, 0) + 0.09 * lens.R, lens.cy];
/** Where the core ends and the strands part for their levels. */
export const splitOf = (lens: Lens): [number, number] => [lens.cx + (lens.k * EDGE + 0.1) * lens.R, lens.cy];

/** A line as points, with the length run at each. */
export interface Path {
  /** x0, y0, x1, y1 … */
  xy: Float32Array;
  /** The length run at each point. */
  at: Float32Array;
  n: number;
  len: number;
  /** Lengths along it: where it lands on the wheel, reaches the hub, leaves the core. `split` equals `len` for a line that ends at the hub. */
  land: number;
  hub: number;
  split: number;
}

class Trace {
  private xs: number[] = [];
  private ys: number[] = [];
  private run: number[] = [];
  private total = 0;
  to(x: number, y: number): void {
    const n = this.xs.length;
    if (n) {
      const d = Math.hypot(x - this.xs[n - 1], y - this.ys[n - 1]);
      if (d < 0.01) return;
      this.total += d;
    }
    this.xs.push(x);
    this.ys.push(y);
    this.run.push(this.total);
  }
  /** A cubic from the last point. */
  curve(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, steps: number): void {
    const n = this.xs.length;
    const x0 = this.xs[n - 1];
    const y0 = this.ys[n - 1];
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      this.to(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
    }
  }
  /** Along a ring of the wheel, between two true angles. */
  arc(lens: Lens, a0: number, a1: number, rho: number): void {
    const t0 = angleOf(lens, a0);
    const t1 = angleOf(lens, a1);
    const steps = Math.max(1, Math.ceil(Math.abs(t1 - t0) / 0.05));
    for (let i = 1; i <= steps; i++) {
      const th = t0 + ((t1 - t0) * i) / steps;
      this.to(lens.cx - lens.k * rho * lens.R * Math.sin(th) + depthOf(lens, rho), lens.cy - rho * lens.R * Math.cos(th));
    }
  }
  get length(): number {
    return this.total;
  }
  done(land: number, hub: number, split: number): Path {
    return { xy: Float32Array.from(this.xs.flatMap((x, i) => [x, this.ys[i]])), at: Float32Array.from(this.run), n: this.xs.length, len: this.total, land, hub, split };
  }
}

/** Where a skill lands on the wheel: the end of its line at the rim, or its mark on the centre ring. */
export function landing(model: AtlasModel, lens: Lens, s: number, out: [number, number] = [0, 0]): [number, number] {
  const g = model.skillGroup[s];
  return place(lens, model.skillAng[s], model.G[g].parent < 0 ? RR[1] : RIM + HEAD, out);
}

/**
 * One skill's filament: from its source at (x0, y0) to the wheel, in along
 * the Atlas's route to the centre ring and the hub, and, when `out` is given,
 * along the core and out to (out.x, out.y).
 */
export function filament(model: AtlasModel, lens: Lens, s: number, x0: number, y0: number, out: { x: number; y: number } | null): Path {
  const { G, skillAng, skillGroup, node } = model;
  const t = new Trace();
  const p: [number, number] = [0, 0];
  const g0 = skillGroup[s];
  const a = skillAng[s];
  landing(model, lens, s, p);
  t.to(x0, y0);
  // The strand leaves its source level and meets the wheel level: the bend is all in the middle.
  const reach = Math.max(24, (p[0] - x0) * 0.5);
  t.curve(x0 + reach, y0, p[0] - reach * 0.9, p[1], p[0], p[1], 30);
  const land = t.length;
  if (G[g0].parent >= 0) {
    place(lens, a, RR[G[g0].ring], p);
    t.to(p[0], p[1]);
    let cur = g0;
    let ang = a;
    while (G[cur].parent >= 0) {
      t.arc(lens, ang, node[cur], RR[G[cur].ring]);
      const up = G[cur].parent;
      place(lens, node[cur], RR[G[up].ring], p);
      t.to(p[0], p[1]);
      ang = node[cur];
      cur = up;
    }
  }
  const [hx, hy] = hubOf(lens);
  t.to(hx, hy);
  const hub = t.length;
  if (!out) return t.done(land, hub, hub);
  const [sx, sy] = splitOf(lens);
  t.to(sx, sy);
  const split = t.length;
  const fan = Math.max(18, (out.x - sx) * 0.55);
  t.curve(sx + fan, sy, out.x - fan, out.y, out.x, out.y, 26);
  return t.done(land, hub, split);
}

/** The point at a length along a path. */
export function pointAt(path: Path, d: number, out: [number, number] = [0, 0]): [number, number] {
  const { xy, at, n } = path;
  if (d <= 0 || n < 2) {
    out[0] = xy[0];
    out[1] = xy[1];
    return out;
  }
  if (d >= path.len) {
    out[0] = xy[2 * n - 2];
    out[1] = xy[2 * n - 1];
    return out;
  }
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (at[mid] <= d) lo = mid;
    else hi = mid;
  }
  const f = (d - at[lo]) / (at[hi] - at[lo] || 1);
  out[0] = xy[2 * lo] + (xy[2 * hi] - xy[2 * lo]) * f;
  out[1] = xy[2 * lo + 1] + (xy[2 * hi + 1] - xy[2 * lo + 1]) * f;
  return out;
}

/** The part of a path between two lengths, added to a canvas path. */
export function tracePart(ctx: CanvasRenderingContext2D, path: Path, from: number, to: number): void {
  if (to <= from || path.n < 2) return;
  const { xy, at, n } = path;
  const p: [number, number] = [0, 0];
  pointAt(path, from, p);
  ctx.moveTo(p[0], p[1]);
  for (let i = 0; i < n; i++) {
    if (at[i] <= from) continue;
    if (at[i] >= to) break;
    ctx.lineTo(xy[2 * i], xy[2 * i + 1]);
  }
  pointAt(path, to, p);
  ctx.lineTo(p[0], p[1]);
}

/** How near a point is to the first `upTo` of a path's length, squared. */
export function nearness(path: Path, upTo: number, x: number, y: number): number {
  const { xy, at, n } = path;
  let best = Infinity;
  for (let i = 1; i < n && at[i - 1] < upTo; i++) {
    const ax = xy[2 * i - 2];
    const ay = xy[2 * i - 1];
    const bx = xy[2 * i] - ax;
    const by = xy[2 * i + 1] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by || 1)));
    const dx = x - (ax + bx * t);
    const dy = y - (ay + by * t);
    if (dx * dx + dy * dy < best) best = dx * dx + dy * dy;
  }
  return best;
}

// ---- what stands on the stage ----------------------------------------------------------------------------------------

/** The groups on the stage: the career's own, in order, and the tray of ones that could be linked. */
export interface Parts {
  sources: number[];
  tray: number[];
}

/** A set of skills as indexes into the model. */
export type Skills = ReadonlySet<number>;

/** How a group stands: how many of its skills are linked, how many of the standard's are not, how many linked ones the standard lacks. */
export interface Standing {
  on: number;
  ghost: number;
  own: number;
}

export function standingOf(model: AtlasModel, g: number, chosen: Skills, standard: Skills | null): Standing {
  let on = 0;
  let ghost = 0;
  let own = 0;
  for (const s of model.G[g].skills) {
    if (chosen.has(s)) {
      on++;
      if (standard && !standard.has(s)) own++;
    } else if (standard?.has(s)) ghost++;
  }
  return { on, ghost, own };
}

/** The stretch of the wheel that faces the sources: a field's span, or nothing (the wheel's own start then stands at twelve o'clock). */
export type Anchor = readonly [number, number] | null;

/**
 * What faces the sources: the middle one of these skills, of those that lie in the field most of them lie in.
 * Nothing when none lies in a field.
 */
export function anchorFor(model: AtlasModel, skills: Skills): Anchor {
  const per = new Map<number, number[]>();
  for (const s of skills) {
    const f = model.G[model.skillGroup[s]].field;
    if (f >= 0) per.set(f, [...(per.get(f) ?? []), model.skillAng[s]]);
  }
  let best: number[] = [];
  for (const angles of per.values()) if (angles.length > best.length) best = angles;
  if (!best.length) return null;
  best.sort((a, b) => a - b);
  const mid = best[best.length >> 1];
  return [mid, mid];
}

/** The fields these skills reach, in the model's order. */
export function fieldsOf(model: AtlasModel, ...sets: (Skills | null)[]): number[] {
  const on = new Uint8Array(model.fields.length);
  for (const set of sets) if (set) for (const s of set) if (model.G[model.skillGroup[s]].field >= 0) on[model.G[model.skillGroup[s]].field] = 1;
  const out: number[] = [];
  on.forEach((v, f) => v && out.push(f));
  return out;
}

/** How much of the turn the opened fields take between them, and the most any one is opened by. */
const OPENED = 2.75;
const MOST = 7;
const identity = new WeakMap<AtlasModel, Map<string, Float64Array>>();

/**
 * The lens's table for a career: the fields it reaches opened wider, the
 * rest closed up, the anchor's middle at the table's zero.
 */
export function tableOf(model: AtlasModel, reached: readonly number[], anchor: Anchor): Float64Array {
  const key = `${reached.join(',')}|${anchor ? anchor.join(',') : ''}`;
  let mine = identity.get(model);
  if (!mine) identity.set(model, (mine = new Map()));
  let table = mine.get(key);
  if (table) return table;
  const spans = reached.map((f) => model.fields[f]).sort((a, b) => a.a0 - b.a0);
  const wide = spans.reduce((n, span) => n + (span.a1 - span.a0), 0);
  const by = wide > 0 ? Math.max(1, Math.min(MOST, OPENED / wide)) : 1;
  const segs: Seg[] = spans.map((span) => [span.a0, span.a1, by]);
  table = tableFor(segs, anchor);
  if (mine.size > 60) mine.clear();
  mine.set(key, table);
  return table;
}

/** Where the table's zero stands: the anchor's middle a little under the level at the left; with no anchor, the wheel's own start at the top. */
export const faceOf = (anchor: Anchor): number => (anchor ? 1.68 : Math.PI / 2);

/**
 * What stands on the stage for a career: its groups (any with a skill that is
 * linked or that the standard has), the twelve of the centre ring first and
 * then round the wheel from its top as it is drawn; and the tray: groups pinned by
 * the person, then what is built on what is linked and what careers beside
 * this one use, as many as there is room for.
 */
export function partsOf(
  model: AtlasModel,
  chosen: Skills,
  standard: Skills | null,
  anchor: Anchor,
  pinned: readonly number[],
  hints: Skills,
  room: (sources: number) => number,
): Parts {
  const { G, N, kids, skillGroup, own0, coreIndex } = model;
  const has = new Uint8Array(N);
  for (const s of chosen) has[skillGroup[s]] = 1;
  const linked = has.slice();
  if (standard) for (const s of standard) has[skillGroup[s]] = 1;
  const table = tableOf(model, fieldsOf(model, chosen, standard), anchor);
  const face = faceOf(anchor);
  const round = (g: number) => (((drawnAt(table, own0[g]) + face) % TAU) + TAU) % TAU;
  const sources: number[] = [];
  for (let g = 0; g < N; g++) if (has[g]) sources.push(g);
  sources.sort((a, b) => {
    const ca = G[a].parent < 0;
    const cb = G[b].parent < 0;
    if (ca !== cb) return ca ? -1 : 1;
    return ca ? coreIndex[a] - coreIndex[b] : round(a) - round(b);
  });

  const score = new Float32Array(N);
  for (const s of hints) if (!chosen.has(s)) score[skillGroup[s]] += 3;
  for (let g = 0; g < N; g++) {
    if (score[g] > 9) score[g] = 9;
    if (linked[g]) for (const c of kids[g]) score[c] += 2;
    // The centre ring is where every route starts: its groups are always worth offering.
    if (G[g].parent < 0) score[g] += sources.length === 0 ? 4 : 1;
  }
  const tray: number[] = [];
  for (const g of pinned) if (!has[g] && !tray.includes(g)) tray.push(g);
  const rest: number[] = [];
  for (let g = 0; g < N; g++) if (!has[g] && score[g] > 0 && !tray.includes(g)) rest.push(g);
  rest.sort((a, b) => score[b] - score[a] || a - b);
  const most = Math.max(tray.length, room(sources.length));
  for (const g of rest) {
    if (tray.length >= most) break;
    tray.push(g);
  }
  // The offered ones in the wheel's order too, after the pinned.
  const pins = tray.filter((g) => pinned.includes(g));
  const offered = tray.filter((g) => !pinned.includes(g)).sort((a, b) => a - b);
  return { sources, tray: [...pins, ...offered] };
}

// ---- the sources' column ---------------------------------------------------------------------------------------------

/** A row of the sources' column: a group, or one skill of the open group. */
export interface Row {
  key: string;
  g: number;
  /** The skill, -1 for a group's row. */
  s: number;
  tray: boolean;
  /** Its middle. */
  y: number;
  h: number;
  /** The field to name beside it: set on the first row of each field among the sources. */
  caption: string | null;
}

/** The stage's measures for its size. */
export interface Measures {
  W: number;
  H: number;
  /** Narrow: a phone's stage. */
  small: boolean;
  pad: number;
  /** Where field captions start, and whether there is room for them. */
  captions: boolean;
  /** The sources' dots stand on this x; names end before it. */
  colX: number;
  nameW: number;
  /** The outputs' dots stand on this x; names run right of it. */
  outX: number;
  outW: number;
  /** The rows' box. */
  top: number;
  bottom: number;
  /** Row heights: a group, a skill. */
  hg: number;
  hs: number;
  gap: number;
  font: number;
  lens: Omit<Lens, 'table' | 'face'>;
}

/** The stage's measures: `head` is how much of its top the heading takes at the left. */
export function measure(W: number, H: number, head: number): Measures {
  const small = W < 620;
  const wide = W >= 940;
  const pad = small ? 12 : wide ? 32 : 24;
  const captions = wide;
  const nameW = small ? Math.min(112, W * 0.29) : wide ? 164 : 160;
  const colX = pad + (captions ? 104 : 0) + nameW;
  const outW = small ? Math.min(88, W * 0.23) : wide ? 190 : 160;
  const outX = W - pad - outW;
  const top = head + (small ? 10 : 18);
  const bottom = H - (small ? 10 : 22);
  const k = 0.5;
  const d = 0.3;
  // The lens stands between the two columns, a little nearer the sources, and as tall as the stage can spare.
  const span = outX - colX;
  const R = Math.max(40, Math.min((H - (small ? 20 : 64)) / 2.1, span * (small ? 0.62 : 0.5)));
  const cx = colX + span * 0.455;
  const cy = small ? Math.max(H / 2 + head * 0.16, R * 1.05 + 6) : Math.max(H / 2 + 18, R * 1.05 + 36);
  return { W, H, small, pad, captions, colX, nameW, outX, outW, top, bottom, hg: small ? 17 : 26, hs: small ? 15 : 22, gap: small ? 10 : 22, font: small ? 11 : 13, lens: { cx, cy, R, k, d } };
}

/** How many tray rows the column has room for, with nothing open. */
export function trayRoom(m: Measures, sources: number): number {
  const free = m.bottom - m.top - sources * m.hg - m.gap;
  return Math.max(m.small ? 2 : 3, Math.min(m.small ? 4 : 7, Math.floor(free / m.hg)));
}

/**
 * The column laid out: the sources, then the tray, the open group's skills
 * under it. Where there is not room for every row at its height the closed
 * groups give way first, then the skills.
 */
export function layout(model: AtlasModel, parts: Parts, open: number, m: Measures): Row[] {
  const { G, F } = model;
  const rows: Row[] = [];
  let field = -2;
  const add = (g: number, tray: boolean) => {
    const f = G[g].field;
    const caption = tray || f === field ? null : f < 0 ? 'Fundamentals' : F[f].name;
    if (!tray) field = f;
    rows.push({ key: `g${g}`, g, s: -1, tray, y: 0, h: m.hg, caption });
    if (g === open) for (const s of G[g].skills) rows.push({ key: `s${s}`, g, s, tray, y: 0, h: m.hs, caption: null });
  };
  parts.sources.forEach((g) => add(g, false));
  parts.tray.forEach((g) => add(g, true));
  const gap = parts.tray.length && parts.sources.length ? m.gap : 0;
  const avail = m.bottom - m.top;
  const groups = rows.filter((r) => r.s < 0).length;
  const skills = rows.length - groups;
  let hg = m.hg;
  let hs = m.hs;
  if (groups * hg + skills * hs + gap > avail) {
    hg = Math.max(m.small ? 7 : 12, (avail - gap - skills * hs) / groups);
    if (groups * hg + skills * hs + gap > avail) hs = Math.max(m.small ? 9 : 12, (avail - gap - groups * hg) / Math.max(1, skills));
  }
  const total = groups * hg + skills * hs + gap;
  // The sources stand level with the lens where there is room; the tray follows under them.
  const own = rows.filter((r) => !r.tray);
  const ownH = own.filter((r) => r.s < 0).length * hg + own.filter((r) => r.s >= 0).length * hs;
  let y = Math.max(m.top, Math.min(m.lens.cy - ownH / 2, m.bottom - total));
  let wasTray = false;
  for (const row of rows) {
    if (row.tray && !wasTray) y += gap;
    wasTray = row.tray;
    row.h = row.s < 0 ? hg : hs;
    row.y = y + row.h / 2;
    y += row.h;
  }
  return rows;
}

/** Where each level's strands end, top to bottom: Fundamentals, Intermediate, Specialization. */
export function outputs(m: Measures): { x: number; y: number }[] {
  const step = m.small ? Math.min(58, m.lens.R * 0.62) : Math.min(104, m.lens.R * 0.46);
  return [-1, 0, 1].map((i) => ({ x: m.outX, y: m.lens.cy + i * step }));
}
