TwinDesk Windows launcher

1. Extract this ZIP to a folder.
2. Double-click Install-TwinDesk.cmd.
3. The script downloads the official TwinDesk 3.2.1 portable Windows release from GitHub and verifies its SHA-256 before launching it.
4. It asks whether you want TwinDesk to start automatically whenever this Windows account signs in. Choose Y to enable a per-user scheduled task, or press Enter to skip.
5. In TwinDesk, open TwinDesk Web and switch it on. The computer displays TwinDesk's own pairing code and QR code.
6. On your iPhone, join the same Wi-Fi, open Safari, visit http://twindesk.local (or scan the QR code), and enter the code shown on the computer.
7. In Safari, use Share > Add to Home Screen. Open TwinDesk from that icon for an app-like experience, automatic reconnect and optional Web Push notifications.

Manage automatic startup later:
- Run powershell -ExecutionPolicy Bypass -File .\TwinDesk-Startup.ps1 -Action Status
- Replace Status with Enable or Disable to change the current Windows user's startup task.
- Disable removes only the scheduled task; it does not uninstall TwinDesk or remove pairings.

Safari Web features include the computer's screen (mirror/extend), touch/touchpad, keyboard, sound, remote trackpad/gamepad, files both ways, Drop, clipboard, notifications, Ring, Lock and Sleep, and camera/microphone sharing to the computer.
Safari Web does not send the iPhone's own screen to the computer. For that, use iPhone Control Centre > Screen Mirroring > the TwinDesk AirPlay receiver. Native TwinDesk apps have extra features and transports that a browser cannot provide.

PhoneBridge Cloud Drive integration:
1. In TwinDesk on Windows, open Settings > General > Received files and choose a dedicated folder, for example Documents\TwinDesk Received.
2. Open PhoneBridge Cloud Sync on the ThinkPad in Chrome or Edge. Choose that same folder and enable automatic sync.
3. New and changed files are copied to your private PhoneBridge Drive every 60 seconds while the cloud tab remains open. Local deletion does not delete the cloud copy.
4. To send a cloud file to the iPhone, download it into the TwinDesk Received folder and use TwinDesk Web > Files to send it to the phone.
The folder picker requires Chrome or Edge on Windows; iPhone Safari does not provide unrestricted folder access. This is a safe one-way copy, not a bidirectional TwinDesk Drive mirror.

Connection notes:
- TwinDesk Web in Safari pairs over the same local Wi-Fi/network; Tailscale is not required.
- TwinDesk native apps also support other connection methods such as USB, Bluetooth LE and Wi-Fi Direct/hotspot.
- Do not expose TwinDesk ports to the public internet or disable Windows security.

The launcher does not bundle TwinDesk. It downloads the official release and verifies its SHA-256.
