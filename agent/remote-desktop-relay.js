'use strict';

const { WebSocketServer, WebSocket } = require('ws');

const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AGENT_TOKEN = /^[A-Za-z0-9_-]{40,50}$/;
const MAX_PAYLOAD = 8 * 1024 * 1024;
const MAX_BUFFERED = 4 * 1024 * 1024;
const MAX_PENDING_VIEWER_BYTES = 1024 * 1024;
const TICKET_TTL = 60 * 1000;

function installRemoteDesktopRelay({ app, httpServer, crypto, supabaseAdmin, requireOwner, hasDeviceAccess, rateLimit }) {
  const agents = new Map();
  const viewers = new Map();
  const tickets = new Map();
  const pendingPasswordRequests = new Map();
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD, perMessageDeflate: false });

  const expireTickets = () => {
    const now = Date.now();
    for (const [ticket, grant] of tickets) if (grant.expiresAt <= now) tickets.delete(ticket);
  };
  const ticketTimer = setInterval(expireTickets, 15000);
  ticketTimer.unref?.();

  app.post('/api/remote-desktop/tickets', rateLimit(12, 60000), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = await requireOwner(req, res);
    if (!user) return;
    const deviceId = String(req.body?.deviceId || '');
    if (!DEVICE_ID.test(deviceId)) return res.status(400).json({ ok: false, error: 'Choose a paired computer first.' });
    try {
      if (!await hasDeviceAccess(user.id, deviceId)) return res.status(404).json({ ok: false, error: 'That computer is not paired to this account.' });
      const agent = agents.get(deviceId);
      if (!agent || agent.readyState !== WebSocket.OPEN) return res.status(409).json({ ok: false, error: 'The Windows connector is not connected for remote desktop yet.' });
      const requestId = crypto.randomBytes(16).toString('hex');
      const password = await new Promise(resolve => {
        const timer = setTimeout(() => {
          pendingPasswordRequests.delete(requestId);
          resolve(null);
        }, 12000);
        pendingPasswordRequests.set(requestId, value => {
          clearTimeout(timer);
          pendingPasswordRequests.delete(requestId);
          resolve(value);
        });
        agent.send(JSON.stringify({ type: 'get-password', requestId }));
      });
      if (typeof password !== 'string' || !/^[A-Za-z0-9]{8}$/.test(password)) {
        return res.status(409).json({ ok: false, error: 'Remote desktop is not configured on this computer yet. Start the latest PhoneBridge Windows connector and try again.' });
      }
      const ticket = crypto.randomBytes(32).toString('base64url');
      tickets.set(ticket, { userId: user.id, deviceId, expiresAt: Date.now() + TICKET_TTL });
      return res.status(201).json({ ok: true, ticket, password, expiresAt: new Date(Date.now() + TICKET_TTL).toISOString() });
    } catch (_) {
      return res.status(503).json({ ok: false, error: 'Could not open a private remote desktop session.' });
    }
  });

  function rejectUpgrade(socket, status, message) {
    if (socket.destroyed) return;
    socket.write('HTTP/1.1 ' + status + ' ' + message + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    socket.destroy();
  }

  httpServer.on('upgrade', async (req, socket, head) => {
    let url;
    try { url = new URL(req.url, 'http://phonebridge.internal'); } catch (_) { return rejectUpgrade(socket, 400, 'Bad Request'); }
    if (!['/api/remote-desktop/agent', '/api/remote-desktop/viewer'].includes(url.pathname)) return;

    if (url.pathname.endsWith('/agent')) {
      const deviceId = url.searchParams.get('deviceId') || '';
      const token = /^Bearer ([A-Za-z0-9_-]{40,50})$/.exec(req.headers.authorization || '')?.[1] || '';
      if (!supabaseAdmin || !DEVICE_ID.test(deviceId) || !AGENT_TOKEN.test(token)) return rejectUpgrade(socket, 401, 'Unauthorized');
      try {
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const { data, error } = await supabaseAdmin.from('device_agents').select('device_id').eq('device_id', deviceId).eq('token_hash', tokenHash).eq('enabled', true).maybeSingle();
        if (error || !data) return rejectUpgrade(socket, 401, 'Unauthorized');
        wss.handleUpgrade(req, socket, head, ws => {
          const previous = agents.get(deviceId);
          if (previous && previous !== ws && previous.readyState === WebSocket.OPEN) previous.close(4001, 'Replaced by a newer connector');
          agents.set(deviceId, ws);
          ws.isPhoneBridgeAlive = true;
          ws.on('pong', () => { ws.isPhoneBridgeAlive = true; });
          ws.on('message', (data, isBinary) => { 
            if (!isBinary) {
              let control;
              try { control = JSON.parse(data.toString()); } catch (_) { return ws.close(1003, 'Invalid relay control message'); }
              if (control.type === 'password-response' && typeof control.requestId === 'string') {
                const resolvePassword = pendingPasswordRequests.get(control.requestId);
                if (resolvePassword) resolvePassword(typeof control.password === 'string' ? control.password : null);
                return;
              }
              const viewer = viewers.get(deviceId);
              if (control.type === 'ready' && viewer?.readyState === WebSocket.OPEN) {
                viewer.phoneBridgeReady = true;
                for (const chunk of viewer.pendingFrames.splice(0)) {
                  if (viewer.readyState !== WebSocket.OPEN) break;
                  ws.send(chunk, { binary: true });
                }
                viewer.pendingBytes = 0;
                return;
              }
              if (control.type === 'closed' && viewer?.readyState === WebSocket.OPEN) return viewer.close(1011, 'Local VNC server disconnected');
              if (control.type !== 'ready' && control.type !== 'closed') return ws.close(1003, 'Unknown relay control message');
              return;
            }
            const viewer = viewers.get(deviceId);
            if (!viewer || viewer.readyState !== WebSocket.OPEN || !viewer.phoneBridgeReady) return;
            if (viewer.bufferedAmount > MAX_BUFFERED) return viewer.close(1013, 'Viewer is too slow');
            viewer.send(data, { binary: true });
          });
          ws.on('close', () => {
            if (agents.get(deviceId) === ws) agents.delete(deviceId);
            const viewer = viewers.get(deviceId);
            if (viewer?.readyState === WebSocket.OPEN) viewer.close(1011, 'Connector disconnected');
          });
          ws.on('error', () => { if (agents.get(deviceId) === ws) agents.delete(deviceId); });
          wss.emit('connection', ws, req);
        });
        return;
      } catch (_) { return rejectUpgrade(socket, 503, 'Service Unavailable'); }
    }

    const ticket = url.searchParams.get('ticket') || '';
    const grant = tickets.get(ticket);
    if (!grant || grant.expiresAt <= Date.now()) return rejectUpgrade(socket, 401, 'Unauthorized');
    const agent = agents.get(grant.deviceId);
    if (!agent || agent.readyState !== WebSocket.OPEN) return rejectUpgrade(socket, 409, 'Connector Offline');
    if (viewers.has(grant.deviceId)) {
      const previous = viewers.get(grant.deviceId);
      if (previous.readyState === WebSocket.OPEN) return rejectUpgrade(socket, 409, 'Viewer Already Connected');
      viewers.delete(grant.deviceId);
    }
    tickets.delete(ticket);
    wss.handleUpgrade(req, socket, head, viewer => {
      viewer.phoneBridgeOwnerId = grant.userId;
      viewer.phoneBridgeReady = false;
      viewer.pendingFrames = [];
      viewer.pendingBytes = 0;
      viewers.set(grant.deviceId, viewer);
      const clear = () => {
        if (viewers.get(grant.deviceId) === viewer) viewers.delete(grant.deviceId);
        const currentAgent = agents.get(grant.deviceId);
        if (currentAgent?.readyState === WebSocket.OPEN) currentAgent.send(JSON.stringify({ type: 'disconnect' }));
      };
      viewer.on('message', (data, isBinary) => { 
        if (!isBinary) return viewer.close(1003, 'Binary VNC frames only');
        const currentAgent = agents.get(grant.deviceId);
        if (!currentAgent || currentAgent.readyState !== WebSocket.OPEN) return viewer.close(1011, 'Connector disconnected');
        if (!viewer.phoneBridgeReady) {
          viewer.pendingBytes += data.length;
          if (viewer.pendingBytes > MAX_PENDING_VIEWER_BYTES) return viewer.close(1013, 'VNC handshake buffer exceeded');
          viewer.pendingFrames.push(Buffer.from(data));
          return;
        }
        if (currentAgent.bufferedAmount > MAX_BUFFERED) return viewer.close(1013, 'Computer is too slow');
        currentAgent.send(data, { binary: true });
      });
      viewer.on('close', clear);
      viewer.on('error', clear);
      currentAgentSendConnect(grant.deviceId);
      wss.emit('connection', viewer, req);
    });
  });

  function currentAgentSendConnect(deviceId) {
    const agent = agents.get(deviceId);
    if (agent?.readyState === WebSocket.OPEN) agent.send(JSON.stringify({ type: 'connect' }));
  }

  const heartbeat = setInterval(() => {
    for (const [deviceId, ws] of agents) {
      if (ws.isPhoneBridgeAlive === false) {
        ws.terminate();
        if (agents.get(deviceId) === ws) agents.delete(deviceId);
        continue;
      }
      ws.isPhoneBridgeAlive = false;
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }
  }, 30000);
  heartbeat.unref?.();

  return {
    close() {
      clearInterval(ticketTimer);
      clearInterval(heartbeat);
      for (const ws of agents.values()) ws.close(1001, 'Server shutting down');
      for (const ws of viewers.values()) ws.close(1001, 'Server shutting down');
      agents.clear();
      viewers.clear();
      tickets.clear();
      for (const resolve of pendingPasswordRequests.values()) resolve(null);
      pendingPasswordRequests.clear();
      wss.close();
    },
    closeViewer(deviceId, userId) {
      for (const [ticket, grant] of tickets) if (grant.deviceId === deviceId && (!userId || grant.userId === userId)) tickets.delete(ticket);
      const viewer = viewers.get(deviceId);
      if (viewer && (!userId || viewer.phoneBridgeOwnerId === userId)) viewer.close(1000, 'Remote desktop access revoked');
    },
    closeDevice(deviceId) {
      this.closeViewer(deviceId);
      const agent = agents.get(deviceId);
      if (agent) { agents.delete(deviceId); agent.close(1000, 'Paired computer revoked'); }
    },
    getConnectedDeviceCount: () => agents.size
  };
}

module.exports = { installRemoteDesktopRelay };
