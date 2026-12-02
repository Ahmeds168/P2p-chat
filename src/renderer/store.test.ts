import { beforeEach, describe, expect, it } from 'vitest';
import { useChat } from './store';

const msg = (id: string, from = 'abcd1234', text = 'hi') => ({ id, from, nick: 'Bob', text, ts: 1 });

beforeEach(() => useChat.setState({ nick: '', room: '', status: 'idle', error: null, peers: {}, feed: [] }));

describe('chat store', () => {
  it('tracks status and errors', () => {
    useChat.getState().applyEvent({ type: 'status', status: 'joining' });
    expect(useChat.getState().status).toBe('joining');
    useChat.getState().applyEvent({ type: 'status', status: 'error', error: 'DHT unreachable' });
    expect(useChat.getState().error).toBe('DHT unreachable');
  });

  it('adds a peer, announces their nickname, and removes them on leave', () => {
    const { applyEvent } = useChat.getState();
    applyEvent({ type: 'peer-joined', peer: { id: 'abcd1234', nick: 'peer-abcd1234' } });
    applyEvent({ type: 'peer-updated', peer: { id: 'abcd1234', nick: 'Bob' } });
    expect(useChat.getState().peers.abcd1234.nick).toBe('Bob');
    expect(useChat.getState().feed.at(-1)).toMatchObject({ kind: 'system', text: 'Bob joined' });

    applyEvent({ type: 'peer-left', peerId: 'abcd1234' });
    expect(useChat.getState().peers).toEqual({});
    expect(useChat.getState().feed.at(-1)).toMatchObject({ text: 'Bob left' });
  });

  it('appends messages and drops duplicates by id', () => {
    const { applyEvent, addOwnMessage } = useChat.getState();
    applyEvent({ type: 'message', message: msg('m1') });
    applyEvent({ type: 'message', message: msg('m1') });
    addOwnMessage({ ...msg('m2', 'me'), nick: 'Ahmed' });
    const chats = useChat.getState().feed.filter((f) => f.kind === 'chat');
    expect(chats.map((c) => c.id)).toEqual(['m1', 'm2']);
  });

  it('reset clears the room but keeps the nickname', () => {
    useChat.getState().setIdentity('Ahmed', 'lobby');
    useChat.getState().applyEvent({ type: 'message', message: msg('m1') });
    useChat.getState().reset();
    expect(useChat.getState()).toMatchObject({ nick: 'Ahmed', room: '', feed: [] });
  });
});
