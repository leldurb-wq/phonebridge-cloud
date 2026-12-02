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
  constructor({ maxBufferedBytes = 512 * 1024, inviteMaxMs = 5 * 60 * 1000, maxPeers = 4000, maxHosts = 1000 } = {}) {
    this.hosts = new Map();
    this.peers = new Set();
    this.maxPeers = maxPeers;
    this.maxHosts = maxHosts;
    this.maxBufferedBytes = maxBufferedBytes;
    this.inviteMaxMs = inviteMaxMs;
    this.closed = false;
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
    return { hosts: this.hosts.size, peers: this.peers.size, activeTunnels: active };
  }
}

module.exports = { NativeRelayRegistry, sha256 };
