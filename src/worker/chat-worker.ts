// Bare worker for the Orivon web version.
//
// In Orivon there is no Node main process with native add-ons, so Hyperswarm
// (which needs udx-native for its UDP sockets) runs here instead, inside Bare
// compiled to WebAssembly by orivon-bare-wasm. The Electron main process
// starts this file with `new Sidecar(...)` (see src/main/sidecar-node.ts) and
// talks to it over Bare's IPC channel with newline-delimited JSON:
//
//   main -> worker  { id, op: 'join' | 'leave' | 'send' | 'sendVoice', args }
//   worker -> main  { id, ok: true, result } | { id, ok: false, error }
//                   { event }   (a ChatEvent pushed to the UI)
//
// The chat logic itself is the same ChatNode the desktop app uses.

import b4a from 'b4a';
import { ChatNode, checkClip } from '../main/chat-node';
import type { ChatEvent } from '../shared/types';

declare const Bare: { argv: string[]; IPC: { on(e: 'data', fn: (chunk: Uint8Array) => void): void; on(e: 'end', fn: () => void): void; write(data: string): boolean; end(): void } };

/** Requests can carry a voice note (base64), so allow a few MB per line. */
const MAX_LINE = 8 * 1024 * 1024;

const ipc = Bare.IPC;
// Bare has no TextDecoder: keep raw bytes and decode whole lines with b4a.
let pending: Uint8Array = b4a.alloc(0);

const send = (msg: unknown) => ipc.write(JSON.stringify(msg) + '\n');

// `--bootstrap host:port[,host:port]` points the swarm at other DHT nodes.
// Only the tests use it (a local test network); the app uses the public DHT.
const at = Bare.argv.indexOf('--bootstrap');
const bootstrap = at !== -1 && Bare.argv[at + 1] ? Bare.argv[at + 1].split(',') : null;

const node = new ChatNode(
  (event: ChatEvent) => send({ event }),
  () => (bootstrap ? { bootstrap } : {})
);

async function handle(req: { id: number; op: string; args?: unknown[] }): Promise<unknown> {
  const args = Array.isArray(req.args) ? req.args : [];
  switch (req.op) {
    case 'join': {
      const [room, nick] = args;
      if (typeof room !== 'string' || typeof nick !== 'string') throw new Error('Invalid arguments');
      return node.join(room, nick);
    }
    case 'leave':
      return node.leave();
    case 'send': {
      const [text] = args;
      if (typeof text !== 'string') throw new Error('Invalid message');
      return node.send(text);
    }
    case 'sendVoice':
      return node.sendVoice(checkClip(args[0]));
    default:
      throw new Error(`Unknown request: ${req.op}`);
  }
}

ipc.on('data', (chunk: Uint8Array) => {
  pending = b4a.concat([pending, chunk]);
  let nl: number;
  while ((nl = pending.indexOf(10)) !== -1) {
    const line = b4a.toString(pending.subarray(0, nl), 'utf8');
    pending = pending.subarray(nl + 1);
    if (!line.trim()) continue;
    let req: { id: number; op: string; args?: unknown[] };
    try {
      req = JSON.parse(line);
    } catch {
      continue;
    }
    handle(req).then(
      (result) => send({ id: req.id, ok: true, result }),
      (err) => send({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) })
    );
  }
  if (pending.length > MAX_LINE) pending = b4a.alloc(0); // drop an oversized request
});

// The page closed the connection (tab closed or reloaded): leave the swarm.
ipc.on('end', () => {
  node.leave().finally(() => ipc.end());
});
