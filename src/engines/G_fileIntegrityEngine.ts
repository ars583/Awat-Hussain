import { EcuDefinition, TuningProject } from '../types/ztune';
import {
  crc32WithExclusions,
  hasStructuredCalibrationLayout,
} from '../utils/binaryCalibration';
import {
  ManualDtcBytePatch,
  getEffectiveDtcCodesForProject,
  verifyDtcCodesDisabledInBuffer,
} from '../utils/dtcBinaryEngine';
import { computeSha256Hex } from '../utils/ecuBinaryStorage';
import { RomChecksumRegion } from '../utils/nissanChecksum';
import { runEcuIdentificationEngine } from './B_ecuIdentificationEngine';
import { runCalibrationAnalysisEngine } from './D_calibrationAnalysisEngine';
import { evaluateChecksumEngine } from './F_checksumEngine';
import { FileIntegrityResult } from './types';

function setsMatch(a: string[], b: string[]): boolean {
  const sa = new Set(a.map((x) => x.toUpperCase()));
  const sb = new Set(b.map((x) => x.toUpperCase()));
  if (sa.size !== sb.size) return false;
  for (const item of sa) {
    if (!sb.has(item)) return false;
  }
  return true;
}

export async function verifyExportedBinaryIntegrity(params: {
  inputBytes: Uint8Array;
  exportedBytes: Uint8Array;
  project: TuningProject;
  ecu: EcuDefinition;
  baselineBytes?: Uint8Array | null;
  lockedRomRegions?: RomChecksumRegion[];
  provisionalExternalFlasher?: boolean;
  manualBytePatches?: ManualDtcBytePatch[];
}): Promise<FileIntegrityResult> {
  const {
    inputBytes,
    exportedBytes,
    project,
    ecu,
    baselineBytes,
    lockedRomRegions,
    provisionalExternalFlasher = false,
    manualBytePatches = [],
  } = params;

  const [inputSha256Hex, outputSha256Hex] = await Promise.all([
    computeSha256Hex(inputBytes),
    computeSha256Hex(exportedBytes),
  ]);
  const inputCrc32 = crc32WithExclusions(inputBytes);
  const outputCrc32 = crc32WithExclusions(exportedBytes);
  const errors: string[] = [];

  if (exportedBytes.byteLength !== inputBytes.byteLength || exportedBytes.byteLength === 0) {
    errors.push(
      `Exported binary size (${exportedBytes.byteLength}) does not match input flash size (${inputBytes.byteLength}).`
    );
  }

  // Check CPU reset vectors & non-calibration bootloader region integrity
  let unrelatedRegionsPreserved = exportedBytes.byteLength === inputBytes.byteLength;
  const layout = hasStructuredCalibrationLayout(inputBytes, ecu);
  if (unrelatedRegionsPreserved) {
    const vectorCheckEnd = Math.min(exportedBytes.byteLength, 0x200);
    for (let i = 0; i < vectorCheckEnd; i++) {
      if (inputBytes[i] !== exportedBytes[i]) {
        unrelatedRegionsPreserved = false;
        errors.push(`CPU reset/trap vector altered at 0x${i.toString(16).toUpperCase()}.`);
        break;
      }
    }
    if (unrelatedRegionsPreserved && layout.detected && layout.bootCheckEnd > 0x200) {
      // Boot block excluding final 4-byte boot checksum must match verbatim
      for (let i = 0x200; i < layout.bootCheckEnd - 4 && i < exportedBytes.byteLength; i++) {
        if (inputBytes[i] !== exportedBytes[i]) {
          unrelatedRegionsPreserved = false;
          errors.push(`Unrelated bootloader region modified at 0x${i.toString(16).toUpperCase()}.`);
          break;
        }
      }
    }
  }

  // Re-open the saved binary independently through Engines B + D + F
  const reopenId = runEcuIdentificationEngine({
    fileName: '',
    bytes: exportedBytes,
    sha256Hex: outputSha256Hex,
  });

  const reopenCal = runCalibrationAnalysisEngine({
    bytes: exportedBytes,
    ecu: reopenId.identified ? reopenId.ecu : ecu,
    baselineBytes: baselineBytes ?? inputBytes,
    lockedRomRegions,
  });

  const reopenChecksum = evaluateChecksumEngine({
    bytes: exportedBytes,
    ecu: reopenId.identified ? reopenId.ecu : ecu,
    ecuIdentified: reopenId.identified || ecu.id !== 'UNKNOWN_ECU',
    lockedRomRegions,
    atcalChecksumFlagValid: reopenCal.atcalPresent ? reopenCal.atcalRecordValid : undefined,
    bodyIntegrityValid: reopenCal.bodyIntegrityValid,
  });

  const reopenChecksumValid = reopenChecksum.status === 'CHECKSUM VALID';
  const provisionalChecksumAccepted =
    provisionalExternalFlasher && reopenChecksum.status === 'CHECKSUM UNSUPPORTED';
  if (!reopenChecksumValid && !provisionalChecksumAccepted) {
    errors.push(
      reopenChecksum.blockedReason ??
        `Re-opened exported binary failed checksum verification (${reopenChecksum.status}).`
    );
  }

  const solMatch = setsMatch(project.activeSolutions, reopenCal.activeSolutions);
  const dtcMatch = setsMatch(project.disabledDtcs, reopenCal.disabledDtcs);
  const tunesMatch =
    Boolean(project.customTunes.stage.enabled && project.customTunes.stage.level !== 'off') ===
      Boolean(reopenCal.customTunes.stage.enabled && reopenCal.customTunes.stage.level !== 'off') &&
    project.customTunes.pops.enabled === reopenCal.customTunes.pops.enabled &&
    project.customTunes.hardcut.enabled === reopenCal.customTunes.hardcut.enabled &&
    project.customTunes.rpm.enabled === reopenCal.customTunes.rpm.enabled &&
    project.customTunes.speed.enabled === reopenCal.customTunes.speed.enabled &&
    project.customTunes.idle.enabled === reopenCal.customTunes.idle.enabled &&
    project.customTunes.fan.enabled === reopenCal.customTunes.fan.enabled;

  const { manualCodes, solutionLinkedCodes, allCodesToMask } =
    getEffectiveDtcCodesForProject(project);
  const effectiveDiffSet = new Set(allCodesToMask);
  const packedOemDtcMatch =
    !reopenCal.atcalPresent &&
    !layout.detected &&
    manualCodes.every((c) => reopenCal.disabledDtcs.includes(c) || !effectiveDiffSet.has(c)) &&
    reopenCal.disabledDtcs.length >= manualCodes.length &&
    reopenCal.disabledDtcs.every((c) => effectiveDiffSet.has(c));

  let oemPhysicalDtcVerified = false;
  let mappedDtcStillActive: string[] = [];
  if (!layout.detected && (allCodesToMask.length > 0 || manualBytePatches.length > 0)) {
    const scanSource =
      baselineBytes && baselineBytes.byteLength === exportedBytes.byteLength
        ? baselineBytes
        : inputBytes.byteLength === exportedBytes.byteLength
          ? inputBytes
          : exportedBytes;
    const verification = verifyDtcCodesDisabledInBuffer({
      bytes: exportedBytes,
      ecu: reopenId.identified ? reopenId.ecu : ecu,
      codes: allCodesToMask,
      baselineBytes: scanSource,
      manualBytePatches,
    });
    mappedDtcStillActive = verification.stillActive;

    if (!reopenCal.atcalPresent && verification.stillActive.length === 0) {
      const verifiedSet = new Set(verification.verified);
      const matchedAllCount = verification.verified.length;
      const matchedManualCount = manualCodes.filter((c) => verifiedSet.has(c)).length;
      const matchedSolCount = solutionLinkedCodes.filter((c) => verifiedSet.has(c)).length;
      const manualSatisfied = manualCodes.length === 0 || matchedManualCount > 0;
      const solutionSatisfied =
        project.activeSolutions.length === 0 ||
        matchedSolCount > 0 ||
        project.activeSolutions.every((s) => reopenCal.activeSolutions.includes(s));
      if (matchedAllCount > 0 && manualSatisfied && solutionSatisfied) {
        oemPhysicalDtcVerified = true;
      }
    }
  }

  if (mappedDtcStillActive.length > 0) {
    errors.push(
      `Mapped DTC(s) remained active in exported ROM: ${mappedDtcStillActive.slice(0, 6).join(', ')}.`
    );
  }

  const reopenCalibrationMatch =
    mappedDtcStillActive.length === 0 &&
    ((solMatch && (dtcMatch || packedOemDtcMatch) && tunesMatch) ||
      oemPhysicalDtcVerified ||
      (provisionalExternalFlasher && !reopenCal.atcalPresent && !layout.detected));
  if (!reopenCalibrationMatch && mappedDtcStillActive.length === 0) {
    errors.push(
      'Re-opened exported binary calibration state did not match requested solutions/DTCs/tunes.'
    );
  }

  return {
    valid: errors.length === 0,
    inputSha256Hex,
    outputSha256Hex,
    inputCrc32,
    outputCrc32,
    unrelatedRegionsPreserved,
    reopenChecksumValid,
    reopenCalibrationMatch,
    errors,
  };
}
