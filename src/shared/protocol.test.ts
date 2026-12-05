import { describe, expect, it } from 'vitest';
import {
  encode,
  LineDecoder,
  MAX_FRAME_BYTES,
  MAX_TEXT_LENGTH,
  MAX_VOICE_B64,
  parseWireMessage,
  VoiceAssembler,
  VoiceHeader,
  VoicePart,
  voiceFrames,
} from './protocol';

describe('LineDecoder', () => {
  it('reassembles a message split across chunks', () => {
    const d = new LineDecoder();
    const frame = encode({ type: 'hello', nick: 'Ahmed' });
    expect(d.push(frame.slice(0, 7))).toEqual([]);
    expect(d.push(frame.slice(7))).toEqual([{ type: 'hello', nick: 'Ahmed' }]);
  });

  it('splits several messages in one chunk', () => {
    const d = new LineDecoder();
    const chunk =
      encode({ type: 'hello', nick: 'A' }) +
      encode({ type: 'chat', id: '1', nick: 'A', text: 'hi', ts: 1 });
    expect(d.push(chunk)).toHaveLength(2);
  });

  it('skips malformed JSON and invalid messages without throwing', () => {
    const d = new LineDecoder();
    const out = d.push('{oops\n{"type":"chat"}\n' + encode({ type: 'hello', nick: 'B' }));
    expect(out).toEqual([{ type: 'hello', nick: 'B' }]);
  });

  it('throws on an oversized frame with no newline', () => {
    const d = new LineDecoder();
    expect(() => d.push('x'.repeat(MAX_FRAME_BYTES + 1))).toThrow('Frame too large');
  });
});

describe('parseWireMessage', () => {
  const valid = { type: 'chat', id: 'abc', nick: 'Ahmed', text: 'salam', ts: 1700000000000 };

  it('accepts a valid chat message', () => {
    expect(parseWireMessage(valid)).toEqual(valid);
  });

  it('rejects too-long text, empty nick and wrong types', () => {
    expect(parseWireMessage({ ...valid, text: 'x'.repeat(MAX_TEXT_LENGTH + 1) })).toBeNull();
    expect(parseWireMessage({ ...valid, nick: '   ' })).toBeNull();
    expect(parseWireMessage({ ...valid, ts: 'now' })).toBeNull();
    expect(parseWireMessage({ type: 'admin', nick: 'x' })).toBeNull();
    expect(parseWireMessage(null)).toBeNull();
  });
});

describe('voice notes', () => {
  const header = { id: 'v1', nick: 'Ahmed', ts: 1, mime: 'audio/webm;codecs=opus', durationMs: 3000 };
  const audio = Buffer.alloc(40_000, 3).toString('base64');

  it('splits a recording into lines that each fit in a frame, and puts it back together', () => {
    const frames = voiceFrames(header, audio);
    expect(frames.length).toBeGreaterThan(2);
    for (const f of frames) expect(f.length).toBeLessThan(MAX_FRAME_BYTES);

    const d = new LineDecoder();
    const asm = new VoiceAssembler();
    const done = d
      .push(frames.join(''))
      .map((m) => asm.push(m as VoiceHeader | VoicePart))
      .filter(Boolean);
    expect(done).toEqual([{ ...header, data: audio }]);
  });

  it('works when the parts arrive before the header', () => {
    const msgs = new LineDecoder().push(voiceFrames(header, audio).join('')) as (VoiceHeader | VoicePart)[];
    const asm = new VoiceAssembler();
    const [h, ...parts] = msgs;
    for (const p of parts) expect(asm.push(p)).toBeNull();
    expect(asm.push(h)).toEqual({ ...header, data: audio });
  });

  it('rejects bad formats, sizes and durations', () => {
    expect(parseWireMessage({ type: 'voice-note', ...header, mime: 'text/html', data: 'AAAA' })).toBeNull();
    expect(parseWireMessage({ type: 'voice-note', ...header, data: 'not base64!' })).toBeNull();
    expect(parseWireMessage({ type: 'voice-note', ...header, data: 'A'.repeat(MAX_VOICE_B64 + 4) })).toBeNull();
    expect(parseWireMessage({ type: 'voice-note', ...header, durationMs: 10 * 60_000, data: 'AAAA' })).toBeNull();
    expect(parseWireMessage({ type: 'voice', ...header, parts: 100_000 })).toBeNull();
    expect(parseWireMessage({ type: 'voice-note', ...header, data: 'AAAA' })).toMatchObject({ type: 'voice-note' });
  });

  it('accepts only known call signals', () => {
    expect(parseWireMessage({ type: 'call', kind: 'ring' })).toEqual({ type: 'call', kind: 'ring' });
    expect(parseWireMessage({ type: 'call', kind: 'explode' })).toBeNull();
  });
});
