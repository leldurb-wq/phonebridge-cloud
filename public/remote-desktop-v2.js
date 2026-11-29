import RFB from './vendor/novnc/core/rfb.js';

const byId = id => document.getElementById(id);
const frame = byId('screenFrame');
const button = byId('liveScreen');
const status = byId('screenStatus');
const meta = byId('screenMeta');
const style = document.createElement('style');
style.textContent = '#screenFrame{position:relative;overflow:hidden}#screenFrame canvas{display:block;width:100%!important;height:100%!important;max-width:100%;max-height:100%;touch-action:none;outline:none}#screenFrame canvas:focus{outline:none}';
document.head.appendChild(style);
let rfb = null;
let activeDeviceId = '';
let rotation = 0;

function say(message) {
  if (status) status.textContent = message;
}

function chooseDeviceId() {
  const select = byId('pcDeviceSelect');
  if (!select) return '';
  if (select.value && !select.selectedOptions[0]?.disabled) return select.value;
  const online = [...select.options].find(option => option.value && !option.disabled);
  if (online) {
    select.value = online.value;
    return online.value;
  }
  return '';
}

function closeViewer(message = 'Remote desktop disconnected.') {
  if (rfb) {
    const old = rfb;
    rfb = null;
    try { old.disconnect(); } catch (_) {}
  }
  if (frame) {
    frame.replaceChildren();
    const placeholder = document.createElement('div');
    placeholder.className = 'screen-placeholder';
    placeholder.textContent = 'Your ThinkPad screen will appear here.';
    frame.appendChild(placeholder);
  }
  activeDeviceId = '';
  if (button) button.textContent = 'Connect live screen';
  say(message);
  if (meta) meta.textContent = 'Remote desktop uses the authenticated PhoneBridge tunnel.';
}

async function connectViewer() {
  if (!window.api) {
    say('PhoneBridge is still loading. Please try again.');
    return;
  }
  const deviceId = chooseDeviceId();
  if (!deviceId) {
    say('Choose an online paired ThinkPad in the device selector first.');
    return;
  }

  closeViewer('Opening a secure remote desktop session…');
  say('Requesting a one-time private viewing ticket…');
  button.disabled = true;
  try {
    const grant = await window.api('/api/remote-desktop/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId })
    });
    if (!grant?.ticket) throw new Error('PhoneBridge did not issue a remote desktop ticket.');
    const endpoint = new URL('/api/remote-desktop/viewer?ticket=' + encodeURIComponent(grant.ticket), location.href);
    endpoint.protocol = 'wss:';
    frame.replaceChildren();
    say('Connecting to your ThinkPad…');

    const client = new RFB(frame, endpoint.href, { shared: true });
    rfb = client;
    activeDeviceId = deviceId;
    client.scaleViewport = true;
    client.clipViewport = false;
    client.resizeSession = false;
    client.viewOnly = false;
    client.showDotCursor = true;
    client.background = 'rgb(2, 6, 13)';
    client.qualityLevel = 6;
    client.compressionLevel = 2;

    client.addEventListener('connect', () => {
      if (rfb !== client) return;
      say('Connected. Touch the desktop to click, drag or scroll.');
      if (button) button.textContent = 'Disconnect remote desktop';
      if (meta) meta.textContent = 'Live VNC remote desktop · touch, mouse and keyboard input enabled';
      client.focus({ preventScroll: true });
    });
    client.addEventListener('disconnect', event => {
      if (rfb !== client) return;
      closeViewer(event.detail?.clean ? 'Remote desktop disconnected.' : 'Remote desktop connection ended. Check that the Windows connector and VNC host are running.');
    });
    client.addEventListener('credentialsrequired', () => {
      if (rfb !== client) return;
      const password = window.prompt('Enter the remote desktop password for this ThinkPad.');
      if (password === null) return closeViewer('Remote desktop sign-in cancelled.');
      client.sendCredentials({ password });
    });
    client.addEventListener('securityfailure', event => {
      if (rfb === client) say('Remote desktop security check failed: ' + (event.detail?.reason || 'authentication rejected'));
    });
    client.addEventListener('desktopname', event => {
      if (rfb === client && meta) meta.textContent = 'Connected to ' + (event.detail?.name || 'your ThinkPad') + ' · touch, mouse and keyboard input enabled';
    });
    client.addEventListener('desktopsize', event => {
      if (rfb === client && meta) meta.textContent = 'Desktop ' + event.detail.width + ' × ' + event.detail.height + ' · remote desktop active';
    });
    client.addEventListener('bell', () => {});
    window.phoneBridgeRfb = client;
  } catch (error) {
    closeViewer(error?.message || 'Could not connect to the ThinkPad remote desktop.');
  } finally {
    button.disabled = false;
  }
}

if (button) {
  button.onclick = () => {
    if (rfb) closeViewer();
    else void connectViewer();
  };
}

window.disconnectLiveScreen = closeViewer;
window.connectLiveScreen = connectViewer;
window.phoneBridgeRemoteDesktop = {
  connect: connectViewer,
  disconnect: closeViewer,
  get client() { return rfb; }
};

function keyMap(key) {
  const special = {
    backspace: [0xff08, 'Backspace'], enter: [0xff0d, 'Enter'], tab: [0xff09, 'Tab'],
    escape: [0xff1b, 'Escape'], delete: [0xffff, 'Delete'], insert: [0xff63, 'Insert'],
    home: [0xff50, 'Home'], end: [0xff57, 'End'], pageup: [0xff55, 'PageUp'],
    pagedown: [0xff56, 'PageDown'], left: [0xff51, 'ArrowLeft'], up: [0xff52, 'ArrowUp'],
    right: [0xff53, 'ArrowRight'], down: [0xff54, 'ArrowDown'], capslock: [0xffe5, 'CapsLock'],
    win: [0xffeb, 'MetaLeft'], ctrl: [0xffe3, 'ControlLeft'], alt: [0xffe9, 'AltLeft'],
    shift: [0xffe1, 'ShiftLeft'], prtsc: [0xff61, 'PrintScreen']
  };
  if (special[key]) return special[key];
  const fn = /^f(\d{1,2})$/i.exec(key);
  if (fn) return [0xffbd + Number(fn[1]), key.toUpperCase()];
  if (key === ' ') return [0x20, 'Space'];
  if (key.length === 1) {
    const upper = key.toUpperCase();
    return [key.codePointAt(0), /^[A-Z]$/.test(upper) ? 'Key' + upper : ''];
  }
  return null;
}

function sendOneKey(key) {
  const mapped = keyMap(key);
  if (!rfb || !mapped) return false;
  rfb.sendKey(mapped[0], mapped[1], true);
  rfb.sendKey(mapped[0], mapped[1], false);
  return true;
}

window.remoteInput = async payload => {
  if (!rfb || !payload || typeof payload !== 'object') {
    say('Connect the remote desktop before using the keyboard.');
    return false;
  }
  try {
    rfb.focus({ preventScroll: true });
    if (payload.action === 'type' && typeof payload.text === 'string') {
      for (const char of payload.text) {
        const point = char.codePointAt(0);
        const keysym = point <= 0xff ? point : (0x01000000 | point);
        const mapped = keyMap(char);
        rfb.sendKey(keysym, mapped?.[1] || '', true);
        rfb.sendKey(keysym, mapped?.[1] || '', false);
      }
      return true;
    }
    if (payload.action === 'key' && typeof payload.key === 'string') {
      const parts = payload.key.toLowerCase().split('+');
      const main = parts.pop();
      const modifiers = parts.map(part => keyMap(part)).filter(Boolean);
      for (const [keysym, code] of modifiers) rfb.sendKey(keysym, code, true);
      const mapped = keyMap(main);
      if (!mapped) return false;
      rfb.sendKey(mapped[0], mapped[1], true);
      rfb.sendKey(mapped[0], mapped[1], false);
      for (const [keysym, code] of modifiers.reverse()) rfb.sendKey(keysym, code, false);
      return true;
    }
    return false;
  } catch (error) {
    say('Keyboard input failed: ' + error.message);
    return false;
  }
};

window.rotateScreen = () => {
  rotation = (rotation + 90) % 360;
  const canvas = frame?.querySelector('canvas');
  if (canvas) { canvas.style.transformOrigin = 'center center'; canvas.style.transform = 'rotate(' + rotation + 'deg)'; }
  const rotateButton = byId('screenRotate');
  if (rotateButton) rotateButton.textContent = rotation ? 'Rotate ' + rotation + '°' : 'Rotate screen';
};

document.addEventListener('visibilitychange', () => {
  if (document.hidden && rfb) rfb.blur();
});
window.addEventListener('beforeunload', () => { try { rfb?.disconnect(); } catch (_) {} });
