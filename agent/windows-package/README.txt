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

REMOTE DESKTOP HOST (ONE-TIME SETUP)

PhoneBridge V2 uses UltraVNC Server 1.8.3.0 as its current test candidate. It is not included in this ZIP. Download it only from the official UltraVNC website. Start it in application mode first; do not register a Windows service for the initial test.

In UltraVNC Admin Properties, enable Accept Socket Connections, Loopback Only, Allow Loopback Connections, and VNC Password. Disable the JavaViewer/HTTP connection and leave DSM plugins off. Use a VNC password of at most 8 characters; PhoneBridge asks for it on the phone and does not save it. Verify the server only accepts connections from 127.0.0.1. Never expose TCP 5900 or 5800 to your LAN or the internet.

Existing device credentials remain under AppData\Local\PhoneBridge\Agent.
