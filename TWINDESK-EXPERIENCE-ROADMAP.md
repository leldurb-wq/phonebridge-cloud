# PhoneBridge to TwinDesk conversion

## Implemented
- Rebranded the public homepage, authenticated workspace shell, PWA manifest, icons, account entry and user-facing cloud copy to TwinDesk.
- Made TwinDesk the primary remote desktop and pairing destination; legacy PhoneBridge remote screen auto-start is removed from the main navigation flow.
- Added account-free entry from the login gate. PhoneBridge cloud account remains optional for the existing private Drive and cloud transfer history.
- Added a dedicated setup page with same-Wi-Fi discovery and a direct Tailscale URL for the ThinkPad.
- Added a Windows launcher ZIP containing a CMD starter, PowerShell downloader and instructions. The downloader fetches the official TwinDesk 3.2.1 portable release, verifies the official SHA-256 and only then launches it.
- Copied official TwinDesk PWA icons and retained GPL-3.0 license and attribution. No TwinDesk source or binary is embedded in the PhoneBridge cloud app.
- Added eight focused integration tests for branding, account-free flow, retired old screen autostart, release verification, LAN/Tailscale guide and launcher archive contents.

## Verified on the ThinkPad
- Official TwinDesk 3.2.1 portable binary SHA-256 matches `7073f3fe6062c4ce0f5fd24db75b5af4d76086d60ad548db74bbc19b61b3228b`.
- TwinDesk process is running and TwinDesk Web is enabled.
- `http://twindesk.local` returns HTTP 200.
- `http://100.86.156.60` returns HTTP 200 on the ThinkPad's Tailscale interface.
- Tailscale status lists both the ThinkPad and the iPhone SE 2 online on the same tailnet. A live iPhone Safari remote-control session over Tailscale still needs end-to-end confirmation.
- The Windows launcher ZIP contains all three required files.
- `npm run check` passes; focused TwinDesk, file-transfer, chunk-range, media and WebRTC tests are being run before each commit.

## Not complete yet
- TwinDesk Web is served by the Windows TwinDesk process, not embedded into the cloud origin. This preserves its pairing security and direct local service.
- Automatic TwinDesk startup, service health detection, reconnect UI, endpoint discovery and a full live iPhone Tailscale input/stream validation remain.
- Cloud Drive and existing transfers are still PhoneBridge-backed optional cloud services; they have not been migrated into TwinDesk's direct transfer model.
- Legacy remote-control implementation has not been deleted. It remains in the repository until TwinDesk passes streaming, input, audio, reconnect and multi-device acceptance tests.
- Full test suite has known legacy UI failures on this remote branch. Do not deploy until reconciled.

## Architecture and safety
1. TwinDesk owns local screen capture, screen display, mouse/keyboard/touch input, local pairing, direct file sharing, clipboard and other features supported by each client.
2. PhoneBridge cloud account and Drive remain optional services; do not claim they are TwinDesk-native.
3. Use Tailscale for remote-network access. Do not open router ports or weaken Windows Firewall or Smart App Control.
4. Do not delete old WebRTC files until end-to-end acceptance tests pass.
5. Keep GPL-3.0 notices and corresponding source obligations if TwinDesk code or binaries are ever redistributed.
6. Do not deploy until the current production branch, tests and migrations are reviewed.