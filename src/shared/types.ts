// Types shared by the Electron main process, the preload bridge and the React UI.

export interface ChatMessage {
  id: string;
  /** Short peer id of the sender ("me" for our own messages). */
  from: string;
  nick: string;
  text: string;
  /** Unix time in milliseconds, set by the sender. */
  ts: number;
}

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
  | { type: 'message'; message: ChatMessage };

/** API exposed to the renderer via contextBridge (window.p2p). */
export interface P2PApi {
  join(room: string, nick: string): Promise<{ topic: string }>;
  leave(): Promise<void>;
  send(text: string): Promise<ChatMessage>;
  onEvent(handler: (event: ChatEvent) => void): () => void;
}
