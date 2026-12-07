/**
 * On-device receipt / invoice storage.
 *
 * Receipt images & PDFs NEVER go to our backend. They are stored in the
 * browser's IndexedDB on the owner's device (works offline, survives reloads
 * and app updates). Optionally they can be mirrored to the owner's own
 * Google Drive (see googleDrive.ts) for cross-device access and backup.
 */

export interface StoredReceipt {
  id: string;
  /** outletId || ownerId — same key the POS store uses for local state */
  workspaceKey: string;
  variableId: string;
  variableName: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  blob: Blob;
  /** Set once the receipt has been backed up to the owner's Google Drive */
  driveFileId?: string;
}

const DB_NAME = 'qubilling_receipts';
const DB_VERSION = 1;
const STORE = 'receipts';
const IDX_WORKSPACE = 'by_workspace';
const IDX_WORKSPACE_VARIABLE = 'by_workspace_variable';

export const MAX_RECEIPT_BYTES = 15 * 1024 * 1024; // 15 MB before compression
export const RECEIPT_ACCEPT = 'image/*,application/pdf';
export const RECEIPTS_CHANGED_EVENT = 'qubilling:receipts-changed';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser does not support on-device storage (IndexedDB).'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex(IDX_WORKSPACE, 'workspaceKey', { unique: false });
        store.createIndex(IDX_WORKSPACE_VARIABLE, ['workspaceKey', 'variableId'], {
          unique: false,
        });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Could not open on-device receipt storage.'));
    };
  });
  return dbPromise;
}

function promisify<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDb();
  const tx = db.transaction(STORE, mode);
  const result = await promisify(fn(tx.objectStore(STORE)));
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  return result;
}

function notifyChanged(workspaceKey: string) {
  try {
    window.dispatchEvent(new CustomEvent(RECEIPTS_CHANGED_EVENT, { detail: { workspaceKey } }));
  } catch {
    // ignore (non-browser env)
  }
}

/** Ask the browser not to evict our storage under disk pressure (best-effort). */
let persistRequested = false;
export async function requestPersistentStorage(): Promise<boolean> {
  if (persistRequested) return true;
  persistRequested = true;
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    // ignore
  }
  return false;
}

export async function getStorageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    if (!navigator.storage?.estimate) return null;
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return { usage, quota };
  } catch {
    return null;
  }
}

/**
 * Downscale large photos (phone cameras produce 4–10 MB JPEGs) so hundreds of
 * receipts fit comfortably on-device. PDFs / unsupported formats pass through.
 */
async function compressImage(file: File): Promise<{ blob: Blob; mimeType: string }> {
  const passthrough = { blob: file as Blob, mimeType: file.type || 'application/octet-stream' };
  if (!file.type.startsWith('image/') || /gif|svg/.test(file.type)) return passthrough;
  if (typeof createImageBitmap !== 'function') return passthrough;

  try {
    const bitmap = await createImageBitmap(file);
    const MAX_DIM = 2000;
    const scale = Math.min(1, MAX_DIM / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return passthrough;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.8)
    );
    if (!blob || blob.size >= file.size) return passthrough;
    return { blob, mimeType: 'image/jpeg' };
  } catch {
    // e.g. HEIC on browsers that can't decode it — keep the original
    return passthrough;
  }
}

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `rcpt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function saveReceiptFile(params: {
  workspaceKey: string;
  variableId: string;
  variableName: string;
  file: File;
}): Promise<StoredReceipt> {
  const { workspaceKey, variableId, variableName, file } = params;
  const isAllowed = file.type.startsWith('image/') || file.type === 'application/pdf';
  if (!isAllowed) throw new Error(`"${file.name}" is not an image or PDF.`);
  if (file.size > MAX_RECEIPT_BYTES) throw new Error(`"${file.name}" is larger than 15 MB.`);

  void requestPersistentStorage();
  const { blob, mimeType } = await compressImage(file);
  const baseName = file.name.replace(/\.[^.]+$/, '') || 'receipt';
  const fileName =
    mimeType === 'image/jpeg' && file.type !== 'image/jpeg' ? `${baseName}.jpg` : file.name;

  const record: StoredReceipt = {
    id: newId(),
    workspaceKey,
    variableId,
    variableName,
    fileName,
    mimeType,
    sizeBytes: blob.size,
    createdAt: new Date().toISOString(),
    blob,
  };
  await withStore('readwrite', (s) => s.put(record));
  notifyChanged(workspaceKey);
  return record;
}

/** Insert/replace a full record (used when pulling a receipt down from Drive). */
export async function putReceipt(record: StoredReceipt): Promise<void> {
  await withStore('readwrite', (s) => s.put(record));
  notifyChanged(record.workspaceKey);
}

export async function markReceiptBackedUp(id: string, driveFileId: string): Promise<void> {
  const existing = await withStore<StoredReceipt | undefined>('readonly', (s) => s.get(id));
  if (!existing) return;
  await withStore('readwrite', (s) => s.put({ ...existing, driveFileId }));
  notifyChanged(existing.workspaceKey);
}

export async function listReceipts(
  workspaceKey: string,
  variableId: string
): Promise<StoredReceipt[]> {
  const rows = await withStore<StoredReceipt[]>('readonly', (s) =>
    s.index(IDX_WORKSPACE_VARIABLE).getAll(IDBKeyRange.only([workspaceKey, variableId]))
  );
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function listAllReceipts(workspaceKey: string): Promise<StoredReceipt[]> {
  return withStore<StoredReceipt[]>('readonly', (s) =>
    s.index(IDX_WORKSPACE).getAll(IDBKeyRange.only(workspaceKey))
  );
}

/** variableId -> receipt count, for badges in the inventory list. */
export async function countReceiptsByVariable(
  workspaceKey: string
): Promise<Record<string, number>> {
  const all = await listAllReceipts(workspaceKey);
  const counts: Record<string, number> = {};
  for (const r of all) counts[r.variableId] = (counts[r.variableId] || 0) + 1;
  return counts;
}

export async function deleteReceipt(id: string, workspaceKey: string): Promise<void> {
  await withStore('readwrite', (s) => s.delete(id));
  notifyChanged(workspaceKey);
}

export async function deleteReceiptsForVariable(
  workspaceKey: string,
  variableId: string
): Promise<void> {
  const rows = await listReceipts(workspaceKey, variableId);
  if (rows.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(STORE, 'readwrite');
  for (const r of rows) tx.objectStore(STORE).delete(r.id);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  notifyChanged(workspaceKey);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
