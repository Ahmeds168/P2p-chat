// In the Android app: tells the user when a newer APK is on GitHub and
// offers a one-tap download. The web and desktop versions never show it
// (the web app is always up to date, and the APK only wraps it).

import { useEffect, useState } from 'react';
import { inAndroidApp } from './useRecorder';

const RELEASE_API = 'https://api.github.com/repos/Ahmeds168/P2p-chat/releases/tags/android-latest';
export const APK_URL = 'https://github.com/Ahmeds168/P2p-chat/releases/download/android-latest/P2P-Chat.apk';

/** The APK version, from "P2PChat/1.2" in the user agent. Version 1.1 didn't add it. */
export function installedVersion(ua: string): string {
  return /P2PChat\/(\d+(?:\.\d+)*)/.exec(ua)?.[1] ?? '1.1';
}

/** The version at the end of the release name, e.g. "P2P Chat for Android 1.2". */
export function releaseVersion(name: unknown): string | null {
  return typeof name === 'string' ? (/(\d+(?:\.\d+)+)\s*$/.exec(name)?.[1] ?? null) : null;
}

export function isNewer(latest: string, current: string): boolean {
  const a = latest.split('.').map(Number);
  const b = current.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

async function latestVersion(): Promise<string | null> {
  try {
    const cached = sessionStorage.getItem('apkLatest');
    if (cached) return cached === '-' ? null : cached;
  } catch {
    /* storage blocked */
  }
  let v: string | null = null;
  try {
    const res = await fetch(RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } });
    if (res.ok) v = releaseVersion((await res.json())?.name);
  } catch {
    /* offline or rate-limited: try again next time the app opens */
    return null;
  }
  try {
    sessionStorage.setItem('apkLatest', v ?? '-');
  } catch {
    /* ignore */
  }
  return v;
}

export default function UpdateBanner() {
  const [latest, setLatest] = useState<string | null>(null);
  const current = typeof navigator === 'undefined' ? '' : installedVersion(navigator.userAgent);

  useEffect(() => {
    if (!inAndroidApp()) return;
    let off = false;
    latestVersion().then((v) => {
      if (off || !v || !isNewer(v, current)) return;
      try {
        if (localStorage.getItem('apkDismissed') === v) return;
      } catch {
        /* ignore */
      }
      setLatest(v);
    });
    return () => {
      off = true;
    };
  }, [current]);

  if (!latest) return null;
  const fromOldKey = current === '1.1'; // 1.1 was signed with a different key

  return (
    <div className="update-banner" role="status">
      <span className="update-text">
        <strong>P2P Chat {latest}</strong> is available (you have {current}).
        {fromOldKey && <span className="update-hint"> One time only: uninstall this version first, then install the new one.</span>}
      </span>
      <button
        onClick={() => {
          // Opens in the phone's browser, which downloads the APK; Android then asks to install it.
          window.location.href = APK_URL;
        }}
      >
        Update
      </button>
      <button
        className="secondary"
        aria-label="Not now"
        onClick={() => {
          try {
            localStorage.setItem('apkDismissed', latest);
          } catch {
            /* ignore */
          }
          setLatest(null);
        }}
      >
        ✕
      </button>
    </div>
  );
}
