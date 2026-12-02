import { describe, expect, it } from 'vitest';
import { encode, LineDecoder, MAX_FRAME_BYTES, MAX_TEXT_LENGTH, parseWireMessage } from './protocol';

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
