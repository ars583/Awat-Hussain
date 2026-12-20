import { EcuDefinition } from '../types/ztune';
import {
  analyzeBinaryCalibrationState,
  hasCalibrationModifications,
} from '../utils/binaryCalibration';
import { RomChecksumRegion } from '../utils/nissanChecksum';
import { CalibrationAnalysisReport } from './types';

export function runCalibrationAnalysisEngine(params: {
  bytes: Uint8Array;
  ecu: EcuDefinition;
  baselineBytes?: Uint8Array | null;
  lockedRomRegions?: RomChecksumRegion[];
}): CalibrationAnalysisReport {
  const { bytes, ecu, baselineBytes, lockedRomRegions } = params;
  const analysis = analyzeBinaryCalibrationState({
    bytes,
    ecu,
    baselineBytes,
    lockedRomRegions,
  });

  const hasKnownStructuredChanges = hasCalibrationModifications(
    analysis.activeSolutions,
    analysis.customTunes,
    analysis.disabledDtcs
  );

  const atcalTampered =
    analysis.source === 'atcal1_tampered' ||
    (analysis.hasCalibrationRecord &&
      (!analysis.calibrationRecordValid || !analysis.bodyIntegrityValid));

  const modifiedExternally =
    atcalTampered ||
    (analysis.diffByteCount > 0 && !analysis.hasCalibrationRecord && !analysis.hasStructuredLayout);

  const hasUnknownModifications =
    atcalTampered ||
    (analysis.diffByteCount > 0 && !hasKnownStructuredChanges);

  const isPartiallyModified =
    atcalTampered ||
    (analysis.isModified && analysis.nativeChecksumValid === false);

  const fileState: CalibrationAnalysisReport['fileState'] = analysis.isModified
    ? 'FILE MODIFIED'
    : 'FILE ORIGINAL';

  const modificationStatus: CalibrationAnalysisReport['modificationStatus'] = !analysis.isModified
    ? 'MODIFICATION NONE'
    : hasUnknownModifications
      ? 'MODIFICATION UNKNOWN'
      : 'MODIFICATION DETECTED';

  return {
    fileState,
    modificationStatus,
    isModified: analysis.isModified,
    isPartiallyModified,
    modifiedExternally,
    hasUnknownModifications,
    activeSolutions: analysis.activeSolutions,
    customTunes: analysis.customTunes,
    disabledDtcs: analysis.disabledDtcs,
    diffByteCount: analysis.diffByteCount,
    realDiffRows: analysis.realDiffRows,
    hasBaselineComparison: Boolean(baselineBytes && baselineBytes.byteLength === bytes.byteLength),
    atcalPresent: analysis.hasCalibrationRecord,
    atcalRecordValid: analysis.calibrationRecordValid,
    bodyIntegrityValid: analysis.bodyIntegrityValid,
    summary: analysis.analysisSummary,
  };
}
