import { forwardRef, useEffect, useImperativeHandle, useRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { NOTHING, type Hit, type Mode, type Selection } from './camera';
import type { AtlasModel } from './model';
import { createWheel, type Overlay, type ShownName, type Wheel } from './wheel';

/**
 * The Atlas's wheel standing inside a page (a company's roles, a role's
 * editor): the same engine as `/atlas` (wheel.ts), given a stage of the size
 * its place on the page has. It is a display: it draws the selection and what
 * is laid over it as it is told, and says what the pointer is on; a press does
 * something only where the page says what (`onChoose`).
 *
 * Unlike the Atlas's own stage, the page under it scrolls: a finger that
 * starts on the wheel moves the page (`[data-wheel-in-page]` in globals.css).
 */

/** What a script can ask an in-page wheel: the same reads the Atlas gives through `window.__atlas`. */
export interface WheelInPage {
  model: AtlasModel;
  shown: () => ShownName[];
  line: (skill: number) => [number, number, number, number];
  size: () => { W: number; H: number; dpr: number };
  mode: () => Mode;
  cam: () => { cx: number; cy: number; R: number; core: number };
}

declare global {
  interface Window {
    __wheel?: WheelInPage;
  }
}

export interface WheelStageHandle {
  /** What a list beside the wheel points at: lit on the wheel while it is. */
  point: (hit: Hit | null) => void;
}

interface WheelStageProps {
  model: AtlasModel;
  /** What is open on the wheel. Nothing, by default: the whole wheel at rest. */
  selection?: Selection;
  /** What is laid over it. */
  overlay?: Overlay | null;
  /** A press on the wheel or one of its names. Without it the wheel is only looked at. */
  onChoose?: (hit: Hit) => void;
  /** What the pointer is on (a fine pointer only), or null when it leaves. */
  onHover?: (hit: Hit | null) => void;
  /** What the drawing is, for a screen reader: the list beside it holds the same in words. */
  label: string;
  /** The stage's size: the wheel fills it. */
  className?: string;
  /** What stands over the wheel, inside its stage (a readout, a way back). */
  children?: ReactNode;
}

const WheelStage = forwardRef<WheelStageHandle, WheelStageProps>(function WheelStage(
  { model, selection = NOTHING, overlay = null, onChoose, onHover, label, className, children },
  ref
) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wheel = useRef<Wheel | null>(null);
  const fresh = useRef(true);
  // The wheel is made once for a model; what a press or the pointer does follows the page of the moment.
  const choose = useRef(onChoose);
  choose.current = onChoose;
  const hover = useRef(onHover);
  hover.current = onHover;

  useEffect(() => {
    if (!canvas.current || !stage.current || model.N === 0) return;
    const made = createWheel({
      canvas: canvas.current,
      stage: stage.current,
      model,
      onChoose: (hit) => choose.current?.(hit),
      onHover: (hit) => hover.current?.(hit),
    });
    wheel.current = made;
    fresh.current = true;
    window.__wheel = { model, shown: made.shown, line: made.line, size: made.size, mode: made.mode, cam: made.cam };
    return () => {
      made.destroy();
      wheel.current = null;
      delete window.__wheel;
      hover.current?.(null);
    };
  }, [model]);

  // On arrival the wheel stands as it is told at once; after that it turns there.
  useEffect(() => {
    if (!wheel.current) return;
    wheel.current.set(selection, overlay, { instant: fresh.current });
    fresh.current = false;
  }, [model, selection, overlay]);

  useImperativeHandle(ref, () => ({ point: (hit) => wheel.current?.point(hit) }), []);

  return (
    <div
      ref={stage}
      // The engine sets a pointer's hand over what it can read; on a wheel that is only looked at there is none.
      className={cn('atlas-stage', !onChoose && '!cursor-default', className)}
      data-wheel-in-page=""
      data-wheel-laid={overlay ? overlay.need.length : undefined}
      data-wheel-lit={overlay?.lit ? overlay.lit.size : undefined}
    >
      <canvas ref={canvas} role="img" aria-label={label} />
      {children}
    </div>
  );
});

export default WheelStage;
