// Integration test: two real ChatNodes find each other through a local
// in-process HyperDHT testnet (no internet needed) and exchange messages.

import createTestnet from 'hyperdht/testnet';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatEvent } from '../shared/types';
import { ChatNode, topicForRoom } from './chat-node';

function waitFor<T extends ChatEvent>(events: ChatEvent[], pred: (e: ChatEvent) => e is T, ms = 15000): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const hit = events.find(pred);
      if (hit) return resolve(hit);
      if (Date.now() - start > ms) return reject(new Error('Timed out waiting for event'));
      setTimeout(tick, 50);
    };
    tick();
  });
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

describe('topicForRoom', () => {
  it('is 32 bytes and ignores case and surrounding spaces', () => {
    expect(topicForRoom('Lobby')).toHaveLength(32);
    expect(topicForRoom('  lobby ').equals(topicForRoom('LOBBY'))).toBe(true);
    expect(topicForRoom('lobby').equals(topicForRoom('other'))).toBe(false);
  });
});

describe('ChatNode over Hyperswarm', () => {
  it('connects two peers in the same room and delivers messages both ways', async () => {
    const testnet = await createTestnet(3);
    cleanups.push(() => testnet.destroy());

    const aliceEvents: ChatEvent[] = [];
    const bobEvents: ChatEvent[] = [];
    // Fresh localhost-bound DHT node per join (a swarm destroys its DHT on leave).
    const alice = new ChatNode((e) => aliceEvents.push(e), () => ({ dht: testnet.createNode() }));
    const bob = new ChatNode((e) => bobEvents.push(e), () => ({ dht: testnet.createNode() }));
    cleanups.push(() => alice.leave(), () => bob.leave());

    await alice.join('test-room', 'Alice');
    await bob.join('Test-Room', 'Bob');

    // Each side learns the other's nickname from the `hello` handshake.
    await waitFor(aliceEvents, (e): e is Extract<ChatEvent, { type: 'peer-updated' }> =>
      e.type === 'peer-updated' && e.peer.nick === 'Bob');
    await waitFor(bobEvents, (e): e is Extract<ChatEvent, { type: 'peer-updated' }> =>
      e.type === 'peer-updated' && e.peer.nick === 'Alice');

    const sent = alice.send('  hello from Alice  ');
    expect(sent.text).toBe('hello from Alice');
    const got = await waitFor(bobEvents, (e): e is Extract<ChatEvent, { type: 'message' }> => e.type === 'message');
    expect(got.message).toMatchObject({ id: sent.id, nick: 'Alice', text: 'hello from Alice' });
    expect(got.message.from).toBe(alice.myId);

    bob.send('hi Alice');
    const reply = await waitFor(aliceEvents, (e): e is Extract<ChatEvent, { type: 'message' }> => e.type === 'message');
    expect(reply.message.text).toBe('hi Alice');

    // A ~60 KB voice note is split into parts and put back together on the other side.
    const audio = Buffer.alloc(60_000, 7).toString('base64');
    const note = alice.sendVoice({ mime: 'audio/webm;codecs=opus', durationMs: 4200, data: audio });
    const gotVoice = await waitFor(
      bobEvents,
      (e): e is Extract<ChatEvent, { type: 'message' }> => e.type === 'message' && !!e.message.voice
    );
    expect(gotVoice.message).toMatchObject({ id: note.id, nick: 'Alice', text: '' });
    expect(gotVoice.message.voice).toEqual({ mime: 'audio/webm;codecs=opus', durationMs: 4200, data: audio });

    // When Bob leaves, Alice sees him go.
    await bob.leave();
    await waitFor(aliceEvents, (e): e is Extract<ChatEvent, { type: 'peer-left' }> => e.type === 'peer-left');
    expect(alice.peers).toHaveLength(0);
  }, 30000);

  it('rejects empty input', async () => {
    const node = new ChatNode(() => {});
    await expect(node.join('  ', 'Me')).rejects.toThrow('Room name is required');
    await expect(node.join('room', '')).rejects.toThrow('Nickname is required');
    expect(() => node.send('hi')).toThrow('Not in a room');
  });
});
