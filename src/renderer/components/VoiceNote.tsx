import { useEffect, useRef, useState } from 'react';
import type { VoiceClip } from '../../shared/types';
import { clock } from './useRecorder';

function toBlobUrl(clip: VoiceClip): string {
  const bytes = Uint8Array.from(atob(clip.data), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: clip.mime }));
}

/** A small player for a voice note bubble. */
export default function VoiceNote({ clip }: { clip: VoiceClip }) {
  const [url, setUrl] = useState<string | undefined>();
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [failed, setFailed] = useState(false);

  // Make the link and free it in the same effect, so a re-run never leaves a dead link.
  useEffect(() => {
    let u: string | undefined;
    try {
      u = toBlobUrl(clip);
      setUrl(u);
    } catch {
      setFailed(true);
    }
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [clip]);

  const total = clip.durationMs;
  const progress = Math.min(1, pos / total);

  async function toggle() {
    const a = audio.current;
    if (!a) return;
    if (a.paused) {
      try {
        await a.play();
      } catch {
        setFailed(true);
      }
    } else a.pause();
  }

  return (
    <div className="voice">
      <button type="button" className="voice-play" onClick={toggle} aria-label={playing ? 'Pause voice note' : 'Play voice note'}>
        {playing ? '❚❚' : '▶'}
      </button>
      <div className="voice-track" aria-hidden="true">
        <span style={{ width: `${progress * 100}%` }} />
      </div>
      <span className="voice-time">{clock(playing || pos > 0 ? pos : total)}</span>
      {failed && <span className="voice-fail">This browser can't play this format</span>}
      <audio
        ref={audio}
        src={url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setPos(0);
        }}
        onTimeUpdate={(e) => setPos(e.currentTarget.currentTime * 1000)}
        onError={() => setFailed(true)}
      />
    </div>
  );
}
