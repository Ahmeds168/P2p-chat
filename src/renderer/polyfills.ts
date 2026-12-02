// Small polyfills for recent JavaScript features that the WebRTC library
// (Trystero) uses but that older browsers, notably older Chrome on Android,
// don't have yet. Each one is only installed if the browser lacks it.

/* eslint-disable @typescript-eslint/no-explicit-any */
const P = Promise as any;
if (typeof P.withResolvers !== 'function') {
  P.withResolvers = function withResolvers<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}

const SetProto = Set.prototype as any;
const toSet = (other: any): Set<unknown> => (other instanceof Set ? other : new Set(other.keys ? other.keys() : other));
if (typeof SetProto.difference !== 'function') {
  SetProto.difference = function (this: Set<unknown>, other: any) {
    const o = toSet(other);
    return new Set([...this].filter((v) => !o.has(v)));
  };
}
if (typeof SetProto.union !== 'function') {
  SetProto.union = function (this: Set<unknown>, other: any) {
    return new Set([...this, ...toSet(other)]);
  };
}
if (typeof SetProto.intersection !== 'function') {
  SetProto.intersection = function (this: Set<unknown>, other: any) {
    const o = toSet(other);
    return new Set([...this].filter((v) => o.has(v)));
  };
}

const ArrProto = Array.prototype as any;
if (typeof ArrProto.toSorted !== 'function') {
  ArrProto.toSorted = function (this: unknown[], compare?: (a: unknown, b: unknown) => number) {
    return [...this].sort(compare);
  };
}

if (typeof (Object as any).hasOwn !== 'function') {
  (Object as any).hasOwn = (obj: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(obj, key);
}

const AS = AbortSignal as any;
if (typeof AS.any !== 'function') {
  AS.any = (signals: AbortSignal[]) => {
    const controller = new AbortController();
    for (const s of signals) {
      if (s.aborted) {
        controller.abort(s.reason);
        break;
      }
      s.addEventListener('abort', () => controller.abort(s.reason), { once: true });
    }
    return controller.signal;
  };
}

if (typeof crypto !== 'undefined' && typeof (crypto as any).randomUUID !== 'function') {
  (crypto as any).randomUUID = () => {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  };
}

export {};
