// Wraps a P2PApi that is loaded asynchronously (the WebRTC transport in the
// browser) so the UI can render straight away. If loading fails, the UI still
// works and joining shows a clear error instead of leaving a blank page.

import type { ChatEvent, P2PApi } from '../shared/types';

export function createLazyP2P(load: () => Promise<P2PApi>): P2PApi {
  const handlers = new Set<(e: ChatEvent) => void>();
  let loaded: Promise<P2PApi> | null = null;

  const get = () => {
    if (!loaded) {
      loaded = load().then(
        (api) => {
          api.onEvent((e) => handlers.forEach((h) => h(e)));
          return api;
        },
        (err) => {
          loaded = null; // allow a retry
          console.error('Could not load the WebRTC transport', err);
          throw new Error(
            'This browser could not start the peer-to-peer connection. Please update your browser (Chrome, Firefox, Safari or Edge) and try again.'
          );
        }
      );
    }
    return loaded;
  };

  // Start loading in the background as soon as the page opens.
  get().catch(() => {});

  return {
    join: async (room, nick) => (await get()).join(room, nick),
    leave: async () => {
      if (loaded) await (await get()).leave();
    },
    send: async (text) => (await get()).send(text),
    sendVoice: async (clip) => (await get()).sendVoice(clip),
    call: {
      start: async () => (await get()).call?.start(),
      accept: async () => (await get()).call?.accept(),
      decline: () => void get().then((a) => a.call?.decline()),
      hangUp: () => void get().then((a) => a.call?.hangUp()),
      setMuted: (m) => void get().then((a) => a.call?.setMuted(m)),
    },
    onEvent(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
}
