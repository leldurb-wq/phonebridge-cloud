# PhoneBridge TwinDesk-Inspired Architecture Map

## Product decision

- The product remains **PhoneBridge**. TwinDesk is an architectural and interaction reference, not a replacement product name.
- Keep the existing PhoneBridge account system, Supabase project, Render service, pairing flow, device records, transfer history, and Windows connector working during the transition.
- Do not copy TwinDesk source code into PhoneBridge without a deliberate GPL-3.0 compliance decision. This plan describes independently implemented equivalents and integration boundaries.

## Repository baseline (2026-11-29)

| Area | Current implementation | Transition direction |
|---|---|---|
| Web app | `public/index.html` (large single-page app with inline JavaScript), CSS in `public/` | Preserve behavior first; gradually split UI, state, and feature modules |
| Overview UI | TwinDesk-style shell and dark Overview were added in commit `0bd357c` | Keep PhoneBridge identity; make Overview the device-first home |
| Cloud/API | `server.js` Express service | Keep as account, rendezvous, authorization, audit, and fallback API |
| Identity/storage | Supabase Auth, Postgres/RLS, private Storage | Keep existing project and user-scoped policies |
| Windows connector | Node.js outbound worker under `agent/` and `agent/windows-package/` | Keep enrollment and secure updater; add a local native capability service behind a narrow authenticated interface |
| Pairing | Computer-generated short-lived code, phone approval, device credential | Keep this user flow; add secure direct-link negotiation after pairing |
| File transfer | Resumable verified 8 MiB chunks via cloud queue; 2 GB PC transfer target | Keep cloud fallback; add optional direct LAN/Tailscale/USB data path with resumable fallback |
| Screen | WebRTC screen session and Windows capture modules | Keep WebRTC media path initially; improve capture/encoding independently |
| Remote input | Not yet available in the current cloud release | Add a native, allowlisted input channel; never expose arbitrary shell/terminal execution |
| Device controls | Authenticated allowlisted commands and migration 010 | Keep allowlist and per-user/device authorization |

## Target architecture

### 1. PhoneBridge client

- The existing web/PWA remains the primary phone interface.
- Overview shows paired computers, online state, last-seen time, and actions available for that computer.
- Feature pages remain separate: Remote, Files, Clipboard, Device Controls, Activity, and Settings.
- Only show an action as available when the paired computer advertises and authorizes that capability.
- Preserve the existing session-review step so users can continue or revoke a paired session.

### 2. Windows computer side

Keep the existing Node.js connector responsible for cloud enrollment, secure check-in, transfer jobs, and updates.

Introduce a separate native helper process for privileged, OS-specific capabilities:
- screen capture and monitor enumeration;
- mouse and keyboard input injection;
- window/display metadata;
- volume, brightness, and supported system settings;
- local file-system operations requested through explicit user actions.

The helper must expose a small versioned local IPC interface. It must not expose a general-purpose command prompt, arbitrary process execution, or unrestricted file access. The Node connector remains the policy and authentication boundary.

### 3. Connection and transport

Use a hybrid connection strategy rather than requiring every feature to use one transport:
- Cloud HTTPS: account identity, device enrollment, authorization, rendezvous, audit, and fallback.
- WebRTC: interactive screen/audio media, with TURN fallback when a direct media path cannot be established.
- Direct LAN/Tailscale path: preferred for bulk data and low-latency control when both devices can establish an authenticated route.
- USB: optional future transport, not a prerequisite for first release.
- Every direct path must be authenticated using a short-lived session credential negotiated after the existing account-approved pairing flow. Do not trust LAN presence alone.

Do not assume browser iOS supports unrestricted background networking, arbitrary UDP sockets, or desktop-class input APIs. Keep a browser-compatible fallback and clearly label platform limitations.

### 4. File transfer

- Preserve the current verified, resumable chunk queue and cloud storage fallback.
- Negotiate a direct path when possible; fall back to the cloud queue without losing transfer state.
- Keep per-chunk integrity checks, atomic finalization, quota enforcement, and account/device authorization.
- Do not change existing storage limits or migration state as part of the UI work.

### 5. Remote desktop

- Native Windows capture feeds the existing WebRTC media path initially.
- A native input channel carries bounded mouse/keyboard events only after explicit user consent and session authorization.
- Add quality, scaling, monitor selection, and reconnect controls only after end-to-end latency and reliability tests.
- Do not promise a fixed FPS until tested on representative hardware and networks.

## Implementation sequence

1. **Baseline and safety** — preserve main, work on this branch, run the existing test suite, and document current feature availability.
2. **Frontend modularization** — extract the Overview/session/device UI into modules without changing API contracts or existing navigation.
3. **Capability contract** — define a versioned device capability/status payload so the UI can distinguish supported, unavailable, and connector-required features.
4. **Native helper prototype** — build a Windows helper behind local IPC, beginning with read-only display/device information and screen capture.
5. **Authenticated remote input** — implement a narrow allowlisted input protocol, explicit user consent, revocation, and audit.
6. **Direct transport** — add direct LAN/Tailscale negotiation for file data and control, retaining cloud fallback.
7. **Phone parity and hardening** — test iPhone Safari/PWA, Android, Windows, reconnect, multi-account access, and failure recovery.

## Non-negotiable safeguards

- No new Supabase project, no replacement Render service, and no destructive database migration for this adaptation.
- Never place the Supabase service-role key in browser or Windows client code.
- Never turn the connector into an arbitrary remote shell.
- Keep authorization scoped to the signed-in account and the selected paired computer.
- Do not silently change pairing ownership, revoke other accounts, or expose another account's device data.
- Keep the existing app deployable at every stage; deploy only after tests and a production-safe review.
