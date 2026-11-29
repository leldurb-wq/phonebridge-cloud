PHONEBRIDGE WINDOWS CONNECTOR

Requirements: Windows 10/11 and Node.js 20 or later.

FIRST START
1. Install Node.js 20 or later from https://nodejs.org/.
2. Extract the entire ZIP into a normal folder (do not run files from inside the ZIP).
3. Double-click Start-PhoneBridge.cmd. Keep internet access enabled while the first-run runtimes install. The launcher installs FFmpeg and WebRTC automatically into your Windows user profile, then starts PhoneBridge quietly.
4. Open https://phonebridge.msbundle.store on your computer and sign in.
5. Select Pair this computer. The computer displays a six-digit code that expires after five minutes.
6. Open PhoneBridge on your phone, sign in, enter the code and tap Connect.

IMPORTANT: Always start the connector by double-clicking Start-PhoneBridge.cmd. Do not launch cloud-worker.js directly; the launcher prepares the FFmpeg and WebRTC module paths first.

The connector uses outbound HTTPS/WSS and a loopback-only remote desktop connection. It does not require Tailscale, a public IP address, router port forwarding, or an inbound firewall port. The connector accepts local browser requests only from the official PhoneBridge website.

Files received from the phone are verified and saved under Documents\PhoneBridge\Incoming. Transfers use verified 8 MB chunks and support files up to 2 GB. A private diagnostic log is written to AppData\Local\PhoneBridge\Agent\connector.log. Remote mouse/keyboard input is not enabled.

The connector also reports available Windows hardware details and supports remote brightness and mute controls where the computer hardware exposes those controls. Remote desktop uses the PhoneBridge encrypted WebSocket tunnel and a VNC host bound to 127.0.0.1; never expose VNC port 5900 to the internet.

REMOTE DESKTOP SETUP

On first start, PhoneBridge downloads the official UltraVNC 1.8.3.2 x64 installer from the publisher's official mirror and verifies its published SHA-256 checksum before running it. Windows may ask you to approve an administrator permission prompt. The installer runs silently, configures a random VNC password protected with Windows DPAPI LocalMachine scope in a file whose Windows ACL is restricted to the original PhoneBridge agent user's SID, disables the HTTP viewer and VNC file transfer, and configures the server to listen on localhost only.

The PhoneBridge cloud relay requests the VNC password from the authenticated Windows connector only when the paired account opens a remote desktop session. The password is sent to that account over HTTPS and is not stored in the cloud or connector logs. TCP 5900 must remain inaccessible from the LAN and internet; the setup checks that the server listener is loopback-only and stops the service if that check fails.

UltraVNC is a separate GPL-3.0 program, downloaded directly from its publisher rather than bundled in the PhoneBridge ZIP. Its source and license are available at https://github.com/ultravnc/UltraVNC.
If the remote desktop host is unavailable, rerun Start-PhoneBridge.cmd and approve the administrator prompt. Check the connector log for the Windows agent startup status; never open TCP 5900 on the firewall or router.
