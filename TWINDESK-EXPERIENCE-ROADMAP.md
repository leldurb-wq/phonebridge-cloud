# PhoneBridge → TwinDesk conversion

## Target

Make TwinDesk the primary phone-to-computer experience inside the PhoneBridge product. The remote desktop, input, device sharing, and local peer-to-peer features should be TwinDesk's tested implementation rather than another rewrite of its screen protocol.

## Implemented in this worktree

- Rebranded the PWA shell, browser title, account entry branding, navigation, workspace mark, and install manifest to TwinDesk.
- Added a dedicated `public/twindesk.html` first-run guide with same-Wi-Fi setup, TwinDesk Web pairing, and Tailscale guidance for supported remote access.
- Redirected PhoneBridge's old Computer, About Device, and pairing destinations to the TwinDesk Web endpoint. Removed the old PhoneBridge live-screen auto-start path from page navigation.
- Added an official Windows portable launcher script. It downloads TwinDesk 3.2.1 from the official GitHub release, verifies the SHA-256 against the checksum already verified on the ThinkPad, and only then launches it.
- Added the TwinDesk PWA icons and retained GPL-3.0/license attribution. The TwinDesk binary is not bundled, modified, or copied into the PhoneBridge repository.
- Kept the PhoneBridge account and cloud Drive/file-transfer modules as optional cloud services for now; they are not claimed to be TwinDesk-native.
- Added five focused TwinDesk integration tests. Combined TwinDesk integration + 2 GB chunked file-transfer tests pass 14/14; `npm run check` passes.

## Verified on the ThinkPad

- Official TwinDesk 3.2.1 portable binary was SHA-256 verified and launched.
- TwinDesk Web was enabled on the Windows computer.
- The user opened `http://twindesk.local` in iPhone Safari and confirmed the computer screen appeared.

## Not yet complete

- The TwinDesk Web interface is still served by the TwinDesk Windows app on the local network; it is not embedded in the PhoneBridge cloud origin. This is intentional because its browser UI talks to the local TwinDesk service and requires TwinDesk's pairing security.
- A cloud-safe capability bridge, automatic startup/health detection, reconnection UI, and Tailscale endpoint discovery are not implemented yet.
- PhoneBridge cloud account, Drive, transfers, notes, and legacy APIs remain in the codebase. They are not silently deleted or migrated.
- The full legacy test suite is not green on this remote branch: several existing UI assertions still expect the PhoneBridge pairing/screen workflow, and other baseline tests fail independently. Do not deploy until the test expectations and implementation are reconciled on this branch.

## Architecture and release rules

1. TwinDesk owns local screen capture, display, touch/keyboard/mouse input, local pairing, direct file sharing, clipboard, notifications, and other features it supports on each client.
2. PhoneBridge may provide an optional cloud account and cloud storage layer, but must not proxy or expose TwinDesk's local control port to the public internet.
3. For remote-network use, use the supported Tailscale path; do not open router ports or weaken Windows Firewall/Smart App Control.
4. Do not delete old WebRTC source until TwinDesk replacement has been tested for screen quality, input, audio, reconnection, security, and supported multi-device cases.
5. If TwinDesk code or binaries are redistributed later, comply with GPL-3.0, including license notices and corresponding source obligations.
6. Do not deploy this worktree until reviewed and tested against the current production branch and migrations.