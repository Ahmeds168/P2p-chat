// Browser transport: implements the same P2PApi as the Electron preload, but
// connects peers directly with WebRTC data channels (via Trystero). Public
// Nostr relays are used only to exchange connection offers ("signalling");
// once peers are connected, messages go browser-to-browser, DTLS-encrypted.
//
// The room name doubles as the Trystero password, so the relays only ever see
// encrypted signalling data, never the room name in plain text.

import type { ChatEvent, ChatMessage, P2PApi, Peer } from '../shared/types';
import { MAX_NICK_LENGTH, MAX_TEXT_LENGTH, parseWireMessage } from '../shared/protocol';

/** The subset of a Trystero room that this module uses (keeps it testable). */
export interface RoomLike {
  makeAction<T>(namespace: string): {
    send(data: T, options?: { target?: string | string[] | null }): Promise<void>;
    onMessage(handler: (data: T, ctx: { peerId: string }) => unknown): () => void;
  };
  onPeerJoin(handler: (ctx: { peerId: string }) => unknown): () => void;
  onPeerLeave(handler: (ctx: { peerId: string }) => unknown): () => void;
  leave(): Promise<void>;
}

export type JoinRoomFn = (config: { appId: string; password: string; identity: 'none' }, roomId: string) => RoomLike;

export const APP_ID = 'ahmeds168.p2p-chat.web.v1';

type Hello = { type: 'hello'; nick: string };
type Chat = { type: 'chat'; id: string; nick: string; text: string; ts: number };

export function shortPeerId(peerId: string): string {
  return peerId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toLowerCase();
}

export function createWebP2P(joinRoom: JoinRoomFn): P2PApi {
  const handlers = new Set<(e: ChatEvent) => void>();
  const emit = (e: ChatEvent) => handlers.forEach((h) => h(e));

  let room: RoomLike | null = null;
  let nick = '';
  let sendChat: ((data: Chat) => Promise<void>) | null = null;
  const peers = new Map<string, Peer>(); // keyed by full Trystero peerId

  async function leave(): Promise<void> {
    if (!room) return;
    const r = room;
    room = null;
    sendChat = null;
    peers.clear();
    await r.leave();
    emit({ type: 'status', status: 'idle' });
  }

  return {
    async join(roomName, nickname) {
      const cleanRoom = roomName.trim();
      const cleanNick = nickname.trim().slice(0, MAX_NICK_LENGTH);
      if (!cleanRoom) throw new Error('Room name is required');
      if (!cleanNick) throw new Error('Nickname is required');

      await leave();
      nick = cleanNick;
      emit({ type: 'status', status: 'joining' });

      const roomId = cleanRoom.toLowerCase();
      try {
        room = joinRoom({ appId: APP_ID, password: roomId, identity: 'none' }, roomId);
      } catch (err) {
        emit({ type: 'status', status: 'error', error: err instanceof Error ? err.message : String(err) });
        throw err;
      }

      const hello = room.makeAction<Hello>('hello');
      const chat = room.makeAction<Chat>('chat');
      sendChat = (data) => chat.send(data);

      room.onPeerJoin(({ peerId }) => {
        const peer = { id: shortPeerId(peerId), nick: `peer-${shortPeerId(peerId)}` };
        peers.set(peerId, peer);
        emit({ type: 'peer-joined', peer: { ...peer } });
        hello.send({ type: 'hello', nick }, { target: peerId }).catch(() => {});
      });

      room.onPeerLeave(({ peerId }) => {
        if (peers.delete(peerId)) emit({ type: 'peer-left', peerId: shortPeerId(peerId) });
      });

      // Everything from a peer is untrusted: validate with the same rules as the desktop app.
      hello.onMessage((data, { peerId }) => {
        const msg = parseWireMessage(data);
        const peer = peers.get(peerId);
        if (msg?.type !== 'hello' || !peer) return;
        peer.nick = msg.nick;
        emit({ type: 'peer-updated', peer: { ...peer } });
      });

      chat.onMessage((data, { peerId }) => {
        const msg = parseWireMessage(data);
        if (msg?.type !== 'chat') return;
        const id = shortPeerId(peerId);
        const peer = peers.get(peerId);
        if (peer) peer.nick = msg.nick;
        emit({ type: 'message', message: { id: msg.id, from: id, nick: msg.nick, text: msg.text, ts: msg.ts } });
      });

      // WebRTC has no "announced" moment like the DHT, so we're joined as soon as the room is open.
      emit({ type: 'status', status: 'joined' });
      return { topic: roomId };
    },

    leave,

    async send(text) {
      const clean = text.trim();
      if (!clean) throw new Error('Message is empty');
      if (clean.length > MAX_TEXT_LENGTH) throw new Error(`Message is over ${MAX_TEXT_LENGTH} characters`);
      if (!sendChat) throw new Error('Not in a room');
      const message: ChatMessage = { id: crypto.randomUUID(), from: 'me', nick, text: clean, ts: Date.now() };
      await sendChat({ type: 'chat', id: message.id, nick, text: clean, ts: message.ts });
      return message;
    },

    onEvent(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
}
