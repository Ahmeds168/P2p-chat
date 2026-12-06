// Zustand store: all UI state lives here. Events from the P2P layer are
// applied through `applyEvent`, which is pure-ish and unit tested.

import { create } from 'zustand';
import { micErrorMessage } from './components/useRecorder';
import type { CallState, ChatEvent, ChatMessage, NodeStatus, Peer } from '../shared/types';

export type SystemNote = { id: string; kind: 'system'; text: string; ts: number };
export type FeedItem = (ChatMessage & { kind: 'chat' }) | SystemNote;

export interface ChatState {
  nick: string;
  room: string;
  status: NodeStatus;
  error: string | null;
  peers: Record<string, Peer>;
  feed: FeedItem[];
  /** Voice call (web app). */
  call: { state: CallState; participants: string[]; muted: boolean };
  incomingCall: Peer | null;
  /** Live audio per peer id (MediaStream objects). */
  callStreams: Record<string, MediaStream>;

  setIdentity(nick: string, room: string): void;
  applyEvent(event: ChatEvent): void;
  addOwnMessage(message: ChatMessage): void;
  setError(error: string | null): void;
  clearIncomingCall(): void;
  reset(): void;
}

const MAX_FEED = 500;
let noteSeq = 0;

const note = (text: string): SystemNote => ({ id: `sys-${++noteSeq}`, kind: 'system', text, ts: Date.now() });
const append = (feed: FeedItem[], item: FeedItem) => [...feed, item].slice(-MAX_FEED);

const idleCall = { state: 'idle' as CallState, participants: [] as string[], muted: false };
const initial = {
  nick: '',
  room: '',
  status: 'idle' as NodeStatus,
  error: null,
  peers: {},
  feed: [],
  call: idleCall,
  incomingCall: null,
  callStreams: {},
};

export const useChat = create<ChatState>((set, get) => ({
  ...initial,

  setIdentity: (nick, room) => set({ nick, room }),
  setError: (error) => set({ error }),
  clearIncomingCall: () => set({ incomingCall: null }),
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

        case 'call-incoming':
          return { incomingCall: event.peer };

        case 'call-state': {
          const started = s.call.state !== 'active' && event.state === 'active';
          return {
            call: { state: event.state, participants: event.participants, muted: event.muted },
            callStreams: event.state === 'idle' ? {} : s.callStreams,
            feed: started ? append(s.feed, note('Call started')) : s.feed,
          };
        }

        case 'call-ended': {
          const who = event.peer?.nick ?? 'They';
          const missed = event.reason === 'hung-up' && s.incomingCall && s.incomingCall.id === event.peer?.id;
          const text = missed
            ? `Missed call from ${who}`
            : event.reason === 'declined'
              ? `${who} declined the call`
              : event.reason === 'no-answer'
                ? 'No answer'
                : event.reason === 'mic-blocked'
                  ? micErrorMessage({ name: event.error })
                  : 'Call ended';
          return {
            incomingCall: missed ? null : s.incomingCall,
            feed: append(s.feed, note(text)),
          };
        }

        case 'call-stream': {
          const { [event.peerId]: _old, ...rest } = s.callStreams;
          return { callStreams: event.stream ? { ...rest, [event.peerId]: event.stream as MediaStream } : rest };
        }
      }
      return {};
    }),
}));
