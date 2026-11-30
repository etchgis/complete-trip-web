import { afterEach, describe, expect, test, vi } from 'vitest';
import { deleteKioskRecord, loadKioskRecord, saveKioskRecord } from '../services/device/kiosk-key-storage';

// A small IndexedDB double: one object store backed by a Map, completing each
// transaction on a later tick as the real one does.
const makeIndexedDB = (data) => ({
  open: () => {
    const request = {};
    queueMicrotask(() => {
      request.result = {
        close: () => {},
        createObjectStore: () => {},
        transaction: () => {
          const tx = {};
          const done = () => setTimeout(() => tx.oncomplete(), 0);
          tx.objectStore = () => ({
            get: (key) => {
              const r = {};
              setTimeout(() => { r.result = data.get(key); r.onsuccess(); done(); }, 0);
              return r;
            },
            put: (value, key) => {
              const r = {};
              setTimeout(() => { data.set(key, value); r.onsuccess(); done(); }, 0);
              return r;
            },
            delete: (key) => {
              const r = {};
              setTimeout(() => { data.delete(key); r.onsuccess(); done(); }, 0);
              return r;
            },
          });
          return tx;
        },
      };
      request.onupgradeneeded?.();
      request.onsuccess();
    });
    return request;
  },
});

afterEach(() => vi.unstubAllGlobals());

describe('kiosk record storage', () => {
  test('saves, loads and deletes a record next to the key pair without touching it', async () => {
    const data = new Map([['device', 'KEY-PAIR']]);
    vi.stubGlobal('indexedDB', makeIndexedDB(data));
    expect(await loadKioskRecord('identity')).toBeNull();
    await saveKioskRecord('identity', { deviceId: 'd1' });
    expect(await loadKioskRecord('identity')).toEqual({ deviceId: 'd1' });
    await deleteKioskRecord('identity');
    expect(await loadKioskRecord('identity')).toBeNull();
    expect(data.get('device')).toBe('KEY-PAIR');
  });
});
