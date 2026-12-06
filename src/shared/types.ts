// Types shared by the Electron main process, the preload bridge and the React UI.

export interface ChatMessage {
  id: string;
  /** Short peer id of the sender ("me" for our own messages). */
  from: string;
  nick: string;
  text: string;
  /** Unix time in milliseconds, set by the sender. */
  ts: number;
  /** Present for voice notes (then `text` is empty). */
  voice?: VoiceClip;
}

export interface VoiceClip {
  /** e.g. "audio/webm;codecs=opus" or "audio/mp4". */
  mime: string;
  durationMs: number;
  /** The recording, base64-encoded. */
  data: string;
}

/** Where a live voice call stands, as seen by this device. */
export type CallState = 'idle' | 'calling' | 'active';

export interface Peer {
  /** First 8 hex chars of the peer's Noise public key. */
  id: string;
  nick: string;
}

export type NodeStatus = 'idle' | 'joining' | 'joined' | 'error';

/** Events pushed from the main process to the UI. */
export type ChatEvent =
  | { type: 'status'; status: NodeStatus; error?: string }
  | { type: 'peer-joined'; peer: Peer }
  | { type: 'peer-updated'; peer: Peer }
  | { type: 'peer-left'; peerId: string }
  | { type: 'message'; message: ChatMessage }
  // Voice calls (web app only).
  | { type: 'call-incoming'; peer: Peer }
  | { type: 'call-state'; state: CallState; participants: string[]; muted: boolean }
  | { type: 'call-ended'; reason: 'hung-up' | 'declined' | 'no-answer' | 'mic-blocked'; peer?: Peer; error?: string }
  /** A peer's live audio (a MediaStream), or null when it stops. */
  | { type: 'call-stream'; peerId: string; stream: unknown };

/** API exposed to the renderer via contextBridge (window.p2p). */
export interface P2PApi {
  join(room: string, nick: string): Promise<{ topic: string }>;
  leave(): Promise<void>;
  send(text: string): Promise<ChatMessage>;
  sendVoice(clip: VoiceClip): Promise<ChatMessage>;
  /** Voice calls. Only the web transport has them. */
  call?: CallApi;
  onEvent(handler: (event: ChatEvent) => void): () => void;
}

export interface CallApi {
  start(): Promise<void>;
  accept(): Promise<void>;
  decline(): void;
  hangUp(): void;
  setMuted(muted: boolean): void;
}
