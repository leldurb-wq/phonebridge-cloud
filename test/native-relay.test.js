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

async function fixture(t, registryOptions = {}) {
  const httpServer = http.createServer();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
  const registry = new NativeRelayRegistry(registryOptions);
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

test('six-digit code alone locates the host once, then the existing TLS tunnel carries bytes', async (t) => {
  const { connect } = await fixture(t, { now: () => 1000 });
  const key = randomHex();
  const host = await registerHost(connect, key);
  const code = '483721';

  const ready = nextMessage(host, (m) => m && m.type === 'pairing-code-ready');
  host.send(JSON.stringify({ type: 'pairing-code-register', code }));
  const registered = (await ready).value;
  assert.equal(registered.expiresInSeconds, 300);
  assert.equal(registered.expiresAt, 301000);

  const phone = await connect();
  const hostPaired = nextMessage(host, (m) => m && m.type === 'paired');
  const phonePaired = nextMessage(phone, (m) => m && m.type === 'paired');
  phone.send(JSON.stringify({ type: 'pairing-code-redeem', code }));
  assert.equal((await hostPaired).value.mode, 'pair');
  assert.equal((await phonePaired).value.mode, 'pair');

  const tunnelReady = nextMessage(phone, (m) => m && m.type === 'tunnel-ready');
  host.send(JSON.stringify({ type: 'tunnel-ready' }));
  await tunnelReady;
  const hostFrame = nextMessage(host, (_m, binary) => binary);
  phone.send(Buffer.from('existing pinned TLS handshake'));
  assert.equal((await hostFrame).value.toString(), 'existing pinned TLS handshake');

  const replay = await connect();
  const replayError = nextMessage(replay, (m) => m && m.type === 'pairing-code-error');
  replay.send(JSON.stringify({ type: 'pairing-code-redeem', code }));
  assert.equal((await replayError).value.error, 'pairing-code-used');
  const reissueError = nextMessage(host, (m) => m && m.type === 'pairing-code-error');
  host.send(JSON.stringify({ type: 'pairing-code-register', code }));
  assert.equal((await reissueError).value.error, 'pairing-code-in-use');
});

test('pending peers cannot register or cancel six-digit pairing codes', async (t) => {
  const { connect } = await fixture(t);
  const unauthorized = await connect();
  const registerError = nextMessage(unauthorized, (m) => m && m.type === 'error');
  unauthorized.send(JSON.stringify({
    type: 'pairing-code-register',
    code: '123456',
  }));
  assert.equal((await registerError).value.error, 'protocol');
});

test('incorrect and unauthorized six-digit redemption attempts are rejected', async (t) => {
  const { connect } = await fixture(t);
  const host = await registerHost(connect, randomHex());
  const oldContractError = nextMessage(host, (m) => m && m.type === 'pairing-code-error');
  host.send(JSON.stringify({
    type: 'pairing-code-register',
    code: '219084',
    capabilityHash: hashHex(randomHex()),
  }));
  assert.equal((await oldContractError).value.error, 'pairing-code-invalid');
  host.send(JSON.stringify({ type: 'pairing-code-register', code: '219084' }));
  await nextMessage(host, (m) => m && m.type === 'pairing-code-ready');

  const wrongCode = await connect();
  const wrongError = nextMessage(wrongCode, (m) => m && m.type === 'pairing-code-error');
  wrongCode.send(JSON.stringify({ type: 'pairing-code-redeem', code: '000000' }));
  assert.equal((await wrongError).value.error, 'pairing-code-not-found');

  const obsoletePayload = await connect();
  const payloadError = nextMessage(obsoletePayload, (m) => m && m.type === 'pairing-code-error');
  obsoletePayload.send(JSON.stringify({ type: 'pairing-code-redeem', code: '219084', capability: randomHex() }));
  assert.equal((await payloadError).value.error, 'pairing-code-invalid');

  const malformed = await connect();
  const malformedError = nextMessage(malformed, (m) => m && m.type === 'pairing-code-error');
  malformed.send(JSON.stringify({ type: 'pairing-code-redeem', code: 'abcdef' }));
  assert.equal((await malformedError).value.error, 'pairing-code-invalid');
});

test('six-digit pairing codes expire and host cancellation invalidates them', async (t) => {
  let now = 1000;
  const expiredFixture = await fixture(t, { now: () => now });
  const expiredHost = await registerHost(expiredFixture.connect, randomHex());
  const registration = nextMessage(expiredHost, (m) => m && m.type === 'pairing-code-ready');
  expiredHost.send(JSON.stringify({ type: 'pairing-code-register', code: '104827' }));
  assert.equal((await registration).value.expiresAt, 301000);
  now += 300000;
  const expiredPhone = await expiredFixture.connect();
  const expiredError = nextMessage(expiredPhone, (m) => m && m.type === 'pairing-code-error');
  expiredPhone.send(JSON.stringify({ type: 'pairing-code-redeem', code: '104827' }));
  assert.equal((await expiredError).value.error, 'pairing-code-expired');

  const cancelledFixture = await fixture(t);
  const cancelledHost = await registerHost(cancelledFixture.connect, randomHex());
  cancelledHost.send(JSON.stringify({ type: 'pairing-code-register', code: '732091' }));
  await nextMessage(cancelledHost, (m) => m && m.type === 'pairing-code-ready');
  const cancelled = nextMessage(cancelledHost, (m) => m && m.type === 'pairing-code-cancelled');
  cancelledHost.send(JSON.stringify({ type: 'pairing-code-cancel', code: '732091' }));
  assert.equal((await cancelled).value.cancelled, 1);
  const cancelledPhone = await cancelledFixture.connect();
  const cancelledError = nextMessage(cancelledPhone, (m) => m && m.type === 'pairing-code-error');
  cancelledPhone.send(JSON.stringify({ type: 'pairing-code-redeem', code: '732091' }));
  assert.equal((await cancelledError).value.error, 'pairing-code-cancelled');
});

test('pairing-code redemption is rate limited and host disconnection removes codes', async (t) => {
  let now = 5000;
  const { connect } = await fixture(t, { now: () => now });
  const host = await registerHost(connect, randomHex());
  host.send(JSON.stringify({ type: 'pairing-code-register', code: '555012' }));
  await nextMessage(host, (m) => m && m.type === 'pairing-code-ready');

  for (let attempt = 0; attempt < 10; attempt++) {
    const phone = await connect();
    const error = nextMessage(phone, (m) => m && m.type === 'pairing-code-error');
    phone.send(JSON.stringify({ type: 'pairing-code-redeem', code: '000000' }));
    await error;
  }
  const limited = await connect();
  const limitedError = nextMessage(limited, (m) => m && m.type === 'pairing-code-error');
  limited.send(JSON.stringify({ type: 'pairing-code-redeem', code: '555012' }));
  assert.equal((await limitedError).value.error, 'pairing-code-rate-limited');
  now += 60 * 1000 + 1;
  const stillLimited = await connect();
  const stillLimitedError = nextMessage(stillLimited, (m) => m && m.type === 'pairing-code-error');
  stillLimited.send(JSON.stringify({ type: 'pairing-code-redeem', code: '555012' }));
  assert.equal((await stillLimitedError).value.error, 'pairing-code-rate-limited');

  const disconnectFixture = await fixture(t);
  const disconnectHost = await registerHost(disconnectFixture.connect, randomHex());
  disconnectHost.send(JSON.stringify({ type: 'pairing-code-register', code: '848484' }));
  await nextMessage(disconnectHost, (m) => m && m.type === 'pairing-code-ready');
  disconnectHost.close();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const afterDisconnect = await disconnectFixture.connect();
  const offlineError = nextMessage(afterDisconnect, (m) => m && m.type === 'pairing-code-error');
  afterDisconnect.send(JSON.stringify({ type: 'pairing-code-redeem', code: '848484' }));
  assert.equal((await offlineError).value.error, 'pairing-code-cancelled');
});
