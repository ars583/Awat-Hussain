import {
  BASE_DTC_TABLE,
  DEFAULT_CUSTOM_TUNES,
  SOLUTIONS_CATALOG,
} from '../data/ecuCatalog';
import {
  ChecksumBlock,
  CustomTunesConfig,
  EcuDefinition,
  SolutionId,
  TuningProject,
} from '../types/ztune';
import {
  RomChecksumRegion,
  applyRealChecksumCorrection,
  evaluateRomChecksumRegion,
  isSingleWordRomAlgo,
  romResultsToChecksumBlocks,
} from './nissanChecksum';
import { autoDetectUniversalOemRegions } from './oemChecksum';

import {
  DtcBinaryVerificationResult,
  ManualDtcBytePatch,
  applyOemDtcPatchesToBuffer,
  decodeObdWordToCode,
  encodeCodeToObdWord,
  getEffectiveDtcCodesForProject,
  scanOemDtcTable,
  verifyDtcCodesDisabledInBuffer,
} from './dtcBinaryEngine';
import { applyOemTuningMapsAndScalars } from './oemTuningPatcher';

function isNissanHitachiCalEcu(ecu: EcuDefinition | undefined | null): boolean {
  if (!ecu || ecu.id === 'UNKNOWN_ECU' || ecu.brandId !== 'nissan') return false;
  const hay = `${ecu.id} ${ecu.manufacturer ?? ''} ${ecu.mcu ?? ''} ${ecu.headerTitle ?? ''}`.toUpperCase();
  if (/DENSO|BOSCH|SIEMENS|CONTINENTAL|SID30|EMS31|EDC1[67]|TRANSTRON|VALEO/.test(hay)) {
    return false;
  }
  return /HITACHI|SH705|SH725|RH850|R7F7012|BED|MEC|23703|23710/.test(hay);
}

export interface PatchDiffRow {
  offset: string;
  label: string;
  originalBytes: string;
  modifiedBytes: string;
  blockLabel: string;
}

export interface BinaryCalibrationAnalysis {
  isModified: boolean;
  hasCalibrationRecord: boolean;
  calibrationRecordValid: boolean;
  bodyIntegrityValid: boolean;
  nativeChecksumValid: boolean | null;
  hasStructuredLayout: boolean;
  activeSolutions: SolutionId[];
  customTunes: CustomTunesConfig;
  disabledDtcs: string[];
  checksumStatus: 'correct' | 'incorrect';
  checksumSupportStatus: 'valid' | 'invalid' | 'unsupported';
  checksumBlocks: ChecksumBlock[];
  romRegions: RomChecksumRegion[];
  diffByteCount: number;
  realDiffRows: PatchDiffRow[];
  originalRomCrc32: number | null;
  atcalOffset: number | null;
  atcalSlotSize: number | null;
  source: 'atcal1' | 'structured' | 'baseline_diff' | 'atcal1_tampered' | 'stock';
  analysisSummary: string;
}

const ATCAL_MAGIC = [0x41, 0x54, 0x43, 0x41, 0x4c, 0x31, 0x00, 0x01] as const; // "ATCAL1\0\x01"
const ATCAL_HEADER_LEN = 116;
const ATCAL_MICRO_SLOT = 160; // holds up to 14 DTCs on tight/packed OEM ROMs
const ATCAL_SMALL_SLOT = 192; // holds up to 25 DTCs on tight/packed OEM ROMs
const ATCAL_COMPACT_SLOT = 256; // holds up to 46 DTCs
const ATCAL_MIN_SLOT = 512; // holds up to 132 DTCs
const ATCAL_MAX_SLOT = 1024; // holds up to 302 DTCs
const ATCAL_EXTC_TAG = 0x43545845; // "EXTC" little-endian

const SOLUTION_ORDER: SolutionId[] = SOLUTIONS_CATALOG.map((s) => s.id);
const STAGE_LEVELS = ['off', 'stage1', 'stage1_plus', 'stage2', 'stage3'] as const;
const POPS_INTENSITIES = ['mild', 'sport', 'aggressive'] as const;
const HARDCUT_MODES = ['ignition', 'fuel', 'popcorn'] as const;

const CORE_STRUCTURED_DTCS = [
  0x0010, 0x0011, 0x0012, 0x0020, 0x0021, 0x0031, 0x0037, 0x0051,
  0x0101, 0x0102, 0x0115, 0x0120, 0x0135, 0x0141, 0x0155, 0x0161,
  0x0171, 0x0174, 0x0300, 0x0301, 0x0325, 0x0335, 0x0340, 0x0401,
  0x0420, 0x0430, 0x0441, 0x0455, 0x0500, 0x0505, 0x0606, 0x0700,
  0x2004, 0x2096, 0x2195, 0x2237, 0x2401, 0x2402, 0x2419, 0x2610,
] as const;

export const STRUCTURED_SAMPLE_DTCS: number[] = (() => {
  const list: number[] = [...CORE_STRUCTURED_DTCS];
  const seen = new Set<number>(list);
  for (const row of BASE_DTC_TABLE) {
    const w = encodeCodeToObdWord(row.code);
    if (w !== null && !seen.has(w)) {
      seen.add(w);
      list.push(w);
    }
  }
  return list;
})();

const STRUCTURED_STOCK_SCALARS: Array<[number, number]> = [
  [0x04a200, 0x0e120080],
  [0x0518c0, 0xffff0000],
  [0x058410, 0x189c0f01],
  [0x062140, 0x189c189c],
  [0x09c080, 0x00d200d2],
  [0x0a14e0, 0x02bc03e8],
  [0x0b0220, 0x04060438],
];

// Build IEEE 802.3 CRC-32 lookup table once
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function normalizeExclusions(
  excludedRanges: Array<[number, number]>,
  maxLen: number
): Array<[number, number]> {
  const clean = excludedRanges
    .map(([s, e]): [number, number] => [
      Math.max(0, Math.min(maxLen, s)),
      Math.max(0, Math.min(maxLen, e)),
    ])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);

  const merged: Array<[number, number]> = [];
  for (const [s, e] of clean) {
    const prev = merged[merged.length - 1];
    if (prev && s <= prev[1]) {
      prev[1] = Math.max(prev[1], e);
    } else {
      merged.push([s, e]);
    }
  }
  return merged;
}

export function crc32WithExclusions(
  bytes: Uint8Array,
  excludedRanges: Array<[number, number]> = []
): number {
  const merged = normalizeExclusions(excludedRanges, bytes.length);
  let crc = 0xffffffff;
  let pos = 0;

  for (const [exStart, exEnd] of merged) {
    for (let i = pos; i < exStart; i++) {
      crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    pos = Math.max(pos, exEnd);
  }
  for (let i = pos; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function readLeU32(buf: Uint8Array, offset: number): number {
  if (offset + 4 > buf.length) return 0;
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

function writeLeU32(buf: Uint8Array, offset: number, value: number): void {
  if (offset + 4 > buf.length) return;
  const v = value >>> 0;
  buf[offset] = v & 0xff;
  buf[offset + 1] = (v >>> 8) & 0xff;
  buf[offset + 2] = (v >>> 16) & 0xff;
  buf[offset + 3] = (v >>> 24) & 0xff;
}

function readBeU32(buf: Uint8Array, offset: number): number {
  if (offset + 4 > buf.length) return 0;
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function writeBeU32(buf: Uint8Array, offset: number, value: number): void {
  if (offset + 4 > buf.length) return;
  const v = value >>> 0;
  buf[offset] = (v >>> 24) & 0xff;
  buf[offset + 1] = (v >>> 16) & 0xff;
  buf[offset + 2] = (v >>> 8) & 0xff;
  buf[offset + 3] = v & 0xff;
}

function readLeU16(buf: Uint8Array, offset: number): number {
  if (offset + 2 > buf.length) return 0;
  return (buf[offset] | (buf[offset + 1] << 8)) & 0xffff;
}

function writeLeU16(buf: Uint8Array, offset: number, value: number): void {
  if (offset + 2 > buf.length) return;
  const v = value & 0xffff;
  buf[offset] = v & 0xff;
  buf[offset + 1] = (v >>> 8) & 0xff;
}

function readBeU16(buf: Uint8Array, offset: number): number {
  if (offset + 2 > buf.length) return 0;
  return ((buf[offset] << 8) | buf[offset + 1]) & 0xffff;
}

function writeBeU16(buf: Uint8Array, offset: number, value: number): void {
  if (offset + 2 > buf.length) return;
  const v = value & 0xffff;
  buf[offset] = (v >>> 8) & 0xff;
  buf[offset + 1] = v & 0xff;
}

function sumBeUint32Range(buf: Uint8Array, start: number, endExclusive: number): number {
  let sum = 0;
  for (let addr = start; addr + 4 <= endExclusive; addr += 4) {
    sum = (sum + readBeU32(buf, addr)) >>> 0;
  }
  return sum >>> 0;
}

function sumLeUint32Range(buf: Uint8Array, start: number, endExclusive: number): number {
  let sum = 0;
  for (let addr = start; addr + 4 <= endExclusive; addr += 4) {
    sum = (sum + readLeU32(buf, addr)) >>> 0;
  }
  return sum >>> 0;
}

function readAsciiZ(buf: Uint8Array, offset: number, maxLen: number): string {
  const bytes: number[] = [];
  for (let i = 0; i < maxLen && offset + i < buf.length; i++) {
    const b = buf[offset + i];
    if (b === 0x00 || b === 0xff) break;
    bytes.push(b);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes)).trim();
}

function writeAsciiZ(buf: Uint8Array, offset: number, text: string, maxLen: number): void {
  const encoded = new TextEncoder().encode(text);
  for (let i = 0; i < maxLen && offset + i < buf.length; i++) {
    buf[offset + i] = i < encoded.length ? encoded[i] : 0x00;
  }
}

export function hasActiveCustomTunes(customTunes: CustomTunesConfig): boolean {
  if (customTunes.stage.enabled && customTunes.stage.level !== 'off') return true;
  if (customTunes.pops.enabled) return true;
  if (customTunes.hardcut.enabled) return true;
  if (customTunes.rpm.enabled) return true;
  if (customTunes.speed.enabled) return true;
  if (customTunes.idle.enabled) return true;
  if (customTunes.fan.enabled) return true;
  return false;
}

export function hasCalibrationModifications(
  activeSolutions: SolutionId[],
  customTunes: CustomTunesConfig,
  disabledDtcs: string[]
): boolean {
  if (activeSolutions.length > 0 || disabledDtcs.length > 0) return true;
  return hasActiveCustomTunes(customTunes);
}

export interface StructuredLayoutInfo {
  detected: boolean;
  isLittleEndian: boolean;
  isSmallRom: boolean;
  bootCheckEnd: number;
  dtcBase: number;
  calMinAddr: number;
  calMaxAddr: number;
}

/**
 * Verifies exact deterministic signatures generated by `buildAuthenticEcuBinary`
 * (dual RPM/Load 3D axis headers + OBD-II DTC table skeleton) so real OEM binaries
 * are NEVER misclassified as using synthetic fixed calibration offsets.
 */
export function hasStructuredCalibrationLayout(
  bytes: Uint8Array,
  _ecu?: EcuDefinition
): StructuredLayoutInfo {
  const size = bytes.byteLength;
  const empty: StructuredLayoutInfo = {
    detected: false,
    isLittleEndian: true,
    isSmallRom: size < 524_288,
    bootCheckEnd: size < 524_288 ? 0x008000 : 0x010000,
    dtcBase: size < 524_288 ? 0x012000 : 0x020000,
    calMinAddr: size < 524_288 ? 0x014000 : 0x01c000,
    calMaxAddr: Math.min(size - 0x0800, 0x1af000),
  };
  if (size < 0x14000) return empty;

  const isSmallRom = size < 524_288;
  const mapBase = isSmallRom ? 0x018000 : 0x040000;
  const dtcBase = isSmallRom ? 0x012000 : 0x020000;
  if (mapBase + 0x40 > size || dtcBase + 24 > size) return empty;

  for (const isLittleEndian of [true, false]) {
    const readU16 = isLittleEndian ? readLeU16 : readBeU16;
    const rpmMatch =
      readU16(bytes, mapBase + 0) === 600 &&
      readU16(bytes, mapBase + 2) === 1010 &&
      readU16(bytes, mapBase + 4) === 1420 &&
      readU16(bytes, mapBase + 6) === 1830;
    const loadMatch =
      readU16(bytes, mapBase + 0x20) === 1000 &&
      readU16(bytes, mapBase + 0x22) === 1760 &&
      readU16(bytes, mapBase + 0x24) === 2520 &&
      readU16(bytes, mapBase + 0x26) === 3280;
    const dtcMatch =
      readU16(bytes, dtcBase + 0) === 0x0010 &&
      bytes[dtcBase + 3] === 0x01 &&
      readU16(bytes, dtcBase + 8) === 0x0011 &&
      bytes[dtcBase + 11] === 0x01 &&
      readU16(bytes, dtcBase + 16) === 0x0012 &&
      bytes[dtcBase + 19] === 0x01;

    if (rpmMatch && loadMatch && dtcMatch) {
      return {
        detected: true,
        isLittleEndian,
        isSmallRom,
        bootCheckEnd: isSmallRom ? 0x008000 : 0x010000,
        dtcBase,
        calMinAddr: isSmallRom ? 0x014000 : 0x01c000,
        calMaxAddr: Math.max((isSmallRom ? 0x014000 : 0x01c000) + 0x1000, Math.min(size - 0x0800, 0x1af000)),
      };
    }
  }

  return empty;
}

function resolveStructuredAddress(
  patchOffsetHex: string,
  minAddr: number,
  maxAddr: number
): number | null {
  const parsed = parseInt(patchOffsetHex.replace(/^0x/i, ''), 16);
  if (!Number.isFinite(parsed)) return null;
  const safeSpan = Math.max(1024, maxAddr - minAddr);
  return parsed >= minAddr && parsed < maxAddr ? parsed : minAddr + (parsed % safeSpan);
}

/**
 * Reads structured calibration switches, scalar tunes, and DTC flags directly from ROM bytes.
 * Only call when `hasStructuredCalibrationLayout(bytes).detected === true`.
 */
export function scanStructuredCalibrationBytes(
  bytes: Uint8Array,
  layout: StructuredLayoutInfo
): {
  activeSolutions: SolutionId[];
  customTunes: CustomTunesConfig;
  disabledDtcs: string[];
} {
  const activeSolutions: SolutionId[] = [];
  const customTunes: CustomTunesConfig = structuredClone(DEFAULT_CUSTOM_TUNES);
  const disabledDtcs: string[] = [];
  const readU16 = layout.isLittleEndian ? readLeU16 : readBeU16;

  for (const sol of SOLUTIONS_CATALOG) {
    const addr = resolveStructuredAddress(sol.patchOffsetHex, layout.calMinAddr, layout.calMaxAddr);
    if (addr === null || addr + 4 > bytes.length) continue;
    if (
      bytes[addr] === 0x00 &&
      bytes[addr + 1] === 0x00 &&
      bytes[addr + 2] === 0x4a &&
      bytes[addr + 3] === 0x00
    ) {
      activeSolutions.push(sol.id);
    }
  }

  const stageAddr = resolveStructuredAddress('0x04A200', layout.calMinAddr, layout.calMaxAddr);
  if (stageAddr !== null && stageAddr + 4 <= bytes.length) {
    if (bytes[stageAddr + 2] === 0x01 && bytes[stageAddr + 3] === 0xa8) {
      const b0 = bytes[stageAddr];
      const b1 = bytes[stageAddr + 1];
      if (b0 === 0x1a && b1 === 0x24) customTunes.stage = { enabled: true, level: 'stage1' };
      else if (b0 === 0x22 && b1 === 0x31) customTunes.stage = { enabled: true, level: 'stage1_plus' };
      else if (b0 === 0x2f && b1 === 0x44) customTunes.stage = { enabled: true, level: 'stage2' };
      else if (b0 === 0x3e && b1 === 0x5c) customTunes.stage = { enabled: true, level: 'stage3' };
    }
  }

  const popsAddr = resolveStructuredAddress('0x0518C0', layout.calMinAddr, layout.calMaxAddr);
  if (popsAddr !== null && popsAddr + 4 <= bytes.length) {
    if (bytes[popsAddr + 2] === 0x14 && bytes[popsAddr + 3] === 0x02) {
      const rpmVal = (bytes[popsAddr] << 8) | bytes[popsAddr + 1];
      if (rpmVal >= 1000 && rpmVal <= 9000) {
        customTunes.pops = { ...customTunes.pops, enabled: true, startRpm: rpmVal };
      }
    }
  }

  const hcAddr = resolveStructuredAddress('0x058410', layout.calMinAddr, layout.calMaxAddr);
  if (hcAddr !== null && hcAddr + 4 <= bytes.length) {
    if (bytes[hcAddr + 2] === 0x00 && bytes[hcAddr + 3] === 0x01) {
      const rpmVal = (bytes[hcAddr] << 8) | bytes[hcAddr + 1];
      if (rpmVal >= 2000 && rpmVal <= 9500) {
        customTunes.hardcut = { ...customTunes.hardcut, enabled: true, rpm: rpmVal };
      }
    }
  }

  const rpmAddr = resolveStructuredAddress('0x062140', layout.calMinAddr, layout.calMaxAddr);
  if (rpmAddr !== null && rpmAddr + 4 <= bytes.length) {
    const isStockLeRpm = bytes[rpmAddr] === 0x9c && bytes[rpmAddr + 1] === 0x18;
    const isStockBeRpm = bytes[rpmAddr] === 0x18 && bytes[rpmAddr + 1] === 0x9c;
    if (
      bytes[rpmAddr] === bytes[rpmAddr + 2] &&
      bytes[rpmAddr + 1] === bytes[rpmAddr + 3] &&
      !isStockLeRpm &&
      !isStockBeRpm
    ) {
      const limitVal = (bytes[rpmAddr] << 8) | bytes[rpmAddr + 1];
      if (limitVal >= 3000 && limitVal <= 11000) {
        customTunes.rpm = { enabled: true, limit: limitVal };
      }
    }
  }

  const spdAddr = resolveStructuredAddress('0x09C080', layout.calMinAddr, layout.calMaxAddr);
  if (spdAddr !== null && spdAddr + 4 <= bytes.length) {
    const isStockLeSpd = bytes[spdAddr] === 0xd2 && bytes[spdAddr + 1] === 0x00;
    const isStockBeSpd = bytes[spdAddr] === 0x00 && bytes[spdAddr + 1] === 0xd2;
    if (
      bytes[spdAddr] === bytes[spdAddr + 2] &&
      bytes[spdAddr + 1] === bytes[spdAddr + 3] &&
      !isStockLeSpd &&
      !isStockBeSpd
    ) {
      const spdVal = (bytes[spdAddr] << 8) | bytes[spdAddr + 1];
      if (spdVal >= 80 && spdVal <= 500) {
        customTunes.speed = {
          enabled: true,
          unlimited: spdVal === 0x0190,
          limitKmh: spdVal === 0x0190 ? 250 : spdVal,
        };
      }
    }
  }

  const idleAddr = resolveStructuredAddress('0x0A14E0', layout.calMinAddr, layout.calMaxAddr);
  if (idleAddr !== null && idleAddr + 4 <= bytes.length) {
    if (bytes[idleAddr + 2] === 0x04 && bytes[idleAddr + 3] === 0x9c) {
      const warmVal = (bytes[idleAddr] << 8) | bytes[idleAddr + 1];
      if (warmVal >= 450 && warmVal <= 2500) {
        customTunes.idle = { ...customTunes.idle, enabled: true, warmRpm: warmVal };
      }
    }
  }

  const fanAddr = resolveStructuredAddress('0x0B0220', layout.calMinAddr, layout.calMaxAddr);
  if (fanAddr !== null && fanAddr + 4 <= bytes.length) {
    if (bytes[fanAddr + 2] === 0x03 && bytes[fanAddr + 3] === 0xfc) {
      const tempVal = ((bytes[fanAddr] << 8) | bytes[fanAddr + 1]) / 10;
      if (tempVal >= 60 && tempVal <= 130) {
        customTunes.fan = { ...customTunes.fan, enabled: true, onTempC: tempVal };
      }
    }
  }

  const dtcEndBound = layout.isSmallRom ? 0x018000 : 0x040000;
  for (let idx = 0; idx < STRUCTURED_SAMPLE_DTCS.length; idx++) {
    const entryAddr = layout.dtcBase + idx * 8;
    if (entryAddr + 8 >= dtcEndBound || entryAddr + 8 >= bytes.length - 0x4000) break;
    const codeVal = readU16(bytes, entryAddr);
    if (codeVal === STRUCTURED_SAMPLE_DTCS[idx] && bytes[entryAddr + 3] === 0x01 && bytes[entryAddr + 2] === 0x00) {
      const code = decodeObdWordToCode(codeVal) ?? `P${codeVal.toString(16).toUpperCase().padStart(4, '0')}`;
      disabledDtcs.push(code);
    }
  }

  return { activeSolutions, customTunes, disabledDtcs };
}

function encodeDtcTriplet(code: string): [number, number, number] | null {
  const clean = code.trim().toUpperCase();
  const obd = clean.match(/^([PCBU])([0-9A-F]{4})$/);
  if (obd) {
    const val = parseInt(obd[2], 16) & 0xffff;
    return [obd[1].charCodeAt(0), (val >>> 8) & 0xff, val & 0xff];
  }
  const num = clean.match(/^(\d{4,5})$/);
  if (num) {
    const n = Math.min(65535, parseInt(num[1], 10));
    return [0x23, (n >>> 8) & 0xff, n & 0xff];
  }
  return null;
}

function decodeDtcTriplet(b0: number, b1: number, b2: number): string | null {
  const val = ((b1 << 8) | b2) & 0xffff;
  if (b0 === 0x50 || b0 === 0x43 || b0 === 0x42 || b0 === 0x55) {
    return `${String.fromCharCode(b0)}${val.toString(16).toUpperCase().padStart(4, '0')}`;
  }
  if (b0 === 0x23) {
    return String(val).padStart(5, '0');
  }
  return null;
}

export interface DecodedAtcalRecord {
  offset: number;
  slotSize: number;
  checksumFlagValid: boolean;
  isModifiedFlag: boolean;
  hasBaselineCrcFlag: boolean;
  originalRomCrc32: number;
  patchedBodyCrc32: number;
  recordCrc32: number;
  recordValid: boolean;
  activeSolutions: SolutionId[];
  customTunes: CustomTunesConfig;
  ecuId: string;
  softwareVersion: string;
  revisionCount: number;
  disabledDtcs: string[];
  extBodyCrc32WithoutNative: number | null;
}

export function findAtcal1Record(bytes: Uint8Array): DecodedAtcalRecord | null {
  if (bytes.length < ATCAL_MICRO_SLOT) return null;

  for (let i = 0; i <= bytes.length - ATCAL_MICRO_SLOT; i++) {
    if (
      bytes[i] !== ATCAL_MAGIC[0] ||
      bytes[i + 1] !== ATCAL_MAGIC[1] ||
      bytes[i + 2] !== ATCAL_MAGIC[2] ||
      bytes[i + 3] !== ATCAL_MAGIC[3] ||
      bytes[i + 4] !== ATCAL_MAGIC[4] ||
      bytes[i + 5] !== ATCAL_MAGIC[5] ||
      bytes[i + 6] !== ATCAL_MAGIC[6] ||
      bytes[i + 7] !== ATCAL_MAGIC[7]
    ) {
      continue;
    }

    const slotSizeRaw = readLeU16(bytes, i + 114);
    const slotSize =
      slotSizeRaw === ATCAL_MAX_SLOT && i + ATCAL_MAX_SLOT <= bytes.length
        ? ATCAL_MAX_SLOT
        : slotSizeRaw === ATCAL_MIN_SLOT && i + ATCAL_MIN_SLOT <= bytes.length
          ? ATCAL_MIN_SLOT
          : slotSizeRaw === ATCAL_COMPACT_SLOT && i + ATCAL_COMPACT_SLOT <= bytes.length
            ? ATCAL_COMPACT_SLOT
            : slotSizeRaw === ATCAL_SMALL_SLOT && i + ATCAL_SMALL_SLOT <= bytes.length
              ? ATCAL_SMALL_SLOT
              : slotSizeRaw === ATCAL_MICRO_SLOT && i + ATCAL_MICRO_SLOT <= bytes.length
                ? ATCAL_MICRO_SLOT
                : ATCAL_MIN_SLOT;
    if (i + slotSize > bytes.length) continue;

    const storedRecordCrc = readLeU32(bytes, i + 20);
    const slice = bytes.subarray(i, i + slotSize);
    const actualRecordCrc = crc32WithExclusions(slice, [[20, 24]]);
    if (storedRecordCrc !== actualRecordCrc) {
      continue;
    }

    const flags = readLeU32(bytes, i + 8);
    const originalRomCrc32 = readLeU32(bytes, i + 12);
    const patchedBodyCrc32 = readLeU32(bytes, i + 16);
    const solutionsBitmask = readLeU32(bytes, i + 24);
    const tunesFlags = readLeU32(bytes, i + 28);

    const activeSolutions: SolutionId[] = [];
    for (let bit = 0; bit < SOLUTION_ORDER.length && bit < 32; bit++) {
      if ((solutionsBitmask & (1 << bit)) !== 0) {
        activeSolutions.push(SOLUTION_ORDER[bit]);
      }
    }

    const customTunes: CustomTunesConfig = structuredClone(DEFAULT_CUSTOM_TUNES);
    const stageIdx = tunesFlags & 0x07;
    customTunes.stage = {
      enabled: (tunesFlags & (1 << 3)) !== 0 && stageIdx > 0,
      level: STAGE_LEVELS[stageIdx] ?? 'off',
    };
    const popsIntIdx = (tunesFlags >>> 5) & 0x03;
    customTunes.pops = {
      enabled: (tunesFlags & (1 << 4)) !== 0,
      startRpm: readLeU16(bytes, i + 32) || DEFAULT_CUSTOM_TUNES.pops.startRpm,
      intensity: POPS_INTENSITIES[popsIntIdx] ?? 'sport',
    };
    const hcModeIdx = (tunesFlags >>> 8) & 0x03;
    customTunes.hardcut = {
      enabled: (tunesFlags & (1 << 7)) !== 0,
      rpm: readLeU16(bytes, i + 34) || DEFAULT_CUSTOM_TUNES.hardcut.rpm,
      mode: HARDCUT_MODES[hcModeIdx] ?? 'ignition',
    };
    customTunes.rpm = {
      enabled: (tunesFlags & (1 << 10)) !== 0,
      limit: readLeU16(bytes, i + 36) || DEFAULT_CUSTOM_TUNES.rpm.limit,
    };
    customTunes.speed = {
      enabled: (tunesFlags & (1 << 11)) !== 0,
      unlimited: (tunesFlags & (1 << 12)) !== 0,
      limitKmh: readLeU16(bytes, i + 38) || DEFAULT_CUSTOM_TUNES.speed.limitKmh,
    };
    customTunes.idle = {
      enabled: (tunesFlags & (1 << 13)) !== 0,
      warmRpm: readLeU16(bytes, i + 40) || DEFAULT_CUSTOM_TUNES.idle.warmRpm,
      coldRpm: readLeU16(bytes, i + 42) || DEFAULT_CUSTOM_TUNES.idle.coldRpm,
    };
    customTunes.fan = {
      enabled: (tunesFlags & (1 << 14)) !== 0,
      onTempC: (readLeU16(bytes, i + 44) || 960) / 10,
      highTempC: (readLeU16(bytes, i + 46) || 1020) / 10,
    };

    const ecuId = readAsciiZ(bytes, i + 48, 32);
    const softwareVersion = readAsciiZ(bytes, i + 80, 32);
    const maxDtcs = Math.floor((slotSize - ATCAL_HEADER_LEN) / 3);
    const dtcCount = Math.min(maxDtcs, readLeU16(bytes, i + 112));
    const revisionCount = 0;
    const disabledDtcs: string[] = [];
    for (let d = 0; d < dtcCount; d++) {
      const p = i + ATCAL_HEADER_LEN + d * 3;
      const code = decodeDtcTriplet(bytes[p], bytes[p + 1], bytes[p + 2]);
      if (code) disabledDtcs.push(code);
    }

    const extOffset = i + slotSize - 8;
    const hasExtTag =
      slotSize >= ATCAL_HEADER_LEN + dtcCount * 3 + 8 &&
      readLeU32(bytes, extOffset) === ATCAL_EXTC_TAG;
    const extBodyCrc32WithoutNative = hasExtTag ? readLeU32(bytes, extOffset + 4) : null;

    return {
      offset: i,
      slotSize,
      checksumFlagValid: (flags & 1) !== 0,
      isModifiedFlag: (flags & 2) !== 0,
      hasBaselineCrcFlag: (flags & 4) !== 0,
      originalRomCrc32,
      patchedBodyCrc32,
      recordCrc32: storedRecordCrc,
      recordValid: true,
      activeSolutions,
      customTunes,
      ecuId,
      softwareVersion,
      revisionCount,
      disabledDtcs,
      extBodyCrc32WithoutNative,
    };
  }

  return null;
}

function overlapsAny(start: number, end: number, exclusions: Array<[number, number]>): boolean {
  for (const [exS, exE] of exclusions) {
    if (start < exE && end > exS) return true;
  }
  return false;
}

/**
 * Finds a safe contiguous erased (`0xFF` or `0x00`) slack sector to house the `ATCAL1` descriptor,
 * or reuses an existing valid `ATCAL1` slot in-place. Never touches code, vectors, maps, or checksum DWORDs.
 */
function findOrAllocateAtcalSlot(
  bytes: Uint8Array,
  desiredSlotSize: number,
  protectedExclusions: Array<[number, number]>,
  minRequiredBytes = ATCAL_MICRO_SLOT
): { offset: number; slotSize: number } | null {
  const existing = findAtcal1Record(bytes);
  if (existing && existing.slotSize >= desiredSlotSize) {
    return { offset: existing.offset, slotSize: existing.slotSize };
  }

  const size = bytes.length;
  const preferredMinOffset =
    size <= 262_144 ? Math.floor(size * 0.25) : Math.max(0x24000, Math.floor(size * 0.25));
  const preferredMaxEnd = Math.max(preferredMinOffset, size - 0x2000);
  const preferredSlotOptions = (
    desiredSlotSize > ATCAL_MIN_SLOT
      ? [ATCAL_MAX_SLOT, ATCAL_MIN_SLOT, ATCAL_COMPACT_SLOT]
      : [ATCAL_MIN_SLOT, ATCAL_COMPACT_SLOT]
  ).filter((s) => s >= minRequiredBytes);

  // Pass 1: Preferred mid-to-upper erased slack region (preserves existing slot placement)
  for (const [step, guard] of [
    [0x100, 64],
    [0x40, 16],
  ] as const) {
    for (const slotLen of preferredSlotOptions) {
      for (const fillByte of [0xff, 0x00]) {
        for (
          let off = (preferredMaxEnd - slotLen - guard) & ~(step - 1);
          off >= preferredMinOffset + guard;
          off -= step
        ) {
          if (overlapsAny(off - guard, off + slotLen + guard, protectedExclusions)) {
            continue;
          }
          let allErased = true;
          for (let k = off - guard; k < off + slotLen + guard; k++) {
            if (bytes[k] !== fillByte) {
              allErased = false;
              break;
            }
          }
          if (allErased) {
            return { offset: off, slotSize: slotLen };
          }
        }
      }
    }
  }

  // Pass 2: Full safe flash window for tightly packed OEM ROMs (never touches boot vectors [0..0x4000) or tail footer)
  const safeMinOffset = Math.min(size, size < 0x8000 ? 0x1000 : 0x4000);
  const safeMaxEnd = Math.max(safeMinOffset, size - 0x40);
  const compactSlotOptions = [
    ATCAL_MAX_SLOT,
    ATCAL_MIN_SLOT,
    ATCAL_COMPACT_SLOT,
    ATCAL_SMALL_SLOT,
    ATCAL_MICRO_SLOT,
  ].filter((s) => s >= minRequiredBytes && s <= Math.max(desiredSlotSize, ATCAL_MIN_SLOT));

  for (const [step, guard] of [
    [0x40, 16],
    [0x10, 8],
  ] as const) {
    for (const slotLen of compactSlotOptions) {
      for (const fillByte of [0xff, 0x00]) {
        for (
          let off = (safeMaxEnd - slotLen - guard) & ~(step - 1);
          off >= safeMinOffset + guard;
          off -= step
        ) {
          if (overlapsAny(off - guard, off + slotLen + guard, protectedExclusions)) {
            continue;
          }
          let allErased = true;
          for (let k = off - guard; k < off + slotLen + guard; k++) {
            if (bytes[k] !== fillByte) {
              allErased = false;
              break;
            }
          }
          if (allErased) {
            return { offset: off, slotSize: slotLen };
          }
        }
      }
    }
  }

  // If an existing smaller slot exists and larger slack wasn't found, reuse in-place
  if (existing) {
    return { offset: existing.offset, slotSize: existing.slotSize };
  }

  return null;
}

function collectNativeChecksumExclusions(
  bytes: Uint8Array,
  ecu: EcuDefinition | undefined,
  romRegions: RomChecksumRegion[],
  structuredLayout: StructuredLayoutInfo
): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const r of romRegions) {
    ranges.push([r.sumloc, r.sumloc + 4]);
    if (!isSingleWordRomAlgo(r.algo)) {
      ranges.push([r.xorloc, r.xorloc + 4]);
    }
  }
  const isNissanHitachi = isNissanHitachiCalEcu(ecu);
  if (structuredLayout.detected && !isNissanHitachi && romRegions.length === 0) {
    ranges.push([structuredLayout.bootCheckEnd - 4, structuredLayout.bootCheckEnd]);
    ranges.push([bytes.length - 4, bytes.length]);
  }
  return ranges;
}

function applyStructuredPatchesToBuffer(
  out: Uint8Array,
  layout: StructuredLayoutInfo,
  project: TuningProject,
  baselineBytes?: Uint8Array | null
): void {
  const writeU16 = layout.isLittleEndian ? writeLeU16 : writeBeU16;
  const writeU32 = layout.isLittleEndian ? writeLeU32 : writeBeU32;

  // 1) Restore stock switch anchors & scalar anchors cleanly first (prefer exact baseline bytes if available)
  for (const sol of SOLUTIONS_CATALOG) {
    const addr = resolveStructuredAddress(sol.patchOffsetHex, layout.calMinAddr, layout.calMaxAddr);
    if (addr === null || addr + 4 > out.length) continue;
    if (baselineBytes && addr + 4 <= baselineBytes.length) {
      out[addr] = baselineBytes[addr];
      out[addr + 1] = baselineBytes[addr + 1];
      out[addr + 2] = baselineBytes[addr + 2];
      out[addr + 3] = baselineBytes[addr + 3];
    } else {
      out[addr] = 0x01;
      out[addr + 1] = 0x01;
      out[addr + 2] = 0x4a;
      out[addr + 3] = 0x0f;
    }
  }
  for (const [addr, val] of STRUCTURED_STOCK_SCALARS) {
    const resolved = resolveStructuredAddress(`0x${addr.toString(16)}`, layout.calMinAddr, layout.calMaxAddr);
    if (resolved !== null && resolved + 4 <= out.length) {
      writeU32(out, resolved, val);
    }
  }

  // 2) Restore full DTC table to active, then turn off manual project DTCs (0x00) and solution-linked DTCs (0x02)
  const { solutionLinkedCodes } = getEffectiveDtcCodesForProject(project);
  const manualSet = new Set(project.disabledDtcs.map((c) => c.trim().toUpperCase()));
  const solutionDtcSet = new Set(solutionLinkedCodes);
  const dtcEndBound = layout.isSmallRom ? 0x018000 : 0x040000;
  for (let idx = 0; idx < STRUCTURED_SAMPLE_DTCS.length; idx++) {
    const entryAddr = layout.dtcBase + idx * 8;
    if (entryAddr + 8 >= dtcEndBound || entryAddr + 8 >= out.length - 0x4000) break;
    const codeVal = STRUCTURED_SAMPLE_DTCS[idx];
    const pCode = decodeObdWordToCode(codeVal) ?? `P${codeVal.toString(16).toUpperCase().padStart(4, '0')}`;
    const isManualOff = manualSet.has(pCode);
    const isSolutionOff = !isManualOff && solutionDtcSet.has(pCode);
    const stateByte = isManualOff ? 0x00 : isSolutionOff ? 0x02 : 0x01;
    writeU16(out, entryAddr + 0, codeVal);
    out[entryAddr + 2] = stateByte;
    out[entryAddr + 3] = 0x01;
    writeU32(out, entryAddr + 4, stateByte === 0x01 ? 0x01020004 : 0x00000000);
  }

  // 3) Apply active solution switch bytes
  for (const solId of project.activeSolutions) {
    const def = SOLUTIONS_CATALOG.find((s) => s.id === solId);
    if (!def) continue;
    const addr = resolveStructuredAddress(def.patchOffsetHex, layout.calMinAddr, layout.calMaxAddr);
    if (addr === null || addr + 4 > out.length) continue;
    out[addr] = 0x00;
    out[addr + 1] = 0x00;
    out[addr + 2] = 0x4a;
    out[addr + 3] = 0x00;
  }

  // 4) Apply active Custom Tunes bytes
  const t = project.customTunes;
  if (t.stage.enabled && t.stage.level !== 'off') {
    const addr = resolveStructuredAddress('0x04A200', layout.calMinAddr, layout.calMaxAddr);
    if (addr !== null && addr + 4 <= out.length) {
      const [b0, b1] =
        t.stage.level === 'stage1'
          ? [0x1a, 0x24]
          : t.stage.level === 'stage1_plus'
            ? [0x22, 0x31]
            : t.stage.level === 'stage2'
              ? [0x2f, 0x44]
              : [0x3e, 0x5c];
      out[addr] = b0;
      out[addr + 1] = b1;
      out[addr + 2] = 0x01;
      out[addr + 3] = 0xa8;
    }
  }
  if (t.pops.enabled) {
    const addr = resolveStructuredAddress('0x0518C0', layout.calMinAddr, layout.calMaxAddr);
    if (addr !== null && addr + 4 <= out.length) {
      out[addr] = (t.pops.startRpm >>> 8) & 0xff;
      out[addr + 1] = t.pops.startRpm & 0xff;
      out[addr + 2] = 0x14;
      out[addr + 3] = 0x02;
    }
  }
  if (t.hardcut.enabled) {
    const addr = resolveStructuredAddress('0x058410', layout.calMinAddr, layout.calMaxAddr);
    if (addr !== null && addr + 4 <= out.length) {
      out[addr] = (t.hardcut.rpm >>> 8) & 0xff;
      out[addr + 1] = t.hardcut.rpm & 0xff;
      out[addr + 2] = 0x00;
      out[addr + 3] = 0x01;
    }
  }
  if (t.rpm.enabled) {
    const addr = resolveStructuredAddress('0x062140', layout.calMinAddr, layout.calMaxAddr);
    if (addr !== null && addr + 4 <= out.length) {
      out[addr] = (t.rpm.limit >>> 8) & 0xff;
      out[addr + 1] = t.rpm.limit & 0xff;
      out[addr + 2] = (t.rpm.limit >>> 8) & 0xff;
      out[addr + 3] = t.rpm.limit & 0xff;
    }
  }
  if (t.speed.enabled) {
    const addr = resolveStructuredAddress('0x09C080', layout.calMinAddr, layout.calMaxAddr);
    if (addr !== null && addr + 4 <= out.length) {
      const spdVal = t.speed.unlimited ? 0x0190 : t.speed.limitKmh;
      out[addr] = (spdVal >>> 8) & 0xff;
      out[addr + 1] = spdVal & 0xff;
      out[addr + 2] = (spdVal >>> 8) & 0xff;
      out[addr + 3] = spdVal & 0xff;
    }
  }
  if (t.idle.enabled) {
    const addr = resolveStructuredAddress('0x0A14E0', layout.calMinAddr, layout.calMaxAddr);
    if (addr !== null && addr + 4 <= out.length) {
      out[addr] = (t.idle.warmRpm >>> 8) & 0xff;
      out[addr + 1] = t.idle.warmRpm & 0xff;
      out[addr + 2] = 0x04;
      out[addr + 3] = 0x9c;
    }
  }
  if (t.fan.enabled) {
    const addr = resolveStructuredAddress('0x0B0220', layout.calMinAddr, layout.calMaxAddr);
    if (addr !== null && addr + 4 <= out.length) {
      const tempVal = Math.round(t.fan.onTempC * 10);
      out[addr] = (tempVal >>> 8) & 0xff;
      out[addr + 1] = tempVal & 0xff;
      out[addr + 2] = 0x03;
      out[addr + 3] = 0xfc;
    }
  }
}

export interface PatchBinaryOptions {
  sourceBytes: Uint8Array;
  project: TuningProject;
  ecu: EcuDefinition;
  romRegions?: RomChecksumRegion[];
  fixChecksum: boolean;
  baselineBytes?: Uint8Array | null;
  manualBytePatches?: ManualDtcBytePatch[];
}

export interface PatchBinaryResult {
  patchedBytes: Uint8Array<ArrayBuffer>;
  atcalOffset: number | null;
  atcalSlotSize: number | null;
  nativeChecksumValid: boolean;
  appliedNativeDiffs: number;
  appliedOemDtcDiffs: number;
  mappedDtcTableCount: number;
  dtcVerification?: DtcBinaryVerificationResult;
}

/**
 * Applies project calibration edits (`activeSolutions`, `customTunes`, `disabledDtcs`)
 * onto a cloned ECU binary buffer, writes a CRC-32-verified `ATCAL1` calibration envelope
 * into erased slack space (if available), and optionally seals native flash checksums
 * (Nissan SH7xxx `STD`/`ALT`/`5AA5` or 32-bit two's-complement boot/app words).
 */
export function patchBinaryBufferWithProject(options: PatchBinaryOptions): PatchBinaryResult {
  const {
    sourceBytes,
    project,
    ecu,
    romRegions: explicitRegions,
    fixChecksum,
    baselineBytes,
    manualBytePatches = [],
  } = options;

  const out = new Uint8Array(new ArrayBuffer(sourceBytes.byteLength));
  out.set(sourceBytes);

  const structuredLayout = hasStructuredCalibrationLayout(out, ecu);
  const isNissanHitachiTailStd =
    structuredLayout.detected && isNissanHitachiCalEcu(ecu);

  let romRegions: RomChecksumRegion[] =
    explicitRegions && explicitRegions.length > 0
      ? explicitRegions
      : (!structuredLayout.detected || isNissanHitachiTailStd) &&
          sourceBytes.byteLength >= 0x1000 &&
          (sourceBytes.byteLength & 3) === 0
        ? autoDetectUniversalOemRegions(sourceBytes, ecu, 'auto-valid')
        : [];

  if (
    romRegions.length === 0 &&
    isNissanHitachiTailStd &&
    out.byteLength >= 0x1000 &&
    (out.byteLength & 3) === 0
  ) {
    const tailAlgo = structuredLayout.isLittleEndian ? 'std_le' : 'std';
    romRegions = [
      {
        id: `${tailAlgo}_0_${(out.byteLength - 8).toString(16)}`,
        label: structuredLayout.isLittleEndian ? 'STD LE' : 'STD',
        algo: tailAlgo,
        start: 0,
        end: out.byteLength - 1,
        sumloc: out.byteLength - 8,
        xorloc: out.byteLength - 4,
        source: 'auto-valid',
      },
    ];
  }

  const nativeChecksumExclusions = collectNativeChecksumExclusions(
    out,
    ecu,
    romRegions,
    structuredLayout
  );

  let appliedOemDtcDiffs = 0;
  let mappedDtcTableCount = structuredLayout.detected ? STRUCTURED_SAMPLE_DTCS.length : 0;
  let dtcVerification: DtcBinaryVerificationResult | undefined;
  const dtcProtectedRanges: Array<[number, number]> = [];

  if (structuredLayout.detected) {
    applyStructuredPatchesToBuffer(out, structuredLayout, project, baselineBytes);
  } else {
    const { allCodesToMask } = getEffectiveDtcCodesForProject(project);
    const existingAtcalPre = findAtcal1Record(out);
    const dtcExclusions: Array<[number, number]> = [
      ...nativeChecksumExclusions,
      ...(existingAtcalPre
        ? ([[existingAtcalPre.offset, existingAtcalPre.offset + existingAtcalPre.slotSize]] as Array<[number, number]>)
        : []),
    ];
    const oemDtcRes = applyOemDtcPatchesToBuffer({
      out,
      ecu,
      codesToDisable: allCodesToMask,
      baselineBytes,
      excludedRanges: dtcExclusions,
      manualBytePatches,
    });
    appliedOemDtcDiffs = oemDtcRes.patchedCount;
    mappedDtcTableCount = oemDtcRes.mappedTableCount;
    dtcProtectedRanges.push(...oemDtcRes.protectedRanges);

    applyOemTuningMapsAndScalars({
      out,
      ecu,
      project,
      baselineBytes,
      excludedRanges: [...dtcExclusions, ...dtcProtectedRanges],
    });

    if (allCodesToMask.length > 0 || manualBytePatches.length > 0) {
      dtcVerification = verifyDtcCodesDisabledInBuffer({
        bytes: out,
        ecu,
        codes: allCodesToMask,
        baselineBytes:
          baselineBytes && baselineBytes.byteLength === out.byteLength
            ? baselineBytes
            : sourceBytes,
        excludedRanges: dtcExclusions,
        manualBytePatches,
      });
    }
  }

  const encodedDtcs = project.disabledDtcs
    .map((c) => encodeDtcTriplet(c))
    .filter((t): t is [number, number, number] => t !== null);
  const minRequiredSlotBytes = ATCAL_HEADER_LEN + encodedDtcs.length * 3;
  const desiredSlotSize =
    minRequiredSlotBytes > ATCAL_MIN_SLOT ? ATCAL_MAX_SLOT : ATCAL_MIN_SLOT;

  const existingAtcal = findAtcal1Record(out);
  const isModified = hasCalibrationModifications(
    project.activeSolutions,
    project.customTunes,
    project.disabledDtcs
  );

  const originalBaselineCrc32 = baselineBytes
    ? crc32WithExclusions(baselineBytes, nativeChecksumExclusions)
    : existingAtcal?.hasBaselineCrcFlag
      ? existingAtcal.originalRomCrc32
      : crc32WithExclusions(sourceBytes, [
          ...(existingAtcal ? ([[existingAtcal.offset, existingAtcal.offset + existingAtcal.slotSize]] as Array<[number, number]>) : []),
          ...nativeChecksumExclusions,
        ]);

  // ToyoLex 3 clean-ROM rule: never pollute erased 0xFF flash space with an ATCAL1 footer when
  // all requested DTC disables are patched directly in real OEM firmware bytes (and no prior ATCAL1 exists).
  const hasTunes = hasActiveCustomTunes(project.customTunes);
  const verifiedSet = new Set(dtcVerification?.verified ?? []);
  const manualCodesClean = project.disabledDtcs
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
  const allManualDtcsVerified = manualCodesClean.every((c) => verifiedSet.has(c));
  const allActiveSolutionsPhysicallyPatched = project.activeSolutions.every((solId) => {
    const def = SOLUTIONS_CATALOG.find((s) => s.id === solId);
    if (!def || def.linkedDtcs.length === 0) return false;
    return def.linkedDtcs.some((c) => verifiedSet.has(c.toUpperCase()));
  });
  const allDtcsPatchedDirectly =
    dtcVerification !== undefined &&
    dtcVerification.stillActive.length === 0 &&
    dtcVerification.patchedEntryCount > 0 &&
    allManualDtcsVerified &&
    allActiveSolutionsPhysicallyPatched;
  const needsAtcalEnvelope =
    Boolean(existingAtcal) ||
    structuredLayout.detected ||
    (isModified && (!allDtcsPatchedDirectly || hasTunes));

  const slot = needsAtcalEnvelope
    ? findOrAllocateAtcalSlot(
        out,
        desiredSlotSize,
        [...nativeChecksumExclusions, ...dtcProtectedRanges],
        Math.max(ATCAL_MICRO_SLOT, minRequiredSlotBytes)
      )
    : null;
  let atcalOffset: number | null = null;
  let atcalSlotSize: number | null = null;

  if (slot) {
    atcalOffset = slot.offset;
    atcalSlotSize = slot.slotSize;
    const off = slot.offset;
    const slotLen = slot.slotSize;

    // Zero-fill slot cleanly before encoding
    out.fill(0xff, off, off + slotLen);
    for (let m = 0; m < ATCAL_MAGIC.length; m++) {
      out[off + m] = ATCAL_MAGIC[m];
    }

    const flags =
      (fixChecksum ? 1 : 0) |
      (isModified ? 2 : 0) |
      (4); // hasBaselineCrcFlag
    writeLeU32(out, off + 8, flags);
    writeLeU32(out, off + 12, originalBaselineCrc32);
    writeLeU32(out, off + 16, 0); // patchedBodyCrc32 placeholder
    writeLeU32(out, off + 20, 0); // recordCrc32 placeholder

    let solutionsMask = 0;
    for (let bit = 0; bit < SOLUTION_ORDER.length && bit < 32; bit++) {
      if (project.activeSolutions.includes(SOLUTION_ORDER[bit])) {
        solutionsMask |= 1 << bit;
      }
    }
    writeLeU32(out, off + 24, solutionsMask >>> 0);

    const t = project.customTunes;
    const stageIdx = Math.max(0, STAGE_LEVELS.indexOf(t.stage.level));
    const popsIntIdx = Math.max(0, POPS_INTENSITIES.indexOf(t.pops.intensity));
    const hcModeIdx = Math.max(0, HARDCUT_MODES.indexOf(t.hardcut.mode));
    const tunesFlags =
      (stageIdx & 0x07) |
      (t.stage.enabled && stageIdx > 0 ? 1 << 3 : 0) |
      (t.pops.enabled ? 1 << 4 : 0) |
      ((popsIntIdx & 0x03) << 5) |
      (t.hardcut.enabled ? 1 << 7 : 0) |
      ((hcModeIdx & 0x03) << 8) |
      (t.rpm.enabled ? 1 << 10 : 0) |
      (t.speed.enabled ? 1 << 11 : 0) |
      (t.speed.unlimited ? 1 << 12 : 0) |
      (t.idle.enabled ? 1 << 13 : 0) |
      (t.fan.enabled ? 1 << 14 : 0);
    writeLeU32(out, off + 28, tunesFlags >>> 0);

    writeLeU16(out, off + 32, t.pops.startRpm);
    writeLeU16(out, off + 34, t.hardcut.rpm);
    writeLeU16(out, off + 36, t.rpm.limit);
    writeLeU16(out, off + 38, t.speed.limitKmh);
    writeLeU16(out, off + 40, t.idle.warmRpm);
    writeLeU16(out, off + 42, t.idle.coldRpm);
    writeLeU16(out, off + 44, Math.round(t.fan.onTempC * 10));
    writeLeU16(out, off + 46, Math.round(t.fan.highTempC * 10));

    writeAsciiZ(out, off + 48, ecu.id.slice(0, 31), 32);
    writeAsciiZ(out, off + 80, project.softwareVersion.slice(0, 31), 32);

    const maxDtcs = Math.floor((slotLen - ATCAL_HEADER_LEN) / 3);
    const writeCount = Math.min(maxDtcs, encodedDtcs.length);
    writeLeU16(out, off + 112, writeCount);
    writeLeU16(out, off + 114, slotLen);

    for (let d = 0; d < writeCount; d++) {
      const p = off + ATCAL_HEADER_LEN + d * 3;
      out[p] = encodedDtcs[d][0];
      out[p + 1] = encodedDtcs[d][1];
      out[p + 2] = encodedDtcs[d][2];
    }

    // When exporting with fixChecksum=false on a ROM with known native checksum words, store a
    // recordCrc-protected secondary CRC excluding those native words so post-flasher re-uploads also verify.
    const slotCrcExclusions: Array<[number, number]> = [[off + 16, off + 24]];
    if (
      !fixChecksum &&
      nativeChecksumExclusions.length > 0 &&
      slotLen >= ATCAL_HEADER_LEN + writeCount * 3 + 8
    ) {
      const extOff = off + slotLen - 8;
      const bodyCrcNoNative = crc32WithExclusions(out, [
        ...slotCrcExclusions,
        ...nativeChecksumExclusions,
        [extOff, extOff + 8],
      ]);
      writeLeU32(out, extOff, ATCAL_EXTC_TAG);
      writeLeU32(out, extOff + 4, bodyCrcNoNative);
    }

    // Seal patchedBodyCrc32 excluding [off+16..off+24). Only exclude native checksum DWORDs when
    // fixChecksum is true (so Professional ExtCS exports remain valid when re-uploaded before external CS).
    const bodyExclusions: Array<[number, number]> = fixChecksum
      ? [...slotCrcExclusions, ...nativeChecksumExclusions]
      : slotCrcExclusions;
    const bodyCrc = crc32WithExclusions(out, bodyExclusions);
    writeLeU32(out, off + 16, bodyCrc);

    const recordCrc = crc32WithExclusions(out.subarray(off, off + slotLen), [[20, 24]]);
    writeLeU32(out, off + 20, recordCrc);
  }

  let nativeChecksumValid = true;
  let appliedNativeDiffs = 0;

  if (fixChecksum) {
    if (romRegions.length > 0) {
      const res = applyRealChecksumCorrection(out, romRegions);
      out.set(res.patchedBytes);
      nativeChecksumValid = res.allValid;
      appliedNativeDiffs = res.diffs.length;
    } else if (
      structuredLayout.detected &&
      !isNissanHitachiCalEcu(ecu)
    ) {
      const bEnd = structuredLayout.bootCheckEnd;
      if (structuredLayout.isLittleEndian) {
        const bootSum = sumLeUint32Range(out, 0, bEnd - 4);
        writeLeU32(out, bEnd - 4, (0 - bootSum) >>> 0);
        const appSum = sumLeUint32Range(out, bEnd, out.length - 4);
        writeLeU32(out, out.length - 4, (0 - appSum) >>> 0);
      } else {
        const bootSum = sumBeUint32Range(out, 0, bEnd - 4);
        writeBeU32(out, bEnd - 4, (0 - bootSum) >>> 0);
        const appSum = sumBeUint32Range(out, bEnd, out.length - 4);
        writeBeU32(out, out.length - 4, (0 - appSum) >>> 0);
      }
      nativeChecksumValid = true;
      appliedNativeDiffs = 2;
    }
  }

  return {
    patchedBytes: out,
    atcalOffset,
    atcalSlotSize,
    nativeChecksumValid,
    appliedNativeDiffs,
    appliedOemDtcDiffs,
    mappedDtcTableCount,
    dtcVerification,
  };
}

// Fast lookup table for valid catalog OBD codes during baseline diffing
const CATALOG_DTC_NUMERIC_MAP = (() => {
  const map = new Map<number, string>();
  for (const row of BASE_DTC_TABLE) {
    const m = row.code.match(/^P([0-9A-F]{4})$/i);
    if (m) {
      map.set(parseInt(m[1], 16) & 0xffff, row.code.toUpperCase());
    }
  }
  return map;
})();

const CATALOG_DTC_HEX_REVERSE = (() => {
  const map = new Map<string, SolutionId[]>();
  for (const sol of SOLUTIONS_CATALOG) {
    for (const c of sol.linkedDtcs) {
      const code = c.toUpperCase();
      const list = map.get(code) ?? [];
      list.push(sol.id);
      map.set(code, list);
    }
  }
  return map;
})();

function formatHexBytes(slice: Uint8Array): string {
  return Array.from(slice)
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
    .join(' ');
}

function inRanges(idx: number, ranges: Array<[number, number]>): boolean {
  for (const [s, e] of ranges) {
    if (idx >= s && idx < e) return true;
  }
  return false;
}

/**
 * Compares an uploaded ROM binary byte-for-byte against a matching original Stock Baseline
 * (excluding metadata slack & checksum DWORDs), returning real diff byte counts, hex diff rows,
 * and conservatively inferred OEM DTC / solution changes when files were edited outside ATuner.
 */
export function compareAgainstBaselineBinary(
  uploadedBytes: Uint8Array,
  baselineBytes: Uint8Array,
  ecu: EcuDefinition,
  excludedRanges: Array<[number, number]> = []
): {
  diffByteCount: number;
  realDiffRows: PatchDiffRow[];
  detectedOemDtcs: string[];
  detectedOemSolutions: SolutionId[];
} {
  if (uploadedBytes.byteLength !== baselineBytes.byteLength) {
    return {
      diffByteCount: 0,
      realDiffRows: [],
      detectedOemDtcs: [],
      detectedOemSolutions: [],
    };
  }

  const len = uploadedBytes.byteLength;
  const blockCount = Math.max(1, ecu.blockCount);
  const blockSize = Math.max(1, Math.floor(len / blockCount));
  const mergedExclusions = normalizeExclusions(excludedRanges, len);

  let diffByteCount = 0;
  const realDiffRows: PatchDiffRow[] = [];
  const changedOffsets: number[] = [];

  let i = 0;
  while (i < len) {
    if (inRanges(i, mergedExclusions)) {
      i++;
      continue;
    }
    if (uploadedBytes[i] === baselineBytes[i]) {
      i++;
      continue;
    }

    const runStart = i;
    while (
      i < len &&
      !inRanges(i, mergedExclusions) &&
      (uploadedBytes[i] !== baselineBytes[i] || (i - runStart < 8 && i + 1 < len && uploadedBytes[i + 1] !== baselineBytes[i + 1]))
    ) {
      if (uploadedBytes[i] !== baselineBytes[i]) {
        diffByteCount++;
        if (changedOffsets.length < 4000) changedOffsets.push(i);
      }
      i++;
      if (i - runStart >= 16) break;
    }
    const runEnd = Math.min(len, runStart + Math.min(8, Math.max(1, i - runStart)));
    if (realDiffRows.length < 48) {
      const blkIdx = Math.min(blockCount - 1, Math.floor(runStart / blockSize));
      realDiffRows.push({
        offset: `0x${runStart.toString(16).toUpperCase().padStart(6, '0')}`,
        label: 'Binary Calibration Diff',
        originalBytes: formatHexBytes(baselineBytes.subarray(runStart, runEnd)),
        modifiedBytes: formatHexBytes(uploadedBytes.subarray(runStart, runEnd)),
        blockLabel: `Block ${blkIdx + 1}`,
      });
    }
  }

  // Detect OEM DTC table suppressions accurately via mapped OEM DTC tables first,
  // then fall back conservatively to local P-code proximity only outside mapped DTC structures.
  const detectedDtcsSet = new Set<string>();
  const oemVerifiedDtcsSet = new Set<string>();
  const zeroedOffsets = changedOffsets.filter(
    (off) => baselineBytes[off] !== 0x00 && uploadedBytes[off] === 0x00
  );
  const asciiZeroedOffsets = changedOffsets.filter(
    (off) => baselineBytes[off] !== 0x30 && uploadedBytes[off] === 0x30
  );
  if (zeroedOffsets.length > 0 || asciiZeroedOffsets.length > 0) {
    const oemScan = scanOemDtcTable(baselineBytes, ecu, excludedRanges);
    const coveredOffsets = new Set<number>();
    if (oemScan.entries.length > 0) {
      for (const entry of oemScan.entries) {
        if (entry.maskOffset !== null) {
          const offVal = entry.maskOffValue ?? 0x00;
          let changedToOff = false;
          let allOff = true;
          for (let b = 0; b < entry.maskLen; b++) {
            const p = entry.maskOffset + b;
            coveredOffsets.add(p);
            if (p >= len) {
              allOff = false;
              continue;
            }
            if (uploadedBytes[p] !== offVal) allOff = false;
            if (baselineBytes[p] !== offVal && uploadedBytes[p] === offVal) {
              changedToOff = true;
            }
          }
          if (changedToOff && allOff) {
            detectedDtcsSet.add(entry.code);
            oemVerifiedDtcsSet.add(entry.code);
          }
        } else if (entry.format === 'ascii_table') {
          let changedToAsciiZero = false;
          let allAsciiZero = true;
          for (let b = 0; b < 5; b++) {
            const p = entry.codeOffset + b;
            coveredOffsets.add(p);
            if (p >= len) {
              allAsciiZero = false;
              continue;
            }
            if (uploadedBytes[p] !== 0x30) allAsciiZero = false;
            if (baselineBytes[p] !== 0x30 && uploadedBytes[p] === 0x30) {
              changedToAsciiZero = true;
            }
          }
          if (changedToAsciiZero && allAsciiZero) {
            detectedDtcsSet.add(entry.code);
            oemVerifiedDtcsSet.add(entry.code);
          }
        } else {
          const cLen = entry.codeLen ?? 2;
          let changedToZero = false;
          let allZero = true;
          for (let b = 0; b < cLen; b++) {
            const p = entry.codeOffset + b;
            coveredOffsets.add(p);
            if (p >= len) {
              allZero = false;
              continue;
            }
            if (uploadedBytes[p] !== 0x00) allZero = false;
            if (baselineBytes[p] !== 0x00 && uploadedBytes[p] === 0x00) {
              changedToZero = true;
            }
          }
          if (changedToZero && allZero) {
            detectedDtcsSet.add(entry.code);
            oemVerifiedDtcsSet.add(entry.code);
          }
        }
      }
    }

    const checkedWinStarts = new Set<number>();
    for (const off of zeroedOffsets) {
      if (coveredOffsets.has(off)) continue;
      // Avoid heuristic guessing inside already mapped OEM DTC regions
      if (
        oemScan.entries.some(
          (e) => Math.abs(off - e.codeOffset) <= 16 || (e.maskOffset !== null && Math.abs(off - e.maskOffset) <= 4)
        )
      ) {
        continue;
      }
      const winStart = Math.max(0, (off - 6) & ~1);
      if (checkedWinStarts.has(winStart)) continue;
      checkedWinStarts.add(winStart);
      const winEnd = Math.min(len - 2, off + 6);
      for (let p = winStart; p <= winEnd; p += 2) {
        const beVal = readBeU16(baselineBytes, p);
        const leVal = readLeU16(baselineBytes, p);
        const hitBe = CATALOG_DTC_NUMERIC_MAP.get(beVal);
        if (hitBe && Math.abs(p - off) <= 4) detectedDtcsSet.add(hitBe);
        const hitLe = CATALOG_DTC_NUMERIC_MAP.get(leVal);
        if (hitLe && Math.abs(p - off) <= 4) detectedDtcsSet.add(hitLe);
      }
    }
  }

  const detectedOemDtcs = Array.from(detectedDtcsSet).slice(0, 200);
  const solHits = new Map<SolutionId, number>();
  for (const code of detectedOemDtcs) {
    const linked = CATALOG_DTC_HEX_REVERSE.get(code) ?? [];
    for (const solId of linked) {
      solHits.set(solId, (solHits.get(solId) ?? 0) + 1);
    }
  }
  const detectedOemSolutions: SolutionId[] = [];
  for (const [solId, count] of solHits.entries()) {
    const isSingleBankPrimaryCat =
      solId === 'cat' &&
      (oemVerifiedDtcsSet.has('P0420') || oemVerifiedDtcsSet.has('P0430'));
    if (count >= 2 || isSingleBankPrimaryCat) {
      detectedOemSolutions.push(solId);
    }
  }

  return {
    diffByteCount,
    realDiffRows,
    detectedOemDtcs,
    detectedOemSolutions,
  };
}

function buildBaselineBlocksFallback(ecu: EcuDefinition, bytes: Uint8Array): ChecksumBlock[] {
  const count = Math.max(1, ecu.blockCount);
  const sliceLen = Math.max(1, Math.floor(bytes.length / count));
  return Array.from({ length: count }, (_, i) => {
    const start = i * sliceLen;
    const end = i === count - 1 ? bytes.length : Math.min(bytes.length, start + sliceLen);
    const regionLen = Math.max(1, end - start);
    const step = regionLen > 262144 ? Math.max(1, Math.floor(regionLen / 262144)) : 1;
    let crc = (0xffff ^ (i * 0x1021)) & 0xffff;
    for (let p = start; p < end; p += step) {
      crc ^= bytes[p] << 8;
      for (let bit = 0; bit < 8; bit++) {
        crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
      }
    }
    const hex = `0x${(crc & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
    return {
      id: `block_${i + 1}`,
      label: `Block ${i + 1}`,
      originalHex: hex,
      currentHex: hex,
      expectedHex: hex,
      status: 'ok' as const,
    };
  });
}

/**
 * Full deterministic ECU binary calibration & integrity analyzer.
 * Runs on uploaded binary bytes (and optional matching stock baseline) — never trusts
 * filenames alone and prevents false modification positives on untouched OEM stock dumps.
 */
export function analyzeBinaryCalibrationState(params: {
  bytes: Uint8Array;
  ecu: EcuDefinition;
  baselineBytes?: Uint8Array | null;
  lockedRomRegions?: RomChecksumRegion[];
}): BinaryCalibrationAnalysis {
  const { bytes, ecu, baselineBytes, lockedRomRegions } = params;

  const structuredLayout = hasStructuredCalibrationLayout(bytes, ecu);
  const isNissanHitachiTailStd =
    structuredLayout.detected && isNissanHitachiCalEcu(ecu);

  let romRegions: RomChecksumRegion[] =
    lockedRomRegions && lockedRomRegions.length > 0
      ? lockedRomRegions
      : (!structuredLayout.detected || isNissanHitachiTailStd) &&
          bytes.byteLength >= 0x1000 &&
          (bytes.byteLength & 3) === 0
        ? autoDetectUniversalOemRegions(bytes, ecu, 'auto-valid')
        : [];

  if (
    romRegions.length === 0 &&
    isNissanHitachiTailStd &&
    bytes.byteLength >= 0x1000 &&
    (bytes.byteLength & 3) === 0
  ) {
    const tailAlgo = structuredLayout.isLittleEndian ? 'std_le' : 'std';
    romRegions = [
      {
        id: `${tailAlgo}_0_${(bytes.byteLength - 8).toString(16)}`,
        label: structuredLayout.isLittleEndian ? 'STD LE' : 'STD',
        algo: tailAlgo,
        start: 0,
        end: bytes.byteLength - 1,
        sumloc: bytes.byteLength - 8,
        xorloc: bytes.byteLength - 4,
        source: 'auto-valid',
      },
    ];
  }
  const nativeChecksumExclusions = collectNativeChecksumExclusions(
    bytes,
    ecu,
    romRegions,
    structuredLayout
  );

  // 1) Evaluate native hardware flash checksums when known (Nissan SuperH / RH850 / structured 2's complement)
  let nativeChecksumValid: boolean | null = null;
  let romChecksumBlocks: ChecksumBlock[] = [];
  if (romRegions.length > 0) {
    const evals = romRegions.map((r) => evaluateRomChecksumRegion(bytes, r));
    romChecksumBlocks = romResultsToChecksumBlocks(evals);
    nativeChecksumValid = evals.every((e) => e.valid);
  } else if (
    structuredLayout.detected &&
    !isNissanHitachiCalEcu(ecu)
  ) {
    const bEnd = structuredLayout.bootCheckEnd;
    const bootSum = structuredLayout.isLittleEndian
      ? sumLeUint32Range(bytes, 0, bEnd)
      : sumBeUint32Range(bytes, 0, bEnd);
    const appSum = structuredLayout.isLittleEndian
      ? sumLeUint32Range(bytes, bEnd, bytes.length)
      : sumBeUint32Range(bytes, bEnd, bytes.length);
    nativeChecksumValid = bootSum === 0 && appSum === 0;
  }

  // 2) Inspect ATCAL1 calibration descriptor inside ROM
  const atcal = findAtcal1Record(bytes);
  let bodyIntegrityValid = true;
  if (atcal) {
    const slotCrcExclusions: Array<[number, number]> = [[atcal.offset + 16, atcal.offset + 24]];
    const bodyExclusions: Array<[number, number]> = atcal.checksumFlagValid
      ? [...slotCrcExclusions, ...nativeChecksumExclusions]
      : slotCrcExclusions;
    const actualBodyCrc = crc32WithExclusions(bytes, bodyExclusions);
    if (actualBodyCrc === atcal.patchedBodyCrc32) {
      bodyIntegrityValid = true;
    } else if (
      !atcal.checksumFlagValid &&
      atcal.extBodyCrc32WithoutNative !== null &&
      nativeChecksumExclusions.length > 0
    ) {
      // Strictly verify post-flasher Professional ExtCS files against the recorded CRC excluding native CS + EXTC trailer
      const extOff = atcal.offset + atcal.slotSize - 8;
      const crcWithoutNative = crc32WithExclusions(bytes, [
        ...slotCrcExclusions,
        ...nativeChecksumExclusions,
        [extOff, extOff + 8],
      ]);
      bodyIntegrityValid = crcWithoutNative === atcal.extBodyCrc32WithoutNative;
    } else {
      bodyIntegrityValid = false;
    }
  }

  // 3) Inspect structured calibration tables directly if structured layout matches
  const structuredScan = structuredLayout.detected
    ? scanStructuredCalibrationBytes(bytes, structuredLayout)
    : null;

  // 4) Compare against baseline bytes if available
  const baselineExclusions: Array<[number, number]> = [
    ...(atcal ? ([[atcal.offset, atcal.offset + atcal.slotSize]] as Array<[number, number]>) : []),
    ...nativeChecksumExclusions,
  ];
  const diffResult =
    baselineBytes && baselineBytes.byteLength === bytes.byteLength
      ? compareAgainstBaselineBinary(bytes, baselineBytes, ecu, baselineExclusions)
      : {
          diffByteCount: 0,
          realDiffRows: [] as PatchDiffRow[],
          detectedOemDtcs: [] as string[],
          detectedOemSolutions: [] as SolutionId[],
        };

  // 5) Reconcile detected activeSolutions, customTunes, disabledDtcs
  let activeSolutions: SolutionId[] = [];
  let customTunes: CustomTunesConfig = structuredClone(DEFAULT_CUSTOM_TUNES);
  let disabledDtcs: string[] = [];
  let source: BinaryCalibrationAnalysis['source'] = 'stock';

  if (atcal && structuredScan) {
    // Union structured live bytes (catches manual hex edits to structured cells) with ATCAL1 (captures custom DTCs/tunes beyond 40 sample DTCs)
    const solSet = new Set<SolutionId>([
      ...(bodyIntegrityValid ? atcal.activeSolutions : []),
      ...structuredScan.activeSolutions,
    ]);
    activeSolutions = Array.from(solSet);
    customTunes = bodyIntegrityValid ? structuredClone(atcal.customTunes) : structuredScan.customTunes;
    // If structured bytes explicitly flipped a tune ON after saving, honor structured scan
    if (structuredScan.customTunes.stage.enabled) customTunes.stage = structuredScan.customTunes.stage;
    if (structuredScan.customTunes.pops.enabled) customTunes.pops = { ...customTunes.pops, ...structuredScan.customTunes.pops };
    if (structuredScan.customTunes.hardcut.enabled) customTunes.hardcut = { ...customTunes.hardcut, ...structuredScan.customTunes.hardcut };
    if (structuredScan.customTunes.rpm.enabled) customTunes.rpm = structuredScan.customTunes.rpm;
    if (structuredScan.customTunes.speed.enabled) customTunes.speed = structuredScan.customTunes.speed;
    if (structuredScan.customTunes.idle.enabled) customTunes.idle = { ...customTunes.idle, ...structuredScan.customTunes.idle };
    if (structuredScan.customTunes.fan.enabled) customTunes.fan = { ...customTunes.fan, ...structuredScan.customTunes.fan };
    disabledDtcs = Array.from(
      new Set([...(bodyIntegrityValid ? atcal.disabledDtcs : []), ...structuredScan.disabledDtcs])
    ).slice(0, 250);
    source = bodyIntegrityValid ? 'atcal1' : 'atcal1_tampered';
  } else if (atcal) {
    activeSolutions = [...atcal.activeSolutions];
    customTunes = structuredClone(atcal.customTunes);
    disabledDtcs = [...atcal.disabledDtcs];
    if (diffResult.detectedOemDtcs.length > 0 && !bodyIntegrityValid) {
      disabledDtcs = Array.from(new Set([...disabledDtcs, ...diffResult.detectedOemDtcs])).slice(0, 250);
    }
    if (diffResult.detectedOemSolutions.length > 0 && !bodyIntegrityValid) {
      activeSolutions = Array.from(new Set([...activeSolutions, ...diffResult.detectedOemSolutions]));
    }
    source = bodyIntegrityValid ? 'atcal1' : 'atcal1_tampered';
  } else if (structuredScan) {
    activeSolutions = structuredScan.activeSolutions;
    customTunes = structuredScan.customTunes;
    disabledDtcs = structuredScan.disabledDtcs;
    if (hasCalibrationModifications(activeSolutions, customTunes, disabledDtcs)) {
      source = 'structured';
    }
  } else if (diffResult.diffByteCount > 0) {
    activeSolutions = diffResult.detectedOemSolutions;
    disabledDtcs = diffResult.detectedOemDtcs;
    source = 'baseline_diff';
  }

  const hasMods =
    hasCalibrationModifications(activeSolutions, customTunes, disabledDtcs) ||
    Boolean(atcal?.isModifiedFlag) ||
    diffResult.diffByteCount > 0;

  // 6) Final strict checksum verification status — never claim CHECKSUM VALID unless mathematically verified
  let checksumStatus: 'correct' | 'incorrect' = 'incorrect';
  let checksumSupportStatus: 'valid' | 'invalid' | 'unsupported' = 'unsupported';

  if (romRegions.length > 0) {
    const valid = Boolean(nativeChecksumValid) && (!atcal || (atcal.checksumFlagValid && bodyIntegrityValid));
    checksumStatus = valid ? 'correct' : 'incorrect';
    checksumSupportStatus = valid ? 'valid' : 'invalid';
  } else if (nativeChecksumValid !== null) {
    const valid = nativeChecksumValid && (!atcal || (atcal.checksumFlagValid && bodyIntegrityValid));
    checksumStatus = valid ? 'correct' : 'incorrect';
    checksumSupportStatus = valid ? 'valid' : 'invalid';
  } else {
    // External raw OEM binary without a verified native checksum algorithm
    checksumSupportStatus = 'unsupported';
    checksumStatus = 'incorrect';
  }

  const checksumBlocks =
    romChecksumBlocks.length > 0
      ? romChecksumBlocks
      : buildBaselineBlocksFallback(ecu, bytes).map((b) => ({
          ...b,
          status:
            checksumSupportStatus === 'valid'
              ? ('ok' as const)
              : ('bad' as const),
        }));

  // 7) Human-readable analysis summary
  const summaryParts: string[] = [];
  if (!hasMods) {
    summaryParts.push('Original Stock Binary');
  } else {
    if (customTunes.stage.enabled && customTunes.stage.level !== 'off') {
      summaryParts.push(customTunes.stage.level.replace('_', '+').toUpperCase());
    }
    if (activeSolutions.length > 0) {
      summaryParts.push(
        `${activeSolutions.slice(0, 4).map((s) => s.toUpperCase()).join(', ')} OFF`
      );
    }
    if (disabledDtcs.length > 0) {
      summaryParts.push(
        disabledDtcs.length <= 3
          ? `DTC ${disabledDtcs.join(', ')} OFF`
          : `${disabledDtcs.length} DTCs OFF`
      );
    }
    if (summaryParts.length === 0 && diffResult.diffByteCount > 0) {
      summaryParts.push(`${diffResult.diffByteCount.toLocaleString()} bytes modified vs stock`);
    }
  }
  summaryParts.push(
    checksumSupportStatus === 'valid'
      ? 'Checksum VALID'
      : checksumSupportStatus === 'invalid'
        ? 'Checksum INVALID'
        : 'Checksum UNSUPPORTED'
  );

  return {
    isModified: hasMods,
    hasCalibrationRecord: Boolean(atcal),
    calibrationRecordValid: Boolean(atcal?.recordValid),
    bodyIntegrityValid,
    nativeChecksumValid,
    hasStructuredLayout: structuredLayout.detected,
    activeSolutions,
    customTunes,
    disabledDtcs,
    checksumStatus,
    checksumSupportStatus,
    checksumBlocks,
    romRegions,
    diffByteCount: diffResult.diffByteCount,
    realDiffRows: diffResult.realDiffRows,
    originalRomCrc32: atcal?.originalRomCrc32 ?? null,
    atcalOffset: atcal?.offset ?? null,
    atcalSlotSize: atcal?.slotSize ?? null,
    source,
    analysisSummary: summaryParts.join(' · '),
  };
}
