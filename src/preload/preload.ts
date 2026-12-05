// Preload: exposes a tiny, typed API to the React UI as `window.p2p`.
// With contextIsolation + sandbox on, this is the only bridge to the main process.

import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';
import type { ChatEvent, P2PApi } from '../shared/types';

const api: P2PApi = {
  join: (room, nick) => ipcRenderer.invoke('p2p:join', room, nick),
  leave: () => ipcRenderer.invoke('p2p:leave'),
  send: (text) => ipcRenderer.invoke('p2p:send', text),
  sendVoice: (clip) => ipcRenderer.invoke('p2p:sendVoice', clip),
  onEvent: (handler) => {
    const listener = (_e: IpcRendererEvent, event: ChatEvent) => handler(event);
    ipcRenderer.on('p2p:event', listener);
    return () => ipcRenderer.removeListener('p2p:event', listener);
  },
};

contextBridge.exposeInMainWorld('p2p', api);
