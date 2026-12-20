import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { CAR_BRANDS, setLiveEcuCatalog } from '../data/ecuCatalog';
import { OperationType, db, handleFirestoreError } from '../firebase';
import { BrandId, EcuDefinition, FuelType, OriginalFilePreset } from '../types/ztune';
import {
  createInitialBlocks,
  makeSafeDocId,
  setLiveOfficialBinaryFingerprints,
} from '../utils/checksumEngine';
import {
  BinaryCompressionMode,
  BinaryTransferProgress,
  deleteLiveEcuBinaryChunks,
  prepareUploadBinaryPayload,
  putCachedBinary,
  uploadLiveEcuBinaryChunks,
} from '../utils/ecuBinaryStorage';

export interface LiveAppRelease {
  releaseId: string;
  version: string;
  title: string;
  summary: string;
  brand: string;
  ecu: string;
  partNumbers: string;
  fileSize: string;
  fileName: string;
  ecuId: string;
  publishedBy: string;
  publishedAtMs: number;
}

export interface LiveEcuDoc {
  docId: string;
  ecuId: string;
  targetEcuId: string;
  assignmentMode: 'official' | 'variant';
  displayName: string;
  brandId: BrandId;
  fuelType: FuelType;
  manufacturer: string;
  partNumber: string;
  mcu: string;
  softwareVersion: string;
  vehicleLabel: string;
  engineLabel: string;
  fileName: string;
  fileSizeBytes: number;
  hasBinaryPayload: boolean;
  sha256Hex: string;
  compression: BinaryCompressionMode;
  compressedSizeBytes: number;
  chunkCount: number;
  readTool: string;
  notes: string;
  createdAtMs: number;
}

export interface PublishLiveUpdateInput {
  version: string;
  title: string;
  summary: string;
  brandLabel: string;
  brandId: BrandId;
  ecuName: string;
  targetEcuId?: string;
  assignmentMode: 'official' | 'variant';
  fuelType: FuelType;
  manufacturer: string;
  partNumber: string;
  mcu: string;
  softwareVersion: string;
  vehicleLabel: string;
  engineLabel: string;
  fileName: string;
  fileSizeBytes: number;
  readTool?: string;
  notes?: string;
  binaryBytes?: Uint8Array | null;
  addToCatalog: boolean;
  editingDocId?: string;
  publishReleaseNote?: boolean;
  onProgress?: (progress: BinaryTransferProgress) => void;
}

const SEEN_LIVE_RELEASE_KEY = 'atunermaster_seen_live_release_v1';

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    const secs = Number((val as { seconds?: unknown }).seconds);
    return Number.isFinite(secs) ? secs * 1000 : Date.now();
  }
  return Date.now();
}

function readSeenLiveReleaseId(): string {
  try {
    return window.localStorage.getItem(SEEN_LIVE_RELEASE_KEY) ?? '';
  } catch {
    return '';
  }
}

function writeSeenLiveReleaseId(id: string): void {
  try {
    window.localStorage.setItem(SEEN_LIVE_RELEASE_KEY, id);
  } catch {
    // Ignore storage errors
  }
}

function formatSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '2 MB';
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${mb % 1 === 0 ? mb.toFixed(0) : mb.toFixed(2)} MB (${bytes.toLocaleString()} bytes)`;
  }
  return `${Math.round(bytes / 1024)} KB (${bytes.toLocaleString()} bytes)`;
}

function deriveSeedHex(seedSource: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seedSource.length; i++) {
    hash ^= seedSource.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(0, 8);
}

function toEcuDefinition(item: LiveEcuDoc): EcuDefinition {
  const effectiveId = item.targetEcuId || item.ecuId;
  const seedHex = deriveSeedHex(`${effectiveId}:${item.partNumber}:${item.softwareVersion}`);
  const baseDef: EcuDefinition = {
    id: effectiveId,
    displayName: item.displayName || effectiveId,
    headerTitle: item.manufacturer ? `${effectiveId} · ${item.manufacturer}` : effectiveId,
    brandId: item.brandId,
    fuelType: item.fuelType,
    softwareVersion: item.softwareVersion,
    defaultFileName: item.fileName,
    fileSizeBytes: item.fileSizeBytes,
    baseSeedHex: seedHex,
    vehicleLabel: item.vehicleLabel,
    engineLabel: item.engineLabel,
    totalDtcCount: 410,
    baseDisabledDtcCount: 0,
    blockCount: 4,
    initialBlockHexes: ['A14F08C2', '7E22B910', '44C01D7A', 'F093A21E'],
    supportsLaunch: item.fuelType === 'PETROL',
    stockHp: 204,
    stockNm: 250,
    moduleCode: effectiveId.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 18),
    partNumber: item.partNumber,
    mcu: item.mcu,
    manufacturer: item.manufacturer,
    moduleCategory: 'ECU',
  };
  baseDef.initialBlockHexes = createInitialBlocks(baseDef, seedHex).map((b) => b.originalHex);
  return baseDef;
}

function toOriginalPreset(item: LiveEcuDoc): OriginalFilePreset {
  const effectiveId = item.targetEcuId || item.ecuId;
  const toolLabel = item.readTool
    ? item.readTool
    : [item.manufacturer, item.mcu].filter(Boolean).join(' · ') || 'Bench / OBD';
  return {
    id: `live-ori-${item.docId}`,
    brandId: item.brandId,
    ecuId: effectiveId,
    fuelType: item.fuelType,
    vehicle: item.vehicleLabel,
    engine: item.engineLabel,
    softwareVersion: item.softwareVersion,
    hardwareNumber: item.partNumber,
    fileName: item.fileName,
    fileSizeBytes: item.fileSizeBytes,
    baseSeedHex: deriveSeedHex(`${effectiveId}:${item.partNumber}:${item.softwareVersion}`),
    readTool: item.hasBinaryPayload
      ? `${toolLabel} (Verified Binary)`
      : `${toolLabel} (Live Update)`,
    liveDocId: item.docId,
    hasBinaryPayload: item.hasBinaryPayload,
    sha256Hex: item.sha256Hex,
    compression: item.compression,
    assignmentMode: item.assignmentMode,
  };
}

export function useLiveCatalogUpdates(params: {
  authReady: boolean;
  user: User | null;
  enabled: boolean;
  onNewLiveRelease?: (release: LiveAppRelease) => void;
}) {
  const { authReady, user, enabled, onNewLiveRelease } = params;
  const [liveReleases, setLiveReleases] = useState<LiveAppRelease[]>([]);
  const [liveEcuDocs, setLiveEcuDocs] = useState<LiveEcuDoc[]>([]);
  const [seenLiveReleaseId, setSeenLiveReleaseId] = useState<string>(() => readSeenLiveReleaseId());
  const [publishing, setPublishing] = useState(false);

  const onNewReleaseRef = useRef(onNewLiveRelease);
  onNewReleaseRef.current = onNewLiveRelease;
  const initialReleaseBatchLoadedRef = useRef(false);
  const lastNotifiedIdRef = useRef<string>(readSeenLiveReleaseId());

  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !enabled) {
      setLiveReleases([]);
      setLiveEcuDocs([]);
      setLiveEcuCatalog([]);
      setLiveOfficialBinaryFingerprints([]);
      initialReleaseBatchLoadedRef.current = false;
      return;
    }

    const releasesPath = 'app_releases';
    const releasesQuery = query(
      collection(db, releasesPath),
      where('visibility', '==', 'verified_users'),
      limit(30)
    );

    const unsubReleases = onSnapshot(
      releasesQuery,
      (snap) => {
        const items: LiveAppRelease[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              releaseId: String(data.releaseId ?? d.id),
              version: String(data.version ?? ''),
              title: String(data.title ?? ''),
              summary: String(data.summary ?? ''),
              brand: String(data.brand ?? ''),
              ecu: String(data.ecu ?? ''),
              partNumbers: String(data.partNumbers ?? ''),
              fileSize: String(data.fileSize ?? ''),
              fileName: String(data.fileName ?? ''),
              ecuId: String(data.ecuId ?? ''),
              publishedBy: String(data.publishedBy ?? 'Administrator'),
              publishedAtMs: toMillis(data.publishedAt),
            };
          })
          .sort((a, b) => b.publishedAtMs - a.publishedAtMs);

        setLiveReleases(items);

        const latest = items[0];
        if (latest && latest.releaseId !== lastNotifiedIdRef.current) {
          if (initialReleaseBatchLoadedRef.current) {
            lastNotifiedIdRef.current = latest.releaseId;
            onNewReleaseRef.current?.(latest);
          } else {
            if (seenLiveReleaseId && latest.releaseId !== seenLiveReleaseId) {
              lastNotifiedIdRef.current = latest.releaseId;
              onNewReleaseRef.current?.(latest);
            } else {
              lastNotifiedIdRef.current = latest.releaseId;
            }
          }
        }
        initialReleaseBatchLoadedRef.current = true;
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, releasesPath);
      }
    );

    const liveEcusPath = 'live_ecus';
    const liveEcusQuery = query(
      collection(db, liveEcusPath),
      where('visibility', '==', 'verified_users'),
      limit(500)
    );

    const unsubLiveEcus = onSnapshot(
      liveEcusQuery,
      (snap) => {
        const validBrandIds = new Set<string>(CAR_BRANDS.map((b) => b.id));
        const docs: LiveEcuDoc[] = snap.docs
          .map((d): LiveEcuDoc | null => {
            const data = d.data();
            const rawEcuId = String(data.ecuId ?? '').trim();
            const rawTarget = String(data.targetEcuId ?? rawEcuId).trim();
            const rawBrandId = String(data.brandId ?? '').trim();
            if ((!rawEcuId && !rawTarget) || !validBrandIds.has(rawBrandId)) {
              return null;
            }
            const rawMode = data.assignmentMode === 'variant' ? 'variant' : 'official';
            const rawCompression =
              data.compression === 'gzip' || data.compression === 'raw' || data.compression === 'none'
                ? data.compression
                : 'none';
            return {
              docId: String(data.docId ?? d.id),
              ecuId: rawEcuId,
              targetEcuId: rawTarget || rawEcuId,
              assignmentMode: rawMode as 'official' | 'variant',
              displayName: String(data.displayName ?? rawTarget ?? rawEcuId),
              brandId: rawBrandId as BrandId,
              fuelType: (data.fuelType === 'DIESEL' ? 'DIESEL' : 'PETROL') as FuelType,
              manufacturer: String(data.manufacturer ?? ''),
              partNumber: String(data.partNumber ?? ''),
              mcu: String(data.mcu ?? ''),
              softwareVersion: String(data.softwareVersion ?? ''),
              vehicleLabel: String(data.vehicleLabel ?? ''),
              engineLabel: String(data.engineLabel ?? ''),
              fileName: String(data.fileName ?? ''),
              fileSizeBytes: Number(data.fileSizeBytes ?? 2097152),
              hasBinaryPayload: Boolean(data.hasBinaryPayload),
              sha256Hex: String(data.sha256Hex ?? ''),
              compression: rawCompression as BinaryCompressionMode,
              compressedSizeBytes: Number(data.compressedSizeBytes ?? 0),
              chunkCount: Number(data.chunkCount ?? 0),
              readTool: String(data.readTool ?? ''),
              notes: String(data.notes ?? ''),
              createdAtMs: toMillis(data.updatedAt ?? data.createdAt),
            };
          })
          .filter((d): d is LiveEcuDoc => d !== null)
          .sort((a, b) => b.createdAtMs - a.createdAtMs);

        setLiveEcuDocs(docs);

        // Prioritize 'official' assignments first in overlay lookup
        const orderedOverlay = [
          ...docs.filter((d) => d.assignmentMode === 'official'),
          ...docs.filter((d) => d.assignmentMode !== 'official'),
        ];
        setLiveEcuCatalog(orderedOverlay.map(toEcuDefinition));

        setLiveOfficialBinaryFingerprints(
          orderedOverlay.map((d) => ({
            ecuId: d.targetEcuId || d.ecuId,
            sha256Hex: d.sha256Hex,
            softwareVersion: d.softwareVersion,
            hardwareNumber: d.partNumber,
            vehicleLabel: d.vehicleLabel,
            engineLabel: d.engineLabel,
            mcu: d.mcu,
            fileName: d.fileName,
            fileSizeBytes: d.fileSizeBytes,
            assignmentMode: d.assignmentMode,
          }))
        );
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, liveEcusPath);
      }
    );

    return () => {
      unsubReleases();
      unsubLiveEcus();
    };
  }, [authReady, user, enabled, seenLiveReleaseId]);

  const liveEcus = useMemo(() => {
    const officialFirst = [
      ...liveEcuDocs.filter((d) => d.assignmentMode === 'official'),
      ...liveEcuDocs.filter((d) => d.assignmentMode !== 'official'),
    ];
    const seenIds = new Set<string>();
    const unique: EcuDefinition[] = [];
    for (const def of officialFirst.map(toEcuDefinition)) {
      const key = `${def.brandId}:${def.id.trim().toLowerCase()}`;
      if (seenIds.has(key)) continue;
      seenIds.add(key);
      unique.push(def);
    }
    return unique;
  }, [liveEcuDocs]);

  const livePresets = useMemo(() => liveEcuDocs.map(toOriginalPreset), [liveEcuDocs]);

  const officialBinaryDocByEcuId = useMemo(() => {
    const map = new Map<string, LiveEcuDoc>();
    // liveEcuDocs is sorted newest first, so first official binary encountered wins
    for (const d of liveEcuDocs) {
      if (!d.hasBinaryPayload || d.assignmentMode !== 'official') continue;
      const key = (d.targetEcuId || d.ecuId).trim().toLowerCase();
      if (key && !map.has(key)) {
        map.set(key, d);
      }
    }
    return map;
  }, [liveEcuDocs]);

  const resolveOfficialLiveEcu = useCallback(
    (ecuId: string): LiveEcuDoc | null => {
      const key = ecuId.trim().toLowerCase();
      if (!key) return null;
      return officialBinaryDocByEcuId.get(key) ?? null;
    },
    [officialBinaryDocByEcuId]
  );

  const resolveLiveEcuByDocId = useCallback(
    (docId: string): LiveEcuDoc | null => {
      return liveEcuDocs.find((d) => d.docId === docId) ?? null;
    },
    [liveEcuDocs]
  );

  const latestLiveRelease = liveReleases[0] ?? null;
  const hasUnreadLiveUpdate = Boolean(
    latestLiveRelease && latestLiveRelease.releaseId !== seenLiveReleaseId
  );

  const markLiveUpdatesSeen = useCallback(() => {
    if (!latestLiveRelease) return;
    writeSeenLiveReleaseId(latestLiveRelease.releaseId);
    setSeenLiveReleaseId(latestLiveRelease.releaseId);
    lastNotifiedIdRef.current = latestLiveRelease.releaseId;
  }, [latestLiveRelease]);

  const publishLiveUpdate = useCallback(
    async (input: PublishLiveUpdateInput): Promise<{ releaseId: string; ecuAdded: boolean }> => {
      setPublishing(true);
      try {
        const cleanVersion = input.version.trim().slice(0, 32) || '2.4.1';
        const cleanTitle = input.title.trim().slice(0, 120);
        const cleanSummary = input.summary.trim().slice(0, 500);
        const cleanEcu = (input.targetEcuId || input.ecuName).trim().slice(0, 64);
        const cleanBrand = input.brandLabel.trim().slice(0, 64) || 'Multi-Brand';
        const cleanPart = input.partNumber.trim().slice(0, 120);
        const cleanFileName = input.fileName.trim().slice(0, 160);
        const cleanReadTool = (input.readTool ?? '').trim().slice(0, 80);
        const cleanNotes = (input.notes ?? '').trim().slice(0, 300);

        const hasBinary = Boolean(input.binaryBytes && input.binaryBytes.byteLength >= 64);
        const prepared = hasBinary && input.binaryBytes
          ? await prepareUploadBinaryPayload(input.binaryBytes, input.onProgress)
          : null;

        const safeBytes = prepared
          ? prepared.rawSizeBytes
          : Math.max(64, Math.min(33554432, Math.round(input.fileSizeBytes || 4194304)));

        const existingDoc = input.editingDocId
          ? liveEcuDocs.find((d) => d.docId === input.editingDocId) ?? null
          : null;

        let ecuAdded = false;
        if ((input.addToCatalog || hasBinary || Boolean(input.editingDocId)) && cleanEcu && cleanFileName) {
          const docId = input.editingDocId || makeSafeDocId(`ecu-${cleanEcu}-${cleanPart || cleanVersion}`);
          const ecuPath = `live_ecus/${docId}`;
          const commonFields = {
            ecuId: cleanEcu,
            targetEcuId: cleanEcu,
            assignmentMode: input.assignmentMode,
            displayName: (input.ecuName.trim() || cleanEcu).slice(0, 80),
            brandId: input.brandId,
            fuelType: input.fuelType,
            manufacturer: input.manufacturer.trim().slice(0, 64) || 'Bosch / Denso',
            partNumber: cleanPart || cleanEcu,
            mcu: input.mcu.trim().slice(0, 80) || 'TriCore / RH850',
            softwareVersion:
              input.softwareVersion.trim().slice(0, 120) || `${cleanEcu}_SW_LIVE`,
            vehicleLabel:
              input.vehicleLabel.trim().slice(0, 160) || `${cleanBrand} Live Update`,
            engineLabel:
              input.engineLabel.trim().slice(0, 160) ||
              `${input.fuelType === 'DIESEL' ? 'Diesel' : 'Petrol'} Calibration`,
            fileName: cleanFileName,
            fileSizeBytes:
              !hasBinary && existingDoc && existingDoc.hasBinaryPayload
                ? existingDoc.fileSizeBytes
                : safeBytes,
            readTool: cleanReadTool,
            notes: cleanNotes,
          };

          if (input.editingDocId) {
            // In-place Admin edit of existing Live ECU entry
            try {
              if (prepared && input.binaryBytes) {
                await deleteLiveEcuBinaryChunks(docId);
                await updateDoc(doc(db, 'live_ecus', docId), {
                  ...commonFields,
                  hasBinaryPayload: false,
                  sha256Hex: prepared.sha256Hex,
                  compression: prepared.compression,
                  compressedSizeBytes: prepared.compressedSizeBytes,
                  chunkCount: 0,
                  updatedAt: serverTimestamp(),
                });
              } else {
                await updateDoc(doc(db, 'live_ecus', docId), {
                  ...commonFields,
                  updatedAt: serverTimestamp(),
                });
              }
            } catch (err) {
              handleFirestoreError(err, OperationType.UPDATE, ecuPath);
            }
          } else {
            // Create new Live ECU entry
            try {
              // Step 1: Write metadata doc first (hasBinaryPayload stays false until chunks finish)
              await setDoc(doc(db, 'live_ecus', docId), {
                docId,
                ...commonFields,
                hasBinaryPayload: false,
                sha256Hex: prepared?.sha256Hex ?? '',
                compression: prepared?.compression ?? 'none',
                compressedSizeBytes: prepared?.compressedSizeBytes ?? 0,
                chunkCount: 0,
                visibility: 'verified_users',
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            } catch (err) {
              handleFirestoreError(err, OperationType.CREATE, ecuPath);
            }
          }

          // Step 2: Upload compressed binary chunks and flip hasBinaryPayload -> true
          if (prepared && input.binaryBytes) {
            await uploadLiveEcuBinaryChunks(docId, prepared, input.onProgress);
            try {
              await updateDoc(doc(db, 'live_ecus', docId), {
                hasBinaryPayload: true,
                chunkCount: prepared.chunks.length,
                updatedAt: serverTimestamp(),
              });
            } catch (err) {
              handleFirestoreError(err, OperationType.UPDATE, ecuPath);
            }
            await putCachedBinary(prepared.sha256Hex, input.binaryBytes, {
              fileName: cleanFileName,
              ecuId: cleanEcu,
            });
          }

          // Replace any previously created Official Live ECU entry for this target ECU
          if (input.assignmentMode === 'official') {
            const targetNorm = cleanEcu.toUpperCase();
            const supersededOfficialDocs = liveEcuDocs.filter(
              (d) =>
                d.docId !== docId &&
                d.assignmentMode === 'official' &&
                (d.targetEcuId || d.ecuId).trim().toUpperCase() === targetNorm
            );
            for (const oldOfficial of supersededOfficialDocs) {
              await deleteLiveEcuBinaryChunks(oldOfficial.docId);
              const oldPath = `live_ecus/${oldOfficial.docId}`;
              try {
                await deleteDoc(doc(db, 'live_ecus', oldOfficial.docId));
              } catch (err) {
                handleFirestoreError(err, OperationType.DELETE, oldPath);
              }
            }
          }
          ecuAdded = true;
        }

        // Step 3: Publish release notification once all binary chunks are ready
        const releaseId = makeSafeDocId(`rel-${cleanVersion}-${cleanEcu || cleanTitle}`);
        if (input.publishReleaseNote !== false) {
          const releasePath = `app_releases/${releaseId}`;
          const finalFileSize =
            !hasBinary && existingDoc && existingDoc.hasBinaryPayload
              ? existingDoc.fileSizeBytes
              : safeBytes;
          try {
            await setDoc(doc(db, 'app_releases', releaseId), {
              releaseId,
              version: cleanVersion,
              title: cleanTitle,
              summary: cleanSummary,
              brand: cleanBrand,
              ecu: cleanEcu || cleanTitle,
              partNumbers: cleanPart,
              fileSize: formatSizeLabel(finalFileSize),
              fileName: cleanFileName,
              ecuId: cleanEcu,
              publishedBy: 'ATunerMasterProByAWAT Admin',
              visibility: 'verified_users',
              publishedAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, releasePath);
          }

          writeSeenLiveReleaseId(releaseId);
          setSeenLiveReleaseId(releaseId);
          lastNotifiedIdRef.current = releaseId;
        }

        return { releaseId, ecuAdded };
      } finally {
        setPublishing(false);
      }
    },
    [liveEcuDocs]
  );

  const deleteLiveRelease = useCallback(async (releaseId: string) => {
    const path = `app_releases/${releaseId}`;
    try {
      await deleteDoc(doc(db, 'app_releases', releaseId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }, []);

  const deleteLiveEcu = useCallback(async (docId: string) => {
    await deleteLiveEcuBinaryChunks(docId);
    const path = `live_ecus/${docId}`;
    try {
      await deleteDoc(doc(db, 'live_ecus', docId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }, []);

  return {
    liveReleases,
    liveEcuDocs,
    liveEcus,
    livePresets,
    officialBinaryDocByEcuId,
    resolveOfficialLiveEcu,
    resolveLiveEcuByDocId,
    latestLiveRelease,
    hasUnreadLiveUpdate,
    publishing,
    markLiveUpdatesSeen,
    publishLiveUpdate,
    deleteLiveRelease,
    deleteLiveEcu,
  };
}
