import {
  StoredBackupOperationEntry,
  StoredImmutableBackupRecord,
  appendImmutableBackupOperation,
  computeSha256Hex,
  getImmutableBackupByHash,
  listImmutableBackups,
  putImmutableBackupRecord,
} from '../utils/ecuBinaryStorage';
import { BackupOperationLogEntry, ImmutableBackupRecord } from './types';

function toBackupRecord(rec: StoredImmutableBackupRecord): ImmutableBackupRecord {
  return {
    backupId: rec.backupId,
    ecuId: rec.ecuId,
    fileName: rec.fileName,
    softwareVersion: rec.softwareVersion,
    fileSizeBytes: rec.fileSizeBytes,
    originalSha256Hex: rec.originalSha256Hex,
    bytes: rec.bytes,
    createdAtMs: rec.createdAtMs,
    lockedImmutable: true,
    operations: rec.operations,
  };
}

export async function createOrGetImmutableOriginalBackup(params: {
  ecuId: string;
  fileName: string;
  softwareVersion: string;
  bytes: Uint8Array;
  sha256Hex?: string;
  note?: string;
}): Promise<ImmutableBackupRecord> {
  const hashHex = (params.sha256Hex || (await computeSha256Hex(params.bytes)))
    .trim()
    .toLowerCase();

  const existing = await getImmutableBackupByHash(hashHex);
  if (existing) {
    return toBackupRecord(existing);
  }

  const now = Date.now();
  const initialOp: StoredBackupOperationEntry = {
    timestampMs: now,
    operation: 'ORIGINAL_LOCKED',
    ecuId: params.ecuId,
    originalSha256Hex: hashHex,
    resultingSha256Hex: hashHex,
    note: params.note ?? `Immutable backup locked for ${params.fileName}`,
  };

  const saved = await putImmutableBackupRecord({
    backupId: `bkp_${hashHex.slice(0, 12)}`,
    ecuId: params.ecuId,
    fileName: params.fileName,
    softwareVersion: params.softwareVersion,
    fileSizeBytes: params.bytes.byteLength,
    originalSha256Hex: hashHex,
    bytes: params.bytes,
    createdAtMs: now,
    lockedImmutable: true,
    operations: [initialOp],
  });

  return toBackupRecord(saved);
}

export async function recordBackupOperation(
  originalSha256Hex: string,
  entry: Omit<BackupOperationLogEntry, 'timestampMs' | 'originalSha256Hex'> & {
    timestampMs?: number;
  }
): Promise<ImmutableBackupRecord | null> {
  const updated = await appendImmutableBackupOperation(originalSha256Hex, {
    timestampMs: entry.timestampMs ?? Date.now(),
    operation: entry.operation,
    ecuId: entry.ecuId,
    originalSha256Hex: originalSha256Hex.trim().toLowerCase(),
    resultingSha256Hex: entry.resultingSha256Hex,
    note: entry.note,
  });
  return updated ? toBackupRecord(updated) : null;
}

export async function verifyAndRestoreImmutableBackup(
  originalSha256Hex: string
): Promise<
  | { ok: true; backup: ImmutableBackupRecord; restoredBytes: Uint8Array }
  | { ok: false; error: string }
> {
  const rec = await getImmutableBackupByHash(originalSha256Hex);
  if (!rec) {
    return {
      ok: false,
      error: 'Immutable original backup not found in local vault.',
    };
  }
  const actualHash = await computeSha256Hex(rec.bytes);
  if (actualHash !== rec.originalSha256Hex) {
    return {
      ok: false,
      error: `Backup integrity failure — stored SHA-256 (${actualHash.slice(0, 12)}) does not match original lock (${rec.originalSha256Hex.slice(0, 12)}).`,
    };
  }

  const cloned = new Uint8Array(rec.bytes.byteLength);
  cloned.set(rec.bytes);
  const logged = await recordBackupOperation(rec.originalSha256Hex, {
    operation: 'RESTORE_ORIGINAL',
    ecuId: rec.ecuId,
    resultingSha256Hex: actualHash,
    note: 'Verified SHA-256 original recovery executed.',
  });

  return {
    ok: true,
    backup: logged ?? toBackupRecord(rec),
    restoredBytes: cloned,
  };
}

export async function loadAllImmutableBackups(): Promise<ImmutableBackupRecord[]> {
  const rows = await listImmutableBackups();
  return rows.map(toBackupRecord);
}
