import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { loadOrCreateKioskKeyPair } from '../../services/device/kiosk-key-load-or-create';
import { exportKioskPublicKey } from '../../services/device/kiosk-crypto';
import {
  getKioskIdentityState,
  getOrCreateInstallId,
  initKioskIdentityState,
  requestPersistentStorage,
  restartKioskSetup,
  saveKioskIdentity,
  subscribeKioskIdentity,
} from '../../services/device/kiosk-identity';
import { filterCodeInput, redeemKioskCode } from '../../services/device/kiosk-setup';

// After a network failure the same request is sent again this often.
export const SETUP_RETRY_MS = 10000;

/** The shared identity state, as a React value. Loads it once on first use. */
export const useKioskIdentity = () => {
  useEffect(() => { initKioskIdentityState(); }, []);
  return useSyncExternalStore(subscribeKioskIdentity, getKioskIdentityState);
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
  const retryTimer = useRef(null);
  const alive = useRef(true);

  const stopRetry = () => {
    clearTimeout(retryTimer.current);
    retryTimer.current = null;
  };

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; stopRetry(); };
  }, []);

  // Builds the request once, then sends it. A retry sends the same request.
  const send = useCallback(async (code, built) => {
    setWorking(true);
    setErrorKind(null);
    let kind = 'network';
    let req = built;
    try {
      if (!req) {
        const keyPair = await loadOrCreateKioskKeyPair();
        req = {
          code,
          publicKeyJwk: await exportKioskPublicKey(keyPair.publicKey),
          installId: await getOrCreateInstallId(),
          viewport: { width: window.innerWidth, height: window.innerHeight, devicePixelRatio: window.devicePixelRatio },
        };
      }
      const result = await redeemKioskCode(req);
      if (result.ok) {
        await saveKioskIdentity({
          deviceId: result.deviceId,
          organizationId: result.organizationId,
          locationId: result.locationId ?? null,
          label: result.label,
          installId: req.installId,
        });
        requestPersistentStorage();
        if (alive.current) { setWorking(false); setCodeValue(''); }
        return;
      }
      kind = result.kind;
    } catch (e) {
      // A key or storage problem is shown as a network problem and tried again.
      kind = 'network';
    }
    if (!alive.current) return;
    setWorking(false);
    setErrorKind(kind);
    if (kind === 'network') {
      retryTimer.current = setTimeout(() => send(code, req), SETUP_RETRY_MS);
    }
  }, []);

  const setCode = (value) => {
    stopRetry();
    setErrorKind(null);
    setCodeValue(filterCodeInput(value));
  };

  const submit = () => {
    stopRetry();
    if (working) return;
    if (code.length !== 8) {
      setErrorKind('invalid');
      return;
    }
    send(code, null);
  };

  const setUpAgain = async () => {
    stopRetry();
    setCodeValue('');
    setErrorKind(null);
    await restartKioskSetup();
  };

  let screen = 'code';
  if (identityState.identity && identityState.removed) screen = 'removed';
  else if (identityState.identity) screen = 'ready';

  return { screen, identity: identityState.identity, code, setCode, submit, working, errorKind, setUpAgain };
};
