// Vercel serverless entry. Hands every /api/* request to the same Express app
// that `npm run dev` runs, so production and local serve identical routes.
import type { IncomingMessage, ServerResponse } from 'http';
import { app } from '../server/app.js';

/**
 * A preview deployment has no database of its own (its DATABASE_URL points nowhere, on purpose). So that a preview
 * of a change to the screens shows real records, a preview with no database reads the live site's public API:
 * GET only, no cookies sent, nothing written. Production and a preview that has a database never do this.
 */
const LIVE_API = 'https://www.o-10.com';

function previewWithoutDatabase(): boolean {
  if (process.env.VERCEL_ENV !== 'preview') return false;
  try {
    const host = new URL(process.env.DATABASE_URL ?? '').hostname;
    return host === '127.0.0.1' || host === 'localhost' || host === '';
  } catch {
    return true;
  }
}

async function readFromLive(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 403;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: 'This preview reads the live site and changes nothing.' }));
    return;
  }
  try {
    const answer = await fetch(LIVE_API + path, { headers: { accept: 'application/json', 'user-agent': 'archangel-preview' } });
    res.statusCode = answer.status;
    for (const name of ['content-type', 'cache-control', 'location']) {
      const value = answer.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    res.end(Buffer.from(await answer.arrayBuffer()));
  } catch {
    res.statusCode = 502;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: 'The live site did not answer.' }));
  }
}

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  // vercel.json rewrites /api/:path* -> /api and passes the matched segment
  // as ?path=... Rebuild the URL Express expects.
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pathParam = url.searchParams.get('path');
  if (pathParam !== null) {
    url.searchParams.delete('path');
    const rest = url.searchParams.toString();
    req.url = `/api/${pathParam.replace(/^\/+/, '')}${rest ? `?${rest}` : ''}`;
  }
  if (previewWithoutDatabase()) {
    void readFromLive(req, res, req.url ?? '/api');
    return;
  }
  app(req, res);
}
