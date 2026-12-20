import { UNKNOWN_ECU_DEFINITION, findEcuByIdExact } from '../data/ecuCatalog';
import { detectEcuFromFile } from '../utils/checksumEngine';
import { StockBaselineRecord } from '../utils/ecuBinaryStorage';
import { EcuIdentificationResult } from './types';

export function runEcuIdentificationEngine(params: {
  fileName: string;
  bytes: Uint8Array;
  sha256Hex: string;
  matchedBaseline?: StockBaselineRecord | null;
}): EcuIdentificationResult {
  const { bytes, sha256Hex, matchedBaseline } = params;
  // Strict binary-only detection: pass empty fileName so filenames never bias detection
  const detected = detectEcuFromFile('', bytes, sha256Hex);
  const warnings: string[] = [];

  if (detected.confidence !== 'unknown' && detected.ecu.id !== 'UNKNOWN_ECU') {
    let method: EcuIdentificationResult['method'] = 'binary_oem_signature';
    if (detected.matchReason.includes('SHA-256')) {
      method = 'sha256_official';
    } else if (detected.matchReason.includes('ATCAL1')) {
      method = 'binary_atcal_descriptor';
    } else if (detected.matchReason.includes('SuperH')) {
      method = 'binary_sh2_checksum_vector';
    }

    if (detected.confidence === 'family') {
      warnings.push(
        `Identified at ECU family level (${detected.ecu.id}); confirm exact software revision before writing.`
      );
    }

    return {
      identified: true,
      status: 'ECU IDENTIFIED',
      ecu: detected.ecu,
      ecuLabel: detected.ecu.displayName,
      confidence: detected.confidence,
      method,
      detectedSw: detected.detectedSw || detected.ecu.softwareVersion,
      detectedHw: detected.detectedHw || detected.ecu.partNumber || 'N/A',
      detectedMcu: detected.detectedMcu || detected.ecu.mcu || 'N/A',
      detectedVehicle: detected.detectedVehicle || detected.ecu.vehicleLabel,
      detectedEngine: detected.detectedEngine || detected.ecu.engineLabel,
      onlineMatched: Boolean(detected.onlineMatched),
      matchReason: detected.matchReason,
      warnings,
    };
  }

  // Fallback check: did a high-similarity binary baseline exist in the local vault?
  if (matchedBaseline && matchedBaseline.bytes.byteLength === bytes.byteLength) {
    const exactBaseEcu = findEcuByIdExact(matchedBaseline.ecuId);
    if (exactBaseEcu) {
      warnings.push(
        `Identified via byte-similarity against verified stock baseline (${matchedBaseline.sha256Hex.slice(0, 12)}...).`
      );
      return {
        identified: true,
        status: 'ECU IDENTIFIED',
        ecu: exactBaseEcu,
        ecuLabel: exactBaseEcu.displayName,
        confidence: 'family',
        method: 'sha256_baseline',
        detectedSw: matchedBaseline.softwareVersion || exactBaseEcu.softwareVersion,
        detectedHw: exactBaseEcu.partNumber || 'N/A',
        detectedMcu: exactBaseEcu.mcu || 'N/A',
        detectedVehicle: exactBaseEcu.vehicleLabel,
        detectedEngine: exactBaseEcu.engineLabel,
        onlineMatched: false,
        matchReason: `Stock Baseline Similarity Match (${exactBaseEcu.id})`,
        warnings,
      };
    }
  }

  return {
    identified: false,
    status: 'ECU NOT IDENTIFIED',
    ecu: UNKNOWN_ECU_DEFINITION,
    ecuLabel: 'UNKNOWN ECU',
    confidence: 'unknown',
    method: 'unidentified',
    detectedSw: '',
    detectedHw: '',
    detectedMcu: '',
    detectedVehicle: '',
    detectedEngine: '',
    onlineMatched: false,
    matchReason:
      detected.matchReason ||
      'UNKNOWN MANUFACTURER / NOT IDENTIFIED — Binary contains no verified OEM part number, calibration ID, or hardware signature.',
    warnings: [
      'Manufacturer and ECU controller not identified — processing, solutions, DTC tables, and calibration writes are blocked.',
    ],
  };
}
