import { fill, pen, readInk, type Ink, type Tone } from '../atlas/ink';

/**
 * The designer's light: the one reader of colour for its stage, in the manner
 * of the Atlas's ink (components/atlas/ink.ts), which it reads the inks and
 * the twelve hues through. It holds no colour: each is a token read from the
 * page, drawn at a strength. Beside the Atlas's it reads the hairlines. The
 * stage's light (`spark`: light in motion, a link being made, the live core)
 * is the accent, the career's one colour, as it is on the Atlas: no hue of its
 * own.
 *
 * Dark is light drawn on darkness: strokes add up, and a strand has a glow.
 * Light is ink on paper: fine lines that darken where they lie together, a
 * tint in place of a glow.
 */
export interface Light extends Ink {
  spark: Tone;
  line: Tone;
  strong: Tone;
  surface: Tone;
  /** The page itself: what a ring is filled with, so no line shows through it. */
  ground: Tone;
  /** Whether light is drawn on darkness (the dark theme). */
  dark: boolean;
}

export { fill, pen };
export type { Tone };

export function readLight(core: readonly string[]): Light {
  const ink = readInk(core);
  const cs = getComputedStyle(document.documentElement);
  const tone = (name: string, or: Tone): Tone => {
    const color = cs.getPropertyValue(name).trim();
    return color ? { color, alpha: 1 } : or;
  };
  return {
    ...ink,
    spark: ink.ac,
    line: tone('--line', ink.t3),
    strong: tone('--line-strong', ink.t3),
    surface: tone('--surface', ink.t3),
    ground: { color: ink.bg, alpha: 1 },
    dark: document.documentElement.getAttribute('data-theme') !== 'light',
  };
}

/** A tone at another strength. */
export const at = (tone: Tone, alpha: number): Tone => ({ color: tone.color, alpha });

/** A token's colour with its strength written into it, for a gradient's stop: a six-digit token only; any other is given whole. */
function stop(tone: Tone, alpha: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(tone.color)) return tone.color;
  return tone.color + Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, '0');
}

/**
 * A point of light as a picture: a tone falling off from its middle, drawn
 * once and kept. `size` is its radius in CSS pixels; `hard` is how much of
 * the radius is a solid heart.
 */
const sprites = new Map<string, HTMLCanvasElement>();
export function glow(tone: Tone, size: number, dpr: number, hard = 0.12): HTMLCanvasElement {
  const key = `${tone.color}/${size}/${dpr}/${hard}`;
  let sprite = sprites.get(key);
  if (sprite) return sprite;
  if (sprites.size > 80) sprites.clear();
  sprite = document.createElement('canvas');
  const px = Math.ceil(size * dpr);
  sprite.width = sprite.height = px * 2;
  const ctx = sprite.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(px, px, 0, px, px, px);
    g.addColorStop(0, stop(tone, 1));
    g.addColorStop(hard, stop(tone, 0.85));
    g.addColorStop(hard + (1 - hard) * 0.35, stop(tone, 0.22));
    g.addColorStop(1, stop(tone, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, px * 2, px * 2);
  }
  sprites.set(key, sprite);
  return sprite;
}

/** Draw a point of light at (x, y), `scale` of its size, at a strength. */
export function shine(ctx: CanvasRenderingContext2D, sprite: HTMLCanvasElement, x: number, y: number, size: number, alpha: number): void {
  if (alpha <= 0.003) return;
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(sprite, x - size, y - size, size * 2, size * 2);
}
