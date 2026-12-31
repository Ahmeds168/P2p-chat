// ChatNode: the peer-to-peer layer. It has no Electron dependency, so it can
// be unit/integration tested in plain Node (see chat-node.test.ts).
//
// How it works:
//  1. The room name is hashed into a 32-byte "topic".
//  2. Hyperswarm announces/looks up that topic on the HyperDHT and
//     hole-punches direct, Noise-encrypted connections to the other peers.
//  3. Each connection exchanges a `hello` (nickname), then `chat` messages
//     as newline-delimited JSON. There is no server and nothing is stored.
//
// It uses no Node built-in (no `crypto`, no global `Buffer`), so the same
// code also runs under Bare: in the Orivon web version it runs inside a Bare
// worker (src/worker/chat-worker.ts) compiled to WebAssembly.

import b4a from 'b4a';
import Hyperswarm, { NoiseSecretStream, SwarmOptions } from 'hyperswarm';
import hcrypto from 'hypercore-crypto';
import { ChatEvent, ChatMessage, NodeStatus, Peer, VoiceClip } from '../shared/types';
import {
  encode,
  isAudioMime,
  LineDecoder,
  MAX_NICK_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_VOICE_B64,
  MAX_VOICE_MS,
  VoiceAssembler,
  voiceFrames,
} from '../shared/protocol';

export function topicForRoom(room: string): Buffer {
  return hcrypto.data(b4a.from('p2p-chat/v1:' + room.trim().toLowerCase()) as Buffer);
}

export function shortId(publicKey: Buffer): string {
  return b4a.toString(publicKey, 'hex').slice(0, 8);
}

/** A random message id (hex); works in Node and in Bare. */
function newId(): string {
  return b4a.toString(hcrypto.randomBytes(16), 'hex');
}

interface Connection {
  socket: NoiseSecretStream;
  peer: Peer;
}

export class ChatNode {
  private swarm: Hyperswarm | null = null;
  private topic: Buffer | null = null;
  private connections = new Map<string, Connection>();
  private nick = '';
  private status: NodeStatus = 'idle';

  constructor(
    private readonly emit: (event: ChatEvent) => void,
    /** Options for each new swarm (tests inject a local DHT here). */
    private readonly swarmOptions: () => SwarmOptions = () => ({})
  ) {}

  get peers(): Peer[] {
    return [...this.connections.values()].map((c) => c.peer);
  }

  get myId(): string | null {
    return this.swarm ? shortId(this.swarm.keyPair.publicKey) : null;
  }

  async join(room: string, nick: string): Promise<{ topic: string }> {
    const cleanRoom = room.trim();
    const cleanNick = nick.trim().slice(0, MAX_NICK_LENGTH);
    if (!cleanRoom) throw new Error('Room name is required');
    if (!cleanNick) throw new Error('Nickname is required');

    await this.leave();
    this.nick = cleanNick;
    this.setStatus('joining');

    try {
      this.swarm = new Hyperswarm(this.swarmOptions());
      this.swarm.on('connection', (socket) => this.handleConnection(socket));
      this.topic = topicForRoom(cleanRoom);
      const discovery = this.swarm.join(this.topic, { server: true, client: true });
      await discovery.flushed(); // announced on the DHT
      this.setStatus('joined');
      return { topic: b4a.toString(this.topic, 'hex') };
    } catch (err) {
      this.setStatus('error', err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  async leave(): Promise<void> {
    if (!this.swarm) return;
    const swarm = this.swarm;
    this.swarm = null;
    this.topic = null;
    for (const { socket } of this.connections.values()) socket.destroy();
    this.connections.clear();
    await swarm.destroy();
    this.setStatus('idle');
  }

  /** Sends a message to every connected peer and returns our own copy. */
  send(text: string): ChatMessage {
    const clean = text.trim();
    if (!clean) throw new Error('Message is empty');
    if (clean.length > MAX_TEXT_LENGTH) throw new Error(`Message is over ${MAX_TEXT_LENGTH} characters`);
    if (!this.swarm) throw new Error('Not in a room');

    const message: ChatMessage = { id: newId(), from: 'me', nick: this.nick, text: clean, ts: Date.now() };
    const frame = encode({ type: 'chat', id: message.id, nick: message.nick, text: message.text, ts: message.ts });
    for (const { socket } of this.connections.values()) socket.write(frame);
    return message;
  }

  /** Sends a voice note to every connected peer and returns our own copy. */
  sendVoice(clip: VoiceClip): ChatMessage {
    if (!this.swarm) throw new Error('Not in a room');
    const { mime, durationMs, data } = checkClip(clip);
    const message: ChatMessage = {
      id: newId(),
      from: 'me',
      nick: this.nick,
      text: '',
      ts: Date.now(),
      voice: { mime, durationMs, data },
    };
    const frames = voiceFrames({ id: message.id, nick: this.nick, ts: message.ts, mime, durationMs }, data);
    for (const { socket } of this.connections.values()) for (const f of frames) socket.write(f);
    return message;
  }

  private handleConnection(socket: NoiseSecretStream): void {
    const id = shortId(socket.remotePublicKey);
    const conn: Connection = { socket, peer: { id, nick: `peer-${id}` } };
    const decoder = new LineDecoder();
    const voices = new VoiceAssembler();

    this.connections.get(id)?.socket.destroy(); // replace a stale duplicate
    this.connections.set(id, conn);
    this.emit({ type: 'peer-joined', peer: { ...conn.peer } });

    socket.setEncoding('utf8');
    socket.write(encode({ type: 'hello', nick: this.nick }));

    socket.on('data', (chunk: string) => {
      let messages;
      try {
        messages = decoder.push(chunk);
      } catch {
        socket.destroy(); // peer sent an oversized frame
        return;
      }
      for (const msg of messages) {
        if (msg.type === 'hello') {
          conn.peer = { id, nick: msg.nick };
          this.emit({ type: 'peer-updated', peer: { ...conn.peer } });
        } else if (msg.type === 'chat') {
          conn.peer.nick = msg.nick;
          this.emit({
            type: 'message',
            message: { id: msg.id, from: id, nick: msg.nick, text: msg.text, ts: msg.ts },
          });
        } else if (msg.type === 'voice' || msg.type === 'voice-part') {
          const v = voices.push(msg);
          if (!v) continue;
          conn.peer.nick = v.nick;
          this.emit({
            type: 'message',
            message: {
              id: v.id,
              from: id,
              nick: v.nick,
              text: '',
              ts: v.ts,
              voice: { mime: v.mime, durationMs: v.durationMs, data: v.data },
            },
          });
        }
        // Other types (calls, whole voice notes) belong to the web app: ignore.
      }
    });

    const onGone = () => {
      if (this.connections.get(id) !== conn) return;
      this.connections.delete(id);
      this.emit({ type: 'peer-left', peerId: id });
    };
    socket.on('close', onGone);
    socket.on('error', () => {}); // 'close' follows; avoid unhandled errors
  }

  private setStatus(status: NodeStatus, error?: string): void {
    this.status = status;
    this.emit({ type: 'status', status, ...(error ? { error } : {}) });
  }

  get currentStatus(): NodeStatus {
    return this.status;
  }
}

/** Validates a recording handed to us by the UI. */
export function checkClip(clip: unknown): VoiceClip {
  const c = clip as Partial<VoiceClip> | null;
  if (!c || typeof c !== 'object') throw new Error('Invalid voice note');
  if (!isAudioMime(c.mime)) throw new Error('Unsupported audio format');
  if (typeof c.durationMs !== 'number' || !(c.durationMs > 0) || c.durationMs > MAX_VOICE_MS + 1000) {
    throw new Error('Voice notes can be up to 2 minutes');
  }
  if (typeof c.data !== 'string' || !c.data || c.data.length > MAX_VOICE_B64) {
    throw new Error('Voice note is too large');
  }
  return { mime: c.mime, durationMs: Math.round(c.durationMs), data: c.data };
}
