# P2P Chat

A serverless, end-to-end encrypted chat app. Peers who join the same room name find each other and connect **directly** — there is no backend, no account, and no message is ever stored on a server.

It ships in two versions that share the same React UI, Zustand store and message validation:

| | Desktop | Web |
|---|---|---|
| Runs as | Electron app | Static site on Vercel — **[try it live](https://ahmed-p2p-chat.vercel.app)** |
| Peer discovery | HyperDHT (Hyperswarm) | Public Nostr relays (signalling only) |
| Connection | Noise-encrypted stream with NAT hole-punching | WebRTC data channel (DTLS-encrypted) |

Built with **Electron · React · TypeScript · Zustand · Hyperswarm · WebRTC**. Hyperswarm is the networking layer behind Holepunch's Pear runtime and Keet.

> Desktop and web peers use different networks, so a desktop user and a browser user can't chat with each other.

| Join | Chat |
|---|---|
| ![Join screen](docs/join.png) | ![Chat screen](docs/chat.png) |

## Features

- Join any room by name; everyone using the same name connects peer-to-peer
- Web version: share an invite link (`?room=...`) and chat browser-to-browser over WebRTC
- Noise-encrypted connections with NAT hole-punching (via Hyperswarm / HyperDHT)
- Live peer list with nicknames, join/leave notices, Enter-to-send
- Defensive wire protocol: framing, validation and size limits on everything a peer sends
- Hardened Electron setup: `contextIsolation`, `sandbox`, no `nodeIntegration`, strict CSP, navigation blocked
- Tested: unit tests for the protocol and store, an integration test that runs **two real Hyperswarm peers** on a local DHT testnet, and a two-browser test of the WebRTC transport against an in-memory network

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

**Web version:** a browser has no preload, so `main.tsx` loads `src/renderer/web-p2p.ts` instead. It implements the same `P2PApi` with [Trystero](https://github.com/dmotz/trystero): public Nostr relays are used only to exchange WebRTC connection offers, and the room name is used as the password, so relays never see it in plain text. After that, messages go browser-to-browser. Every incoming message goes through the same `parseWireMessage` validation as the desktop app.

## Project structure

```
src/
  main/        Electron main process, ChatNode (P2P), wire protocol + tests
  preload/     contextBridge API exposed as window.p2p
  renderer/    React UI, Zustand store, WebRTC transport (web-p2p.ts) + tests
  shared/      Types and wire-protocol validation shared by desktop and web
  types/       Type declarations for Hyperswarm packages
  worker/      Bare worker that runs ChatNode in the Orivon version
```

## Run it

Requires Node 20+.

```bash
npm install
npm run dev        # Vite dev server + Electron with hot reload
# or
npm start          # production build, then launch
```

Web version:

```bash
npm run dev:web    # open http://localhost:5173 in two browser windows (one private)
npm run build:web  # static site in dist/web (this is what Vercel deploys)
```

**Try a conversation:** start the app twice (two terminals with `npm start`, or two computers), enter different nicknames and the **same room name**. Peers usually connect within a few seconds.

```bash
npm test           # protocol, store and two-peer integration tests
npm run typecheck
```

## Orivon version (open it from one address)

The desktop app also runs in [Orivon](https://docs.orivonstack.com), a browser that runs Electron apps from a single `ipns://` address, with no install:

**p2p-chat.og**, also reachable as `ipns://k51qzi5uqu5dkeludteaw8cypgk5wtto5exf13qth8erpyaonx14nhjs0dwq2y`

Open either address in Orivon.

How it works:

- `orivon-sdk` runs the Electron main process, the preload and the React UI in the browser tab.
- A tab can't load native add-ons, and Hyperswarm needs `udx-native` for its UDP sockets. So in Orivon the chat runs in a **Bare worker** (`src/worker/chat-worker.ts`), which `orivon-bare-wasm` runs as WebAssembly in the page.
- The main process starts that worker with `bare-sidecar` (`src/main/sidecar-node.ts`) and talks to it over newline-delimited JSON. On the desktop there is no sidecar, so it keeps using `ChatNode` in-process.
- `ChatNode` uses no Node built-ins, so the same chat code runs in Node and in Bare. Orivon users and desktop users share rooms.

Build and publish:

```bash
npx orivon-sdk start          # local preview
npx orivon-sdk build          # writes dist-orivon/
npx orivon-sdk check
npx orivon-sdk release ipns   # signs an IPNS record, writes orivon-release/<name>-<date>.orivon-console.zip
```

Upload the zip at https://launch.orivon.eth.limo. `release ipns` signs with the key in `~/.orivon/ipns`: keep that key private and backed up, never commit it, since it is the only way to update the address.

## Notes

- The web version relies on public Nostr relays and public STUN servers to set up connections. On some strict corporate or mobile networks WebRTC can't connect without a TURN relay server.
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
