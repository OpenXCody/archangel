import { EDGE, FT, RIM, RR } from '../atlas/camera';
import { TAU, type AtlasModel } from '../atlas/model';
import {
  angleOf,
  faceOf,
  fieldsOf,
  filament,
  hubOf,
  landing,
  layout,
  measure,
  nearness,
  outputs,
  place,
  pointAt,
  splitOf,
  standingOf,
  tableOf,
  tracePart,
  depthOf,
  type Anchor,
  type Lens,
  type Measures,
  type Parts,
  type Path,
  type Row,
  type Skills,
} from './flow';
import { at, fill, glow, pen, readLight, shine, type Light, type Tone } from './light';

/**
 * The designer's stage: the canvas engine.
 *
 * It draws what it is told (`set`): which skills are linked, which the
 * standard has, which groups stand in the column and which is open. It says
 * what the person did on the drawing (`onLink`, `onOpen`) and what the
 * pointer is on (`onPoint`), and changes nothing by itself: the designer
 * turns a link into a new set of skills, and the set comes back as `set`.
 *
 * Two canvases: `base` holds everything that is still (drawn again only when
 * something changes), `live` what moves: the light on the strands, a link
 * being made, the core. So a frame at rest costs a clear and a few dozen
 * points of light. Under `prefers-reduced-motion` nothing moves: every state
 * is drawn at once, whole.
 */

/** What the pointer, or the list, is on: a group (`s` -1) or one skill. */
export interface Pointed {
  g: number;
  s: number;
}

export interface StageView {
  chosen: Skills;
  standard: Skills | null;
  parts: Parts;
  /** The open group, -1 for none. */
  open: number;
  /** The stretch of the wheel that faces the sources (flow.ts: anchorFor). */
  anchor: Anchor;
  /** What the list points at. */
  point: Pointed | null;
  /** How much of the stage's top the heading takes, at the left. */
  head: number;
}

export interface StageOptions {
  base: HTMLCanvasElement;
  live: HTMLCanvasElement;
  /** The element the canvases fill: its size is the stage's, and the pointer is read on it. */
  stage: HTMLElement;
  model: AtlasModel;
  /** Link these skills, or unlink them. */
  onLink: (skills: number[], on: boolean) => void;
  /** Open this group, or close it when it is the open one. */
  onOpen: (g: number) => void;
  onPoint: (p: Pointed | null) => void;
}

export interface Stage {
  /** What to draw. `fresh` starts the stage again: everything assembles from nothing. */
  set(view: StageView, opts?: { fresh?: boolean }): void;
  /** Draw the eye to one skill: its row and its place on the wheel. */
  reveal(s: number): void;
  destroy(): void;
  /** For the photographs and the measurements: hold the clock at a time (ms), or let it run (null). */
  hold(ms: number | null): void;
  clock(): number;
  /** The last frames' intervals and what drawing each cost, in ms. */
  stats(): { frames: number[]; cost: number[] };
  resetStats(): void;
  /** Where things are drawn now. */
  where(): { rows: { key: string; g: number; s: number; x: number; y: number; tray: boolean }[]; lens: { cx: number; cy: number; R: number }; outs: { x: number; y: number; n: number }[]; strands: { s: number; x: number; y: number }[] };
}

interface Fil {
  s: number;
  g: number;
  level: number;
  /** Linked. */
  on: boolean;
  /** The standard has it. */
  std: boolean;
  path: Path;
  /** Where it starts: eased toward its row. */
  sy: number;
  ty: number;
  /** When its light set out (ms); -Infinity once it has arrived. */
  born: number;
  /** When it was unlinked (ms); 0 while it stands. */
  died: number;
  /** A place in its own rhythm, 0 to 1. */
  phase: number;
  /** Its part of a strand's glow: at its source, among the filaments that leave one dot; at its level, among all that arrive there. */
  share: number;
  shareOut: number;
}

interface LiveRow extends Row {
  /** Where it is drawn: eased toward `y`. */
  at: number;
  /** When it came. */
  since: number;
}

interface Flare {
  x: number;
  y: number;
  t0: number;
  big: boolean;
}

type Hit =
  | { kind: 'row'; row: LiveRow; dot: boolean }
  | { kind: 'strand'; fil: Fil }
  | { kind: 'out'; level: number }
  | null;

const GROW = 1150;
const FADE = 420;
const INTRO = 700;
/** Pixels a second the light travels. */
const SPEED = 52;
const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const easeOut = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - (1 - t) ** 3);

export function createStage({ base, live, stage, model, onLink, onOpen, onPoint }: StageOptions): Stage {
  const { G, S, core, coreIndex, rootOf, skillGroup, fields, lo, hi, node } = model;
  const bctx = base.getContext('2d') as CanvasRenderingContext2D;
  const lctx = live.getContext('2d') as CanvasRenderingContext2D;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  let L: Light = readLight(core.map((g) => G[g].slug));
  let W = 0;
  let H = 0;
  let dpr = 1;
  let m: Measures = measure(1, 1, 0);
  let lens: Lens = { ...m.lens, table: tableOf(model, [], null), face: faceOf(null) };
  /** The lens opening: the table it comes from, the one it goes to, and when it set out. */
  let opening: { from: Float64Array; to: Float64Array; at: number } | null = null;
  let tableTo = lens.table;
  /** The table part way through an opening: the stage's own, so no kept table is written over. */
  const scratch = new Float64Array(lens.table.length);
  /** The fields the lens has open. */
  let opened = new Set<number>();
  let outs = outputs(m);
  let view: StageView | null = null;
  let rows: LiveRow[] = [];
  const fils = new Map<number, Fil>();
  const flares: Flare[] = [];
  let dead = false;
  let raf = 0;
  let dirty = true;
  let held: number | null = null;
  let introAt = -Infinity;
  let hover: Hit = null;
  let flash: { s: number; t0: number } | null = null;
  let drag: { row: LiveRow; skills: number[]; x: number; y: number; over: boolean; back: number } | null = null;
  let down: { x: number; y: number; hit: Hit; id: number } | null = null;
  const frames: number[] = [];
  const cost: number[] = [];
  let last = 0;

  const now = (): number => held ?? performance.now();

  // ---- what stands where -------------------------------------------------------------------------------------------
  const rowOf = (key: string): LiveRow | undefined => rows.find((r) => r.key === key);
  /** The row a skill's filament starts from: its own while its group is open, else its group's. */
  const sourceOf = (s: number): LiveRow | undefined => rowOf(`s${s}`) ?? rowOf(`g${skillGroup[s]}`);
  const tone = (fil: Fil): Tone => (view?.standard && !fil.std ? L.spark : L.t1);

  function relayout(instant: boolean): void {
    if (!view) return;
    const t = now();
    const next = layout(model, view.parts, view.open, m);
    const was = new Map(rows.map((r) => [r.key, r]));
    rows = next.map((r) => {
      const old = was.get(r.key);
      // A skill's row fans out from its group's; a group new to the stage rises into place.
      const from = old ? old.at : r.s >= 0 ? (was.get(`g${r.g}`)?.at ?? r.y) : r.y + (instant ? 0 : 10);
      return { ...r, at: instant ? r.y : from, since: old ? old.since : instant ? -Infinity : t };
    });
    // where each filament starts, and its place in its bundle
    const bundle = new Map<string, number[]>();
    for (const fil of fils.values()) {
      const row = sourceOf(fil.s);
      if (!row) continue;
      const list = bundle.get(row.key) ?? [];
      list.push(fil.s);
      bundle.set(row.key, list);
    }
    for (const [key, list] of bundle) {
      const row = rowOf(key) as LiveRow;
      const step = Math.min(1, (m.small ? 3 : 5) / Math.max(1, list.length - 1));
      list.sort((a, b) => a - b);
      const lit = list.filter((s) => fils.get(s)?.on).length;
      list.forEach((s, i) => {
        const fil = fils.get(s) as Fil;
        fil.share = 1 / Math.max(1, lit) ** 0.7;
        const off = (i - (list.length - 1) / 2) * step;
        fil.ty = row.y + off;
        if (instant) fil.sy = fil.ty;
        else if (!Number.isFinite(fil.sy)) fil.sy = row.at + off;
      });
    }
    dirty = true;
  }

  /** Where each linked skill's strand ends: its level's output, the strands of a level side by side. */
  function ends(): Map<number, { x: number; y: number }> {
    const by: number[][] = [[], [], []];
    for (const row of rows) {
      if (row.s >= 0) continue;
      for (const s of G[row.g].skills) {
        const fil = fils.get(s);
        if (fil && (fil.on || fil.died)) by[fil.level - 1].push(s);
      }
    }
    const out = new Map<number, { x: number; y: number }>();
    by.forEach((list, i) => {
      const step = Math.min(0.8, (m.small ? 3 : 6) / Math.max(1, list.length - 1));
      list.forEach((s, j) => {
        (fils.get(s) as Fil).shareOut = 1 / list.length ** 0.7;
        out.set(s, { x: outs[i].x - 5, y: outs[i].y + (j - (list.length - 1) / 2) * step });
      });
    });
    return out;
  }

  function repath(): void {
    const to = ends();
    const x0 = m.colX + 5;
    for (const fil of fils.values()) fil.path = filament(model, lens, fil.s, x0, fil.sy, to.get(fil.s) ?? null);
  }

  // ---- drawing: the parts ------------------------------------------------------------------------------------------
  const font = (size: number, weight = 400): string => `${weight} ${size}px ${L.font}`;
  const widths = new Map<string, number>();
  function fit(ctx: CanvasRenderingContext2D, text: string, room: number): string {
    const key = `${ctx.font}|${text}`;
    let w = widths.get(key);
    if (w === undefined) {
      w = ctx.measureText(text).width;
      if (widths.size > 4000) widths.clear();
      widths.set(key, w);
    }
    if (w <= room) return text;
    let cut = text;
    while (cut.length > 2 && ctx.measureText(`${cut}…`).width > room) cut = cut.slice(0, -1);
    return `${cut.trimEnd()}…`;
  }

  /** An arc of a ring between two drawn angles, as the lens shows it, added to the path. */
  function drawnArc(ctx: CanvasRenderingContext2D, th0: number, th1: number, rho: number, back = false): void {
    const t0 = -th0 - Math.PI / 2;
    const t1 = -th1 - Math.PI / 2;
    if (back) ctx.ellipse(lens.cx + depthOf(lens, rho), lens.cy, lens.k * rho * lens.R, rho * lens.R, 0, t1, t0, false);
    else ctx.ellipse(lens.cx + depthOf(lens, rho), lens.cy, lens.k * rho * lens.R, rho * lens.R, 0, t0, t1, true);
  }
  /** An arc of a ring between two true angles. */
  const ringArc = (ctx: CanvasRenderingContext2D, a0: number, a1: number, rho: number, back = false): void =>
    drawnArc(ctx, angleOf(lens, a0), angleOf(lens, a1), rho, back);
  function ring(ctx: CanvasRenderingContext2D, rho: number): void {
    ctx.beginPath();
    ctx.ellipse(lens.cx + depthOf(lens, rho), lens.cy, lens.k * rho * lens.R, rho * lens.R, 0, 0, TAU);
    ctx.stroke();
  }

  /** The fields and groups the career reaches now. */
  function reached(): { field: Uint8Array; group: Uint8Array; way: Uint8Array } {
    const field = new Uint8Array(fields.length);
    const group = new Uint8Array(model.N);
    const way = new Uint8Array(model.N);
    for (const fil of fils.values()) {
      if (!fil.on) continue;
      group[fil.g] = 1;
      if (G[fil.g].field >= 0) field[G[fil.g].field] = 1;
      for (let j = fil.g; j >= 0 && !way[j]; j = G[j].parent) way[j] = 1;
    }
    return { field, group, way };
  }

  function drawLens(ctx: CanvasRenderingContext2D, show: number): void {
    const { R } = lens;
    const lit = reached();
    const p: [number, number] = [0, 0];
    const q: [number, number] = [0, 0];
    ctx.lineCap = 'butt';
    ctx.setLineDash([]);
    /** How much a part of the wheel faces the eye: the left wall is looked into, the right is seen edge on. */
    const facing = (a: number): number => 0.62 + 0.38 * Math.sin(angleOf(lens, a));

    // The plate: every group's bar and spoke, as an engraving under the light.
    ctx.lineWidth = 1;
    pen(ctx, at(L.dark ? L.t3 : L.strong, L.dark ? 0.22 : 0.6), show);
    ctx.beginPath();
    for (let g = 0; g < model.N; g++) {
      if (G[g].parent < 0) continue;
      const rho = RR[G[g].ring];
      place(lens, lo[g], rho, p);
      ctx.moveTo(p[0], p[1]);
      ringArc(ctx, lo[g], hi[g], rho);
      place(lens, node[g], rho, p);
      place(lens, node[g], RR[G[G[g].parent].ring], q);
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(q[0], q[1]);
    }
    ctx.stroke();
    // In the fields the career reaches, every skill's line from its group's ring to the rim: what else is there.
    pen(ctx, at(L.dark ? L.t3 : L.strong, L.dark ? 0.17 : 0.5), show);
    ctx.beginPath();
    for (const span of fields) {
      if (!lit.field[span.f] && !opened.has(span.f)) continue;
      for (const g of span.groups) {
        for (const s of G[g].skills) {
          place(lens, model.skillAng[s], RR[G[g].ring], p);
          place(lens, model.skillAng[s], RIM, q);
          ctx.moveTo(p[0], p[1]);
          ctx.lineTo(q[0], q[1]);
        }
      }
    }
    ctx.stroke();

    // The five rings and the rim.
    pen(ctx, at(L.dark ? L.t3 : L.strong, L.dark ? 0.3 : 0.7), show);
    for (let r = 2; r <= 5; r++) ring(ctx, RR[r]);
    pen(ctx, at(L.dark ? L.t2 : L.t3, L.dark ? 0.5 : 0.7), show);
    ring(ctx, RIM);

    // The banded rim: one band a field, in its family's hue; the fields the career reaches stand out.
    for (const span of fields) {
      for (const part of span.parts) {
        const on = lit.field[span.f] === 1;
        ctx.beginPath();
        ringArc(ctx, part.a0, part.a1, EDGE + FT / 2);
        ringArc(ctx, part.a0, part.a1, EDGE - FT / 2, true);
        ctx.closePath();
        const face = facing((part.a0 + part.a1) / 2);
        fill(ctx, at(L.hue(part.k), (on ? (L.dark ? 0.42 : 0.36) : L.dark ? 0.2 : 0.2) * face), show);
        ctx.fill();
        if (on) {
          // its outer edge, fine and whole: the band reads as glass, not paint
          ctx.lineWidth = 1.25;
          pen(ctx, at(L.hue(part.k), 1), show);
          ctx.beginPath();
          ringArc(ctx, part.a0, part.a1, EDGE + FT / 2);
          ctx.stroke();
        }
      }
    }

    // The centre ring, whole: the twelve, each in its hue. Every route starts on it.
    ctx.lineWidth = Math.max(2.5, R * 0.017);
    core.forEach((g, k) => {
      pen(ctx, at(L.hue(k), 1), show);
      ctx.beginPath();
      ringArc(ctx, lo[g], hi[g], RR[1]);
      ctx.stroke();
    });
    // The hub's spokes: from the centre ring in to where the core starts.
    const [hx, hy] = hubOf(lens);
    ctx.lineWidth = 1;
    pen(ctx, at(L.t3, L.dark ? 0.3 : 0.45), show);
    ctx.beginPath();
    core.forEach((g) => {
      for (const a of [lo[g], hi[g]]) {
        place(lens, a, RR[1], p);
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(hx, hy);
      }
    });
    ctx.stroke();
  }

  /** The instrument's frame: corner brackets round the lens, a tick above and below, and one tick a field at the top right. */
  function drawFrame(ctx: CanvasRenderingContext2D, show: number): void {
    const { cx, cy, R, k } = lens;
    const x0 = cx - k * R - (m.small ? 8 : 26);
    const x1 = cx + (k + 0.2) * R + (m.small ? 8 : 26);
    const y0 = cy - R * 1.04;
    const y1 = cy + R * 1.04;
    const leg = m.small ? 6 : 9;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    pen(ctx, at(L.t3, 0.7), show);
    ctx.beginPath();
    for (const [x, y, dx, dy] of [
      [x0, y0, 1, 1],
      [x1, y0, -1, 1],
      [x0, y1, 1, -1],
      [x1, y1, -1, -1],
    ]) {
      ctx.moveTo(x + dx * leg, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy * leg);
    }
    const mx = cx + depthOf(lens, RIM);
    ctx.moveTo(mx, y0 - 4);
    ctx.lineTo(mx, y0 + leg);
    ctx.moveTo(mx, y1 + 4);
    ctx.lineTo(mx, y1 - leg);
    ctx.stroke();
    fill(ctx, at(L.t2, 0.9), show);
    for (const y of [y0 - 4, y1 + 4]) {
      ctx.beginPath();
      ctx.arc(mx, y, 1.3, 0, TAU);
      ctx.fill();
    }
    // One tick a field, in the wheel's order: the ones the career reaches are lit.
    if (!m.small) {
      const lit = reached().field;
      const step = 5;
      const right = W - m.pad;
      model.order.forEach((f, i) => {
        const x = right - (model.order.length - 1 - i) * step;
        pen(ctx, lit[f] ? at(L.t1, 0.95) : at(L.t3, 0.45), show);
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 30);
        ctx.lineTo(x + 0.5, lit[f] ? 40 : 37);
        ctx.stroke();
      });
    }
  }

  /**
   * One filament between two lengths. `strength` scales it; the core is left to the core's own line. `how`: 1 lit
   * (pointed at, or being made), 2 lit and broken into dashes (a tap would let it go). A strand's glow is shared
   * out among the filaments that lie together (`fil.share`), so a strand of ten is wider, not ten times as bright;
   * on the wheel a filament is its fine line alone.
   */
  function strand(ctx: CanvasRenderingContext2D, fil: Fil, from: number, to: number, strength: number, how: 0 | 1 | 2 = 0): void {
    const t = tone(fil);
    const path = fil.path;
    const bright = how > 0;
    const dash = how === 2 ? [5, 5] : [];
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // [from, to, its glow, its line]: where filaments lie together each is drawn fainter, so a strand of
    // thirteen reads as one wide strand and not as a white rope.
    const lie = (share: number): number => (bright ? 1 : 0.45 + 0.55 * share);
    const parts: [number, number, number, number][] = [
      [from, Math.min(to, path.land), bright ? 1 : fil.share, lie(fil.share)],
      [Math.max(from, path.land), Math.min(to, path.hub), bright ? 0.5 : 0, 1],
      [Math.max(from, path.split), to, bright ? 1 : fil.shareOut, lie(fil.shareOut)],
    ];
    for (const [a, b, glowing, line] of parts) {
      if (b <= a) continue;
      const draw = (): void => {
        ctx.beginPath();
        tracePart(ctx, path, a, b);
        ctx.stroke();
      };
      ctx.setLineDash([]);
      if (L.dark) {
        ctx.globalCompositeOperation = 'lighter';
        if (glowing > 0) {
          ctx.lineWidth = bright ? 9 : 6;
          pen(ctx, at(t, (bright ? 0.09 : 0.07) * strength * glowing));
          draw();
          ctx.lineWidth = 2.4;
          pen(ctx, at(t, (bright ? 0.2 : 0.16) * strength * glowing));
          draw();
        }
        ctx.lineWidth = bright ? 1.1 : 0.9;
        pen(ctx, at(t, (bright ? 0.95 : 0.5) * strength * line));
        ctx.setLineDash(dash);
        draw();
        ctx.setLineDash([]);
        ctx.globalCompositeOperation = 'source-over';
      } else {
        if (glowing > 0 && (t === L.spark || bright)) {
          // A tint under the line in place of a glow.
          ctx.lineWidth = bright ? 5 : 4;
          pen(ctx, at(t, (bright ? 0.14 : 0.1) * strength * glowing));
          draw();
        }
        ctx.lineWidth = bright ? 1.4 : 1;
        pen(ctx, at(t, (bright ? 0.95 : 0.55) * strength * line));
        ctx.setLineDash(dash);
        draw();
        ctx.setLineDash([]);
      }
    }
  }

  /** A strand the standard has and this career does not: the same line, dotted, with no light on it. */
  function ghost(ctx: CanvasRenderingContext2D, fil: Fil, strength: number): void {
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'butt';
    ctx.lineWidth = 1;
    ctx.setLineDash([1.5, 4.5]);
    pen(ctx, at(L.t3, (L.dark ? 0.7 : 0.85) * strength));
    ctx.beginPath();
    tracePart(ctx, fil.path, 0, fil.path.hub);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** The core: where every strand runs as one, from the hub to where they part. */
  function drawCore(ctx: CanvasRenderingContext2D, n: number, show: number): void {
    if (!n) return;
    const [hx, hy] = hubOf(lens);
    const [sx] = splitOf(lens);
    const w = Math.min(3, 1 + Math.sqrt(n) * 0.28);
    ctx.lineCap = 'round';
    ctx.setLineDash([]);
    const line = (): void => {
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(sx, hy);
      ctx.stroke();
    };
    if (L.dark) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineWidth = w * 6;
      pen(ctx, at(L.spark, 0.07), show);
      line();
      ctx.lineWidth = w * 2.6;
      pen(ctx, at(L.spark, 0.25), show);
      line();
      ctx.lineWidth = w;
      pen(ctx, at(L.spark, 1), show);
      line();
      ctx.lineWidth = Math.max(0.8, w * 0.4);
      pen(ctx, at(L.t1, 0.9), show);
      line();
      ctx.globalCompositeOperation = 'source-over';
    } else {
      ctx.lineWidth = w * 5;
      pen(ctx, at(L.spark, 0.13), show);
      line();
      ctx.lineWidth = w + 0.6;
      pen(ctx, at(L.spark, 1), show);
      line();
    }
  }

  /** What is being pointed at, by the pointer on the stage or by the list. */
  function pointed(): Pointed | null {
    if (drag) return { g: drag.row.g, s: drag.row.s };
    if (hover?.kind === 'row') return { g: hover.row.g, s: hover.row.s };
    if (hover?.kind === 'strand') return rowOf(`s${hover.fil.s}`) ? { g: hover.fil.g, s: hover.fil.s } : { g: hover.fil.g, s: -1 };
    return view?.point ?? null;
  }
  const isPointed = (p: Pointed | null, fil: Fil): boolean => !!p && (p.s >= 0 ? p.s === fil.s : p.g === fil.g);
  /** The skills a tap where the pointer is would unlink: a strand's, a linked skill's row, a linked group's dot. */
  function letGo(): Set<number> {
    const out = new Set<number>();
    if (!view || !fine || drag || !hover) return out;
    const { chosen } = view;
    if (hover.kind === 'strand') {
      if (rowOf(`s${hover.fil.s}`)) out.add(hover.fil.s);
      else for (const s of G[hover.fil.g].skills) if (chosen.has(s)) out.add(s);
    } else if (hover.kind === 'row') {
      if (hover.row.s >= 0) {
        if (chosen.has(hover.row.s)) out.add(hover.row.s);
      } else if (hover.dot) for (const s of G[hover.row.g].skills) if (chosen.has(s)) out.add(s);
    }
    return out;
  }

  function drawRows(ctx: CanvasRenderingContext2D, show: number, t: number): void {
    if (!view) return;
    const p = pointed();
    const { colX } = m;
    ctx.textBaseline = 'middle';
    ctx.setLineDash([]);
    // The open group's spine: its skills hang from it.
    const openRows = rows.filter((r) => r.s >= 0);
    if (openRows.length) {
      const head = rowOf(`g${openRows[0].g}`);
      if (head) {
        ctx.lineWidth = 1;
        pen(ctx, at(L.t3, 0.8), show);
        ctx.beginPath();
        ctx.moveTo(colX + 0.5, head.at);
        ctx.lineTo(colX + 0.5, openRows[openRows.length - 1].at);
        ctx.stroke();
      }
    }
    for (const row of rows) {
      const came = easeOut((t - row.since) / 380) * show;
      const y = row.at;
      const st = row.s < 0 ? standingOf(model, row.g, view.chosen, view.standard) : null;
      const isOpen = row.s < 0 && row.g === view.open;
      const on = row.s >= 0 ? view.chosen.has(row.s) : (st?.on ?? 0) > 0;
      const here = !!p && (row.s >= 0 ? p.s === row.s : p.g === row.g && (p.s < 0 || isOpen));
      const named = row.h >= m.font - 1 || here;

      if (row.caption && m.captions) {
        ctx.font = font(12);
        ctx.textAlign = 'left';
        fill(ctx, at(L.t3, 0.95), came);
        ctx.fillText(fit(ctx, row.caption, 104), m.pad, y);
      }
      if (named) {
        const size = row.s >= 0 ? m.font - 1 : m.font;
        ctx.font = font(size, isOpen ? 500 : 400);
        ctx.textAlign = 'right';
        const ink = here || isOpen ? L.t1 : on ? L.t2 : L.t3;
        fill(ctx, at(ink, 1), came);
        const name = row.s >= 0 ? S[row.s].name : G[row.g].name;
        ctx.fillText(fit(ctx, name, m.nameW - 16), colX - (m.small ? 9 : 13), y + 0.5);
      }
      // The dot: filled where light leaves it, a ring where it could.
      const k = coreIndex[rootOf[row.g]];
      const r = row.s >= 0 ? (m.small ? 2 : 2.6) : m.small ? 2.4 : 3.2;
      const own = view.standard && row.s >= 0 && !view.standard.has(row.s);
      const allOwn = !!st && view.standard !== null && st.on > 0 && st.own === st.on;
      ctx.beginPath();
      ctx.arc(colX + 0.5, y, here ? r + 1 : r, 0, TAU);
      if (isOpen) {
        fill(ctx, at(L.t1, 1), came);
        ctx.fill();
      } else if (on) {
        fill(ctx, own || allOwn ? L.spark : row.s >= 0 ? L.t1 : L.hue(k), came);
        ctx.fill();
      } else {
        fill(ctx, L.ground, came);
        ctx.fill();
        ctx.lineWidth = 1;
        const quiet = row.s >= 0 ? view.standard?.has(row.s) : (st?.ghost ?? 0) > 0;
        if (quiet) ctx.setLineDash([1.5, 2]);
        pen(ctx, at(here ? L.t1 : L.t3, here ? 1 : 0.9), came);
        ctx.stroke();
        // An open end: a few dots toward the ring, where a strand would run.
        if (!quiet && !here && row.h >= 14) {
          ctx.setLineDash([1, 4]);
          ctx.lineCap = 'round';
          pen(ctx, at(L.t3, 0.8), came);
          ctx.beginPath();
          ctx.moveTo(colX + r + 5, y);
          ctx.lineTo(colX + r + (m.small ? 14 : 24), y);
          ctx.stroke();
          ctx.lineCap = 'butt';
        }
        ctx.setLineDash([]);
      }
    }
  }

  const LEVELS = ['Fundamentals', 'Intermediate', 'Specialization'];
  function drawOutputs(ctx: CanvasRenderingContext2D, show: number, t: number): void {
    if (!view) return;
    const p = pointed();
    ctx.textBaseline = 'middle';
    outs.forEach((o, i) => {
      // Its skills, in the order their strands arrive: the standard's, the career's own, and the standard's that are not linked.
      const std: Fil[] = [];
      const own: Fil[] = [];
      const not: Fil[] = [];
      for (const fil of fils.values()) {
        if (fil.level !== i + 1) continue;
        if (fil.on) {
          if (t - fil.born < GROW * 0.94) continue; // its light has not arrived yet
          (view?.standard && !fil.std ? own : std).push(fil);
        } else if (fil.std) not.push(fil);
      }
      const n = std.length + own.length;
      const lit = hover?.kind === 'out' && hover.level === i + 1;
      const x0 = o.x + (m.small ? 8 : 14);
      const x1 = o.x + m.outW;
      // the dot the strands run into
      ctx.beginPath();
      ctx.arc(o.x, o.y, m.small ? 2.2 : 3, 0, TAU);
      if (n) {
        fill(ctx, at(L.t1, 1), show);
        ctx.fill();
      } else {
        ctx.lineWidth = 1;
        pen(ctx, at(L.t3, 0.9), show);
        ctx.stroke();
      }
      ctx.font = font(m.small ? 10.5 : 13);
      ctx.textAlign = 'left';
      fill(ctx, at(lit ? L.t1 : n ? L.t2 : L.t3, 1), show);
      const numberW = m.small ? 16 : 30;
      ctx.fillText(fit(ctx, LEVELS[i], x1 - x0 - numberW), x0, o.y - (m.small ? 6 : 8));
      ctx.font = font(m.small ? 11 : 15, 500);
      ctx.textAlign = 'right';
      fill(ctx, at(n ? L.t1 : L.t3, 1), show);
      ctx.fillText(String(n), x1, o.y - (m.small ? 6 : 8));
      // the hairline, and one tick a skill under it
      ctx.lineWidth = 1;
      pen(ctx, at(L.line, 1), show);
      ctx.beginPath();
      ctx.moveTo(x0, Math.round(o.y + (m.small ? 3 : 5)) + 0.5);
      ctx.lineTo(x1, Math.round(o.y + (m.small ? 3 : 5)) + 0.5);
      ctx.stroke();
      const all = std.length + own.length + not.length;
      const pitch = Math.min(m.small ? 3 : 4, (x1 - x0) / Math.max(1, all));
      const ty = o.y + (m.small ? 7 : 11);
      const th = m.small ? 5 : 8;
      let x = x0 + 0.5;
      const tick = (fil: Fil, tone: Tone, part: number): void => {
        pen(ctx, isPointed(p, fil) ? at(tone, 1) : tone, show);
        ctx.beginPath();
        ctx.moveTo(x, ty + th * (1 - part));
        ctx.lineTo(x, ty + th);
        ctx.stroke();
        x += pitch;
      };
      ctx.lineWidth = Math.min(1.5, pitch * 0.5);
      std.forEach((fil) => tick(fil, at(L.t1, L.dark ? 0.82 : 0.75), 1));
      own.forEach((fil) => tick(fil, L.spark, 1));
      ctx.setLineDash([1, 1.5]);
      not.forEach((fil) => tick(fil, at(L.t3, 0.9), 1));
      ctx.setLineDash([]);
    });
  }

  // ---- drawing: the still layer ------------------------------------------------------------------------------------
  function drawBase(t: number): void {
    const ctx = bctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    if (!view) return;
    const show = reduce ? 1 : ease((t - introAt) / INTRO);
    const p = pointed();
    const level = hover?.kind === 'out' ? hover.level : 0;
    drawFrame(ctx, show);
    drawLens(ctx, show);
    const go = letGo();
    let n = 0;
    for (const fil of fils.values()) {
      if (fil.on && !(t - fil.born < GROW)) {
        n++;
        const here = isPointed(p, fil) || level === fil.level;
        strand(ctx, fil, 0, fil.path.len, (p || level) && !here ? 0.5 : 1, go.has(fil.s) ? 2 : here ? 1 : 0);
      } else if (!fil.on && fil.std) ghost(ctx, fil, isPointed(p, fil) ? 1.3 : 1);
    }
    drawCore(ctx, n, show);
    // A mark where each linked skill lands on the wheel.
    const q: [number, number] = [0, 0];
    for (const fil of fils.values()) {
      if (!fil.on || t - fil.born < GROW * 0.4) continue;
      landing(model, lens, fil.s, q);
      if (L.dark) {
        ctx.globalCompositeOperation = 'lighter';
        shine(ctx, glow(tone(fil), 7, dpr, 0.2), q[0], q[1], 7, 0.55 * show);
        ctx.globalCompositeOperation = 'source-over';
      }
      fill(ctx, tone(fil), show);
      ctx.beginPath();
      ctx.arc(q[0], q[1], isPointed(p, fil) ? 2.4 : 1.5, 0, TAU);
      ctx.fill();
    }
    drawRows(ctx, show, t);
    drawOutputs(ctx, show, t);
    ctx.globalAlpha = 1;
  }

  // ---- drawing: what moves -----------------------------------------------------------------------------------------
  /** The name of what is pointed at, set beside the lens with a fine leader to its place on the wheel. */
  function drawReadout(ctx: CanvasRenderingContext2D): void {
    const p = pointed();
    if (!p || m.small || p.g < 0) return;
    const g = p.g;
    const q: [number, number] = [0, 0];
    if (p.s >= 0) landing(model, lens, p.s, q);
    else place(lens, node[g], RR[G[g].ring], q);
    const name = p.s >= 0 ? S[p.s].name : G[g].name;
    const where = p.s >= 0 ? G[g].name : G[g].field >= 0 ? model.F[G[g].field].name : 'Fundamentals';
    const figure = `Ring ${G[g].ring}`;
    // Above the lens when the place is in its upper half, below it otherwise.
    const up = q[1] < lens.cy;
    const y = up ? lens.cy - lens.R * 1.04 - 30 : lens.cy + lens.R * 1.04 + 34;
    if (y < 44 || y > H - 12) return;
    ctx.font = font(13, 500);
    const w = Math.min(280, Math.max(150, ctx.measureText(name).width + 70));
    const x0 = Math.max(m.colX + 40, Math.min(lens.cx - w / 2, m.outX - w - 20));
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    fill(ctx, L.t1);
    ctx.fillText(fit(ctx, name, w - 56), x0, y - 7);
    ctx.font = font(12);
    ctx.textAlign = 'right';
    fill(ctx, L.t3);
    ctx.fillText(figure, x0 + w, y - 7);
    ctx.textAlign = 'left';
    fill(ctx, L.t3);
    ctx.fillText(fit(ctx, where, w), x0, y + 15);
    ctx.lineWidth = 1;
    pen(ctx, at(L.t3, 0.9));
    ctx.beginPath();
    ctx.moveTo(x0, y + 0.5);
    ctx.lineTo(x0 + w, y + 0.5);
    // the leader: from the hairline to the place
    const lx = Math.max(x0 + 8, Math.min(x0 + w - 8, q[0]));
    ctx.moveTo(lx + 0.5, y + (up ? 0 : 0));
    ctx.lineTo(lx + 0.5, up ? Math.min(q[1] - 8, y + 26) : Math.max(q[1] + 8, y - 26));
    ctx.lineTo(q[0], q[1]);
    ctx.stroke();
    // the place itself: a point that matters
    if (L.dark) {
      ctx.globalCompositeOperation = 'lighter';
      shine(ctx, glow(L.spark, 16, dpr), q[0], q[1], 16, 0.9);
      ctx.globalCompositeOperation = 'source-over';
    }
    fill(ctx, L.spark);
    ctx.beginPath();
    ctx.arc(q[0], q[1], 2.6, 0, TAU);
    ctx.fill();
  }

  function drawLive(t: number): void {
    const ctx = lctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    if (!view) return;
    const show = reduce ? 1 : ease((t - introAt) / INTRO);
    const q: [number, number] = [0, 0];
    let settled = 0;

    // Links being made, and links let go.
    for (const fil of fils.values()) {
      if (fil.died) {
        const a = 1 - (t - fil.died) / FADE;
        if (a > 0) strand(ctx, fil, 0, fil.path.len, a);
        continue;
      }
      if (!fil.on) continue;
      const age = t - fil.born;
      if (age >= GROW) {
        settled++;
        continue;
      }
      if (age <= 0) continue;
      // The strand reaches the wheel, runs its route in, and leaves by the core: its head is the light.
      const d = ease(age / GROW) * fil.path.len;
      strand(ctx, fil, 0, d, 1, 1);
      pointAt(fil.path, d, q);
      if (L.dark) {
        ctx.globalCompositeOperation = 'lighter';
        shine(ctx, glow(L.spark, 22, dpr), q[0], q[1], 22, 1);
        shine(ctx, glow(L.t1, 6, dpr, 0.3), q[0], q[1], 6, 1);
        ctx.globalCompositeOperation = 'source-over';
      } else {
        shine(ctx, glow(L.spark, 12, dpr, 0.3), q[0], q[1], 12, 0.5);
        fill(ctx, L.spark);
        ctx.beginPath();
        ctx.arc(q[0], q[1], 2.6, 0, TAU);
        ctx.fill();
      }
    }

    if (!reduce) {
      // The core breathes.
      const [hx, hy] = hubOf(lens);
      const [sx] = splitOf(lens);
      if (settled) {
        const breath = 0.5 + 0.5 * Math.sin(t / 1500);
        const mid = (hx + sx) / 2;
        const len = (sx - hx) * 0.75;
        if (L.dark) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = show * (0.34 + 0.3 * breath);
          const sprite = glow(L.spark, 24, dpr);
          ctx.drawImage(sprite, mid - len, hy - 13, len * 2, 26);
          ctx.globalAlpha = show * (0.5 + 0.4 * breath);
          ctx.drawImage(glow(L.spark, 12, dpr, 0.3), hx - 9, hy - 9, 18, 18);
          ctx.globalCompositeOperation = 'source-over';
        } else {
          ctx.globalAlpha = show * (0.1 + 0.1 * breath);
          ctx.drawImage(glow(L.spark, 24, dpr), mid - len, hy - 9, len * 2, 18);
        }
      }
      // Two short arcs travel round the rim.
      ctx.lineCap = 'round';
      ctx.lineWidth = m.small ? 1.2 : 1.6;
      pen(ctx, at(L.spark, L.dark ? 0.95 : 1), show);
      for (let i = 0; i < 2; i++) {
        const th = t * 0.00011 + i * Math.PI;
        ctx.beginPath();
        drawnArc(ctx, th, th + 0.2, EDGE + FT * 0.5 + 0.022);
        ctx.stroke();
      }
      // The light on the strands: points that travel each filament, source to level, without end.
      const sparkle = glow(L.spark, 5, dpr, 0.25);
      const plain = glow(L.t1, 5, dpr, 0.25);
      if (L.dark) ctx.globalCompositeOperation = 'lighter';
      for (const fil of fils.values()) {
        if (!fil.on || fil.died || t - fil.born < GROW) continue;
        const len = fil.path.len;
        const own = view.standard !== null && !fil.std;
        for (let j = 0; j < 2; j++) {
          const d = (((t * SPEED) / 1000 + (fil.phase + j * 0.53) * len) % len + len) % len;
          const edge = Math.min(1, d / 40, (len - d) / 40);
          pointAt(fil.path, d, q);
          if (L.dark) shine(ctx, own ? sparkle : plain, q[0], q[1], m.small ? 3.5 : 5, show * edge * 0.95);
          else {
            fill(ctx, at(own ? L.spark : L.t1, edge * 0.9), show);
            ctx.beginPath();
            ctx.arc(q[0], q[1], m.small ? 1.1 : 1.5, 0, TAU);
            ctx.fill();
          }
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    // Where light has just arrived.
    for (let i = flares.length - 1; i >= 0; i--) {
      const f = flares[i];
      const age = (t - f.t0) / (f.big ? 700 : 520);
      if (age >= 1) {
        flares.splice(i, 1);
        continue;
      }
      if (age < 0) continue;
      ctx.lineWidth = 1.2;
      pen(ctx, at(L.spark, (1 - age) * 0.9));
      ctx.beginPath();
      ctx.arc(f.x, f.y, 2 + easeOut(age) * (f.big ? 20 : 11), 0, TAU);
      ctx.stroke();
      if (L.dark) {
        ctx.globalCompositeOperation = 'lighter';
        shine(ctx, glow(L.spark, 18, dpr), f.x, f.y, f.big ? 26 : 16, (1 - age) * 0.8);
        ctx.globalCompositeOperation = 'source-over';
      }
    }

    // A bit being carried to the ring: its strand follows the hand, and the wheel shows where it would land.
    if (drag) {
      const x0 = m.colX + 5;
      const y0 = drag.row.at;
      const back = drag.back ? 1 - easeOut((t - drag.back) / 220) : 1;
      const tx = x0 + (drag.x - x0) * back;
      const ty = y0 + (drag.y - y0) * back;
      ctx.setLineDash(drag.over ? [] : [2, 5]);
      ctx.lineCap = 'round';
      ctx.lineWidth = 1.2;
      const own = view.standard !== null && drag.skills.some((s) => !view?.standard?.has(s));
      const tone: Tone = own ? L.spark : L.t1;
      for (const s of drag.over ? drag.skills : []) {
        landing(model, lens, s, q);
        pen(ctx, at(tone, 0.85));
        ctx.beginPath();
        const reach = Math.max(24, (q[0] - x0) * 0.5);
        ctx.moveTo(x0, y0);
        ctx.bezierCurveTo(x0 + reach, y0, q[0] - reach * 0.9, q[1], q[0], q[1]);
        ctx.stroke();
      }
      if (!drag.over) {
        pen(ctx, at(tone, 0.9));
        ctx.beginPath();
        const reach = Math.max(16, (tx - x0) * 0.5);
        ctx.moveTo(x0, y0);
        ctx.bezierCurveTo(x0 + reach, y0, tx - reach, ty, tx, ty);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      for (const s of drag.skills) {
        landing(model, lens, s, q);
        ctx.lineWidth = 1;
        pen(ctx, at(tone, drag.over ? 1 : 0.7));
        ctx.beginPath();
        ctx.arc(q[0], q[1], drag.over ? 4.5 : 3, 0, TAU);
        ctx.stroke();
      }
      if (!drag.over) {
        if (L.dark) {
          ctx.globalCompositeOperation = 'lighter';
          shine(ctx, glow(L.spark, 16, dpr), tx, ty, 16, 0.9 * back);
          ctx.globalCompositeOperation = 'source-over';
        }
        fill(ctx, at(tone, back));
        ctx.beginPath();
        ctx.arc(tx, ty, 3, 0, TAU);
        ctx.fill();
      }
      if (drag.back && t - drag.back > 220) drag = null;
    } else if (hover?.kind === 'row' && fine && view) {
      // What linking this would do: its strands, dotted, to where they would land.
      const row = hover.row;
      const any = row.s < 0 && G[row.g].skills.some((s) => view?.chosen.has(s));
      const would = row.s >= 0 ? (view.chosen.has(row.s) ? [] : [row.s]) : !any && (hover.dot || row.tray) ? linkable(row.g) : [];
      if (would.length) {
        const x0 = m.colX + 5;
        ctx.setLineDash([1.5, 4.5]);
        ctx.lineWidth = 1;
        const own = view.standard !== null && would.some((s) => !view?.standard?.has(s));
        pen(ctx, at(own ? L.spark : L.t1, 0.75));
        ctx.beginPath();
        for (const s of would) {
          landing(model, lens, s, q);
          const reach = Math.max(24, (q[0] - x0) * 0.5);
          ctx.moveTo(x0, row.at);
          ctx.bezierCurveTo(x0 + reach, row.at, q[0] - reach * 0.9, q[1], q[0], q[1]);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // The eye drawn to one skill: rings at its row and at its place on the wheel.
    if (flash) {
      const age = (t - flash.t0) / 1800;
      const row = rowOf(`s${flash.s}`) ?? rowOf(`g${skillGroup[flash.s]}`);
      if (age >= 1 || !row) flash = null;
      else {
        landing(model, lens, flash.s, q);
        const beat = reduce ? 0.5 : (age * 3) % 1;
        ctx.lineWidth = 1.2;
        pen(ctx, at(L.spark, reduce ? 1 : 1 - beat));
        for (const [x, y] of [
          [m.colX + 0.5, row.at],
          [q[0], q[1]],
        ]) {
          ctx.beginPath();
          ctx.arc(x, y, 4 + easeOut(beat) * 12, 0, TAU);
          ctx.stroke();
        }
      }
    }

    drawReadout(ctx);
    ctx.globalAlpha = 1;
  }

  // ---- frames ------------------------------------------------------------------------------------------------------
  /**
   * One step of time. Returns whether anything is on its way (a row to its place, a link forming or fading, the
   * stage assembling), and marks the still layer to be drawn again only when something on it has changed.
   */
  function step(t: number, dt: number): boolean {
    let moving = t - introAt < INTRO + 40;
    if (moving) dirty = true;
    const k = reduce ? 1 : 1 - Math.exp(-dt / 95);
    for (const row of rows) {
      if (Math.abs(row.y - row.at) > 0.25) {
        row.at += (row.y - row.at) * k;
        moving = dirty = true;
      } else if (row.at !== row.y) {
        row.at = row.y;
        dirty = true;
      }
      if (t - row.since < 420) moving = dirty = true;
    }
    let slid = false;
    if (opening) {
      // The lens opens: each angle goes from where it was drawn to where it is drawn now, and nothing crosses.
      const e = reduce ? 1 : ease((t - opening.at) / 700);
      for (let i = 0; i < scratch.length; i++) scratch[i] = opening.from[i] + (opening.to[i] - opening.from[i]) * e;
      lens = { ...lens, table: e >= 1 ? opening.to : scratch };
      if (e >= 1) opening = null;
      slid = true;
    }
    for (const fil of fils.values()) {
      if (Math.abs(fil.ty - fil.sy) > 0.2) {
        fil.sy += (fil.ty - fil.sy) * k;
        slid = true;
      } else if (fil.sy !== fil.ty) {
        fil.sy = fil.ty;
        slid = true;
      }
      if (fil.died && t - fil.died >= FADE) {
        // Let go: a strand the standard has stays as its ghost, any other leaves the stage.
        fil.died = 0;
        if (!fil.std) fils.delete(fil.s);
        slid = true;
      }
      if (fil.on && Number.isFinite(fil.born)) {
        const age = t - fil.born;
        const q: [number, number] = [0, 0];
        // its light arrives: on the wheel, then at its level
        if (age >= GROW) {
          fil.born = -Infinity;
          pointAt(fil.path, fil.path.len, q);
          if (!reduce) flares.push({ x: q[0] + 5, y: q[1], t0: t, big: false });
          moving = dirty = true;
        } else {
          moving = true;
          const d = ease(age / GROW) * fil.path.len;
          const before = ease((age - dt) / GROW) * fil.path.len;
          if (d >= fil.path.land && before < fil.path.land && !reduce) {
            pointAt(fil.path, fil.path.land, q);
            flares.push({ x: q[0], y: q[1], t0: t, big: true });
          }
          // its mark on the wheel, then its tick at its level, appear as its light passes
          for (const mark of [GROW * 0.4, GROW * 0.94]) if (age >= mark && age - dt < mark) dirty = true;
        }
      }
    }
    if (slid) {
      repath();
      moving = dirty = true;
    }
    return moving;
  }

  function frame(stamp: number): void {
    raf = 0;
    if (dead) return;
    const t0 = performance.now();
    const t = now();
    if (last) {
      frames.push(stamp - last);
      if (frames.length > 900) frames.shift();
    }
    const dt = last ? Math.min(64, stamp - last) : 16;
    last = stamp;
    const moving = step(t, held === null ? dt : 16);
    if (dirty) {
      dirty = false;
      drawBase(t);
    }
    drawLive(t);
    cost.push(performance.now() - t0);
    if (cost.length > 900) cost.shift();
    // At rest with nothing that moves there is nothing to draw again.
    if (!reduce || moving || flares.length || drag || flash) ask();
  }
  function ask(): void {
    if (!raf && !dead && !document.hidden) raf = requestAnimationFrame(frame);
  }
  /** Everything in its final state, at once: for `prefers-reduced-motion`, and for a held clock. */
  function settle(): void {
    const t = now();
    for (let i = 0; i < 4; i++) step(t, 1000);
    repath();
    drawBase(t);
    drawLive(t);
  }

  // ---- the pointer -------------------------------------------------------------------------------------------------
  /** What tapping a group's dot, or carrying the group to the ring, would link: the standard's skills in it that are not linked, else every skill of it. */
  function linkable(g: number): number[] {
    if (!view) return [];
    const { chosen, standard } = view;
    const not = G[g].skills.filter((s) => !chosen.has(s));
    const ghosts = standard ? not.filter((s) => standard.has(s)) : [];
    return ghosts.length ? ghosts : not;
  }

  function probe(x: number, y: number): Hit {
    if (!view) return null;
    const reach = fine ? 0 : 6;
    // the sources' column
    if (x <= m.colX + 12 + reach && x >= (m.captions ? m.pad + 104 : 0)) {
      for (const row of rows) {
        if (Math.abs(y - row.at) <= Math.max(row.h / 2, reach ? 11 : 0)) return { kind: 'row', row, dot: x >= m.colX - 11 };
      }
    }
    // the levels
    if (x >= m.outX - 8) {
      for (let i = 0; i < outs.length; i++) if (Math.abs(y - outs[i].y) < (m.small ? 14 : 22)) return { kind: 'out', level: i + 1 };
    }
    // a strand, between its source and the wheel
    let best: Fil | null = null;
    let near = (fine ? 6 : 15) ** 2;
    for (const fil of fils.values()) {
      if (!fil.on || fil.died) continue;
      const d = nearness(fil.path, fil.path.land, x, y);
      if (d < near) {
        near = d;
        best = fil;
      }
    }
    return best ? { kind: 'strand', fil: best } : null;
  }
  const same = (a: Hit, b: Hit): boolean =>
    a === b ||
    (!!a &&
      !!b &&
      a.kind === b.kind &&
      (a.kind === 'row' && b.kind === 'row'
        ? a.row.key === b.row.key && a.dot === b.dot
        : a.kind === 'strand' && b.kind === 'strand'
          ? a.fil.s === b.fil.s
          : a.kind === 'out' && b.kind === 'out' && a.level === b.level));

  const local = (e: PointerEvent): [number, number] => {
    const b = stage.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };
  /** Over the ring: anywhere from the lens's near edge to where the strands part. */
  const overLens = (x: number, y: number): boolean => {
    const { cx, cy, R, k } = lens;
    const dx = (x - (cx + 0.1 * R)) / ((k + 0.22) * R + 26);
    const dy = (y - cy) / (R * 1.08);
    return dx * dx + dy * dy <= 1;
  };

  function setHover(next: Hit): void {
    if (same(hover, next)) return;
    hover = next;
    stage.style.cursor = next && next.kind !== 'out' ? 'pointer' : '';
    const p = pointed();
    onPoint(next ? p : null);
    dirty = true;
    if (reduce) settle();
    else ask();
  }

  const onMove = (e: PointerEvent): void => {
    const [x, y] = local(e);
    if (down && down.id === e.pointerId) {
      if (!drag && down.hit?.kind === 'row' && Math.hypot(x - down.x, y - down.y) > 7) {
        const row = down.hit.row;
        const skills = row.s >= 0 ? (view?.chosen.has(row.s) ? [] : [row.s]) : linkable(row.g);
        if (skills.length) {
          drag = { row, skills, x, y, over: false, back: 0 };
          stage.style.cursor = 'grabbing';
          dirty = true;
        }
      }
      if (drag && !drag.back) {
        drag.x = x;
        drag.y = y;
        drag.over = overLens(x, y);
        if (reduce) settle();
        else ask();
      }
      return;
    }
    if (fine) setHover(probe(x, y));
  };
  const onDown = (e: PointerEvent): void => {
    if (e.button !== 0 || (e.target instanceof Element && e.target.closest('button, a, input'))) return;
    const [x, y] = local(e);
    down = { x, y, hit: probe(x, y), id: e.pointerId };
    if (down.hit?.kind === 'row') stage.setPointerCapture?.(e.pointerId);
  };
  const onUp = (e: PointerEvent): void => {
    if (!down || down.id !== e.pointerId || !view) return;
    const hit = down.hit;
    down = null;
    if (stage.hasPointerCapture?.(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    stage.style.cursor = '';
    if (drag) {
      if (drag.over) {
        const skills = drag.skills;
        drag = null;
        onLink(skills, true);
      } else {
        drag.back = now();
        if (reduce) drag = null;
      }
      dirty = true;
      if (reduce) settle();
      else ask();
      return;
    }
    if (!hit) return;
    if (hit.kind === 'strand') {
      // A tap on a strand lets it go: one skill's where its group is open, the whole strand's otherwise.
      const single = rowOf(`s${hit.fil.s}`);
      onLink(single ? [hit.fil.s] : G[hit.fil.g].skills.filter((s) => view?.chosen.has(s)), false);
    } else if (hit.kind === 'row') {
      const row = hit.row;
      if (row.s >= 0) onLink([row.s], !view.chosen.has(row.s));
      else if (hit.dot && fine) {
        const on = G[row.g].skills.filter((s) => view?.chosen.has(s));
        if (on.length) onLink(on, false);
        else onLink(linkable(row.g), true);
      } else onOpen(row.g);
    }
    if (!fine) setHover(null);
  };
  const onLeave = (): void => {
    if (!down) setHover(null);
  };
  const onCancel = (): void => {
    down = null;
    drag = null;
    dirty = true;
    ask();
  };
  stage.addEventListener('pointermove', onMove);
  stage.addEventListener('pointerdown', onDown);
  stage.addEventListener('pointerup', onUp);
  stage.addEventListener('pointerleave', onLeave);
  stage.addEventListener('pointercancel', onCancel);

  // ---- size, theme, visibility ---------------------------------------------------------------------------------------
  function resize(): void {
    if (dead) return;
    const b = stage.getBoundingClientRect();
    if (!b.width || !b.height) return;
    W = b.width;
    H = b.height;
    dpr = Math.min(3, window.devicePixelRatio || 1);
    for (const cv of [base, live]) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    m = measure(W, H, view?.head ?? 0);
    lens = { ...m.lens, table: lens.table, face: lens.face };
    outs = outputs(m);
    relayout(true);
    repath();
    dirty = true;
    if (reduce) settle();
    else ask();
  }
  const sized = new ResizeObserver(resize);
  sized.observe(stage);
  const retheme = (): void => {
    if (dead) return;
    L = readLight(core.map((g) => G[g].slug));
    widths.clear();
    dirty = true;
    if (reduce) settle();
    else ask();
  };
  const themed = new MutationObserver(retheme);
  themed.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const fonts: FontFaceSet | undefined = document.fonts;
  if (fonts?.ready) void fonts.ready.then(retheme);
  const onVisible = (): void => {
    // A hidden tab draws nothing; when it comes back the clock has not run on.
    last = 0;
    if (!document.hidden) ask();
  };
  document.addEventListener('visibilitychange', onVisible);
  resize();

  return {
    set(next, opts = {}) {
      if (dead) return;
      const t = now();
      const fresh = !!opts.fresh || !view;
      const headChanged = !view || view.head !== next.head;
      view = next;
      if (headChanged && W) {
        m = measure(W, H, next.head);
        outs = outputs(m);
      }
      // The lens: the fields the career reaches (and its standard's) are opened; a new one opens as it is reached.
      const reach = fieldsOf(model, next.chosen, next.standard);
      opened = new Set(reach);
      const table = tableOf(model, reach, next.anchor);
      if (fresh || reduce) {
        opening = null;
        lens = { ...m.lens, table, face: faceOf(next.anchor) };
      } else {
        lens = { ...m.lens, table: lens.table, face: faceOf(next.anchor) };
        if (table !== tableTo) opening = { from: Float64Array.from(lens.table), to: table, at: t };
      }
      tableTo = table;
      if (fresh) {
        fils.clear();
        flares.length = 0;
        flash = null;
        introAt = reduce ? -Infinity : t;
        rows = [];
      }
      // Which skills have a filament: the linked, and the standard's.
      const want = new Set<number>(next.chosen);
      if (next.standard) for (const s of next.standard) want.add(s);
      const born: Fil[] = [];
      for (const s of want) {
        const on = next.chosen.has(s);
        const std = !!next.standard?.has(s);
        let fil = fils.get(s);
        if (!fil) {
          fil = { s, g: skillGroup[s], level: S[s].level, on: false, std, path: EMPTY, sy: NaN, ty: 0, born: -Infinity, died: 0, phase: ((s * 0.6180339887) % 1 + 1) % 1, share: 1, shareOut: 1 };
          fils.set(s, fil);
        }
        fil.std = std;
        if (on && !fil.on) {
          fil.on = true;
          fil.died = 0;
          born.push(fil);
        } else if (!on && fil.on) {
          fil.on = false;
          fil.died = reduce ? 0 : t;
        }
      }
      for (const fil of fils.values()) {
        if (want.has(fil.s)) continue;
        if (fil.on) {
          fil.on = false;
          fil.died = reduce ? 0 : t;
        }
        fil.std = false;
        if (!fil.died) fils.delete(fil.s);
      }
      relayout(fresh);
      // Their light sets out one after another, in the column's order: a group's strands as a ripple, a whole career as it assembles.
      const order = new Map(rows.map((r, i) => [r.key, i]));
      born.sort((a, b) => (order.get(`g${a.g}`) ?? 0) - (order.get(`g${b.g}`) ?? 0) || a.s - b.s);
      const gap = fresh ? Math.min(46, 1500 / Math.max(1, born.length)) : Math.min(70, 420 / Math.max(1, born.length));
      born.forEach((fil, i) => {
        fil.born = reduce ? -Infinity : t + (fresh ? 380 : 0) + i * gap;
      });
      repath();
      dirty = true;
      if (reduce || held !== null) settle();
      else ask();
    },
    reveal(s) {
      if (dead) return;
      flash = { s, t0: now() };
      if (reduce) settle();
      else ask();
    },
    destroy() {
      if (dead) return;
      dead = true;
      if (raf) cancelAnimationFrame(raf);
      sized.disconnect();
      themed.disconnect();
      document.removeEventListener('visibilitychange', onVisible);
      stage.removeEventListener('pointermove', onMove);
      stage.removeEventListener('pointerdown', onDown);
      stage.removeEventListener('pointerup', onUp);
      stage.removeEventListener('pointerleave', onLeave);
      stage.removeEventListener('pointercancel', onCancel);
      stage.style.cursor = '';
    },
    hold(ms) {
      const from = held;
      held = ms;
      if (ms === null) {
        ask();
        return;
      }
      // Time is walked, not jumped, so everything that happens on the way happens.
      for (let t = from === null ? ms : Math.min(from, ms); ; t = Math.min(ms, t + 16)) {
        step(t, 16);
        if (t >= ms) break;
      }
      repath();
      dirty = false;
      drawBase(ms);
      drawLive(ms);
    },
    clock: now,
    stats: () => ({ frames: [...frames], cost: [...cost] }),
    resetStats() {
      frames.length = 0;
      cost.length = 0;
    },
    where() {
      const q: [number, number] = [0, 0];
      return {
        rows: rows.map((r) => ({ key: r.key, g: r.g, s: r.s, x: m.colX, y: r.at, tray: r.tray })),
        lens: { cx: lens.cx, cy: lens.cy, R: lens.R },
        outs: outs.map((o, i) => ({ ...o, n: [...fils.values()].filter((f) => f.on && f.level === i + 1).length })),
        strands: [...fils.values()]
          .filter((f) => f.on)
          .map((f) => {
            pointAt(f.path, f.path.land * 0.5, q);
            return { s: f.s, x: q[0], y: q[1] };
          }),
      };
    },
  };
}

const EMPTY: Path = { xy: new Float32Array(4), at: new Float32Array(2), n: 2, len: 0, land: 0, hub: 0, split: 0 };
