// Tests the browser transport against an in-memory fake of Trystero, wiring
// two "browsers" together so messages flow exactly as they would over WebRTC.

import { describe, expect, it } from 'vitest';
import type { ChatEvent } from '../shared/types';
import { createWebP2P, JoinRoomFn, RoomLike, shortPeerId } from './web-p2p';

/** A tiny fake network: rooms with the same id are connected to each other. */
function fakeNetwork() {
  type Member = {
    peerId: string;
    actions: Map<string, Set<(data: unknown, ctx: { peerId: string }) => void>>;
    joinHandlers: Set<(ctx: { peerId: string }) => void>;
    leaveHandlers: Set<(ctx: { peerId: string }) => void>;
    streamHandlers: Set<(stream: MediaStream, ctx: { peerId: string }) => void>;
  };
  const rooms = new Map<string, Member[]>();
  let seq = 0;
  const tick = () => new Promise((r) => setTimeout(r, 0));

  const joinRoom: JoinRoomFn = (config, roomId) => {
    const key = `${config.appId}/${roomId}/${config.password}`;
    const me: Member = { peerId: `PEER${++seq}xyzabc`, actions: new Map(), joinHandlers: new Set(), leaveHandlers: new Set(), streamHandlers: new Set() };
    const members = rooms.get(key) ?? [];
    rooms.set(key, members);

    const room: RoomLike = {
      makeAction<T>(ns: string) {
        const set = me.actions.get(ns) ?? new Set();
        me.actions.set(ns, set);
        return {
          async send(data: T, opts?: { target?: string | string[] | null }) {
            await tick();
            for (const m of rooms.get(key) ?? []) {
              if (m === me) continue;
              const targets = opts?.target == null ? null : [opts.target].flat();
              if (targets && !targets.includes(m.peerId)) continue;
              m.actions.get(ns)?.forEach((h) => h(structuredClone(data), { peerId: me.peerId }));
            }
          },
          onMessage(h: (data: T, ctx: { peerId: string }) => unknown) {
            set.add(h as never);
            return () => set.delete(h as never);
          },
        };
      },
      onPeerJoin(h) {
        me.joinHandlers.add(h);
        return () => me.joinHandlers.delete(h);
      },
      onPeerLeave(h) {
        me.leaveHandlers.add(h);
        return () => me.leaveHandlers.delete(h);
      },
      async addStream(stream, opts) {
        await tick();
        for (const m of rooms.get(key) ?? []) {
          if (m === me || (opts?.target && opts.target !== m.peerId)) continue;
          m.streamHandlers.forEach((h) => h(stream, { peerId: me.peerId }));
        }
      },
      removeStream() {},
      onPeerStream(h) {
        me.streamHandlers.add(h);
        return () => me.streamHandlers.delete(h);
      },
      async leave() {
        rooms.set(key, (rooms.get(key) ?? []).filter((m) => m !== me));
        for (const m of rooms.get(key) ?? []) m.leaveHandlers.forEach((h) => h({ peerId: me.peerId }));
      },
    };

    // "Connect" to existing members on the next tick, after handlers are registered.
    setTimeout(() => {
      for (const m of members) {
        if (m === me) continue;
        m.joinHandlers.forEach((h) => h({ peerId: me.peerId }));
        me.joinHandlers.forEach((h) => h({ peerId: m.peerId }));
      }
      members.push(me);
    }, 0);
    return room;
  };
  return { joinRoom };
}

const settle = () => new Promise((r) => setTimeout(r, 20));

describe('web (WebRTC) transport', () => {
  it('connects two browsers in the same room and exchanges nicknames and messages', async () => {
    const net = fakeNetwork();
    const alice = createWebP2P(net.joinRoom);
    const bob = createWebP2P(net.joinRoom);
    const aEvents: ChatEvent[] = [];
    const bEvents: ChatEvent[] = [];
    alice.onEvent((e) => aEvents.push(e));
    bob.onEvent((e) => bEvents.push(e));

    await alice.join('Demo Room', 'Alice');
    await settle();
    await bob.join('  demo room ', 'Bob');
    await settle();

    expect(aEvents).toContainEqual({ type: 'status', status: 'joined' });
    expect(aEvents.some((e) => e.type === 'peer-updated' && e.peer.nick === 'Bob')).toBe(true);
    expect(bEvents.some((e) => e.type === 'peer-updated' && e.peer.nick === 'Alice')).toBe(true);

    const sent = await alice.send('  salam  ');
    await settle();
    const got = bEvents.find((e) => e.type === 'message');
    expect(got).toMatchObject({ type: 'message', message: { id: sent.id, nick: 'Alice', text: 'salam' } });

    await bob.leave();
    await settle();
    expect(aEvents.at(-1)).toMatchObject({ type: 'peer-left' });
  });

  it('ignores invalid messages from peers', async () => {
    const net = fakeNetwork();
    const alice = createWebP2P(net.joinRoom);
    const events: ChatEvent[] = [];
    alice.onEvent((e) => events.push(e));
    await alice.join('r', 'Alice');
    await settle();

    // A raw, misbehaving peer that skips validation.
    const evil = net.joinRoom({ appId: 'ahmeds168.p2p-chat.web.v1', password: 'r', identity: 'none' }, 'r');
    const chat = evil.makeAction<unknown>('chat');
    await settle();
    await chat.send({ type: 'chat', id: 'x', nick: 'Evil', text: 'x'.repeat(5000), ts: 1 });
    await chat.send({ type: 'admin', cmd: 'rm -rf' });
    await settle();
    expect(events.some((e) => e.type === 'message')).toBe(false);
  });

  it('rejects empty input and sending outside a room', async () => {
    const api = createWebP2P(fakeNetwork().joinRoom);
    await expect(api.join(' ', 'A')).rejects.toThrow('Room name is required');
    await expect(api.send('hi')).rejects.toThrow('Not in a room');
  });

  it('sends a voice note to the other browser', async () => {
    const net = fakeNetwork();
    const alice = createWebP2P(net.joinRoom);
    const bob = createWebP2P(net.joinRoom);
    const bEvents: ChatEvent[] = [];
    bob.onEvent((e) => bEvents.push(e));
    await alice.join('r', 'Alice');
    await settle();
    await bob.join('r', 'Bob');
    await settle();

    const clip = { mime: 'audio/mp4', durationMs: 2500, data: 'AAAABBBB' };
    const sent = await alice.sendVoice(clip);
    await settle();
    expect(bEvents.find((e) => e.type === 'message')).toMatchObject({
      message: { id: sent.id, nick: 'Alice', text: '', voice: clip },
    });
    await expect(alice.sendVoice({ ...clip, mime: 'video/mp4' })).rejects.toThrow('Unsupported audio format');
  });

  it('rings, connects a call both ways, and hangs up', async () => {
    const net = fakeNetwork();
    const fakeMic = () => {
      const track = { enabled: true, stop() {} };
      return Promise.resolve({ getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream);
    };
    const alice = createWebP2P(net.joinRoom, fakeMic);
    const bob = createWebP2P(net.joinRoom, fakeMic);
    const aEvents: ChatEvent[] = [];
    const bEvents: ChatEvent[] = [];
    alice.onEvent((e) => aEvents.push(e));
    bob.onEvent((e) => bEvents.push(e));
    await alice.join('r', 'Alice');
    await settle();
    await bob.join('r', 'Bob');
    await settle();

    await alice.call!.start();
    await settle();
    expect(aEvents).toContainEqual(expect.objectContaining({ type: 'call-state', state: 'calling' }));
    expect(bEvents.find((e) => e.type === 'call-incoming')).toMatchObject({ peer: { nick: 'Alice' } });

    await bob.call!.accept();
    await settle();
    expect(aEvents.filter((e) => e.type === 'call-state').at(-1)).toMatchObject({ state: 'active' });
    expect(bEvents.filter((e) => e.type === 'call-state').at(-1)).toMatchObject({ state: 'active' });
    // Each side receives the other's audio.
    expect(aEvents.some((e) => e.type === 'call-stream' && e.stream)).toBe(true);
    expect(bEvents.some((e) => e.type === 'call-stream' && e.stream)).toBe(true);

    bob.call!.hangUp();
    await settle();
    expect(aEvents.filter((e) => e.type === 'call-state').at(-1)).toMatchObject({ state: 'idle' });
    expect(aEvents.at(-1)).toMatchObject({ type: 'call-ended', reason: 'hung-up' });
  });

  it('tells the caller when the call is declined', async () => {
    const net = fakeNetwork();
    const mic = () => Promise.resolve({ getTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream);
    const alice = createWebP2P(net.joinRoom, mic);
    const bob = createWebP2P(net.joinRoom, mic);
    const aEvents: ChatEvent[] = [];
    alice.onEvent((e) => aEvents.push(e));
    await alice.join('r', 'Alice');
    await settle();
    await bob.join('r', 'Bob');
    await settle();
    await alice.call!.start();
    await settle();
    bob.call!.decline();
    await settle();
    expect(aEvents.at(-1)).toMatchObject({ type: 'call-ended', reason: 'declined', peer: { nick: 'Bob' } });
  });

  it('shortens peer ids to 8 safe characters', () => {
    expect(shortPeerId('AbC-123_xyz789')).toBe('abc123xy');
  });
});
