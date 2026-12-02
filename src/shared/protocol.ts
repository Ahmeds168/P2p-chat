// Wire protocol between peers: newline-delimited JSON over an encrypted
// Hyperswarm (Noise) stream. TCP-like streams don't preserve message
// boundaries, so incoming bytes are buffered and split on "\n".

export const MAX_TEXT_LENGTH = 2000;
export const MAX_NICK_LENGTH = 32;
/** Drop a peer's buffer if it grows past this without a newline. */
export const MAX_FRAME_BYTES = 16 * 1024;

export type WireMessage =
  | { type: 'hello'; nick: string }
  | { type: 'chat'; id: string; nick: string; text: string; ts: number };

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
