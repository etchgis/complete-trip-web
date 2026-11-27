/**
 * Browser-only building blocks for a kiosk device identity. The caller owns
 * key persistence and any encoding required by the eventual enrollment API.
 */
const keyAlgorithm = { name: 'ECDSA', namedCurve: 'P-256' };
const signatureAlgorithm = { name: 'ECDSA', hash: 'SHA-256' };

const subtle = () => {
  if (!globalThis.crypto?.subtle) {
    throw new Error('WebCrypto is unavailable');
  }
  return globalThis.crypto.subtle;
};

/** Generate a signing key pair whose private key cannot be exported. */
export const generateKioskKeyPair = () =>
  subtle().generateKey(keyAlgorithm, false, ['sign', 'verify']);

/** Export only the public key as a JWK. */
export const exportKioskPublicKey = (publicKey) =>
  subtle().exportKey('jwk', publicKey);

/**
 * Sign the exact nonce bytes supplied by the caller with ECDSA/SHA-256.
 * Returns WebCrypto's 64-byte P-256 signature (r || s), without wire encoding.
 * @param {CryptoKey} privateKey
 * @param {ArrayBuffer|ArrayBufferView} nonceBytes
 * @returns {Promise<Uint8Array>}
 */
export const signKioskNonce = async (privateKey, nonceBytes) => {
  if (!(nonceBytes instanceof ArrayBuffer) && !ArrayBuffer.isView(nonceBytes)) {
    throw new TypeError('Nonce must be bytes');
  }
  return new Uint8Array(await subtle().sign(signatureAlgorithm, privateKey, nonceBytes));
};
