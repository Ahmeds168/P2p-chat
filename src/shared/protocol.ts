// Wire protocol between peers: newline-delimited JSON over an encrypted
// Hyperswarm (Noise) stream. TCP-like streams don't preserve message
// boundaries, so incoming bytes are buffered and split on "\n".

export const MAX_TEXT_LENGTH = 2000;
export const MAX_NICK_LENGTH = 32;
/** Drop a peer's buffer if it grows past this without a newline. */
export const MAX_FRAME_BYTES = 16 * 1024;

/** Voice notes: up to 2 minutes, and about 1 MB of audio. */
export const MAX_VOICE_MS = 120_000;
export const MAX_VOICE_B64 = 1_400_000;
/**
 * The desktop app sends a voice note as a header plus small parts, so every
 * line stays under MAX_FRAME_BYTES (older versions drop bigger lines and
 * simply ignore these new message types).
 */
export const VOICE_PART_CHARS = 12_000;
export const MAX_VOICE_PARTS = Math.ceil(MAX_VOICE_B64 / VOICE_PART_CHARS);

export type VoiceHeader = {
  type: 'voice';
  id: string;
  nick: string;
  ts: number;
  mime: string;
  durationMs: number;
  /** Number of `voice-part` lines that carry the audio. */
  parts: number;
};
export type VoicePart = { type: 'voice-part'; id: string; i: number; data: string };
/** A whole voice note in one message (the web app's data channel splits it for us). */
export type VoiceNote = Omit<VoiceHeader, 'type' | 'parts'> & { type: 'voice-note'; data: string };
export type CallSignal = { type: 'call'; kind: 'ring' | 'accept' | 'in-call' | 'decline' | 'hangup' };

export type WireMessage =
  | { type: 'hello'; nick: string }
  | { type: 'chat'; id: string; nick: string; text: string; ts: number }
  | VoiceHeader
  | VoicePart
  | VoiceNote
  | CallSignal;

const MIME_RE = /^audio\/(webm|ogg|mp4|mpeg|aac|x-m4a)(;[ a-z0-9=.,"-]*)?$/i;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

export const isAudioMime = (m: unknown): m is string => typeof m === 'string' && m.length <= 64 && MIME_RE.test(m);
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;
const isB64 = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && v.length % 4 === 0 && B64_RE.test(v);
const isDuration = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= MAX_VOICE_MS + 1000;
const isTs = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function encode(msg: WireMessage): string {
  return JSON.stringify(msg) + '\n';
}

/** Validates an untrusted object from a peer. Returns null if invalid. */
export function parseWireMessage(raw: unknown): WireMessage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  const nickOk =
    typeof m.nick === 'string' && m.nick.trim().length > 0 && m.nick.length <= MAX_NICK_LENGTH;

  if (m.type === 'hello' && nickOk) {
    return { type: 'hello', nick: (m.nick as string).trim() };
  }
  if (
    m.type === 'chat' &&
    nickOk &&
    typeof m.id === 'string' &&
    m.id.length > 0 &&
    m.id.length <= 64 &&
    typeof m.text === 'string' &&
    m.text.length > 0 &&
    m.text.length <= MAX_TEXT_LENGTH &&
    typeof m.ts === 'number' &&
    Number.isFinite(m.ts)
  ) {
    return { type: 'chat', id: m.id, nick: (m.nick as string).trim(), text: m.text, ts: m.ts };
  }
  if (m.type === 'voice' && nickOk && isId(m.id) && isTs(m.ts) && isAudioMime(m.mime) && isDuration(m.durationMs)) {
    const parts = m.parts;
    if (typeof parts === 'number' && Number.isInteger(parts) && parts > 0 && parts <= MAX_VOICE_PARTS) {
      return { type: 'voice', id: m.id, nick: (m.nick as string).trim(), ts: m.ts, mime: m.mime, durationMs: m.durationMs, parts };
    }
  }
  if (m.type === 'voice-part' && isId(m.id) && typeof m.i === 'number' && Number.isInteger(m.i) && m.i >= 0 && m.i < MAX_VOICE_PARTS) {
    if (typeof m.data === 'string' && m.data.length > 0 && m.data.length <= VOICE_PART_CHARS && B64_RE.test(m.data)) {
      return { type: 'voice-part', id: m.id, i: m.i, data: m.data };
    }
  }
  if (m.type === 'voice-note' && nickOk && isId(m.id) && isTs(m.ts) && isAudioMime(m.mime) && isDuration(m.durationMs) && isB64(m.data, MAX_VOICE_B64)) {
    return { type: 'voice-note', id: m.id, nick: (m.nick as string).trim(), ts: m.ts, mime: m.mime, durationMs: m.durationMs, data: m.data };
  }
  if (m.type === 'call' && (m.kind === 'ring' || m.kind === 'accept' || m.kind === 'in-call' || m.kind === 'decline' || m.kind === 'hangup')) {
    return { type: 'call', kind: m.kind };
  }
  return null;
}

/** Splits a byte stream into complete JSON lines. One decoder per connection. */
export class LineDecoder {
  private buffer = '';

  /** Returns the valid messages contained in this chunk (invalid lines are skipped). */
  push(chunk: string): WireMessage[] {
    this.buffer += chunk;
    if (this.buffer.length > MAX_FRAME_BYTES && !this.buffer.includes('\n')) {
      this.buffer = '';
      throw new Error('Frame too large');
    }
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';

    const out: WireMessage[] = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const msg = parseWireMessage(JSON.parse(line));
        if (msg) out.push(msg);
      } catch {
        // Malformed JSON from a peer: ignore the line rather than crash.
      }
    }
    return out;
  }
}

/** Splits a base64 recording into `voice-part` lines (desktop transport). */
export function voiceFrames(header: Omit<VoiceHeader, 'type' | 'parts'>, data: string): string[] {
  const parts: string[] = [];
  for (let i = 0; i < data.length; i += VOICE_PART_CHARS) parts.push(data.slice(i, i + VOICE_PART_CHARS));
  return [
    encode({ type: 'voice', ...header, parts: parts.length }),
    ...parts.map((chunk, i) => encode({ type: 'voice-part', id: header.id, i, data: chunk })),
  ];
}

export type AssembledVoice = Omit<VoiceNote, 'type'>;

/**
 * Puts a voice note back together from its header and parts (one per
 * connection). Keeps at most a few unfinished notes, so a misbehaving peer
 * can't make it hold on to unbounded memory.
 */
export class VoiceAssembler {
  private pending = new Map<string, { header?: VoiceHeader; parts: (string | undefined)[]; got: number; size: number }>();
  private static readonly MAX_PENDING = 3;

  push(msg: VoiceHeader | VoicePart): AssembledVoice | null {
    let entry = this.pending.get(msg.id);
    if (!entry) {
      if (this.pending.size >= VoiceAssembler.MAX_PENDING) {
        const oldest = this.pending.keys().next().value;
        if (oldest !== undefined) this.pending.delete(oldest);
      }
      entry = { parts: [], got: 0, size: 0 };
      this.pending.set(msg.id, entry);
    }
    if (msg.type === 'voice') {
      entry.header = msg;
    } else if (entry.parts[msg.i] === undefined) {
      entry.size += msg.data.length;
      if (entry.size > MAX_VOICE_B64) {
        this.pending.delete(msg.id);
        return null;
      }
      entry.parts[msg.i] = msg.data;
      entry.got++;
    }
    const h = entry.header;
    if (!h) return null;
    if (entry.parts.length > h.parts) {
      this.pending.delete(msg.id); // more parts than announced
      return null;
    }
    if (entry.got < h.parts) return null;
    this.pending.delete(msg.id);
    const data = entry.parts.join('');
    if (!isB64(data, MAX_VOICE_B64)) return null;
    return { id: h.id, nick: h.nick, ts: h.ts, mime: h.mime, durationMs: h.durationMs, data };
  }
}
