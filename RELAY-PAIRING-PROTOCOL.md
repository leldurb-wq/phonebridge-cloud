# Native relay rendezvous protocol

This document defines six-digit rendezvous on the existing `ws(s)://.../ws/native-relay` endpoint. It extends, and does not replace, QR pairing or saved-device reconnection.

## Transport and roles

1. Connect with WebSocket binary frames disabled for application messages.
2. A host first sends `{"type":"host","id":"32-hex","keyHash":"64-hex"}`.
3. The relay responds `{"type":"ready","heartbeatSeconds":30}`.
4. Phones remain in the pending role until redemption or session join succeeds.
5. After pairing, text control frames and opaque binary tunnel frames are separate as in the existing relay.

## The six-digit code is rendezvous only

QR pairing continues to use `invite` / `invite-ready` / `pair` with a capability.

Saved-device reconnection continues to use `join` with `id` and `key`. The relay key is derived and stored by the existing client implementation; the relay stores only its SHA-256 hash.

The host generates the six-digit code with a cryptographically secure random-number generator. Neither side derives a key, capability, or other security secret from it. The relay uses the short-lived code only to find the connected host and open a one-time tunnel; it does not treat the code as authentication or authorization.

The tunnel carries the unchanged Phone Desk TLS and native pairing handshake. After rendezvous, the phone sends `pair.start` with its identity and a commitment to a fresh nonce; the computer replies with `pair.nonce`; the phone sends `pair.reveal`. Both sides derive the separate SAS from the TLS-pinned computer fingerprint and handshake nonces. The users compare that SAS, the phone sends `pair.confirm`, and the computer user explicitly allows the request. The host sends `pair.ok` and creates a persistent pairing token only after both confirmations. The rendezvous code is never reused as that SAS or as any handshake secret. A relay `paired` response means only that rendezvous succeeded; it is not a successful device pairing.

## Host registers a six-digit code

Host control frame:

```json
{"type":"pairing-code-register","code":"483721"}
```

`code` is a string of exactly six ASCII digits, including any leading zeroes. No capability, credential, host metadata, or TTL is sent. The relay keeps the code-to-host association in memory only and fixes lifetime at exactly 300 seconds; clients cannot extend it.

Success:

```json
{"type":"pairing-code-ready","expiresAt":1730000000000,"expiresInSeconds":300}
```

Errors use:

```json
{"type":"pairing-code-error","error":"pairing-code-invalid"}
```

Possible registration errors: `pairing-code-invalid`, `pairing-code-in-use`. A code cannot be re-registered while active or while its used/cancelled/expired tombstone is retained, preventing an old redemption from matching a freshly opened session. The host remains connected after a registration error and may register a new random code.

## Phone redeems a six-digit code

Pending phone frame:

```json
{"type":"pairing-code-redeem","code":"483721"}
```

No other data is needed from the phone for rendezvous. Success:

The host receives `pairing-code-redeemed` and `paired`:

```json
{"type":"pairing-code-redeemed"}
{"type":"paired","mode":"pair"}
```

The phone receives:

```json
{"type":"paired","mode":"pair"}
```

The host then sends `{"type":"tunnel-ready"}` after connecting to its local existing pairing listener. The phone receives `{"type":"tunnel-ready"}` and may then exchange opaque binary TLS frames.

The redemption is single-use. After success, cancellation, expiry, or host disconnection the code cannot establish another tunnel. A second attempt does not create a replacement pairing or bypass native confirmation.

Errors use `pairing-code-error` followed by a WebSocket close code `1008`. Possible values:

- `pairing-code-invalid`: malformed code or unexpected payload fields
- `pairing-code-not-found`: unknown code
- `pairing-code-expired`: code lifetime ended
- `pairing-code-used`: code was already redeemed
- `pairing-code-cancelled`: host cancelled it or disconnected
- `pairing-code-rate-limited`: too many redemptions from the same network address
- `busy`: host already has an active tunnel
- `host-offline`: host disconnected or is unavailable

Unknown, pending, or unauthorized peers cannot register codes or cancel host sessions.

## Host cancellation

Cancel one code:

```json
{"type":"pairing-code-cancel","code":"483721"}
```

Cancel every code owned by the authenticated host:

```json
{"type":"pairing-code-cancel"}
```

Response:

```json
{"type":"pairing-code-cancelled","cancelled":1}
```

## Lifecycle

- Codes expire at registration time plus exactly 300,000 milliseconds. Redemption at or after the expiry instant fails.
- Active code mappings and short-lived used/cancelled/expired tombstones exist only in relay memory; expired records are removed automatically.
- A successful redemption immediately consumes the code.
- Host `release` ends the active tunnel but does not by itself cancel a separate unredeemed code.
- Host disconnect removes all of its hosts and codes.
- Phone disconnect releases the active tunnel and returns the host to `ready`.
- Redemption is limited to 10 attempts per minute per source address, with a five-minute lockout when the limit is exceeded.
- After rendezvous, only the existing pinned-TLS native pairing exchange can complete the new pairing; both phone confirmation and host approval remain required.

## Backward-compatible aliases

For client rollout compatibility, the relay also accepts `code-register`, `register-code`, `code-redeem`, `redeem-code`, `code-cancel`, and `cancel-code` as aliases for the canonical message names above. New implementations must use the canonical names.
