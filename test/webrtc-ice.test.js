'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createCoturnIceServers, getIceServers } = require('../lib/webrtc-ice');

test('WebRTC uses STUN only until a TURN service and shared secret are configured', () => {
  const servers = createCoturnIceServers('device-123', { crypto, env: {}, now: () => 1_700_000_000_000 });
  assert.equal(servers.length, 1);
  assert.ok(servers[0].urls.some(url => url.startsWith('stun:')));
});

test('WebRTC issues short-lived Coturn REST credentials for the paired device', () => {
  const now = 1_700_000_000_000;
  const secret = 'test-secret-that-is-longer-than-32-characters';
  const urls = 'turn:turn.example.test:3478?transport=udp,turns:turn.example.test:5349?transport=tcp';
  const servers = createCoturnIceServers('device-123', {
    crypto,
    now: () => now,
    env: { PHONEBRIDGE_TURN_URLS: urls, PHONEBRIDGE_TURN_SHARED_SECRET: secret }
  });
  assert.equal(servers.length, 2);
  const turn = servers[1];
  assert.deepEqual(turn.urls, urls.split(','));
  assert.equal(turn.username, '1700000600:device-123');
  assert.equal(turn.credential, crypto.createHmac('sha1', secret).update(turn.username).digest('base64'));
});

test('WebRTC rejects unsafe TURN URLs and refuses short shared secrets', () => {
  const env = {
    PHONEBRIDGE_TURN_URLS: 'https://not-a-turn-server.invalid,turn:turn.example.test:3478',
    PHONEBRIDGE_TURN_SHARED_SECRET: 'too-short'
  };
  const servers = createCoturnIceServers('device-123', { crypto, env });
  assert.equal(servers.length, 1);
});

test('Metered TURN credentials are fetched server-side and validated before returning to both peers', async () => {
  let requestedUrl = '';
  const servers = await getIceServers('device-123', {
    env: { PHONEBRIDGE_METERED_TURN_API_URL: 'https://phonebridge.metered.live/api/v1/turn/credentials?apiKey=private-test-key' },
    fetchImpl: async url => {
      requestedUrl = String(url);
      return {
        ok: true,
        json: async () => [
          { urls: 'turn:global.relay.metered.ca:80', username: 'short-lived-user', credential: 'short-lived-password' },
          { urls: ['turns:global.relay.metered.ca:443?transport=tcp'], username: 'short-lived-user', credential: 'short-lived-password' }
        ]
      };
    }
  });
  assert.match(requestedUrl, /^https:\/\//);
  assert.equal(servers.length, 3);
  assert.equal(servers[1].username, 'short-lived-user');
  assert.ok(servers[2].urls[0].startsWith('turns:'));
});

test('Metered TURN rejects non-HTTPS API URLs and malformed provider responses', async () => {
  await assert.rejects(() => getIceServers('device-123', {
    env: { PHONEBRIDGE_METERED_TURN_API_URL: 'http://unsafe.example.test/turn' },
    fetchImpl: async () => ({ ok: true, json: async () => [] })
  }), /trusted HTTPS/);
  await assert.rejects(() => getIceServers('device-123', {
    env: { PHONEBRIDGE_METERED_TURN_API_URL: 'https://turn.example.test/credentials' },
    fetchImpl: async () => ({ ok: true, json: async () => [{ urls: 'stun:stun.example.test:3478' }] })
  }), /usable relay server/);
});
