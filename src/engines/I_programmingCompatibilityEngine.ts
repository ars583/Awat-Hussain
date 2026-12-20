import { deriveEcuSafetyProfile } from './C_binaryAnalysisEngine';
import {
  BinaryAnalysisResult,
  ChecksumEvaluationResult,
  EcuIdentificationResult,
  FileImportResult,
  HardwareCompatibilityStatus,
  ModificationValidationResult,
  ProgrammingAttestation,
  ProgrammingCompatibilityCheckItem,
  ProgrammingCompatibilityResult,
  ProgrammingGateStatus,
} from './types';

export const HARDWARE_SAFETY_DISCLAIMER =
  'Software validation alone cannot guarantee physical ECU hardware safety. Always maintain stable 12.5V–13.8V battery support, verify wiring/pinout and communication stability, and keep the immutable original backup before flashing.';

export const DEFAULT_PROGRAMMING_ATTESTATION: ProgrammingAttestation = {
  voltageStableConfirmed: false,
  powerSupplyVolts: 13.2,
  commStableConfirmed: false,
  targetRegionConfirmed: false,
};

export function runProgrammingCompatibilityEngine(params: {
  importResult: FileImportResult | null;
  identification: EcuIdentificationResult;
  binaryAnalysis: BinaryAnalysisResult | null;
  checksumEvaluation: ChecksumEvaluationResult;
  modificationValidation: ModificationValidationResult | null;
  attestation?: ProgrammingAttestation | null;
  hasBinaryBuffer: boolean;
  provisionalExternalFlasher?: boolean;
}): ProgrammingCompatibilityResult {
  const {
    importResult,
    identification,
    binaryAnalysis,
    checksumEvaluation,
    modificationValidation,
    attestation,
    hasBinaryBuffer,
    provisionalExternalFlasher = false,
  } = params;

  const profile = deriveEcuSafetyProfile(identification.ecu);
  const att = attestation ?? DEFAULT_PROGRAMMING_ATTESTATION;

  const fileValid = importResult
    ? importResult.valid && (binaryAnalysis ? binaryAnalysis.fileStatus === 'FILE VALID' : true)
    : hasBinaryBuffer;

  const ecuIdentified =
    identification.identified && identification.ecu.id !== 'UNKNOWN_ECU';

  const archOk =
    ecuIdentified && (binaryAnalysis ? binaryAnalysis.architectureMatch : true);

  const sizeOk =
    ecuIdentified && (binaryAnalysis ? binaryAnalysis.fileSizeValid : true);

  const protocolOk = ecuIdentified && profile.protocol !== 'UNKNOWN';

  const provisionalChecksumAllowed =
    Boolean(provisionalExternalFlasher) &&
    checksumEvaluation.status === 'CHECKSUM UNSUPPORTED' &&
    fileValid &&
    ecuIdentified &&
    archOk &&
    sizeOk &&
    protocolOk;

  const checksumOk =
    checksumEvaluation.status === 'CHECKSUM VALID' || provisionalChecksumAllowed;

  const complianceOk = modificationValidation
    ? modificationValidation.allowed
    : true;

  const voltageOk =
    Boolean(att.voltageStableConfirmed) &&
    Number.isFinite(att.powerSupplyVolts) &&
    att.powerSupplyVolts >= 12.0 &&
    att.powerSupplyVolts <= 15.5;

  const commOk = Boolean(att.commStableConfirmed);
  const regionOk = Boolean(att.targetRegionConfirmed);

  const checks: ProgrammingCompatibilityCheckItem[] = [
    {
      id: 'file_valid',
      label: 'Binary Structure & Readability',
      passed: fileValid,
      detail: fileValid
        ? 'Valid flash payload structure'
        : importResult?.corruptionReasons[0] ?? 'No verified binary loaded',
    },
    {
      id: 'ecu_identified',
      label: 'ECU Hardware & Software Identification',
      passed: ecuIdentified,
      detail: ecuIdentified
        ? `${identification.ecu.id} (${identification.detectedSw})`
        : 'ECU NOT IDENTIFIED (UNKNOWN ECU)',
    },
    {
      id: 'mcu_architecture',
      label: 'MCU / Processor Match',
      passed: archOk,
      detail: archOk
        ? `${profile.mcuFamily} · ${profile.architecture.toUpperCase()}`
        : binaryAnalysis?.warnings[0] ?? 'MCU architecture mismatch or unidentified',
    },
    {
      id: 'flash_layout',
      label: 'Flash Size & Memory Layout',
      passed: sizeOk,
      detail: sizeOk
        ? binaryAnalysis?.sizeCompatibilityReason || `${identification.ecu.fileSizeBytes} bytes`
        : binaryAnalysis?.sizeCompatibilityReason || 'Flash size incompatible',
    },
    {
      id: 'protocol',
      label: 'Bootloader / Programming Protocol',
      passed: protocolOk,
      detail: protocolOk ? profile.protocol : 'Protocol UNKNOWN',
    },
    {
      id: 'checksum',
      label: provisionalChecksumAllowed
        ? 'Professional Checksum Gate (External Flasher CS)'
        : 'Verified Checksum Engine Gate',
      passed: checksumOk,
      detail:
        checksumEvaluation.status === 'CHECKSUM VALID'
          ? `${checksumEvaluation.algorithmLabel}`
          : provisionalChecksumAllowed
            ? `PROFESSIONAL: Native checksum preserved untouched — external flasher must calculate CS on write`
            : checksumEvaluation.blockedReason ?? checksumEvaluation.status,
    },
    {
      id: 'compliance',
      label: 'Modification & Safety Compliance',
      passed: complianceOk,
      detail: complianceOk
        ? 'All active calibration changes validated'
        : modificationValidation?.errors[0] ?? 'Safety compliance check failed',
    },
    {
      id: 'voltage',
      label: 'Battery & Bench Power Stability (12.0–15.5V)',
      passed: voltageOk,
      detail: voltageOk
        ? `Confirmed stable at ${att.powerSupplyVolts.toFixed(1)}V`
        : 'Confirm stable power supply >= 12.0V before erase/write',
    },
    {
      id: 'comm_regions',
      label: 'Interface Communication & Programming Regions',
      passed: commOk && regionOk,
      detail:
        commOk && regionOk
          ? 'Stable CAN/K-Line/Boot comm & target sectors confirmed'
          : 'Confirm communication stability and target flash regions',
    },
  ];

  const hardwareOk = fileValid && ecuIdentified && archOk && sizeOk && protocolOk;
  const hardwareStatus: HardwareCompatibilityStatus = hardwareOk
    ? 'HARDWARE COMPATIBLE'
    : 'HARDWARE INCOMPATIBLE';

  const blockers = checks.filter((c) => !c.passed).map((c) => `${c.label}: ${c.detail}`);

  let gateStatus: ProgrammingGateStatus = 'PROGRAMMING READY';
  if (modificationValidation?.status === 'SAFETY VALIDATION FAILED') {
    gateStatus = 'SAFETY VALIDATION FAILED';
  } else if (blockers.length > 0) {
    gateStatus = 'PROGRAMMING BLOCKED';
  }

  return {
    compatible: hardwareOk && blockers.length === 0,
    hardwareStatus,
    gateStatus,
    protocol: profile.protocol,
    mcu: profile.mcuFamily,
    checks,
    blockers,
    disclaimer: HARDWARE_SAFETY_DISCLAIMER,
  };
}
