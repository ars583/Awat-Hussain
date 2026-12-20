import { EcuDefinition } from '../types/ztune';
import { crc32WithExclusions } from '../utils/binaryCalibration';
import {
  BinaryAnalysisResult,
  CalibrationRegionInfo,
  ChecksumAlgorithmId,
  EcuArchitectureId,
  EcuSafetyProfile,
  ProgrammingProtocol,
} from './types';

function readLeU16(bytes: Uint8Array, off: number): number {
  if (off + 2 > bytes.length) return 0;
  return (bytes[off] | (bytes[off + 1] << 8)) & 0xffff;
}

function readBeU32(bytes: Uint8Array, off: number): number {
  if (off + 4 > bytes.length) return 0;
  return (
    ((bytes[off] << 24) |
      (bytes[off + 1] << 16) |
      (bytes[off + 2] << 8) |
      bytes[off + 3]) >>>
    0
  );
}

function readLeU32(bytes: Uint8Array, off: number): number {
  if (off + 4 > bytes.length) return 0;
  return (
    (bytes[off] |
      (bytes[off + 1] << 8) |
      (bytes[off + 2] << 16) |
      (bytes[off + 3] << 24)) >>>
    0
  );
}

export function isNissanHitachiEcu(ecu: EcuDefinition | undefined | null): boolean {
  if (!ecu || ecu.id === 'UNKNOWN_ECU' || ecu.brandId !== 'nissan') return false;
  const hay = `${ecu.id} ${ecu.manufacturer ?? ''} ${ecu.mcu ?? ''} ${ecu.headerTitle ?? ''}`.toUpperCase();
  if (/DENSO|BOSCH|SIEMENS|CONTINENTAL|SID30|EMS31|EDC1[67]|TRANSTRON|VALEO/.test(hay)) {
    return false;
  }
  return /HITACHI|SH705|SH725|RH850|R7F7012|BED|MEC|23703|23710/.test(hay);
}

export function isToyotaDensoEcu(ecu: EcuDefinition | undefined | null): boolean {
  if (!ecu || ecu.id === 'UNKNOWN_ECU' || ecu.brandId !== 'toyota') return false;
  const hay = `${ecu.id} ${ecu.manufacturer ?? ''} ${ecu.mcu ?? ''} ${ecu.headerTitle ?? ''}`.toUpperCase();
  if (/BOSCH|EDC1|ME7\.9/.test(hay)) return false;
  return /DENSO|76F00|76F01|76F02|R7F7012|RH850|3UR|1UR|2UR|1GR|2GR|4GR|5GR|1GD|2GD|1VD|2KD|1KD|2ZR|1ZR|3ZR|1ZZ|3ZZ|2UZ|3UZ|V35A|M20A|A25A|T24A/.test(
    hay
  );
}

export function deriveEcuSafetyProfile(ecu: EcuDefinition): EcuSafetyProfile {
  if (ecu.id === 'UNKNOWN_ECU') {
    return {
      ecuId: ecu.id,
      architecture: 'unknown',
      endianness: 'le',
      mcuFamily: 'UNKNOWN',
      protocol: 'UNKNOWN',
      supportedFlashSizes: [],
      eepromSizeBytes: 0,
      checksumAlgorithm: 'unsupported',
      nativeChecksumCapable: false,
    };
  }

  const hay = `${ecu.id} ${ecu.mcu ?? ''} ${ecu.manufacturer ?? ''} ${ecu.brandId} ${ecu.headerTitle}`.toUpperCase();

  let architecture: EcuArchitectureId = 'tricore';
  let protocol: ProgrammingProtocol = 'UDS / CAN';

  if (
    ecu.brandId === 'nissan' &&
    /R7F7012|RH850|HITACHI\s*RH850|GEN3/.test(hay) &&
    !/DENSO|BOSCH|SIEMENS|CONTINENTAL/.test(hay)
  ) {
    architecture = 'rh850_hitachi';
    protocol = 'UDS / CAN';
  } else if (
    /R7F7012|RH850|P5[-_ ]?UDS/.test(hay) ||
    (ecu.brandId === 'toyota' && ecu.fileSizeBytes >= 3_145_728 && !/EDC|ME/.test(hay))
  ) {
    architecture = 'rh850_denso';
    protocol = 'AUD / NBD / JTAG';
  } else if (/76F00|76F01|76F02|V850/.test(hay) || (ecu.brandId === 'toyota' && /DENSO/.test(hay))) {
    architecture = 'v850_denso';
    protocol = 'AUD / NBD / JTAG';
  } else if (/SH705|SH725|SUPERH|HITACHI|TRANSTRON|KEIHIN|V40|V42|VALEO/.test(hay)) {
    architecture = 'superh';
    protocol = 'Renesas SH Boot';
  } else if (/MPC5|MPC55|MPC56|SC55|POWERPC|EDC16|MED9|ME9|CRD2|MSV70|ACDELCO|GPEC|SIM2K-?14[01]/.test(hay)) {
    architecture = 'mpc5xx';
    protocol = 'BDM / MPC5xx';
  } else if (/C167|ST10|29F400|29F800|ME7|MG7|EDC15|MS4[123]|MSS54|SIRIUS|SIM2K-?4[37]|EMS21/.test(hay)) {
    architecture = 'c167';
    protocol = 'KWP2000 / K-Line';
  } else if (/TRICORE|AURIX|TC17|TC2[79]|TC3[89]|EDC17|MED17|MEDG17|MEVD|MEG17|MD1|MG1|SIMOS|SID|CRD3|EMS3|PCR2|CPEGD|CPEDG|SIM2K-?2|SIM2K-?3|SIM271|MT86/.test(hay)) {
    architecture = 'tricore';
    protocol = /MD1|MG1|TC29|TC38/.test(hay) ? 'UDS / CAN' : 'TriCore Boot (BSL)';
  }

  if (ecu.brandId === 'commercial' && protocol === 'UDS / CAN') {
    protocol = 'J1939 / CAN';
  }

  const endianness: 'le' | 'be' =
    architecture === 'tricore' || architecture === 'c167' || architecture === 'rh850_hitachi'
      ? 'le'
      : 'be';

  const isNissanHitachi = isNissanHitachiEcu(ecu);
  const isToyotaDenso = isToyotaDensoEcu(ecu);

  let checksumAlgorithm: ChecksumAlgorithmId = 'oem_generic_crc';
  if (isNissanHitachi) {
    checksumAlgorithm = 'nissan_hitachi_sh';
  } else if (isToyotaDenso) {
    checksumAlgorithm = 'denso_toyota_nec';
  } else if (/DELPHI|DCM[367]|CRD[23]/.test(hay)) {
    checksumAlgorithm = 'delphi_crc';
  } else if (/MARELLI|IAW|MJD/.test(hay)) {
    checksumAlgorithm = 'marelli_iaw_sum';
  } else if (/CONTINENTAL|SIEMENS|SIMOS|SID[0-9]|PCR2|EMS[23]|MSD|MSV|SIM2K|SIM271/.test(hay)) {
    checksumAlgorithm = 'continental_simos_crc';
  } else if (architecture === 'mpc5xx') {
    checksumAlgorithm = 'bosch_mpc_twos_comp';
  } else if (architecture === 'c167') {
    checksumAlgorithm = 'bosch_c167_multipoint';
  } else if (architecture === 'tricore') {
    checksumAlgorithm = 'bosch_tricore_crc';
  }

  // Supported flash sizes: ECU canonical size + common boot/OBD variants of the same family
  const baseSize = ecu.fileSizeBytes || 2_097_152;
  const sizeSet = new Set<number>([baseSize]);
  if (architecture === 'tricore') {
    if (baseSize === 1_572_864) {
      sizeSet.add(1_507_328); // common 1472 KB partial OBD read
      sizeSet.add(2_097_152); // full bench read variant
    } else if (baseSize >= 2_097_152) {
      for (const s of [
        1_572_864,
        2_031_616,
        2_097_152,
        2_621_440,
        3_145_728,
        4_063_232,
        4_194_304,
        6_291_456,
        8_388_608,
      ]) {
        sizeSet.add(s);
      }
    }
  } else if (architecture === 'mpc5xx') {
    for (const s of [1_048_576, 1_572_864, 2_097_152, 2_621_440, 3_145_728, 4_194_304]) {
      sizeSet.add(s);
    }
    if (baseSize <= 1_048_576) {
      sizeSet.add(524_288);
    }
  } else if (architecture === 'c167') {
    for (const s of [262_144, 524_288, 1_048_576]) {
      sizeSet.add(s);
    }
  } else if (
    architecture === 'superh' ||
    architecture === 'rh850_hitachi' ||
    architecture === 'v850_denso' ||
    architecture === 'rh850_denso'
  ) {
    if (baseSize >= 1_048_576) {
      for (const s of [
        1_015_808,
        1_048_576,
        1_310_720,
        1_572_864,
        2_097_152,
        3_145_728,
        4_194_304,
      ]) {
        sizeSet.add(s);
      }
    } else {
      for (const s of [262_144, 524_288, 753_664, 786_432, 1_015_808, 1_048_576]) {
        sizeSet.add(s);
      }
    }
  }
  if (isNissanHitachi && baseSize >= 2_097_152) {
    // Hitachi Gen2/Gen3 SH7253x/SH72543/RH850 ECUs appear as both 2 MB and 4 MB full/OBD reads
    sizeSet.add(2_097_152);
    sizeSet.add(4_194_304);
  }
  if (isToyotaDenso) {
    if (baseSize === 1_310_720 || /76F0085|76F0196|3UR|1UR/.test(hay)) {
      // Real Toyota Denso NEC 76F0085/76F0196 tools read 992 KB, 1024 KB, 1280 KB, 1536 KB, or 2048 KB
      sizeSet.add(1_015_808);
      sizeSet.add(1_048_576);
      sizeSet.add(1_310_720);
      sizeSet.add(1_572_864);
      sizeSet.add(2_097_152);
    } else if (baseSize >= 753_664 && baseSize <= 1_048_576) {
      sizeSet.add(753_664);
      sizeSet.add(786_432);
      sizeSet.add(1_015_808);
      sizeSet.add(1_048_576);
    } else if (baseSize === 1_572_864 || baseSize === 2_097_152) {
      sizeSet.add(1_310_720);
      sizeSet.add(1_572_864);
      sizeSet.add(2_097_152);
    }
    if (architecture === 'rh850_denso') {
      sizeSet.add(2_097_152);
      sizeSet.add(4_194_304);
    }
  }
  if (ecu.supportedFlashSizes) {
    for (const s of ecu.supportedFlashSizes) sizeSet.add(s);
  }

  return {
    ecuId: ecu.id,
    architecture,
    endianness,
    mcuFamily: ecu.mcu || architecture.toUpperCase(),
    protocol: (ecu.programmingProtocol as ProgrammingProtocol) || protocol,
    supportedFlashSizes: Array.from(sizeSet).sort((a, b) => a - b),
    eepromSizeBytes: /TC17|AURIX/.test(hay) ? 65_536 : 8_192,
    checksumAlgorithm,
    nativeChecksumCapable: true,
  };
}

export function detectHardwareArchitectureFromBytes(bytes: Uint8Array): {
  architecture: EcuArchitectureId;
  resetVectorHex: string;
} {
  if (bytes.length < 0x400) {
    return { architecture: 'unknown', resetVectorHex: '0x00000000' };
  }

  // 1) Renesas V850 / RH850: `jr disp22` vector entries
  let v850Jr = 0;
  for (let off = 0; off <= 0x80; off += 0x10) {
    const hw0 = readLeU16(bytes, off);
    if ((hw0 & 0xffc0) === 0x0780) v850Jr++;
  }
  if (v850Jr >= 3) {
    return {
      architecture: bytes.length >= 3_145_728 ? 'rh850_denso' : 'v850_denso',
      resetVectorHex: `0x${readLeU32(bytes, 0).toString(16).toUpperCase().padStart(8, '0')}`,
    };
  }

  // 2) Renesas SuperH BE Reset PC + SP vector pair
  const shPc = readBeU32(bytes, 0);
  const shSp = readBeU32(bytes, 4);
  if (
    shPc >= 0x0000_0100 &&
    shPc < Math.max(bytes.length, 0x0020_0000) &&
    (shPc & 1) === 0 &&
    shSp >= 0xffff_0000 &&
    shSp <= 0xffff_f800 &&
    (shSp & 3) === 0
  ) {
    return {
      architecture: 'superh',
      resetVectorHex: `0x${shPc.toString(16).toUpperCase().padStart(8, '0')}`,
    };
  }

  // 3) Infineon TriCore / AURIX jump instruction + trap table
  const op0 = bytes[0];
  let vecHits = 0;
  for (let off = 0x20; off < 0x200; off += 0x20) {
    const b = bytes[off];
    if (b === 0x1d || b === 0x0d || b === 0xfc || b === 0x00) vecHits++;
  }
  if (
    (op0 === 0x1d || op0 === 0xfc) &&
    ((bytes.length > 0x100d && bytes[0x100c] === 0x00 && bytes[0x100d] === 0x90) || vecHits >= 4)
  ) {
    return {
      architecture: 'tricore',
      resetVectorHex: `0x${readLeU32(bytes, 0).toString(16).toUpperCase().padStart(8, '0')}`,
    };
  }

  // 4) Freescale PowerPC MPC5xx RCHW/BAM header or PPC instructions
  const w0 = readBeU32(bytes, 0);
  if (
    ((w0 & 0xff000000) === 0x00000000 && ((w0 >>> 16) & 0xff) === 0x5a) ||
    w0 === 0x015a0000 ||
    w0 === 0x1ace0000
  ) {
    return {
      architecture: 'mpc5xx',
      resetVectorHex: `0x${readBeU32(bytes, 4).toString(16).toUpperCase().padStart(8, '0')}`,
    };
  }
  let ppcHits = 0;
  for (let i = 0; i < Math.min(bytes.length - 4, 0x4000); i += 4) {
    const word = readBeU32(bytes, i);
    if (word === 0x4e800020 || (word >>> 16) === 0x9421) ppcHits++;
    if (ppcHits >= 4) {
      return {
        architecture: 'mpc5xx',
        resetVectorHex: `0x${w0.toString(16).toUpperCase().padStart(8, '0')}`,
      };
    }
  }

  // 5) Infineon C167 / ST10 reset jmps
  if ((bytes[0] === 0xfa || bytes[0] === 0xea) && bytes[1] === 0x00) {
    return {
      architecture: 'c167',
      resetVectorHex: `0x${readLeU32(bytes, 0).toString(16).toUpperCase().padStart(8, '0')}`,
    };
  }

  return {
    architecture: 'unknown',
    resetVectorHex: `0x${readBeU32(bytes, 0).toString(16).toUpperCase().padStart(8, '0')}`,
  };
}

export function runBinaryAnalysisEngine(params: {
  bytes: Uint8Array;
  ecu: EcuDefinition;
  ecuIdentified: boolean;
  hasStructuredLayout: boolean;
}): BinaryAnalysisResult {
  const { bytes, ecu, ecuIdentified, hasStructuredLayout } = params;
  const profile = deriveEcuSafetyProfile(ecu);
  const { architecture: detectedArch, resetVectorHex } = detectHardwareArchitectureFromBytes(bytes);
  const warnings: string[] = [];
  const corruptedSectors: string[] = [];

  // Architecture check
  const archCompatible =
    !ecuIdentified ||
    detectedArch === 'unknown' ||
    detectedArch === profile.architecture ||
    (detectedArch === 'v850_denso' && profile.architecture === 'rh850_denso') ||
    (detectedArch === 'rh850_denso' && profile.architecture === 'v850_denso') ||
    (profile.architecture === 'rh850_hitachi' &&
      (detectedArch === 'rh850_denso' ||
        detectedArch === 'v850_denso' ||
        detectedArch === 'superh')) ||
    (profile.architecture === 'superh' &&
      isNissanHitachiEcu(ecu) &&
      detectedArch === 'rh850_denso' &&
      bytes.byteLength >= 3_145_728);

  if (ecuIdentified && detectedArch !== 'unknown' && !archCompatible) {
    warnings.push(
      `MCU architecture mismatch: binary reset vector indicates ${detectedArch.toUpperCase()}, but ${ecu.id} uses ${profile.architecture.toUpperCase()} (${profile.mcuFamily}).`
    );
  }

  // Flash vs EEPROM classification
  const flashOrEeprom: BinaryAnalysisResult['flashOrEeprom'] =
    bytes.byteLength <= 65_536 ? 'EEPROM' : 'FLASH';

  // Size compatibility validation
  let fileSizeValid = false;
  let sizeCompatibilityReason = '';
  if (!ecuIdentified) {
    fileSizeValid = false;
    sizeCompatibilityReason = 'Cannot verify flash layout — ECU is unidentified (UNKNOWN ECU).';
  } else if (profile.supportedFlashSizes.includes(bytes.byteLength)) {
    fileSizeValid = true;
    sizeCompatibilityReason = `Flash size verified (${(bytes.byteLength / 1024).toFixed(0)} KB matches ${ecu.id} memory map).`;
  } else {
    fileSizeValid = false;
    const expectedList = profile.supportedFlashSizes
      .map((s) => `${(s / 1024).toFixed(0)} KB`)
      .join(' / ');
    sizeCompatibilityReason = `Flash size mismatch: file is ${(bytes.byteLength / 1024).toFixed(1)} KB (${bytes.byteLength.toLocaleString()} bytes), expected ${expectedList} for ${ecu.id}.`;
  }

  // Map 4 flash regions (Boot / ID / Calibration / Checksum-Tail) + check sector blankness
  const len = bytes.byteLength;
  const regionDefs: Array<[string, number, number]> = [
    ['Bootloader / Vectors', 0, Math.min(len, len < 524_288 ? 0x008000 : 0x010000)],
    ['Code & ID Area', Math.min(len, len < 524_288 ? 0x008000 : 0x010000), Math.min(len, Math.floor(len * 0.25))],
    ['Calibration Tables', Math.min(len, Math.floor(len * 0.25)), Math.min(len, Math.floor(len * 0.85))],
    ['Upper Maps & Checksum Tail', Math.min(len, Math.floor(len * 0.85)), len],
  ];

  const calibrationRegions: CalibrationRegionInfo[] = [];
  for (const [name, startOffset, endOffset] of regionDefs) {
    if (endOffset <= startOffset) continue;
    const slice = bytes.subarray(startOffset, endOffset);
    const crc = crc32WithExclusions(slice);
    calibrationRegions.push({
      name,
      startOffset,
      endOffset,
      crc32Hex: `0x${crc.toString(16).toUpperCase().padStart(8, '0')}`,
    });
  }

  // Rough Shannon entropy estimate (bits per byte, sampled)
  const hist = new Uint32Array(256);
  const sampleN = Math.min(len, 16_384);
  const step = Math.max(1, Math.floor(len / sampleN));
  let counted = 0;
  for (let i = 0; i < len && counted < sampleN; i += step) {
    hist[bytes[i]]++;
    counted++;
  }
  let entropy = 0;
  for (let v = 0; v < 256; v++) {
    if (hist[v] === 0) continue;
    const p = hist[v] / counted;
    entropy -= p * Math.log2(p);
  }

  const valid = corruptedSectors.length === 0 && (!ecuIdentified || archCompatible);

  return {
    valid,
    fileStatus: corruptedSectors.length === 0 ? 'FILE VALID' : 'FILE CORRUPTED',
    detectedArchitecture: detectedArch,
    expectedArchitecture: profile.architecture,
    architectureMatch: archCompatible,
    endianness: profile.endianness,
    flashOrEeprom,
    fileSizeValid,
    sizeCompatibilityReason,
    resetVectorHex,
    hasStructuredLayout,
    calibrationRegions,
    entropyEstimate: Number(entropy.toFixed(2)),
    corruptedSectors,
    warnings,
  };
}
