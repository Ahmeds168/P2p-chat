// Records a voice note with the browser's MediaRecorder and hands back the
// audio as base64. Picks a format the browser can record (Opus in WebM on
// Chrome/Firefox/Android, AAC in MP4 on Safari).

import { useEffect, useRef, useState } from 'react';
import type { VoiceClip } from '../../shared/types';
import { MAX_VOICE_MS } from '../../shared/protocol';

const FORMATS = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
const MIN_MS = 600;

export const canRecord = () =>
  typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

/** True inside the Android app (Capacitor injects this into the page). */
export const inAndroidApp = () =>
  typeof window !== 'undefined' &&
  !!(window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

/** A plain explanation of why the microphone could not start, with the browser's own error name. */
export function micErrorMessage(err: unknown): string {
  const name = (err as { name?: string } | null)?.name || 'Error';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return inAndroidApp()
      ? 'Microphone is off for P2P Chat. Open phone Settings → Apps → P2P Chat → Permissions → Microphone → Allow, then reopen the app.'
      : 'Microphone is blocked. Tap the lock icon next to the web address → Permissions → Microphone → Allow, then reload.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'No microphone was found on this device.';
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return 'The microphone is busy in another app (a call or recorder). Close it and try again.';
  }
  return `Could not start the microphone (${name}).`;
}

function pickFormat(): string | undefined {
  return FORMATS.find((f) => MediaRecorder.isTypeSupported?.(f));
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export function useRecorder(onClip: (clip: VoiceClip) => void, onError: (msg: string) => void) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const keep = useRef(false);
  const started = useRef(0);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);

  const cleanup = () => {
    if (tick.current) clearInterval(tick.current);
    tick.current = null;
    rec.current?.stream.getTracks().forEach((t) => t.stop());
    rec.current = null;
    setRecording(false);
    setElapsed(0);
  };

  async function start() {
    if (rec.current) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      onError(micErrorMessage(err));
      return;
    }
    const mimeType = pickFormat();
    let r: MediaRecorder;
    try {
      r = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32_000 });
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      onError(`This device can't record voice notes (${(err as { name?: string })?.name || 'Error'}).`);
      return;
    }
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = async () => {
      const durationMs = Math.min(Date.now() - started.current, MAX_VOICE_MS);
      const mime = (r.mimeType || mimeType || 'audio/webm').toLowerCase();
      const wanted = keep.current;
      cleanup();
      if (!wanted || durationMs < MIN_MS || chunks.length === 0) return;
      try {
        const data = await toBase64(new Blob(chunks, { type: mime }));
        onClip({ mime, durationMs, data });
      } catch {
        onError('Could not read the recording. Please try again.');
      }
    };
    rec.current = r;
    keep.current = false;
    started.current = Date.now();
    r.start(250);
    setRecording(true);
    tick.current = setInterval(() => {
      const ms = Date.now() - started.current;
      setElapsed(ms);
      if (ms >= MAX_VOICE_MS) stop(true); // 2-minute limit: send what we have
    }, 200);
  }

  function stop(send: boolean) {
    if (!rec.current) return;
    keep.current = send;
    if (rec.current.state !== 'inactive') rec.current.stop();
    else cleanup();
  }

  useEffect(() => () => stop(false), []); // eslint-disable-line react-hooks/exhaustive-deps

  return { recording, elapsed, start, stop };
}

export const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
