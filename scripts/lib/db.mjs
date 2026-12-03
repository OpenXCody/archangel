// One way for every script to open its database: postgres.js, over TCP as
// usual, or over a WebSocket on port 443 where port 5432 cannot be reached.
//
// Neon answers the Postgres protocol on wss://<endpoint host>/v2 as well as on
// 5432. A sandbox, a cloud session or a network that lets only HTTPS out
// (through a proxy) can then run the same scripts against production,
// transactions and cursors included, without a GitHub workflow.
//
// The WebSocket is used when DB_TRANSPORT=websocket, or, when DB_TRANSPORT is
// unset, for a Neon host while an HTTPS proxy is set (HTTPS_PROXY): the one
// case where 5432 is the port that is closed. DB_TRANSPORT=tcp forces TCP.
// Node reaches the proxy only with NODE_USE_ENV_PROXY=1 set when it starts;
// without it the script stops and says so.

import { Duplex } from 'node:stream';
import postgres from 'postgres';

/**
 * The connection string as the driver takes it. Neon's console adds
 * `channel_binding=require`, which is an instruction to libpq: this driver
 * would send it to the server as a setting, and the server knows none by that
 * name. It is dropped; everything else stays as written.
 */
export function connectionString(url) {
  const parsed = new URL(url);
  parsed.searchParams.delete('channel_binding');
  return parsed.toString();
}

/** Whether this connection goes over a WebSocket (see the head of the file). */
export function overWebSocket(url, env = process.env) {
  const chosen = (env.DB_TRANSPORT ?? '').trim().toLowerCase();
  if (chosen === 'websocket') return true;
  if (chosen === 'tcp') return false;
  if (chosen) throw new Error(`DB_TRANSPORT is "${env.DB_TRANSPORT}": it takes websocket or tcp.`);
  const host = new URL(url).hostname.toLowerCase();
  return host.endsWith('.neon.tech') && Boolean(env.HTTPS_PROXY || env.https_proxy);
}

/** The WebSocket address of a Neon endpoint: its own host (the pooler's name without "-pooler"), path /v2. */
export function webSocketAddress(url) {
  const host = new URL(url).hostname.replace('-pooler.', '.');
  return `wss://${host}/v2`;
}

/** A WebSocket as the duplex stream postgres.js reads and writes; writes made before it opens wait for it. */
function webSocketStream(address) {
  const ws = new WebSocket(address);
  ws.binaryType = 'arraybuffer';
  const waiting = [];
  const stream = new Duplex({
    read() {},
    write(chunk, _encoding, done) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(chunk);
        done();
      } else waiting.push([chunk, done]);
    },
    final(done) {
      ws.close();
      done();
    },
    destroy(error, done) {
      if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) ws.close();
      done(error);
    },
  });
  ws.onopen = () => {
    for (const [chunk, done] of waiting.splice(0)) {
      ws.send(chunk);
      done();
    }
  };
  ws.onmessage = (event) => stream.push(Buffer.from(event.data));
  ws.onerror = () => stream.destroy(new Error(`The WebSocket to ${address} failed.`));
  ws.onclose = () => {
    stream.push(null);
    stream.emit('close');
  };
  // postgres.js asks these of a TCP socket; it ends the connection only when readyState is 'open'.
  stream.setKeepAlive = () => stream;
  stream.setNoDelay = () => stream;
  Object.defineProperty(stream, 'readyState', { get: () => (ws.readyState === WebSocket.OPEN ? 'open' : 'closed') });
  return stream;
}

/**
 * The database as postgres.js, over TCP or a WebSocket. `options` are the
 * driver's own; `env` is read for DB_TRANSPORT, HTTPS_PROXY and
 * NODE_USE_ENV_PROXY.
 */
export function openDatabase(url, options = {}, env = process.env) {
  const target = connectionString(url);
  if (!overWebSocket(url, env)) return postgres(target, options);
  if ((env.HTTPS_PROXY || env.https_proxy) && env.NODE_USE_ENV_PROXY !== '1') {
    throw new Error('Reaching the database through the HTTPS proxy needs NODE_USE_ENV_PROXY=1 set when node starts (NODE_USE_ENV_PROXY=1 node scripts/…).');
  }
  const address = webSocketAddress(url);
  // Inside the WebSocket the Postgres protocol runs in the clear: the WebSocket itself is TLS.
  return postgres(target, { ...options, ssl: false, socket: () => webSocketStream(address) });
}
