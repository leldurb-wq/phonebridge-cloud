const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

test('TwinDesk is the installed PWA identity and primary remote destination', () => {
  const html = read('public/index.html');
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.name, 'TwinDesk');
  assert.equal(manifest.short_name, 'TwinDesk');
  assert.equal(manifest.start_url, '/twindesk.html');
  assert.ok(html.includes('href="/twindesk.html" class="twindesk-nav-link"'));
  assert.ok(html.includes("window.location.href='/twindesk.html'"));
  assert.ok(html.includes('Continue to TwinDesk without a cloud account'));
});

test('legacy PhoneBridge screen transport no longer auto-starts from page navigation', () => {
  const html = read('public/index.html');
  assert.ok(html.includes('Legacy PhoneBridge screen transport is retired from the primary UI'));
  assert.ok(!html.includes("localStorage.getItem('phonebridge.liveScreen')==='1'){screenRunning=true"));
});

test('Windows bootstrap verifies the official TwinDesk release and offers per-user startup', () => {
  const script = read('public/downloads/Install-TwinDesk.ps1');
  assert.ok(script.includes('github.com/InukaAsith/TwinDesk/releases/download/v3.2.1'));
  assert.ok(script.includes('7073f3fe6062c4ce0f5fd24db75b5af4d76086d60ad548db74bbc19b61b3228b'));
  assert.ok(script.includes('Get-FileHash'));
  assert.ok(script.includes('Start-Process'));
  assert.ok(script.includes('Read-Host'));
  assert.ok(script.includes('New-ScheduledTaskAction'));
  assert.ok(script.includes('New-ScheduledTaskTrigger -AtLogOn'));
  assert.ok(script.includes('Register-ScheduledTask'));
  const manage = read('public/downloads/TwinDesk-Startup.ps1');
  assert.ok(manage.includes("ValidateSet('Status','Enable','Disable')"));
  assert.ok(manage.includes('Register-ScheduledTask'));
  assert.ok(manage.includes('Unregister-ScheduledTask'));
  assert.ok(manage.includes('Get-FileHash'));
});

test('TwinDesk web onboarding uses TwinDesk pairing and does not require a VPN', () => {
  const page = read('public/twindesk.html');
  assert.ok(page.includes('http://twindesk.local'));
  assert.ok(page.includes('Enable TwinDesk Web'));
  assert.ok(page.includes("TwinDesk's own pairing code and QR code"));
  assert.ok(page.includes('same Wi-Fi'));
  assert.ok(!page.includes('100.86.156.60'));
  assert.ok(!page.includes('same Tailscale network'));
});

test('Safari onboarding covers supported TwinDesk remote features and Home Screen reconnect', () => {
  const page = read('public/twindesk.html');
  for (const feature of ['Live computer screen', 'Remote control', 'Files and Drop', 'Connected features', 'Add to Home Screen', 'reconnects automatically']) {
    assert.ok(page.includes(feature), 'missing Safari feature or reconnect instruction: ' + feature);
  }
  for (const feature of ['Trackpad', 'keyboard', 'Clipboard', 'Ring, Lock, Sleep', 'AirPlay receiver', "does not send the iPhone's own screen"]) {
    assert.ok(page.includes(feature), 'missing Safari capability boundary: ' + feature);
  }
});

test('PhoneBridge Cloud Drive syncs the TwinDesk Received folder and keeps the reverse handoff explicit', () => {
  const page = read('public/twindesk.html');
  const readme = read('public/downloads/README.txt');
  assert.ok(page.includes('href="/app#sync"'));
  assert.ok(page.includes('href="/app#library"'));
  assert.ok(page.includes('href="/app#transfer"'));
  assert.ok(page.includes('Settings → General → Received files'));
  assert.ok(page.includes('every 60 seconds while that cloud tab stays open'));
  assert.ok(page.includes('not a bidirectional TwinDesk Drive mirror'));
  assert.ok(readme.includes('enable automatic sync'));
  assert.ok(readme.includes('every 60 seconds'));
});
test('TwinDesk third-party attribution and GPL license are retained', () => {
  assert.ok(read('public/TWINDESK-ATTRIBUTION.md').includes('GPL-3.0'));
  assert.ok(read('public/LICENSE-TWINDESK.txt').includes('GNU GENERAL PUBLIC LICENSE'));
});

test('public homepage is TwinDesk-first and offers direct setup plus optional cloud account', () => {
  const landing = read('public/landing.html');
  assert.ok(landing.includes('<title>TwinDesk'));
  assert.ok(landing.includes('href="/twindesk.html"'));
  assert.ok(landing.includes('OPTIONAL CLOUD ACCOUNT'));
  assert.ok(!landing.includes('PhoneBridge'));
});

test('TwinDesk setup offers the native local Safari pairing destination only', () => {
  const page = read('public/twindesk.html');
  assert.ok(page.includes('http://twindesk.local'));
  assert.ok(page.includes('Pair once in Safari'));
  assert.ok(page.includes('enter the code shown on the computer'));
  assert.ok(!page.includes('100.86.156.60'));
  assert.ok(!page.includes('same Tailscale network'));
});

test('complete Windows launcher archive contains all startup and setup tools', () => {
  const archive = path.join(root, 'public/downloads/TwinDesk-Windows-Launcher.zip');
  assert.ok(fs.existsSync(archive));
  const entries = execFileSync('tar', ['-tf', archive], { encoding: 'utf8' });
  assert.ok(entries.includes('Install-TwinDesk.cmd'));
  assert.ok(entries.includes('Install-TwinDesk.ps1'));
  assert.ok(entries.includes('TwinDesk-Startup.ps1'));
  assert.ok(entries.includes('README.txt'));
});
