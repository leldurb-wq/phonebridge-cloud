# PhoneBridge Remote Desktop V2 — implementation status

## Status
Prototype branch: `feat/remote-desktop-vnc-relay`.
The production WebRTC path remains untouched. V2 is not deployed or enabled in production. Do not remove the existing WebRTC implementation until the new path passes real iPhone ↔ ThinkPad acceptance tests.

## Product requirements
- Viewer stays inside the existing PhoneBridge iPhone web app; no second phone app.
- Keep pairing, device enrollment, file transfer, device controls, and existing sessions unchanged.
- Outbound-only Windows connector; no router port forwarding or public VNC port.
- Authenticated per-device connector and owner-scoped viewer ticket.
- Touch/mouse/keyboard support and fit/rotate/screenshot controls.
- Reconnect after brief network loss without losing the paired device.

## Selected browser client
- noVNC v1.7.0 RFB client is vendored under `public/vendor/novnc/core` and loaded from the PhoneBridge app.
- noVNC's MPL-2.0 license and bundled license notices are included under `public/vendor/novnc`.
- The PhoneBridge UI creates an RFB client with viewport scaling and remote input enabled. VNC credentials are requested in the browser if the server requires them; PhoneBridge does not persist the password.
- noVNC supports mobile Safari, WebSocket transport, and touch gestures. Confirm actual iPhone SE 2 behavior during device testing.

## Windows VNC host selection
- TigerVNC WinVNC is rejected because upstream no longer supports its Windows server.
- Current candidate and ThinkPad test host: UltraVNC Server 1.8.3.2 (official ZIP, SHA-256 8984e920169238de2a878ca3af71b7b8ac4feb3bbe295916dcd3ff1219456aad). The official 1.8.3.0 release notes introduced noVNC multi-monitor compatibility; 1.8.3.2 includes subsequent security fixes, including a WebSocket overflow fix. The ZIP was extracted into the current user profile without running an installer.
- Use the standard VNC Password authentication mode supported by noVNC. Classic VNC passwords are limited to 8 characters; PhoneBridge prompts for the password in the browser and does not persist it. Do not enable DSM plugins or HTTP/JavaViewer for this tunnel.
- The current user application-mode config is stored at %LOCALAPPDATA%\UltraVNC\ultravnc.ini (not %APPDATA%); it sets LoopbackOnly=1, AllowLoopback=1, AuthHosts=+127.0.0.1, HTTPConnect=0, and AuthRequired=1. The VNC listener reports 0.0.0.0:5900 even with LoopbackOnly set, so do not treat the bind address as proof of isolation. Windows Firewall is enabled on all profiles, and checks found no enabled inbound allow rule for port 5900 or winvnc.exe; an actual second-device LAN/Tailscale denial test is still required before accepting the security gate.
- UltraVNC 1.8.3.2 is running on the T430 in application mode (not as a Windows service); no uvnc_service was installed. A local RFB 3.8 handshake succeeded. The server has not yet been tested from a second device, and full VNC password authentication from noVNC remains to be tested. Do not bundle its GPL binaries in the PhoneBridge agent ZIP.

## Implemented in this branch
- Authenticated WSS agent endpoint verifies the existing device-agent token hash against the enabled `device_agents` record.
- The Windows connector maintains an outbound WSS tunnel and opens `127.0.0.1:5900` only when an authorized phone viewer requests a session.
- Owner-scoped viewer tickets expire after 60 seconds and are single-use. One viewer is allowed per device at a time.
- The relay forwards binary RFB frames only. It has an 8 MiB WebSocket payload ceiling, a 4 MiB backpressure threshold, and a bounded 1 MiB pre-ready handshake queue.
- A ready control frame prevents the VNC server's initial RFB banner from being lost before the phone viewer finishes opening.
- Agent heartbeats detect dead tunnels. Viewer disconnects close the local VNC socket; device revoke and account-wide revoke close matching active viewer sessions, and owner revoke closes the agent tunnel.
- The Windows package contains the connector module and installs the `ws` runtime dependency without requiring an inbound network port.
- Focused automated tests cover owner-scoped ticket creation, agent authentication, readiness gating, binary forwarding in both directions, and vendored noVNC loading.

## Remaining security gates
- UltraVNC 1.8.3.2 is installed in per-user application mode; no Windows service was registered.
- Confirm a second device on the LAN and Tailscale cannot reach TCP 5900. The local listener currently shows 0.0.0.0:5900; Windows Firewall is enabled and no inbound allow rule was found, but the external denial test is still pending. Do not expose TCP 5900 or the VNC HTTP port to LAN/WAN.
- VNC password authentication is enabled and a password hash is configured; verify the full VNC authentication handshake from noVNC before beta use.
- Add and test an explicit remote-session idle timeout and session audit events.
- Confirm session close on account/device revoke, including network loss and Render restart.
- Review rate limits and memory bounds under slow-client and reconnect stress.

## Performance requirements
- Binary WebSocket frames; no base64 or JSON wrapping of screen data.
- Measure end-to-end latency, update rate, CPU, and bandwidth on the ThinkPad T430 and iPhone SE 2.
- Start at a conservative 1280x720 if the selected VNC host supports a controlled desktop size. Do not promise 30–60 FPS until measured.
- The T430's actual capture/update rate is unknown until the VNC host is tested.

## Rollout
1. Finish relay, connector, noVNC viewer and static/browser checks on this branch.
2. Complete the second-device firewall/LoopbackOnly denial test and full VNC password handshake.
3. Test real iPhone ↔ T430 connection, authentication, touch, keyboard, scaling, screenshot, reconnect and revoke.
4. Record measured update rate, latency, CPU and bandwidth.
5. Enable for beta users only after acceptance tests.
6. Remove WebRTC screen signaling/capture only in a later cleanup PR after V2 is proven. Keep a rollback commit.

## Acceptance criteria
- 10 consecutive successful connects from iPhone Safari to the paired T430.
- 10-minute session without black screen or stalled updates.
- Touch click, drag, scroll, and keyboard input work accurately.
- Network interruption recovers within 10 seconds where the connection returns.
- Device/account revoke immediately terminates the active desktop session.
- No public VNC port, no unauthenticated relay, no cross-account device access.
- Measured CPU, update rate/FPS, latency, and bandwidth are recorded in the PR.
