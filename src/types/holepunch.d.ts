// Minimal type declarations for the Holepunch packages used here
// (they ship as plain JavaScript without .d.ts files).

declare module 'hyperswarm' {
  import { EventEmitter } from 'events';
  import { Duplex } from 'stream';

  export interface NoiseSecretStream extends Duplex {
    remotePublicKey: Buffer;
  }

  export interface PeerInfo {
    publicKey: Buffer;
  }

  export interface Discovery {
    flushed(): Promise<void>;
    destroy(): Promise<void>;
  }

  export interface SwarmOptions {
    keyPair?: { publicKey: Buffer; secretKey: Buffer };
    bootstrap?: Array<{ host: string; port: number } | string>;
    maxPeers?: number;
    /** A HyperDHT instance to use (tests pass one bound to localhost). */
    dht?: unknown;
  }

  export default class Hyperswarm extends EventEmitter {
    constructor(opts?: SwarmOptions);
    keyPair: { publicKey: Buffer; secretKey: Buffer };
    connections: Set<NoiseSecretStream>;
    join(topic: Buffer, opts?: { server?: boolean; client?: boolean }): Discovery;
    leave(topic: Buffer): Promise<void>;
    flush(): Promise<void>;
    destroy(): Promise<void>;
    on(event: 'connection', listener: (conn: NoiseSecretStream, info: PeerInfo) => void): this;
  }
}

declare module 'hypercore-crypto' {
  const crypto: {
    data(input: Buffer): Buffer;
    randomBytes(n: number): Buffer;
  };
  export default crypto;
}

declare module 'hyperdht/testnet' {
  function createTestnet(
    size?: number,
    opts?: { teardown?: (fn: () => Promise<void>) => void }
  ): Promise<{
    bootstrap: Array<{ host: string; port: number }>;
    createNode(opts?: object): unknown;
    destroy(): Promise<void>;
  }>;
  export = createTestnet;
}
