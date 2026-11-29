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
  assert.match(html, /<title>TwinDesk/);
  assert.match(html, /href="\/twindesk\.html" class="twindesk-nav-link"/);
  assert.match(html, /window\.location\.href='\/twindesk\.html'/);
  assert.match(html, /Continue to TwinDesk without a cloud account/);
});

test('legacy PhoneBridge screen transport no longer auto-starts from page navigation', () => {
  const html = read('public/index.html');
  assert.match(html, /Legacy PhoneBridge screen transport is retired from the primary UI/);
  assert.doesNotMatch(html, /localStorage\.getItem\('phonebridge\.liveScreen'\)==='1'\)\{screenRunning=true/);
});

test('Windows bootstrap downloads the official TwinDesk release and verifies its SHA-256', () => {
  const script = read('public/downloads/Install-TwinDesk.ps1');
  assert.match(script, /github\.com\/InukaAsith\/TwinDesk\/releases\/download\/v3\.2\.1/);
  assert.match(script, /7073f3fe6062c4ce0f5fd24db75b5af4d76086d60ad548db74bbc19b61b3228b/i);
  assert.match(script, /Get-FileHash/);
  assert.match(script, /Start-Process/);
  assert.match(script, /Read-Host/);
  assert.match(script, /New-ScheduledTaskAction/);
  assert.match(script, /New-ScheduledTaskTrigger -AtLogOn/);
  assert.match(script, /Register-ScheduledTask/);
  assert.match(script, /\^\(y\|yes\)\$/);
});

test('TwinDesk web onboarding uses TwinDesk pairing and does not require a VPN', () => {
  const page = read('public/twindesk.html');
  assert.match(page, /http:\/\/twindesk\.local/);
  assert.match(page, /Enable TwinDesk Web/);
  assert.match(page, /TwinDesk's own pairing code and QR code/);
  assert.match(page, /same Wi-Fi/);
  assert.doesNotMatch(page, /100\.86\.156\.60|same Tailscale network/);
  assert.match(page, /Do not expose TwinDesk ports to the public internet/);
});

test('TwinDesk third-party attribution and GPL license are retained', () => {
  assert.match(read('public/TWINDESK-ATTRIBUTION.md'), /GPL-3\.0/);
  assert.match(read('public/LICENSE-TWINDESK.txt'), /GNU GENERAL PUBLIC LICENSE/);
});

test('public homepage is TwinDesk-first and offers direct setup plus optional cloud account', () => {
  const landing = read('public/landing.html');
  assert.match(landing, /<title>TwinDesk/);
  assert.match(landing, /href="\/twindesk\.html"/);
  assert.match(landing, /OPTIONAL CLOUD ACCOUNT/);
  assert.doesNotMatch(landing, /PhoneBridge/);
});

test('TwinDesk setup offers the native local Safari pairing destination only', () => {
  const page = read('public/twindesk.html');
  assert.match(page, /http:\/\/twindesk\.local/);
  assert.match(page, /Pair in Safari/);
  assert.match(page, /Enter the code shown on the computer/i);
  assert.doesNotMatch(page, /100\.86\.156\.60|same Tailscale network/);
});

test('complete Windows launcher archive contains the command, verified installer and instructions', () => {
  const archive = path.join(root, 'public/downloads/TwinDesk-Windows-Launcher.zip');
  assert.ok(fs.existsSync(archive));
  const entries = execFileSync('tar', ['-tf', archive], { encoding: 'utf8' });
  assert.match(entries, /Install-TwinDesk\.cmd/);
  assert.match(entries, /Install-TwinDesk\.ps1/);
  assert.match(entries, /README\.txt/);
});