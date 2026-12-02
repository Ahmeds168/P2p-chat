import type { P2PApi } from '../shared/types';

declare global {
  interface Window {
    p2p: P2PApi;
  }
}

export {};
