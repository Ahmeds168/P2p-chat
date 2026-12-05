import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { createLazyP2P } from './lazy-p2p';
import { inject } from '@vercel/analytics';
import { startVisitAlerts } from './visit-alert';
import './styles.css';

// In Electron the preload provides window.p2p (Hyperswarm). In a normal
// browser there's no preload, so use the WebRTC transport, loaded in the
// background (with polyfills for older browsers) while the UI renders.
if (!window.p2p) {
  document.documentElement.dataset.transport = 'webrtc';
  window.p2p = createLazyP2P(async () => {
    await import('./polyfills');
    const [{ joinRoom }, { createWebP2P }] = await Promise.all([import('trystero'), import('./web-p2p')]);
    return createWebP2P(joinRoom as never);
  });
  startVisitAlerts();
  // Vercel Web Analytics (web only). Browsers marked with ?notrack=1 aren't counted.
  inject({
    beforeSend: (event) => {
      try {
        return localStorage.getItem('va-notrack') === '1' ? null : event;
      } catch {
        return event;
      }
    },
  });
} else {
  document.documentElement.dataset.transport = 'hyperswarm';
}

const root = document.getElementById('root')!;
try {
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>
  );
} catch (err) {
  root.innerHTML =
    '<p style="padding:24px;color:#e6e8ee;font-family:sans-serif">Sorry, this browser could not start P2P Chat. Please update it and reload.</p>';
  console.error(err);
}
