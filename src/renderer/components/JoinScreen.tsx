import { FormEvent, useState } from 'react';
import { useChat } from '../store';

export default function JoinScreen() {
  const savedNick = useChat((s) => s.nick);
  const error = useChat((s) => s.error);
  const status = useChat((s) => s.status);
  const { setIdentity, setError } = useChat.getState();

  const [nick, setNick] = useState(savedNick);
  // Invite links (web version) carry the room as ?room=...
  const [room, setRoom] = useState(() => new URLSearchParams(window.location.search).get('room') ?? '');
  const isWeb = document.documentElement.dataset.transport === 'webrtc';
  const busy = status === 'joining';

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setIdentity(nick.trim(), room.trim());
    try {
      await window.p2p.join(room, nick);
    } catch (err) {
      setIdentity(nick.trim(), '');
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err));
    }
  }

  return (
    <main className="join">
      <form className="join-card" onSubmit={onSubmit}>
        <div className="logo" aria-hidden>⇄</div>
        <h1>P2P Chat</h1>
        <p className="muted">
          No servers, no accounts. Pick a room name and share it — anyone who joins the same name connects
          to you directly, end-to-end encrypted.
        </p>

        <label>
          Nickname
          <input value={nick} onChange={(e) => setNick(e.target.value)} maxLength={32} placeholder="Ahmed" autoFocus required />
        </label>
        <label>
          Room name
          <input value={room} onChange={(e) => setRoom(e.target.value)} maxLength={64} placeholder="my-secret-room" required />
        </label>

        {error && <p className="error" role="alert">{error}</p>}

        <button type="submit" disabled={busy || !nick.trim() || !room.trim()}>
          {busy ? 'Joining…' : 'Join room'}
        </button>
        <p className="hint">Tip: use a long, unguessable room name — anyone who knows it can join.</p>
        <p className="hint">
          {isWeb ? 'Browser version: peers connect over WebRTC.' : 'Desktop version: peers connect over Hyperswarm.'}{' '}
          <a href="https://github.com/Ahmeds168/P2p-chat" target="_blank" rel="noreferrer">Source on GitHub</a>
        </p>
      </form>
    </main>
  );
}
