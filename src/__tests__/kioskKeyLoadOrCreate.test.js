import { beforeEach, describe, expect, test, vi } from 'vitest';
import { generateKioskKeyPair } from '../services/device/kiosk-crypto';
import { loadKioskKeyPair, storeKioskKeyPair } from '../services/device/kiosk-key-storage';
import { loadOrCreateKioskKeyPair } from '../services/device/kiosk-key-load-or-create';

vi.mock('../services/device/kiosk-crypto', () => ({ generateKioskKeyPair: vi.fn() }));
vi.mock('../services/device/kiosk-key-storage', () => ({
  loadKioskKeyPair: vi.fn(),
  storeKioskKeyPair: vi.fn(),
}));

describe('loadOrCreateKioskKeyPair', () => {
  beforeEach(() => vi.resetAllMocks());

  test('reuses a stored pair without generating or storing another', async () => {
    const pair = { privateKey: {}, publicKey: {} };
    loadKioskKeyPair.mockResolvedValue(pair);

    await expect(loadOrCreateKioskKeyPair()).resolves.toBe(pair);
    expect(generateKioskKeyPair).not.toHaveBeenCalled();
    expect(storeKioskKeyPair).not.toHaveBeenCalled();
  });

  test('generates and stores a pair when none exists', async () => {
    const pair = { privateKey: {}, publicKey: {} };
    loadKioskKeyPair.mockResolvedValue(null);
    generateKioskKeyPair.mockResolvedValue(pair);
    storeKioskKeyPair.mockResolvedValue(pair);

    await expect(loadOrCreateKioskKeyPair()).resolves.toBe(pair);
    expect(storeKioskKeyPair).toHaveBeenCalledWith(pair);
  });

  test('returns the stored winner when callers race', async () => {
    const first = { privateKey: {}, publicKey: {} };
    const second = { privateKey: {}, publicKey: {} };
    loadKioskKeyPair.mockResolvedValue(null);
    generateKioskKeyPair.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    storeKioskKeyPair.mockResolvedValue(first);

    await expect(Promise.all([loadOrCreateKioskKeyPair(), loadOrCreateKioskKeyPair()]))
      .resolves.toEqual([first, first]);
    expect(storeKioskKeyPair).toHaveBeenNthCalledWith(1, first);
    expect(storeKioskKeyPair).toHaveBeenNthCalledWith(2, second);
  });

  test('propagates load failure without creating a replacement', async () => {
    const error = new Error('load failed');
    loadKioskKeyPair.mockRejectedValue(error);

    await expect(loadOrCreateKioskKeyPair()).rejects.toBe(error);
    expect(generateKioskKeyPair).not.toHaveBeenCalled();
    expect(storeKioskKeyPair).not.toHaveBeenCalled();
  });

  test('propagates generation failure without storing', async () => {
    const error = new Error('generation failed');
    loadKioskKeyPair.mockResolvedValue(null);
    generateKioskKeyPair.mockRejectedValue(error);

    await expect(loadOrCreateKioskKeyPair()).rejects.toBe(error);
    expect(storeKioskKeyPair).not.toHaveBeenCalled();
  });

  test('propagates storage failure instead of returning an unpersisted identity', async () => {
    const pair = { privateKey: {}, publicKey: {} };
    const error = new Error('store failed');
    loadKioskKeyPair.mockResolvedValue(null);
    generateKioskKeyPair.mockResolvedValue(pair);
    storeKioskKeyPair.mockRejectedValue(error);

    await expect(loadOrCreateKioskKeyPair()).rejects.toBe(error);
    expect(storeKioskKeyPair).toHaveBeenCalledWith(pair);
  });
});
