const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

test('TwinDesk is the installed PWA identity and primary remote destination', () => {
  const html = read('public/index.html');
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.name, 'TwinDesk');
  assert.equal(manifest.short_name, 'TwinDesk');
  assert.match(html, /<title>TwinDesk/);
  assert.match(html, /href="\/twindesk\.html" class="twindesk-nav-link"/);
  assert.match(html, /window\.location\.href='http:\/\/twindesk\.local'/);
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
});

test('TwinDesk web onboarding explains local pairing and safe remote access', () => {
  const page = read('public/twindesk.html');
  assert.match(page, /twindesk\.local/);
  assert.match(page, /Enable TwinDesk Web/);
  assert.match(page, /Tailscale/);
  assert.match(page, /Never expose the remote-control port directly/);
});

test('TwinDesk third-party attribution and GPL license are retained', () => {
  assert.match(read('public/TWINDESK-ATTRIBUTION.md'), /GPL-3\.0/);
  assert.match(read('public/LICENSE-TWINDESK.txt'), /GNU GENERAL PUBLIC LICENSE/);
});