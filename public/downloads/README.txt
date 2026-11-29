TwinDesk Windows launcher

1. Extract this ZIP to a folder.
2. Double-click Install-TwinDesk.cmd.
3. The script downloads the official TwinDesk 3.2.1 portable Windows release from GitHub and verifies its SHA-256 before launching it.
4. It asks whether you want TwinDesk to start automatically when this Windows account signs in. Choose Y to enable a per-user scheduled task, or press Enter to skip.
5. In TwinDesk, open TwinDesk Web and switch it on. The computer displays TwinDesk's own pairing code and QR code.
6. On your iPhone, join the same Wi-Fi network, open Safari, visit http://twindesk.local, and enter the code shown on the computer.

Important connection limits:
- TwinDesk Web in Safari is for devices on the same Wi-Fi/local network.
- Tailscale is optional and is not required for normal TwinDesk pairing. TwinDesk's native apps have additional connection methods such as USB, Bluetooth and Wi-Fi Direct; Safari Web does not expose every native transport.
- Do not expose TwinDesk ports to the public internet or disable Windows security.

The launcher does not bundle TwinDesk. It downloads the official release and verifies its published SHA-256.
