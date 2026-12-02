'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { WebSocket, WebSocketServer } = require('ws');
const { NativeRelayRegistry, sha256 } = require('../agent/native-relay');

const id = 'a'.repeat(32);
const randomHex = (n = 32) => crypto.randomBytes(n).toString('hex');
const hashHex = (value) => sha256(Buffer.from(value, 'hex')).toString('hex');

function nextMessage(ws, predicate = () => true, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);
    const onMessage = (data, isBinary) => {
      let value = data;
      if (!isBinary) {
        try { value = JSON.parse(data.toString('utf8')); } catch (_) { value = data.toString('utf8'); }
      }
      if (!predicate(value, isBinary)) return;
      clearTimeout(timer);
      ws.off('message', onMessage);
      resolve({ value, isBinary });
    };
    ws.on('message', onMessage);
  });
}

async function fixture(t) {
  const httpServer = http.createServer();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
  const registry = new NativeRelayRegistry();
  httpServer.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => registry.attach(ws, req));
  });
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const address = httpServer.address();
  const url = `ws://127.0.0.1:${address.port}`;
  t.after(async () => {
    registry.close();
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => httpServer.close(resolve));
  });
  const connect = () => new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { perMessageDeflate: false });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
  return { connect };
}

async function registerHost(connect, key) {
  const host = await connect();
  const ready = nextMessage(host, (m) => m && m.type === 'ready');
  host.send(JSON.stringify({ type: 'host', id, keyHash: hashHex(key) }));
  await ready;
  return host;
}

test('single-use QR capability pairs sockets and forwards opaque binary frames', async (t) => {
  const { connect } = await fixture(t);
  const key = randomHex();
  const capability = randomHex();
  const host = await registerHost(connect, key);

  const inviteReady = nextMessage(host, (m) => m && m.type === 'invite-ready');
  host.send(JSON.stringify({ type: 'invite', capabilityHash: hashHex(capability), ttlMs: 60000 }));
  await inviteReady;

  const phone = await connect();
  const hostPaired = nextMessage(host, (m) => m && m.type === 'paired');
  const phonePaired = nextMessage(phone, (m) => m && m.type === 'paired');
  phone.send(JSON.stringify({ type: 'pair', id, capability }));
  assert.equal((await hostPaired).value.mode, 'pair');
  assert.equal((await phonePaired).value.mode, 'pair');

  const phoneReady = nextMessage(phone, (m) => m && m.type === 'tunnel-ready');
  host.send(JSON.stringify({ type: 'tunnel-ready' }));
  await phoneReady;

  const hostBinary = nextMessage(host, (_m, binary) => binary);
  phone.send(Buffer.from('client tls bytes'));
  assert.equal((await hostBinary).value.toString(), 'client tls bytes');

  const phoneBinary = nextMessage(phone, (_m, binary) => binary);
  host.send(Buffer.from('server tls bytes'));
  assert.equal((await phoneBinary).value.toString(), 'server tls bytes');

  const idle = nextMessage(host, (m) => m && m.type === 'idle');
  phone.close();
  await idle;

  const replay = await connect();
  const rejected = nextMessage(replay, (m) => m && m.type === 'error');
  replay.send(JSON.stringify({ type: 'pair', id, capability }));
  assert.equal((await rejected).value.error, 'invite-invalid');
});

test('saved relay key authenticates reconnect and an incorrect key is rejected', async (t) => {
  const { connect } = await fixture(t);
  const key = randomHex();
  const host = await registerHost(connect, key);
  const phone = await connect();
  const paired = nextMessage(host, (m) => m && m.type === 'paired');
  const phonePaired = nextMessage(phone, (m) => m && m.type === 'paired');
  phone.send(JSON.stringify({ type: 'join', id, key }));
  assert.equal((await paired).value.mode, 'session');
  assert.equal((await phonePaired).value.mode, 'session');

  const wrong = await connect();
  const rejected = nextMessage(wrong, (m) => m && m.type === 'error');
  wrong.send(JSON.stringify({ type: 'join', id, key: randomHex() }));
  assert.equal((await rejected).value.error, 'auth');
});

test('unknown hosts and concurrent phone joins are refused', async (t) => {
  const { connect } = await fixture(t);
  const unknown = await connect();
  const offlineError = nextMessage(unknown, (m) => m && m.type === 'error');
  unknown.send(JSON.stringify({ type: 'join', id, key: randomHex() }));
  assert.equal((await offlineError).value.error, 'host-offline');

  const key = randomHex();
  const host = await registerHost(connect, key);
  const first = await connect();
  const firstPaired = nextMessage(first, (m) => m && m.type === 'paired');
  const hostPaired = nextMessage(host, (m) => m && m.type === 'paired');
  first.send(JSON.stringify({ type: 'join', id, key }));
  await firstPaired;
  await hostPaired;

  const second = await connect();
  const busy = nextMessage(second, (m) => m && m.type === 'error');
  second.send(JSON.stringify({ type: 'join', id, key }));
  assert.equal((await busy).value.error, 'busy');
});
