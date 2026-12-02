// Zustand store: all UI state lives here. Events from the P2P layer are
// applied through `applyEvent`, which is pure-ish and unit tested.

import { create } from 'zustand';
import type { ChatEvent, ChatMessage, NodeStatus, Peer } from '../shared/types';

export type SystemNote = { id: string; kind: 'system'; text: string; ts: number };
export type FeedItem = (ChatMessage & { kind: 'chat' }) | SystemNote;

export interface ChatState {
  nick: string;
  room: string;
  status: NodeStatus;
  error: string | null;
  peers: Record<string, Peer>;
  feed: FeedItem[];

  setIdentity(nick: string, room: string): void;
  applyEvent(event: ChatEvent): void;
  addOwnMessage(message: ChatMessage): void;
  setError(error: string | null): void;
  reset(): void;
}

const MAX_FEED = 500;
let noteSeq = 0;

const note = (text: string): SystemNote => ({ id: `sys-${++noteSeq}`, kind: 'system', text, ts: Date.now() });
const append = (feed: FeedItem[], item: FeedItem) => [...feed, item].slice(-MAX_FEED);

const initial = { nick: '', room: '', status: 'idle' as NodeStatus, error: null, peers: {}, feed: [] };

export const useChat = create<ChatState>((set, get) => ({
  ...initial,

  setIdentity: (nick, room) => set({ nick, room }),
  setError: (error) => set({ error }),
  reset: () => set({ ...initial, nick: get().nick }),

  addOwnMessage: (message) => set((s) => ({ feed: append(s.feed, { ...message, kind: 'chat' }) })),

  applyEvent: (event) =>
    set((s) => {
      switch (event.type) {
        case 'status':
          return { status: event.status, error: event.error ?? (event.status === 'error' ? 'Unknown error' : null) };
        case 'peer-joined':
          return { peers: { ...s.peers, [event.peer.id]: event.peer } };
        case 'peer-updated': {
          const isNew = s.peers[event.peer.id]?.nick !== event.peer.nick;
          return {
            peers: { ...s.peers, [event.peer.id]: event.peer },
            feed: isNew ? append(s.feed, note(`${event.peer.nick} joined`)) : s.feed,
          };
        }
        case 'peer-left': {
          const { [event.peerId]: gone, ...rest } = s.peers;
          return { peers: rest, feed: gone ? append(s.feed, note(`${gone.nick} left`)) : s.feed };
        }
        case 'message':
          // Ignore duplicates (same id), e.g. if a peer reconnects and resends.
          if (s.feed.some((f) => f.id === event.message.id)) return {};
          return {
            feed: append(s.feed, { ...event.message, kind: 'chat' }),
            peers: s.peers[event.message.from]
              ? { ...s.peers, [event.message.from]: { id: event.message.from, nick: event.message.nick } }
              : s.peers,
          };
      }
    }),
}));
