'use strict';

const DEFAULT_STUN = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }
];

function createCoturnIceServers(deviceId, { crypto, env = process.env, now = Date.now } = {}) {
  const urls = String(env.PHONEBRIDGE_TURN_URLS || '')
    .split(',')
    .map(value => value.trim())
    .filter(value => /^(turn|turns):[^\s,]+$/i.test(value));
  const secret = String(env.PHONEBRIDGE_TURN_SHARED_SECRET || '');
  if (!urls.length || secret.length < 32 || typeof deviceId !== 'string' || !deviceId) {
    return DEFAULT_STUN;
  }

  const expiresAt = Math.floor(now() / 1000) + 10 * 60;
  const username = expiresAt + ':' + deviceId;
  const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
  return [...DEFAULT_STUN, { urls, username, credential }];
}

function validateIceServers(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 12) {
    throw new Error('TURN provider returned an invalid ICE server list.');
  }
  const result = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const urls = (Array.isArray(entry.urls) ? entry.urls : [entry.urls])
      .filter(url => typeof url === 'string' && /^(stun|turn|turns):[^\s]+$/i.test(url));
    if (!urls.length) continue;
    const server = { urls };
    if (typeof entry.username === 'string' && entry.username.length <= 512) server.username = entry.username;
    if (typeof entry.credential === 'string' && entry.credential.length <= 512) server.credential = entry.credential;
    if (server.username && !server.credential) continue;
    result.push(server);
  }
  if (!result.length || !result.some(server => server.urls.some(url => /^turns?:/i.test(url)))) {
    throw new Error('TURN provider did not return a usable relay server.');
  }
  return [...DEFAULT_STUN, ...result];
}

async function getIceServers(deviceId, { crypto, env = process.env, now = Date.now, fetchImpl = globalThis.fetch } = {}) {
  const providerUrl = String(env.PHONEBRIDGE_METERED_TURN_API_URL || '').trim();
  if (providerUrl) {
    const url = new URL(providerUrl);
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new Error('Metered TURN API URL must be a trusted HTTPS URL.');
    }
    if (typeof fetchImpl !== 'function') throw new Error('This server cannot contact the TURN provider.');
    const response = await fetchImpl(url, { method: 'GET', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('TURN provider credentials could not be retrieved.');
    return validateIceServers(await response.json());
  }
  return createCoturnIceServers(deviceId, { crypto, env, now });
}

module.exports = { createCoturnIceServers, getIceServers, validateIceServers };
