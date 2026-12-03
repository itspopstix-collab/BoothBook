import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Preferences } from '@capacitor/preferences';

const IDB_NAME = 'BoothBookPersistentDB';
const IDB_STORE = 'kv';
const IDB_VERSION = 1;

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isNativeIosApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios';
  } catch {
    return false;
  }
}

export function isOpfsSupported(): boolean {
  try {
    return (
      typeof navigator !== 'undefined' &&
      'storage' in navigator &&
      typeof navigator.storage?.getDirectory === 'function'
    );
  } catch {
    return false;
  }
}

let persistRequested = false;

/**
 * ขอสิทธิ์ Persistent Storage จากเบราว์เซอร์ (iPadOS Safari / Chrome)
 * เพื่อป้องกันไม่ให้ระบบลบข้อมูล OPFS / IndexedDB / Local Storage เมื่อพื้นที่เครื่องเหลือน้อย
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (isNativeApp()) return true;
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
    const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    if (already) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export function getStorageEngineLabel(): string {
  if (isNativeApp()) {
    const platform = Capacitor.getPlatform();
    if (platform === 'ios') return 'iOS Native Storage (ไม่หายแม้เครื่องเต็ม)';
    return 'Native Device Storage';
  }
  if (isOpfsSupported()) {
    return 'OPFS + Local Storage (ไม่ใช้ Cache)';
  }
  return 'IndexedDB + Local Storage';
}

/* ---------- OPFS (Origin Private File System) helpers for iPadOS / Web PWA ---------- */

async function opfsSet(key: string, value: string): Promise<boolean> {
  if (!isOpfsSupported()) return false;
  try {
    const root = await navigator.storage.getDirectory();
    const fileHandle = await root.getFileHandle(toFileName(key), { create: true });
    if (typeof fileHandle.createWritable !== 'function') return false;
    const writable = await fileHandle.createWritable();
    await writable.write(value);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

async function opfsGet(key: string): Promise<string | null> {
  if (!isOpfsSupported()) return null;
  try {
    const root = await navigator.storage.getDirectory();
    const fileHandle = await root.getFileHandle(toFileName(key));
    const file = await fileHandle.getFile();
    const text = await file.text();
    return text || null;
  } catch {
    return null;
  }
}

async function opfsRemove(key: string): Promise<void> {
  if (!isOpfsSupported()) return;
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(toFileName(key));
  } catch {
    // ignore if file does not exist
  }
}

/* ---------- IndexedDB helpers (Web / PWA) ---------- */

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key: string, value: string): Promise<void> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // fallback handled by localStorage
  }
}

async function idbGet(key: string): Promise<string | null> {
  try {
    const db = await openIdb();
    const res = await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

async function idbRemove(key: string): Promise<void> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

/* ---------- Unified Zero-Data-Loss Persistence API ---------- */

const toFileName = (key: string) => `boothbook_${key.replace(/[^a-z0-9_-]/gi, '_')}.json`;

/**
 * บันทึก JSON ลงพื้นที่ถาวรของอุปกรณ์ (ไม่ใช้ Browser Cache):
 * - บน iOS App Store (Capacitor): เขียนตรงลง Directory.Data (Library/Application Support)
 * - บน iPad / Web PWA: เขียนลง Local Storage + OPFS (ไฟล์จริงในพื้นที่แอป) + IndexedDB สำรอง
 */
export async function persistJson<T>(key: string, value: T): Promise<void> {
  const serialized = JSON.stringify(value);

  if (!persistRequested) {
    persistRequested = true;
    void requestPersistentStorage();
  }

  // Mirror ใน localStorage เสมอเพื่อการอ่านแบบ sync ทันที
  // หากเกินโควต้า ~5MB ให้ลบ key เก่าใน localStorage ทิ้ง เพื่อไม่ให้ตอนอ่านไปเจอข้อมูลเก่าแทน OPFS
  try {
    localStorage.setItem(key, serialized);
  } catch {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }

  if (isNativeApp()) {
    try {
      await Filesystem.writeFile({
        path: toFileName(key),
        data: serialized,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      await Preferences.set({ key: `${key}_updated_at`, value: new Date().toISOString() });
      return;
    } catch (err) {
      console.error('Native Filesystem write failed, falling back to Preferences/IDB:', err);
    }
  }

  await Promise.all([opfsSet(key, serialized), idbSet(key, serialized)]);
}

/**
 * อ่าน JSON จากพื้นที่ถาวรของอุปกรณ์ (ไม่ใช้ Browser Cache):
 * - บน iOS App Store: อ่านจาก Directory.Data ก่อนเสมอ
 * - บน iPad / Web PWA: อ่านจาก localStorage (ล่าสุดแบบ sync) -> OPFS (ไฟล์ถาวรในเครื่อง) -> IndexedDB
 */
export async function readPersistedJson<T>(key: string): Promise<T | null> {
  if (isNativeApp()) {
    try {
      const file = await Filesystem.readFile({
        path: toFileName(key),
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      const text = typeof file.data === 'string' ? file.data : '';
      if (text) {
        try {
          localStorage.setItem(key, text);
        } catch {
          // ignore
        }
        return JSON.parse(text) as T;
      }
    } catch {
      // file not created yet — fall through
    }
  }

  try {
    const fromLs = localStorage.getItem(key);
    if (fromLs) return JSON.parse(fromLs) as T;
  } catch {
    // ignore
  }

  const fromOpfs = await opfsGet(key);
  if (fromOpfs) {
    try {
      localStorage.setItem(key, fromOpfs);
    } catch {
      // ignore quota error
    }
    try {
      return JSON.parse(fromOpfs) as T;
    } catch {
      // ignore
    }
  }

  const fromIdb = await idbGet(key);
  if (fromIdb) {
    try {
      localStorage.setItem(key, fromIdb);
    } catch {
      // ignore
    }
    try {
      return JSON.parse(fromIdb) as T;
    } catch {
      // ignore
    }
  }

  return null;
}

export async function removePersistedKey(key: string): Promise<void> {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }

  if (isNativeApp()) {
    try {
      await Filesystem.deleteFile({
        path: toFileName(key),
        directory: Directory.Data,
      });
      await Preferences.remove({ key: `${key}_updated_at` });
    } catch {
      // ignore
    }
  }

  await Promise.all([opfsRemove(key), idbRemove(key)]);
}

/**
 * ล้างข้อมูลบัญชีและข้อมูลแอปทั้งหมดในเครื่อง (รองรับ Apple App Store Guideline 5.1.1(v) Account Deletion)
 */
export async function clearAllLocalAppData(): Promise<void> {
  const keysToClear = [
    'refv_stock_boothbook_db_v2',
    'boothbook_active_user_v1',
    'boothbook_logged_out_v1',
    'boothbook_local_updated_at_v1',
    'boothbook_cloud_synced_at_v1',
    'boothbook_google_oauth_token',
    'boothbook_day_quota_v1',
    'boothbook_theme_v1',
    'boothbook_custom_palette_css_v1',
    'boothbook_offline_sync_queue_v1',
  ];
  await Promise.all(keysToClear.map((k) => removePersistedKey(k)));
  try {
    localStorage.clear();
  } catch {
    // ignore
  }
}
