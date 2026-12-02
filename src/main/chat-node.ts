// ChatNode: the peer-to-peer layer. It has no Electron dependency, so it can
// be unit/integration tested in plain Node (see chat-node.test.ts).
//
// How it works:
//  1. The room name is hashed into a 32-byte "topic".
//  2. Hyperswarm announces/looks up that topic on the HyperDHT and
//     hole-punches direct, Noise-encrypted connections to the other peers.
//  3. Each connection exchanges a `hello` (nickname), then `chat` messages
//     as newline-delimited JSON. There is no server and nothing is stored.

import { randomUUID } from 'crypto';
import Hyperswarm, { NoiseSecretStream, SwarmOptions } from 'hyperswarm';
import hcrypto from 'hypercore-crypto';
import { ChatEvent, ChatMessage, NodeStatus, Peer } from '../shared/types';
import { encode, LineDecoder, MAX_NICK_LENGTH, MAX_TEXT_LENGTH } from '../shared/protocol';

export function topicForRoom(room: string): Buffer {
  return hcrypto.data(Buffer.from('p2p-chat/v1:' + room.trim().toLowerCase()));
}

export function shortId(publicKey: Buffer): string {
  return publicKey.toString('hex').slice(0, 8);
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
      return { topic: this.topic.toString('hex') };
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

    const message: ChatMessage = { id: randomUUID(), from: 'me', nick: this.nick, text: clean, ts: Date.now() };
    const frame = encode({ type: 'chat', id: message.id, nick: message.nick, text: message.text, ts: message.ts });
    for (const { socket } of this.connections.values()) socket.write(frame);
    return message;
  }

  private handleConnection(socket: NoiseSecretStream): void {
    const id = shortId(socket.remotePublicKey);
    const conn: Connection = { socket, peer: { id, nick: `peer-${id}` } };
    const decoder = new LineDecoder();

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
        } else {
          conn.peer.nick = msg.nick;
          this.emit({
            type: 'message',
            message: { id: msg.id, from: id, nick: msg.nick, text: msg.text, ts: msg.ts },
          });
        }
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
