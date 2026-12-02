import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { generateKioskKeyPair, exportKioskPublicKey, signKioskNonce } from '../services/device/kiosk-crypto';

describe('kiosk device crypto', () => {
  beforeEach(() => vi.stubGlobal('crypto', webcrypto));
  afterEach(() => vi.unstubAllGlobals());

  test('exports only the public key and signs the exact nonce bytes', async () => {
    const { privateKey, publicKey } = await generateKioskKeyPair();
    expect(privateKey.extractable).toBe(false);
    await expect(webcrypto.subtle.exportKey('jwk', privateKey)).rejects.toThrow();
    const jwk = await exportKioskPublicKey(publicKey);
    expect(jwk.kty).toBe('EC');
    expect(jwk.crv).toBe('P-256');
    expect(jwk.x).toBeTruthy();
    expect(jwk.y).toBeTruthy();
    expect(jwk.d).toBeUndefined();

    const imported = await webcrypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const nonce = new Uint8Array([99, 1, 2, 3, 99]).subarray(1, 4);
    const signature = await signKioskNonce(privateKey, nonce);
    expect(signature.length).toBe(64);
    const algorithm = { name: 'ECDSA', hash: 'SHA-256' };
    expect(await webcrypto.subtle.verify(algorithm, imported, signature, nonce)).toBe(true);
    expect(await webcrypto.subtle.verify(algorithm, imported, signature, new Uint8Array([1, 2, 4]))).toBe(false);
  });

  test('rejects text rather than guessing its encoding', async () => {
    const { privateKey } = await generateKioskKeyPair();
    await expect(signKioskNonce(privateKey, 'nonce')).rejects.toThrow(TypeError);
  });
});
