import {
  ChecksumBlock,
  CustomTunesConfig,
  EcuDefinition,
  SolutionId,
} from '../types/ztune';
import { PatchDiffRow } from '../utils/binaryCalibration';
import { RomChecksumRegion } from '../utils/nissanChecksum';

// Canonical technical UI status constants required by ATunerMasterProByAWAT safety specs
export type EcuIdStatus = 'ECU IDENTIFIED' | 'ECU NOT IDENTIFIED';
export type FileValidityStatus = 'FILE VALID' | 'FILE CORRUPTED';
export type FileStateStatus = 'FILE ORIGINAL' | 'FILE MODIFIED';
export type ModificationDetectionStatus =
  | 'MODIFICATION NONE'
  | 'MODIFICATION DETECTED'
  | 'MODIFICATION UNKNOWN';
export type ChecksumSafetyStatus =
  | 'CHECKSUM VALID'
  | 'CHECKSUM INVALID'
  | 'CHECKSUM UNSUPPORTED';
export type HardwareCompatibilityStatus =
  | 'HARDWARE COMPATIBLE'
  | 'HARDWARE INCOMPATIBLE';
export type ProgrammingGateStatus =
  | 'PROGRAMMING READY'
  | 'PROGRAMMING BLOCKED'
  | 'SAFETY VALIDATION FAILED';

export type FlashFormatType = 'raw_binary' | 'intel_hex' | 'motorola_srec';

export type EcuArchitectureId =
  | 'tricore'
  | 'superh'
  | 'v850_denso'
  | 'rh850_denso'
  | 'rh850_hitachi'
  | 'mpc5xx'
  | 'c167'
  | 'unknown';

export type ChecksumAlgorithmId =
  | 'nissan_hitachi_sh'
  | 'denso_toyota_nec'
  | 'bosch_tricore_crc'
  | 'bosch_mpc_twos_comp'
  | 'bosch_c167_multipoint'
  | 'continental_simos_crc'
  | 'delphi_crc'
  | 'marelli_iaw_sum'
  | 'oem_generic_crc'
  | 'twos_complement_boot_app_le'
  | 'twos_complement_boot_app_be'
  | 'unsupported';

export type ProgrammingProtocol =
  | 'UDS / CAN'
  | 'KWP2000 / K-Line'
  | 'TP2.0 / CAN'
  | 'TriCore Boot (BSL)'
  | 'AUD / NBD / JTAG'
  | 'Renesas SH Boot'
  | 'BDM / MPC5xx'
  | 'J1939 / CAN'
  | 'UNKNOWN';

export interface EcuSafetyProfile {
  ecuId: string;
  architecture: EcuArchitectureId;
  endianness: 'le' | 'be';
  mcuFamily: string;
  protocol: ProgrammingProtocol;
  supportedFlashSizes: number[];
  eepromSizeBytes: number;
  checksumAlgorithm: ChecksumAlgorithmId;
  nativeChecksumCapable: boolean;
}

// Engine A: File Import Engine
export interface FileImportResult {
  valid: boolean;
  status: FileValidityStatus;
  fileName: string;
  extension: string;
  format: FlashFormatType;
  rawSizeBytes: number;
  decodedSizeBytes: number;
  decodedBytes: Uint8Array;
  sha256Hex: string;
  crc32: number;
  isDuplicateUpload: boolean;
  corruptionReasons: string[];
  warnings: string[];
}

// Engine B: ECU Identification Engine
export interface EcuIdentificationResult {
  identified: boolean;
  status: EcuIdStatus;
  ecu: EcuDefinition;
  ecuLabel: string;
  confidence: 'exact' | 'family' | 'unknown';
  method:
    | 'sha256_official'
    | 'sha256_baseline'
    | 'binary_oem_signature'
    | 'binary_atcal_descriptor'
    | 'binary_sh2_checksum_vector'
    | 'unidentified';
  detectedSw: string;
  detectedHw: string;
  detectedMcu: string;
  detectedVehicle: string;
  detectedEngine: string;
  onlineMatched: boolean;
  matchReason: string;
  warnings: string[];
}

// Engine C: Binary Analysis Engine
export interface CalibrationRegionInfo {
  name: string;
  startOffset: number;
  endOffset: number;
  crc32Hex: string;
}

export interface BinaryAnalysisResult {
  valid: boolean;
  fileStatus: FileValidityStatus;
  detectedArchitecture: EcuArchitectureId;
  expectedArchitecture: EcuArchitectureId;
  architectureMatch: boolean;
  endianness: 'le' | 'be';
  flashOrEeprom: 'FLASH' | 'EEPROM' | 'UNKNOWN';
  fileSizeValid: boolean;
  sizeCompatibilityReason: string;
  resetVectorHex: string;
  hasStructuredLayout: boolean;
  calibrationRegions: CalibrationRegionInfo[];
  entropyEstimate: number;
  corruptedSectors: string[];
  warnings: string[];
}

// Engine D: Calibration Analysis Engine
export interface CalibrationAnalysisReport {
  fileState: FileStateStatus;
  modificationStatus: ModificationDetectionStatus;
  isModified: boolean;
  isPartiallyModified: boolean;
  modifiedExternally: boolean;
  hasUnknownModifications: boolean;
  activeSolutions: SolutionId[];
  customTunes: CustomTunesConfig;
  disabledDtcs: string[];
  diffByteCount: number;
  realDiffRows: PatchDiffRow[];
  hasBaselineComparison: boolean;
  atcalPresent: boolean;
  atcalRecordValid: boolean;
  bodyIntegrityValid: boolean;
  summary: string;
}

// Engine E: Modification Validation Engine
export interface AuthorizedRepairCompliance {
  authorized: boolean;
  workflowType: 'oem_repair' | 'offroad_motorsport' | 'bench_recovery' | 'unverified';
  technicianName: string;
  workOrderRef: string;
  recordedAtMs: number;
}

export interface ModificationValidationResult {
  allowed: boolean;
  status: 'VALID' | 'SAFETY VALIDATION FAILED' | 'BLOCKED';
  restrictedCategories: Array<'emissions' | 'safety_torque' | 'anti_theft'>;
  requiresComplianceAttestation: boolean;
  existingModDetected: boolean;
  duplicateModSkipped: boolean;
  partialModDetected: boolean;
  unrelatedRegionsPreserved: boolean;
  errors: string[];
  warnings: string[];
}

// Engine F: Checksum Engine
export interface ChecksumEvaluationResult {
  status: ChecksumSafetyStatus;
  firestoreStatus: 'correct' | 'incorrect';
  supported: boolean;
  algorithmId: ChecksumAlgorithmId;
  algorithmLabel: string;
  preModValid: boolean | null;
  postModValid: boolean | null;
  blocks: ChecksumBlock[];
  romRegions: RomChecksumRegion[];
  blockedReason: string | null;
}

export interface ChecksumRecalcResult {
  ok: boolean;
  status: ChecksumSafetyStatus;
  patchedBytes?: Uint8Array;
  diffCount: number;
  blocks: ChecksumBlock[];
  message: string;
}

// Engine G: File Integrity Engine
export interface FileIntegrityResult {
  valid: boolean;
  inputSha256Hex: string;
  outputSha256Hex: string;
  inputCrc32: number;
  outputCrc32: number;
  unrelatedRegionsPreserved: boolean;
  reopenChecksumValid: boolean;
  reopenCalibrationMatch: boolean;
  errors: string[];
}

// Engine H: Backup and Recovery Engine
export interface BackupOperationLogEntry {
  timestampMs: number;
  operation: string;
  ecuId: string;
  originalSha256Hex: string;
  resultingSha256Hex?: string;
  note: string;
}

export interface ImmutableBackupRecord {
  backupId: string;
  ecuId: string;
  fileName: string;
  softwareVersion: string;
  fileSizeBytes: number;
  originalSha256Hex: string;
  bytes: Uint8Array;
  createdAtMs: number;
  lockedImmutable: true;
  operations: BackupOperationLogEntry[];
}

// Engine I: Programming Compatibility Engine
export interface ProgrammingAttestation {
  voltageStableConfirmed: boolean;
  powerSupplyVolts: number;
  commStableConfirmed: boolean;
  targetRegionConfirmed: boolean;
  operatorNote?: string;
}

export interface ProgrammingCompatibilityCheckItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface ProgrammingCompatibilityResult {
  compatible: boolean;
  hardwareStatus: HardwareCompatibilityStatus;
  gateStatus: ProgrammingGateStatus;
  protocol: ProgrammingProtocol;
  mcu: string;
  checks: ProgrammingCompatibilityCheckItem[];
  blockers: string[];
  disclaimer: string;
}

// Engine J: Logging and Diagnostics Engine
export interface DiagnosticLogEntry {
  id: string;
  timestampMs: number;
  engine: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J';
  severity: 'info' | 'warn' | 'error' | 'block';
  code: string;
  message: string;
}

export interface WorkspaceSafetyReport {
  evaluatedAtMs: number;
  ecuStatus: EcuIdStatus;
  fileValidityStatus: FileValidityStatus;
  fileStateStatus: FileStateStatus;
  modificationStatus: ModificationDetectionStatus;
  checksumStatus: ChecksumSafetyStatus;
  hardwareStatus: HardwareCompatibilityStatus;
  gateStatus: ProgrammingGateStatus;
  importResult: FileImportResult | null;
  identification: EcuIdentificationResult;
  binaryAnalysis: BinaryAnalysisResult | null;
  calibrationReport: CalibrationAnalysisReport | null;
  modificationValidation: ModificationValidationResult | null;
  checksumEvaluation: ChecksumEvaluationResult;
  compatibilityResult: ProgrammingCompatibilityResult;
  provisionalSupported?: boolean;
  hasImmutableBackup: boolean;
  immutableBackupSha256: string | null;
  diagnostics: DiagnosticLogEntry[];
}
