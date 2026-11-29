# PhoneBridge to TwinDesk conversion

## Product decision
PhoneBridge is a TwinDesk-first entry point. Pairing, screen transport, touch/keyboard control, file features and reconnect behavior must use TwinDesk's own implementation and protocol. Do not create a competing PhoneBridge pairing code or require Tailscale.

Important distinction: TwinDesk Web in Safari is documented as a same-Wi-Fi browser client. TwinDesk native apps support additional transports (USB, Bluetooth LE and Wi-Fi Direct/hotspot); those native transports must not be represented as Safari capabilities. Tailscale is optional for native app peers on the same tailnet, not a TwinDesk requirement.

## Implemented
- Rebranded the public homepage, authenticated workspace shell, PWA manifest, icons, account entry and visible cloud copy to TwinDesk.
- Made TwinDesk Web the primary remote destination and retired legacy PhoneBridge screen auto-start from the main navigation.
- Added account-free entry. Existing cloud account, private Drive and transfer history remain optional and untouched.
- Added a dedicated setup page with the TwinDesk Web local address and TwinDesk-native pairing instructions.
- Added a Windows launcher ZIP that downloads the official TwinDesk 3.2.1 portable release and verifies its SHA-256 before launch.
- Added optional per-user Windows logon startup through Task Scheduler; user must explicitly opt in.
- Retained upstream GPL-3.0 license and attribution. No TwinDesk source or binary is embedded in the PhoneBridge cloud app.

## Verified on the ThinkPad
- Official TwinDesk 3.2.1 portable binary SHA-256 matches `7073f3fe6062c4ce0f5fd24db75b5af4d76086d60ad548db74bbc19b61b3228b`.
- TwinDesk process was running and TwinDesk Web returned HTTP 200 locally.
- iPhone Safari previously loaded TwinDesk Web and the user confirmed the screen view worked on the same Wi-Fi.
- The Windows launcher archive contains the command, PowerShell launcher and instructions.
- `npm run check` passes; focused tests pass.

## Remaining for production acceptance
- Verify the optional Windows logon task on a fresh sign-in and add a safe start/stop/status control.
- Test TwinDesk's own online/offline detection and reconnection on iPhone Safari; don't add a parallel PhoneBridge transport.
- Validate full Safari input, touchpad, screen rotation, files and reconnect on real devices.
- TwinDesk Drive's own documentation describes computer-to-computer Drive; full iPhone Drive sync is not yet supported. Keep PhoneBridge cloud Drive as a separate optional service unless an upstream-supported bridge is implemented.
- Remove old PhoneBridge remote-control code only after TwinDesk acceptance tests pass; keep rollback backups.
- Reconcile the full suite's nine failures. Do not suppress real security or pairing failures.

## Safety
- No cloud accounts, Supabase rows, transfer objects or user files have been deleted or migrated.
- No GitHub push or Render deployment has been performed.
- No router ports are opened and Windows security settings are not disabled.
