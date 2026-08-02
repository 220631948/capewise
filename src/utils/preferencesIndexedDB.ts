export interface SyncQueueItem {
  id: string;
  uid: string;
  updates: any;
  timestamp: number;
}

const DB_NAME = 'capewise_offline_db';
const DB_VERSION = 1;
const PREFS_STORE_NAME = 'layer_preferences';
const SYNC_QUEUE_STORE_NAME = 'sync_queue';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event: any) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(PREFS_STORE_NAME)) {
        db.createObjectStore(PREFS_STORE_NAME, { keyPath: 'uid' });
      }
      if (!db.objectStoreNames.contains(SYNC_QUEUE_STORE_NAME)) {
        db.createObjectStore(SYNC_QUEUE_STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = (event: any) => {
      resolve(event.target.result);
    };

    request.onerror = (event: any) => {
      reject(event.target.error || new Error('Database error'));
    };
  });
}

export async function getLocalPreferences(uid: string): Promise<any> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(PREFS_STORE_NAME, 'readonly');
      const store = transaction.objectStore(PREFS_STORE_NAME);
      const request = store.get(uid);

      request.onsuccess = () => {
        resolve(request.result || null);
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn("IndexedDB getLocalPreferences failed, falling back:", err);
    return null;
  }
}

export async function saveLocalPreferences(uid: string, preferences: any): Promise<void> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(PREFS_STORE_NAME, 'readwrite');
      const store = transaction.objectStore(PREFS_STORE_NAME);
      const request = store.put({ uid, ...preferences });

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn("IndexedDB saveLocalPreferences failed:", err);
  }
}

export async function addToSyncQueue(uid: string, updates: any): Promise<void> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(SYNC_QUEUE_STORE_NAME, 'readwrite');
      const store = transaction.objectStore(SYNC_QUEUE_STORE_NAME);
      const id = `${uid}_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
      const item: SyncQueueItem = {
        id,
        uid,
        updates,
        timestamp: Date.now()
      };
      const request = store.put(item);

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn("IndexedDB addToSyncQueue failed:", err);
  }
}

export async function getSyncQueue(): Promise<SyncQueueItem[]> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(SYNC_QUEUE_STORE_NAME, 'readonly');
      const store = transaction.objectStore(SYNC_QUEUE_STORE_NAME);
      const request = store.getAll();

      request.onsuccess = () => {
        resolve(request.result || []);
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn("IndexedDB getSyncQueue failed:", err);
    return [];
  }
}

export async function deleteFromSyncQueue(id: string): Promise<void> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(SYNC_QUEUE_STORE_NAME, 'readwrite');
      const store = transaction.objectStore(SYNC_QUEUE_STORE_NAME);
      const request = store.delete(id);

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn("IndexedDB deleteFromSyncQueue failed:", err);
  }
}
