// Keeps the board you are working on in this browser (IndexedDB), as the same .pcbart data that
// "Save project" downloads. Two slots: the current board, and the one it last replaced.

const DATABASE = 'pcb-art-studio', STORE = 'boards';

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Browser storage is busy.'));
  });
}

/** Runs one transaction and resolves with its result once it is safely stored. */
async function transact(mode, run) {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode), box = {};
      run(transaction.objectStore(STORE), box);
      transaction.oncomplete = () => resolve(box.value);
      transaction.onerror = transaction.onabort = () => reject(transaction.error ?? new Error('Browser storage failed.'));
    });
  } finally { database.close(); }
}

export const readBoard = slot => transact('readonly', (store, box) => {
  store.get(slot).onsuccess = event => { box.value = event.target.result ?? null; };
});

/** Stores the current board. With `keepOld`, the board it replaces moves to the previous slot. */
export const storeBoard = (record, { keepOld = false } = {}) => transact('readwrite', store => {
  if (!keepOld) { store.put(record, 'current'); return; }
  store.get('current').onsuccess = event => {
    if (event.target.result) store.put(event.target.result, 'previous');
    store.put(record, 'current');
  };
});

/** Moves a board out of the way: `record` if given, otherwise the stored current one. */
export const retireBoard = (record, { clear = true } = {}) => transact('readwrite', store => {
  store.get('current').onsuccess = event => {
    const old = record ?? event.target.result;
    if (old) store.put(old, 'previous');
    if (clear) store.delete('current');
  };
});

export const removeBoard = slot => transact('readwrite', store => { store.delete(slot); });
