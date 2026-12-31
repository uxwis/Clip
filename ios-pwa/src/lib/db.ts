import type { NoteRecord } from './notes';

export interface AssetRecord {
  path: string;
  blob: Blob;
  eTag: string;
  itemId: string;
  fetchedAt: number;
}

export type DriveIndexKind = 'note' | 'asset' | 'folder';

export interface DriveIndexEntry {
  itemId: string;
  path: string;
  kind: DriveIndexKind;
}

export interface SyncBatch {
  putNotes: NoteRecord[];
  deleteNotes: string[];
  putIndex: DriveIndexEntry[];
  deleteIndexIds: string[];
  deleteAssets: string[];
}

const DB_NAME = 'clip-reader';
const DB_VERSION = 1;
const STORES = ['notes', 'assets', 'driveIndex', 'kv'] as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB，无法缓存笔记'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('notes')) {
        db.createObjectStore('notes', { keyPath: 'path' });
      }
      if (!db.objectStoreNames.contains('assets')) {
        db.createObjectStore('assets', { keyPath: 'path' });
      }
      if (!db.objectStoreNames.contains('driveIndex')) {
        db.createObjectStore('driveIndex', { keyPath: 'itemId' });
      }
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('打开本地缓存失败'));
    req.onblocked = () => reject(new Error('本地缓存被其他页面占用，请关闭后重试'));
  });
  // 打开失败时允许下次重试
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 请求失败'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 事务失败'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB 事务被中止'));
  });
}

export async function dbGetAllNotes(): Promise<NoteRecord[]> {
  const db = await openDb();
  const tx = db.transaction('notes', 'readonly');
  return requestToPromise(tx.objectStore('notes').getAll() as IDBRequest<NoteRecord[]>);
}

export async function dbApplySyncBatch(batch: SyncBatch): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['notes', 'assets', 'driveIndex'], 'readwrite');
  const notes = tx.objectStore('notes');
  const assets = tx.objectStore('assets');
  const index = tx.objectStore('driveIndex');

  // 先删后写：避免同一轮 delta 中「删除后重建」的路径被误删
  for (const path of batch.deleteNotes) notes.delete(path);
  for (const path of batch.deleteAssets) assets.delete(path);
  for (const id of batch.deleteIndexIds) index.delete(id);
  for (const note of batch.putNotes) notes.put(note);
  for (const entry of batch.putIndex) index.put(entry);

  await txDone(tx);
}

export async function dbGetAsset(path: string): Promise<AssetRecord | undefined> {
  const db = await openDb();
  const tx = db.transaction('assets', 'readonly');
  return requestToPromise(
    tx.objectStore('assets').get(path) as IDBRequest<AssetRecord | undefined>
  );
}

export async function dbPutAsset(record: AssetRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('assets', 'readwrite');
  tx.objectStore('assets').put(record);
  await txDone(tx);
}

export async function dbGetAllIndex(): Promise<DriveIndexEntry[]> {
  const db = await openDb();
  const tx = db.transaction('driveIndex', 'readonly');
  return requestToPromise(
    tx.objectStore('driveIndex').getAll() as IDBRequest<DriveIndexEntry[]>
  );
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  const tx = db.transaction('kv', 'readonly');
  const row = await requestToPromise(
    tx.objectStore('kv').get(key) as IDBRequest<{ key: string; value: T } | undefined>
  );
  return row?.value;
}

export async function kvSet<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put({ key, value });
  await txDone(tx);
}

export async function dbGetNote(path: string): Promise<NoteRecord | undefined> {
  const db = await openDb();
  const tx = db.transaction('notes', 'readonly');
  return requestToPromise(
    tx.objectStore('notes').get(path) as IDBRequest<NoteRecord | undefined>
  );
}

/** 清空笔记、图片与同步游标（保留设置） */
export async function clearLocalData(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([...STORES], 'readwrite');
  for (const name of STORES) tx.objectStore(name).clear();
  await txDone(tx);
}

/** 仅清空图片缓存，下次查看笔记时按需重新下载 */
export async function clearAssetCache(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['assets', 'driveIndex'], 'readwrite');
  tx.objectStore('assets').clear();
  const index = tx.objectStore('driveIndex');
  const all = await requestToPromise(index.getAll() as IDBRequest<DriveIndexEntry[]>);
  for (const entry of all) {
    if (entry.kind === 'asset') index.delete(entry.itemId);
  }
  await txDone(tx);
}
