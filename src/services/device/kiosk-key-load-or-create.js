import { generateKioskKeyPair } from './kiosk-crypto';
import { loadKioskKeyPair, storeKioskKeyPair } from './kiosk-key-storage';

/** Load the existing identity, or create and persist one if it is absent. */
export const loadOrCreateKioskKeyPair = async () => {
  const existing = await loadKioskKeyPair();
  if (existing !== null) return existing;

  const generated = await generateKioskKeyPair();
  return storeKioskKeyPair(generated);
};
