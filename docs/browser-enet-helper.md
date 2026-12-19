# ENET in the browser: the local helper

A browser page cannot open the TCP (HSFZ, port 6801) and UDP (discovery,
port 6811) sockets a BMW ENET adapter needs. So ENET in the browser works
through a small helper process on the same PC:

```bash
pnpm helper            # or: pnpm cli helper [--port N] [--origin URL]
pnpm app:dev           # or open the hosted OpenDiag app
```

1. Plug the ENET cable between the PC and the car (or join the adapter's WiFi),
   ignition on, engine off, other diagnostic apps closed.
2. Run the helper. It prints a fresh pairing code.
3. In the browser app choose ENET, paste the pairing code, and press
   **Pair and find ENET**. Discovery finds the one adapter that answers, or
   type its local address instead.
4. Scan, faults, live data and Doctor run read-only over HSFZ.
5. Ctrl+C in the helper window stops it and frees the adapter.

## Security

Any website you visit could try to reach a program listening on your own
computer, so the helper is built for that threat:

- Binds `127.0.0.1` only, never the LAN or internet.
- Checks the `Host` header (DNS-rebinding) and only answers CORS for
  allow-listed origins: the hosted OpenDiag origin, loopback development
  origins, and any exact `--origin` you add for a self-hosted copy.
  Chrome's Private Network Access preflight is answered only for those origins.
- Every call needs the pairing code: 24 random bytes, new every run, sent as
  an `Authorization: Bearer` header (HTTP) or first WebSocket message, never
  in a URL, compared in constant time, with failed-attempt rate limiting.
- The API is the same fixed, read-only channel list as the desktop app
  (`packages/desktop/src/contract.ts`). There is no raw-UDS, clear, write,
  reset, coding or shell call, arguments are validated, ENET hosts must be
  local-network addresses, and the transport itself is wrapped read-only.
- Request bodies and WebSocket frames are size-capped; one session is
  serialized so requests never interleave on the adapter.

## Protocol

- `GET /health` — `{ok, service:"opendiag-helper", readOnly:true, authRequired:true}`
- `POST /rpc` — `{id, channel, args}` → `{id, ok:true, data}` or `{id, ok:false, error}`
- `GET /ws` — WebSocket; first message `{"type":"auth","token":"..."}`, then
  the same `{id, channel, args}` messages.

Not yet verified on a real car or adapter; the fake HSFZ gateway tests cover
connect, faults, live data, pairing, origin/host rejection and WebSocket auth.
