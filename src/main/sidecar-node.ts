// The Orivon web version's stand-in for ChatNode.
//
// Orivon runs this Electron main process inside a browser tab, where native
// add-ons such as udx-native (Hyperswarm's UDP sockets) cannot load. So, in
// Orivon, the chat runs in a Bare worker instead (src/worker/chat-worker.ts),
// which orivon-bare-wasm runs as WebAssembly in the page. `bare-sidecar` is
// answered by orivon-bare-wasm there; on the desktop the package is not
// installed, `startSidecarNode()` returns null and main.ts uses ChatNode.
//
// It has the same methods as ChatNode, so main.ts treats both alike.

import type { ChatEvent, ChatMessage, VoiceClip } from '../shared/types';

interface Duplex {
  write(data: string): boolean;
  end(): void;
  on(event: 'data', fn: (chunk: Uint8Array | string) => void): this;
  on(event: 'error' | 'close' | 'exit', fn: (...args: unknown[]) => void): this;
}
type SidecarClass = new (entry: string, args?: string[], opts?: Record<string, unknown>) => Duplex;

export interface ChatBackend {
  join(room: string, nick: string): Promise<{ topic: string }>;
  leave(): Promise<void>;
  send(text: string): ChatMessage | Promise<ChatMessage>;
  sendVoice(clip: VoiceClip): ChatMessage | Promise<ChatMessage>;
}

/** Starts the Bare worker if `bare-sidecar` is available (in Orivon), else returns null. */
export function startSidecarNode(emit: (event: ChatEvent) => void): ChatBackend | null {
  let Sidecar: SidecarClass;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('bare-sidecar');
    Sidecar = (mod.default ?? mod) as SidecarClass;
  } catch {
    return null; // desktop Electron: no Bare sidecar, use the in-process ChatNode
  }

  const worker = new Sidecar(require.resolve('../worker/chat-worker.js'));
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const decoder = new TextDecoder();
  let nextId = 1;
  let pending = '';
  let dead: Error | null = null;

  const fail = (err: Error) => {
    dead = err;
    for (const w of waiting.values()) w.reject(err);
    waiting.clear();
    emit({ type: 'status', status: 'error', error: err.message });
  };

  worker.on('data', (chunk) => {
    pending += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, nl);
      pending = pending.slice(nl + 1);
      if (!line.trim()) continue;
      let msg: { id?: number; ok?: boolean; result?: unknown; error?: string; event?: ChatEvent };
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.event) {
        emit(msg.event);
      } else if (typeof msg.id === 'number') {
        const w = waiting.get(msg.id);
        if (!w) continue;
        waiting.delete(msg.id);
        if (msg.ok) w.resolve(msg.result);
        else w.reject(new Error(msg.error || 'Request failed'));
      }
    }
  });
  worker.on('error', (e) => fail(e instanceof Error ? e : new Error(String(e))));
  worker.on('exit', () => fail(new Error('The peer-to-peer worker stopped. Reload the page to start it again.')));

  const call = <T>(op: string, ...args: unknown[]): Promise<T> => {
    if (dead) return Promise.reject(dead);
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      worker.write(JSON.stringify({ id, op, args }) + '\n');
    });
  };

  return {
    join: (room, nick) => call('join', room, nick),
    leave: () => call('leave'),
    send: (text) => call('send', text),
    sendVoice: (clip) => call('sendVoice', clip),
  };
}
