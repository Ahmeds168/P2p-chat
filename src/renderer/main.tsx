import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

async function start() {
  // In Electron the preload provides window.p2p (Hyperswarm). In a normal
  // browser there's no preload, so load the WebRTC transport instead.
  if (!window.p2p) {
    const [{ joinRoom }, { createWebP2P }] = await Promise.all([import('trystero'), import('./web-p2p')]);
    window.p2p = createWebP2P(joinRoom as never);
    document.documentElement.dataset.transport = 'webrtc';
  } else {
    document.documentElement.dataset.transport = 'hyperswarm';
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}

start();
