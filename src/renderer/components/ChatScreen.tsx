import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useChat } from '../store';
import type { VoiceClip } from '../../shared/types';
import CallBar from './CallBar';
import VoiceNote from './VoiceNote';
import { canRecord, clock, useRecorder } from './useRecorder';

const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export default function ChatScreen() {
  const room = useChat((s) => s.room);
  const nick = useChat((s) => s.nick);
  const status = useChat((s) => s.status);
  const peers = useChat((s) => s.peers);
  const feed = useChat((s) => s.feed);
  const error = useChat((s) => s.error);
  const { addOwnMessage, setError, reset } = useChat.getState();

  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const isWeb = document.documentElement.dataset.transport === 'webrtc';
  const feedRef = useRef<HTMLDivElement>(null);
  const peerList = Object.values(peers);
  const call = useChat((s) => s.call);
  const [micOk] = useState(canRecord);

  async function sendVoice(clip: VoiceClip) {
    try {
      addOwnMessage(await window.p2p.sendVoice(clip));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  const recorder = useRecorder(sendVoice, (msg) => setError(msg));

  async function startCall() {
    try {
      await window.p2p.call?.start();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  // Scroll only the message list. (scrollIntoView would also scroll the whole
  // page on phones while the keyboard is open, leaving a blank screen behind.)
  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [feed.length]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    try {
      addOwnMessage(await window.p2p.send(text));
      setDraft('');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  async function copyInvite() {
    const url = new URL(window.location.href);
    url.search = new URLSearchParams({ room }).toString();
    await navigator.clipboard.writeText(url.toString());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function leave() {
    recorder.stop(false);
    await window.p2p.leave();
    reset();
  }

  return (
    <div className="chat">
      <aside className="sidebar">
        <div className="room">
          <span className="label">Room</span>
          <strong title={room}>#{room}</strong>
          <span className={`status status-${status}`}>
            {status === 'joined' ? 'Online' : 'Connecting…'}
            <span className="peer-count"> · {peerList.length} {peerList.length === 1 ? 'peer' : 'peers'}</span>
          </span>
        </div>

        <div className="peers">
          <span className="label">In this room · {peerList.length + 1}</span>
          <ul>
            <li className="me">{nick} <span className="muted">(you)</span></li>
            {peerList.map((p) => (
              <li key={p.id}>
                {p.nick} <span className="muted mono">{p.id}</span>
              </li>
            ))}
          </ul>
          {peerList.length === 0 && (
            <p className="muted small">Waiting for peers… open the app on another device and join “{room}”{isWeb ? ', or send them an invite link' : ''}.</p>
          )}
        </div>

        <div className="actions">
          {isWeb && window.p2p.call && (
            <button
              className="secondary call-btn"
              onClick={startCall}
              disabled={peerList.length === 0 || call.state !== 'idle'}
              title={peerList.length === 0 ? 'Call someone once they join the room' : 'Voice call everyone in this room'}
            >
              📞 Call
            </button>
          )}
          {isWeb && (
            <button className="secondary" onClick={copyInvite}>{copied ? 'Link copied ✓' : 'Copy invite link'}</button>
          )}
          <button className="secondary" onClick={leave}>Leave room</button>
        </div>
      </aside>

      <section className="conversation">
        <CallBar />
        <div className="feed" ref={feedRef} aria-live="polite">
          {feed.length === 0 && <p className="empty muted">No messages yet. Say salam 👋</p>}
          {feed.map((item) =>
            item.kind === 'system' ? (
              <p key={item.id} className="system">{item.text}</p>
            ) : (
              <div key={item.id} className={`bubble ${item.from === 'me' ? 'mine' : ''}`}>
                <div className="meta">
                  <span className="nick">{item.from === 'me' ? 'You' : item.nick}</span>
                  <span className="muted">{time(item.ts)}</span>
                </div>
                {item.voice ? <VoiceNote clip={item.voice} /> : <p>{item.text}</p>}
              </div>
            )
          )}
        </div>

        {error && <p className="error inline" role="alert">{error}</p>}

        <form className="composer" onSubmit={send}>
          {recorder.recording ? (
            <div className="recording" role="status">
              <span className="rec-dot" aria-hidden="true" />
              <span>Recording {clock(recorder.elapsed)}</span>
              <span className="muted small"> / 2:00</span>
            </div>
          ) : (
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={peerList.length ? 'Type a message…  (Enter to send, Shift+Enter for a new line)' : 'No peers yet — messages are only delivered to connected peers'}
              maxLength={2000}
              rows={2}
            />
          )}
          {recorder.recording ? (
            <>
              <button type="button" className="secondary" onClick={() => recorder.stop(false)} aria-label="Cancel recording">
                ✕
              </button>
              <button type="button" onClick={() => recorder.stop(true)}>Send</button>
            </>
          ) : draft.trim() || !micOk ? (
            <button type="submit" disabled={!draft.trim()}>Send</button>
          ) : (
            <button type="button" className="mic" onClick={() => recorder.start()} aria-label="Record a voice note" title="Record a voice note">
              🎤
            </button>
          )}
        </form>
      </section>
    </div>
  );
}
