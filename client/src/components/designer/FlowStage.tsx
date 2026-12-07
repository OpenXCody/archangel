import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import type { AtlasModel } from '../atlas/model';
import { anchorFor, measure, partsOf, trayRoom, type Anchor, type Skills } from './flow';
import { createStage, type Pointed, type Stage, type StageView } from './stage';

/**
 * A career built on a stage by linking its bits: the skill groups stand in a
 * column at the left, and from each linked skill a strand of light runs
 * through the Atlas's wheel, seen at an angle as a lens, and out at the right
 * to its level. A press on a group's bit opens it into its skills; a press on
 * a skill, or on a group whose skills are all out, links it, and the light is
 * seen to arrive; a press on a strand lets it go. Under the career's own
 * groups stands a tray of groups that could be linked: what is built on what
 * the career has, the centre ring's twelve, and what the careers beside it
 * use (`nearby`).
 *
 * It keeps nothing of the career: it is given the skills linked (`chosen`)
 * and the standard it differs from (`standard`, null for a role of a
 * company's own), and says what was pressed (`onLink`). A skill the standard
 * has that is not linked stays as its dotted trace; one the standard lacks is
 * marked by its shape. The engine (`stage.ts`, `flow.ts`, `light.ts`) draws
 * every colour from the page's tokens, the light in the accent.
 */
export interface FlowStageProps {
  model: AtlasModel;
  /** The skills linked, by id. */
  chosen: readonly string[];
  /** The standard's skills, by id; null where there is no standard. */
  standard: readonly string[] | null;
  /** A press on the drawing: link these skills, or let them go. */
  onLink: (skillIds: string[], on: boolean) => void;
  /** The skill the list points at, by id: lit on the drawing. */
  point?: string | null;
  /** Skills the careers beside this one use, by id: their groups are offered in the tray. */
  nearby?: readonly string[];
  /** Changes when another career is drawn: the stage assembles again. */
  startKey: string;
  /** What a screen reader hears of the drawing. */
  label: string;
  className?: string;
}

export interface FlowStageHandle {
  /** Draw the eye to one skill: its group opened on the stage, its strand lit. */
  reveal: (skillId: string) => void;
}

function indexes(model: AtlasModel, ids: readonly string[]): Set<number> {
  const out = new Set<number>();
  for (const id of ids) {
    const s = model.skillById.get(id);
    if (s !== undefined) out.add(s);
  }
  return out;
}

const NONE: readonly string[] = [];

const FlowStage = forwardRef<FlowStageHandle, FlowStageProps>(function FlowStage(
  { model, chosen, standard, onLink, point = null, nearby = NONE, startKey, label, className },
  ref
) {
  const chosenSet: Skills = useMemo(() => indexes(model, chosen), [model, chosen]);
  const standardSet: Skills | null = useMemo(() => (standard ? indexes(model, standard) : null), [model, standard]);
  const hints: Skills = useMemo(() => indexes(model, nearby), [model, nearby]);

  const [open, setOpen] = useState(-1);
  const [pinned, setPinned] = useState<number[]>([]);
  const [size, setSize] = useState({ W: 0, H: 0 });

  // The wheel is turned to face the career it started from, once: it does not swing about as links are made.
  const turned = useRef<{ key: string; model: AtlasModel; anchor: Anchor } | null>(null);
  if (!turned.current || turned.current.key !== startKey || turned.current.model !== model) {
    turned.current = { key: startKey, model, anchor: anchorFor(model, standardSet ?? chosenSet) };
  }
  const anchor = turned.current.anchor;

  // Another career: nothing open, nothing pinned.
  const started = useRef(startKey);
  if (started.current !== startKey) {
    started.current = startKey;
    if (open !== -1) setOpen(-1);
    if (pinned.length) setPinned([]);
  }

  const parts = useMemo(() => {
    const m = measure(Math.max(1, size.W), Math.max(1, size.H), 0);
    return partsOf(model, chosenSet, standardSet, anchor, pinned, hints, (sources) => trayRoom(m, sources));
  }, [model, chosenSet, standardSet, anchor, pinned, hints, size]);

  const link = useCallback(
    (skills: number[], on: boolean) => {
      const moved = skills.filter((s) => chosenSet.has(s) !== on);
      if (!moved.length) return;
      // A group let go stays in sight, in the tray, so it can be linked again where it was left.
      const groups = [...new Set(moved.map((s) => model.skillGroup[s]))];
      if (!on) setPinned((pins) => [...groups.filter((g) => !pins.includes(g)), ...pins].slice(0, 6));
      onLink(
        moved.map((s) => model.S[s].id),
        on
      );
    },
    [chosenSet, model, onLink]
  );
  const toggleOpen = useCallback((g: number) => setOpen((now) => (now === g ? -1 : g)), []);

  const stageEl = useRef<HTMLDivElement>(null);
  const baseEl = useRef<HTMLCanvasElement>(null);
  const liveEl = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  // The stage is told what happened through the latest handlers, without being made again.
  const act = useRef({ link, toggleOpen });
  act.current = { link, toggleOpen };

  useLayoutEffect(() => {
    const el = stageEl.current;
    if (!el) return;
    const read = () => {
      const b = el.getBoundingClientRect();
      setSize((was) => {
        const next = { W: Math.round(b.width), H: Math.round(b.height) };
        return was.W === next.W && was.H === next.H ? was : next;
      });
    };
    read();
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  useEffect(() => {
    if (!stageEl.current || !baseEl.current || !liveEl.current) return;
    const made = createStage({
      base: baseEl.current,
      live: liveEl.current,
      stage: stageEl.current,
      model,
      onLink: (skills, on) => act.current.link(skills, on),
      onOpen: (g) => act.current.toggleOpen(g),
      onPoint: () => {},
    });
    stage.current = made;
    drawn.current = null;
    window.__designer = { stage: made, model };
    return () => {
      made.destroy();
      stage.current = null;
      if (window.__designer?.stage === made) delete window.__designer;
    };
  }, [model]);

  const pointed: Pointed | null = useMemo(() => {
    if (!point) return null;
    const s = model.skillById.get(point);
    return s === undefined ? null : { g: model.skillGroup[s], s };
  }, [model, point]);

  const drawn = useRef<string | null>(null);
  const reveal = useRef(-1);
  useEffect(() => {
    if (!stage.current || !size.W) return;
    const view: StageView = { chosen: chosenSet, standard: standardSet, parts, open, anchor, point: pointed, head: 0 };
    const fresh = drawn.current !== startKey;
    drawn.current = startKey;
    stage.current.set(view, { fresh });
    if (reveal.current >= 0) {
      stage.current.reveal(reveal.current);
      reveal.current = -1;
    }
  }, [chosenSet, standardSet, parts, open, anchor, pointed, size, startKey]);

  useImperativeHandle(
    ref,
    () => ({
      reveal: (skillId: string) => {
        const s = model.skillById.get(skillId);
        if (s === undefined) return;
        const g = model.skillGroup[s];
        setPinned((pins) => [g, ...pins.filter((pin) => pin !== g)].slice(0, 6));
        setOpen(g);
        reveal.current = s;
      },
    }),
    [model]
  );

  return (
    <div ref={stageEl} className={cn('designer-stage', className)} data-flow-stage data-flow-linked={chosenSet.size}>
      <canvas ref={baseEl} aria-hidden="true" />
      <canvas ref={liveEl} aria-hidden="true" />
      <p className="sr-only">{label}</p>
    </div>
  );
});

export default FlowStage;

declare global {
  interface Window {
    /** The device suite's reads of the stage: where things are drawn, and its clock. */
    __designer?: { stage: Stage; model: AtlasModel };
  }
}
