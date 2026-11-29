'use strict';

const net = require('node:net');

function startRemoteDesktopClient({ cloudUrl, getCredentials, getPassword, report, port = 5900 }) {
  let WebSocket;
  try { WebSocket = require('ws'); } catch (error) { report?.('remote-desktop-runtime-missing', error); return { close() {} }; }
  let stopped = false;
  let timer = null;
  let currentSocket = null;
  let currentWs = null;
  let retryMs = 2000;
  let vncGeneration = 0;

  function schedule() {
    if (stopped || timer) return;
    timer = setTimeout(() => { timer = null; void connectTunnel(); }, retryMs);
    retryMs = Math.min(30000, Math.round(retryMs * 1.6));
  }

  function disconnectVnc(ws) {
    vncGeneration++;
    if (currentSocket) {
      currentSocket.destroy();
      currentSocket = null;
    }
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'closed' }));
  }

  function connectVnc(ws) {
    if (currentSocket && !currentSocket.destroyed) return;
    const generation = ++vncGeneration;
    const tcp = net.connect({ host: '127.0.0.1', port });
    currentSocket = tcp;
    tcp.pause();
    tcp.once('connect', () => {
      if (stopped || ws !== currentWs || ws.readyState !== WebSocket.OPEN || generation !== vncGeneration) {
        tcp.destroy();
        return;
      }
      // The relay holds the viewer's initial RFB bytes until it receives this ready marker.
      ws.send(JSON.stringify({ type: 'ready' }));
      tcp.resume();
      report?.('remote-desktop-vnc-connected');
    });
    tcp.on('data', chunk => {
      if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 4 * 1024 * 1024) {
        tcp.destroy();
        return;
      }
      ws.send(chunk, { binary: true });
    });
    tcp.on('error', error => {
      if (!stopped) report?.('remote-desktop-vnc-socket', error);
      if (currentSocket === tcp) currentSocket = null;
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'closed' }));
    });
    tcp.on('close', () => {
      if (currentSocket === tcp) currentSocket = null;
      if (ws.readyState === WebSocket.OPEN && generation === vncGeneration) ws.send(JSON.stringify({ type: 'closed' }));
    });
  }

  async function connectTunnel() {
    if (stopped) return;
    const credentials = getCredentials();
    if (!credentials?.deviceId || !credentials?.agentToken) return schedule();
    const endpoint = new URL('/api/remote-desktop/agent?deviceId=' + encodeURIComponent(credentials.deviceId), cloudUrl);
    endpoint.protocol = 'wss:';
    const ws = new WebSocket(endpoint, {
      headers: { Authorization: 'Bearer ' + credentials.agentToken },
      perMessageDeflate: false,
      maxPayload: 8 * 1024 * 1024
    });
    currentWs = ws;
    ws.on('open', () => {
      retryMs = 2000;
      report?.('remote-desktop-tunnel-connected');
    });
    ws.on('message', (data, isBinary) => {
      if (!isBinary) {
        let control;
        try { control = JSON.parse(data.toString()); } catch (_) { return ws.close(1003, 'Invalid relay control message'); }
        if (control.type === 'get-password' && /^[a-f0-9]{32}$/.test(control.requestId || '')) {
          let password = '';
          try { password = String(getPassword?.() || ''); } catch (error) { report?.('remote-desktop-password-read-failed', error); }
          ws.send(JSON.stringify({ type: 'password-response', requestId: control.requestId, password }));
          return;
        }
        if (control.type === 'connect') return connectVnc(ws);
        if (control.type === 'disconnect') return disconnectVnc(ws);
        return ws.close(1003, 'Unknown relay control message');
      }
      if (!currentSocket || currentSocket.destroyed || !currentSocket.writable) return ws.close(1011, 'Local VNC server is not connected');
      if (currentSocket.writableLength > 4 * 1024 * 1024) return ws.close(1013, 'Local VNC server is too slow');
      currentSocket.write(data);
    });
    ws.on('error', error => { if (!stopped) report?.('remote-desktop-tunnel-error', error); });
    ws.on('close', () => {
      if (currentWs === ws) currentWs = null;
      disconnectVnc(null);
      if (!stopped) {
        report?.('remote-desktop-tunnel-disconnected');
        schedule();
      }
    });
  }

  void connectTunnel();
  return {
    close() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      disconnectVnc(null);
      currentWs?.close(1000, 'PhoneBridge connector stopping');
      currentWs = null;
    }
  };
}

module.exports = { startRemoteDesktopClient };
