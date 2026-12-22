/**
 * 단독(브라우저) 빌드 영구 저장소 — IndexedDB 에 SQLite DB 전체 바이트를 저장한다.
 * 새로고침·앱 재시작 후에도 대화·기억·감정·관계·스토리·계정·신고·차단이 모두 유지된다.
 */

const IDB_NAME = 'ongi-standalone';
const IDB_VERSION = 1;
const STORE_NAME = 'kv';
const DB_KEY = 'sqlite';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 를 사용할 수 없습니다.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open 실패'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

function getDb(): Promise<IDBDatabase | null> {
  if (!dbPromise) dbPromise = openIdb().catch(() => null);
  return dbPromise;
}

export async function loadStoredDb(): Promise<Uint8Array | null> {
  const db = await getDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(DB_KEY);
      req.onsuccess = () => {
        const v = req.result as unknown;
        if (v instanceof Uint8Array) resolve(v);
        else if (v instanceof ArrayBuffer) resolve(new Uint8Array(v));
        else resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveStoredDb(bytes: Uint8Array): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(bytes, DB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
