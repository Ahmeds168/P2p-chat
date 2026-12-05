import { describe, expect, it } from 'vitest';
import type { ChatEvent, P2PApi } from '../shared/types';
import { createLazyP2P } from './lazy-p2p';

function fakeApi(): P2PApi & { fire(e: ChatEvent): void } {
  const hs = new Set<(e: ChatEvent) => void>();
  return {
    join: async (room) => ({ topic: room }),
    leave: async () => {},
    send: async (text) => ({ id: '1', from: 'me', nick: 'A', text, ts: 1 }),
    sendVoice: async (voice) => ({ id: '2', from: 'me', nick: 'A', text: '', ts: 1, voice }),
    onEvent: (h) => (hs.add(h), () => hs.delete(h)),
    fire: (e) => hs.forEach((h) => h(e)),
  };
}

describe('lazy P2P loader', () => {
  it('forwards calls and events once the transport has loaded', async () => {
    const real = fakeApi();
    const api = createLazyP2P(async () => real);
    const events: ChatEvent[] = [];
    api.onEvent((e) => events.push(e)); // registered before loading finishes
    await expect(api.join('room', 'A')).resolves.toEqual({ topic: 'room' });
    real.fire({ type: 'status', status: 'joined' });
    expect(events).toEqual([{ type: 'status', status: 'joined' }]);
  });

  it('turns a loading failure into a friendly error and allows a retry', async () => {
    let attempts = 0;
    const api = createLazyP2P(async () => {
      attempts++;
      if (attempts < 2) throw new SyntaxError('Unexpected token');
      return fakeApi();
    });
    await expect(api.join('room', 'A')).rejects.toThrow('update your browser');
    await expect(api.join('room', 'A')).resolves.toEqual({ topic: 'room' });
  });
});

describe('polyfills', () => {
  it('provide Set.difference, Promise.withResolvers and toSorted when missing', async () => {
    const P = Promise as unknown as Record<string, unknown>;
    const S = Set.prototype as unknown as Record<string, unknown>;
    const A = Array.prototype as unknown as Record<string, unknown>;
    const saved = { w: P.withResolvers, d: S.difference, t: A.toSorted };
    delete P.withResolvers;
    delete S.difference;
    delete A.toSorted;
    try {
      await import('./polyfills'); // first import in this file, after removing the natives
      const { promise, resolve } = (Promise as unknown as { withResolvers<T>(): { promise: Promise<T>; resolve(v: T): void } }).withResolvers<number>();
      resolve(5);
      expect(await promise).toBe(5);
      expect([...(new Set([1, 2, 3]) as unknown as { difference(o: Set<number>): Set<number> }).difference(new Set([2]))]).toEqual([1, 3]);
      const arr = [3, 1, 2];
      expect((arr as unknown as { toSorted(): number[] }).toSorted()).toEqual([1, 2, 3]);
      expect(arr).toEqual([3, 1, 2]);
    } finally {
      P.withResolvers = saved.w;
      S.difference = saved.d;
      A.toSorted = saved.t;
    }
  });
});
