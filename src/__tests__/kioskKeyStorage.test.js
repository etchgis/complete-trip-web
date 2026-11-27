import { afterEach, describe, expect, test, vi } from 'vitest';
import { loadKioskKeyPair, storeKioskKeyPair } from '../services/device/kiosk-key-storage';

// This small IndexedDB double schedules transactions in order and models aborts.
const makeIndexedDB = () => {
  let value;
  let queue = Promise.resolve();
  let failure;
  const db = {
    createObjectStore: vi.fn(),
    close: vi.fn(),
    transaction: vi.fn(() => {
      const tx = { error: null };
      let start;
      let release;
      const started = new Promise((resolve) => { start = resolve; });
      const completed = new Promise((resolve) => { release = resolve; });
      queue = queue.then(() => {
        if (failure) {
          tx.error = failure;
          tx.onabort();
          release();
        } else {
          start();
        }
        return completed;
      });
      tx.objectStore = () => ({
        get: () => {
          const request = {};
          started.then(() => queueMicrotask(() => {
            request.result = value;
            request.onsuccess();
            tx.oncomplete();
            release();
          }));
          return request;
        },
        add: (pair) => {
          const request = {};
          started.then(() => queueMicrotask(() => {
            if (value !== undefined) {
              request.error = { name: 'ConstraintError' };
              request.onerror({ preventDefault: vi.fn(), stopPropagation: vi.fn() });
            } else {
              value = pair;
              request.onsuccess();
              tx.oncomplete();
              release();
            }
          }));
          return request;
        },
      });
      return tx;
    }),
  };
  return {
    failTransactions: (error) => { failure = error; },
    open: vi.fn(() => {
      const request = { result: db };
      queueMicrotask(() => request.onsuccess());
      return request;
    }),
  };
};

describe('kiosk key storage', () => {
  afterEach(() => vi.unstubAllGlobals());

  test('reports a missing key separately from storage errors', async () => {
    const indexedDB = makeIndexedDB();
    vi.stubGlobal('indexedDB', indexedDB);
    await expect(loadKioskKeyPair()).resolves.toBeNull();
    const error = new Error('storage failed');
    indexedDB.failTransactions(error);
    await expect(loadKioskKeyPair()).rejects.toBe(error);
    vi.stubGlobal('indexedDB', undefined);
    await expect(loadKioskKeyPair()).rejects.toThrow('IndexedDB is unavailable');
  });

  test('preserves the first pair for concurrent inserts and later reads', async () => {
    vi.stubGlobal('indexedDB', makeIndexedDB());
    const first = { privateKey: {}, publicKey: {} };
    const second = { privateKey: {}, publicKey: {} };
    const results = await Promise.all([storeKioskKeyPair(first), storeKioskKeyPair(second)]);
    expect(results).toEqual([first, first]);
    await expect(loadKioskKeyPair()).resolves.toBe(first);
  });
});
