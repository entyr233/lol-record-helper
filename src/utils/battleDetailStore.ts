import type { BattleDetail } from "../api/types";

export interface PersistedBattleDetailValue {
  battle_detail: BattleDetail;
  openid: string | null;
  source: "wegame";
}

interface PersistedBattleDetailRecord {
  key: string;
  version: number;
  savedAt: number;
  lastAccessedAt: number;
  bytes: number;
  value: PersistedBattleDetailValue;
}

export interface PersistedBattleDetailStats {
  count: number;
  bytes: number;
}

const DB_NAME = "lol_tft_battle_detail_v1";
const DB_VERSION = 1;
const STORE_NAME = "details";
const RECORD_VERSION = 1;
export const PERSISTED_DETAIL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PERSISTED_DETAIL_MAX_ITEMS = 120;
export const PERSISTED_DETAIL_MAX_BYTES = 4 * 1024 * 1024;
const IDB_READ_TIMEOUT_MS = 250;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function getIndexedDb(): IDBFactory | null {
  try {
    const idb = (globalThis as unknown as { indexedDB?: IDBFactory }).indexedDB;
    return idb && typeof idb.open === "function" ? idb : null;
  } catch {
    return null;
  }
}

function estimateBytes(key: string, value: PersistedBattleDetailValue): number {
  try {
    return (key.length + JSON.stringify(value).length) * 2;
  } catch {
    return 0;
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  const idb = getIndexedDb();
  if (!idb) return Promise.resolve(null);
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = idb.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          try { db.close(); } catch { /* ignore */ }
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

function isValidRecord(raw: unknown): raw is PersistedBattleDetailRecord {
  if (!raw || typeof raw !== "object") return false;
  const record = raw as Partial<PersistedBattleDetailRecord>;
  return (
    typeof record.key === "string" &&
    record.version === RECORD_VERSION &&
    typeof record.savedAt === "number" &&
    Number.isFinite(record.savedAt) &&
    typeof record.lastAccessedAt === "number" &&
    Number.isFinite(record.lastAccessedAt) &&
    typeof record.bytes === "number" &&
    record.bytes >= 0 &&
    Boolean(record.value) &&
    record.value?.source === "wegame" &&
    Boolean(record.value?.battle_detail) &&
    typeof record.value?.battle_detail === "object"
  );
}

function readAllRecords(store: IDBObjectStore): Promise<PersistedBattleDetailRecord[]> {
  return new Promise((resolve) => {
    try {
      const req = store.getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

function waitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

export async function readPersistedBattleDetail(key: string): Promise<PersistedBattleDetailValue | null> {
  if (!getIndexedDb()) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      (async (): Promise<PersistedBattleDetailValue | null> => {
        const db = await openDb();
        if (!db) return null;
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const raw = await new Promise<unknown>((resolve) => {
          const req = store.get(key);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        });
        if (!raw) return null;
        const now = Date.now();
        if (!isValidRecord(raw) || now - raw.savedAt >= PERSISTED_DETAIL_TTL_MS) {
          try { store.delete(key); } catch { /* ignore */ }
          return null;
        }
        try {
          store.put({ ...raw, lastAccessedAt: now } satisfies PersistedBattleDetailRecord);
        } catch {
          /* 更新访问时间失败不影响命中返回 */
        }
        return raw.value;
      })(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), IDB_READ_TIMEOUT_MS);
      })
    ]);
    return result;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function writePersistedBattleDetail(key: string, value: PersistedBattleDetailValue): Promise<void> {
  if (value.source !== "wegame" || !getIndexedDb()) return;
  const bytes = estimateBytes(key, value);
  if (bytes <= 0 || bytes > PERSISTED_DETAIL_MAX_BYTES) return;
  try {
    const db = await openDb();
    if (!db) return;
    const now = Date.now();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const existing = await readAllRecords(store);

    const record: PersistedBattleDetailRecord = {
      key,
      version: RECORD_VERSION,
      savedAt: now,
      lastAccessedAt: now,
      bytes,
      value
    };
    store.put(record);

    const validOthers: PersistedBattleDetailRecord[] = [];
    for (const item of existing) {
      if (!isValidRecord(item) || now - item.savedAt >= PERSISTED_DETAIL_TTL_MS) {
        if (item && typeof (item as { key?: unknown }).key === "string" && (item as { key: string }).key !== key) {
          store.delete((item as { key: string }).key);
        }
        continue;
      }
      if (item.key !== key) validOthers.push(item);
    }

    // 保留最近访问的条目，超出条数或字节预算时淘汰最久未访问项。
    validOthers.sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);
    let keptCount = 1;
    let keptBytes = bytes;
    for (const item of validOthers) {
      if (keptCount + 1 <= PERSISTED_DETAIL_MAX_ITEMS && keptBytes + item.bytes <= PERSISTED_DETAIL_MAX_BYTES) {
        keptCount += 1;
        keptBytes += item.bytes;
      } else {
        store.delete(item.key);
      }
    }

    await waitTransaction(tx);
  } catch {
    /* 隐私模式或磁盘配额不足时静默降级为纯内存缓存 */
  }
}

export async function clearPersistedBattleDetails(): Promise<void> {
  if (!getIndexedDb()) return;
  try {
    const db = await openDb();
    if (!db) return;
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).clear();
    await waitTransaction(tx);
  } catch {
    /* ignore */
  }
}

export async function getPersistedBattleDetailStats(): Promise<PersistedBattleDetailStats> {
  if (!getIndexedDb()) return { count: 0, bytes: 0 };
  try {
    const db = await openDb();
    if (!db) return { count: 0, bytes: 0 };
    const now = Date.now();
    const tx = db.transaction(STORE_NAME, "readonly");
    const items = await readAllRecords(tx.objectStore(STORE_NAME));
    let count = 0;
    let bytes = 0;
    for (const item of items) {
      if (!isValidRecord(item) || now - item.savedAt >= PERSISTED_DETAIL_TTL_MS) continue;
      count += 1;
      bytes += item.bytes;
    }
    return { count, bytes };
  } catch {
    return { count: 0, bytes: 0 };
  }
}

/** 仅用于单元测试重置连接缓存。 */
export function __resetBattleDetailStoreForTest(): void {
  dbPromise = null;
}
