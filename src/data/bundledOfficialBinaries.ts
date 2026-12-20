import { BrandId, FuelType } from '../types/ztune';
import { computeSha256Hex, getCachedBinary, putCachedBinary } from '../utils/ecuBinaryStorage';

export interface BundledOfficialBinary {
  id: string;
  ecuId: string;
  brandId: BrandId;
  fuelType: FuelType;
  fileName: string;
  softwareVersion: string;
  hardwareNumber: string;
  mcu: string;
  vehicle: string;
  engine: string;
  readTool: string;
  fileSizeBytes: number;
  sha256Hex: string;
  assetUrl: string;
  notes?: string;
}

/**
 * Registry of real OEM ECU binaries shared directly via chat and packaged into the app build.
 * Cloud-published admin uploads (`assignmentMode === 'official'`) automatically take priority over
 * these bundled assets whenever both exist for the same `ecuId`.
 */
export const BUNDLED_OFFICIAL_BINARIES: BundledOfficialBinary[] = [];

export function findBundledOfficialBinary(ecuId: string): BundledOfficialBinary | null {
  const norm = ecuId.trim().toLowerCase();
  if (!norm) return null;
  return (
    BUNDLED_OFFICIAL_BINARIES.find((entry) => entry.ecuId.trim().toLowerCase() === norm) ?? null
  );
}

export function findBundledOfficialBinaryByHash(sha256Hex: string): BundledOfficialBinary | null {
  const clean = sha256Hex.trim().toLowerCase();
  if (clean.length !== 64) return null;
  return (
    BUNDLED_OFFICIAL_BINARIES.find((entry) => entry.sha256Hex.trim().toLowerCase() === clean) ??
    null
  );
}

export async function loadBundledOfficialBinary(
  ecuId: string
): Promise<{ entry: BundledOfficialBinary; bytes: Uint8Array } | null> {
  const entry = findBundledOfficialBinary(ecuId);
  if (!entry) return null;

  if (entry.sha256Hex.length === 64) {
    const cached = await getCachedBinary(entry.sha256Hex);
    if (cached) {
      return { entry, bytes: cached };
    }
  }

  const res = await fetch(entry.assetUrl, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Failed to load bundled binary for ${entry.ecuId} (HTTP ${res.status}).`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const actualHash = await computeSha256Hex(bytes);
  if (entry.sha256Hex.length === 64 && actualHash !== entry.sha256Hex.toLowerCase()) {
    throw new Error(`Bundled binary ${entry.fileName} failed SHA-256 verification.`);
  }
  await putCachedBinary(actualHash, bytes, {
    fileName: entry.fileName,
    ecuId: entry.ecuId,
  });
  return { entry, bytes };
}
