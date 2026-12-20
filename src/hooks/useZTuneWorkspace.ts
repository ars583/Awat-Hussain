import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  DEFAULT_CUSTOM_TUNES,
  INITIAL_USER_TOKENS,
  MAX_SIGNIN_STARTING_TOKENS,
  PRO_UPGRADE_TOKEN_COST,
  SOLUTIONS_CATALOG,
  UNKNOWN_ECU_DEFINITION,
  findEcuById,
} from '../data/ecuCatalog';
import {
  AuthorizedRepairCompliance,
  DEFAULT_PROGRAMMING_ATTESTATION,
  FileImportResult,
  ImmutableBackupRecord,
  ProgrammingAttestation,
  UNSUPPORTED_CHECKSUM_BLOCK_MSG,
  WorkspaceSafetyReport,
  createOrGetImmutableOriginalBackup,
  evaluateBinarySafetyBase,
  evaluateChecksumEngine,
  evaluateModificationValidationEngine,
  finalizeWorkspaceSafetyReport,
  loadAllImmutableBackups,
  recalculateChecksumStrict,
  recordBackupOperation,
  runFileImportEngine,
  verifyAndRestoreImmutableBackup,
  verifyExportedBinaryIntegrity,
} from '../engines';
import {
  OperationType,
  auth,
  consumeGoogleRedirectResult,
  db,
  handleFirestoreError,
  signInWithGoogle,
  signInWithGoogleRedirect,
  signOutUser,
} from '../firebase';
import {
  ActionLogItem,
  CheckoutOrder,
  ChecksumBlock,
  CustomTunesConfig,
  EcuDefinition,
  LogCategory,
  OriginalFilePreset,
  SolutionId,
  TuningProject,
  UserProfile,
} from '../types/ztune';
import {
  DetectedEcuInfo,
  buildAuthenticEcuBinary,
  buildPatchedBinaryBlob,
  createEmptyWorkspaceProject,
  createInitialBlocks,
  createInitialBlocksFromBytes,
  detectEcuFromFile,
  evaluateChecksumBlocks,
  formatTimeLabel,
  isSolutionLocked,
  makeSafeDocId,
} from '../utils/checksumEngine';
import {
  BinaryCalibrationAnalysis,
  PatchDiffRow,
  analyzeBinaryCalibrationState,
  hasCalibrationModifications,
  patchBinaryBufferWithProject,
} from '../utils/binaryCalibration';
import {
  ManualDtcBytePatch,
  OemDtcScanResult,
  scanOemDtcTable,
} from '../utils/dtcBinaryEngine';
import {
  RomChecksumRegion,
  evaluateRomChecksumRegion,
  formatHex32,
  formatOffsetHex,
  romResultsToChecksumBlocks,
} from '../utils/nissanChecksum';
import { autoDetectUniversalOemRegions } from '../utils/oemChecksum';
import {
  CustomTuneCapability,
  scanOemCustomTuneCapabilities,
} from '../utils/oemTuningPatcher';
import {
  SolutionCapability,
  evaluateSolutionCapabilities,
} from '../utils/solutionCapabilities';
import { loadBundledOfficialBinary } from '../data/bundledOfficialBinaries';
import {
  MAX_ECU_BINARY_BYTES,
  StockBaselineRecord,
  archiveOriginalBinaryToLibrary,
  computeSha256Hex,
  fetchLiveEcuBinaryBytes,
  findBestStockBaseline,
  findStoredBinaryForProject,
  putCachedBinary,
  putStockBaselineBinary,
} from '../utils/ecuBinaryStorage';
import { playTone } from '../utils/sound';
import { useCustomerAccess } from './useCustomerAccess';
import type { LiveEcuDoc } from './useLiveCatalogUpdates';

export interface LiveBinaryLookup {
  resolveOfficialByEcuId: (ecuId: string) => LiveEcuDoc | null;
  resolveByDocId: (docId: string) => LiveEcuDoc | null;
}

const INITIAL_LOCAL_LOGS: ActionLogItem[] = [];

function shortFileLabel(name: string): string {
  return name.length > 18 ? `${name.slice(0, 15)}...` : name;
}

function deriveInitialsFromLabel(label: string): string {
  const name = label.trim() || 'AT';
  const parts = name.split(/[\s@._-]+/).filter(Boolean);
  const raw =
    parts.length >= 2
      ? `${parts[0][0]}${parts[1][0]}`
      : name.slice(0, 2);
  const cleaned = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 2);
  return cleaned || 'AT';
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    const s = Number((val as { seconds: number }).seconds);
    return Number.isFinite(s) ? s * 1000 : Date.now();
  }
  return Date.now();
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function clampFloat1(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Number(n.toFixed(1))));
}

const VALID_STAGE_LEVELS = new Set(['off', 'stage1', 'stage1_plus', 'stage2', 'stage3']);
const VALID_POPS_INTENSITIES = new Set(['mild', 'sport', 'aggressive']);
const VALID_HARDCUT_MODES = new Set(['fuel', 'ignition', 'popcorn']);
const VALID_BRAND_IDS = new Set([
  'kia_hyundai', 'vag', 'mercedes', 'toyota', 'bmw',
  'nissan', 'renault', 'peugeot', 'fiat', 'ford',
  'volvo', 'porsche', 'jlr', 'honda', 'chevrolet',
  'opel', 'isuzu', 'mazda', 'mitsubishi', 'subaru',
  'suzuki', 'china', 'jeep', 'dodge', 'chrysler',
  'commercial',
]);

function sanitizeCustomTunes(t: CustomTunesConfig): CustomTunesConfig {
  const rawStageLevel = String(t?.stage?.level ?? 'off');
  const rawPopsIntensity = String(t?.pops?.intensity ?? 'sport');
  const rawHardcutMode = String(t?.hardcut?.mode ?? 'ignition');
  return {
    stage: {
      enabled: Boolean(t?.stage?.enabled),
      level: (VALID_STAGE_LEVELS.has(rawStageLevel) ? rawStageLevel : 'off') as CustomTunesConfig['stage']['level'],
    },
    pops: {
      enabled: Boolean(t?.pops?.enabled),
      startRpm: clampInt(t?.pops?.startRpm, 1500, 6500, 2800),
      intensity: (VALID_POPS_INTENSITIES.has(rawPopsIntensity) ? rawPopsIntensity : 'sport') as CustomTunesConfig['pops']['intensity'],
    },
    hardcut: {
      enabled: Boolean(t?.hardcut?.enabled),
      rpm: clampInt(t?.hardcut?.rpm, 3000, 8500, 4500),
      mode: (VALID_HARDCUT_MODES.has(rawHardcutMode) ? rawHardcutMode : 'ignition') as CustomTunesConfig['hardcut']['mode'],
    },
    rpm: {
      enabled: Boolean(t?.rpm?.enabled),
      limit: clampInt(t?.rpm?.limit, 4500, 9500, 6800),
    },
    speed: {
      enabled: Boolean(t?.speed?.enabled),
      limitKmh: clampInt(t?.speed?.limitKmh, 120, 400, 250),
      unlimited: Boolean(t?.speed?.unlimited),
    },
    idle: {
      enabled: Boolean(t?.idle?.enabled),
      warmRpm: clampInt(t?.idle?.warmRpm, 550, 1600, 820),
      coldRpm: clampInt(t?.idle?.coldRpm, 700, 2200, 1180),
    },
    fan: {
      enabled: Boolean(t?.fan?.enabled),
      onTempC: clampFloat1(t?.fan?.onTempC, 70, 115, 96.0),
      highTempC: clampFloat1(t?.fan?.highTempC, 75, 120, 102.0),
    },
  };
}

const ALLOWED_SOLUTION_ID_SET = new Set<string>(
  SOLUTIONS_CATALOG.map((s) => s.id)
);

function sanitizeSolutions(raw: unknown): SolutionId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SolutionId[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && ALLOWED_SOLUTION_ID_SET.has(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item as SolutionId);
      if (out.length >= 18) break;
    }
  }
  return out;
}

function sanitizeChecksumBlocks(raw: unknown, fallbackHex = '0x0000'): ChecksumBlock[] {
  const list = Array.isArray(raw) ? raw : [];
  const validStatuses = new Set(['ok', 'bad', 'fixed', 'unchanged']);
  const out: ChecksumBlock[] = list.slice(0, 6).map((item, idx) => {
    const b = (item && typeof item === 'object' ? item : {}) as Partial<ChecksumBlock>;
    const status =
      typeof b.status === 'string' && validStatuses.has(b.status)
        ? b.status
        : 'ok';
    return {
      id: (String(b.id ?? `block_${idx + 1}`).trim() || `block_${idx + 1}`).slice(0, 32),
      label: (String(b.label ?? `Block ${idx + 1}`).trim() || `Block ${idx + 1}`).slice(0, 32),
      originalHex: String(b.originalHex ?? fallbackHex).trim().slice(0, 16) || fallbackHex,
      currentHex: String(b.currentHex ?? fallbackHex).trim().slice(0, 16) || fallbackHex,
      expectedHex: String(b.expectedHex ?? fallbackHex).trim().slice(0, 16) || fallbackHex,
      status: status as ChecksumBlock['status'],
    };
  });
  if (out.length === 0) {
    out.push({
      id: 'block_1',
      label: 'Block 1',
      originalHex: fallbackHex,
      currentHex: fallbackHex,
      expectedHex: fallbackHex,
      status: 'ok',
    });
  }
  return out;
}

function formatSyncErrorReason(err: unknown, fallback: string): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code ?? '').toLowerCase()
      : '';
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (code.includes('resource-exhausted') || msg.includes('quota exceeded')) {
    return `${fallback} (daily cloud quota reached)`;
  }
  if (code.includes('permission-denied') || msg.includes('insufficient permissions')) {
    return `${fallback} (permission denied)`;
  }
  if (code.includes('unavailable') || msg.includes('offline')) {
    return `${fallback} (offline — check connection)`;
  }
  if (code.includes('unauthenticated')) {
    return `${fallback} (please sign in again)`;
  }
  return code ? `${fallback} (${code})` : fallback;
}

function isFirestoreNotFound(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code ?? '').toLowerCase() : '';
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return code.includes('not-found') || msg.includes('no document to update');
}

function isFirestorePermissionDenied(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code ?? '').toLowerCase() : '';
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return code.includes('permission-denied') || msg.includes('insufficient permissions');
}

function buildProjectDocPayload(
  targetUid: string,
  proj: TuningProject,
  existingCreatedAt?: unknown
) {
  const safeStatus: TuningProject['status'] =
    proj.status === 'saved' || proj.status === 'archived' ? proj.status : 'draft';
  const safeChecksumStatus =
    safeStatus === 'saved'
      ? 'correct'
      : proj.checksumStatus === 'incorrect'
        ? 'incorrect'
        : 'correct';
  const safeBrandId = VALID_BRAND_IDS.has(String(proj.brandId))
    ? proj.brandId
    : 'kia_hyundai';
  const cleanedSeed = String(proj.baseSeedHex ?? '')
    .replace(/^0x/i, '')
    .replace(/[^0-9A-Fa-f]/g, '')
    .slice(0, 16)
    .toUpperCase();
  const preservedCreatedAt =
    existingCreatedAt instanceof Timestamp ? existingCreatedAt : serverTimestamp();
  const safeEcuId = String(proj.ecuId ?? '').trim().slice(0, 64) || 'MEDG17.9.8';
  return {
    ownerId: targetUid,
    brandId: safeBrandId,
    ecuId: safeEcuId,
    fuelType: proj.fuelType === 'DIESEL' ? 'DIESEL' : 'PETROL',
    softwareVersion:
      String(proj.softwareVersion ?? '').trim().slice(0, 80) ||
      (safeEcuId === 'UNKNOWN_ECU' ? 'NOT_IDENTIFIED' : 'SW-STOCK'),
    fileName: String(proj.fileName ?? '').trim().slice(0, 160) || 'stock.bin',
    fileSizeBytes: clampInt(proj.fileSizeBytes, 1, 16777216, 1572864),
    baseSeedHex: cleanedSeed || '3F2A7D10',
    activeSolutions: sanitizeSolutions(proj.activeSolutions),
    customTunes: sanitizeCustomTunes(proj.customTunes),
    disabledDtcs: Array.isArray(proj.disabledDtcs)
      ? proj.disabledDtcs
          .map((c) => String(c ?? '').trim().toUpperCase().slice(0, 16))
          .filter((c) => c.length >= 2)
          .slice(0, 250)
      : [],
    totalDtcCount: clampInt(proj.totalDtcCount, 0, 5000, 412),
    baseDisabledDtcCount: clampInt(proj.baseDisabledDtcCount, 0, 2000, 0),
    checksumStatus: safeChecksumStatus,
    checksumBlocks: sanitizeChecksumBlocks(proj.checksumBlocks),
    revisionCount: clampInt(proj.revisionCount, 0, 10000, 0),
    status: safeStatus,
    createdAt: preservedCreatedAt,
    updatedAt: serverTimestamp(),
  };
}

const PROJECT_SHA_STORAGE_KEY = 'atuner_project_sha_map_v1';
const PROVISIONAL_STRICT_OPTOUT_KEY = 'atuner_provisional_strict_optout_v1';
const REPAIR_COMPLIANCE_STORAGE_KEY = 'atuner_repair_compliance_v1';
const PROG_ATTESTATION_STORAGE_KEY = 'atuner_prog_attestation_v1';
const MANUAL_DTC_PATCHES_STORAGE_KEY = 'atuner_manual_dtc_patches_v1';

function readJsonStorage<T>(key: string): T | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota/availability errors
  }
}

function readStoredProjectSha(projectId: string): string {
  const map = readJsonStorage<Record<string, string>>(PROJECT_SHA_STORAGE_KEY);
  const val = map?.[projectId];
  return typeof val === 'string' && val.length === 64 ? val : '';
}

function writeStoredProjectSha(projectId: string, sha256Hex: string): void {
  if (!projectId || sha256Hex.length !== 64) return;
  const map = readJsonStorage<Record<string, string>>(PROJECT_SHA_STORAGE_KEY) ?? {};
  map[projectId] = sha256Hex.toLowerCase();
  writeJsonStorage(PROJECT_SHA_STORAGE_KEY, map);
}

function isStrictOptOutForProject(projectId: string, sha256Hex?: string): boolean {
  const map = readJsonStorage<Record<string, boolean>>(PROVISIONAL_STRICT_OPTOUT_KEY);
  if (!map) return false;
  if (sha256Hex && map[`sha:${sha256Hex.toLowerCase()}`]) return true;
  return Boolean(projectId && map[`pid:${projectId}`]);
}

function writeStrictOptOutForProject(
  projectId: string,
  optOut: boolean,
  sha256Hex?: string
): void {
  const map = readJsonStorage<Record<string, boolean>>(PROVISIONAL_STRICT_OPTOUT_KEY) ?? {};
  if (projectId) {
    if (optOut) map[`pid:${projectId}`] = true;
    else delete map[`pid:${projectId}`];
  }
  if (sha256Hex && sha256Hex.length === 64) {
    const clean = sha256Hex.toLowerCase();
    if (optOut) map[`sha:${clean}`] = true;
    else delete map[`sha:${clean}`];
  }
  writeJsonStorage(PROVISIONAL_STRICT_OPTOUT_KEY, map);
}

function getDefaultWorkbenchCompliance(): AuthorizedRepairCompliance {
  const saved = readJsonStorage<AuthorizedRepairCompliance>(REPAIR_COMPLIANCE_STORAGE_KEY);
  if (saved && typeof saved.authorized === 'boolean') {
    return saved;
  }
  return {
    authorized: true,
    workflowType: 'oem_repair',
    technicianName: 'ATuner Technician',
    workOrderRef: 'ATUNER-WORKBENCH',
    recordedAtMs: Date.now(),
  };
}

function getDefaultWorkbenchAttestation(): ProgrammingAttestation {
  const saved = readJsonStorage<ProgrammingAttestation>(PROG_ATTESTATION_STORAGE_KEY);
  if (saved && typeof saved.powerSupplyVolts === 'number') {
    return saved;
  }
  return {
    ...DEFAULT_PROGRAMMING_ATTESTATION,
    voltageStableConfirmed: true,
    powerSupplyVolts: 13.4,
    commStableConfirmed: true,
    targetRegionConfirmed: true,
  };
}

export interface ToastMessage {
  id: number;
  title: string;
  subtitle: string;
  tone: 'success' | 'info' | 'error';
}

export interface UseZTuneWorkspaceOptions {
  dtcScanEnabled?: boolean;
}

export function useZTuneWorkspace(options: UseZTuneWorkspaceOptions = {}) {
  const { dtcScanEnabled = true } = options;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile>({
    uid: 'local',
    displayName: 'Local Session',
    initials: 'AT',
    tokens: INITIAL_USER_TOKENS,
    plan: 'pro',
    soundEnabled: true,
    activeProjectId: '',
  });

  const [projects, setProjects] = useState<TuningProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [logs, setLogs] = useState<ActionLogItem[]>(INITIAL_LOCAL_LOGS);
  const [orders, setOrders] = useState<CheckoutOrder[]>([]);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [detectionByProjectId, setDetectionByProjectId] = useState<
    Record<string, DetectedEcuInfo>
  >({});
  const [analysisByProjectId, setAnalysisByProjectId] = useState<
    Record<string, BinaryCalibrationAnalysis>
  >({});
  const [romRegionsByProjectId, setRomRegionsByProjectId] = useState<
    Record<string, RomChecksumRegion[]>
  >({});
  const [provisionalExternalFlasherByProjectId, setProvisionalExternalFlasherByProjectId] =
    useState<Record<string, boolean>>({});
  const [importResultByProjectId, setImportResultByProjectId] = useState<
    Record<string, FileImportResult>
  >({});
  const [sha256ByProjectId, setSha256ByProjectId] = useState<Record<string, string>>({});
  const [manualBytePatchesBySha, setManualBytePatchesBySha] = useState<
    Record<string, ManualDtcBytePatch[]>
  >(() => readJsonStorage<Record<string, ManualDtcBytePatch[]>>(MANUAL_DTC_PATCHES_STORAGE_KEY) ?? {});
  const manualBytePatchesByShaRef = useRef(manualBytePatchesBySha);
  manualBytePatchesByShaRef.current = manualBytePatchesBySha;
  const [matchedBaselineByProjectId, setMatchedBaselineByProjectId] = useState<
    Record<string, StockBaselineRecord | null>
  >({});
  const [backupShaByProjectId, setBackupShaByProjectId] = useState<Record<string, string>>({});
  const [immutableBackups, setImmutableBackups] = useState<ImmutableBackupRecord[]>([]);
  const [repairCompliance, setRepairComplianceState] = useState<AuthorizedRepairCompliance>(
    () => getDefaultWorkbenchCompliance()
  );
  const [programmingAttestation, setProgrammingAttestationState] = useState<ProgrammingAttestation>(
    () => getDefaultWorkbenchAttestation()
  );
  const setRepairCompliance = useCallback((next: AuthorizedRepairCompliance) => {
    setRepairComplianceState(next);
    writeJsonStorage(REPAIR_COMPLIANCE_STORAGE_KEY, next);
  }, []);
  const setProgrammingAttestation = useCallback((next: ProgrammingAttestation) => {
    setProgrammingAttestationState(next);
    writeJsonStorage(PROG_ATTESTATION_STORAGE_KEY, next);
  }, []);
  const [bufferVersion, setBufferVersion] = useState(0);
  const [binaryTransferStatus, setBinaryTransferStatus] = useState<string | null>(null);

  const [retryNonce, setRetryNonce] = useState(0);

  // Keep raw uploaded .bin buffers and their untouched stock baselines in memory keyed by projectId
  const binaryBuffersRef = useRef<Map<string, Uint8Array>>(new Map());
  const originalBaselineRef = useRef<Map<string, Uint8Array>>(new Map());
  const seenImportHashesRef = useRef<Set<string>>(new Set());
  const liveBinaryLookupRef = useRef<LiveBinaryLookup | null>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const bootstrappedUidRef = useRef<string | null>(null);
  const pendingProjectCreatesRef = useRef<Map<string, Promise<void>>>(new Map());
  const pendingActiveIdRef = useRef<string | null>(null);
  const supersededProjectIdsRef = useRef<Set<string>>(new Set());
  const projectsRef = useRef<TuningProject[]>(projects);
  projectsRef.current = projects;
  const activeProjectIdRef = useRef<string>(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const pendingCalibrationSyncRef = useRef<
    Map<
      string,
      {
        timer: number;
        targetUid: string;
        fullProj: TuningProject;
        patchFields: Record<string, unknown>;
      }
    >
  >(new Map());
  const dtcScanCacheRef = useRef<
    Map<
      string,
      {
        source: Uint8Array;
        ecuId: string;
        regions: RomChecksumRegion[] | undefined;
        result: OemDtcScanResult;
      }
    >
  >(new Map());
  const logSeqRef = useRef(0);
  const pendingLogsRef = useRef<
    Map<
      string,
      {
        targetUid: string;
        items: ActionLogItem[];
      }
    >
  >(new Map());
  const pendingLogsTimerRef = useRef<number | undefined>(undefined);
  const [dtcScanNonce, setDtcScanNonce] = useState(0);

  useEffect(() => {
    void loadAllImmutableBackups()
      .then(setImmutableBackups)
      .catch(() => undefined);
  }, []);

  const registerLiveBinaryLookup = useCallback((lookup: LiveBinaryLookup) => {
    liveBinaryLookupRef.current = lookup;
  }, []);

  const retrySync = useCallback(() => {
    bootstrappedUidRef.current = null;
    setSyncError(null);
    setProfileReady(false);
    setRetryNonce((n) => n + 1);
  }, []);

  const showToast = useCallback(
    (title: string, subtitle: string, tone: 'success' | 'info' | 'error' = 'success') => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      setToast({ id: Date.now(), title, subtitle, tone });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3600);
    },
    []
  );

  // Active project resolver (memoized empty fallback prevents unstable object references)
  const emptyProject = useMemo(
    () => createEmptyWorkspaceProject(user?.uid ?? 'local'),
    [user?.uid]
  );
  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? emptyProject;
  const activeEcu = findEcuById(activeProject.ecuId);

  const activeBinaryBytesForSafety =
    bufferVersion >= 0 ? (binaryBuffersRef.current.get(activeProject.id) ?? null) : null;

  const activeFileName = activeProject.fileName;
  const activeImportResult = importResultByProjectId[activeProject.id] ?? null;
  const activeShaForSafety = sha256ByProjectId[activeProject.id] ?? activeImportResult?.sha256Hex ?? '';
  const activeBaselineForSafety = matchedBaselineByProjectId[activeProject.id] ?? null;
  const activeRegionsForSafety = romRegionsByProjectId[activeProject.id];
  const activeBackupShaForSafety = backupShaByProjectId[activeProject.id] ?? null;
  const activeProvisionalExtForSafety = Boolean(
    provisionalExternalFlasherByProjectId[activeProject.id]
  );

  // Heavy binary engines (B, C, D, F) run ONLY when the binary/ECU/regions change — never on option or mode toggles
  const binarySafetyBase = useMemo(
    () =>
      evaluateBinarySafetyBase({
        fileName: activeFileName,
        bytes: activeBinaryBytesForSafety,
        sha256Hex: activeShaForSafety,
        importResult: activeImportResult,
        ecuOverride: activeEcu,
        matchedBaseline: activeBaselineForSafety,
        lockedRomRegions: activeRegionsForSafety,
        immutableBackupSha256: activeBackupShaForSafety,
      }),
    [
      activeFileName,
      activeBinaryBytesForSafety,
      activeShaForSafety,
      activeImportResult,
      activeEcu,
      activeBaselineForSafety,
      activeRegionsForSafety,
      activeBackupShaForSafety,
    ]
  );

  // Fast O(1) overlay for Engines E, F(extcs flag), & I runs on toggle clicks (<0.05 ms)
  const safetyReport: WorkspaceSafetyReport = useMemo(
    () =>
      finalizeWorkspaceSafetyReport({
        base: binarySafetyBase,
        hasBinaryBuffer: Boolean(activeBinaryBytesForSafety && activeBinaryBytesForSafety.byteLength > 0),
        activeSolutions: activeProject.activeSolutions,
        disabledDtcs: activeProject.disabledDtcs,
        repairCompliance,
        programmingAttestation,
        provisionalExternalFlasher: activeProvisionalExtForSafety,
      }),
    [
      binarySafetyBase,
      activeBinaryBytesForSafety,
      activeProject.activeSolutions,
      activeProject.disabledDtcs,
      repairCompliance,
      programmingAttestation,
      activeProvisionalExtForSafety,
    ]
  );

  // Latest-value refs so click handlers keep stable identities and never break React.memo on panels
  const activeProjectRef = useRef<TuningProject>(activeProject);
  activeProjectRef.current = activeProject;
  const safetyReportRef = useRef<WorkspaceSafetyReport>(safetyReport);
  safetyReportRef.current = safetyReport;
  const repairComplianceRef = useRef<AuthorizedRepairCompliance>(repairCompliance);
  repairComplianceRef.current = repairCompliance;
  const profileRef = useRef<UserProfile>(profile);
  profileRef.current = profile;

  // Listen to Firebase Auth state ONLY (never read/write /users for unapproved accounts)
  useEffect(() => {
    // Complete any pending redirect sign-in (e.g., when browser blocked popups on Windows desktop)
    void consumeGoogleRedirectResult().catch((err: unknown) => {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: string }).code ?? '')
          : '';
      if (code === 'auth/unauthorized-domain') {
        const isIp = typeof window !== 'undefined' && window.location.hostname === '127.0.0.1';
        setSyncError(
          isIp
            ? 'Google Sign-In requires http://localhost:25340/#app instead of 127.0.0.1. Click "Switch to localhost" above.'
            : 'This domain is not authorized for Google Sign-In in Firebase.'
        );
      } else if (code && code !== 'auth/popup-closed-by-user') {
        setSyncError('Google sign-in could not complete. Please try again.');
      }
    });

    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser((prev) => {
        if (prev?.uid !== nextUser?.uid) {
          bootstrappedUidRef.current = null;
          setProfileReady(false);
        }
        return nextUser;
      });
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Customer self-registration & administrator approval gate
  const access = useCustomerAccess({
    user,
    authReady,
    soundEnabled: profile.soundEnabled,
    showToast,
  });

  const resetLocalWorkspaceState = useCallback(() => {
    setProfile({
      uid: 'local',
      displayName: 'Local Session',
      initials: 'AT',
      tokens: INITIAL_USER_TOKENS,
      plan: 'pro',
      soundEnabled: true,
      activeProjectId: '',
    });
    supersededProjectIdsRef.current.clear();
    binaryBuffersRef.current.clear();
    originalBaselineRef.current.clear();
    setAnalysisByProjectId({});
    setImportResultByProjectId({});
    setRomRegionsByProjectId({});
    setProvisionalExternalFlasherByProjectId({});
    setSha256ByProjectId({});
    setMatchedBaselineByProjectId({});
    setBackupShaByProjectId({});
    setProjects([]);
    setActiveProjectId('');
    setLogs([]);
    setOrders([]);
  }, []);

  const approvedStartingTokens = access.registration?.startingTokens ?? 0;
  const approvedFullName = access.registration?.fullName ?? '';

  // One-time sequential parent-first bootstrap ONLY after access is approved
  useEffect(() => {
    if (!authReady || !user || !access.accessGranted) {
      setProfileReady(false);
      if (
        !user ||
        access.accessState === 'unregistered' ||
        access.accessState === 'pending' ||
        access.accessState === 'rejected' ||
        access.accessState === 'suspended'
      ) {
        bootstrappedUidRef.current = null;
        resetLocalWorkspaceState();
      }
      return;
    }

    if (bootstrappedUidRef.current === user.uid) {
      setProfileReady(true);
      return;
    }

    let cancelled = false;
    setProfileReady(false);
    bootstrappedUidRef.current = user.uid;

    const runBootstrap = async () => {
      const targetUid = user.uid;
      const userDocPath = `users/${targetUid}`;
      const userRef = doc(db, 'users', targetUid);

      let userExists = false;
      let existingPlan: string = 'pro';
      let existingTokens = INITIAL_USER_TOKENS;
      let existingAdminGranted = false;
      let storedActiveId = '';
      try {
        const snap = await getDoc(userRef);
        if (snap.exists()) {
          userExists = true;
          const d = snap.data();
          existingPlan = d.plan === 'pro' ? 'pro' : 'standard';
          existingTokens = Math.max(0, Math.round(Number(d.tokens ?? 0)));
          existingAdminGranted = d.adminGranted === true;
          const rawActive = d.activeProjectId;
          if (typeof rawActive === 'string' && rawActive.length > 0) {
            storedActiveId = rawActive;
          }
        }
      } catch (err) {
        bootstrappedUidRef.current = null;
        if (!cancelled) setSyncError('Unable to read synced profile.');
        handleFirestoreError(err, OperationType.GET, userDocPath);
      }

      if (cancelled) return;

      if (!userExists) {
        const safeDisplayName =
          (approvedFullName || user.displayName || user.email || '').trim().slice(0, 80) ||
          'Tuner';
        let initialTokens = MAX_SIGNIN_STARTING_TOKENS;
        if (!access.isAdmin) {
          let serverStartingTokens = approvedStartingTokens;
          let hasExplicitStart = access.registration?.status === 'approved';
          try {
            const regSnap = await getDoc(doc(db, 'registrations', targetUid));
            if (regSnap.exists() && regSnap.data().status === 'approved') {
              hasExplicitStart = true;
              const rawStart = Number(regSnap.data().startingTokens ?? 0);
              if (Number.isFinite(rawStart) && rawStart >= 0) {
                serverStartingTokens = Math.min(MAX_SIGNIN_STARTING_TOKENS, Math.round(rawStart));
              }
            }
          } catch {
            // Fall back to snapshot-derived startingTokens if registration read fails transiently
          }
          initialTokens = hasExplicitStart
            ? Math.min(MAX_SIGNIN_STARTING_TOKENS, Math.max(0, serverStartingTokens))
            : MAX_SIGNIN_STARTING_TOKENS;
        }
        try {
          await setDoc(userRef, {
            uid: targetUid,
            displayName: safeDisplayName,
            initials: deriveInitialsFromLabel(safeDisplayName),
            tokens: initialTokens,
            plan: 'pro',
            soundEnabled: true,
            activeProjectId: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          bootstrappedUidRef.current = null;
          if (!cancelled) setSyncError('Unable to create synced profile. Click Retry to reconnect.');
          handleFirestoreError(err, OperationType.CREATE, userDocPath);
        }
      } else {
        const shouldClampSignInCap =
          !access.isAdmin && !existingAdminGranted && existingTokens > MAX_SIGNIN_STARTING_TOKENS;
        if (existingPlan !== 'pro' || shouldClampSignInCap) {
          const patch: Record<string, unknown> = {
            updatedAt: serverTimestamp(),
          };
          if (existingPlan !== 'pro') {
            patch.plan = 'pro';
          }
          if (shouldClampSignInCap) {
            patch.tokens = MAX_SIGNIN_STARTING_TOKENS;
          }
          try {
            await updateDoc(userRef, patch);
          } catch {
            // Non-blocking: let the user enter their workspace even if sync normalization is skipped
          }
        }
      }

      if (cancelled) return;

      // Remove legacy auto-seeded untouched sample project if present from an earlier version
      if (userExists) {
        try {
          const legacyRef = doc(db, 'users', targetUid, 'projects', 'carense-medg17-9-8');
          const legacySnap = await getDoc(legacyRef);
          if (legacySnap.exists()) {
            const ld = legacySnap.data();
            const isUntouchedLegacySeed =
              Number(ld.revisionCount ?? 0) === 0 &&
              (!Array.isArray(ld.activeSolutions) || ld.activeSolutions.length === 0) &&
              (!Array.isArray(ld.disabledDtcs) || ld.disabledDtcs.length === 0);
            if (isUntouchedLegacySeed) {
              await deleteDoc(legacyRef);
              if (storedActiveId === 'carense-medg17-9-8') {
                storedActiveId = '';
                await updateDoc(userRef, {
                  activeProjectId: '',
                  updatedAt: serverTimestamp(),
                });
              }
            }
          }
        } catch {
          // Non-blocking cleanup
        }
      }

      if (cancelled) return;

      // Resolve active project ONLY from real user-uploaded/synced projects (never pre-seed a built-in ECU file)
      if (userExists && storedActiveId) {
        const activeProjPath = `users/${targetUid}/projects/${storedActiveId}`;
        let activeProjExists = false;
        try {
          const activeSnap = await getDoc(doc(db, 'users', targetUid, 'projects', storedActiveId));
          activeProjExists = activeSnap.exists();
        } catch (err) {
          bootstrappedUidRef.current = null;
          if (!cancelled) setSyncError('Unable to check active project.');
          handleFirestoreError(err, OperationType.GET, activeProjPath);
        }

        if (cancelled) return;

        if (!activeProjExists) {
          let fallbackExistingId = '';
          const listPath = `users/${targetUid}/projects`;
          try {
            const existingSnap = await getDocs(
              query(
                collection(db, 'users', targetUid, 'projects'),
                where('ownerId', '==', targetUid),
                limit(1)
              )
            );
            if (!existingSnap.empty) {
              fallbackExistingId = existingSnap.docs[0].id;
            }
          } catch (err) {
            bootstrappedUidRef.current = null;
            if (!cancelled) setSyncError('Unable to list synced projects.');
            handleFirestoreError(err, OperationType.LIST, listPath);
          }

          if (cancelled) return;

          try {
            await updateDoc(userRef, {
              activeProjectId: fallbackExistingId,
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            bootstrappedUidRef.current = null;
            if (!cancelled) setSyncError('Unable to restore active project pointer.');
            handleFirestoreError(err, OperationType.UPDATE, userDocPath);
          }
        }
      } else if (userExists && !storedActiveId) {
        try {
          const existingSnap = await getDocs(
            query(
              collection(db, 'users', targetUid, 'projects'),
              where('ownerId', '==', targetUid),
              limit(1)
            )
          );
          if (!existingSnap.empty && !cancelled) {
            await updateDoc(userRef, {
              activeProjectId: existingSnap.docs[0].id,
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // Non-blocking
        }
      }

      if (!cancelled) {
        setSyncError(null);
        setProfileReady(true);
      }
    };

    void runBootstrap();

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    user,
    access.accessGranted,
    access.accessState,
    access.isAdmin,
    approvedStartingTokens,
    approvedFullName,
    retryNonce,
    resetLocalWorkspaceState,
  ]);

  const uid = access.accessGranted ? (user?.uid ?? null) : null;
  const accessGrantedRef = useRef(access.accessGranted);
  accessGrantedRef.current = access.accessGranted;

  const handleListenerError = useCallback(
    (err: unknown, op: OperationType, path: string, targetUid: string) => {
      if (!auth.currentUser || auth.currentUser.uid !== targetUid || !accessGrantedRef.current) {
        return;
      }
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code ?? '').toLowerCase()
          : '';
      if (code.includes('permission-denied')) {
        void getDoc(doc(db, 'registrations', targetUid))
          .then((snap) => {
            if (snap.exists() && snap.data().status !== 'approved') {
              setProfileReady(false);
              return;
            }
            handleFirestoreError(err, op, path);
          })
          .catch(() => {
            handleFirestoreError(err, op, path);
          });
        return;
      }
      handleFirestoreError(err, op, path);
    },
    []
  );

  // Real-time listener: User Profile
  useEffect(() => {
    if (!authReady || !access.accessGranted || !profileReady || !uid) return;
    const path = `users/${uid}`;
    const unsub = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        setProfile({
          uid: String(d.uid ?? uid),
          displayName: String(d.displayName ?? 'Tuner'),
          initials: String(d.initials ?? 'AT'),
          tokens: Number(d.tokens ?? INITIAL_USER_TOKENS),
          plan: d.plan === 'pro' ? 'pro' : 'standard',
          soundEnabled: Boolean(d.soundEnabled ?? true),
          activeProjectId: typeof d.activeProjectId === 'string' ? d.activeProjectId : '',
        });
        if (typeof d.activeProjectId === 'string') {
          const pending = pendingActiveIdRef.current;
          if (!pending || pending === d.activeProjectId) {
            pendingActiveIdRef.current = null;
            setActiveProjectId(d.activeProjectId);
          }
        }
      },
      (err) => {
        handleListenerError(err, OperationType.GET, path, uid);
      }
    );
    return unsub;
  }, [authReady, access.accessGranted, profileReady, uid, handleListenerError]);

  // Real-time listener: Synced Projects
  useEffect(() => {
    if (!authReady || !access.accessGranted || !profileReady || !uid) return;
    const path = `users/${uid}/projects`;
    const q = query(
      collection(db, 'users', uid, 'projects'),
      where('ownerId', '==', uid),
      limit(30)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (snap.empty) {
          projectsRef.current = [];
          setProjects([]);
          setActiveProjectId('');
          return;
        }
        const presentIds = new Set(snap.docs.map((d) => d.id));
        for (const id of Array.from(supersededProjectIdsRef.current)) {
          if (!presentIds.has(id)) {
            supersededProjectIdsRef.current.delete(id);
          }
        }
        const visibleDocs = snap.docs.filter((d) => !supersededProjectIdsRef.current.has(d.id));
        if (visibleDocs.length === 0) {
          projectsRef.current = [];
          setProjects([]);
          setActiveProjectId('');
          return;
        }

        const next: TuningProject[] = visibleDocs
          .map((d) => {
            // Preserve local optimistic state while a debounced calibration write is pending for this project
            if (pendingCalibrationSyncRef.current.has(d.id)) {
              const localPending = pendingCalibrationSyncRef.current.get(d.id)?.fullProj;
              if (localPending) return localPending;
            }
            const data = d.data();
            const hydratedEcuId = String(data.ecuId ?? 'MEDG17.9.8');
            const isUnknownHydrated = hydratedEcuId === 'UNKNOWN_ECU';
            const rawSw = String(data.softwareVersion ?? '');
            return {
              id: d.id,
              ownerId: String(data.ownerId ?? uid),
              brandId: data.brandId,
              ecuId: hydratedEcuId,
              fuelType: data.fuelType === 'DIESEL' ? ('DIESEL' as const) : ('PETROL' as const),
              softwareVersion:
                isUnknownHydrated && (rawSw === 'NOT_IDENTIFIED' || rawSw === 'UNIDENTIFIED')
                  ? ''
                  : rawSw,
              fileName: String(data.fileName ?? ''),
              fileSizeBytes: Number(data.fileSizeBytes ?? 1572864),
              baseSeedHex: String(data.baseSeedHex ?? '3F2A7D10'),
              activeSolutions: isUnknownHydrated ? [] : sanitizeSolutions(data.activeSolutions),
              customTunes: isUnknownHydrated
                ? structuredClone(DEFAULT_CUSTOM_TUNES)
                : sanitizeCustomTunes(
                    (data.customTunes as CustomTunesConfig | undefined) ??
                      structuredClone(DEFAULT_CUSTOM_TUNES)
                  ),
              disabledDtcs: isUnknownHydrated
                ? []
                : Array.isArray(data.disabledDtcs)
                  ? data.disabledDtcs
                      .map((c: unknown) => String(c ?? '').trim().toUpperCase().slice(0, 16))
                      .filter((c: string) => c.length >= 2)
                      .slice(0, 250)
                  : [],
              totalDtcCount: isUnknownHydrated ? 0 : Number(data.totalDtcCount ?? 412),
              baseDisabledDtcCount: isUnknownHydrated ? 0 : Number(data.baseDisabledDtcCount ?? 0),
              checksumStatus: data.checksumStatus === 'incorrect' ? ('incorrect' as const) : ('correct' as const),
              checksumBlocks: sanitizeChecksumBlocks(data.checksumBlocks),
              revisionCount: Number(data.revisionCount ?? 0),
              status: data.status ?? 'draft',
              updatedAtMs: toMillis(data.updatedAt),
            };
          })
          .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        projectsRef.current = next;
        setProjects(next);
      },
      (err) => {
        handleListenerError(err, OperationType.LIST, path, uid);
      }
    );
    return unsub;
  }, [authReady, access.accessGranted, profileReady, uid, handleListenerError]);

  // Real-time listener: Action Logs for active project
  useEffect(() => {
    if (!authReady || !access.accessGranted || !profileReady || !uid) return;
    if (!activeProjectId) {
      setLogs([]);
      return;
    }
    const path = `users/${uid}/projects/${activeProjectId}/logs`;
    const q = query(
      collection(db, 'users', uid, 'projects', activeProjectId, 'logs'),
      where('ownerId', '==', uid),
      where('projectId', '==', activeProjectId),
      limit(60)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const next: ActionLogItem[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: String(data.ownerId ?? uid),
              projectId: String(data.projectId ?? activeProjectId),
              timeLabel: String(data.timeLabel ?? '00:00:00'),
              message: String(data.message ?? ''),
              category: (data.category as LogCategory) ?? 'file',
              createdAtMs: toMillis(data.createdAt),
            };
          });
        const pendingItems = pendingLogsRef.current.get(activeProjectId)?.items ?? [];
        const seenIds = new Set(next.map((item) => item.id));
        const merged = [
          ...pendingItems.filter((item) => !seenIds.has(item.id)),
          ...next,
        ]
          .sort((a, b) => {
            if (b.createdAtMs !== a.createdAtMs) return b.createdAtMs - a.createdAtMs;
            return b.id.localeCompare(a.id);
          })
          .slice(0, 60);
        setLogs(merged);
      },
      (err) => {
        handleListenerError(err, OperationType.LIST, path, uid);
      }
    );
    return unsub;
  }, [authReady, access.accessGranted, profileReady, uid, activeProjectId, handleListenerError]);

  // Real-time listener: Checkout Order history
  useEffect(() => {
    if (!authReady || !access.accessGranted || !profileReady || !uid) return;
    const path = `users/${uid}/orders`;
    const q = query(
      collection(db, 'users', uid, 'orders'),
      where('ownerId', '==', uid),
      limit(30)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const next: CheckoutOrder[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: String(data.ownerId ?? uid),
              projectId: String(data.projectId ?? ''),
              summary: String(data.summary ?? ''),
              ecuId: String(data.ecuId ?? ''),
              fileName: String(data.fileName ?? ''),
              tokenCost: Number(data.tokenCost ?? 0),
              orderType: data.orderType ?? 'export',
              status: 'completed' as const,
              createdAtMs: toMillis(data.createdAt),
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setOrders(next);
      },
      (err) => {
        handleListenerError(err, OperationType.LIST, path, uid);
      }
    );
    return unsub;
  }, [authReady, access.accessGranted, profileReady, uid, handleListenerError]);

  // Flush queued action-log writes in a single Firestore batch per project
  const flushPendingLogs = useCallback(async (projectId?: string) => {
    if (pendingLogsTimerRef.current) {
      window.clearTimeout(pendingLogsTimerRef.current);
      pendingLogsTimerRef.current = undefined;
    }
    const entries = projectId
      ? (() => {
          const entry = pendingLogsRef.current.get(projectId);
          return entry ? [[projectId, entry] as const] : [];
        })()
      : Array.from(pendingLogsRef.current.entries());
    if (entries.length === 0) return;

    await Promise.all(
      entries.map(async ([pid, entry]) => {
        pendingLogsRef.current.delete(pid);
        const pendingCreate = pendingProjectCreatesRef.current.get(pid);
        if (pendingCreate) {
          await pendingCreate.catch(() => undefined);
        }
        try {
          const batch = writeBatch(db);
          for (const item of entry.items.slice(0, 40)) {
            batch.set(doc(db, 'users', entry.targetUid, 'projects', pid, 'logs', item.id), {
              ownerId: entry.targetUid,
              projectId: pid,
              timeLabel: item.timeLabel,
              message: item.message,
              category: item.category,
              createdAt: serverTimestamp(),
            });
          }
          await batch.commit();
        } catch (err) {
          const firstId = entry.items[0]?.id ?? 'batch';
          handleFirestoreError(
            err,
            OperationType.CREATE,
            `users/${entry.targetUid}/projects/${pid}/logs/${firstId}`
          );
        }
      })
    );
  }, []);

  // Internal helper: append log entry optimistically and coalesce Firestore writes so rapid clicks never trigger snapshot storms
  const appendLog = useCallback(
    (projectId: string, message: string, category: LogCategory) => {
      const safeMsg = message.trim().slice(0, 160) || 'Action recorded';
      const timeLabel = formatTimeLabel();
      const seq = (logSeqRef.current += 1);
      const createdAtMs = Date.now();
      const logId = makeSafeDocId(`log-${createdAtMs}-${seq}`);
      const item: ActionLogItem = {
        id: logId,
        ownerId: uid ?? 'local',
        projectId,
        timeLabel,
        message: safeMsg,
        category,
        createdAtMs,
      };

      if (activeProjectIdRef.current === projectId || !activeProjectIdRef.current) {
        setLogs((prev) => [item, ...prev.slice(0, 59)]);
      }

      if (!uid) return;

      const existing = pendingLogsRef.current.get(projectId);
      if (existing) {
        existing.items.unshift(item);
        if (existing.items.length > 40) existing.items.length = 40;
      } else {
        pendingLogsRef.current.set(projectId, {
          targetUid: uid,
          items: [item],
        });
      }

      if (pendingLogsTimerRef.current) {
        window.clearTimeout(pendingLogsTimerRef.current);
      }
      pendingLogsTimerRef.current = window.setTimeout(() => {
        void flushPendingLogs();
      }, 800);
    },
    [uid, flushPendingLogs]
  );

  // Shared project write helper: attempts fast partial updateDoc, and on not-found or
  // permission-denied (which Firestore returns when updating a non-existent doc or legacy schema),
  // inspects the doc once and repairs/creates it with a full sanitized payload.
  const persistProjectUpdate = useCallback(
    async (
      targetUid: string,
      fullProj: TuningProject,
      patchFields: Record<string, unknown>,
      errorLabel: string
    ) => {
      const pendingCreate = pendingProjectCreatesRef.current.get(fullProj.id);
      if (pendingCreate) {
        await pendingCreate.catch(() => undefined);
      }

      const path = `users/${targetUid}/projects/${fullProj.id}`;
      const projDocRef = doc(db, 'users', targetUid, 'projects', fullProj.id);
      try {
        await updateDoc(projDocRef, patchFields);
        return;
      } catch (err) {
        if (isFirestoreNotFound(err) || isFirestorePermissionDenied(err)) {
          let existingCreatedAt: unknown = undefined;
          let docExists = false;
          try {
            const snap = await getDoc(projDocRef);
            docExists = snap.exists();
            if (docExists) {
              existingCreatedAt = snap.data()?.createdAt;
            }
          } catch {
            // If existence probe fails, fall through and still attempt sanitized setDoc
          }

          try {
            await setDoc(
              projDocRef,
              buildProjectDocPayload(
                targetUid,
                fullProj,
                docExists ? existingCreatedAt : undefined
              )
            );
            return;
          } catch (healErr) {
            let toastReason = formatSyncErrorReason(healErr, errorLabel);
            if (isFirestorePermissionDenied(healErr) && !access.isAdmin) {
              try {
                const regSnap = await getDoc(doc(db, 'registrations', targetUid));
                const regStatus = regSnap.exists() ? String(regSnap.data()?.status ?? '') : 'unregistered';
                if (regStatus !== 'approved') {
                  toastReason =
                    regStatus === 'suspended'
                      ? 'Account suspended — contact administrator'
                      : 'Account awaiting administrator approval';
                }
              } catch {
                // Keep standard formatted reason if registration check fails
              }
            }
            showToast('Cloud sync failed', toastReason, 'error');
            handleFirestoreError(
              healErr,
              docExists ? OperationType.UPDATE : OperationType.CREATE,
              path
            );
          }
        } else {
          showToast(
            'Cloud sync failed',
            formatSyncErrorReason(err, errorLabel),
            'error'
          );
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
      }
    },
    [access.isAdmin, showToast]
  );

  // Flush any coalesced background calibration Firestore write(s) immediately
  const flushPendingCalibrationSync = useCallback(
    async (projectId?: string) => {
      const targets = projectId
        ? (() => {
            const entry = pendingCalibrationSyncRef.current.get(projectId);
            return entry ? [[projectId, entry] as const] : [];
          })()
        : Array.from(pendingCalibrationSyncRef.current.entries());
      if (targets.length === 0) return;

      await Promise.all(
        targets.map(async ([pid, entry]) => {
          window.clearTimeout(entry.timer);
          pendingCalibrationSyncRef.current.delete(pid);
          await persistProjectUpdate(
            entry.targetUid,
            entry.fullProj,
            entry.patchFields,
            'Could not save calibration change'
          );
        })
      );
    },
    [persistProjectUpdate]
  );

  // Flush queued calibration and log writes before page close or unmount
  useEffect(() => {
    const onBeforeUnload = () => {
      void flushPendingCalibrationSync();
      void flushPendingLogs();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      void flushPendingCalibrationSync();
      void flushPendingLogs();
    };
  }, [flushPendingCalibrationSync, flushPendingLogs]);

  // Commit a calibration mutation (solutions / customTunes / disabledDtcs)
  // Updates React state synchronously (<1 ms) and coalesces Firestore writes on rapid clicks.
  const commitCalibration = useCallback(
    (
      nextSolutions: SolutionId[],
      nextTunes: CustomTunesConfig,
      nextDisabledDtcs: string[],
      logMessage: string,
      category: LogCategory,
      baseProjectOverride?: TuningProject
    ) => {
      const current =
        baseProjectOverride ??
        projectsRef.current.find((p) => p.id === activeProjectIdRef.current) ??
        projectsRef.current[0] ??
        activeProjectRef.current;
      if (current.ecuId === 'UNKNOWN_ECU') {
        return;
      }
      const ecu = findEcuById(current.ecuId);
      const cleanSolutions = sanitizeSolutions(nextSolutions);
      const cleanTunes = sanitizeCustomTunes(nextTunes);
      const cleanDtcs = nextDisabledDtcs
        .map((c) => c.trim().toUpperCase().slice(0, 16))
        .filter((c) => c.length >= 2)
        .slice(0, 250);
      const evalResult = evaluateChecksumBlocks({
        ecu,
        baseSeedHex: current.baseSeedHex,
        activeSolutions: cleanSolutions,
        customTunes: cleanTunes,
        disabledDtcs: cleanDtcs,
        previousBlocks: current.checksumBlocks,
      });
      const cleanBlocks = sanitizeChecksumBlocks(evalResult.blocks);

      const updated: TuningProject = {
        ...current,
        ownerId: uid ?? current.ownerId,
        activeSolutions: cleanSolutions,
        customTunes: cleanTunes,
        disabledDtcs: cleanDtcs,
        checksumStatus: evalResult.status,
        checksumBlocks: cleanBlocks,
        status: 'draft',
        updatedAtMs: Date.now(),
      };

      // Instant optimistic local state + synchronous ref update so rapid consecutive clicks never lag or drop edits
      const nextList = projectsRef.current.map((p) => (p.id === updated.id ? updated : p));
      projectsRef.current = nextList;
      setProjects(nextList);

      // Coalesced optimistic log append (batched to Firestore after 800 ms idle)
      appendLog(updated.id, logMessage, category);

      if (!uid) return;

      // Coalesce rapid clicks into a single Firestore update after 450 ms idle
      const existing = pendingCalibrationSyncRef.current.get(updated.id);
      if (existing) {
        window.clearTimeout(existing.timer);
      }
      const patchFields: Record<string, unknown> = {
        ownerId: uid,
        activeSolutions: cleanSolutions,
        customTunes: cleanTunes,
        disabledDtcs: cleanDtcs,
        checksumStatus: evalResult.status,
        checksumBlocks: cleanBlocks,
        status: 'draft',
        updatedAt: serverTimestamp(),
      };
      const timer = window.setTimeout(() => {
        const entry = pendingCalibrationSyncRef.current.get(updated.id);
        if (!entry) return;
        pendingCalibrationSyncRef.current.delete(updated.id);
        void persistProjectUpdate(
          entry.targetUid,
          entry.fullProj,
          entry.patchFields,
          'Could not save calibration change'
        );
      }, 450);
      pendingCalibrationSyncRef.current.set(updated.id, {
        timer,
        targetUid: uid,
        fullProj: updated,
        patchFields,
      });
    },
    [uid, appendLog, persistProjectUpdate]
  );

  // Toggle single Solution card (reference-stable so TuningPanel React.memo never breaks on clicks)
  const toggleSolution = useCallback(
    (id: SolutionId) => {
      const current =
        projectsRef.current.find((p) => p.id === activeProjectIdRef.current) ??
        projectsRef.current[0] ??
        activeProjectRef.current;
      const ecu = findEcuById(current.ecuId);
      const def = SOLUTIONS_CATALOG.find((s) => s.id === id);
      if (!def) return;
      const curProfile = profileRef.current;
      const lock = isSolutionLocked(def, ecu, curProfile.plan);
      if (lock.locked) {
        playTone(curProfile.soundEnabled, 'locked');
        return;
      }

      const hasBytes = binaryBuffersRef.current.has(current.id);
      const exists = current.activeSolutions.includes(id);

      let activeCap: ReturnType<typeof evaluateSolutionCapabilities>[SolutionId] | undefined;
      if (!exists) {
        const solCaps = evaluateSolutionCapabilities({
          ecu,
          detectedSw: detectionByProjectId[current.id]?.detectedSw,
          oemDtcScan: dtcScanCacheRef.current.get(current.id)?.result ?? null,
        });
        activeCap = solCaps[id];
        if (activeCap && !activeCap.supported) {
          playTone(curProfile.soundEnabled, 'locked');
          showToast(
            `${def.label} unavailable`,
            activeCap.reason ?? 'Not fitted or not present in this ECU file',
            'info'
          );
          return;
        }
      }

      if (hasBytes && !exists) {
        const sr = safetyReportRef.current;
        const modVal = evaluateModificationValidationEngine({
          ecu,
          ecuIdentified: sr.identification.identified,
          fileValid: sr.fileValidityStatus === 'FILE VALID',
          activeSolutions: current.activeSolutions,
          disabledDtcs: current.disabledDtcs,
          calibrationReport: sr.calibrationReport,
          repairCompliance: repairComplianceRef.current,
          candidateAddSolution: id,
        });
        if (!modVal.allowed) {
          playTone(curProfile.soundEnabled, 'locked');
          showToast(
            modVal.status === 'SAFETY VALIDATION FAILED'
              ? 'SAFETY VALIDATION FAILED'
              : 'Modification blocked',
            modVal.errors[0] ?? 'Operation blocked by ECU safety validation engine',
            'error'
          );
          appendLog(
            current.id,
            `${modVal.status} · ${def.label} blocked (${modVal.errors[0] ?? 'unverified'})`.slice(0, 160),
            'solution'
          );
          return;
        }
      }

      const next = exists
        ? current.activeSolutions.filter((s) => s !== id)
        : [...current.activeSolutions, id];

      playTone(curProfile.soundEnabled, exists ? 'toggle_off' : 'toggle_on');

      const countInRom =
        activeCap?.source === 'binary_verified' && activeCap.presentDtcCount !== null
          ? activeCap.presentDtcCount
          : null;
      const msg = exists
        ? `${def.label} OFF`
        : countInRom !== null
          ? `${def.label} ON · −${countInRom} DTC${countInRom === 1 ? '' : 's'} in ROM`
          : def.dtcCount > 0
            ? `${def.label} ON · −${def.dtcCount} DTCs`
            : `${def.label} ON`;

      commitCalibration(next, current.customTunes, current.disabledDtcs, msg, 'solution', current);
    },
    [showToast, appendLog, commitCalibration, detectionByProjectId]
  );

  // Apply Custom Tune configuration
  const applyCustomTune = useCallback(
    (nextTunes: CustomTunesConfig, logMessage: string) => {
      const current =
        projectsRef.current.find((p) => p.id === activeProjectIdRef.current) ??
        projectsRef.current[0] ??
        activeProjectRef.current;
      const ecu = findEcuById(current.ecuId);
      const curProfile = profileRef.current;
      const sr = safetyReportRef.current;
      if (current.ecuId === 'UNKNOWN_ECU' || (binaryBuffersRef.current.has(current.id) && !sr.identification.identified)) {
        playTone(curProfile.soundEnabled, 'locked');
        showToast(
          'UNKNOWN MANUFACTURER · NOT IDENTIFIED',
          'Cannot modify an unidentified ECU binary.',
          'error'
        );
        return;
      }
      if (binaryBuffersRef.current.has(current.id)) {
        const modVal = evaluateModificationValidationEngine({
          ecu,
          ecuIdentified: sr.identification.identified,
          fileValid: sr.fileValidityStatus === 'FILE VALID',
          activeSolutions: current.activeSolutions,
          disabledDtcs: current.disabledDtcs,
          calibrationReport: sr.calibrationReport,
          repairCompliance: repairComplianceRef.current,
        });
        if (sr.fileValidityStatus === 'FILE CORRUPTED' || !sr.identification.identified) {
          playTone(curProfile.soundEnabled, 'locked');
          showToast(
            sr.fileValidityStatus === 'FILE CORRUPTED' ? 'FILE CORRUPTED' : 'UNKNOWN ECU',
            modVal.errors[0] ?? 'Cannot modify unidentified or corrupted ECU file',
            'error'
          );
          return;
        }
      }
      const keys: Array<keyof CustomTunesConfig> = [
        'stage',
        'pops',
        'hardcut',
        'rpm',
        'speed',
        'idle',
        'fan',
      ];
      const newlyEnabledKeys = keys.filter(
        (k) => nextTunes[k].enabled && !current.customTunes[k].enabled
      );
      if (newlyEnabledKeys.length > 0) {
        const liveBuf = binaryBuffersRef.current.get(current.id) ?? null;
        const baseBuf = originalBaselineRef.current.get(current.id) ?? null;
        const source =
          baseBuf && liveBuf && baseBuf.byteLength === liveBuf.byteLength
            ? baseBuf
            : liveBuf;
        const regions = romRegionsByProjectId[current.id];
        const excludedRanges: Array<[number, number]> = [];
        if (regions) {
          for (const r of regions) {
            excludedRanges.push([r.sumloc, r.sumloc + 4]);
            if (r.algo !== 'sum5aa5') {
              excludedRanges.push([r.xorloc, r.xorloc + 4]);
            }
          }
        }
        const caps = scanOemCustomTuneCapabilities(source, ecu, excludedRanges);
        const blockedKey = newlyEnabledKeys.find((k) => !caps[k]?.supported);
        if (blockedKey) {
          const reason = caps[blockedKey]?.reason ?? 'Not supported in this ECU file';
          playTone(curProfile.soundEnabled, 'locked');
          showToast('Module unavailable', reason, 'info');
          return;
        }
      }
      playTone(curProfile.soundEnabled, 'toggle_on');
      commitCalibration(current.activeSolutions, nextTunes, current.disabledDtcs, logMessage, 'tune', current);
    },
    [showToast, commitCalibration, romRegionsByProjectId]
  );

  // Toggle individual OBD-II DTC (reference-stable so DtcPanel React.memo never breaks on clicks)
  const toggleDtc = useCallback(
    (code: string) => {
      const normalized = code.trim().toUpperCase().slice(0, 12);
      if (normalized.length < 2) return;
      const current =
        projectsRef.current.find((p) => p.id === activeProjectIdRef.current) ??
        projectsRef.current[0] ??
        activeProjectRef.current;
      const curProfile = profileRef.current;
      if (current.ecuId === 'UNKNOWN_ECU') {
        playTone(curProfile.soundEnabled, 'locked');
        showToast(
          'UNKNOWN MANUFACTURER · NOT IDENTIFIED',
          'DTC table is unavailable until ECU manufacturer and controller are verified.',
          'error'
        );
        return;
      }
      const exists = current.disabledDtcs.includes(normalized);
      if (!exists && binaryBuffersRef.current.has(current.id)) {
        const ecu = findEcuById(current.ecuId);
        const sr = safetyReportRef.current;
        const modVal = evaluateModificationValidationEngine({
          ecu,
          ecuIdentified: sr.identification.identified,
          fileValid: sr.fileValidityStatus === 'FILE VALID',
          activeSolutions: current.activeSolutions,
          disabledDtcs: current.disabledDtcs,
          calibrationReport: sr.calibrationReport,
          repairCompliance: repairComplianceRef.current,
          candidateDisableDtc: normalized,
        });
        if (sr.fileValidityStatus === 'FILE CORRUPTED' || !sr.identification.identified) {
          playTone(curProfile.soundEnabled, 'locked');
          showToast(
            sr.fileValidityStatus === 'FILE CORRUPTED' ? 'FILE CORRUPTED' : 'UNKNOWN ECU',
            modVal.errors[0] ?? 'DTC mask edit blocked until ECU is verified',
            'error'
          );
          return;
        }
      }
      const next = exists
        ? current.disabledDtcs.filter((c) => c !== normalized)
        : [...current.disabledDtcs, normalized];

      playTone(curProfile.soundEnabled, exists ? 'toggle_off' : 'toggle_on');
      commitCalibration(
        current.activeSolutions,
        current.customTunes,
        next,
        exists ? `DTC ${normalized} restored` : `DTC ${normalized} turned off`,
        'dtc',
        current
      );
    },
    [showToast, commitCalibration]
  );

  // Batch disable DTCs
  const batchDisableDtcs = useCallback(
    (codes: string[]) => {
      const current =
        projectsRef.current.find((p) => p.id === activeProjectIdRef.current) ??
        projectsRef.current[0] ??
        activeProjectRef.current;
      const curProfile = profileRef.current;
      if (current.ecuId === 'UNKNOWN_ECU') {
        playTone(curProfile.soundEnabled, 'locked');
        showToast(
          'UNKNOWN MANUFACTURER · NOT IDENTIFIED',
          'DTC table is unavailable until ECU manufacturer and controller are verified.',
          'error'
        );
        return;
      }
      if (binaryBuffersRef.current.has(current.id)) {
        const sr = safetyReportRef.current;
        if (sr.fileValidityStatus === 'FILE CORRUPTED' || !sr.identification.identified) {
          playTone(curProfile.soundEnabled, 'locked');
          showToast(
            sr.fileValidityStatus === 'FILE CORRUPTED' ? 'FILE CORRUPTED' : 'UNKNOWN ECU',
            'Batch DTC edit blocked until ECU binary is identified and valid',
            'error'
          );
          return;
        }
      }
      const merged = Array.from(
        new Set([
          ...current.disabledDtcs,
          ...codes
            .map((c) => c.trim().toUpperCase().slice(0, 12))
            .filter((c) => c.length >= 2),
        ])
      ).slice(0, 250);
      const added = merged.length - current.disabledDtcs.length;
      if (added <= 0) return;

      playTone(curProfile.soundEnabled, 'toggle_on');
      commitCalibration(
        current.activeSolutions,
        current.customTunes,
        merged,
        `Batch disabled ${added} DTC${added === 1 ? '' : 's'}`,
        'dtc',
        current
      );
    },
    [showToast, commitCalibration]
  );

  const restoreManualDtcs = useCallback(() => {
    const current =
      projectsRef.current.find((p) => p.id === activeProjectIdRef.current) ??
      projectsRef.current[0] ??
      activeProjectRef.current;
    if (current.ecuId === 'UNKNOWN_ECU' || current.disabledDtcs.length === 0) return;
    playTone(profileRef.current.soundEnabled, 'toggle_off');
    commitCalibration(
      current.activeSolutions,
      current.customTunes,
      [],
      'Manual DTC masks cleared',
      'dtc',
      current
    );
  }, [commitCalibration]);

  const addManualDtcBytePatches = useCallback(
    (newPatches: ManualDtcBytePatch[]) => {
      if (newPatches.length === 0) return;
      const current =
        projectsRef.current.find((p) => p.id === activeProjectIdRef.current) ??
        projectsRef.current[0] ??
        activeProjectRef.current;
      const shaKey = (
        backupShaByProjectId[current.id] ||
        sha256ByProjectId[current.id] ||
        readStoredProjectSha(current.id)
      ).toLowerCase();
      if (!shaKey) {
        showToast('Upload binary first', 'Cannot attach byte offsets without an uploaded .bin file', 'error');
        return;
      }

      const currentSha = (sha256ByProjectId[current.id] || '').toLowerCase();
      setManualBytePatchesBySha((prev) => {
        const existing = [...(prev[shaKey] ?? [])];
        for (const np of newPatches) {
          const cleanCode = np.code.trim().toUpperCase();
          const idx = existing.findIndex(
            (x) => x.code.toUpperCase() === cleanCode && x.offset === np.offset
          );
          const normalized: ManualDtcBytePatch = { ...np, code: cleanCode };
          if (idx >= 0) existing[idx] = normalized;
          else existing.push(normalized);
        }
        const next = { ...prev, [shaKey]: existing };
        if (currentSha && currentSha !== shaKey) {
          next[currentSha] = existing;
        }
        writeJsonStorage(MANUAL_DTC_PATCHES_STORAGE_KEY, next);
        return next;
      });

      // Automatically mark the mapped DTC code(s) as disabled in the active project
      const addedCodes = Array.from(new Set(newPatches.map((p) => p.code.trim().toUpperCase())));
      const nextDisabled = Array.from(
        new Set([...current.disabledDtcs.map((c) => c.trim().toUpperCase()), ...addedCodes])
      );
      if (nextDisabled.length !== current.disabledDtcs.length) {
        commitCalibration(
          current.activeSolutions,
          current.customTunes,
          nextDisabled,
          `Mapped ${addedCodes.slice(0, 4).join(', ')} exact ROM byte offset(s)`,
          'dtc',
          current
        );
      }
      playTone(profileRef.current.soundEnabled, 'toggle_on');
      showToast(
        'Exact byte offset saved',
        `${newPatches.length} patch offset(s) assigned for ${addedCodes.slice(0, 3).join(', ')}`,
        'success'
      );
    },
    [backupShaByProjectId, sha256ByProjectId, commitCalibration, showToast]
  );

  const removeManualDtcBytePatch = useCallback(
    (code: string, offset: number) => {
      const current =
        projectsRef.current.find((p) => p.id === activeProjectIdRef.current) ??
        projectsRef.current[0] ??
        activeProjectRef.current;
      const cleanCode = code.trim().toUpperCase();
      const baseSha = (backupShaByProjectId[current.id] || '').toLowerCase();
      const currSha = (sha256ByProjectId[current.id] || readStoredProjectSha(current.id)).toLowerCase();
      const keys = Array.from(new Set([baseSha, currSha].filter(Boolean)));
      if (keys.length === 0) return;

      setManualBytePatchesBySha((prev) => {
        const next = { ...prev };
        for (const k of keys) {
          const list = prev[k];
          if (!list) continue;
          const filtered = list.filter(
            (x) => !(x.code.toUpperCase() === cleanCode && x.offset === offset)
          );
          if (filtered.length > 0) next[k] = filtered;
          else delete next[k];
        }
        writeJsonStorage(MANUAL_DTC_PATCHES_STORAGE_KEY, next);
        return next;
      });
      playTone(profileRef.current.soundEnabled, 'toggle_off');
      showToast('Byte offset removed', `${cleanCode} @0x${offset.toString(16).toUpperCase().padStart(6, '0')}`, 'info');
    },
    [backupShaByProjectId, sha256ByProjectId, showToast]
  );

  // Update locked real 32-bit ROM checksum regions (from auto-scan, stock .bin, manual hex, or RomRaider XML)
  const setActiveRomRegions = useCallback(
    async (regions: RomChecksumRegion[], note?: string) => {
      const pid = activeProject.id;
      await flushPendingCalibrationSync(pid);
      setRomRegionsByProjectId((prev) => ({ ...prev, [pid]: regions }));
      const rawBuf = binaryBuffersRef.current.get(pid);
      if (!rawBuf) return;

      const ecu = findEcuById(activeProject.ecuId);
      let nextBlocks = createInitialBlocksFromBytes(ecu, rawBuf);
      let nextStatus: 'correct' | 'incorrect' = 'correct';

      if (regions.length > 0) {
        const evals = regions.map((r) => evaluateRomChecksumRegion(rawBuf, r));
        const mapped = romResultsToChecksumBlocks(evals);
        if (mapped.length > 0) {
          nextBlocks = mapped;
          nextStatus = evals.every((e) => e.valid) ? 'correct' : 'incorrect';
        }
      }

      const nextProjStatus = nextStatus === 'incorrect' ? ('draft' as const) : undefined;
      setProjects((prev) =>
        prev.map((p) =>
          p.id === pid
            ? {
                ...p,
                checksumStatus: nextStatus,
                checksumBlocks: nextBlocks,
                ...(nextProjStatus ? { status: nextProjStatus } : {}),
                updatedAtMs: Date.now(),
              }
            : p
        )
      );

      if (note) {
        await appendLog(
          pid,
          `${note} · ${nextStatus === 'correct' ? 'VALID' : 'BAD'}`,
          'checksum'
        );
      }

      if (!uid) return;
      const safeBlocks = sanitizeChecksumBlocks(nextBlocks);
      const latest = projectsRef.current.find((p) => p.id === pid) ?? activeProject;
      await persistProjectUpdate(
        uid,
        {
          ...latest,
          checksumStatus: nextStatus,
          checksumBlocks: safeBlocks,
          ...(nextProjStatus ? { status: nextProjStatus } : {}),
        },
        {
          checksumStatus: nextStatus,
          checksumBlocks: safeBlocks,
          ...(nextProjStatus ? { status: nextProjStatus } : {}),
          updatedAt: serverTimestamp(),
        },
        'Could not update checksum state'
      );
    },
    [activeProject, uid, appendLog, persistProjectUpdate, flushPendingCalibrationSync]
  );

  // Perform genuine checksum correction & calibration byte patching directly on the active ROM buffer
  const applyActiveRomChecksumFix = useCallback(
    async (
      regions: RomChecksumRegion[]
    ): Promise<{
      ok: boolean;
      patchedBytes?: Uint8Array;
      diffCount: number;
      message: string;
    }> => {
      const pid = activeProject.id;
      await flushPendingCalibrationSync(pid);
      const rawBuf = binaryBuffersRef.current.get(pid);
      if (!rawBuf || regions.length === 0) {
        return {
          ok: false,
          diffCount: 0,
          message: 'No uploaded .bin buffer or checksum region available.',
        };
      }

      const latest = projectsRef.current.find((p) => p.id === pid) ?? activeProject;
      const ecu = findEcuById(latest.ecuId);
      const baselineBytes = originalBaselineRef.current.get(pid) ?? null;
      const currentAnalysis = analysisByProjectId[pid];
      const baseSource =
        baselineBytes && currentAnalysis?.source !== 'baseline_diff' ? baselineBytes : rawBuf;

      const beforeEvals = regions.map((r) => evaluateRomChecksumRegion(baseSource, r));
      const patched = patchBinaryBufferWithProject({
        sourceBytes: baseSource,
        project: latest,
        ecu,
        romRegions: regions,
        fixChecksum: true,
        baselineBytes,
      });

      if (!patched.nativeChecksumValid) {
        playTone(profile.soundEnabled, 'locked');
        return {
          ok: false,
          diffCount: patched.appliedNativeDiffs,
          message:
            'Post-write verification failed — check overlapping ranges or skiploc offsets. Original buffer unchanged.',
        };
      }

      const afterEvals = regions.map((r) => evaluateRomChecksumRegion(patched.patchedBytes, r));
      const nextAnalysis = analyzeBinaryCalibrationState({
        bytes: patched.patchedBytes,
        ecu,
        baselineBytes,
        lockedRomRegions: regions,
      });

      binaryBuffersRef.current.set(pid, patched.patchedBytes);
      setBufferVersion((v) => v + 1);
      const nextHash = await computeSha256Hex(patched.patchedBytes);
      setSha256ByProjectId((prev) => ({ ...prev, [pid]: nextHash }));
      writeStoredProjectSha(pid, nextHash);
      void putCachedBinary(nextHash, patched.patchedBytes, {
        fileName: latest.fileName,
        ecuId: ecu.id,
      });
      setRomRegionsByProjectId((prev) => ({ ...prev, [pid]: regions }));
      setAnalysisByProjectId((prev) => ({ ...prev, [pid]: nextAnalysis }));

      const backupHash = backupShaByProjectId[pid];
      if (backupHash) {
        await recordBackupOperation(backupHash, {
          operation: 'CHECKSUM_RECALCULATED',
          ecuId: ecu.id,
          resultingSha256Hex: nextHash,
          note: `Native ROM checksum fixed (${patched.appliedNativeDiffs} DWORDs)`,
        });
        void loadAllImmutableBackups().then(setImmutableBackups).catch(() => undefined);
      }

      const verifiedBlocks = romResultsToChecksumBlocks(afterEvals, beforeEvals);

      setProjects((prev) =>
        prev.map((p) =>
          p.id === pid
            ? {
                ...p,
                checksumStatus: 'correct',
                checksumBlocks: verifiedBlocks,
                updatedAtMs: Date.now(),
              }
            : p
        )
      );

      playTone(profile.soundEnabled, 'success');
      const diffParts: string[] = [];
      for (let i = 0; i < regions.length; i++) {
        const bef = beforeEvals[i];
        const aft = afterEvals[i];
        if (!bef || !aft) continue;
        if (bef.storedSum !== aft.storedSum) {
          diffParts.push(
            `${regions[i].label} SUM @${formatOffsetHex(regions[i].sumloc)} ${formatHex32(bef.storedSum)}→${formatHex32(aft.storedSum)}`
          );
        }
        if (regions[i].algo !== 'sum5aa5' && bef.storedXor !== aft.storedXor) {
          diffParts.push(
            `${regions[i].label} XOR @${formatOffsetHex(regions[i].xorloc)} ${formatHex32(bef.storedXor)}→${formatHex32(aft.storedXor)}`
          );
        }
      }
      const diffSummary = diffParts.length > 0 ? diffParts.join(', ') : 'All regions already valid';

      const msg =
        patched.appliedNativeDiffs > 0
          ? `Corrected ${patched.appliedNativeDiffs} 32-bit DWORD${patched.appliedNativeDiffs > 1 ? 's' : ''} (${patched.appliedNativeDiffs * 4} bytes) and re-verified 100% VALID.`
          : 'All 32-bit checksum regions are already 100% VALID.';

      showToast(
        'ROM checksum verified',
        patched.appliedNativeDiffs > 0
          ? `${patched.appliedNativeDiffs * 4} checksum bytes updated`
          : 'Calibration & checksums verified',
        'success'
      );

      await appendLog(pid, `Checksum OK · ${diffSummary}`.slice(0, 160), 'checksum');

      if (uid) {
        const safeBlocks = sanitizeChecksumBlocks(verifiedBlocks);
        await persistProjectUpdate(
          uid,
          {
            ...latest,
            checksumStatus: 'correct',
            checksumBlocks: safeBlocks,
          },
          {
            checksumStatus: 'correct',
            checksumBlocks: safeBlocks,
            updatedAt: serverTimestamp(),
          },
          'Could not save ROM checksum fix'
        );
      }

      return {
        ok: true,
        patchedBytes: patched.patchedBytes,
        diffCount: patched.appliedNativeDiffs,
        message: msg,
      };
    },
    [
      activeProject,
      analysisByProjectId,
      backupShaByProjectId,
      profile.soundEnabled,
      showToast,
      uid,
      appendLog,
      persistProjectUpdate,
    ]
  );

  // Complete Checksum Correction (Engine F strict algorithm verification & post-write check)
  const completeChecksumFix = useCallback(async () => {
    const pid = activeProject.id;
    await flushPendingCalibrationSync(pid);
    const rawBuf = binaryBuffersRef.current.get(pid);
    const lockedRegions = romRegionsByProjectId[pid];

    if (rawBuf && lockedRegions && lockedRegions.length > 0) {
      await applyActiveRomChecksumFix(lockedRegions);
      return;
    }

    const latest = projectsRef.current.find((p) => p.id === pid) ?? activeProject;
    const ecu = findEcuById(latest.ecuId);
    const baselineBytes = originalBaselineRef.current.get(pid) ?? null;

    if (rawBuf) {
      const currentAnalysis = analysisByProjectId[pid];
      const baseSource =
        baselineBytes && currentAnalysis?.source !== 'baseline_diff' ? baselineBytes : rawBuf;

      const recalc = recalculateChecksumStrict({
        sourceBytes: baseSource,
        project: latest,
        ecu,
        ecuIdentified: safetyReport.identification.identified,
        romRegions: lockedRegions,
        baselineBytes,
      });

      if (!recalc.ok || !recalc.patchedBytes) {
        if (
          recalc.status === 'CHECKSUM UNSUPPORTED' &&
          safetyReport.identification.identified &&
          safetyReport.fileValidityStatus === 'FILE VALID' &&
          safetyReport.hardwareStatus === 'HARDWARE COMPATIBLE'
        ) {
          writeStrictOptOutForProject(pid, false, sha256ByProjectId[pid]);
          setProvisionalExternalFlasherByProjectId((prev) => ({
            ...prev,
            [pid]: true,
          }));
          playTone(profile.soundEnabled, 'success');
          showToast(
            'PROFESSIONAL EXT CS ENABLED',
            `${ecu.id} native checksum preserved — external flasher computes CS on write`,
            'success'
          );
          await appendLog(
            pid,
            `PROFESSIONAL EXT CS · ${ecu.id} enabled for external flasher checksum`,
            'checksum'
          );
          return;
        }
        playTone(profile.soundEnabled, 'locked');
        const msg =
          recalc.status === 'CHECKSUM UNSUPPORTED'
            ? UNSUPPORTED_CHECKSUM_BLOCK_MSG
            : recalc.message;
        showToast(
          recalc.status === 'CHECKSUM UNSUPPORTED'
            ? UNSUPPORTED_CHECKSUM_BLOCK_MSG
            : 'Checksum verification failed',
          recalc.message,
          'error'
        );
        await appendLog(pid, msg.slice(0, 160), 'checksum');
        return;
      }

      binaryBuffersRef.current.set(pid, recalc.patchedBytes);
      setBufferVersion((v) => v + 1);
      const nextHash = await computeSha256Hex(recalc.patchedBytes);
      setSha256ByProjectId((prev) => ({ ...prev, [pid]: nextHash }));
      writeStoredProjectSha(pid, nextHash);
      void putCachedBinary(nextHash, recalc.patchedBytes, {
        fileName: latest.fileName,
        ecuId: ecu.id,
      });

      const nextAnalysis = analyzeBinaryCalibrationState({
        bytes: recalc.patchedBytes,
        ecu,
        baselineBytes,
        lockedRomRegions: lockedRegions,
      });
      setAnalysisByProjectId((prev) => ({ ...prev, [pid]: nextAnalysis }));

      const backupHash = backupShaByProjectId[pid];
      if (backupHash) {
        await recordBackupOperation(backupHash, {
          operation: 'CHECKSUM_RECALCULATED',
          ecuId: ecu.id,
          resultingSha256Hex: nextHash,
          note: recalc.message,
        });
        void loadAllImmutableBackups().then(setImmutableBackups).catch(() => undefined);
      }

      const verifiedBlocks = recalc.blocks.length > 0
        ? recalc.blocks
        : latest.checksumBlocks.map((b) => ({ ...b, status: 'ok' as const }));

      setProjects((prev) =>
        prev.map((p) =>
          p.id === pid
            ? {
                ...p,
                checksumStatus: 'correct',
                checksumBlocks: verifiedBlocks,
                updatedAtMs: Date.now(),
              }
            : p
        )
      );

      playTone(profile.soundEnabled, 'success');
      showToast('CHECKSUM VALID', recalc.message, 'success');

      if (!uid) {
        await appendLog(pid, `CHECKSUM VALID · ${recalc.message}`.slice(0, 160), 'checksum');
        return;
      }

      const safeBlocks = sanitizeChecksumBlocks(verifiedBlocks);
      await persistProjectUpdate(
        uid,
        {
          ...latest,
          checksumStatus: 'correct',
          checksumBlocks: safeBlocks,
        },
        {
          checksumStatus: 'correct',
          checksumBlocks: safeBlocks,
          updatedAt: serverTimestamp(),
        },
        'Could not save checksum fix'
      );
      await appendLog(pid, `CHECKSUM VALID · ${recalc.message}`.slice(0, 160), 'checksum');
      return;
    }

    const fixed = evaluateChecksumBlocks({
      ecu,
      baseSeedHex: latest.baseSeedHex,
      activeSolutions: latest.activeSolutions,
      customTunes: latest.customTunes,
      disabledDtcs: latest.disabledDtcs,
      previousBlocks: latest.checksumBlocks,
      markAsFixed: true,
    });

    const normalizedBlocks = fixed.blocks.map((b) => ({
      ...b,
      status: 'ok' as const,
    }));

    setProjects((prev) =>
      prev.map((p) =>
        p.id === pid
          ? {
              ...p,
              checksumStatus: 'correct',
              checksumBlocks: normalizedBlocks,
              updatedAtMs: Date.now(),
            }
          : p
      )
    );

    showToast('Checksum corrected', 'Calibration blocks verified (metadata preview)', 'success');

    if (!uid) {
      await appendLog(pid, 'Checksum corrected · preset blocks OK', 'checksum');
      return;
    }

    const safeBlocks = sanitizeChecksumBlocks(normalizedBlocks);
    await persistProjectUpdate(
      uid,
      {
        ...latest,
        checksumStatus: 'correct',
        checksumBlocks: safeBlocks,
      },
      {
        checksumStatus: 'correct',
        checksumBlocks: safeBlocks,
        updatedAt: serverTimestamp(),
      },
      'Could not save checksum fix'
    );
    await appendLog(pid, 'Checksum corrected · preset blocks OK', 'checksum');
  }, [
    activeProject,
    analysisByProjectId,
    romRegionsByProjectId,
    backupShaByProjectId,
    safetyReport.identification.identified,
    applyActiveRomChecksumFix,
    profile.soundEnabled,
    uid,
    appendLog,
    showToast,
    persistProjectUpdate,
  ]);

  // Toggle opt-in Provisional External-Flasher Checksum support for identified ECUs with proprietary CVN checksums
  const setProvisionalExternalFlasher = useCallback(
    async (enabled: boolean) => {
      const pid = activeProject.id;
      if (enabled && (!safetyReport.identification.identified || safetyReport.fileValidityStatus === 'FILE CORRUPTED')) {
        playTone(profile.soundEnabled, 'locked');
        showToast(
          'Professional Ext CS mode blocked',
          'File must be valid and ECU must be identified first',
          'error'
        );
        return;
      }
      writeStrictOptOutForProject(pid, !enabled, sha256ByProjectId[pid]);
      setProvisionalExternalFlasherByProjectId((prev) => ({
        ...prev,
        [pid]: enabled,
      }));
      playTone(profile.soundEnabled, enabled ? 'toggle_on' : 'toggle_off');
      showToast(
        enabled ? 'Professional Checksum Mode (External Flasher)' : 'Strict checksum block restored',
        enabled
          ? `${activeEcu.id} native checksum bytes preserved — external flasher must compute CS on write`
          : 'Unverified native checksum export disabled',
        enabled ? 'info' : 'info'
      );
      await appendLog(
        pid,
        enabled
          ? `PROFESSIONAL EXT CS · ${activeEcu.id} native checksum preserved for external flasher`
          : `PROFESSIONAL EXT CS OFF · strict checksum block enforced for ${activeEcu.id}`,
        'checksum'
      );
    },
    [
      activeProject.id,
      activeEcu.id,
      sha256ByProjectId,
      safetyReport.identification.identified,
      safetyReport.fileValidityStatus,
      profile.soundEnabled,
      showToast,
      appendLog,
    ]
  );

  // Persist a newly created project parent-first, then attach initial logs + activeProjectId
  const persistNewProject = useCallback(
    async (
      targetUid: string,
      nextProj: TuningProject,
      ecuHeaderTitle: string,
      customLogMessages?: string[]
    ) => {
      pendingActiveIdRef.current = nextProj.id;
      const projPath = `users/${targetUid}/projects/${nextProj.id}`;
      const createPromise = setDoc(
        doc(db, 'users', targetUid, 'projects', nextProj.id),
        buildProjectDocPayload(targetUid, nextProj)
      );
      pendingProjectCreatesRef.current.set(nextProj.id, createPromise);
      try {
        await createPromise;
      } catch (err) {
        pendingActiveIdRef.current = null;
        showToast(
          'Cloud sync failed',
          formatSyncErrorReason(err, 'Could not create synced ECU project'),
          'error'
        );
        handleFirestoreError(err, OperationType.CREATE, projPath);
      } finally {
        pendingProjectCreatesRef.current.delete(nextProj.id);
      }

      const logsPath = `users/${targetUid}/projects/${nextProj.id}/logs`;
      try {
        const now = formatTimeLabel();
        const messages =
          customLogMessages && customLogMessages.length > 0
            ? customLogMessages
            : [`Opened ${shortFileLabel(nextProj.fileName)}`, `ECU detected · ${ecuHeaderTitle}`];
        const batch = writeBatch(db);
        messages.forEach((rawMsg, idx) => {
          const safeMsg = rawMsg.trim().slice(0, 160);
          if (!safeMsg) return;
          const prefix = `l${String(idx).padStart(2, '0')}`;
          batch.set(
            doc(db, 'users', targetUid, 'projects', nextProj.id, 'logs', makeSafeDocId(prefix)),
            {
              ownerId: targetUid,
              projectId: nextProj.id,
              timeLabel: now,
              message: safeMsg,
              category: 'file',
              createdAt: serverTimestamp(),
            }
          );
        });
        batch.update(doc(db, 'users', targetUid), {
          activeProjectId: nextProj.id,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      } catch (err) {
        pendingActiveIdRef.current = null;
        handleFirestoreError(err, OperationType.WRITE, logsPath);
      }
    },
    [showToast]
  );

  const fetchOfficialOrVariantBinary = useCallback(
    async (
      ecuId: string,
      preferredLiveDocId?: string
    ): Promise<{ bytes: Uint8Array; label: string; softwareVersion?: string; fileName?: string; hw?: string; mcu?: string } | null> => {
      const lookup = liveBinaryLookupRef.current;
      const liveDoc = preferredLiveDocId
        ? lookup?.resolveByDocId(preferredLiveDocId) ?? null
        : lookup?.resolveOfficialByEcuId(ecuId) ?? null;

      if (liveDoc && liveDoc.hasBinaryPayload) {
        setBinaryTransferStatus(`Loading verified binary for ${ecuId}...`);
        try {
          const bytes = await fetchLiveEcuBinaryBytes({
            docId: liveDoc.docId,
            sha256Hex: liveDoc.sha256Hex,
            compression: liveDoc.compression,
            fileName: liveDoc.fileName,
            ecuId: liveDoc.targetEcuId || liveDoc.ecuId,
            onProgress: (p) => setBinaryTransferStatus(p.label),
          });
          return {
            bytes,
            label:
              liveDoc.assignmentMode === 'official'
                ? 'Official Cloud Stock Binary'
                : 'Verified Cloud Variant Binary',
            softwareVersion: liveDoc.softwareVersion,
            fileName: liveDoc.fileName,
            hw: liveDoc.partNumber,
            mcu: liveDoc.mcu,
          };
        } finally {
          setBinaryTransferStatus(null);
        }
      }

      const bundled = await loadBundledOfficialBinary(ecuId);
      if (bundled) {
        return {
          bytes: bundled.bytes,
          label: 'Bundled Official OEM Binary',
          softwareVersion: bundled.entry.softwareVersion,
          fileName: bundled.entry.fileName,
          hw: bundled.entry.hardwareNumber,
          mcu: bundled.entry.mcu,
        };
      }

      return null;
    },
    []
  );

  const hydrateActiveProjectBinary = useCallback(
    async (
      projectId: string,
      ecuId: string,
      fileName?: string,
      fileSizeBytes?: number
    ) => {
      if (!projectId || !ecuId || binaryBuffersRef.current.has(projectId)) return;
      try {
        const preferredSha = readStoredProjectSha(projectId);
        let hydratedBytes: Uint8Array | null = null;
        let resolvedFileName = fileName ?? '';
        let resolvedSw = '';

        // 1) Prefer exact SHA stored for this project (previously uploaded/edited binary)
        if (preferredSha) {
          const cached = await findStoredBinaryForProject({
            ecuId,
            fileName,
            fileSizeBytes,
            preferredSha256: preferredSha,
          });
          if (cached) {
            hydratedBytes = cached.bytes;
            resolvedFileName = cached.fileName || resolvedFileName;
          }
        }

        // 2) Official Cloud / Bundled OEM binary
        if (!hydratedBytes) {
          const res = await fetchOfficialOrVariantBinary(ecuId);
          if (res) {
            hydratedBytes = res.bytes;
            resolvedFileName = res.fileName || resolvedFileName;
            resolvedSw = res.softwareVersion || '';
          }
        }

        // 3) Fallback to IndexedDB cached/immutable-backup binary for files uploaded earlier
        if (!hydratedBytes) {
          const stored = await findStoredBinaryForProject({
            ecuId,
            fileName,
            fileSizeBytes,
          });
          if (stored) {
            hydratedBytes = stored.bytes;
            resolvedFileName = stored.fileName || resolvedFileName;
          }
        }

        if (!hydratedBytes) return;

        binaryBuffersRef.current.set(projectId, hydratedBytes);
        setBufferVersion((v) => v + 1);

        const ecu = findEcuById(ecuId);
        const safeFileName = resolvedFileName || ecu.defaultFileName;
        const sha = await computeSha256Hex(hydratedBytes);
        setSha256ByProjectId((prev) => ({ ...prev, [projectId]: sha }));
        writeStoredProjectSha(projectId, sha);
        void putCachedBinary(sha, hydratedBytes, { fileName: safeFileName, ecuId: ecu.id });

        const imp = await runFileImportEngine({
          fileName: safeFileName,
          bytes: hydratedBytes,
        });
        setImportResultByProjectId((prev) => ({ ...prev, [projectId]: imp }));

        const det = detectEcuFromFile('', hydratedBytes, sha);
        const effectiveEcu =
          det.confidence !== 'unknown' && det.ecu.id !== 'UNKNOWN_ECU'
            ? det.ecu
            : ecu;
        const ecuIdentified = effectiveEcu.id !== 'UNKNOWN_ECU';
        if (det.confidence !== 'unknown') {
          setDetectionByProjectId((prev) => ({ ...prev, [projectId]: det }));
        }

        const autoRegions =
          hydratedBytes.byteLength >= 0x1000 && (hydratedBytes.byteLength & 3) === 0
            ? autoDetectUniversalOemRegions(hydratedBytes, effectiveEcu, 'auto-valid')
            : [];

        const baseline = ecuIdentified
          ? await findBestStockBaseline(
              effectiveEcu.id,
              hydratedBytes.byteLength,
              hydratedBytes,
              sha
            )
          : null;
        if (baseline) {
          originalBaselineRef.current.set(projectId, baseline.bytes);
          setMatchedBaselineByProjectId((prev) => ({ ...prev, [projectId]: baseline }));
        }

        const analysis = analyzeBinaryCalibrationState({
          bytes: hydratedBytes,
          ecu: effectiveEcu,
          baselineBytes: baseline?.bytes ?? null,
          lockedRomRegions: autoRegions,
        });
        setAnalysisByProjectId((prev) => ({ ...prev, [projectId]: analysis }));
        if (!analysis.isModified) {
          originalBaselineRef.current.set(projectId, hydratedBytes);
          void putStockBaselineBinary({
            sha256Hex: sha,
            ecuId: effectiveEcu.id,
            softwareVersion: resolvedSw || effectiveEcu.softwareVersion,
            fileName: safeFileName,
            bytes: hydratedBytes,
          });
        }
        const finalRegions =
          analysis.romRegions.length > 0 ? analysis.romRegions : autoRegions;
        if (finalRegions.length > 0) {
          setRomRegionsByProjectId((prev) => ({ ...prev, [projectId]: finalRegions }));
        }

        const strictChecksum = evaluateChecksumEngine({
          bytes: hydratedBytes,
          ecu: effectiveEcu,
          ecuIdentified,
          lockedRomRegions: finalRegions,
          atcalChecksumFlagValid: analysis.hasCalibrationRecord
            ? analysis.calibrationRecordValid
            : undefined,
          bodyIntegrityValid: analysis.bodyIntegrityValid,
        });
        const autoProvisional =
          ecuIdentified &&
          imp.valid &&
          strictChecksum.status === 'CHECKSUM UNSUPPORTED' &&
          !isStrictOptOutForProject(projectId, sha);
        if (autoProvisional) {
          setProvisionalExternalFlasherByProjectId((prev) => ({
            ...prev,
            [projectId]: true,
          }));
        }

        if (ecuIdentified) {
          const backupRec = await createOrGetImmutableOriginalBackup({
            ecuId: effectiveEcu.id,
            fileName: safeFileName,
            softwareVersion: resolvedSw || effectiveEcu.softwareVersion,
            bytes: baseline?.bytes ?? hydratedBytes,
            sha256Hex: baseline?.sha256Hex ?? sha,
          });
          setBackupShaByProjectId((prev) => ({
            ...prev,
            [projectId]: backupRec.originalSha256Hex,
          }));
        }
      } catch {
        // Non-blocking background hydration
      }
    },
    [fetchOfficialOrVariantBinary]
  );

  // Open or create a project for an ECU selection from sidebar
  const selectEcu = useCallback(
    async (ecu: EcuDefinition) => {
      if (ecu.id === activeProject.ecuId) return;

      const existing = projects.find(
        (p) => p.ecuId === ecu.id && p.status !== 'archived'
      );
      if (existing) {
        pendingActiveIdRef.current = existing.id;
        setActiveProjectId(existing.id);
        if (!binaryBuffersRef.current.has(existing.id)) {
          void hydrateActiveProjectBinary(
            existing.id,
            ecu.id,
            existing.fileName,
            existing.fileSizeBytes
          );
        }
        if (uid) {
          const path = `users/${uid}`;
          void updateDoc(doc(db, 'users', uid), {
            activeProjectId: existing.id,
            updatedAt: serverTimestamp(),
          }).catch((err) => {
            pendingActiveIdRef.current = null;
            handleFirestoreError(err, OperationType.UPDATE, path);
          });
        }
        return;
      }

      const newId = makeSafeDocId(ecu.id);
      let loadedBytes: Uint8Array | null = null;
      let loadedMeta: { softwareVersion?: string; fileName?: string; label?: string } | null = null;
      try {
        const res = await fetchOfficialOrVariantBinary(ecu.id);
        if (res) {
          loadedBytes = res.bytes;
          loadedMeta = res;
          binaryBuffersRef.current.set(newId, res.bytes);
          setBufferVersion((v) => v + 1);
        }
      } catch (err) {
        showToast(
          'Cloud binary notice',
          err instanceof Error ? err.message : 'Loaded catalog metadata only',
          'info'
        );
      }

      if (loadedBytes) {
        const resolvedName = loadedMeta?.fileName?.trim().slice(0, 120) || ecu.defaultFileName;
        const sha = await computeSha256Hex(loadedBytes);
        setSha256ByProjectId((prev) => ({ ...prev, [newId]: sha }));
        writeStoredProjectSha(newId, sha);
        void putCachedBinary(sha, loadedBytes, { fileName: resolvedName, ecuId: ecu.id });
        const imp = await runFileImportEngine({ fileName: resolvedName, bytes: loadedBytes });
        setImportResultByProjectId((prev) => ({ ...prev, [newId]: imp }));

        const analysis = analyzeBinaryCalibrationState({
          bytes: loadedBytes,
          ecu,
        });
        const autoRegions = analysis.romRegions;
        let initialBlocks = analysis.checksumBlocks;
        if (autoRegions.length > 0) {
          setRomRegionsByProjectId((prev) => ({ ...prev, [newId]: autoRegions }));
        } else {
          initialBlocks = createInitialBlocksFromBytes(ecu, loadedBytes);
        }
        setAnalysisByProjectId((prev) => ({ ...prev, [newId]: analysis }));
        if (
          ecu.id !== 'UNKNOWN_ECU' &&
          analysis.checksumSupportStatus === 'unsupported' &&
          !isStrictOptOutForProject(newId, sha)
        ) {
          setProvisionalExternalFlasherByProjectId((prev) => ({ ...prev, [newId]: true }));
        }
        if (!analysis.isModified) {
          originalBaselineRef.current.set(newId, loadedBytes);
          void putStockBaselineBinary({
            sha256Hex: sha,
            ecuId: ecu.id,
            softwareVersion: loadedMeta?.softwareVersion || ecu.softwareVersion,
            fileName: resolvedName,
            bytes: loadedBytes,
          });
        }

        const nextProj: TuningProject = {
          id: newId,
          ownerId: uid ?? 'local',
          brandId: ecu.brandId,
          ecuId: ecu.id,
          fuelType: ecu.fuelType,
          softwareVersion: loadedMeta?.softwareVersion?.trim().slice(0, 64) || ecu.softwareVersion,
          fileName: resolvedName,
          fileSizeBytes: loadedBytes.byteLength,
          baseSeedHex: ecu.baseSeedHex,
          activeSolutions: analysis.activeSolutions,
          customTunes: analysis.customTunes,
          disabledDtcs: analysis.disabledDtcs,
          totalDtcCount: ecu.totalDtcCount,
          baseDisabledDtcCount: 0,
          checksumStatus: analysis.checksumStatus,
          checksumBlocks: initialBlocks,
          revisionCount: 0,
          status: 'draft',
          updatedAtMs: Date.now(),
        };
        setProjects((prev) => [nextProj, ...prev]);
        setActiveProjectId(newId);

        const logMsgs = [
          `Opened ${shortFileLabel(nextProj.fileName)} (${loadedMeta?.label ?? 'Verified Binary'})`,
          `ECU detected · ${ecu.headerTitle}`,
        ];
        if (!uid) {
          const now = formatTimeLabel();
          setLogs([
            {
              id: makeSafeDocId('log-ecu'),
              ownerId: 'local',
              projectId: newId,
              timeLabel: now,
              message: `ECU detected · ${ecu.headerTitle}`,
              category: 'file',
              createdAtMs: Date.now(),
            },
            {
              id: makeSafeDocId('log-open'),
              ownerId: 'local',
              projectId: newId,
              timeLabel: now,
              message: `Loaded verified binary · ${shortFileLabel(nextProj.fileName)}`,
              category: 'file',
              createdAtMs: Date.now() - 10,
            },
          ]);
          return;
        }
        await persistNewProject(uid, nextProj, ecu.headerTitle, logMsgs);
        return;
      }

      if (!loadedBytes) {
        showToast(
          `${ecu.headerTitle} selected`,
          'Upload your ECU binary (.bin / .ori / .hex / .s19) to tune this module',
          'info'
        );
        return;
      }
    },
    [
      activeProject.ecuId,
      projects,
      uid,
      persistNewProject,
      fetchOfficialOrVariantBinary,
      hydrateActiveProjectBinary,
      showToast,
    ]
  );

  // Open preset from Original Files Library
  const openPresetFile = useCallback(
    async (preset: OriginalFilePreset) => {
      const ecu = findEcuById(preset.ecuId);
      const newId = makeSafeDocId(preset.ecuId);

      let loadedBytes: Uint8Array | null = null;
      let loadedLabel = '';
      if (preset.hasBinaryPayload || preset.liveDocId || preset.bundledAsset) {
        try {
          const res = await fetchOfficialOrVariantBinary(ecu.id, preset.liveDocId);
          if (res) {
            loadedBytes = res.bytes;
            loadedLabel = res.label;
            binaryBuffersRef.current.set(newId, res.bytes);
            setBufferVersion((v) => v + 1);
          }
        } catch (err) {
          showToast(
            'Binary download failed',
            err instanceof Error ? err.message : 'Could not download ECU binary',
            'error'
          );
          return;
        }
      } else {
        // Also check if admin assigned an Official Cloud/Bundled binary to this preset's ECU ID
        try {
          const res = await fetchOfficialOrVariantBinary(ecu.id);
          if (res) {
            loadedBytes = res.bytes;
            loadedLabel = res.label;
            binaryBuffersRef.current.set(newId, res.bytes);
            setBufferVersion((v) => v + 1);
          }
        } catch {
          // Continue with metadata fallback if no official binary overrides it
        }
      }

      if (!loadedBytes) {
        showToast(
          'No binary payload attached',
          'Upload your own ECU binary (.bin / .ori / .hex / .s19) to tune this module',
          'info'
        );
        return;
      }

      let initialBlocks = createInitialBlocksFromBytes(ecu, loadedBytes);
      let initialChecksumStatus: 'correct' | 'incorrect' = 'correct';
      let presetSolutions: SolutionId[] = [];
      let presetTunes: CustomTunesConfig = structuredClone(DEFAULT_CUSTOM_TUNES);
      let presetDtcs: string[] = [];

      if (loadedBytes) {
        const resolvedPresetName = preset.fileName.trim().slice(0, 120) || ecu.defaultFileName;
        const hash = await computeSha256Hex(loadedBytes);
        setSha256ByProjectId((prev) => ({ ...prev, [newId]: hash }));
        writeStoredProjectSha(newId, hash);
        void putCachedBinary(hash, loadedBytes, { fileName: resolvedPresetName, ecuId: ecu.id });
        const imp = await runFileImportEngine({ fileName: resolvedPresetName, bytes: loadedBytes });
        setImportResultByProjectId((prev) => ({ ...prev, [newId]: imp }));

        const analysis = analyzeBinaryCalibrationState({ bytes: loadedBytes, ecu });
        setAnalysisByProjectId((prev) => ({ ...prev, [newId]: analysis }));
        if (analysis.romRegions.length > 0) {
          initialBlocks = analysis.checksumBlocks;
          setRomRegionsByProjectId((prev) => ({ ...prev, [newId]: analysis.romRegions }));
        }
        setProvisionalExternalFlasherByProjectId((prev) => ({
          ...prev,
          [newId]:
            ecu.id !== 'UNKNOWN_ECU' &&
            analysis.checksumSupportStatus === 'unsupported' &&
            !isStrictOptOutForProject(newId, hash),
        }));
        initialChecksumStatus = analysis.checksumStatus;
        presetSolutions = analysis.activeSolutions;
        presetTunes = analysis.customTunes;
        presetDtcs = analysis.disabledDtcs;
        if (!analysis.isModified) {
          originalBaselineRef.current.set(newId, loadedBytes);
          void putStockBaselineBinary({
            sha256Hex: hash,
            ecuId: ecu.id,
            softwareVersion: preset.softwareVersion || ecu.softwareVersion,
            fileName: resolvedPresetName,
            bytes: loadedBytes,
          });
        }
      }

      const nextProj: TuningProject = {
        id: newId,
        ownerId: uid ?? 'local',
        brandId: preset.brandId,
        ecuId: ecu.id,
        fuelType: preset.fuelType,
        softwareVersion: preset.softwareVersion.trim().slice(0, 64) || ecu.softwareVersion,
        fileName: preset.fileName.trim().slice(0, 120) || ecu.defaultFileName,
        fileSizeBytes: loadedBytes ? loadedBytes.byteLength : preset.fileSizeBytes,
        baseSeedHex: preset.baseSeedHex,
        activeSolutions: presetSolutions,
        customTunes: presetTunes,
        disabledDtcs: presetDtcs,
        totalDtcCount: ecu.totalDtcCount,
        baseDisabledDtcCount: 0,
        checksumStatus: initialChecksumStatus,
        checksumBlocks: initialBlocks,
        revisionCount: 0,
        status: 'draft',
        updatedAtMs: Date.now(),
      };

      setProjects((prev) => [nextProj, ...prev]);
      setActiveProjectId(newId);
      showToast(
        loadedBytes ? 'Verified OEM binary loaded' : 'Original file loaded',
        `${ecu.id} · ${nextProj.softwareVersion}`,
        loadedBytes ? 'success' : 'info'
      );

      const customLogs = loadedBytes
        ? [
            `Loaded ${loadedLabel || 'Verified OEM Binary'} · ${shortFileLabel(nextProj.fileName)}`,
            `ECU detected · ${ecu.headerTitle}`,
          ]
        : undefined;

      if (!uid) {
        const now = formatTimeLabel();
        setLogs([
          {
            id: makeSafeDocId('log-ecu'),
            ownerId: 'local',
            projectId: newId,
            timeLabel: now,
            message: `ECU detected · ${ecu.headerTitle}`,
            category: 'file',
            createdAtMs: Date.now(),
          },
          {
            id: makeSafeDocId('log-open'),
            ownerId: 'local',
            projectId: newId,
            timeLabel: now,
            message: loadedBytes
              ? `Loaded ${loadedLabel || 'OEM binary'} · ${shortFileLabel(nextProj.fileName)}`
              : `Opened ${shortFileLabel(preset.fileName)}`,
            category: 'file',
            createdAtMs: Date.now() - 10,
          },
        ]);
        return;
      }

      await persistNewProject(uid, nextProj, ecu.headerTitle, customLogs);
    },
    [uid, showToast, persistNewProject, fetchOfficialOrVariantBinary]
  );

  // Manually reassign the ECU definition of an uploaded .bin without losing the raw file buffer
  const reassignActiveFileEcu = useCallback(
    async (ecu: EcuDefinition) => {
      const rawBytes = binaryBuffersRef.current.get(activeProject.id);
      const baselineRecord = rawBytes
        ? await findBestStockBaseline(ecu.id, rawBytes.byteLength, rawBytes)
        : null;
      const baselineBytes =
        originalBaselineRef.current.get(activeProject.id) ?? baselineRecord?.bytes ?? null;

      const analysis = rawBytes
        ? analyzeBinaryCalibrationState({
            bytes: rawBytes,
            ecu,
            baselineBytes,
          })
        : null;

      if (analysis && rawBytes && !analysis.isModified) {
        originalBaselineRef.current.set(activeProject.id, rawBytes);
        const hash = await computeSha256Hex(rawBytes);
        void putStockBaselineBinary({
          sha256Hex: hash,
          ecuId: ecu.id,
          softwareVersion: activeProject.softwareVersion || ecu.softwareVersion,
          fileName: activeProject.fileName,
          bytes: rawBytes,
        });
      } else if (baselineBytes) {
        originalBaselineRef.current.set(activeProject.id, baselineBytes);
      }

      const activeSolutions = analysis?.activeSolutions ?? [];
      const customTunes = analysis?.customTunes ?? structuredClone(DEFAULT_CUSTOM_TUNES);
      const disabledDtcs = analysis?.disabledDtcs ?? [];
      const checksumStatus = analysis?.checksumStatus ?? 'correct';

      let blocks = rawBytes
        ? createInitialBlocksFromBytes(ecu, rawBytes)
        : createInitialBlocks(ecu, activeProject.baseSeedHex);
      if (analysis && analysis.romRegions.length > 0) {
        blocks = analysis.checksumBlocks;
        setRomRegionsByProjectId((prev) => ({
          ...prev,
          [activeProject.id]: analysis.romRegions,
        }));
      } else if (analysis?.isModified) {
        const baseBlocks = baselineBytes
          ? createInitialBlocksFromBytes(ecu, baselineBytes)
          : createInitialBlocks(ecu, activeProject.baseSeedHex);
        const evaluated = evaluateChecksumBlocks({
          ecu,
          baseSeedHex: activeProject.baseSeedHex,
          activeSolutions,
          customTunes,
          disabledDtcs,
          previousBlocks: baseBlocks,
          markAsFixed: checksumStatus === 'correct',
        });
        blocks = evaluated.blocks.map((b) => ({
          ...b,
          status: checksumStatus === 'correct' ? ('ok' as const) : ('bad' as const),
        }));
      }

      if (analysis) {
        setAnalysisByProjectId((prev) => ({ ...prev, [activeProject.id]: analysis }));
        setProvisionalExternalFlasherByProjectId((prev) => ({
          ...prev,
          [activeProject.id]:
            ecu.id !== 'UNKNOWN_ECU' &&
            analysis.checksumSupportStatus === 'unsupported' &&
            !isStrictOptOutForProject(
              activeProject.id,
              sha256ByProjectId[activeProject.id]
            ),
        }));
      }

      const existingDet = detectionByProjectId[activeProject.id];
      const nextSw =
        activeProject.softwareVersion &&
        !activeProject.softwareVersion.startsWith('UNRECOGNIZED') &&
        !activeProject.softwareVersion.startsWith('UNKNOWN')
          ? activeProject.softwareVersion
          : ecu.softwareVersion;

      const updated: TuningProject = {
        ...activeProject,
        brandId: ecu.brandId,
        ecuId: ecu.id,
        fuelType: ecu.fuelType,
        softwareVersion: nextSw.trim().slice(0, 64) || ecu.softwareVersion,
        activeSolutions,
        customTunes,
        disabledDtcs,
        totalDtcCount: ecu.totalDtcCount,
        baseDisabledDtcCount: 0,
        checksumStatus,
        checksumBlocks: blocks,
        status: 'draft',
        updatedAtMs: Date.now(),
      };

      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setDetectionByProjectId((prev) => ({
        ...prev,
        [updated.id]: {
          ecu,
          seedHex: updated.baseSeedHex,
          detectedSw: updated.softwareVersion,
          detectedHw: existingDet?.detectedHw,
          detectedVehicle: ecu.vehicleLabel,
          detectedEngine: ecu.engineLabel,
          confidence: 'family',
          matchReason: 'Manually assigned by technician',
        },
      }));

      playTone(profile.soundEnabled, 'tick');
      showToast(
        'ECU reassigned',
        analysis?.isModified
          ? `${ecu.headerTitle} · ${analysis.analysisSummary}`
          : `${updated.fileName} -> ${ecu.headerTitle}`,
        'info'
      );

      const logMsg = analysis?.isModified
        ? `ECU assigned · ${ecu.headerTitle} · ${analysis.analysisSummary}`.slice(0, 160)
        : `ECU assigned manually · ${ecu.headerTitle} (${ecu.fuelType})`;
      if (!uid) {
        await appendLog(updated.id, logMsg, 'file');
        return;
      }

      const safeBlocks = sanitizeChecksumBlocks(blocks);
      await persistProjectUpdate(
        uid,
        {
          ...updated,
          checksumBlocks: safeBlocks,
        },
        {
          brandId: updated.brandId,
          ecuId: updated.ecuId,
          fuelType: updated.fuelType,
          softwareVersion: updated.softwareVersion,
          activeSolutions,
          customTunes: sanitizeCustomTunes(customTunes),
          disabledDtcs,
          totalDtcCount: updated.totalDtcCount,
          baseDisabledDtcCount: 0,
          checksumStatus,
          checksumBlocks: safeBlocks,
          status: 'draft',
          updatedAt: serverTimestamp(),
        },
        'Could not save ECU reassignment'
      );
      await appendLog(updated.id, logMsg, 'file');
    },
    [activeProject, detectionByProjectId, profile.soundEnabled, showToast, uid, appendLog, persistProjectUpdate]
  );

  // Delete all previously created/generated project docs and their logs from Firestore
  const deleteSupersededProjectsFromFirestore = useCallback(
    async (targetUid: string, keepProjectId: string) => {
      let existingDocs;
      try {
        const snap = await getDocs(
          query(
            collection(db, 'users', targetUid, 'projects'),
            where('ownerId', '==', targetUid),
            limit(50)
          )
        );
        existingDocs = snap.docs.filter((d) => d.id !== keepProjectId);
      } catch (err) {
        console.warn('Could not list superseded projects for cleanup:', err);
        return;
      }

      for (const oldDoc of existingDocs) {
        const oldId = oldDoc.id;
        supersededProjectIdsRef.current.add(oldId);
        const pending = pendingCalibrationSyncRef.current.get(oldId);
        if (pending) {
          window.clearTimeout(pending.timer);
          pendingCalibrationSyncRef.current.delete(oldId);
        }
        try {
          const logSnap = await getDocs(
            query(
              collection(db, 'users', targetUid, 'projects', oldId, 'logs'),
              where('ownerId', '==', targetUid),
              where('projectId', '==', oldId),
              limit(400)
            )
          );
          const batch = writeBatch(db);
          for (const logDoc of logSnap.docs) {
            batch.delete(logDoc.ref);
          }
          batch.delete(oldDoc.ref);
          await batch.commit();
        } catch (err) {
          // If another tab or concurrent upload already deleted this doc, treat as benign
          if (isFirestoreNotFound(err)) continue;
          console.warn(`Cleanup of superseded project ${oldId} skipped:`, err);
        }
      }
    },
    []
  );

  // Import/upload real ECU binary dump through Engines A -> B -> C/D -> F -> H (Immutable Backup)
  const uploadBinaryFile = useCallback(
    async (
      fileName: string,
      bytes: Uint8Array
    ): Promise<{ ok: boolean; status: string; reasons?: string[] }> => {
      // Stage A: Multi-layer File Import Engine (extension, HEX/SREC integrity, size, corruption checks)
      const importRes = await runFileImportEngine({
        fileName,
        bytes,
        knownHashes: seenImportHashesRef.current,
      });

      if (!importRes.valid) {
        playTone(profile.soundEnabled, 'locked');
        showToast(
          'FILE CORRUPTED',
          importRes.corruptionReasons[0] ?? 'Binary failed safety import checks',
          'error'
        );
        return {
          ok: false,
          status: importRes.status,
          reasons: importRes.corruptionReasons,
        };
      }

      const actualBytes = importRes.decodedBytes;
      const sha256Hex = importRes.sha256Hex;
      seenImportHashesRef.current.add(sha256Hex);

      // Stage B: Binary-only ECU Identification Engine (never guesses from filename!)
      const detection = detectEcuFromFile('', actualBytes, sha256Hex);
      const {
        ecu,
        seedHex,
        detectedSw,
        detectedHw,
        detectedVehicle,
        detectedEngine,
        detectedMcu,
        confidence,
      } = detection;

      const effectiveEcu = confidence === 'unknown' ? UNKNOWN_ECU_DEFINITION : ecu;
      const ecuIdentified = confidence !== 'unknown' && effectiveEcu.id !== 'UNKNOWN_ECU';

      const newId = makeSafeDocId(`bin-${effectiveEcu.id}`);
      const previousProjects = projectsRef.current.filter((p) => p.id !== newId);

      // Remove all previously created/generated buffers, pending sync timers & baselines before activating the imported file
      for (const oldProj of previousProjects) {
        supersededProjectIdsRef.current.add(oldProj.id);
        const pending = pendingCalibrationSyncRef.current.get(oldProj.id);
        if (pending) {
          window.clearTimeout(pending.timer);
          pendingCalibrationSyncRef.current.delete(oldProj.id);
        }
        binaryBuffersRef.current.delete(oldProj.id);
        originalBaselineRef.current.delete(oldProj.id);
        dtcScanCacheRef.current.delete(oldProj.id);
      }
      binaryBuffersRef.current.set(newId, actualBytes);
      setBufferVersion((v) => v + 1);

      const safeName = fileName.trim().slice(0, 120) || effectiveEcu.defaultFileName;
      const safeSeedHex = /^[0-9A-Fa-f]{1,16}$/.test(seedHex)
        ? seedHex.toUpperCase()
        : effectiveEcu.baseSeedHex;

      // Auto-locate verified native checksum regions (Bosch/Continental/Delphi/Marelli/Hitachi/Denso)
      const autoRegions =
        actualBytes.byteLength >= 0x1000 && (actualBytes.byteLength & 3) === 0
          ? autoDetectUniversalOemRegions(actualBytes, effectiveEcu, 'auto-valid')
          : [];

      // Look up matching original Stock Baseline ONLY when ECU is verified (never for UNKNOWN_ECU)
      let baselineBytes: Uint8Array | null = null;
      const storedBaseline = ecuIdentified
        ? await findBestStockBaseline(effectiveEcu.id, actualBytes.byteLength, actualBytes, sha256Hex)
        : null;

      if (storedBaseline) {
        baselineBytes = storedBaseline.bytes;
      } else if (ecuIdentified) {
        const bundled = await loadBundledOfficialBinary(effectiveEcu.id).catch(() => null);
        if (bundled && bundled.bytes.byteLength === actualBytes.byteLength) {
          baselineBytes = bundled.bytes;
        }
      }

      // Stage D: Analyze actual binary calibration data + integrity + baseline diff
      const analysis = analyzeBinaryCalibrationState({
        bytes: actualBytes,
        ecu: effectiveEcu,
        baselineBytes,
        lockedRomRegions: autoRegions,
      });

      if (ecuIdentified && !analysis.isModified) {
        originalBaselineRef.current.set(newId, actualBytes);
        void putStockBaselineBinary({
          sha256Hex,
          ecuId: effectiveEcu.id,
          softwareVersion: detectedSw.trim().slice(0, 64) || effectiveEcu.softwareVersion,
          fileName: safeName,
          bytes: actualBytes,
        });
      } else if (ecuIdentified && baselineBytes) {
        originalBaselineRef.current.set(newId, baselineBytes);
      }

      // Stage H: Lock immutable SHA-256 original backup before any edits occur
      const backupTargetBytes = baselineBytes ?? actualBytes;
      const backupTargetSha =
        backupTargetBytes === actualBytes
          ? sha256Hex
          : await computeSha256Hex(backupTargetBytes);
      const backupRec = await createOrGetImmutableOriginalBackup({
        ecuId: effectiveEcu.id,
        fileName: safeName,
        softwareVersion: ecuIdentified
          ? detectedSw.trim().slice(0, 64) || effectiveEcu.softwareVersion
          : 'NOT_IDENTIFIED',
        bytes: backupTargetBytes,
        sha256Hex: backupTargetSha,
        note: analysis.isModified
          ? `Backup vault locked on import (reopened modified dump; uploaded SHA-256 ${sha256Hex.slice(0, 12)})`
          : `Immutable original stock binary locked (${importRes.format})`,
      });
      void loadAllImmutableBackups().then(setImmutableBackups).catch(() => undefined);

      const finalRegions =
        analysis.romRegions.length > 0 ? analysis.romRegions : autoRegions;

      // Stage F: Strict Checksum Evaluation
      const strictChecksum = evaluateChecksumEngine({
        bytes: actualBytes,
        ecu: effectiveEcu,
        ecuIdentified,
        lockedRomRegions: finalRegions,
        atcalChecksumFlagValid: analysis.hasCalibrationRecord
          ? analysis.calibrationRecordValid
          : undefined,
        bodyIntegrityValid: analysis.bodyIntegrityValid,
      });

      const blocks =
        strictChecksum.blocks.length > 0
          ? strictChecksum.blocks
          : createInitialBlocksFromBytes(effectiveEcu, actualBytes);

      const initialChecksumStatus: 'correct' | 'incorrect' = strictChecksum.firestoreStatus;
      const autoProvisional =
        ecuIdentified &&
        strictChecksum.status === 'CHECKSUM UNSUPPORTED' &&
        !isStrictOptOutForProject(newId, sha256Hex);
      writeStoredProjectSha(newId, sha256Hex);
      void putCachedBinary(sha256Hex, actualBytes, {
        fileName: safeName,
        ecuId: effectiveEcu.id,
      });
      setRomRegionsByProjectId(finalRegions.length > 0 ? { [newId]: finalRegions } : {});
      setProvisionalExternalFlasherByProjectId(autoProvisional ? { [newId]: true } : {});
      setAnalysisByProjectId({ [newId]: analysis });
      setImportResultByProjectId({ [newId]: importRes });
      setSha256ByProjectId({ [newId]: sha256Hex });
      setMatchedBaselineByProjectId({
        [newId]:
          storedBaseline ??
          (baselineBytes
            ? {
                sha256Hex: backupTargetSha,
                ecuId: effectiveEcu.id,
                softwareVersion: detectedSw,
                fileName: safeName,
                fileSizeBytes: baselineBytes.byteLength,
                bytes: baselineBytes,
                savedAtMs: Date.now(),
              }
            : null),
      });
      setBackupShaByProjectId({ [newId]: backupRec.originalSha256Hex });

      const resolvedSoftwareVersion = ecuIdentified
        ? detectedSw.trim().slice(0, 64) || effectiveEcu.softwareVersion
        : '';

      const nextProj: TuningProject = {
        id: newId,
        ownerId: uid ?? 'local',
        brandId: effectiveEcu.brandId,
        ecuId: effectiveEcu.id,
        fuelType: effectiveEcu.fuelType,
        softwareVersion: resolvedSoftwareVersion,
        fileName: safeName,
        fileSizeBytes: Math.min(16777216, Math.max(1, actualBytes.byteLength)),
        baseSeedHex: safeSeedHex,
        activeSolutions: ecuIdentified ? sanitizeSolutions(analysis.activeSolutions) : [],
        customTunes: ecuIdentified
          ? sanitizeCustomTunes(analysis.customTunes)
          : structuredClone(DEFAULT_CUSTOM_TUNES),
        disabledDtcs: ecuIdentified ? analysis.disabledDtcs.slice(0, 250) : [],
        totalDtcCount: ecuIdentified ? effectiveEcu.totalDtcCount : 0,
        baseDisabledDtcCount: 0,
        checksumStatus: initialChecksumStatus,
        checksumBlocks: blocks,
        revisionCount: 0,
        status: 'draft',
        updatedAtMs: Date.now(),
      };

      const logMessages: string[] = [
        `Imported ${safeName.length > 48 ? shortFileLabel(safeName) : safeName} (${importRes.status} · SHA ${sha256Hex.slice(0, 10)})`,
      ];
      if (!ecuIdentified) {
        logMessages.push('UNKNOWN MANUFACTURER · NOT IDENTIFIED · Solutions, DTC tables & programming blocked');
      } else {
        const detectLabel = detection.onlineMatched ? 'Online Recognized' : 'ECU IDENTIFIED';
        logMessages.push(`${detectLabel} · ${effectiveEcu.headerTitle} (${nextProj.softwareVersion})`);
        if (autoProvisional) {
          logMessages.push(
            `PROFESSIONAL EXT CS · ${effectiveEcu.id} native NEC/RH850 CVN preserved for external flasher`
          );
        }
        const vehicleParts = [detectedVehicle, detectedEngine].filter(Boolean).join(' · ');
        const mcuSuffix = detectedMcu ? ` (${detectedMcu})` : '';
        if (vehicleParts || mcuSuffix) {
          logMessages.push(`Info · ${vehicleParts}${mcuSuffix}`.slice(0, 160));
        }
        if (detectedHw) {
          logMessages.push(`HW · ${detectedHw}`.slice(0, 160));
        }
      }
      logMessages.push(`Calibration · ${analysis.analysisSummary}`.slice(0, 160));

      if (autoProvisional) {
        logMessages.push(
          `Checksum · PROFESSIONAL EXT CS (${effectiveEcu.id} native checksum preserved for external flasher)`
        );
      } else if (strictChecksum.status === 'CHECKSUM UNSUPPORTED') {
        logMessages.push(`Checksum · ${UNSUPPORTED_CHECKSUM_BLOCK_MSG}`);
      } else if (autoRegions.length > 0) {
        const first = autoRegions[0];
        const locDesc =
          first.algo === 'sum5aa5'
            ? `COMP @${formatOffsetHex(first.sumloc)}`
            : `SUM @${formatOffsetHex(first.sumloc)}, XOR @${formatOffsetHex(first.xorloc)}`;
        const viaNote = first.source === 'auto-sh2-code' ? ' via SH-2 code' : '';
        logMessages.push(
          `Checksum · ${first.label} auto-located${viaNote} (${locDesc}) — ${strictChecksum.status}`.slice(0, 160)
        );
      } else {
        logMessages.push(`Checksum · ${strictChecksum.status} (${strictChecksum.algorithmLabel})`.slice(0, 160));
      }

      setDetectionByProjectId({ [newId]: detection });
      projectsRef.current = [nextProj];
      setProjects([nextProj]);
      activeProjectIdRef.current = newId;
      pendingActiveIdRef.current = newId;
      setActiveProjectId(newId);

      if (!ecuIdentified) {
        playTone(profile.soundEnabled, 'warn');
        showToast(
          'UNKNOWN MANUFACTURER · NOT IDENTIFIED',
          'Binary does not match any verified manufacturer or ECU definition',
          'info'
        );
      } else if (autoProvisional) {
        playTone(profile.soundEnabled, 'success');
        showToast(
          analysis.isModified
            ? `FILE MODIFIED · ${effectiveEcu.headerTitle}`
            : `ECU READY · ${effectiveEcu.headerTitle}`,
          analysis.isModified
            ? `${analysis.analysisSummary} · Professional external-flasher mode`
            : `Professional external-flasher checksum & all 18 options active (${safeName})`,
          'success'
        );
      } else if (strictChecksum.status === 'CHECKSUM UNSUPPORTED') {
        playTone(profile.soundEnabled, 'warn');
        showToast(
          UNSUPPORTED_CHECKSUM_BLOCK_MSG,
          `${effectiveEcu.headerTitle} requires a verified native checksum plugin`,
          'error'
        );
      } else if (analysis.isModified) {
        playTone(profile.soundEnabled, strictChecksum.status === 'CHECKSUM VALID' ? 'success' : 'warn');
        showToast(
          `FILE MODIFIED · ${effectiveEcu.headerTitle}`,
          analysis.analysisSummary,
          strictChecksum.status === 'CHECKSUM VALID' ? 'success' : 'info'
        );
      } else {
        playTone(profile.soundEnabled, 'success');
        showToast(
          `FILE ORIGINAL · ${effectiveEcu.headerTitle}`,
          `${safeName} (${nextProj.softwareVersion})`,
          'success'
        );
      }

      if (!uid) {
        const now = formatTimeLabel();
        const baseMs = Date.now();
        setLogs(
          logMessages
            .map((msg, idx) => ({
              id: makeSafeDocId(`log-${idx}`),
              ownerId: 'local',
              projectId: newId,
              timeLabel: now,
              message: msg.slice(0, 160),
              category: 'file' as const,
              createdAtMs: baseMs + idx * 10,
            }))
            .reverse()
        );
        return { ok: true, status: strictChecksum.status };
      }

      await persistNewProject(uid, nextProj, effectiveEcu.headerTitle, logMessages);
      await deleteSupersededProjectsFromFirestore(uid, newId);

      // Automatically archive clean, verified original stock binaries into the shared library in the background
      if (
        ecuIdentified &&
        !analysis.isModified &&
        actualBytes.byteLength >= 64 &&
        actualBytes.byteLength <= MAX_ECU_BINARY_BYTES
      ) {
        const archiveBytes = actualBytes.slice();
        void archiveOriginalBinaryToLibrary({
          bytes: archiveBytes,
          sha256Hex,
          uploaderUid: uid,
          ecu: effectiveEcu,
          fileName: safeName,
          softwareVersion: resolvedSoftwareVersion,
          partNumber: detectedHw?.trim() || effectiveEcu.partNumber,
          mcu: detectedMcu?.trim() || effectiveEcu.mcu,
          vehicleLabel: detectedVehicle?.trim() || effectiveEcu.vehicleLabel,
          engineLabel: detectedEngine?.trim() || effectiveEcu.engineLabel,
          readTool: 'Workshop Upload',
        })
          .then((res) => {
            if (res.status === 'archived') {
              showToast(
                'Original saved to library',
                `${safeName} · ${effectiveEcu.displayName} (${resolvedSoftwareVersion})`,
                'success'
              );
            }
          })
          .catch((err) => {
            console.warn('Background original archive skipped:', err);
          });
      }

      return { ok: true, status: strictChecksum.status };
    },
    [uid, profile.soundEnabled, showToast, persistNewProject, deleteSupersededProjectsFromFirestore]
  );

  // Stage H Recovery: Restore active buffer from verified SHA-256 immutable original backup
  const restoreFromImmutableBackup = useCallback(
    async (originalSha256Hex: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await verifyAndRestoreImmutableBackup(originalSha256Hex);
      if (!res.ok) {
        playTone(profile.soundEnabled, 'locked');
        showToast('Backup restore failed', res.error, 'error');
        return { ok: false, error: res.error };
      }

      const pid = activeProject.id;
      const sha = res.backup.originalSha256Hex;
      const det = detectEcuFromFile('', res.restoredBytes, sha);
      const fallbackEcu = findEcuById(res.backup.ecuId);
      const ecu =
        det.confidence !== 'unknown' && det.ecu.id !== 'UNKNOWN_ECU'
          ? det.ecu
          : fallbackEcu;
      const ecuIdentified = ecu.id !== 'UNKNOWN_ECU';

      binaryBuffersRef.current.set(pid, res.restoredBytes);
      originalBaselineRef.current.set(pid, res.restoredBytes);
      setBufferVersion((v) => v + 1);
      setSha256ByProjectId((prev) => ({ ...prev, [pid]: sha }));
      writeStoredProjectSha(pid, sha);
      void putCachedBinary(sha, res.restoredBytes, {
        fileName: res.backup.fileName,
        ecuId: ecu.id,
      });
      setBackupShaByProjectId((prev) => ({ ...prev, [pid]: sha }));

      const imp = await runFileImportEngine({
        fileName: res.backup.fileName || ecu.defaultFileName,
        bytes: res.restoredBytes,
      });
      setImportResultByProjectId((prev) => ({ ...prev, [pid]: imp }));
      if (det.confidence !== 'unknown') {
        setDetectionByProjectId((prev) => ({ ...prev, [pid]: det }));
      }

      const autoRegions =
        res.restoredBytes.byteLength >= 0x1000 && (res.restoredBytes.byteLength & 3) === 0
          ? autoDetectUniversalOemRegions(res.restoredBytes, ecu, 'auto-valid')
          : [];
      const activeRegions =
        autoRegions.length > 0 ? autoRegions : romRegionsByProjectId[pid];
      if (autoRegions.length > 0) {
        setRomRegionsByProjectId((prev) => ({ ...prev, [pid]: autoRegions }));
      }

      const nextAnalysis = analyzeBinaryCalibrationState({
        bytes: res.restoredBytes,
        ecu,
        baselineBytes: res.restoredBytes,
        lockedRomRegions: activeRegions,
      });
      setAnalysisByProjectId((prev) => ({ ...prev, [pid]: nextAnalysis }));

      const strictChecksum = evaluateChecksumEngine({
        bytes: res.restoredBytes,
        ecu,
        ecuIdentified,
        lockedRomRegions: activeRegions,
      });
      setProvisionalExternalFlasherByProjectId((prev) => ({
        ...prev,
        [pid]:
          ecuIdentified &&
          imp.valid &&
          strictChecksum.status === 'CHECKSUM UNSUPPORTED' &&
          !isStrictOptOutForProject(pid, sha),
      }));
      void loadAllImmutableBackups().then(setImmutableBackups).catch(() => undefined);

      const clean = structuredClone(DEFAULT_CUSTOM_TUNES);
      const restoredProjectBase: TuningProject = {
        ...activeProject,
        brandId: ecu.brandId,
        ecuId: ecu.id,
        fuelType: ecu.fuelType,
        fileName: res.backup.fileName || activeProject.fileName,
        fileSizeBytes: res.restoredBytes.byteLength,
        softwareVersion:
          res.backup.softwareVersion && res.backup.softwareVersion !== 'NOT_IDENTIFIED'
            ? res.backup.softwareVersion
            : ecu.softwareVersion,
        totalDtcCount: ecuIdentified ? ecu.totalDtcCount : 0,
        baseDisabledDtcCount: 0,
      };
      setProjects((prev) =>
        prev.map((p) => (p.id === pid ? restoredProjectBase : p))
      );

      playTone(profile.soundEnabled, 'success');
      showToast(
        'Original file restored',
        `${ecu.headerTitle} · SHA-256 ${sha.slice(0, 12)} verified intact`,
        'success'
      );
      await commitCalibration(
        [],
        clean,
        [],
        `Restored original from immutable vault (SHA ${sha.slice(0, 10)})`,
        'file',
        restoredProjectBase
      );
      return { ok: true };
    },
    [activeProject, romRegionsByProjectId, profile.soundEnabled, showToast, commitCalibration]
  );

  const switchProject = useCallback(
    async (proj: TuningProject) => {
      if (activeProjectIdRef.current && activeProjectIdRef.current !== proj.id) {
        void flushPendingCalibrationSync(activeProjectIdRef.current);
      }
      pendingActiveIdRef.current = proj.id;
      setActiveProjectId(proj.id);
      if (!binaryBuffersRef.current.has(proj.id)) {
        void hydrateActiveProjectBinary(
          proj.id,
          proj.ecuId,
          proj.fileName,
          proj.fileSizeBytes
        );
      }
      if (!uid) return;
      const path = `users/${uid}`;
      void updateDoc(doc(db, 'users', uid), {
        activeProjectId: proj.id,
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        pendingActiveIdRef.current = null;
        handleFirestoreError(err, OperationType.UPDATE, path);
      });
    },
    [uid, hydrateActiveProjectBinary, flushPendingCalibrationSync]
  );

  const deleteProject = useCallback(
    async (projectId: string) => {
      const pending = pendingCalibrationSyncRef.current.get(projectId);
      if (pending) {
        window.clearTimeout(pending.timer);
        pendingCalibrationSyncRef.current.delete(projectId);
      }
      dtcScanCacheRef.current.delete(projectId);
      const remaining = projects.filter((p) => p.id !== projectId);
      const nextActiveId = remaining[0]?.id ?? '';

      binaryBuffersRef.current.delete(projectId);
      originalBaselineRef.current.delete(projectId);
      setBufferVersion((v) => v + 1);
      projectsRef.current = remaining;
      setProjects(remaining);
      if (activeProjectId === projectId) {
        pendingActiveIdRef.current = nextActiveId || null;
        setActiveProjectId(nextActiveId);
        if (!nextActiveId) {
          setLogs([]);
        }
      }

      if (!uid) return;
      const path = `users/${uid}/projects/${projectId}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'projects', projectId));
        if (activeProjectId === projectId) {
          await updateDoc(doc(db, 'users', uid), {
            activeProjectId: nextActiveId,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [projects, activeProjectId, uid]
  );

  // Reset active project back to stock (restoring exact untouched baseline binary if available)
  const resetProjectToStock = useCallback(() => {
    if (projectsRef.current.length === 0) {
      showToast('No ECU file loaded', 'Upload an ECU binary file first', 'info');
      return;
    }
    const current =
      projectsRef.current.find((p) => p.id === activeProjectIdRef.current) ??
      projectsRef.current[0] ??
      activeProject;
    const baseline = originalBaselineRef.current.get(current.id);
    if (baseline) {
      const restored = new Uint8Array(baseline);
      binaryBuffersRef.current.set(current.id, restored);
      setBufferVersion((v) => v + 1);
      const ecu = findEcuById(current.ecuId);
      const nextAnalysis = analyzeBinaryCalibrationState({
        bytes: restored,
        ecu,
        baselineBytes: baseline,
        lockedRomRegions: romRegionsByProjectId[current.id],
      });
      setAnalysisByProjectId((prev) => ({ ...prev, [current.id]: nextAnalysis }));
    }
    const clean = structuredClone(DEFAULT_CUSTOM_TUNES);
    playTone(profile.soundEnabled, 'toggle_off');
    void commitCalibration([], clean, [], 'Reverted file to stock calibration', 'file', current);
  }, [activeProject, romRegionsByProjectId, profile.soundEnabled, commitCalibration, showToast]);

  // Apply the Stage 1+ demo showcase package while strictly honoring ECU/TCU safety locks
  const applyVideoDemoPreset = useCallback(() => {
    if (projectsRef.current.length === 0) {
      showToast('No ECU file loaded', 'Upload an ECU binary file first', 'info');
      return;
    }
    const current =
      projectsRef.current.find((p) => p.id === activeProjectIdRef.current) ??
      projectsRef.current[0] ??
      activeProject;
    const ecu = findEcuById(current.ecuId);
    const demoTunes: CustomTunesConfig = {
      stage: { enabled: true, level: 'stage1_plus' },
      pops: { enabled: true, startRpm: 2800, intensity: 'sport' },
      hardcut: { enabled: true, rpm: 4500, mode: 'ignition' },
      rpm: { enabled: true, limit: 6800 },
      speed: { enabled: true, limitKmh: 250, unlimited: false },
      idle: { enabled: false, warmRpm: 820, coldRpm: 1180 },
      fan: { enabled: true, onTempC: 96.0, highTempC: 102.0 },
    };
    const allowedDemoSolutions = (['immo', 'egr'] as SolutionId[]).filter((id) => {
      const def = SOLUTIONS_CATALOG.find((s) => s.id === id);
      return def ? !isSolutionLocked(def, ecu, profile.plan).locked : false;
    });
    playTone(profile.soundEnabled, 'warn');
    void commitCalibration(
      allowedDemoSolutions,
      demoTunes,
      [],
      allowedDemoSolutions.includes('egr')
        ? 'EGR ON · −4 DTCs (Stage 1+ package)'
        : 'Stage 1+ demo package applied',
      'tune',
      current
    );
  }, [activeProject, profile.plan, profile.soundEnabled, commitCalibration]);

  // Export & Save patched binary file (enforces Engines E, F, G, I, and H audit trail)
  const exportAndSaveFile = useCallback(
    async (tokenCost: number, summary: string) => {
      await flushPendingCalibrationSync(activeProject.id);
      const rawBuf = binaryBuffersRef.current.get(activeProject.id) ?? null;
      const isProvisionalExport = Boolean(safetyReport.provisionalSupported);

      if (rawBuf) {
        if (safetyReport.fileValidityStatus === 'FILE CORRUPTED') {
          playTone(profile.soundEnabled, 'locked');
          showToast('FILE CORRUPTED', 'Cannot export corrupted ECU binary', 'error');
          return;
        }
        if (!safetyReport.identification.identified) {
          playTone(profile.soundEnabled, 'locked');
          showToast('UNKNOWN ECU', 'ECU identification required before export/programming', 'error');
          return;
        }
        if (safetyReport.modificationValidation && !safetyReport.modificationValidation.allowed) {
          playTone(profile.soundEnabled, 'locked');
          showToast(
            'SAFETY VALIDATION FAILED',
            safetyReport.modificationValidation.errors[0] ?? 'Authorized workflow attestation required',
            'error'
          );
          return;
        }
        if (safetyReport.checksumStatus === 'CHECKSUM UNSUPPORTED' && !isProvisionalExport) {
          playTone(profile.soundEnabled, 'locked');
          showToast(UNSUPPORTED_CHECKSUM_BLOCK_MSG, 'Unsupported flash checksum algorithm', 'error');
          return;
        }
        if (safetyReport.checksumStatus !== 'CHECKSUM VALID' && !isProvisionalExport) {
          playTone(profile.soundEnabled, 'locked');
          showToast('CHECKSUM INVALID', 'Recalculate and verify checksum before saving', 'error');
          return;
        }
        if (safetyReport.gateStatus !== 'PROGRAMMING READY') {
          playTone(profile.soundEnabled, 'locked');
          showToast(
            safetyReport.gateStatus,
            safetyReport.compatibilityResult.blockers[0] ?? 'Confirm pre-programming compatibility checks',
            'error'
          );
          return;
        }
      } else if (activeProject.checksumStatus !== 'correct') {
        playTone(profile.soundEnabled, 'locked');
        showToast('Save blocked', 'Fix checksum before exporting', 'error');
        return;
      }

      const latestProject =
        projectsRef.current.find((p) => p.id === activeProject.id) ?? activeProject;
      const baselineBytes = originalBaselineRef.current.get(latestProject.id) ?? null;
      const romRegions = romRegionsByProjectId[latestProject.id];
      const ecu = findEcuById(latestProject.ecuId);
      const isModified = hasCalibrationModifications(
        latestProject.activeSolutions,
        latestProject.customTunes,
        latestProject.disabledDtcs
      );
      const currentAnalysis = analysisByProjectId[latestProject.id];
      const sourceForExport =
        baselineBytes && currentAnalysis?.source !== 'baseline_diff' ? baselineBytes : rawBuf;

      const baseShaKey = (backupShaByProjectId[latestProject.id] || '').toLowerCase();
      const currShaKey = (
        sha256ByProjectId[latestProject.id] ||
        readStoredProjectSha(latestProject.id)
      ).toLowerCase();
      const activeManualPatches =
        (baseShaKey ? manualBytePatchesByShaRef.current[baseShaKey] : undefined) ??
        (currShaKey ? manualBytePatchesByShaRef.current[currShaKey] : undefined) ??
        [];

      const {
        blob,
        downloadName,
        patchedBytes,
        appliedOemDtcDiffs = 0,
        dtcVerification,
      } = buildPatchedBinaryBlob(
        latestProject,
        sourceForExport,
        {
          romRegions,
          baselineBytes,
          fixChecksum: !isProvisionalExport,
          provisionalExternalFlasher: isProvisionalExport,
          manualBytePatches: activeManualPatches,
        }
      );

      // Engine G: Independent pre-download File Integrity Verification (size, reset vectors, reopen B+D+F check)
      if (rawBuf) {
        const integrity = await verifyExportedBinaryIntegrity({
          inputBytes: sourceForExport ?? rawBuf,
          exportedBytes: patchedBytes,
          project: latestProject,
          ecu,
          baselineBytes,
          lockedRomRegions: romRegions,
          provisionalExternalFlasher: isProvisionalExport,
          manualBytePatches: activeManualPatches,
        });
        if (!integrity.valid) {
          playTone(profile.soundEnabled, 'locked');
          showToast(
            'FILE INTEGRITY FAILED',
            integrity.errors[0] ?? 'Exported binary failed post-build verification',
            'error'
          );
          await appendLog(
            latestProject.id,
            `Export blocked · ${integrity.errors[0] ?? 'Integrity check failed'}`.slice(0, 160),
            'checksum'
          );
          return;
        }

        const backupHash = backupShaByProjectId[latestProject.id];
        if (backupHash) {
          await recordBackupOperation(backupHash, {
            operation: isProvisionalExport ? 'EXPORT_PROFESSIONAL_EXTCS' : 'EXPORT_VERIFIED',
            ecuId: ecu.id,
            resultingSha256Hex: integrity.outputSha256Hex,
            note: isProvisionalExport
              ? `Exported professional binary (${downloadName}) · native checksum untouched (external flasher CS)`
              : `Exported verified binary (${downloadName}) · reopen check OK`,
          });
          void loadAllImmutableBackups().then(setImmutableBackups).catch(() => undefined);
        }

        binaryBuffersRef.current.set(latestProject.id, patchedBytes);
        setBufferVersion((v) => v + 1);
        setSha256ByProjectId((prev) => ({ ...prev, [latestProject.id]: integrity.outputSha256Hex }));
        writeStoredProjectSha(latestProject.id, integrity.outputSha256Hex);
        if (activeManualPatches.length > 0 && integrity.outputSha256Hex) {
          const outKey = integrity.outputSha256Hex.toLowerCase();
          setManualBytePatchesBySha((prev) => {
            const next = { ...prev, [outKey]: activeManualPatches };
            writeJsonStorage(MANUAL_DTC_PATCHES_STORAGE_KEY, next);
            return next;
          });
        }
        void putCachedBinary(integrity.outputSha256Hex, patchedBytes, {
          fileName: latestProject.fileName,
          ecuId: ecu.id,
        });
        const nextAnalysis = analyzeBinaryCalibrationState({
          bytes: patchedBytes,
          ecu,
          baselineBytes,
          lockedRomRegions: romRegions,
        });
        setAnalysisByProjectId((prev) => ({ ...prev, [latestProject.id]: nextAnalysis }));
      } else if (isModified) {
        // Also persist the synthetic stock baseline so re-uploading this exported .bin shows exact diffs
        const stockProj: TuningProject = {
          ...latestProject,
          activeSolutions: [],
          customTunes: structuredClone(DEFAULT_CUSTOM_TUNES),
          disabledDtcs: [],
        };
        const stockBytes = buildAuthenticEcuBinary(stockProj);
        void computeSha256Hex(stockBytes).then((hash) =>
          putStockBaselineBinary({
            sha256Hex: hash,
            ecuId: ecu.id,
            softwareVersion: latestProject.softwareVersion,
            fileName: latestProject.fileName,
            bytes: stockBytes,
          })
        );
      }

      // Trigger real browser download
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);

      const safeCost = Math.max(0, Math.min(profile.tokens, Math.round(tokenCost)));
      const nextTokens = profile.tokens - safeCost;
      const nextRev = latestProject.revisionCount + 1;
      const orderId = makeSafeDocId(`ord-${Date.now()}`);

      setProfile((p) => ({ ...p, tokens: nextTokens }));
      setProjects((prev) =>
        prev.map((p) =>
          p.id === latestProject.id
            ? { ...p, status: 'saved', revisionCount: nextRev, updatedAtMs: Date.now() }
            : p
        )
      );

      const unmappedCount = dtcVerification?.unmapped.length ?? 0;
      const verifiedCount = dtcVerification?.verified.length ?? 0;
      const dtcNote =
        verifiedCount > 0 && unmappedCount > 0
          ? ` · ${verifiedCount} DTC(s) patched in ROM; ${unmappedCount} unmapped (${dtcVerification!.unmapped.slice(0, 3).join(', ')})`
          : verifiedCount > 0
            ? ` · ${verifiedCount} DTC(s) patched in ROM (${appliedOemDtcDiffs} entries)`
            : unmappedCount > 0
              ? ` · WARNING: ${dtcVerification!.unmapped.slice(0, 3).join(', ')} NOT mapped in ROM bytes (use Find Byte or Import Def)`
              : '';
      playTone(profile.soundEnabled, 'success');
      if (unmappedCount > 0 && verifiedCount === 0 && rawBuf) {
        showToast(
          'Saved with warning — DTC unmapped',
          `${dtcVerification!.unmapped.slice(0, 3).join(', ')} not mapped in raw ROM bytes; use Find Byte or Import Def`,
          'info'
        );
      } else {
        showToast('File saved & verified', `${downloadName}${dtcNote}`, 'success');
      }

      if (!uid) {
        setOrders((prev) => [
          {
            id: orderId,
            ownerId: 'local',
            projectId: latestProject.id,
            summary: summary.slice(0, 180),
            ecuId: latestProject.ecuId,
            fileName: downloadName.slice(0, 120),
            tokenCost: safeCost,
            orderType: 'export',
            status: 'completed',
            createdAtMs: Date.now(),
          },
          ...prev,
        ]);
        await appendLog(
          latestProject.id,
          `Saved verified rev #${nextRev} (${safeCost} tokens)${dtcNote}`.slice(0, 160),
          'checkout'
        );
        return;
      }

      const path = `users/${uid}/projects/${activeProject.id}`;
      const pendingCreate = pendingProjectCreatesRef.current.get(activeProject.id);
      if (pendingCreate) {
        await pendingCreate.catch(() => undefined);
      }
      const safeSummary = summary.trim().slice(0, 180) || 'Calibration export';
      const safeDownloadName = downloadName.trim().slice(0, 120) || 'tuned.bin';
      const projectUpdatePatch: Record<string, unknown> = {
        status: 'saved',
        revisionCount: nextRev,
        checksumMode: isProvisionalExport ? 'professional_ext' : 'native',
        ...(isProvisionalExport ? {} : { checksumStatus: 'correct' }),
        updatedAt: serverTimestamp(),
      };
      const orderPayload = {
        ownerId: uid,
        projectId: activeProject.id,
        summary: safeSummary,
        ecuId: activeProject.ecuId,
        fileName: safeDownloadName,
        tokenCost: safeCost,
        orderType: 'export',
        status: 'completed',
        createdAt: serverTimestamp(),
      };
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'users', uid, 'projects', activeProject.id), projectUpdatePatch);
        if (safeCost > 0) {
          batch.update(doc(db, 'users', uid), {
            tokens: nextTokens,
            updatedAt: serverTimestamp(),
          });
        }
        batch.set(doc(db, 'users', uid, 'orders', orderId), orderPayload);
        await batch.commit();
      } catch (err) {
        if (isFirestoreNotFound(err) || isFirestorePermissionDenied(err)) {
          try {
            const projRef = doc(db, 'users', uid, 'projects', activeProject.id);
            let existingCreatedAt: unknown = undefined;
            try {
              const snap = await getDoc(projRef);
              if (snap.exists()) existingCreatedAt = snap.data()?.createdAt;
            } catch {
              // Proceed with full payload creation
            }
            const healedPayload = {
              ...buildProjectDocPayload(
                uid,
                {
                  ...activeProject,
                  status: 'saved',
                  revisionCount: nextRev,
                  checksumStatus: isProvisionalExport ? activeProject.checksumStatus : 'correct',
                },
                existingCreatedAt
              ),
              checksumMode: isProvisionalExport ? 'professional_ext' : 'native',
              checksumStatus: isProvisionalExport ? activeProject.checksumStatus : 'correct',
            };
            const healBatch = writeBatch(db);
            healBatch.set(projRef, healedPayload);
            if (safeCost > 0) {
              healBatch.update(doc(db, 'users', uid), {
                tokens: nextTokens,
                updatedAt: serverTimestamp(),
              });
            }
            healBatch.set(doc(db, 'users', uid, 'orders', orderId), orderPayload);
            await healBatch.commit();
          } catch (healErr) {
            showToast(
              'Cloud sync failed',
              formatSyncErrorReason(healErr, 'File downloaded, but cloud history could not update'),
              'error'
            );
            handleFirestoreError(healErr, OperationType.WRITE, path);
          }
        } else {
          showToast(
            'Cloud sync failed',
            formatSyncErrorReason(err, 'File downloaded, but cloud history could not update'),
            'error'
          );
          handleFirestoreError(err, OperationType.WRITE, path);
        }
      }
      await appendLog(
        activeProject.id,
        `Saved verified rev #${nextRev} (${safeCost} tokens)`,
        'checkout'
      );
    },
    [
      activeProject,
      analysisByProjectId,
      romRegionsByProjectId,
      backupShaByProjectId,
      safetyReport,
      profile.tokens,
      profile.soundEnabled,
      uid,
      appendLog,
      showToast,
    ]
  );

  // Upgrade account to Pro plan (unlocks Torque + OBD Unlock solutions)
  const upgradeToPro = useCallback(async () => {
    if (profile.plan === 'pro' || profile.tokens < PRO_UPGRADE_TOKEN_COST) return;
    const nextTokens = profile.tokens - PRO_UPGRADE_TOKEN_COST;
    const orderId = makeSafeDocId(`pro-${Date.now()}`);

    setProfile((p) => ({ ...p, plan: 'pro', tokens: nextTokens }));
    playTone(profile.soundEnabled, 'success');
    showToast('Pro tier unlocked', 'Torque & OBD Unlock solutions are now active', 'success');

    if (!uid) {
      setOrders((prev) => [
        {
          id: orderId,
          ownerId: 'local',
          projectId: activeProject.id,
          summary: 'ATunerMasterProByAWAT Pro Tier Unlock (Torque + OBD Unlock)',
          ecuId: activeProject.ecuId,
          fileName: activeProject.fileName,
          tokenCost: PRO_UPGRADE_TOKEN_COST,
          orderType: 'pro_upgrade',
          status: 'completed',
          createdAtMs: Date.now(),
        },
        ...prev,
      ]);
      await appendLog(activeProject.id, 'Upgraded workspace to Pro tier', 'checkout');
      return;
    }

    const path = `users/${uid}`;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), {
        plan: 'pro',
        tokens: nextTokens,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', uid, 'orders', orderId), {
        ownerId: uid,
        projectId: activeProject.id,
        summary: 'ATunerMasterProByAWAT Pro Tier Unlock (Torque + OBD Unlock)',
        ecuId: activeProject.ecuId,
        fileName: activeProject.fileName,
        tokenCost: PRO_UPGRADE_TOKEN_COST,
        orderType: 'pro_upgrade',
        status: 'completed',
        createdAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    await appendLog(activeProject.id, 'Upgraded workspace to Pro tier', 'checkout');
  }, [profile.plan, profile.tokens, profile.soundEnabled, activeProject, uid, appendLog, showToast]);

  const toggleSound = useCallback(async () => {
    const next = !profile.soundEnabled;
    setProfile((p) => ({ ...p, soundEnabled: next }));
    if (next) playTone(true, 'tick');
    if (!uid) return;
    const path = `users/${uid}`;
    try {
      await updateDoc(doc(db, 'users', uid), {
        soundEnabled: next,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }, [profile.soundEnabled, uid]);

  const handleSignIn = useCallback(async () => {
    if (authBusy) return;
    setAuthBusy(true);
    setSyncError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: string }).code ?? '')
          : '';
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled';

      if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed-by-user')) {
        return;
      }

      if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        const isIp = host === '127.0.0.1' || host === '[::1]' || host === '::1';
        const reason = isIp
          ? 'Google Sign-In requires http://localhost:25340/#app instead of IP loopback. Use the "Switch to localhost" button above.'
          : `Google Sign-In needs "${host || 'this domain'}" listed under Firebase Console → Authentication → Settings → Authorized domains (or use the Windows ZIP).`;
        setSyncError(reason);
        showToast(
          isIp ? 'Switch to localhost' : 'Authorize domain in Firebase',
          isIp ? 'Google Sign-In works on localhost:25340' : `Add ${host || 'domain'} in Firebase Auth settings`,
          'error'
        );
        return;
      }

      if (code === 'auth/network-request-failed' || msg.includes('network-request-failed')) {
        setSyncError('Internet connection is required to sign in or register with Google.');
        showToast('No internet connection', 'Connect online for Google Sign-In', 'error');
        return;
      }

      const inIframe =
        typeof window !== 'undefined' &&
        (() => {
          try {
            return window.self !== window.top;
          } catch {
            return true;
          }
        })();

      if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
        if (!inIframe) {
          try {
            await signInWithGoogleRedirect();
            return;
          } catch {
            // Fall through to helpful popup error
          }
        }
        setSyncError(
          'Browser popup was blocked inside this embedded frame. Click "Open in Own Browser Window to Sign In" below.'
        );
        showToast('Popup blocked', 'Open in your own browser window to sign in', 'error');
        return;
      }

      setSyncError('Google sign-in failed. Please allow popups or open in your own browser window and try again.');
      showToast('Sign-in failed', 'Please allow popups and try again', 'error');
    } finally {
      setAuthBusy(false);
    }
  }, [authBusy, showToast]);

  const handleSignOut = useCallback(async () => {
    await signOutUser();
    bootstrappedUidRef.current = null;
    setProfileReady(false);
    resetLocalWorkspaceState();
    showToast('Signed out', 'Sign in with Google to continue', 'info');
  }, [resetLocalWorkspaceState, showToast]);

  const activeAnalysis = analysisByProjectId[activeProject.id] ?? null;
  const activeRealDiffRows: PatchDiffRow[] = activeAnalysis?.realDiffRows ?? [];

  // Defer uncached OEM DTC scanning off the tab-click frame so switching to DTC Codes paints immediately
  useEffect(() => {
    if (!dtcScanEnabled || !activeBinaryBytesForSafety || activeEcu.id === 'UNKNOWN_ECU') {
      return;
    }
    const baselineBytes = originalBaselineRef.current.get(activeProject.id) ?? null;
    const source =
      baselineBytes && baselineBytes.byteLength === activeBinaryBytesForSafety.byteLength
        ? baselineBytes
        : activeBinaryBytesForSafety;
    const regions = romRegionsByProjectId[activeProject.id];
    const cached = dtcScanCacheRef.current.get(activeProject.id);
    if (
      cached &&
      cached.source === source &&
      cached.ecuId === activeEcu.id &&
      cached.regions === regions
    ) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const excludedRanges: Array<[number, number]> = [];
      if (regions) {
        for (const r of regions) {
          excludedRanges.push([r.sumloc, r.sumloc + 4]);
          if (r.algo !== 'sum5aa5') {
            excludedRanges.push([r.xorloc, r.xorloc + 4]);
          }
        }
      }
      const result = scanOemDtcTable(source, activeEcu, excludedRanges);
      dtcScanCacheRef.current.set(activeProject.id, {
        source,
        ecuId: activeEcu.id,
        regions,
        result,
      });
      setDtcScanNonce((n) => n + 1);
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [dtcScanEnabled, activeBinaryBytesForSafety, activeEcu, activeProject.id, romRegionsByProjectId]);

  const activeOemDtcScan: OemDtcScanResult | null = useMemo(() => {
    if (dtcScanNonce < 0) return null;
    return dtcScanCacheRef.current.get(activeProject.id)?.result ?? null;
  }, [dtcScanNonce, activeProject.id]);

  const activeManualDtcBytePatches: ManualDtcBytePatch[] = useMemo(() => {
    const baseSha = (backupShaByProjectId[activeProject.id] || '').toLowerCase();
    const currSha = (
      sha256ByProjectId[activeProject.id] ||
      activeImportResult?.sha256Hex ||
      ''
    ).toLowerCase();
    return (
      (baseSha ? manualBytePatchesBySha[baseSha] : undefined) ??
      (currSha ? manualBytePatchesBySha[currSha] : undefined) ??
      []
    );
  }, [
    activeProject.id,
    backupShaByProjectId,
    sha256ByProjectId,
    activeImportResult?.sha256Hex,
    manualBytePatchesBySha,
  ]);

  const activeCustomTuneCapabilities: Record<
    keyof CustomTunesConfig,
    CustomTuneCapability
  > = useMemo(() => {
    const baselineBytes = originalBaselineRef.current.get(activeProject.id) ?? null;
    const source =
      baselineBytes &&
      activeBinaryBytesForSafety &&
      baselineBytes.byteLength === activeBinaryBytesForSafety.byteLength
        ? baselineBytes
        : activeBinaryBytesForSafety;
    const regions = romRegionsByProjectId[activeProject.id];
    const excludedRanges: Array<[number, number]> = [];
    if (regions) {
      for (const r of regions) {
        excludedRanges.push([r.sumloc, r.sumloc + 4]);
        if (r.algo !== 'sum5aa5') {
          excludedRanges.push([r.xorloc, r.xorloc + 4]);
        }
      }
    }
    return scanOemCustomTuneCapabilities(source, activeEcu, excludedRanges);
  }, [activeProject.id, activeBinaryBytesForSafety, activeEcu, romRegionsByProjectId]);

  const activeSolutionCapabilities: Record<SolutionId, SolutionCapability> = useMemo(
    () =>
      evaluateSolutionCapabilities({
        ecu: activeEcu,
        detectedSw: detectionByProjectId[activeProject.id]?.detectedSw,
        oemDtcScan: activeOemDtcScan,
      }),
    [activeEcu, detectionByProjectId, activeProject.id, activeOemDtcScan]
  );

  return {
    user,
    authReady,
    profileReady,
    retrySync,
    authBusy,
    syncError,
    isSignedIn: Boolean(user),
    ...access,
    profile,
    projects,
    activeProject,
    activeEcu,
    activeDetection: detectionByProjectId[activeProject.id] ?? null,
    activeCalibrationAnalysis: activeAnalysis,
    activeCustomTuneCapabilities,
    activeSolutionCapabilities,
    activeOemDtcScan,
    activeManualDtcBytePatches,
    activeRealDiffRows,
    activeRomBytes: bufferVersion >= 0 ? (binaryBuffersRef.current.get(activeProject.id) ?? null) : null,
    activeRomRegions: romRegionsByProjectId[activeProject.id] ?? [],
    hasActiveProject: projects.length > 0 && Boolean(activeProject.id),
    hasUploadedBinary: bufferVersion >= 0 && binaryBuffersRef.current.has(activeProject.id),
    safetyReport,
    repairCompliance,
    setRepairCompliance,
    programmingAttestation,
    setProgrammingAttestation,
    immutableBackups,
    restoreFromImmutableBackup,
    binaryTransferStatus,
    registerLiveBinaryLookup,
    hydrateActiveProjectBinary,
    logs,
    orders,
    toast,
    dismissToast: () => setToast(null),
    toggleSolution,
    applyCustomTune,
    toggleDtc,
    batchDisableDtcs,
    restoreManualDtcs,
    addManualDtcBytePatches,
    removeManualDtcBytePatch,
    completeChecksumFix,
    provisionalExternalFlasher: Boolean(provisionalExternalFlasherByProjectId[activeProject.id]),
    setProvisionalExternalFlasher,
    setActiveRomRegions,
    applyActiveRomChecksumFix,
    selectEcu,
    reassignActiveFileEcu,
    openPresetFile,
    uploadBinaryFile,
    switchProject,
    deleteProject,
    resetProjectToStock,
    applyVideoDemoPreset,
    exportAndSaveFile,
    upgradeToPro,
    toggleSound,
    handleSignIn,
    handleSignOut,
    showToast,
  };
}
