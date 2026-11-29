# PhoneBridge to TwinDesk conversion

## Product decision
PhoneBridge is the TwinDesk-first entry point. The primary Safari pairing, screen stream, remote input, file exchange and connection recovery use the official TwinDesk Web client served by the Windows TwinDesk app. PhoneBridge must not create a competing pairing code, relay or remote-control engine. Tailscale is not required for Safari pairing.

The upstream TwinDesk Web client is the browser edition, not every native feature: it supports the computer's screen to Safari, touch/touchpad, keyboard, sound, remote/gamepad, camera/microphone sharing to the computer, files both ways, Drop, clipboard, notifications, Ring, Lock, Sleep and Shortcuts. Safari Web does not send the iPhone's own screen to the computer; use iOS Screen Mirroring/AirPlay for that. Native TwinDesk apps have additional transports and capabilities.

## Completed in this worktree
- TwinDesk-first landing page, workspace navigation, PWA manifest, icons and account-free entry.
- Primary remote destination is TwinDesk Web. Old PhoneBridge pairing/computer/about-device navigation routes to TwinDesk; legacy PhoneBridge screen streaming no longer auto-starts from the primary UI.
- Cloud workspace copy and mobile navigation direct remote-control tasks to TwinDesk and keep cloud storage/transfer services separate.
- Dedicated setup page explains official TwinDesk pairing code/QR, local Wi-Fi, Safari feature set, Home Screen install, reconnect behavior and native/browser boundaries.
- Windows launcher downloads official TwinDesk Portable 3.2.1 and verifies SHA-256 before launch.
- Launcher offers optional per-user Windows logon startup. A separate status/enable/disable script is included in the ZIP.
- Existing PhoneBridge cloud account, private Drive, transfer history and Supabase data remain intact and optional.
- Cloud Drive bridge: set TwinDesk Windows Settings > General > Received files to a dedicated folder, then choose the same folder in PhoneBridge Cloud Sync on the ThinkPad (Chrome/Edge) and enable automatic sync. New/changed TwinDesk-received files copy to private Drive every 60 seconds while the cloud tab stays open. Local deletions do not delete cloud copies. To send a cloud file back to the phone, download it to that folder and use TwinDesk Web Files. This is an explicit safe one-way copy workflow, not a bidirectional TwinDesk Drive mirror.
- GPL-3.0 attribution and license retained. No TwinDesk binary/source is silently embedded in the cloud web app.

## Verified on the ThinkPad
- Official portable binary SHA-256 verified: `7073f3fe6062c4ce0f5fd24db75b5af4d76086d60ad548db74bbc19b61b3228b`.
- TwinDesk Web previously confirmed by the user in iPhone Safari on the same Wi-Fi. Current local `/api/ping` returned HTTP 200 and identified this ThinkPad as TwinDesk 3.2.1.
- Automatic startup task is registered for the current Windows account and points to the SHA-256-verified copy under LocalAppData. Running the scheduled task successfully started the executable; task state and process were checked.
- Upstream TwinDesk Web reconnect behavior was inspected: WebSocket state, ping/pong RTT, 5-second heartbeat, exponential retry, visibility return and browser online events are implemented by TwinDesk itself. PhoneBridge intentionally does not duplicate that logic.
- TwinDesk Web JavaScript syntax checks passed.
- Upstream TwinDesk checks passed: 77 selected Windows/shared tests covering file receive, remote input, screen lifecycle, clipboard, Files/Drop, connection doctor and Drive; separate screen-viewer and Web USB-C checks also passed.
- PhoneBridge `npm run check` and `npm test` passed on the release branch: **116/116 tests**.

## Real-device acceptance still required before calling production 100%
- Confirm touchpad clicks, keyboard input, screen rotation, camera/microphone permissions, file send in both directions and reconnect after Wi-Fi loss/return on the actual iPhone Safari. Source tests and a ThinkPad-side HTTP check cannot substitute for testing the physical iPhone.
- Safari Web is local-network based. The page does not promise remote-internet access, Tailscale pairing, iPhone-screen broadcast inside Safari, or every native TwinDesk capability.
- PhoneBridge Cloud Sync requires Chrome or Edge on Windows and the cloud tab to remain open. It copies new/changed TwinDesk Received files into Drive, but is not background OS-level two-way sync.
- Old PhoneBridge WebRTC source is not deleted. It is removed from the primary navigation/auto-start path, while its source and rollback backups remain until real-device TwinDesk acceptance is complete. Deleting it prematurely could break unrelated cloud-agent functionality.

## Safety and release
- No cloud accounts, Supabase rows, transfer objects or user files have been deleted or migrated.
- No router ports were opened and Windows security settings were not disabled.
- The release branch was rebased by cherry-picking the six TwinDesk commits onto freshly fetched `origin/main`; it is no longer based on the stale feature branch.
- GitHub push and Render deployment are pending final iPhone acceptance and release approval.
