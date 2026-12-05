// Voice call controls (web app): incoming-call banner, the bar shown while
// calling / in a call, and hidden <audio> elements that play the peers.

import { useEffect, useRef, useState } from 'react';
import { useChat } from '../store';
import { clock } from './useRecorder';

function PeerAudio({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream;
      ref.current.play().catch(() => {});
    }
  }, [stream]);
  return <audio ref={ref} autoPlay playsInline />;
}

/** A gentle two-tone ring while a call is coming in (or going out). */
function useRing(on: boolean, incoming: boolean) {
  useEffect(() => {
    if (!on) return undefined;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return undefined;
    const ctx = new Ctx();
    const beep = () => {
      const tones = incoming ? [660, 880] : [440];
      tones.forEach((f, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.value = f;
        g.gain.setValueAtTime(0, ctx.currentTime + i * 0.25);
        g.gain.linearRampToValueAtTime(incoming ? 0.12 : 0.05, ctx.currentTime + i * 0.25 + 0.03);
        g.gain.linearRampToValueAtTime(0, ctx.currentTime + i * 0.25 + 0.22);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + i * 0.25);
        o.stop(ctx.currentTime + i * 0.25 + 0.25);
      });
      if (incoming) navigator.vibrate?.([200, 100, 200]);
    };
    beep();
    const t = setInterval(beep, incoming ? 2000 : 3000);
    return () => {
      clearInterval(t);
      ctx.close().catch(() => {});
    };
  }, [on, incoming]);
}

export default function CallBar() {
  const call = useChat((s) => s.call);
  const incoming = useChat((s) => s.incomingCall);
  const streams = useChat((s) => s.callStreams);
  const peers = useChat((s) => s.peers);
  const { clearIncomingCall, setError } = useChat.getState();
  const [since, setSince] = useState<number | null>(null);
  const [, force] = useState(0);
  const api = window.p2p.call;

  useEffect(() => {
    if (call.state === 'active') setSince((s) => s ?? Date.now());
    else setSince(null);
  }, [call.state]);

  useEffect(() => {
    if (call.state !== 'active') return undefined;
    const t = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [call.state]);

  useRing(!!incoming && call.state === 'idle', true);
  useRing(call.state === 'calling', false);

  if (!api) return null;

  const names = call.participants.map((id) => peers[id]?.nick ?? id).join(', ');

  return (
    <>
      {Object.entries(streams).map(([id, s]) => (
        <PeerAudio key={id} stream={s} />
      ))}

      {incoming && call.state === 'idle' && (
        <div className="callbar incoming" role="alertdialog" aria-label={`${incoming.nick} is calling`}>
          <span className="call-icon">📞</span>
          <span className="call-text">
            <strong>{incoming.nick}</strong> is calling…
          </span>
          <button
            className="call-answer"
            onClick={async () => {
              clearIncomingCall();
              try {
                await api.accept();
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              }
            }}
          >
            Answer
          </button>
          <button
            className="call-hangup"
            onClick={() => {
              clearIncomingCall();
              api.decline();
            }}
          >
            Decline
          </button>
        </div>
      )}

      {call.state !== 'idle' && (
        <div className={`callbar ${call.state}`}>
          <span className="call-icon">{call.state === 'calling' ? '📞' : '🔊'}</span>
          <span className="call-text">
            {call.state === 'calling' ? (
              'Calling…'
            ) : (
              <>
                In call with <strong>{names || '…'}</strong>
                <span className="muted"> · {clock(since ? Date.now() - since : 0)}</span>
              </>
            )}
          </span>
          {call.state === 'active' && (
            <button className="secondary" onClick={() => api.setMuted(!call.muted)} aria-pressed={call.muted}>
              {call.muted ? 'Unmute' : 'Mute'}
            </button>
          )}
          <button className="call-hangup" onClick={() => api.hangUp()}>
            {call.state === 'calling' ? 'Cancel' : 'Hang up'}
          </button>
        </div>
      )}
    </>
  );
}
