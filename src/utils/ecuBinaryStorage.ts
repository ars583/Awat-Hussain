import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../firebase';

export const MAX_ECU_BINARY_BYTES = 16 * 1024 * 1024;
export const MAX_CHUNK_BASE64_CHARS = 440_000;
export const MAX_LIVE_BINARY_CHUNKS = 100;

export type BinaryCompressionMode = 'gzip' | 'raw' | 'none';

export interface PreparedBinaryPayload {
  sha256Hex: string;
  rawSizeBytes: number;
  compressedSizeBytes: number;
  compression: BinaryCompressionMode;
  chunks: string[];
}

export interface BinaryTransferProgress {
  phase: 'hashing' | 'compressing' | 'uploading' | 'downloading' | 'decompressing' | 'verifying';
  done: number;
  total: number;
  label: string;
}

const DB_NAME = 'atuner_ecu_binary_cache_v1';
const DB_STORE = 'binaries';
const STOCK_BASELINE_STORE = 'stock_baselines';
const IMMUTABLE_BACKUP_STORE = 'immutable_backups';
const DB_VERSION = 3;
const MEMORY_FALLBACK_CACHE = new Map<string, Uint8Array>();

export interface StockBaselineRecord {
  sha256Hex: string;
  ecuId: string;
  softwareVersion: string;
  fileName: string;
  fileSizeBytes: number;
  bytes: Uint8Array;
  savedAtMs: number;
}

export interface StoredBackupOperationEntry {
  timestampMs: number;
  operation: string;
  ecuId: string;
  originalSha256Hex: string;
  resultingSha256Hex?: string;
  note: string;
}

export interface StoredImmutableBackupRecord {
  backupId: string;
  ecuId: string;
  fileName: string;
  softwareVersion: string;
  fileSizeBytes: number;
  originalSha256Hex: string;
  bytes: Uint8Array;
  createdAtMs: number;
  lockedImmutable: true;
  operations: StoredBackupOperationEntry[];
}

const MEMORY_BASELINE_CACHE = new Map<string, StockBaselineRecord>();
const MEMORY_IMMUTABLE_BACKUPS = new Map<string, StoredImmutableBackupRecord>();

function toArrayBufferSlice(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Pure-JS SHA-256 fallback used only if SubtleCrypto is unavailable in a restricted context.
 */
function sha256FallbackHex(data: Uint8Array): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const bitLenHi = Math.floor((data.length * 8) / 0x100000000);
  const bitLenLo = (data.length * 8) >>> 0;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi, false);
  dv.setUint32(paddedLen - 4, bitLenLo, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = dv.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', toArrayBufferSlice(bytes));
      const view = new Uint8Array(digest);
      let hex = '';
      for (let i = 0; i < view.length; i++) {
        hex += view[i].toString(16).padStart(2, '0');
      }
      return hex;
    } catch {
      // Fallback below
    }
  }
  return sha256FallbackHex(bytes);
}

export function uint8ToBase64(bytes: Uint8Array): string {
  const sliceSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += sliceSize) {
    const sub = bytes.subarray(i, Math.min(i + sliceSize, bytes.length));
    parts.push(String.fromCharCode(...sub));
  }
  return btoa(parts.join(''));
}

export function base64ToUint8(b64: string): Uint8Array {
  const binStr = atob(b64);
  const out = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    out[i] = binStr.charCodeAt(i);
  }
  return out;
}

async function readStreamToUint8(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function compressEcuBinary(
  bytes: Uint8Array
): Promise<{ compressedBytes: Uint8Array; compression: 'gzip' | 'raw' }> {
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('gzip');
      const writer = cs.writable.getWriter();
      const writePromise = writer
        .write(toArrayBufferSlice(bytes))
        .then(() => writer.close());
      const [compressedBytes] = await Promise.all([
        readStreamToUint8(cs.readable),
        writePromise,
      ]);
      if (compressedBytes.byteLength > 0 && compressedBytes.byteLength < bytes.byteLength) {
        return { compressedBytes, compression: 'gzip' };
      }
    } catch {
      // Fall back to raw if browser lacks gzip CompressionStream
    }
  }
  return { compressedBytes: bytes, compression: 'raw' };
}

export async function decompressEcuBinary(
  compressedBytes: Uint8Array,
  compression: BinaryCompressionMode
): Promise<Uint8Array> {
  if (compression !== 'gzip') {
    return compressedBytes;
  }
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress gzip ECU payloads.');
  }
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const writePromise = writer
    .write(toArrayBufferSlice(compressedBytes))
    .then(() => writer.close());
  const [raw] = await Promise.all([
    readStreamToUint8(ds.readable),
    writePromise,
  ]);
  return raw;
}

export async function prepareUploadBinaryPayload(
  bytes: Uint8Array,
  onProgress?: (progress: BinaryTransferProgress) => void
): Promise<PreparedBinaryPayload> {
  if (bytes.byteLength < 64) {
    throw new Error('ECU binary file is too small (minimum 64 bytes).');
  }
  if (bytes.byteLength > MAX_ECU_BINARY_BYTES) {
    throw new Error('ECU binary exceeds the 16 MB maximum flash limit.');
  }

  onProgress?.({
    phase: 'hashing',
    done: 0,
    total: 1,
    label: 'Computing SHA-256 fingerprint...',
  });
  const sha256Hex = await computeSha256Hex(bytes);

  onProgress?.({
    phase: 'compressing',
    done: 0,
    total: 1,
    label: 'Compressing ECU binary...',
  });
  const { compressedBytes, compression } = await compressEcuBinary(bytes);
  const fullB64 = uint8ToBase64(compressedBytes);

  const chunks: string[] = [];
  for (let i = 0; i < fullB64.length; i += MAX_CHUNK_BASE64_CHARS) {
    chunks.push(fullB64.slice(i, i + MAX_CHUNK_BASE64_CHARS));
  }

  if (chunks.length === 0 || chunks.length > MAX_LIVE_BINARY_CHUNKS) {
    throw new Error(
      `Compressed binary requires ${chunks.length} chunks (max ${MAX_LIVE_BINARY_CHUNKS}).`
    );
  }

  return {
    sha256Hex,
    rawSizeBytes: bytes.byteLength,
    compressedSizeBytes: compressedBytes.byteLength,
    compression,
    chunks,
  };
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(DB_STORE)) {
          database.createObjectStore(DB_STORE, { keyPath: 'sha256Hex' });
        }
        if (!database.objectStoreNames.contains(STOCK_BASELINE_STORE)) {
          const baselineStore = database.createObjectStore(STOCK_BASELINE_STORE, {
            keyPath: 'sha256Hex',
          });
          baselineStore.createIndex('by_ecuId', 'ecuId', { unique: false });
          baselineStore.createIndex('by_fileSizeBytes', 'fileSizeBytes', { unique: false });
        }
        if (!database.objectStoreNames.contains(IMMUTABLE_BACKUP_STORE)) {
          const backupStore = database.createObjectStore(IMMUTABLE_BACKUP_STORE, {
            keyPath: 'originalSha256Hex',
          });
          backupStore.createIndex('by_ecuId', 'ecuId', { unique: false });
          backupStore.createIndex('by_createdAtMs', 'createdAtMs', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const MEMORY_CACHED_RECORDS = new Map<
  string,
  { sha256Hex: string; fileName: string; ecuId: string; fileSizeBytes: number; savedAtMs: number }
>();

export async function getCachedBinary(sha256Hex: string): Promise<Uint8Array | null> {
  const key = sha256Hex.trim().toLowerCase();
  if (!key) return null;

  const mem = MEMORY_FALLBACK_CACHE.get(key);
  if (mem) return mem;

  const idb = await openCacheDb();
  if (!idb) return null;

  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(DB_STORE, 'readonly');
      const store = tx.objectStore(DB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as
          | { bytes?: ArrayBuffer; fileName?: string; ecuId?: string; savedAtMs?: number }
          | undefined;
        if (rec?.bytes instanceof ArrayBuffer) {
          const view = new Uint8Array(rec.bytes);
          MEMORY_FALLBACK_CACHE.set(key, view);
          MEMORY_CACHED_RECORDS.set(key, {
            sha256Hex: key,
            fileName: rec.fileName ?? '',
            ecuId: rec.ecuId ?? '',
            fileSizeBytes: view.byteLength,
            savedAtMs: rec.savedAtMs ?? Date.now(),
          });
          resolve(view);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putCachedBinary(
  sha256Hex: string,
  bytes: Uint8Array,
  meta?: { fileName?: string; ecuId?: string }
): Promise<void> {
  const key = sha256Hex.trim().toLowerCase();
  if (!key) return;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const now = Date.now();
  MEMORY_FALLBACK_CACHE.set(key, copy);
  MEMORY_CACHED_RECORDS.set(key, {
    sha256Hex: key,
    fileName: (meta?.fileName ?? '').trim(),
    ecuId: (meta?.ecuId ?? '').trim(),
    fileSizeBytes: copy.byteLength,
    savedAtMs: now,
  });

  const idb = await openCacheDb();
  if (!idb) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(DB_STORE, 'readwrite');
      const store = tx.objectStore(DB_STORE);
      store.put({
        sha256Hex: key,
        bytes: copy.buffer,
        fileName: meta?.fileName ?? '',
        ecuId: meta?.ecuId ?? '',
        savedAtMs: now,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function findStoredBinaryForProject(params: {
  ecuId: string;
  fileName?: string;
  fileSizeBytes?: number;
  preferredSha256?: string;
}): Promise<{ bytes: Uint8Array; sha256Hex: string; fileName: string; ecuId: string } | null> {
  const cleanPref = params.preferredSha256?.trim().toLowerCase() ?? '';
  if (cleanPref.length === 64) {
    const exact = await getCachedBinary(cleanPref);
    if (exact) {
      const meta = MEMORY_CACHED_RECORDS.get(cleanPref);
      return {
        bytes: exact,
        sha256Hex: cleanPref,
        fileName: meta?.fileName || params.fileName || '',
        ecuId: meta?.ecuId || params.ecuId,
      };
    }
    const exactBkp = await getImmutableBackupByHash(cleanPref);
    if (exactBkp) {
      return {
        bytes: exactBkp.bytes,
        sha256Hex: exactBkp.originalSha256Hex,
        fileName: exactBkp.fileName,
        ecuId: exactBkp.ecuId,
      };
    }
  }

  const targetEcu = params.ecuId.trim().toUpperCase();
  const targetFile = (params.fileName ?? '').trim().toLowerCase();
  const targetSize = params.fileSizeBytes ?? 0;

  interface CandidateEntry {
    bytes: Uint8Array;
    sha256Hex: string;
    fileName: string;
    ecuId: string;
    savedAtMs: number;
    score: number;
  }
  const candidates: CandidateEntry[] = [];

  const scoreCandidate = (ecuId: string, fileName: string, size: number): number => {
    let score = 0;
    const e = ecuId.trim().toUpperCase();
    const f = fileName.trim().toLowerCase();
    if (targetFile && f && f === targetFile) score += 100;
    if (targetEcu && e === targetEcu) score += 40;
    if (targetSize > 0 && size === targetSize) score += 20;
    return score;
  };

  for (const [sha, meta] of MEMORY_CACHED_RECORDS.entries()) {
    const bytes = MEMORY_FALLBACK_CACHE.get(sha);
    if (!bytes) continue;
    const score = scoreCandidate(meta.ecuId, meta.fileName, bytes.byteLength);
    if (score >= 40) {
      candidates.push({
        bytes,
        sha256Hex: sha,
        fileName: meta.fileName,
        ecuId: meta.ecuId,
        savedAtMs: meta.savedAtMs,
        score,
      });
    }
  }

  const idb = await openCacheDb();
  if (idb) {
    await new Promise<void>((resolve) => {
      try {
        const tx = idb.transaction(DB_STORE, 'readonly');
        const store = tx.objectStore(DB_STORE);
        const req = store.getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? req.result : [];
          for (const row of rows as Array<{
            sha256Hex?: string;
            fileName?: string;
            ecuId?: string;
            savedAtMs?: number;
            bytes?: ArrayBuffer;
          }>) {
            if (!row?.sha256Hex || !(row.bytes instanceof ArrayBuffer)) continue;
            const bytes = new Uint8Array(row.bytes);
            const score = scoreCandidate(row.ecuId ?? '', row.fileName ?? '', bytes.byteLength);
            if (score >= 40) {
              candidates.push({
                bytes,
                sha256Hex: row.sha256Hex,
                fileName: row.fileName ?? '',
                ecuId: row.ecuId ?? '',
                savedAtMs: row.savedAtMs ?? 0,
                score,
              });
            }
          }
          resolve();
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  const backups = await listImmutableBackups().catch(() => []);
  for (const bkp of backups) {
    const score = scoreCandidate(bkp.ecuId, bkp.fileName, bkp.fileSizeBytes);
    if (score >= 40) {
      candidates.push({
        bytes: bkp.bytes,
        sha256Hex: bkp.originalSha256Hex,
        fileName: bkp.fileName,
        ecuId: bkp.ecuId,
        savedAtMs: bkp.createdAtMs,
        score: score - 1, // Slightly prefer latest modified cached binary on equal match
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.savedAtMs - a.savedAtMs;
  });
  const best = candidates[0];
  return {
    bytes: best.bytes,
    sha256Hex: best.sha256Hex,
    fileName: best.fileName,
    ecuId: best.ecuId,
  };
}

function scoreBinarySimilarity(a: Uint8Array, b: Uint8Array): number {
  if (a.byteLength !== b.byteLength || a.byteLength === 0) return 0;
  const len = a.byteLength;
  const windowSize = 64;
  if (len <= 16_384) {
    let same = 0;
    for (let i = 0; i < len; i++) {
      if (a[i] === b[i]) same++;
    }
    return same / len;
  }

  const numWindows = 256;
  const stride = Math.max(windowSize, Math.floor((len - windowSize) / numWindows));
  let sampled = 0;
  let matched = 0;
  for (let start = 0; start + windowSize <= len && sampled < 256 * windowSize; start += stride) {
    for (let j = 0; j < windowSize; j++) {
      sampled++;
      if (a[start + j] === b[start + j]) matched++;
    }
  }
  return sampled > 0 ? matched / sampled : 0;
}

export async function putStockBaselineBinary(params: {
  sha256Hex: string;
  ecuId: string;
  softwareVersion?: string;
  fileName?: string;
  bytes: Uint8Array;
}): Promise<void> {
  const key = params.sha256Hex.trim().toLowerCase();
  if (!key || params.bytes.byteLength < 64) return;
  const copy = new Uint8Array(params.bytes.byteLength);
  copy.set(params.bytes);

  const record: StockBaselineRecord = {
    sha256Hex: key,
    ecuId: params.ecuId.trim(),
    softwareVersion: (params.softwareVersion ?? '').trim(),
    fileName: (params.fileName ?? '').trim(),
    fileSizeBytes: copy.byteLength,
    bytes: copy,
    savedAtMs: Date.now(),
  };

  // Cap memory baseline vault at 24 entries to keep RAM bounded
  if (!MEMORY_BASELINE_CACHE.has(key) && MEMORY_BASELINE_CACHE.size >= 24) {
    const oldestKey = MEMORY_BASELINE_CACHE.keys().next().value;
    if (oldestKey) MEMORY_BASELINE_CACHE.delete(oldestKey);
  }
  MEMORY_BASELINE_CACHE.set(key, record);

  const idb = await openCacheDb();
  if (!idb) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STOCK_BASELINE_STORE, 'readwrite');
      const store = tx.objectStore(STOCK_BASELINE_STORE);
      store.put({
        sha256Hex: record.sha256Hex,
        ecuId: record.ecuId,
        softwareVersion: record.softwareVersion,
        fileName: record.fileName,
        fileSizeBytes: record.fileSizeBytes,
        bytes: copy.buffer,
        savedAtMs: record.savedAtMs,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function findBestStockBaseline(
  ecuId: string,
  fileSizeBytes: number,
  uploadedBytes: Uint8Array,
  uploadedSha256Hex?: string
): Promise<StockBaselineRecord | null> {
  if (!uploadedBytes || uploadedBytes.byteLength < 64) return null;
  const cleanHash = uploadedSha256Hex?.trim().toLowerCase() ?? '';
  const targetEcuUpper = ecuId.trim().toUpperCase();

  const candidates = new Map<string, StockBaselineRecord>();
  for (const [k, rec] of MEMORY_BASELINE_CACHE.entries()) {
    if (rec.fileSizeBytes === fileSizeBytes) {
      candidates.set(k, rec);
    }
  }

  const idb = await openCacheDb();
  if (idb) {
    await new Promise<void>((resolve) => {
      try {
        const tx = idb.transaction(STOCK_BASELINE_STORE, 'readonly');
        const store = tx.objectStore(STOCK_BASELINE_STORE);
        const index = store.index('by_fileSizeBytes');
        const req = index.getAll(IDBKeyRange.only(fileSizeBytes));
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? req.result : [];
          for (const row of rows as Array<{
            sha256Hex?: string;
            ecuId?: string;
            softwareVersion?: string;
            fileName?: string;
            fileSizeBytes?: number;
            bytes?: ArrayBuffer;
            savedAtMs?: number;
          }>) {
            if (!row?.sha256Hex || !(row.bytes instanceof ArrayBuffer)) continue;
            const rec: StockBaselineRecord = {
              sha256Hex: row.sha256Hex,
              ecuId: row.ecuId ?? '',
              softwareVersion: row.softwareVersion ?? '',
              fileName: row.fileName ?? '',
              fileSizeBytes: row.fileSizeBytes ?? row.bytes.byteLength,
              bytes: new Uint8Array(row.bytes),
              savedAtMs: row.savedAtMs ?? 0,
            };
            candidates.set(rec.sha256Hex, rec);
            if (MEMORY_BASELINE_CACHE.size < 24) {
              MEMORY_BASELINE_CACHE.set(rec.sha256Hex, rec);
            }
          }
          resolve();
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  if (candidates.size === 0) return null;

  if (cleanHash && candidates.has(cleanHash)) {
    return candidates.get(cleanHash) ?? null;
  }

  let best: StockBaselineRecord | null = null;
  let bestScore = 0;

  for (const rec of candidates.values()) {
    const sim = scoreBinarySimilarity(uploadedBytes, rec.bytes);
    if (sim < 0.85) continue;
    const ecuBonus = rec.ecuId.toUpperCase() === targetEcuUpper ? 0.05 : 0;
    const weighted = sim + ecuBonus;
    if (weighted > bestScore) {
      bestScore = weighted;
      best = rec;
    }
  }

  return best;
}

export function clearMemoryBaselineCache(): void {
  MEMORY_BASELINE_CACHE.clear();
}

export async function putImmutableBackupRecord(
  record: StoredImmutableBackupRecord
): Promise<StoredImmutableBackupRecord> {
  const hashKey = record.originalSha256Hex.trim().toLowerCase();
  const existingMem = MEMORY_IMMUTABLE_BACKUPS.get(hashKey);
  if (existingMem) {
    // Write-once immutability: NEVER overwrite locked original bytes or hash
    return existingMem;
  }

  const bytesCopy = new Uint8Array(record.bytes.byteLength);
  bytesCopy.set(record.bytes);
  const frozen: StoredImmutableBackupRecord = {
    ...record,
    originalSha256Hex: hashKey,
    bytes: bytesCopy,
    lockedImmutable: true,
    operations: [...record.operations],
  };

  MEMORY_IMMUTABLE_BACKUPS.set(hashKey, frozen);

  const idb = await openCacheDb();
  if (!idb) return frozen;

  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(IMMUTABLE_BACKUP_STORE, 'readwrite');
      const store = tx.objectStore(IMMUTABLE_BACKUP_STORE);
      const getReq = store.get(hashKey);
      getReq.onsuccess = () => {
        if (!getReq.result) {
          store.put({
            backupId: frozen.backupId,
            ecuId: frozen.ecuId,
            fileName: frozen.fileName,
            softwareVersion: frozen.softwareVersion,
            fileSizeBytes: frozen.fileSizeBytes,
            originalSha256Hex: hashKey,
            bytes: bytesCopy.buffer,
            createdAtMs: frozen.createdAtMs,
            lockedImmutable: true,
            operations: frozen.operations,
          });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  return frozen;
}

export async function getImmutableBackupByHash(
  originalSha256Hex: string
): Promise<StoredImmutableBackupRecord | null> {
  const hashKey = originalSha256Hex.trim().toLowerCase();
  if (!hashKey) return null;
  const mem = MEMORY_IMMUTABLE_BACKUPS.get(hashKey);
  if (mem) return mem;

  const idb = await openCacheDb();
  if (!idb) return null;

  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IMMUTABLE_BACKUP_STORE, 'readonly');
      const store = tx.objectStore(IMMUTABLE_BACKUP_STORE);
      const req = store.get(hashKey);
      req.onsuccess = () => {
        const row = req.result as {
          backupId?: string;
          ecuId?: string;
          fileName?: string;
          softwareVersion?: string;
          fileSizeBytes?: number;
          originalSha256Hex?: string;
          bytes?: ArrayBuffer;
          createdAtMs?: number;
          operations?: StoredBackupOperationEntry[];
        } | undefined;
        if (row?.originalSha256Hex && row.bytes instanceof ArrayBuffer) {
          const rec: StoredImmutableBackupRecord = {
            backupId: row.backupId ?? `bkp_${hashKey.slice(0, 12)}`,
            ecuId: row.ecuId ?? 'UNKNOWN_ECU',
            fileName: row.fileName ?? 'original.bin',
            softwareVersion: row.softwareVersion ?? '',
            fileSizeBytes: row.fileSizeBytes ?? row.bytes.byteLength,
            originalSha256Hex: row.originalSha256Hex,
            bytes: new Uint8Array(row.bytes),
            createdAtMs: row.createdAtMs ?? Date.now(),
            lockedImmutable: true,
            operations: Array.isArray(row.operations) ? row.operations : [],
          };
          MEMORY_IMMUTABLE_BACKUPS.set(hashKey, rec);
          resolve(rec);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function listImmutableBackups(): Promise<StoredImmutableBackupRecord[]> {
  const map = new Map<string, StoredImmutableBackupRecord>(MEMORY_IMMUTABLE_BACKUPS);
  const idb = await openCacheDb();
  if (idb) {
    await new Promise<void>((resolve) => {
      try {
        const tx = idb.transaction(IMMUTABLE_BACKUP_STORE, 'readonly');
        const store = tx.objectStore(IMMUTABLE_BACKUP_STORE);
        const req = store.getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? req.result : [];
          for (const row of rows as Array<{
            backupId?: string;
            ecuId?: string;
            fileName?: string;
            softwareVersion?: string;
            fileSizeBytes?: number;
            originalSha256Hex?: string;
            bytes?: ArrayBuffer;
            createdAtMs?: number;
            operations?: StoredBackupOperationEntry[];
          }>) {
            if (!row?.originalSha256Hex || !(row.bytes instanceof ArrayBuffer)) continue;
            const rec: StoredImmutableBackupRecord = {
              backupId: row.backupId ?? `bkp_${row.originalSha256Hex.slice(0, 12)}`,
              ecuId: row.ecuId ?? 'UNKNOWN_ECU',
              fileName: row.fileName ?? 'original.bin',
              softwareVersion: row.softwareVersion ?? '',
              fileSizeBytes: row.fileSizeBytes ?? row.bytes.byteLength,
              originalSha256Hex: row.originalSha256Hex,
              bytes: new Uint8Array(row.bytes),
              createdAtMs: row.createdAtMs ?? Date.now(),
              lockedImmutable: true,
              operations: Array.isArray(row.operations) ? row.operations : [],
            };
            map.set(rec.originalSha256Hex, rec);
            MEMORY_IMMUTABLE_BACKUPS.set(rec.originalSha256Hex, rec);
          }
          resolve();
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  return Array.from(map.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export async function appendImmutableBackupOperation(
  originalSha256Hex: string,
  entry: StoredBackupOperationEntry
): Promise<StoredImmutableBackupRecord | null> {
  const existing = await getImmutableBackupByHash(originalSha256Hex);
  if (!existing) return null;

  const updated: StoredImmutableBackupRecord = {
    ...existing,
    operations: [...existing.operations, entry].slice(-100),
  };
  MEMORY_IMMUTABLE_BACKUPS.set(existing.originalSha256Hex, updated);

  const idb = await openCacheDb();
  if (idb) {
    await new Promise<void>((resolve) => {
      try {
        const tx = idb.transaction(IMMUTABLE_BACKUP_STORE, 'readwrite');
        const store = tx.objectStore(IMMUTABLE_BACKUP_STORE);
        const bytesCopy = new Uint8Array(existing.bytes.byteLength);
        bytesCopy.set(existing.bytes);
        store.put({
          backupId: updated.backupId,
          ecuId: updated.ecuId,
          fileName: updated.fileName,
          softwareVersion: updated.softwareVersion,
          fileSizeBytes: updated.fileSizeBytes,
          originalSha256Hex: updated.originalSha256Hex,
          bytes: bytesCopy.buffer,
          createdAtMs: updated.createdAtMs,
          lockedImmutable: true,
          operations: updated.operations,
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  return updated;
}

export function clearMemoryImmutableBackups(): void {
  MEMORY_IMMUTABLE_BACKUPS.clear();
}

export async function deleteLiveEcuBinaryChunks(docId: string): Promise<void> {
  const chunksColPath = `live_ecus/${docId}/chunks`;
  try {
    const snap = await getDocs(collection(db, 'live_ecus', docId, 'chunks'));
    if (snap.empty) return;
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 250) {
      const batch = writeBatch(db);
      for (const d of docs.slice(i, i + 250)) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, chunksColPath);
  }
}

export interface UploadLiveBinaryChunkOptions {
  /** Skip deleting existing chunks first (required for non-admin write-once auto-archives). */
  skipDeleteFirst?: boolean;
  /** Chunk document IDs that already exist and should not be re-written on resume. */
  existingChunkIds?: ReadonlySet<string>;
}

export async function uploadLiveEcuBinaryChunks(
  docId: string,
  prepared: PreparedBinaryPayload,
  onProgress?: (progress: BinaryTransferProgress) => void,
  options?: UploadLiveBinaryChunkOptions
): Promise<void> {
  // Clean up any stale chunks from an earlier revision of this docId (admin-only revisions)
  if (!options?.skipDeleteFirst) {
    await deleteLiveEcuBinaryChunks(docId);
  }

  const total = prepared.chunks.length;
  const BATCH_CHUNK_COUNT = 8; // <= 3.6 MB per batch request (well under 10 MB Firestore RPC limit)
  const chunksColPath = `live_ecus/${docId}/chunks`;
  const existingChunkIds = options?.existingChunkIds;

  let uploaded = 0;
  for (let start = 0; start < total; start += BATCH_CHUNK_COUNT) {
    const sliceEnd = Math.min(start + BATCH_CHUNK_COUNT, total);
    const batch = writeBatch(db);
    let batchCount = 0;
    for (let idx = start; idx < sliceEnd; idx++) {
      const chunkId = `chunk_${String(idx).padStart(3, '0')}`;
      if (existingChunkIds?.has(chunkId)) continue;
      batch.set(doc(db, 'live_ecus', docId, 'chunks', chunkId), {
        docId,
        index: idx,
        totalChunks: total,
        data: prepared.chunks[idx],
        sha256Hex: prepared.sha256Hex,
        visibility: 'verified_users',
        createdAt: serverTimestamp(),
      });
      batchCount++;
    }
    if (batchCount > 0) {
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, chunksColPath);
      }
    }
    uploaded = sliceEnd;
    onProgress?.({
      phase: 'uploading',
      done: uploaded,
      total,
      label: `Uploading cloud chunk ${uploaded} of ${total}...`,
    });
  }
}

export interface ArchiveOriginalBinaryParams {
  bytes: Uint8Array;
  sha256Hex: string;
  uploaderUid: string;
  ecu: {
    id: string;
    displayName: string;
    brandId: string;
    fuelType: 'PETROL' | 'DIESEL';
    manufacturer?: string;
    partNumber?: string;
    mcu?: string;
    softwareVersion: string;
    vehicleLabel: string;
    engineLabel: string;
  };
  fileName: string;
  softwareVersion?: string;
  partNumber?: string;
  mcu?: string;
  vehicleLabel?: string;
  engineLabel?: string;
  readTool?: string;
  notes?: string;
}

export type ArchiveOriginalBinaryResult = {
  status:
    | 'archived'
    | 'already_exists'
    | 'skipped_in_progress'
    | 'skipped_invalid';
  docId?: string;
};

const IN_FLIGHT_ORIGINAL_ARCHIVES = new Set<string>();

function boundedText(value: string | undefined, fallback: string, maxLen: number): string {
  const cleaned = (value ?? '').trim();
  const text = cleaned.length > 0 ? cleaned : fallback;
  return text.slice(0, maxLen);
}

/**
 * Automatically archives a clean, verified original (stock) ECU binary into the shared
 * `/live_ecus/orig-<sha24>` library slot so every approved user and Admin sees it under
 * its matching Brand / ECU / SW / HW entry in Original Files.
 *
 * Security model:
 * - Deterministic SHA-256 doc ID prevents duplicates and never overwrites another file.
 * - Uses `assignmentMode: 'variant'` so Admin's `'official'` assignment is never hijacked.
 * - Write-once for non-admin approved users; zero PII stored (only `uploadedByUid`).
 */
export async function archiveOriginalBinaryToLibrary(
  params: ArchiveOriginalBinaryParams
): Promise<ArchiveOriginalBinaryResult> {
  const { bytes, ecu, uploaderUid } = params;
  const cleanSha = params.sha256Hex.trim().toLowerCase();
  const cleanUid = uploaderUid.trim();

  if (
    bytes.byteLength < 64 ||
    bytes.byteLength > MAX_ECU_BINARY_BYTES ||
    !/^[a-f0-9]{64}$/.test(cleanSha) ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid) ||
    !ecu.id ||
    ecu.id === 'UNKNOWN_ECU'
  ) {
    return { status: 'skipped_invalid' };
  }

  const docId = `orig-${cleanSha.slice(0, 24)}`;
  if (IN_FLIGHT_ORIGINAL_ARCHIVES.has(docId)) {
    return { status: 'skipped_in_progress', docId };
  }

  IN_FLIGHT_ORIGINAL_ARCHIVES.add(docId);
  try {
    const docRef = doc(db, 'live_ecus', docId);
    const existingSnap = await getDoc(docRef);

    let needsCreate = true;
    const existingChunkIds = new Set<string>();

    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (existingData.hasBinaryPayload === true) {
        return { status: 'already_exists', docId };
      }
      if (existingData.uploadedByUid !== cleanUid) {
        return { status: 'skipped_in_progress', docId };
      }
      needsCreate = false;
      // Resume an interrupted upload from the same user without rewriting existing immutable chunks
      const existingChunksSnap = await getDocs(
        query(
          collection(db, 'live_ecus', docId, 'chunks'),
          where('docId', '==', docId),
          where('visibility', '==', 'verified_users')
        )
      );
      for (const chunkDoc of existingChunksSnap.docs) {
        existingChunkIds.add(chunkDoc.id);
      }
    }

    const prepared = await prepareUploadBinaryPayload(bytes);
    if (prepared.sha256Hex.toLowerCase() !== cleanSha) {
      return { status: 'skipped_invalid', docId };
    }

    if (needsCreate) {
      const safeEcuId = boundedText(ecu.id, 'ECU', 64);
      const safeDisplayName = boundedText(ecu.displayName, safeEcuId, 80);
      const safeSw = boundedText(params.softwareVersion || ecu.softwareVersion, 'ORIGINAL', 120);
      const safePart = boundedText(params.partNumber || ecu.partNumber, safeSw, 120);
      const safeMcu = boundedText(params.mcu || ecu.mcu, 'OEM MCU', 80);
      const safeVehicle = boundedText(params.vehicleLabel || ecu.vehicleLabel, safeDisplayName, 160);
      const safeEngine = boundedText(params.engineLabel || ecu.engineLabel, ecu.fuelType, 160);
      const safeFileName = boundedText(params.fileName, 'original.bin', 160);
      const safeManufacturer = boundedText(ecu.manufacturer, 'OEM', 64);
      const safeBrandId = boundedText(ecu.brandId, 'other', 32);
      const safeReadTool = boundedText(params.readTool, 'Workshop Upload', 80);
      const safeNotes = boundedText(
        params.notes,
        'Auto-archived verified original stock binary.',
        300
      );

      await setDoc(docRef, {
        docId,
        ecuId: safeEcuId,
        targetEcuId: safeEcuId,
        assignmentMode: 'variant',
        displayName: safeDisplayName,
        brandId: safeBrandId,
        fuelType: ecu.fuelType,
        manufacturer: safeManufacturer,
        partNumber: safePart,
        mcu: safeMcu,
        softwareVersion: safeSw,
        vehicleLabel: safeVehicle,
        engineLabel: safeEngine,
        fileName: safeFileName,
        fileSizeBytes: bytes.byteLength,
        hasBinaryPayload: false,
        sha256Hex: cleanSha,
        compression: prepared.compression,
        compressedSizeBytes: prepared.compressedSizeBytes,
        chunkCount: 0,
        readTool: safeReadTool,
        notes: safeNotes,
        uploadedByUid: cleanUid,
        visibility: 'verified_users',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await uploadLiveEcuBinaryChunks(docId, prepared, undefined, {
      skipDeleteFirst: true,
      existingChunkIds,
    });

    await updateDoc(docRef, {
      hasBinaryPayload: true,
      chunkCount: prepared.chunks.length,
      updatedAt: serverTimestamp(),
    });

    return { status: 'archived', docId };
  } finally {
    IN_FLIGHT_ORIGINAL_ARCHIVES.delete(docId);
  }
}

export async function fetchLiveEcuBinaryBytes(params: {
  docId: string;
  sha256Hex: string;
  compression: BinaryCompressionMode;
  fileName?: string;
  ecuId?: string;
  onProgress?: (progress: BinaryTransferProgress) => void;
}): Promise<Uint8Array> {
  const { docId, sha256Hex, compression, fileName, ecuId, onProgress } = params;
  const cleanHash = sha256Hex.trim().toLowerCase();

  if (cleanHash.length === 64) {
    const cached = await getCachedBinary(cleanHash);
    if (cached) {
      return cached;
    }
  }

  onProgress?.({
    phase: 'downloading',
    done: 0,
    total: 1,
    label: 'Downloading verified ECU binary from cloud...',
  });

  const chunksPath = `live_ecus/${docId}/chunks`;
  let snap;
  try {
    snap = await getDocs(
      query(
        collection(db, 'live_ecus', docId, 'chunks'),
        where('docId', '==', docId),
        where('visibility', '==', 'verified_users')
      )
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, chunksPath);
  }

  if (snap.empty) {
    throw new Error('No cloud binary chunks found for this live ECU entry.');
  }

  const parts = snap.docs
    .map((d) => {
      const data = d.data();
      return {
        index: Number(data.index ?? -1),
        totalChunks: Number(data.totalChunks ?? 0),
        data: String(data.data ?? ''),
      };
    })
    .sort((a, b) => a.index - b.index);

  const expectedTotal = parts[0]?.totalChunks ?? parts.length;
  if (parts.length !== expectedTotal) {
    throw new Error(
      `Incomplete ECU binary download (${parts.length}/${expectedTotal} chunks received).`
    );
  }
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].index !== i || !parts[i].data) {
      throw new Error(`Corrupt or missing binary chunk #${i}.`);
    }
  }

  onProgress?.({
    phase: 'decompressing',
    done: 1,
    total: 1,
    label: 'Decompressing & verifying SHA-256...',
  });

  const combinedB64 = parts.map((p) => p.data).join('');
  const compressedBytes = base64ToUint8(combinedB64);
  const rawBytes = await decompressEcuBinary(compressedBytes, compression);

  if (cleanHash.length === 64) {
    onProgress?.({
      phase: 'verifying',
      done: 1,
      total: 1,
      label: 'Verifying binary integrity...',
    });
    const actualHash = await computeSha256Hex(rawBytes);
    if (actualHash !== cleanHash) {
      throw new Error('Downloaded ECU binary failed SHA-256 integrity check.');
    }
    await putCachedBinary(cleanHash, rawBytes, { fileName, ecuId });
  }

  return rawBytes;
}
