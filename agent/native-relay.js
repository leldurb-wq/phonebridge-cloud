'use strict';

const crypto = require('node:crypto');

const ID = /^[0-9a-f]{32}$/i;
const HASH = /^[0-9a-f]{64}$/i;
const OPEN = 1;

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest();
}

function equalHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !HASH.test(a) || !HASH.test(b)) return false;
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function sendJson(peer, value) {
  if (!peer || peer.ws.readyState !== OPEN) return false;
  try {
    peer.ws.send(JSON.stringify(value), { compress: false });
    return true;
  } catch (_) {
    return false;
  }
}

class NativeRelayRegistry {
  constructor({ maxBufferedBytes = 512 * 1024, inviteMaxMs = 5 * 60 * 1000, pairingCodeMaxMs = 5 * 60 * 1000, maxPeers = 4000, maxHosts = 1000 } = {}) {
    this.hosts = new Map();
    this.peers = new Set();
    this.pairingCodes = new Map();
    this.pairingCodeStates = new Map();
    this.redemptionAttempts = new Map();
    this.maxPeers = maxPeers;
    this.maxHosts = maxHosts;
    this.maxBufferedBytes = maxBufferedBytes;
    this.inviteMaxMs = inviteMaxMs;
    this.pairingCodeMaxMs = pairingCodeMaxMs;
    this.closed = false;
    this._pairingCleanup = setInterval(() => this._cleanupPairingCodes(), 30 * 1000);
    if (typeof this._pairingCleanup.unref === 'function') this._pairingCleanup.unref();
  }

  attach(ws, req) {
    if (this.closed || this.peers.size >= this.maxPeers) {
      if (ws.readyState === OPEN) ws.close(1013, 'Relay capacity reached');
      return null;
    }
    const peer = {
      ws,
      role: 'pending',
      id: '',
      keyHash: '',
      inviteHash: '',
      inviteExpiresAt: 0,
      active: null,
      host: null,
      tunnelReady: false,
      address: String(req?.socket?.remoteAddress || '').slice(0, 80),
    };
    this.peers.add(peer);
    ws.on('message', (data, isBinary) => this._onMessage(peer, data, isBinary));
    ws.on('close', () => this._detach(peer));
    ws.on('error', () => this._detach(peer));
    return peer;
  }

  _onMessage(peer, data, isBinary) {
    if (this.closed || peer.ws.readyState !== OPEN) return;
    if (peer.role === 'pending') {
      if (isBinary) return this._reject(peer, 'protocol');
      let message;
      try {
        message = JSON.parse(data.toString('utf8'));
      } catch (_) {
        return this._reject(peer, 'protocol');
      }
      if (!message || typeof message !== 'object' || Array.isArray(message)) return this._reject(peer, 'protocol');
      if (message.type === 'host') return this._registerHost(peer, message);
      if (message.type === 'join' || message.type === 'pair') return this._join(peer, message);
      if (['pairing-code-redeem', 'code-redeem', 'redeem-code'].includes(message.type)) {
        return this._redeemPairingCode(peer, message);
      }
      return this._reject(peer, 'protocol');
    }

    if (peer.role === 'host') {
      if (!isBinary) return this._hostControl(peer, data);
      return this._forward(peer, data);
    }
    if (peer.role === 'phone') {
      if (!isBinary || !peer.tunnelReady) return this._reject(peer, 'protocol');
      return this._forward(peer, data);
    }
  }

  _registerHost(peer, message) {
    const id = String(message.id || '');
    const keyHash = String(message.keyHash || '');
    if (!ID.test(id) || !HASH.test(keyHash)) return this._reject(peer, 'auth');
    const existing = this.hosts.get(id);
    if (!existing && this.hosts.size >= this.maxHosts) return this._reject(peer, 'capacity');
    if (existing && existing !== peer) {
      if (existing.keyHash !== keyHash) return this._reject(peer, 'host-conflict');
      this._detach(existing);
      if (existing.ws.readyState === OPEN) existing.ws.close(1012, 'Host reconnected');
    }
    peer.role = 'host';
    peer.id = id;
    peer.keyHash = keyHash.toLowerCase();
    this.hosts.set(id, peer);
    sendJson(peer, { type: 'ready', heartbeatSeconds: 30 });
  }

  _hostControl(peer, data) {
    let message;
    try {
      message = JSON.parse(data.toString('utf8'));
    } catch (_) {
      return this._reject(peer, 'protocol');
    }
    if (!message || typeof message !== 'object' || Array.isArray(message)) return this._reject(peer, 'protocol');

    if (['pairing-code-register', 'code-register', 'register-code'].includes(message.type)) {
      return this._registerPairingCode(peer, message);
    }

    if (['pairing-code-cancel', 'code-cancel', 'cancel-code'].includes(message.type)) {
      return this._cancelPairingCode(peer, message);
    }

    if (message.type === 'invite') {
      const capabilityHash = String(message.capabilityHash || '');
      const ttl = Number(message.ttlMs);
      if (!HASH.test(capabilityHash) || !Number.isFinite(ttl) || ttl < 1000 || ttl > this.inviteMaxMs) {
        return sendJson(peer, { type: 'error', error: 'invalid-invite' });
      }
      peer.inviteHash = capabilityHash.toLowerCase();
      peer.inviteExpiresAt = Date.now() + ttl;
      return sendJson(peer, { type: 'invite-ready', expiresAt: peer.inviteExpiresAt });
    }

    if (message.type === 'tunnel-ready') {
      const phone = peer.active;
      if (!phone || phone.role !== 'phone' || phone.ws.readyState !== OPEN) return;
      peer.tunnelReady = true;
      phone.tunnelReady = true;
      return sendJson(phone, { type: 'tunnel-ready' });
    }

    if (message.type === 'release') {
      return this._release(peer, 'host-released');
    }

    return this._reject(peer, 'protocol');
  }

  _registerPairingCode(host, message) {
    const code = String(message.code || '');
    const capabilityHash = String(message.capabilityHash || '');
    if (!/^\d{6}$/.test(code) || !HASH.test(capabilityHash)) {
      return sendJson(host, { type: 'pairing-code-error', error: 'pairing-code-invalid' });
    }
    const codeHash = sha256(Buffer.from(code, 'ascii')).toString('hex');
    const existing = this.pairingCodes.get(codeHash);
    if (existing && existing.host !== host) {
      return sendJson(host, { type: 'pairing-code-error', error: 'pairing-code-in-use' });
    }
    const expiresAt = Date.now() + this.pairingCodeMaxMs;
    this.pairingCodes.set(codeHash, {
      host,
      codeHash,
      capabilityHash: capabilityHash.toLowerCase(),
      expiresAt,
    });
    this.pairingCodeStates.delete(codeHash);
    return sendJson(host, {
      type: 'pairing-code-ready',
      expiresAt,
      expiresInSeconds: 300,
    });
  }

  _cancelPairingCode(host, message) {
    let cancelled = 0;
    const requested = String(message.code || '');
    if (requested) {
      if (!/^\d{6}$/.test(requested)) {
        return sendJson(host, { type: 'pairing-code-error', error: 'pairing-code-invalid' });
      }
      const codeHash = sha256(Buffer.from(requested, 'ascii')).toString('hex');
      const current = this.pairingCodes.get(codeHash);
      if (current && current.host === host) {
        this.pairingCodes.delete(codeHash);
        this.pairingCodeStates.set(codeHash, { status: 'cancelled', expiresAt: Date.now() + 5 * 60 * 1000 });
        cancelled = 1;
      }
    } else {
      for (const [codeHash, current] of this.pairingCodes) {
        if (current.host === host) {
          this.pairingCodes.delete(codeHash);
          this.pairingCodeStates.set(codeHash, { status: 'cancelled', expiresAt: Date.now() + 5 * 60 * 1000 });
          cancelled++;
        }
      }
    }
    return sendJson(host, { type: 'pairing-code-cancelled', cancelled });
  }

  _checkPairingRedemptionLimit(peer) {
    const now = Date.now();
    const address = peer.address || 'unknown';
    let bucket = this.redemptionAttempts.get(address);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + 60 * 1000, lockedUntil: 0 };
      this.redemptionAttempts.set(address, bucket);
    }
    if (bucket.lockedUntil > now) return false;
    if (bucket.count >= 10) {
      bucket.lockedUntil = now + 5 * 60 * 1000;
      return false;
    }
    bucket.count++;
    return true;
  }

  _redeemPairingCode(peer, message) {
    if (!this._checkPairingRedemptionLimit(peer)) {
      sendJson(peer, { type: 'pairing-code-error', error: 'pairing-code-rate-limited' });
      return this._reject(peer, 'pairing-code-rate-limited');
    }
    const code = String(message.code || '');
    const capability = String(message.capability || '');
    if (!/^\d{6}$/.test(code) || !/^[0-9a-f]{64}$/i.test(capability)) {
      sendJson(peer, { type: 'pairing-code-error', error: 'pairing-code-invalid' });
      return this._reject(peer, 'pairing-code-invalid');
    }
    const codeHash = sha256(Buffer.from(code, 'ascii')).toString('hex');
    const state = this.pairingCodeStates.get(codeHash);
    if (state && state.status === 'used') {
      sendJson(peer, { type: 'pairing-code-error', error: 'pairing-code-used' });
      return this._reject(peer, 'pairing-code-used');
    }
    if (state && state.status === 'cancelled') {
      sendJson(peer, { type: 'pairing-code-error', error: 'pairing-code-cancelled' });
      return this._reject(peer, 'pairing-code-cancelled');
    }
    const current = this.pairingCodes.get(codeHash);
    if (!current) {
      sendJson(peer, { type: 'pairing-code-error', error: 'pairing-code-not-found' });
      return this._reject(peer, 'pairing-code-not-found');
    }
    if (Date.now() > current.expiresAt) {
      this.pairingCodes.delete(codeHash);
      this.pairingCodeStates.set(codeHash, { status: 'expired', expiresAt: Date.now() + 5 * 60 * 1000 });
      sendJson(peer, { type: 'pairing-code-error', error: 'pairing-code-expired' });
      return this._reject(peer, 'pairing-code-expired');
    }
    const host = current.host;
    if (!host || host.ws.readyState !== OPEN || this.hosts.get(host.id) !== host) {
      this.pairingCodes.delete(codeHash);
      this.pairingCodeStates.set(codeHash, { status: 'expired', expiresAt: Date.now() + 5 * 60 * 1000 });
      sendJson(peer, { type: 'pairing-code-error', error: 'host-offline' });
      return this._reject(peer, 'host-offline');
    }
    if (!equalHex(sha256(Buffer.from(capability, 'hex')).toString('hex'), current.capabilityHash)) {
      sendJson(peer, { type: 'pairing-code-error', error: 'pairing-code-capability-invalid' });
      return this._reject(peer, 'pairing-code-capability-invalid');
    }
    if (host.active) {
      sendJson(peer, { type: 'pairing-code-error', error: 'busy' });
      return this._reject(peer, 'busy');
    }

    this.pairingCodes.delete(codeHash);
    this.pairingCodeStates.set(codeHash, { status: 'used', expiresAt: Date.now() + 5 * 60 * 1000 });
    peer.role = 'phone';
    peer.id = host.id;
    peer.host = host;
    host.active = peer;
    host.tunnelReady = false;
    peer.tunnelReady = false;
    sendJson(host, { type: 'pairing-code-redeemed' });
    sendJson(host, { type: 'paired', mode: 'pair' });
    sendJson(peer, { type: 'paired', mode: 'pair' });
  }

  _cleanupPairingCodes() {
    const now = Date.now();
    for (const [codeHash, current] of this.pairingCodes) {
      if (current.expiresAt <= now) {
        this.pairingCodes.delete(codeHash);
        this.pairingCodeStates.set(codeHash, { status: 'expired', expiresAt: now + 5 * 60 * 1000 });
      }
    }
    for (const [codeHash, state] of this.pairingCodeStates) {
      if (state.expiresAt <= now) this.pairingCodeStates.delete(codeHash);
    }
    for (const [address, bucket] of this.redemptionAttempts) {
      if (bucket.resetAt <= now && bucket.lockedUntil <= now) this.redemptionAttempts.delete(address);
    }
  }

  _join(peer, message) {
    const id = String(message.id || '');
    if (!ID.test(id)) return this._reject(peer, 'auth');
    const host = this.hosts.get(id);
    if (!host || host.ws.readyState !== OPEN) {
      return this._reject(peer, 'host-offline');
    }
    let mode;
    let capability = '';
    if (message.type === 'pair') {
      capability = String(message.capability || '');
      if (!HASH.test(capability) || !host.inviteHash || Date.now() > host.inviteExpiresAt ||
          !equalHex(sha256(Buffer.from(capability, 'hex')).toString('hex'), host.inviteHash)) {
        return this._reject(peer, 'invite-invalid');
      }
      mode = 'pair';
    } else {
      const key = String(message.key || '');
      if (!HASH.test(key) || !equalHex(sha256(Buffer.from(key, 'hex')).toString('hex'), host.keyHash)) {
        return this._reject(peer, 'auth');
      }
      mode = 'session';
    }

    if (host.active) return this._reject(peer, 'busy');
    if (mode === 'pair') {
      // A QR invitation can be used exactly once, even if the phone drops immediately afterwards.
      host.inviteHash = '';
      host.inviteExpiresAt = 0;
      sendJson(host, { type: 'invite-consumed' });
    }

    peer.role = 'phone';
    peer.id = id;
    peer.host = host;
    host.active = peer;
    host.tunnelReady = false;
    peer.tunnelReady = false;
    sendJson(host, { type: 'paired', mode });
    sendJson(peer, { type: 'paired', mode });
  }

  _forward(from, data) {
    const to = from.role === 'host' ? from.active : from.host;
    if (!to || to.ws.readyState !== OPEN || !from.tunnelReady || !to.tunnelReady) {
      return this._release(from.role === 'host' ? from : from.host, 'tunnel-not-ready');
    }
    if (to.ws.bufferedAmount > this.maxBufferedBytes) {
      return this._release(from.role === 'host' ? from : from.host, 'backpressure');
    }
    try {
      to.ws.send(data, { binary: true, compress: false }, (error) => {
        if (error) this._release(from.role === 'host' ? from : from.host, 'forward-failed');
      });
    } catch (_) {
      this._release(from.role === 'host' ? from : from.host, 'forward-failed');
    }
  }

  _release(host, reason) {
    if (!host || host.role !== 'host') return;
    const phone = host.active;
    host.active = null;
    host.tunnelReady = false;
    if (phone) {
      phone.host = null;
      phone.tunnelReady = false;
      if (phone.ws.readyState === OPEN) phone.ws.close(1000, String(reason || 'released').slice(0, 80));
    }
    if (host.ws.readyState === OPEN) sendJson(host, { type: 'idle', reason: String(reason || 'released').slice(0, 80) });
  }

  _detach(peer) {
    if (!peer || peer.detached) return;
    peer.detached = true;
    this.peers.delete(peer);
    if (peer.role === 'host') {
      for (const [codeHash, current] of this.pairingCodes) {
        if (current.host === peer) {
          this.pairingCodes.delete(codeHash);
          this.pairingCodeStates.set(codeHash, { status: 'cancelled', expiresAt: Date.now() + 5 * 60 * 1000 });
        }
      }
      if (this.hosts.get(peer.id) === peer) this.hosts.delete(peer.id);
      this._release(peer, 'host-disconnected');
    } else if (peer.role === 'phone' && peer.host) {
      const host = peer.host;
      if (host.active === peer) {
        host.active = null;
        host.tunnelReady = false;
        if (host.ws.readyState === OPEN) sendJson(host, { type: 'idle', reason: 'phone-disconnected' });
      }
      peer.host = null;
    }
  }

  _reject(peer, reason) {
    sendJson(peer, { type: 'error', error: String(reason || 'rejected') });
    if (peer.ws.readyState === OPEN) peer.ws.close(1008, 'Rejected');
  }

  close() {
    this.closed = true;
    if (this._pairingCleanup) clearInterval(this._pairingCleanup);
    this.pairingCodes.clear();
    this.pairingCodeStates.clear();
    this.redemptionAttempts.clear();
    for (const peer of Array.from(this.peers)) {
      if (peer.role === 'host') this._release(peer, 'relay-shutdown');
      this._detach(peer);
      if (peer.ws.readyState === OPEN) peer.ws.close(1001, 'Relay shutting down');
    }
    this.hosts.clear();
    this.peers.clear();
  }

  stats() {
    let active = 0;
    for (const host of this.hosts.values()) if (host.active) active++;
    return {
      hosts: this.hosts.size,
      peers: this.peers.size,
      activeTunnels: active,
      pairingCodes: this.pairingCodes.size,
    };
  }
}

module.exports = { NativeRelayRegistry, sha256 };
