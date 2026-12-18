// Cola local (IndexedDB) de gastos pendientes de subir a Drive.
// Permite registrar gastos sin conexión; se suben al recuperar la red.
const DB_NAME = 'gastos-db';
const STORE = 'pendientes';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const result = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
    t.onerror = () => reject(t.error);
  });
}

export const putPending = (item) => tx('readwrite', (s) => s.put(item));
export const deletePending = (id) => tx('readwrite', (s) => s.delete(id));
export const allPending = () => tx('readonly', (s) => s.getAll());
