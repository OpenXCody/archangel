import type { Express } from 'express';

/**
 * Every route an Express app registers, as `{ method, path }`, read from the
 * app's own router stack: the routes on the app and those of every router it
 * mounts, with the mount's path in front. For the tests that hold what an
 * agent may reach (tests/unit/agents.unit.ts, tests/api/agents.sh).
 */

export interface RegisteredRoute {
  method: string;
  path: string;
}

interface Layer {
  name?: string;
  regexp?: RegExp & { fast_slash?: boolean };
  keys?: { name: string | number }[];
  route?: { path: string | string[]; methods: Record<string, boolean> };
  handle?: { stack?: Layer[] };
}

/** The path a router was mounted at, written back from the pattern Express made of it. */
function mountPath(layer: Layer): string {
  if (!layer.regexp || layer.regexp.fast_slash) return '';
  let index = 0;
  const keys = layer.keys ?? [];
  return layer.regexp.source
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    // A parameter: `(?:\/([^/]+?))`, or `(?:([^\/]+?))` in older versions.
    .replace(/\(\?:(\\\/)?\(\[\^\\?\/\]\+\?\)\)/g, (_all, slash: string | undefined) => `${slash ? '/' : ''}:${keys[index++]?.name ?? 'param'}`)
    .replace(/\\\//g, '/');
}

function walk(stack: Layer[], prefix: string, out: RegisteredRoute[]): void {
  for (const layer of stack) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const path of paths) {
        for (const method of Object.keys(layer.route.methods)) {
          if (method === '_all') continue;
          out.push({ method: method.toUpperCase(), path: `${prefix}${path === '/' ? '' : path}` || '/' });
        }
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      walk(layer.handle.stack, `${prefix}${mountPath(layer)}`, out);
    }
  }
}

export function registeredRoutes(app: Express): RegisteredRoute[] {
  const router = (app as unknown as { _router?: { stack: Layer[] } })._router;
  const out: RegisteredRoute[] = [];
  if (router) walk(router.stack, '', out);
  const seen = new Set<string>();
  return out.filter((route) => {
    const key = `${route.method} ${route.path}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A route's path with every parameter given a value, so it can be asked for. */
export function concretePath(path: string, value = '00000000-0000-4000-8000-000000000000'): string {
  return path.replace(/:[A-Za-z0-9_]+/g, value);
}
