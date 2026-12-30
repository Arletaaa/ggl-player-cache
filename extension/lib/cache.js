// IndexedDB storage owned by the extension service worker. Segment bodies are
// kept as ArrayBuffers; they are base64-encoded only when handed to hls.js.

const DB_NAME = 'buffer-room-extension';
const DB_VERSION = 1;
let dbPromise = null;

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB 请求失败'));
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB 事务失败'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB 事务已取消'));
  });
}

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('streams')) {
        db.createObjectStore('streams', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('segments')) {
        const store = db.createObjectStore('segments', { keyPath: 'key' });
        store.createIndex('streamId', 'streamId', { unique: false });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('无法打开 IndexedDB'));
  }).catch((error) => {
    dbPromise = null;
    throw error;
  });
  return dbPromise;
}

export function segmentKey(streamId, index) {
  return `${streamId}:${String(index).padStart(5, '0')}`;
}

export async function getMeta(id) {
  const db = await openDb();
  return requestResult(db.transaction('streams', 'readonly').objectStore('streams').get(id));
}

export async function putMeta(meta) {
  const db = await openDb();
  const tx = db.transaction('streams', 'readwrite');
  tx.objectStore('streams').put(meta);
  await transactionDone(tx);
}

export async function deleteStream(id) {
  const db = await openDb();
  const tx = db.transaction(['streams', 'segments'], 'readwrite');
  tx.objectStore('streams').delete(id);
  tx.objectStore('segments').delete(IDBKeyRange.bound(id + ':', id + ':\uffff'));
  await transactionDone(tx);
}

export async function listMetas() {
  const db = await openDb();
  return requestResult(db.transaction('streams', 'readonly').objectStore('streams').getAll());
}

export async function segmentSizes(streamId) {
  const db = await openDb();
  const store = db.transaction('segments', 'readonly').objectStore('segments');
  const range = IDBKeyRange.bound(`${streamId}:`, `${streamId}:\uffff`);
  // Avoid retaining an entire episode of binary payloads when restoring a session.
  const sizes = new Map();
  const done = transactionDone(store.transaction);
  const request = store.openCursor(range);
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    const { index, size } = cursor.value;
    if (Number.isInteger(index) && size > 0) sizes.set(index, size);
    cursor.continue();
  };
  await done;
  return sizes;
}

export async function putSegment(streamId, index, data) {
  const db = await openDb();
  const tx = db.transaction('segments', 'readwrite');
  tx.objectStore('segments').put({
    key: segmentKey(streamId, index),
    streamId,
    index,
    size: data.byteLength,
    data,
    savedAt: Date.now(),
  });
  await transactionDone(tx);
}

export async function getSegmentData(streamId, index) {
  const db = await openDb();
  const store = db.transaction('segments', 'readonly').objectStore('segments');
  const row = await requestResult(store.get(segmentKey(streamId, index)));
  return row?.data || null;
}

export async function deleteSegments(streamId) {
  const db = await openDb();
  const tx = db.transaction('segments', 'readwrite');
  const store = tx.objectStore('segments');
  const range = IDBKeyRange.bound(`${streamId}:`, `${streamId}:\uffff`);
  store.delete(range);
  await transactionDone(tx);
}

export async function clearAll() {
  const db = await openDb();
  const tx = db.transaction(['streams', 'segments'], 'readwrite');
  tx.objectStore('streams').clear();
  tx.objectStore('segments').clear();
  await transactionDone(tx);
}
