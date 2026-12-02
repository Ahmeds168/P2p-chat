// Phone alerts (via /api/visit → ntfy) for the web version only: one "visitor"
// alert per browser session, plus a few key actions. Room names, nicknames and
// message text are never sent. Browsers marked with ?notrack=1 send nothing.
import { useChat } from './store';

function muted(): boolean {
  if (!/^https?:$/.test(location.protocol)) return true; // Electron (file://)
  try {
    const q = new URLSearchParams(location.search).get('notrack');
    if (q === '1') localStorage.setItem('va-notrack', '1');
    if (q === '0') localStorage.removeItem('va-notrack');
    return localStorage.getItem('va-notrack') === '1' || /^(localhost|127\.)/.test(location.hostname);
  } catch {
    return false;
  }
}

// The Android app is a WebView, whose user agent contains "; wv)".
const where = () => (/; wv\)/.test(navigator.userAgent) ? 'Android app' : 'Web');

function send(payload: { event?: string; detail?: string }) {
  try {
    const body = JSON.stringify({ path: location.pathname, ref: document.referrer, ...payload });
    if (navigator.sendBeacon) navigator.sendBeacon('/api/visit', new Blob([body], { type: 'application/json' }));
    else void fetch('/api/visit', { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true });
  } catch {
    /* alerts must never break the app */
  }
}

export function startVisitAlerts(): void {
  if (muted()) return;
  try {
    if (!sessionStorage.getItem('visitAlertSent')) {
      sessionStorage.setItem('visitAlertSent', '1');
      send({ detail: where() });
    }
  } catch {
    send({ detail: where() });
  }

  // Once per room visit: joined, first peer connected, first message sent.
  let joined = false;
  let peered = false;
  let messaged = false;
  useChat.subscribe((s, prev) => {
    if (s.status === 'idle') {
      joined = peered = messaged = false;
      return;
    }
    if (!joined && s.status === 'joined' && prev.status !== 'joined') {
      joined = true;
      send({ event: 'Joined a room', detail: where() });
    }
    const peers = Object.keys(s.peers).length;
    if (!peered && peers > 0) {
      peered = true;
      send({ event: 'Connected to a peer', detail: `${where()} · ${peers} other ${peers === 1 ? 'person' : 'people'} in the room` });
    }
    if (!messaged && s.feed.some((f) => f.kind === 'chat' && f.nick === s.nick) && s.feed.length !== prev.feed.length) {
      messaged = true;
      send({ event: 'Sent a message', detail: where() });
    }
  });
}
