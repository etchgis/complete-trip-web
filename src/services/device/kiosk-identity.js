import { v4 as uuidv4 } from 'uuid';
import { deleteKioskRecord, loadKioskRecord, saveKioskRecord } from './kiosk-key-storage';

const IDENTITY_ID = 'identity';
const INSTALL_ID = 'installId';
const FIELDS = ['deviceId', 'organizationId', 'locationId', 'label', 'installId'];

// What the screens and the walk-up switches read. "removed" means the sign-in
// service said this tablet was taken out; the stored records stay until the
// person taps Set up again.
let state = { loaded: false, identity: null, removed: false };
const listeners = new Set();

const setState = (next) => {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
};

export const getKioskIdentityState = () => state;

export const subscribeKioskIdentity = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** True when the tablet has a kiosk identity and has not been removed. */
export const hasUsableKioskIdentity = () => Boolean(state.identity) && !state.removed;

/** Read the stored identity. A storage error answers null and clears nothing. */
export const loadKioskIdentity = async () => {
  try {
    return (await loadKioskRecord(IDENTITY_ID)) || null;
  } catch (e) {
    return null;
  }
};

export const saveKioskIdentity = async (identity) => {
  const clean = {};
  FIELDS.forEach((field) => { clean[field] = identity[field]; });
  await saveKioskRecord(IDENTITY_ID, clean);
  setState({ loaded: true, identity: clean, removed: false });
  return clean;
};

/** Delete the identity record only. The key pair and install id stay. */
export const clearKioskIdentity = () => deleteKioskRecord(IDENTITY_ID);

/** Load the stored identity into the shared state, once. */
export const initKioskIdentityState = async () => {
  if (state.loaded) return state;
  const identity = await loadKioskIdentity();
  if (!state.loaded) setState({ loaded: true, identity, removed: false });
  return state;
};

/** The sign-in service said this tablet is gone. Nothing is deleted here. */
export const markKioskRemoved = () => setState({ removed: true });

/** Set up again: forget the old identity and go back to the code screen. */
export const restartKioskSetup = async () => {
  try {
    await clearKioskIdentity();
  } catch (e) {
    // If the delete fails the old record is read again on the next start.
  }
  setState({ loaded: true, identity: null, removed: false });
};

/** A random id made once for this browser and kept with the identity. */
export const getOrCreateInstallId = async () => {
  try {
    const existing = await loadKioskRecord(INSTALL_ID);
    if (typeof existing === 'string' && existing) return existing;
  } catch (e) {
    // Fall through and make one.
  }
  const made = uuidv4();
  try {
    await saveKioskRecord(INSTALL_ID, made);
  } catch (e) {
    // The id is still sent; the next setup makes another.
  }
  return made;
};

/** Ask the browser to keep this storage. A refusal or an error is ignored. */
export const requestPersistentStorage = async () => {
  try {
    await navigator.storage?.persist?.();
  } catch (e) {
    // Not important enough to stop setup.
  }
};
