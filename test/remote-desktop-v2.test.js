'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');

test('PhoneBridge embeds the licensed noVNC client and opens owner-scoped remote desktop tickets',()=>{
 const html=fs.readFileSync(path.join(root,'public/index.html'),'utf8');
 const client=fs.readFileSync(path.join(root,'public/remote-desktop-v2.js'),'utf8');
 const rfb=path.join(root,'public/vendor/novnc/core/rfb.js');
 const license=fs.readFileSync(path.join(root,'public/vendor/novnc/LICENSE.txt'),'utf8');
 assert.ok(fs.existsSync(rfb),'vendored noVNC RFB client must exist');
 assert.match(license,/MPL 2\.0/);
 assert.ok(fs.existsSync(path.join(root,'public/vendor/novnc/licenses/LICENSE.MPL-2.0')));
 assert.match(html,/<script type="module" src="\/remote-desktop-v2\.js"><\/script>/);
 assert.match(html,/pathOnly===\'\/api\/remote-desktop\/tickets\'&&method===\'POST\'/);
 assert.match(client,/vendor\/novnc\/core\/rfb\.js/);
 assert.match(client,/\/api\/remote-desktop\/tickets/);
 assert.match(client,/viewOnly = false/);
 assert.match(client,/scaleViewport = true/);
 assert.match(client,/credentialsrequired/);
});
