# Native relay pairing protocol

This document extends the existing `ws(s)://.../ws/native-relay` protocol. It does not replace QR pairing or the existing authenticated relay key.

## Transport and roles

1. Connect with WebSocket binary frames disabled for application messages.
2. A host first sends `{"type":"host","id":"32-hex","keyHash":"64-hex"}`.
3. The relay responds `{"type":"ready","heartbeatSeconds":30}`.
4. Phones remain in the pending role until redemption or session join succeeds.
5. After pairing, text control frames and opaque binary tunnel frames are separate as in the existing relay.

## Existing authentication remains mandatory

QR pairing continues to use `invite` / `invite-ready` / `pair` with a capability.

Saved-device reconnection continues to use `join` with `id` and `key`. The relay key is derived and stored by the existing client implementation; the relay stores only its SHA-256 hash.

The six-digit code never grants control or session access by itself. Redemption requires a 64-byte hex capability, and the resulting byte tunnel still must complete the existing Phone Desk TLS and native pairing handshake.

## Host registers a six-digit code

Host control frame:

```json
{"type":"pairing-code-register","code":"483721","capabilityHash":"64-hex"}
```

The code is exactly six ASCII digits. The relay fixes lifetime at 300 seconds; clients must not send a TTL. The capability hash is the SHA-256 hash of the phone capability bytes encoded as 64 lowercase or uppercase hex.

Success:

```json
{"type":"pairing-code-ready","expiresAt":1730000000000,"expiresInSeconds":300}
```

Errors use:

```json
{"type":"pairing-code-error","error":"pairing-code-invalid"}
```

Possible registration errors: `pairing-code-invalid`, `pairing-code-in-use`.

## Phone redeems a six-digit code

Pending phone frame:

```json
{"type":"pairing-code-redeem","code":"483721","capability":"64-hex"}
```

Success:

The host receives `pairing-code-redeemed` followed by `paired`:

```json
{"type":"pairing-code-redeemed"}
{"type":"paired","mode":"pair"}
```

The phone receives:

```json
{"type":"paired","mode":"pair"}
```

The host then sends `{"type":"tunnel-ready"}` after connecting to its local existing pairing listener. The phone receives `{"type":"tunnel-ready"}` and may then exchange opaque binary TLS frames.

The redemption is single-use. After success, cancellation, expiry, or host disconnection it cannot establish another tunnel.

Errors use `pairing-code-error` followed by a WebSocket close code `1008`. Possible values:

- `pairing-code-invalid`: malformed code or capability
- `pairing-code-not-found`: unknown code
- `pairing-code-expired`: code lifetime ended
- `pairing-code-used`: code was already redeemed
- `pairing-code-cancelled`: host cancelled it or disconnected
- `pairing-code-capability-invalid`: capability does not match the host registration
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

- Codes expire exactly 300 seconds after registration.
- Expired and tombstone code records are removed automatically.
- A successful redemption immediately consumes the code.
- Host `release` ends the active tunnel but does not by itself cancel a separate unredeemed code.
- Host disconnect removes all of its hosts and codes.
- Phone disconnect releases the active tunnel and returns the host to `ready`.
- Redemption is limited to 10 attempts per minute per source address, with a five-minute lockout when the limit is exceeded.

## Backward-compatible aliases

For client rollout compatibility, the relay also accepts `code-register`, `register-code`, `code-redeem`, `redeem-code`, `code-cancel`, and `cancel-code` as aliases for the canonical message names above. New implementations must use the canonical names.
