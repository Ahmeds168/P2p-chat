// Browser transport: implements the same P2PApi as the Electron preload, but
// connects peers directly with WebRTC data channels (via Trystero). Public
// Nostr relays are used only to exchange connection offers ("signalling");
// once peers are connected, messages go browser-to-browser, DTLS-encrypted.
//
// The room name doubles as the Trystero password, so the relays only ever see
// encrypted signalling data, never the room name in plain text.

import type { CallApi, CallState, ChatEvent, ChatMessage, P2PApi, Peer, VoiceClip } from '../shared/types';
import {
  CallSignal,
  isAudioMime,
  MAX_NICK_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_VOICE_B64,
  MAX_VOICE_MS,
  parseWireMessage,
  VoiceNote,
} from '../shared/protocol';

/** The subset of a Trystero room that this module uses (keeps it testable). */
export interface RoomLike {
  makeAction<T>(namespace: string): {
    send(data: T, options?: { target?: string | string[] | null }): Promise<void>;
    onMessage(handler: (data: T, ctx: { peerId: string }) => unknown): () => void;
  };
  onPeerJoin(handler: (ctx: { peerId: string }) => unknown): () => void;
  onPeerLeave(handler: (ctx: { peerId: string }) => unknown): () => void;
  leave(): Promise<void>;
  // Live audio for calls (optional so simple fakes still work).
  addStream?(stream: MediaStream, options?: { target?: string }): Promise<void>;
  removeStream?(stream: MediaStream, options?: { target?: string }): void;
  onPeerStream?(handler: (stream: MediaStream, ctx: { peerId: string }) => unknown): () => void;
}

/** Gets the microphone; tests replace it. */
export type GetMic = () => Promise<MediaStream>;
const defaultGetMic: GetMic = () =>
  navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });

/** How long a call rings before giving up. */
export const RING_MS = 35_000;

export type JoinRoomFn = (config: { appId: string; password: string; identity: 'none' }, roomId: string) => RoomLike;

export const APP_ID = 'ahmeds168.p2p-chat.web.v1';

type Hello = { type: 'hello'; nick: string };
type Chat = { type: 'chat'; id: string; nick: string; text: string; ts: number };

export function shortPeerId(peerId: string): string {
  return peerId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toLowerCase();
}

export function createWebP2P(joinRoom: JoinRoomFn, getMic: GetMic = defaultGetMic): P2PApi {
  const handlers = new Set<(e: ChatEvent) => void>();
  const emit = (e: ChatEvent) => handlers.forEach((h) => h(e));

  let room: RoomLike | null = null;
  let nick = '';
  let sendChat: ((data: Chat) => Promise<void>) | null = null;
  let sendVoiceNote: ((data: VoiceNote) => Promise<void>) | null = null;
  let signal: ((data: CallSignal, target?: string) => Promise<void>) | null = null;
  const peers = new Map<string, Peer>(); // keyed by full Trystero peerId

  // ---- call state ----
  let callState: CallState = 'idle';
  let mic: MediaStream | null = null;
  let muted = false;
  let ringer: string | null = null; // peer whose ring we're showing
  let ringTimer: ReturnType<typeof setTimeout> | null = null;
  const inCall = new Set<string>(); // peers in the call with us
  const sentTo = new Set<string>(); // peers we're sending our audio to

  const peerOf = (peerId: string): Peer => peers.get(peerId) ?? { id: shortPeerId(peerId), nick: `peer-${shortPeerId(peerId)}` };
  const emitCall = () =>
    emit({ type: 'call-state', state: callState, participants: [...inCall].map((p) => shortPeerId(p)), muted });

  function clearRing() {
    if (ringTimer) clearTimeout(ringTimer);
    ringTimer = null;
  }

  function sendAudioTo(peerId: string) {
    if (!room?.addStream || !mic || sentTo.has(peerId)) return;
    sentTo.add(peerId);
    room.addStream(mic, { target: peerId }).catch(() => sentTo.delete(peerId));
  }

  function dropPeerFromCall(peerId: string) {
    inCall.delete(peerId);
    if (sentTo.delete(peerId) && mic) {
      try {
        room?.removeStream?.(mic, { target: peerId });
      } catch {
        /* peer already gone */
      }
    }
    emit({ type: 'call-stream', peerId: shortPeerId(peerId), stream: null });
  }

  /** Ends our side of the call and frees the microphone. */
  function endCall(reason: 'hung-up' | 'declined' | 'no-answer' | 'mic-blocked', peer?: Peer, tellOthers = true) {
    clearRing();
    if (tellOthers && callState !== 'idle') signal?.({ type: 'call', kind: 'hangup' }).catch(() => {});
    for (const p of [...inCall, ...sentTo]) dropPeerFromCall(p);
    mic?.getTracks().forEach((t) => t.stop());
    mic = null;
    muted = false;
    const was = callState;
    callState = 'idle';
    if (was !== 'idle') {
      emitCall();
      emit({ type: 'call-ended', reason, ...(peer ? { peer } : {}) });
    }
  }

  async function openMic(): Promise<MediaStream> {
    if (mic) return mic;
    try {
      mic = await getMic();
      return mic;
    } catch (err) {
      emit({ type: 'call-ended', reason: 'mic-blocked', error: (err as { name?: string } | null)?.name || 'Error' });
      throw err;
    }
  }

  function onSignal(msg: CallSignal, peerId: string) {
    const peer = peerOf(peerId);
    switch (msg.kind) {
      case 'ring':
        if (callState === 'idle' && !ringer) {
          ringer = peerId;
          emit({ type: 'call-incoming', peer });
        } else if (callState !== 'idle') {
          // Already in a call: let them join it.
          signal?.({ type: 'call', kind: 'in-call' }, peerId).catch(() => {});
        }
        break;
      case 'accept':
        if (callState === 'idle') break;
        clearRing();
        inCall.add(peerId);
        callState = 'active';
        sendAudioTo(peerId);
        signal?.({ type: 'call', kind: 'in-call' }, peerId).catch(() => {});
        emitCall();
        break;
      case 'in-call':
        if (callState === 'idle') break;
        clearRing();
        inCall.add(peerId);
        callState = 'active';
        sendAudioTo(peerId);
        emitCall();
        break;
      case 'decline':
        if (callState === 'calling' && inCall.size === 0 && peers.size <= 1) endCall('declined', peer, false);
        else emit({ type: 'call-ended', reason: 'declined', peer });
        break;
      case 'hangup':
        if (ringer === peerId) {
          ringer = null;
          emit({ type: 'call-ended', reason: 'hung-up', peer });
          break;
        }
        if (!inCall.has(peerId) && !sentTo.has(peerId)) break;
        dropPeerFromCall(peerId);
        if (inCall.size === 0) endCall('hung-up', peer, false);
        else emitCall();
        break;
    }
  }

  const call: CallApi = {
    async start() {
      if (!signal) throw new Error('Not in a room');
      if (peers.size === 0) throw new Error('Nobody else is in this room yet');
      if (callState !== 'idle') return;
      await openMic();
      callState = 'calling';
      emitCall();
      await signal({ type: 'call', kind: 'ring' });
      clearRing();
      ringTimer = setTimeout(() => {
        if (callState === 'calling' && inCall.size === 0) endCall('no-answer');
      }, RING_MS);
    },
    async accept() {
      const from = ringer;
      ringer = null;
      if (!from || !signal) return;
      try {
        await openMic();
      } catch {
        signal({ type: 'call', kind: 'decline' }, from).catch(() => {});
        return;
      }
      callState = 'active';
      inCall.add(from);
      sendAudioTo(from);
      emitCall();
      // Tell everyone, so whoever is already in the call sends us their audio.
      await signal({ type: 'call', kind: 'accept' });
    },
    decline() {
      const from = ringer;
      ringer = null;
      if (from) signal?.({ type: 'call', kind: 'decline' }, from).catch(() => {});
    },
    hangUp() {
      endCall('hung-up');
    },
    setMuted(value) {
      muted = value;
      mic?.getAudioTracks().forEach((t) => (t.enabled = !value));
      emitCall();
    },
  };

  async function leave(): Promise<void> {
    if (!room) return;
    endCall('hung-up');
    ringer = null;
    const r = room;
    room = null;
    sendChat = null;
    sendVoiceNote = null;
    signal = null;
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
      const voice = room.makeAction<VoiceNote>('voice');
      const callAction = room.makeAction<CallSignal>('call');
      sendChat = (data) => chat.send(data);
      sendVoiceNote = (data) => voice.send(data);
      signal = (data, target) => callAction.send(data, target ? { target } : undefined);

      room.onPeerJoin(({ peerId }) => {
        const peer = { id: shortPeerId(peerId), nick: `peer-${shortPeerId(peerId)}` };
        peers.set(peerId, peer);
        emit({ type: 'peer-joined', peer: { ...peer } });
        hello.send({ type: 'hello', nick }, { target: peerId }).catch(() => {});
      });

      room.onPeerLeave(({ peerId }) => {
        if (ringer === peerId) {
          ringer = null;
          emit({ type: 'call-ended', reason: 'hung-up', peer: peerOf(peerId) });
        }
        if (inCall.has(peerId) || sentTo.has(peerId)) {
          dropPeerFromCall(peerId);
          if (inCall.size === 0 && callState === 'active') endCall('hung-up', peerOf(peerId), false);
          else emitCall();
        }
        if (peers.delete(peerId)) emit({ type: 'peer-left', peerId: shortPeerId(peerId) });
      });

      room.onPeerStream?.((stream, { peerId }) => {
        if (callState === 'idle') return; // not in a call: don't play anything
        emit({ type: 'call-stream', peerId: shortPeerId(peerId), stream });
      });

      voice.onMessage((data, { peerId }) => {
        const msg = parseWireMessage(data);
        if (msg?.type !== 'voice-note') return;
        const id = shortPeerId(peerId);
        const peer = peers.get(peerId);
        if (peer) peer.nick = msg.nick;
        emit({
          type: 'message',
          message: {
            id: msg.id,
            from: id,
            nick: msg.nick,
            text: '',
            ts: msg.ts,
            voice: { mime: msg.mime, durationMs: msg.durationMs, data: msg.data },
          },
        });
      });

      callAction.onMessage((data, { peerId }) => {
        const msg = parseWireMessage(data);
        if (msg?.type === 'call' && peers.has(peerId)) onSignal(msg, peerId);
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

    async sendVoice(clip: VoiceClip) {
      if (!sendVoiceNote) throw new Error('Not in a room');
      if (!isAudioMime(clip.mime)) throw new Error('Unsupported audio format');
      if (!(clip.durationMs > 0) || clip.durationMs > MAX_VOICE_MS + 1000) throw new Error('Voice notes can be up to 2 minutes');
      if (!clip.data || clip.data.length > MAX_VOICE_B64) throw new Error('Voice note is too large');
      const message: ChatMessage = {
        id: crypto.randomUUID(),
        from: 'me',
        nick,
        text: '',
        ts: Date.now(),
        voice: { mime: clip.mime, durationMs: Math.round(clip.durationMs), data: clip.data },
      };
      await sendVoiceNote({ type: 'voice-note', id: message.id, nick, ts: message.ts, ...message.voice! });
      return message;
    },

    call,

    onEvent(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
}
