import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { loadOrCreateKioskKeyPair } from '../../services/device/kiosk-key-load-or-create';
import { exportKioskPublicKey } from '../../services/device/kiosk-crypto';
import {
  beginSetupAgain,
  endSetupAgain,
  getKioskIdentityState,
  getOrCreateInstallId,
  initKioskIdentityState,
  requestPersistentStorage,
  saveKioskIdentity,
  subscribeKioskIdentity,
} from '../../services/device/kiosk-identity';
import { forgetHeldKioskToken, warmKioskToken } from '../../services/device/kiosk-token';
import { cleanViewport, filterCodeInput, redeemKioskCode } from '../../services/device/kiosk-setup';

// After a network failure the same request is sent again this often.
export const SETUP_RETRY_MS = 10000;

/** The shared identity state, as a React value. Loads it once on first use. */
const ignoreChanges = () => () => {};

/**
 * With enabled false nothing is read from storage and nothing is subscribed,
 * so pages that never book by name and phone do not touch the browser database.
 */
export const useKioskIdentity = (enabled = true) => {
  useEffect(() => { if (enabled) initKioskIdentityState(); }, [enabled]);
  return useSyncExternalStore(enabled ? subscribeKioskIdentity : ignoreChanges, getKioskIdentityState);
};

/**
 * State for the kiosk setup screen. The screen shown is 'removed', 'ready'
 * (an identity exists) or 'code' (type the setup code).
 */
export const useKioskSetup = () => {
  const identityState = useKioskIdentity();
  const [code, setCodeValue] = useState('');
  const [working, setWorking] = useState(false);
  const [errorKind, setErrorKind] = useState(null);
  const [blocked, setBlocked] = useState(false);
  const retryTimer = useRef(null);
  const blockTimer = useRef(null);
  const alive = useRef(true);

  const stopRetry = () => {
    clearTimeout(retryTimer.current);
    retryTimer.current = null;
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopRetry();
      clearTimeout(blockTimer.current);
      endSetupAgain();
    };
  }, []);

  // Builds the request once, then sends it. A retry sends the same request.
  const send = useCallback(async (code, built) => {
    setWorking(true);
    setErrorKind(null);
    let req = built;
    if (!req) {
      try {
        const keyPair = await loadOrCreateKioskKeyPair();
        req = {
          code,
          publicKeyJwk: await exportKioskPublicKey(keyPair.publicKey),
          installId: await getOrCreateInstallId(),
          viewport: cleanViewport(window.innerWidth, window.innerHeight, window.devicePixelRatio),
        };
      } catch (e) {
        // The browser cannot keep the key. Trying again will not change that.
        if (alive.current) { setWorking(false); setErrorKind('storage'); }
        return;
      }
    }
    const result = await redeemKioskCode(req);
    if (!alive.current) return;
    if (result.ok) {
      try {
        await saveKioskIdentity({
          deviceId: result.deviceId,
          organizationId: result.organizationId,
          locationId: result.locationId ?? null,
          label: result.label,
          installId: req.installId,
        });
      } catch (e) {
        if (alive.current) { setWorking(false); setErrorKind('storage'); }
        return;
      }
      forgetHeldKioskToken();
      warmKioskToken();
      requestPersistentStorage();
      setWorking(false);
      setCodeValue('');
      return;
    }
    setWorking(false);
    setErrorKind(result.kind);
    if (result.kind === 'network') {
      retryTimer.current = setTimeout(() => send(code, req), SETUP_RETRY_MS);
    }
    if (result.kind === 'tooMany' && result.retryAfterMs) {
      setBlocked(true);
      blockTimer.current = setTimeout(() => setBlocked(false), result.retryAfterMs);
    }
  }, []);

  const setCode = (value) => {
    stopRetry();
    setErrorKind(null);
    setCodeValue(filterCodeInput(value));
  };

  const submit = () => {
    stopRetry();
    if (working || blocked || identityState.readFailed) return;
    if (code.length !== 8) {
      setErrorKind('invalid');
      return;
    }
    send(code, null);
  };

  const setUpAgain = () => {
    stopRetry();
    setCodeValue('');
    setErrorKind(null);
    beginSetupAgain();
  };

  let screen = 'code';
  if (!identityState.settingUpAgain && identityState.identity && identityState.removed) screen = 'removed';
  else if (!identityState.settingUpAgain && identityState.identity) screen = 'ready';

  // A stored identity that could not be read is not the same as no identity.
  const shownError = errorKind || (identityState.readFailed ? 'storage' : null);

  return {
    screen,
    identity: identityState.identity,
    code,
    setCode,
    submit,
    working,
    errorKind: shownError,
    canSubmit: !working && !blocked && !identityState.readFailed,
    setUpAgain,
  };
};
