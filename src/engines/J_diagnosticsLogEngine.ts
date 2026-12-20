import {
  CustomTunesConfig,
  EcuDefinition,
  SolutionId,
} from '../types/ztune';
import { StockBaselineRecord } from '../utils/ecuBinaryStorage';
import { RomChecksumRegion } from '../utils/nissanChecksum';
import { runEcuIdentificationEngine } from './B_ecuIdentificationEngine';
import { runBinaryAnalysisEngine } from './C_binaryAnalysisEngine';
import { runCalibrationAnalysisEngine } from './D_calibrationAnalysisEngine';
import { evaluateModificationValidationEngine } from './E_modificationValidationEngine';
import { evaluateChecksumEngine } from './F_checksumEngine';
import { runProgrammingCompatibilityEngine } from './I_programmingCompatibilityEngine';
import {
  AuthorizedRepairCompliance,
  DiagnosticLogEntry,
  FileImportResult,
  ProgrammingAttestation,
  WorkspaceSafetyReport,
} from './types';

function makeDiag(
  engine: DiagnosticLogEntry['engine'],
  severity: DiagnosticLogEntry['severity'],
  code: string,
  message: string,
  idx: number
): DiagnosticLogEntry {
  return {
    id: `diag-${engine}-${idx}-${code}`,
    timestampMs: Date.now(),
    engine,
    severity,
    code,
    message,
  };
}

export interface BinarySafetyBase {
  importResult: FileImportResult | null;
  identification: ReturnType<typeof runEcuIdentificationEngine>;
  calibrationReport: ReturnType<typeof runCalibrationAnalysisEngine> | null;
  binaryAnalysis: ReturnType<typeof runBinaryAnalysisEngine> | null;
  checksumEvaluation: ReturnType<typeof evaluateChecksumEngine>;
  fileValidityStatus: WorkspaceSafetyReport['fileValidityStatus'];
  provisionalEligible: boolean;
  baseDiagnostics: DiagnosticLogEntry[];
  nextSeq: number;
  immutableBackupSha256: string | null;
}

export function evaluateBinarySafetyBase(params: {
  fileName: string;
  bytes: Uint8Array | null;
  sha256Hex: string;
  importResult: FileImportResult | null;
  ecuOverride?: EcuDefinition;
  matchedBaseline?: StockBaselineRecord | null;
  lockedRomRegions?: RomChecksumRegion[];
  immutableBackupSha256?: string | null;
}): BinarySafetyBase {
  const {
    fileName,
    bytes,
    sha256Hex,
    importResult,
    ecuOverride,
    matchedBaseline,
    lockedRomRegions,
    immutableBackupSha256,
  } = params;

  const baseDiagnostics: DiagnosticLogEntry[] = [];
  let seq = 0;

  // 1) Engine A diagnostics
  if (importResult && !importResult.valid) {
    importResult.corruptionReasons.forEach((r) => {
      baseDiagnostics.push(makeDiag('A', 'block', 'FILE_CORRUPTED', r, seq++));
    });
  } else if (importResult) {
    importResult.warnings.forEach((w) => {
      baseDiagnostics.push(makeDiag('A', 'warn', 'IMPORT_WARNING', w, seq++));
    });
  }

  // 2) Engine B: ECU Identification
  const identification =
    bytes && bytes.byteLength > 0
      ? runEcuIdentificationEngine({
          fileName,
          bytes,
          sha256Hex,
          matchedBaseline,
        })
      : {
          identified: Boolean(ecuOverride && ecuOverride.id !== 'UNKNOWN_ECU'),
          status:
            ecuOverride && ecuOverride.id !== 'UNKNOWN_ECU'
              ? ('ECU IDENTIFIED' as const)
              : ('ECU NOT IDENTIFIED' as const),
          ecu: ecuOverride!,
          ecuLabel: ecuOverride?.displayName ?? 'UNKNOWN ECU',
          confidence: ecuOverride && ecuOverride.id !== 'UNKNOWN_ECU' ? ('exact' as const) : ('unknown' as const),
          method: 'unidentified' as const,
          detectedSw: ecuOverride?.softwareVersion ?? 'UNIDENTIFIED',
          detectedHw: ecuOverride?.partNumber ?? 'UNIDENTIFIED',
          detectedMcu: ecuOverride?.mcu ?? 'UNKNOWN',
          detectedVehicle: ecuOverride?.vehicleLabel ?? 'Unidentified',
          detectedEngine: ecuOverride?.engineLabel ?? 'Unknown',
          onlineMatched: false,
          matchReason: 'Preset workspace definition (no physical upload yet).',
          warnings: [],
        };

  if (!identification.identified) {
    baseDiagnostics.push(
      makeDiag('B', 'block', 'ECU_NOT_IDENTIFIED', identification.matchReason, seq++)
    );
  } else {
    identification.warnings.forEach((w) => {
      baseDiagnostics.push(makeDiag('B', 'warn', 'ECU_FAMILY_ONLY', w, seq++));
    });
  }

  // 3) Engine D: Calibration Analysis (when bytes exist)
  const effectiveEcu = identification.ecu;
  const calibrationReport =
    bytes && bytes.byteLength > 0
      ? runCalibrationAnalysisEngine({
          bytes,
          ecu: effectiveEcu,
          baselineBytes: matchedBaseline?.bytes ?? null,
          lockedRomRegions,
        })
      : null;

  if (calibrationReport?.modificationStatus === 'MODIFICATION UNKNOWN') {
    baseDiagnostics.push(
      makeDiag(
        'D',
        'warn',
        'MODIFICATION_UNKNOWN',
        'Binary contains unmapped modifications or tampered ATCAL1 body compared to stock.',
        seq++
      )
    );
  }

  // 4) Engine C: Binary Analysis
  const binaryAnalysis =
    bytes && bytes.byteLength > 0
      ? runBinaryAnalysisEngine({
          bytes,
          ecu: effectiveEcu,
          ecuIdentified: identification.identified,
          hasStructuredLayout: Boolean(
            calibrationReport?.atcalPresent ||
              (calibrationReport && !calibrationReport.hasUnknownModifications)
          ),
        })
      : null;

  if (binaryAnalysis && !binaryAnalysis.valid) {
    binaryAnalysis.warnings.forEach((w) => {
      baseDiagnostics.push(makeDiag('C', 'error', 'BINARY_ARCH_MISMATCH', w, seq++));
    });
  }
  if (binaryAnalysis && !binaryAnalysis.fileSizeValid) {
    baseDiagnostics.push(
      makeDiag('C', 'block', 'FLASH_SIZE_MISMATCH', binaryAnalysis.sizeCompatibilityReason, seq++)
    );
  }

  // 5) Engine F: Checksum Evaluation
  const checksumEvaluation = evaluateChecksumEngine({
    bytes,
    ecu: effectiveEcu,
    ecuIdentified: identification.identified,
    lockedRomRegions,
    atcalChecksumFlagValid: calibrationReport?.atcalPresent
      ? calibrationReport.atcalRecordValid
      : undefined,
    bodyIntegrityValid: calibrationReport?.bodyIntegrityValid,
  });

  const fileValidityStatus: WorkspaceSafetyReport['fileValidityStatus'] =
    importResult && !importResult.valid
      ? 'FILE CORRUPTED'
      : binaryAnalysis && binaryAnalysis.fileStatus === 'FILE CORRUPTED'
        ? 'FILE CORRUPTED'
        : 'FILE VALID';

  const provisionalCanEnable =
    checksumEvaluation.status === 'CHECKSUM UNSUPPORTED' &&
    identification.identified &&
    fileValidityStatus === 'FILE VALID' &&
    (!binaryAnalysis || (binaryAnalysis.architectureMatch && binaryAnalysis.fileSizeValid));

  if (checksumEvaluation.status === 'CHECKSUM INVALID') {
    baseDiagnostics.push(
      makeDiag(
        'F',
        'error',
        'CHECKSUM_INVALID',
        'Flash checksum does not match verified ROM contents — recalculate before programming.',
        seq++
      )
    );
  }

  return {
    importResult,
    identification,
    calibrationReport,
    binaryAnalysis,
    checksumEvaluation,
    fileValidityStatus,
    provisionalEligible: provisionalCanEnable,
    baseDiagnostics,
    nextSeq: seq,
    immutableBackupSha256: immutableBackupSha256 ?? null,
  };
}

export function finalizeWorkspaceSafetyReport(params: {
  base: BinarySafetyBase;
  hasBinaryBuffer: boolean;
  activeSolutions: SolutionId[];
  disabledDtcs: string[];
  repairCompliance?: AuthorizedRepairCompliance | null;
  programmingAttestation?: ProgrammingAttestation | null;
  provisionalExternalFlasher?: boolean;
}): WorkspaceSafetyReport {
  const {
    base,
    hasBinaryBuffer,
    activeSolutions,
    disabledDtcs,
    repairCompliance,
    programmingAttestation,
    provisionalExternalFlasher = false,
  } = params;

  const diagnostics: DiagnosticLogEntry[] = base.baseDiagnostics.slice();
  let seq = base.nextSeq;

  const provisionalActive = Boolean(provisionalExternalFlasher) && base.provisionalEligible;
  if (base.checksumEvaluation.status === 'CHECKSUM UNSUPPORTED') {
    if (provisionalActive) {
      diagnostics.push(
        makeDiag(
          'F',
          'warn',
          'CHECKSUM_PROFESSIONAL_EXTCS',
          `Professional external-flasher mode active (${base.checksumEvaluation.algorithmLabel}). Native checksum bytes remain untouched; flash tool must compute CS on write.`,
          seq++
        )
      );
    } else {
      diagnostics.push(
        makeDiag(
          'F',
          'block',
          'CHECKSUM_UNSUPPORTED',
          base.checksumEvaluation.blockedReason ?? 'CHECKSUM NOT SUPPORTED – OPERATION BLOCKED',
          seq++
        )
      );
    }
  }

  const effectiveEcu = base.identification.ecu;

  // 6) Engine E: Modification Validation
  const effectiveSolutions =
    activeSolutions.length > 0
      ? activeSolutions
      : base.calibrationReport?.activeSolutions ?? [];
  const effectiveDtcs =
    disabledDtcs.length > 0 ? disabledDtcs : base.calibrationReport?.disabledDtcs ?? [];

  const modificationValidation = evaluateModificationValidationEngine({
    ecu: effectiveEcu,
    ecuIdentified: base.identification.identified,
    fileValid: base.fileValidityStatus === 'FILE VALID',
    activeSolutions: effectiveSolutions,
    disabledDtcs: effectiveDtcs,
    calibrationReport: base.calibrationReport,
    repairCompliance,
  });

  modificationValidation.errors.forEach((e) => {
    diagnostics.push(makeDiag('E', 'block', 'MOD_SAFETY_BLOCK', e, seq++));
  });

  // 7) Engine I: Programming Compatibility
  const compatibilityResult = runProgrammingCompatibilityEngine({
    importResult: base.importResult,
    identification: base.identification,
    binaryAnalysis: base.binaryAnalysis,
    checksumEvaluation: base.checksumEvaluation,
    modificationValidation,
    attestation: programmingAttestation,
    hasBinaryBuffer,
    provisionalExternalFlasher: provisionalActive,
  });

  if (compatibilityResult.hardwareStatus === 'HARDWARE INCOMPATIBLE') {
    diagnostics.push(
      makeDiag(
        'I',
        'block',
        'HARDWARE_INCOMPATIBLE',
        'Hardware, MCU, flash size, or protocol verification failed.',
        seq++
      )
    );
  }

  return {
    evaluatedAtMs: Date.now(),
    ecuStatus: base.identification.status,
    fileValidityStatus: base.fileValidityStatus,
    fileStateStatus: base.calibrationReport?.fileState ?? 'FILE ORIGINAL',
    modificationStatus: base.calibrationReport?.modificationStatus ?? 'MODIFICATION NONE',
    checksumStatus: base.checksumEvaluation.status,
    hardwareStatus: compatibilityResult.hardwareStatus,
    gateStatus: compatibilityResult.gateStatus,
    importResult: base.importResult,
    identification: base.identification,
    binaryAnalysis: base.binaryAnalysis,
    calibrationReport: base.calibrationReport,
    modificationValidation,
    checksumEvaluation: base.checksumEvaluation,
    compatibilityResult,
    provisionalSupported: provisionalActive,
    hasImmutableBackup: Boolean(base.immutableBackupSha256),
    immutableBackupSha256: base.immutableBackupSha256,
    diagnostics,
  };
}

export function evaluateWorkspaceSafetyReport(params: {
  fileName: string;
  bytes: Uint8Array | null;
  sha256Hex: string;
  importResult: FileImportResult | null;
  ecuOverride?: EcuDefinition;
  matchedBaseline?: StockBaselineRecord | null;
  lockedRomRegions?: RomChecksumRegion[];
  activeSolutions: SolutionId[];
  customTunes?: CustomTunesConfig;
  disabledDtcs: string[];
  repairCompliance?: AuthorizedRepairCompliance | null;
  programmingAttestation?: ProgrammingAttestation | null;
  immutableBackupSha256?: string | null;
  provisionalExternalFlasher?: boolean;
}): WorkspaceSafetyReport {
  const base = evaluateBinarySafetyBase(params);
  return finalizeWorkspaceSafetyReport({
    base,
    hasBinaryBuffer: Boolean(params.bytes && params.bytes.byteLength > 0),
    activeSolutions: params.activeSolutions,
    disabledDtcs: params.disabledDtcs,
    repairCompliance: params.repairCompliance,
    programmingAttestation: params.programmingAttestation,
    provisionalExternalFlasher: params.provisionalExternalFlasher,
  });
}
