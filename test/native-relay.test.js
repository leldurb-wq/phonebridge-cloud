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

test('six-digit pairing code registers, redeems once, and then rejects reuse', async (t) => {
  const { connect } = await fixture(t);
  const key = randomHex();
  const host = await registerHost(connect, key);
  const capability = randomHex();
  const code = '483721';

  const ready = nextMessage(host, (m) => m && m.type === 'pairing-code-ready');
  host.send(JSON.stringify({ type: 'pairing-code-register', code, capabilityHash: hashHex(capability) }));
  const registered = (await ready).value;
  assert.equal(registered.expiresInSeconds, 300);
  assert.equal(registered.expiresAt - Date.now() >= 299000, true);

  const phone = await connect();
  const hostPaired = nextMessage(host, (m) => m && m.type === 'paired');
  const phonePaired = nextMessage(phone, (m) => m && m.type === 'paired');
  phone.send(JSON.stringify({ type: 'pairing-code-redeem', code, capability }));
  assert.equal((await hostPaired).value.mode, 'pair');
  assert.equal((await phonePaired).value.mode, 'pair');

  const replay = await connect();
  const replayError = nextMessage(replay, (m) => m && m.type === 'pairing-code-error');
  replay.send(JSON.stringify({ type: 'pairing-code-redeem', code, capability }));
  assert.equal((await replayError).value.error, 'pairing-code-used');
});

test('pending peers cannot register or cancel six-digit pairing codes', async (t) => {
  const { connect } = await fixture(t);
  const unauthorized = await connect();
  const registerError = nextMessage(unauthorized, (m) => m && m.type === 'error');
  unauthorized.send(JSON.stringify({
    type: 'pairing-code-register',
    code: '123456',
    capabilityHash: hashHex(randomHex()),
  }));
  assert.equal((await registerError).value.error, 'protocol');
});

test('incorrect and unauthorized six-digit redemption attempts are rejected', async (t) => {
  const { connect } = await fixture(t);
  const host = await registerHost(connect, randomHex());
  const capability = randomHex();
  host.send(JSON.stringify({ type: 'pairing-code-register', code: '219084', capabilityHash: hashHex(capability) }));
  await nextMessage(host, (m) => m && m.type === 'pairing-code-ready');

  const wrongCode = await connect();
  const wrongError = nextMessage(wrongCode, (m) => m && m.type === 'pairing-code-error');
  wrongCode.send(JSON.stringify({ type: 'pairing-code-redeem', code: '000000', capability }));
  assert.equal((await wrongError).value.error, 'pairing-code-not-found');

  const wrongCapability = await connect();
  const capabilityError = nextMessage(wrongCapability, (m) => m && m.type === 'pairing-code-error');
  wrongCapability.send(JSON.stringify({ type: 'pairing-code-redeem', code: '219084', capability: randomHex() }));
  assert.equal((await capabilityError).value.error, 'pairing-code-capability-invalid');

  const malformed = await connect();
  const malformedError = nextMessage(malformed, (m) => m && m.type === 'pairing-code-error');
  malformed.send(JSON.stringify({ type: 'pairing-code-redeem', code: 'abcdef', capability: '' }));
  assert.equal((await malformedError).value.error, 'pairing-code-invalid');
});

test('six-digit pairing codes expire and host cancellation invalidates them', async (t) => {
  const expiredFixture = await fixture(t, { pairingCodeMaxMs: 40 });
  const expiredHost = await registerHost(expiredFixture.connect, randomHex());
  const expiredCapability = randomHex();
  expiredHost.send(JSON.stringify({ type: 'pairing-code-register', code: '104827', capabilityHash: hashHex(expiredCapability) }));
  await nextMessage(expiredHost, (m) => m && m.type === 'pairing-code-ready');
  await new Promise((resolve) => setTimeout(resolve, 80));
  const expiredPhone = await expiredFixture.connect();
  const expiredError = nextMessage(expiredPhone, (m) => m && m.type === 'pairing-code-error');
  expiredPhone.send(JSON.stringify({ type: 'pairing-code-redeem', code: '104827', capability: expiredCapability }));
  assert.equal((await expiredError).value.error, 'pairing-code-expired');

  const cancelledFixture = await fixture(t);
  const cancelledHost = await registerHost(cancelledFixture.connect, randomHex());
  const cancelledCapability = randomHex();
  cancelledHost.send(JSON.stringify({ type: 'pairing-code-register', code: '732091', capabilityHash: hashHex(cancelledCapability) }));
  await nextMessage(cancelledHost, (m) => m && m.type === 'pairing-code-ready');
  const cancelled = nextMessage(cancelledHost, (m) => m && m.type === 'pairing-code-cancelled');
  cancelledHost.send(JSON.stringify({ type: 'pairing-code-cancel', code: '732091' }));
  assert.equal((await cancelled).value.cancelled, 1);
  const cancelledPhone = await cancelledFixture.connect();
  const cancelledError = nextMessage(cancelledPhone, (m) => m && m.type === 'pairing-code-error');
  cancelledPhone.send(JSON.stringify({ type: 'pairing-code-redeem', code: '732091', capability: cancelledCapability }));
  assert.equal((await cancelledError).value.error, 'pairing-code-cancelled');
});

test('pairing-code redemption is rate limited and host disconnection removes codes', async (t) => {
  const { connect } = await fixture(t);
  const host = await registerHost(connect, randomHex());
  const capability = randomHex();
  host.send(JSON.stringify({ type: 'pairing-code-register', code: '555012', capabilityHash: hashHex(capability) }));
  await nextMessage(host, (m) => m && m.type === 'pairing-code-ready');

  for (let attempt = 0; attempt < 10; attempt++) {
    const phone = await connect();
    const error = nextMessage(phone, (m) => m && m.type === 'pairing-code-error');
    phone.send(JSON.stringify({ type: 'pairing-code-redeem', code: '000000', capability }));
    await error;
  }
  const limited = await connect();
  const limitedError = nextMessage(limited, (m) => m && m.type === 'pairing-code-error');
  limited.send(JSON.stringify({ type: 'pairing-code-redeem', code: '555012', capability }));
  assert.equal((await limitedError).value.error, 'pairing-code-rate-limited');

  const disconnectFixture = await fixture(t);
  const disconnectHost = await registerHost(disconnectFixture.connect, randomHex());
  disconnectHost.send(JSON.stringify({ type: 'pairing-code-register', code: '848484', capabilityHash: hashHex(randomHex()) }));
  await nextMessage(disconnectHost, (m) => m && m.type === 'pairing-code-ready');
  disconnectHost.close();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const afterDisconnect = await disconnectFixture.connect();
  const offlineError = nextMessage(afterDisconnect, (m) => m && m.type === 'pairing-code-error');
  afterDisconnect.send(JSON.stringify({ type: 'pairing-code-redeem', code: '848484', capability: randomHex() }));
  assert.equal((await offlineError).value.error, 'pairing-code-cancelled');
});
