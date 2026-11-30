const DATABASE_NAME = 'kiosk-device-identity';
const STORE_NAME = 'keys';
const KEY_ID = 'device';

const openDatabase = () => new Promise((resolve, reject) => {
  if (!globalThis.indexedDB) {
    reject(new Error('IndexedDB is unavailable'));
    return;
  }

  let request;
  try {
    request = globalThis.indexedDB.open(DATABASE_NAME, 1);
  } catch (error) {
    reject(error);
    return;
  }
  let blocked = false;
  request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
  request.onerror = () => reject(request.error || new Error('Could not open IndexedDB'));
  request.onblocked = () => {
    blocked = true;
    reject(new Error('IndexedDB open was blocked'));
  };
  request.onsuccess = () => {
    if (blocked) request.result.close();
    else resolve(request.result);
  };
});

const withStore = async (mode, operation) => {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      let transaction;
      let result;
      let operationError;
      try {
        transaction = db.transaction(STORE_NAME, mode);
        operation(transaction.objectStore(STORE_NAME), (value) => { result = value; }, (error) => { operationError = error; });
      } catch (error) {
        if (transaction) transaction.abort();
        reject(error);
        return;
      }
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(operationError || transaction.error || new Error('IndexedDB transaction aborted'));
      transaction.onerror = () => {};
    });
  } finally {
    db.close();
  }
};

/** Return the stored key pair, or null if none exists. Storage errors reject. */
export const loadKioskKeyPair = () => withStore('readonly', (store, setResult) => {
  const request = store.get(KEY_ID);
  request.onsuccess = () => setResult(request.result === undefined ? null : request.result);
});

/** Store a pair only if absent, and return the pair that won the insert. */
export const storeKioskKeyPair = (keyPair) => withStore('readwrite', (store, setResult, setError) => {
  const request = store.add(keyPair, KEY_ID);
  request.onsuccess = () => setResult(keyPair);
  request.onerror = (event) => {
    if (request.error?.name !== 'ConstraintError') return;
    event.preventDefault();
    event.stopPropagation();
    const existing = store.get(KEY_ID);
    existing.onsuccess = () => setResult(existing.result);
    existing.onerror = () => setError(existing.error);
  };
});

// Small records (the store identity, the install id) live in the same object
// store as the key pair, under their own ids, so the key pair is never touched.
/** Return the stored record, or null if none exists. Storage errors reject. */
export const loadKioskRecord = (id) => withStore('readonly', (store, setResult) => {
  const request = store.get(id);
  request.onsuccess = () => setResult(request.result === undefined ? null : request.result);
});

/** Store a record, replacing any record with the same id. */
export const saveKioskRecord = (id, value) => withStore('readwrite', (store) => {
  store.put(value, id).onsuccess = () => {};
});

/** Remove one record by id. */
export const deleteKioskRecord = (id) => withStore('readwrite', (store) => {
  store.delete(id).onsuccess = () => {};
});
