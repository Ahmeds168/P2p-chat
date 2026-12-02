# P2P Chat

A serverless, end-to-end encrypted desktop chat app. Peers who join the same room name find each other on a distributed hash table and connect **directly** — there is no backend, no account, and no message is ever stored on a server.

Built with **Electron · React · TypeScript · Zustand · Hyperswarm** (the networking layer behind Holepunch's Pear runtime and Keet).

| Join | Chat |
|---|---|
| ![Join screen](docs/join.png) | ![Chat screen](docs/chat.png) |

## Features

- Join any room by name; everyone using the same name connects peer-to-peer
- Noise-encrypted connections with NAT hole-punching (via Hyperswarm / HyperDHT)
- Live peer list with nicknames, join/leave notices, Enter-to-send
- Defensive wire protocol: framing, validation and size limits on everything a peer sends
- Hardened Electron setup: `contextIsolation`, `sandbox`, no `nodeIntegration`, strict CSP, navigation blocked
- Tested: unit tests for the protocol and store, plus an integration test that runs **two real peers** on a local DHT testnet

## How it works

```
┌──────────── Electron app ────────────┐          ┌──── another peer ────┐
│  Renderer (React + Zustand)          │          │                      │
│     ▲ events        │ join/send/leave│          │                      │
│     │  window.p2p (preload bridge)   │          │                      │
│  Main process                        │  Noise   │                      │
│     ChatNode ── Hyperswarm ──────────┼─encrypted┼──▶ Hyperswarm         │
│                    │                 │  stream  │                      │
└────────────────────┼─────────────────┘          └──────────────────────┘
                     ▼
              HyperDHT (find peers by topic = hash(room name))
```

1. The room name is hashed (BLAKE2b) into a 32-byte **topic**.
2. `ChatNode` joins that topic on Hyperswarm, which announces us on the HyperDHT and hole-punches direct connections to everyone else on the topic.
3. Each connection exchanges a `hello` (nickname) and then `chat` messages as **newline-delimited JSON**. A `LineDecoder` reassembles frames from the stream and validates every message.
4. The main process forwards events to the UI over IPC; the React UI keeps all state in a **Zustand** store.

The networking layer (`src/main/chat-node.ts`) has no Electron dependency, which is what makes the two-peer integration test possible.

## Project structure

```
src/
  main/        Electron main process, ChatNode (P2P), wire protocol + tests
  preload/     contextBridge API exposed as window.p2p
  renderer/    React UI, Zustand store + tests
  shared/      Types shared by all three
  types/       Type declarations for Hyperswarm packages
```

## Run it

Requires Node 20+.

```bash
npm install
npm run dev        # Vite dev server + Electron with hot reload
# or
npm start          # production build, then launch
```

**Try a conversation:** start the app twice (two terminals with `npm start`, or two computers), enter different nicknames and the **same room name**. Peers usually connect within a few seconds.

```bash
npm test           # protocol, store and two-peer integration tests
npm run typecheck
```

## Notes

- Messages are only delivered to peers connected at the time — there's no history or offline delivery (a natural next step would be an append-only log with Hypercore/Autobase).
- Anyone who knows a room name can join it, so use long, unguessable names.
- Electron is pinned to v37, the last major that supports macOS 11 (Big Sur). Upgrade to the latest Electron when targeting newer macOS, since newer releases include security fixes.

## Ideas for next steps

- Persistent history with Hypercore
- File sharing with Hyperdrive
- Typing indicators and read receipts
- Packaging with electron-builder for macOS / Windows / Linux

## License

MIT © Syed Ahmed Ali Shah
