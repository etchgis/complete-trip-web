// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from 'vitest';

const records = new Map();
const saveRecord = vi.fn(async (id, value) => { records.set(id, value); });
const deleteRecord = vi.fn(async (id) => { records.delete(id); });
let failReads = false;

vi.mock('../services/device/kiosk-key-storage', () => ({
  loadKioskRecord: async (id) => {
    if (failReads) throw new Error('storage unavailable');
    return records.has(id) ? records.get(id) : null;
  },
  saveKioskRecord: (...a) => saveRecord(...a),
  deleteKioskRecord: (...a) => deleteRecord(...a),
  loadKioskKeyPair: async () => null,
  storeKioskKeyPair: async (p) => p,
}));

import {
  clearKioskIdentity,
  getKioskIdentityState,
  getOrCreateInstallId,
  hasUsableKioskIdentity,
  initKioskIdentityState,
  loadKioskIdentity,
  markKioskRemoved,
  requestPersistentStorage,
  beginSetupAgain,
  endSetupAgain,
  forgetKioskIdentityState,
  saveKioskIdentity,
} from '../services/device/kiosk-identity';

const identity = { deviceId: 'd1', organizationId: 'o1', locationId: 's1', label: 'Clinic lobby', installId: 'i1' };

beforeEach(async () => {
  records.clear();
  saveRecord.mockClear();
  deleteRecord.mockClear();
  failReads = false;
  await forgetKioskIdentityState();
  deleteRecord.mockClear();
});

describe('kiosk identity', () => {
  test('an identity is saved and loaded', async () => {
    expect(await loadKioskIdentity()).toBeNull();
    await saveKioskIdentity(identity);
    expect(await loadKioskIdentity()).toEqual(identity);
  });

  test('only the five fields are stored', async () => {
    await saveKioskIdentity({ ...identity, extra: 'x' });
    expect(Object.keys(await loadKioskIdentity()).sort()).toEqual(
      ['deviceId', 'installId', 'label', 'locationId', 'organizationId']
    );
  });

  test('the install id is made once and then reused', async () => {
    const first = await getOrCreateInstallId();
    expect(first.length).toBeGreaterThanOrEqual(1);
    expect(first.length).toBeLessThanOrEqual(128);
    expect(await getOrCreateInstallId()).toBe(first);
  });

  test('the state follows the stored identity and tells the screens', async () => {
    await initKioskIdentityState();
    expect(getKioskIdentityState()).toMatchObject({ loaded: true, identity: null, removed: false });
    expect(hasUsableKioskIdentity()).toBe(false);
    const listener = vi.fn();
    const { subscribeKioskIdentity } = await import('../services/device/kiosk-identity');
    const stop = subscribeKioskIdentity(listener);
    await saveKioskIdentity(identity);
    expect(hasUsableKioskIdentity()).toBe(true);
    expect(listener).toHaveBeenCalled();
    stop();
  });

  test('a removed kiosk is not usable but its identity and records stay', async () => {
    await saveKioskIdentity(identity);
    markKioskRemoved();
    expect(getKioskIdentityState().removed).toBe(true);
    expect(hasUsableKioskIdentity()).toBe(false);
    expect(deleteRecord).not.toHaveBeenCalled();
    expect(await loadKioskIdentity()).toEqual(identity);
  });

  test('setting up again keeps the old record until a new setup is saved', async () => {
    await saveKioskIdentity(identity);
    markKioskRemoved();
    beginSetupAgain();
    expect(getKioskIdentityState()).toMatchObject({ settingUpAgain: true, identity, removed: true });
    expect(deleteRecord).not.toHaveBeenCalled();
    expect(await loadKioskIdentity()).toEqual(identity);
    const next = { ...identity, deviceId: 'd2' };
    await saveKioskIdentity(next);
    expect(getKioskIdentityState()).toMatchObject({ settingUpAgain: false, removed: false, identity: next });
  });

  test('leaving the setup screen goes back to the removed screen without deleting anything', async () => {
    await saveKioskIdentity(identity);
    markKioskRemoved();
    beginSetupAgain();
    endSetupAgain();
    expect(getKioskIdentityState()).toMatchObject({ settingUpAgain: false, removed: true, identity });
    expect(deleteRecord).not.toHaveBeenCalled();
  });

  test('a failed read at start is flagged and is not the same as no identity', async () => {
    await saveKioskIdentity(identity);
    await forgetKioskIdentityState({ reload: true });
    failReads = true;
    await initKioskIdentityState();
    expect(getKioskIdentityState()).toMatchObject({ readFailed: true, identity: null });
    expect(deleteRecord).not.toHaveBeenCalled();
    expect(records.has('identity')).toBe(true);
  });

  test('a storage read error does not clear anything', async () => {
    await saveKioskIdentity(identity);
    failReads = true;
    expect(await loadKioskIdentity()).toBeNull();
    expect(deleteRecord).not.toHaveBeenCalled();
    expect(records.has('identity')).toBe(true);
  });

  test('clearing removes the identity record only', async () => {
    await saveKioskIdentity(identity);
    await clearKioskIdentity();
    expect(deleteRecord).toHaveBeenCalledTimes(1);
    expect(deleteRecord).toHaveBeenCalledWith('identity');
  });

  test('asks the browser to keep storage once and ignores a refusal or a failure', async () => {
    const persist = vi.fn().mockResolvedValue(false);
    vi.stubGlobal('navigator', { ...navigator, storage: { persist } });
    await expect(requestPersistentStorage()).resolves.toBeUndefined();
    expect(persist).toHaveBeenCalledTimes(1);
    vi.stubGlobal('navigator', { ...navigator, storage: { persist: () => { throw new Error('no'); } } });
    await expect(requestPersistentStorage()).resolves.toBeUndefined();
    vi.stubGlobal('navigator', { ...navigator, storage: undefined });
    await expect(requestPersistentStorage()).resolves.toBeUndefined();
    vi.unstubAllGlobals();
  });
});
