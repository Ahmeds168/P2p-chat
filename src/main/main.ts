// Electron main process: owns the window and the Hyperswarm node.
// The renderer never touches Node or the network directly; it talks to this
// process through the small IPC API defined in preload.ts.
//
// On the desktop the Hyperswarm node (ChatNode) runs right here. In Orivon,
// where this file runs in a browser tab, it runs in a Bare worker instead
// (see sidecar-node.ts); both have the same methods.

import { app, BrowserWindow, ipcMain, shell } from 'electron';
import path from 'path';
import { ChatEvent } from '../shared/types';
import { ChatNode, checkClip } from './chat-node';
import { ChatBackend, startSidecarNode } from './sidecar-node';

let win: BrowserWindow | null = null;
const emit = (event: ChatEvent) => {
  if (win && !win.isDestroyed()) win.webContents.send('p2p:event', event);
};
const node: ChatBackend = startSidecarNode(emit) ?? new ChatNode(emit);

function createWindow(): void {
  win = new BrowserWindow({
    width: 960,
    height: 680,
    minWidth: 640,
    minHeight: 480,
    title: 'P2P Chat',
    backgroundColor: '#0f1117',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Never navigate away or open new windows inside the app; links go to the OS browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  // Microphone for voice notes: allow audio only, nothing else.
  win.webContents.session.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const media = details as { mediaTypes?: string[] };
    callback(permission === 'media' && (media.mediaTypes ?? []).every((t) => t === 'audio'));
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    win.loadURL(devUrl);
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
  win.on('closed', () => (win = null));
}

ipcMain.handle('p2p:join', (_e, room: unknown, nick: unknown) => {
  if (typeof room !== 'string' || typeof nick !== 'string') throw new Error('Invalid arguments');
  return node.join(room, nick);
});
ipcMain.handle('p2p:leave', () => node.leave());
ipcMain.handle('p2p:send', (_e, text: unknown) => {
  if (typeof text !== 'string') throw new Error('Invalid message');
  return node.send(text);
});
ipcMain.handle('p2p:sendVoice', (_e, clip: unknown) => node.sendVoice(checkClip(clip)));

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Leave the swarm cleanly so other peers see us disconnect.
let quitting = false;
app.on('before-quit', (e) => {
  if (quitting) return;
  e.preventDefault();
  quitting = true;
  node.leave().finally(() => app.quit());
});
