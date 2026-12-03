import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error a plain-Node script, untyped
import { overWebSocket, webSocketAddress, openDatabase } from '../../scripts/lib/db.mjs';

const neon = 'postgresql://u:p@ep-tiny-poetry-ahy55ubu-pooler.c-3.us-east-1.aws.neon.tech/neondb?sslmode=require';
const local = 'postgresql://u:p@localhost:5432/archangel';

test('a Neon host goes over the WebSocket only behind an HTTPS proxy, unless DB_TRANSPORT says', () => {
  assert.equal(overWebSocket(neon, {}), false);
  assert.equal(overWebSocket(neon, { HTTPS_PROXY: 'http://proxy:8080' }), true);
  assert.equal(overWebSocket(local, { HTTPS_PROXY: 'http://proxy:8080' }), false);
  assert.equal(overWebSocket(neon, { HTTPS_PROXY: 'http://proxy:8080', DB_TRANSPORT: 'tcp' }), false);
  assert.equal(overWebSocket(local, { DB_TRANSPORT: 'websocket' }), true);
  assert.throws(() => overWebSocket(neon, { DB_TRANSPORT: 'carrier pigeon' }), /websocket or tcp/);
});

test("the WebSocket is the endpoint's own host, path /v2", () => {
  assert.equal(webSocketAddress(neon), 'wss://ep-tiny-poetry-ahy55ubu.c-3.us-east-1.aws.neon.tech/v2');
});

test('behind a proxy, node must be started with NODE_USE_ENV_PROXY=1', () => {
  assert.throws(() => openDatabase(neon, {}, { HTTPS_PROXY: 'http://proxy:8080' }), /NODE_USE_ENV_PROXY=1/);
});
