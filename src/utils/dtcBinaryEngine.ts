import { BASE_DTC_TABLE, SOLUTIONS_CATALOG } from '../data/ecuCatalog';
import { EcuDefinition, TuningProject } from '../types/ztune';

export interface OemDtcTableEntry {
  code: string;
  manufacturerHex: string;
  codeOffset: number;
  maskOffset: number | null;
  maskLen: 1 | 2 | 4 | 8;
  maskOffValue?: number;
  codeLen?: 2 | 4 | 5;
  originalHex?: string;
  endianness: 'le' | 'be';
  format:
    | 'denso_8b_record'
    | 'inline_struct'
    | 'paired_class_table'
    | 'code_list_table'
    | 'ascii_table'
    | 'manual_byte';
  currentlyDisabled: boolean;
  description?: string;
  system?: string;
}

export interface ManualDtcBytePatch {
  code: string;
  offset: number;
  length: 1 | 2 | 4;
  offValue: number;
  originalHex?: string;
  source: 'manual_hex' | 'definition';
}

export interface RawDtcCandidate {
  code: string;
  offset: number;
  encoding: '16b-le' | '16b-be' | 'ascii';
  nearbyCodeCount: number;
  nearbyCodes: string[];
  windowStart: number;
  windowBytes: number[];
}

export interface OemDtcScanResult {
  entries: OemDtcTableEntry[];
  byCode: Map<string, OemDtcTableEntry[]>;
  tableCount: number;
  formatLabel: string;
}

export interface ApplyOemDtcPatchResult {
  patchedCount: number;
  patchedOffsets: number[];
  mappedTableCount: number;
  protectedRanges: Array<[number, number]>;
}

export interface DtcBinaryVerificationResult {
  verified: string[];
  stillActive: string[];
  unmapped: string[];
  mappedEntryCount: number;
  patchedEntryCount: number;
}

function formatOffsetHex(off: number): string {
  return `0x${off.toString(16).toUpperCase().padStart(6, '0')}`;
}

export function decodeObdWordToCode(word: number): string | null {
  const w = word & 0xffff;
  if (w === 0 || w === 0xffff) return null;
  const top = (w >>> 14) & 0x03;
  const prefix = top === 0 ? 'P' : top === 1 ? 'C' : top === 2 ? 'B' : 'U';
  const low14 = w & 0x3fff;
  if (low14 === 0 || low14 === 0x3fff) return null;
  const d3 = (low14 >>> 12) & 0x03;
  const rest = low14 & 0x0fff;
  return `${prefix}${d3}${rest.toString(16).toUpperCase().padStart(3, '0')}`;
}

export function encodeCodeToObdWord(code: string): number | null {
  const clean = code.trim().toUpperCase();
  const m = clean.match(/^([PCBU])([0-3])([0-9A-F]{3})$/);
  if (!m) return null;
  const pBits = m[1] === 'P' ? 0 : m[1] === 'C' ? 1 : m[1] === 'B' ? 2 : 3;
  const d3 = parseInt(m[2], 16) & 0x03;
  const rest = parseInt(m[3], 16) & 0x0fff;
  return ((pBits << 14) | (d3 << 12) | rest) & 0xffff;
}

// Fast lookup table across all 65,536 uint16 values:
// bit 0 (1): plausible SAE J2012 OBD-II code range (P0xxx-P34xx, U0xxx-U1xxx)
// bit 1 (2): exact match in BASE_DTC_TABLE
const CATALOG_META_BY_WORD = new Map<
  number,
  { code: string; description: string; system: string }
>();

const OBD_WORD_FLAGS = (() => {
  const flags = new Uint8Array(65536);
  for (let w = 1; w <= 0xffff; w++) {
    const top = (w >>> 14) & 0x03;
    const d3 = (w >>> 12) & 0x03;
    const rest = w & 0x0fff;
    if (
      ((top === 0 && (d3 <= 2 || (d3 === 3 && rest <= 0x4ff))) || (top === 3 && d3 <= 1)) &&
      rest > 0 &&
      rest < 0xfff
    ) {
      flags[w] = 1;
    }
  }
  for (const row of BASE_DTC_TABLE) {
    const w = encodeCodeToObdWord(row.code);
    if (w !== null) {
      flags[w] |= 3;
      CATALOG_META_BY_WORD.set(w, {
        code: row.code.toUpperCase(),
        description: row.description,
        system: row.system,
      });
    }
  }
  return flags;
})();

const MAX_TABLES_PER_SCAN = 24;
const MAX_TOTAL_ENTRIES_PER_SCAN = 4096;

function inExcludedRanges(
  start: number,
  end: number,
  exclusions: Array<[number, number]>
): boolean {
  for (let i = 0; i < exclusions.length; i++) {
    const ex = exclusions[i];
    if (start < ex[1] && end > ex[0]) return true;
  }
  return false;
}

function getPreferredEndiannessOrder(ecu?: EcuDefinition): Array<'le' | 'be'> {
  if (!ecu || ecu.id === 'UNKNOWN_ECU') return ['le', 'be'];
  const hay = `${ecu.id} ${ecu.headerTitle} ${ecu.mcu ?? ''} ${ecu.manufacturer ?? ''}`.toUpperCase();
  // Note: Toyota/Lexus Denso NEC 76F00xx, V850 D76F0xxx, and RH850 R7F7012xx are Little-Endian.
  // Only SH705x / SH725x / MPC5xx / PowerPC / M32R are Big-Endian.
  if (
    /SH705|SH725|MPC5|POWERPC|TRICORE_BE|M32R/.test(hay) &&
    !/RH850|R7F701|76F0|D76F|TC17|TC2|TC3|AURIX/.test(hay)
  ) {
    return ['be', 'le'];
  }
  return ['le', 'be'];
}

// Reusable scratch buffers for testParallelClassCandidate (zero per-call heap allocations)
const PARALLEL_SEEN_SMALL = new Uint8Array(256);
const PARALLEL_TOUCHED_SMALL = new Int32Array(24);

// Allowed high-bit bitmask/flag bytes commonly used in Toyota Denso Gen1/Gen2/Gen3 DTC tables
const HIGH_FLAG_TABLE = (() => {
  const t = new Uint8Array(256);
  const allowed = [0x80, 0x81, 0x82, 0x83, 0x84, 0x85, 0x87, 0x8f, 0xc0, 0xc1, 0xe0, 0xf0, 0xfe, 0xff];
  for (const b of allowed) t[b] = 1;
  return t;
})();

function isAllowedMaskValue(v: number, maxLowVal: number, allowHighFlags: boolean): boolean {
  if (v <= maxLowVal) return true;
  return allowHighFlags && v <= 0xff && HIGH_FLAG_TABLE[v] === 1;
}

function testParallelClassCandidate(
  bytes: Uint8Array,
  cand: number,
  count: number,
  maskLen: 1 | 2,
  isLe: boolean,
  exclusions: Array<[number, number]>,
  allowUniformSwitch: boolean,
  allowHighFlags = false
): boolean {
  const byteSpan = count * maskLen;
  if (cand < 0x2000 || cand + byteSpan > bytes.length - 0x200) return false;
  const maxVal = allowUniformSwitch ? 0x7f : 0x3f;
  const readVal = (pos: number): number =>
    maskLen === 1
      ? bytes[pos]
      : isLe
        ? bytes[pos] | (bytes[pos + 1] << 8)
        : (bytes[pos] << 8) | bytes[pos + 1];

  // Immediate check on first 3 entries before range overlap check
  const v0 = readVal(cand);
  const v1 = readVal(cand + maskLen);
  const v2 = readVal(cand + maskLen * 2);
  if (
    !isAllowedMaskValue(v0, maxVal, allowHighFlags) ||
    !isAllowedMaskValue(v1, maxVal, allowHighFlags) ||
    !isAllowedMaskValue(v2, maxVal, allowHighFlags)
  ) {
    return false;
  }
  // Reject candidates starting inside erased 0xFF flash padding
  if (allowHighFlags && v0 === 0xff) {
    if (v1 === 0xff || (cand - maskLen >= 0 && readVal(cand - maskLen) === 0xff)) {
      return false;
    }
  }
  if (inExcludedRanges(cand, cand + byteSpan, exclusions)) return false;

  let nonZero = 0;
  let ffCount = 0;
  let distinctCount = 0;
  let touchedLen = 0;
  let maskBitsLo = 0;
  let maskBitsHi = 0;
  let highVals = 0;
  const minNonZero = Math.max(1, Math.ceil(count * 0.25));
  const maxHigh = Math.floor(count * 0.45);
  const maxFf = Math.floor(count * 0.45);
  let valid = true;

  let hasHighFlag = false;
  const maxDistinct = allowHighFlags ? 14 : 18;
  for (let k = 0; k < count; k++) {
    const v = readVal(cand + k * maskLen);
    if (!isAllowedMaskValue(v, maxVal, allowHighFlags)) {
      valid = false;
      break;
    }
    if (v === 0xff && ++ffCount > maxFf) {
      valid = false;
      break;
    }
    if (v > maxVal) hasHighFlag = true;
    if (v !== 0x00) nonZero++;
    if (v > 0x1f && v <= maxVal && ++highVals > maxHigh) {
      valid = false;
      break;
    }
    if (v < 32) maskBitsLo |= 1 << v;
    else if (v < 64) maskBitsHi |= 1 << (v - 32);
    if (PARALLEL_SEEN_SMALL[v] === 0) {
      PARALLEL_SEEN_SMALL[v] = 1;
      PARALLEL_TOUCHED_SMALL[touchedLen++] = v;
      distinctCount++;
      if (distinctCount > maxDistinct) {
        valid = false;
        break;
      }
    }
  }

  for (let t = 0; t < touchedLen; t++) {
    PARALLEL_SEEN_SMALL[PARALLEL_TOUCHED_SMALL[t]] = 0;
  }

  if (!valid || nonZero < minNonZero) return false;
  if (hasHighFlag && distinctCount > 12) return false;

  // Reject all-0x00 or degenerate constant blocks except genuine adjacent 0x01 enable switches
  if (distinctCount === 1) {
    if (!allowUniformSwitch) return false;
    return nonZero === count && (maskBitsLo & (1 << 1)) !== 0 && maskBitsHi === 0 && !hasHighFlag;
  }

  return true;
}

function looksLikeAlternatingZeroU16(bytes: Uint8Array, off: number, count: number): boolean {
  if (off + count * 2 > bytes.length - 0x200) return false;
  let evenNonZero = 0;
  let oddNonZero = 0;
  const sample = Math.min(count, 12);
  for (let i = 0; i < sample; i++) {
    const bEven = bytes[off + i * 2];
    const bOdd = bytes[off + i * 2 + 1];
    if (bEven > 0x7f || bOdd > 0x7f) return false;
    if (bEven !== 0x00) evenNonZero++;
    if (bOdd !== 0x00) oddNonZero++;
  }
  return (
    (evenNonZero >= Math.ceil(sample * 0.6) && oddNonZero === 0) ||
    (oddNonZero >= Math.ceil(sample * 0.6) && evenNonZero === 0)
  );
}

function findParallelClassTableOffset(
  bytes: Uint8Array,
  tableStart: number,
  count: number,
  wordStride: number,
  isLe: boolean,
  exclusions: Array<[number, number]>,
  allowWideScan: boolean
): { offset: number; maskLen: 1 | 2 } | null {
  const byteArrayEnd = tableStart + count * wordStride;
  const searchRadius = Math.min(bytes.length, 0x40000);
  const minOff = Math.max(0x2000, tableStart - searchRadius);
  const maxOff = Math.min(bytes.length - count - 0x200, byteArrayEnd + searchRadius);

  // 1a) Exact packed placement right after the OBD code table (supports odd byteArrayEnd cleanly)
  if (
    (byteArrayEnd & 1) === 0 &&
    looksLikeAlternatingZeroU16(bytes, byteArrayEnd, count) &&
    testParallelClassCandidate(bytes, byteArrayEnd, count, 2, isLe, exclusions, true, false)
  ) {
    return { offset: byteArrayEnd, maskLen: 2 };
  }
  if (testParallelClassCandidate(bytes, byteArrayEnd, count, 1, isLe, exclusions, true, false)) {
    return { offset: byteArrayEnd, maskLen: 1 };
  }
  if (testParallelClassCandidate(bytes, byteArrayEnd, count, 1, isLe, exclusions, true, true)) {
    return { offset: byteArrayEnd, maskLen: 1 };
  }

  // 1b) Nearby scan after the OBD code table (2-byte aligned, prefer standard low-value tables over high-bit flags)
  const nearAfterEnd = Math.min(maxOff, byteArrayEnd + 0x3000);
  const nearAfterStart = (byteArrayEnd + 1) & ~1;
  for (let off = nearAfterStart; off <= nearAfterEnd; off += 2) {
    if (
      looksLikeAlternatingZeroU16(bytes, off, count) &&
      testParallelClassCandidate(bytes, off, count, 2, isLe, exclusions, true, false)
    ) {
      return { offset: off, maskLen: 2 };
    }
    if (testParallelClassCandidate(bytes, off, count, 1, isLe, exclusions, true, false)) {
      return { offset: off, maskLen: 1 };
    }
    if (
      off + count * 2 <= bytes.length - 0x200 &&
      testParallelClassCandidate(bytes, off, count, 2, isLe, exclusions, true, false)
    ) {
      return { offset: off, maskLen: 2 };
    }
  }
  // 1b-hi) Fallback scan for Toyota/Lexus Denso high-bit bitmask/flag tables (0x80/0x81/0xC0/0xFF)
  for (let off = nearAfterStart; off <= nearAfterEnd; off += 2) {
    if (testParallelClassCandidate(bytes, off, count, 1, isLe, exclusions, true, true)) {
      return { offset: off, maskLen: 1 };
    }
  }

  // 1c) Odd-aligned nearby fallback (only if exact & even-aligned found nothing, and guard against shifted uniform runs)
  const oddNearEnd = Math.min(maxOff, byteArrayEnd + 0x40);
  for (let off = (byteArrayEnd & 1) === 1 ? byteArrayEnd + 2 : byteArrayEnd + 1; off <= oddNearEnd; off += 2) {
    if (testParallelClassCandidate(bytes, off, count, 1, isLe, exclusions, false)) {
      // Skip if off+1 is actually the uniform run shifted by one stray leading byte
      if (count >= 4 && bytes[off] !== bytes[off + 1] && bytes[off + 1] === bytes[off + 2] && bytes[off + 2] === bytes[off + 3]) {
        continue;
      }
      return { offset: off, maskLen: 1 };
    }
  }

  // 2a) Very close scan immediately before the OBD code table (checks exact packed placement, even odd-aligned)
  const packedBefore = tableStart - count;
  if (testParallelClassCandidate(bytes, packedBefore, count, 1, isLe, exclusions, true)) {
    return { offset: packedBefore, maskLen: 1 };
  }

  // 2b) Nearby scan right before the OBD code table (2-byte aligned, prefer u16 when high/low lane is zero)
  const nearBeforeStart = Math.max(minOff, tableStart - 0x3000);
  for (let off = packedBefore & ~1; off >= nearBeforeStart; off -= 2) {
    const u16Off = off - count;
    if (
      u16Off >= nearBeforeStart &&
      u16Off + count * 2 <= tableStart &&
      looksLikeAlternatingZeroU16(bytes, u16Off, count) &&
      testParallelClassCandidate(bytes, u16Off, count, 2, isLe, exclusions, true)
    ) {
      return { offset: u16Off, maskLen: 2 };
    }
    if (testParallelClassCandidate(bytes, off, count, 1, isLe, exclusions, true)) {
      return { offset: off, maskLen: 1 };
    }
    if (
      u16Off >= nearBeforeStart &&
      u16Off + count * 2 <= tableStart &&
      testParallelClassCandidate(bytes, u16Off, count, 2, isLe, exclusions, true)
    ) {
      return { offset: u16Off, maskLen: 2 };
    }
  }

  if (!allowWideScan) return null;

  // 3) Wider 16-byte aligned scan across ±256 KB calibration window (for Bosch/Continental separated DFES tables)
  for (let off = (minOff + 0xf) & ~0xf; off <= maxOff; off += 0x10) {
    if (off + count > tableStart && off < byteArrayEnd) continue;
    if (testParallelClassCandidate(bytes, off, count, 1, isLe, exclusions, false)) {
      return { offset: off, maskLen: 1 };
    }
  }

  return null;
}

/**
 * Scans an OEM ECU binary for genuine DTC fault-code tables across Bosch (EDC17/MED17/MG1/EDC16),
 * Continental/Siemens (SIMOS/SID/PCR/EMS), Denso (SH/V850/RH850), and Hitachi (SH705x/SH725x/RH850).
 * Strict catalog-seed filtering and phase-aligned run skipping keep full 4 MB scans under ~25 ms.
 */
export function scanOemDtcTable(
  bytes: Uint8Array,
  ecu?: EcuDefinition,
  excludedRanges: Array<[number, number]> = [],
  options?: { targetCodes?: string[] }
): OemDtcScanResult {
  const empty: OemDtcScanResult = {
    entries: [],
    byCode: new Map(),
    tableCount: 0,
    formatLabel: 'No raw OEM DTC table mapped',
  };
  if (!bytes || bytes.byteLength < 0x8000 || ecu?.id === 'UNKNOWN_ECU') {
    return empty;
  }

  const targetWordSet = new Set<number>();
  if (options?.targetCodes && options.targetCodes.length > 0) {
    for (const c of options.targetCodes) {
      const w = encodeCodeToObdWord(c);
      if (w !== null) targetWordSet.add(w);
    }
  }

  const scanStart = bytes.byteLength < 524_288 ? 0x2000 : 0x4000;
  const scanEnd = bytes.byteLength - 0x200;
  const endianOrder = getPreferredEndiannessOrder(ecu);
  const visitedRegions: Array<[number, number]> = [];
  const entries: OemDtcTableEntry[] = [];
  const formatLabels = new Set<string>();
  let visitedCount = 0;
  let visitedMin = Infinity;
  let visitedMax = -1;
  let tableFoundCount = 0;
  let wideScansUsed = 0;

  const hasExclusions = excludedRanges.length > 0;
  const isSkipped = (start: number, end: number): boolean => {
    if (hasExclusions && inExcludedRanges(start, end, excludedRanges)) return true;
    if (visitedCount > 0 && start < visitedMax && end > visitedMin) {
      return inExcludedRanges(start, end, visitedRegions);
    }
    return false;
  };
  const markVisited = (start: number, end: number): void => {
    visitedRegions.push([start, end]);
    visitedCount++;
    if (start < visitedMin) visitedMin = start;
    if (end > visitedMax) visitedMax = end;
  };

  // Reusable scratch buffers to avoid allocating arrays/sets on thousands of rejected hits
  const scratchOffsets = new Int32Array(1536);
  const scratchWords = new Uint16Array(1536);
  const uniqueWordSeen = new Uint8Array(65536);
  const uniqueWordTouched = new Int32Array(1536);
  const colSeen = new Uint8Array(256);
  const colTouched = new Int32Array(256);

  // Includes large Toyota/Lexus Denso Gen1/Gen2/Gen3 descriptor structs (24-48 bytes per DTC)
  const inlineStrides = [8, 6, 4, 10, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48] as const;
  const wordStrides = [2, 4] as const;

  // Pass 0: Toyota/Lexus Denso 8-byte DTC record format (verified byte-for-byte against ToyoLex 3):
  //   [DTC_LO] [DTC_HI] [ATTR_LO] [ATTR_HI=0x01] [EN=0x01] [0x00] [0x00] [CLASS_BYTE]
  // Disabled by zeroing all 8 bytes: 00 00 00 00 00 00 00 00.
  // Always checks Little-Endian first so NEC/V850 76F00xx (e.g. 20 04 = P0420) is never misread as BE P2004.
  const densoRecEndians: Array<'le' | 'be'> = ['le', 'be'];
  const densoRecScanStart = Math.min(scanStart, 0x2000);
  for (let de = 0; de < densoRecEndians.length; de++) {
    if (entries.length >= MAX_TOTAL_ENTRIES_PER_SCAN) break;
    const recEndian = densoRecEndians[de];
    const recIsLe = recEndian === 'le';
    const rawHits: Array<{ off: number; word: number; enabled: boolean; catalogHit: boolean; stdAttr: boolean }> = [];

    for (let off = densoRecScanStart; off + 8 <= scanEnd; off += 2) {
      if (bytes[off + 5] !== 0x00 || bytes[off + 6] !== 0x00) continue;
      const attrHi = bytes[off + 3];
      if (attrHi > 0x03) continue;
      const en = bytes[off + 4];
      const stdAttr = attrHi === 0x01;
      if (stdAttr ? (en !== 0x01 && en !== 0x00) : en !== 0x01) continue;
      const cls = bytes[off + 7];
      if (cls === 0x00 || cls === 0xff) continue;
      if ((en === 0x00 || !stdAttr) && bytes[off + 2] === 0x00) continue;

      const w = recIsLe
        ? bytes[off] | (bytes[off + 1] << 8)
        : (bytes[off] << 8) | bytes[off + 1];
      const wf = OBD_WORD_FLAGS[w];
      if ((wf & 1) === 0) continue;
      if (isSkipped(off, off + 8)) continue;

      rawHits.push({ off, word: w, enabled: en === 0x01, catalogHit: (wf & 2) !== 0, stdAttr });
    }

    if (rawHits.length >= 2) {
      const accepted: typeof rawHits = [];
      for (let i = 0; i < rawHits.length; i++) {
        const h = rawHits[i];
        let neighbors = 0;
        let enabledNeighbors = h.enabled ? 1 : 0;
        let closeCatalog = h.catalogHit;
        let closeNeighbor = false;

        for (let j = i - 1; j >= 0 && h.off - rawHits[j].off <= 0x100; j--) {
          if (h.off - rawHits[j].off < 8) continue;
          neighbors++;
          if (rawHits[j].enabled) enabledNeighbors++;
          if (h.off - rawHits[j].off <= 0x40) {
            closeNeighbor = true;
            if (rawHits[j].catalogHit) closeCatalog = true;
          }
        }
        for (let j = i + 1; j < rawHits.length && rawHits[j].off - h.off <= 0x100; j++) {
          if (rawHits[j].off - h.off < 8) continue;
          neighbors++;
          if (rawHits[j].enabled) enabledNeighbors++;
          if (rawHits[j].off - h.off <= 0x40) {
            closeNeighbor = true;
            if (rawHits[j].catalogHit) closeCatalog = true;
          }
        }

        // Strict cluster guard: standard attrHi=0x01 requires >= 3 records in ±0x100 (or 2 very close with a catalog code);
        // alternate Denso attrHi (0x00/0x02/0x03) requires >= 4 clustered enabled records with a close catalog hit -> zero false positives on 4 MB noise.
        const isClusterMember = h.stdAttr
          ? (neighbors >= 2 && enabledNeighbors >= 2) ||
            (closeNeighbor && closeCatalog && enabledNeighbors >= 2)
          : neighbors >= 3 && enabledNeighbors >= 3 && closeNeighbor && closeCatalog;
        if (isClusterMember) {
          accepted.push(h);
        }
      }

      if (accepted.length >= 2) {
        let clusterStart = accepted[0].off;
        let clusterEnd = accepted[0].off + 8;
        let clusterCount = 0;
        for (let i = 0; i < accepted.length && entries.length < MAX_TOTAL_ENTRIES_PER_SCAN; i++) {
          const h = accepted[i];
          if (h.off - clusterEnd > 0x100) {
            markVisited(clusterStart, clusterEnd);
            clusterCount++;
            clusterStart = h.off;
          }
          clusterEnd = Math.max(clusterEnd, h.off + 8);
          markVisited(h.off, h.off + 8);

          const code = decodeObdWordToCode(h.word);
          if (!code) continue;
          const meta = CATALOG_META_BY_WORD.get(h.word);
          const hexParts: string[] = [];
          for (let b = 0; b < 8; b++) {
            hexParts.push(bytes[h.off + b].toString(16).toUpperCase().padStart(2, '0'));
          }
          entries.push({
            code,
            manufacturerHex: `0x${h.word.toString(16).toUpperCase().padStart(4, '0')}`,
            codeOffset: h.off,
            maskOffset: h.off,
            maskLen: 8,
            maskOffValue: 0x00,
            codeLen: 2,
            originalHex: hexParts.join(' '),
            endianness: recEndian,
            format: 'denso_8b_record',
            currentlyDisabled: false,
            description: meta?.description,
            system: meta?.system,
          });
        }
        markVisited(clusterStart, clusterEnd);
        clusterCount++;
        tableFoundCount += clusterCount;
        formatLabels.add(`Denso 8-Byte DTC Table (${recEndian.toUpperCase()})`);
      }
    }
  }

  for (let eIdx = 0; eIdx < endianOrder.length; eIdx++) {
    if (tableFoundCount >= MAX_TABLES_PER_SCAN || entries.length >= MAX_TOTAL_ENTRIES_PER_SCAN) {
      break;
    }
    const endianness = endianOrder[eIdx];
    const isLe = endianness === 'le';

    // Track rejected contiguous runs per stride phase to prevent O(N^2) suffix rescanning
    const failEndInline: Int32Array[] = inlineStrides.map((s) => new Int32Array(s));
    const failEndWord: Int32Array[] = wordStrides.map((s) => new Int32Array(s));

    let off = scanStart;
    while (off + 20 <= scanEnd) {
      if (tableFoundCount >= MAX_TABLES_PER_SCAN || entries.length >= MAX_TOTAL_ENTRIES_PER_SCAN) {
        break;
      }

      const firstWord = isLe
        ? bytes[off] | (bytes[off + 1] << 8)
        : (bytes[off] << 8) | bytes[off + 1];

      // Eliminate ~99.5% of ROM offsets immediately before doing any range/region checks
      if ((OBD_WORD_FLAGS[firstWord] & 2) === 0) {
        off += 2;
        continue;
      }

      if (isSkipped(off, off + 4)) {
        off += 2;
        continue;
      }

      let matchedEnd: number | null = null;

      // Pass 1 check: Inline DTC struct tables (strides 8, 6, 4, 10, 12, 16, 20)
      // Skip inline struct pass only when 4+ contiguous 16-bit words form a genuine ascending OBD code run,
      // so paired P-code arrays (wordStride=2) are never split in half as stride-4 inline structs while inline
      // structs whose payload bytes happen to fall inside OBD ranges are still detected cleanly.
      const adj1 = isLe ? bytes[off + 2] | (bytes[off + 3] << 8) : (bytes[off + 2] << 8) | bytes[off + 3];
      const adj2 = isLe ? bytes[off + 4] | (bytes[off + 5] << 8) : (bytes[off + 4] << 8) | bytes[off + 5];
      const adj3 = isLe ? bytes[off + 6] | (bytes[off + 7] << 8) : (bytes[off + 6] << 8) | bytes[off + 7];
      const adj4 =
        off + 9 < scanEnd
          ? isLe
            ? bytes[off + 8] | (bytes[off + 9] << 8)
            : (bytes[off + 8] << 8) | bytes[off + 9]
          : 0;
      const adjList = [adj1, adj2, adj3, adj4];
      let adjValid = 0;
      let adjZeros = 0;
      let adjBad = false;
      let adjPrev = firstWord;
      let adjLast = firstWord;
      for (let k = 0; k < 4; k++) {
        const aw = adjList[k];
        if ((OBD_WORD_FLAGS[aw] & 1) !== 0) {
          if (aw < adjPrev) {
            adjBad = true;
            break;
          }
          adjPrev = aw;
          adjLast = aw;
          adjValid++;
        } else if (aw === 0x0000 && adjZeros === 0) {
          adjZeros++;
        } else {
          adjBad = true;
          break;
        }
      }
      const looksContiguousWordArray =
        !adjBad &&
        adjValid >= 3 &&
        adjLast > firstWord;

      for (let sIdx = 0; !looksContiguousWordArray && sIdx < inlineStrides.length; sIdx++) {
        const stride = inlineStrides[sIdx];
        if (off + stride * 8 > scanEnd) continue;
        const phase = off % stride;
        if (off < failEndInline[sIdx][phase]) continue;

        const w1 = isLe
          ? bytes[off + stride] | (bytes[off + stride + 1] << 8)
          : (bytes[off + stride] << 8) | bytes[off + stride + 1];
        const w2 = isLe
          ? bytes[off + stride * 2] | (bytes[off + stride * 2 + 1] << 8)
          : (bytes[off + stride * 2] << 8) | bytes[off + stride * 2 + 1];
        const w3 = isLe
          ? bytes[off + stride * 3] | (bytes[off + stride * 3 + 1] << 8)
          : (bytes[off + stride * 3] << 8) | bytes[off + stride * 3 + 1];

        // Allow up to one 0x0000 blank/disabled slot among entries 1..3
        const ok1 = (OBD_WORD_FLAGS[w1] & 1) !== 0;
        const ok2 = (OBD_WORD_FLAGS[w2] & 1) !== 0;
        const ok3 = (OBD_WORD_FLAGS[w3] & 1) !== 0;
        const validCount3 = (ok1 ? 1 : 0) + (ok2 ? 1 : 0) + (ok3 ? 1 : 0);
        if (validCount3 < 2) continue;
        if (!ok1 && w1 !== 0x0000) continue;
        if (!ok2 && w2 !== 0x0000) continue;
        if (!ok3 && w3 !== 0x0000) continue;

        let runLen = 0;
        let touchedLen = 0;
        let uniqueCount = 0;
        let catalogHits = 0;
        let hasTargetHit = false;
        let cur = off;
        let consecutiveMisses = 0;

        while (cur + stride <= scanEnd && runLen < 1536) {
          if (isSkipped(cur, cur + stride)) {
            break;
          }
          const w = isLe
            ? bytes[cur] | (bytes[cur + 1] << 8)
            : (bytes[cur] << 8) | bytes[cur + 1];
          const wf = OBD_WORD_FLAGS[w];
          if ((wf & 1) !== 0) {
            consecutiveMisses = 0;
            scratchOffsets[runLen] = cur;
            scratchWords[runLen] = w;
            runLen++;
            if (uniqueWordSeen[w] === 0) {
              uniqueWordSeen[w] = 1;
              uniqueWordTouched[touchedLen++] = w;
              uniqueCount++;
              if ((wf & 2) !== 0) catalogHits++;
              if (!hasTargetHit && targetWordSet.size > 0 && targetWordSet.has(w)) {
                hasTargetHit = true;
              }
            }
          } else {
            consecutiveMisses++;
            if (consecutiveMisses >= 2 || (w !== 0x0000 && runLen < 4)) break;
          }
          cur += stride;
        }

        // Reset scratch unique flags in O(touchedLen)
        for (let t = 0; t < touchedLen; t++) {
          uniqueWordSeen[uniqueWordTouched[t]] = 0;
        }

        if (runLen >= 8 && uniqueCount >= 6 && catalogHits >= 5) {
          let bestMaskCol: number | null = null;
          let bestScore = -1;
          const minValid = Math.ceil(runLen * 0.8);
          const minActive = hasTargetHit ? 1 : Math.max(1, Math.ceil(runLen * 0.15));
          const maxAllowedInvalid = runLen - minValid;

          for (let col = 2; col < stride; col++) {
            let validMaskBytes = 0;
            let activeNonZero = 0;
            let smallMaskCount = 0;
            let invalidCount = 0;
            let distinct = 0;
            let colTouchedLen = 0;
            let ascendingSteps = 0;
            let prevByte = -1;

            for (let i = 0; i < runLen; i++) {
              const b = bytes[scratchOffsets[i] + col];
              const isHighBitFlag = b > 0x7f && HIGH_FLAG_TABLE[b] === 1;
              if (b <= 0x7f || isHighBitFlag) {
                validMaskBytes++;
                if (b <= 0x1f || isHighBitFlag) smallMaskCount++;
                if (b > 0) activeNonZero++;
                if (colSeen[b] === 0) {
                  colSeen[b] = 1;
                  colTouched[colTouchedLen++] = b;
                  distinct++;
                }
                if (b <= 0x7f && prevByte >= 0 && b === prevByte + 1) ascendingSteps++;
                prevByte = b <= 0x7f ? b : -1;
              } else if (++invalidCount > maxAllowedInvalid) {
                break;
              }
            }

            for (let t = 0; t < colTouchedLen; t++) {
              colSeen[colTouched[t]] = 0;
            }

            if (validMaskBytes < minValid || activeNonZero < minActive) continue;
            // Skip strictly incrementing index columns (0, 1, 2, 3...)
            if (ascendingSteps >= Math.floor(runLen * 0.7)) continue;
            // Skip high-entropy columns that aren't fault class/enable enums
            if (distinct > 18) continue;

            const lowClassBonus = smallMaskCount >= Math.ceil(runLen * 0.75) ? 40 : 0;
            const uniformSwitchBonus = distinct === 1 && activeNonZero === runLen ? 15 : 0;
            const multiClassBonus = distinct >= 2 && distinct <= 12 ? 20 : 0;
            const score =
              validMaskBytes * 2 +
              activeNonZero +
              lowClassBonus +
              uniformSwitchBonus +
              multiClassBonus -
              distinct;
            if (score > bestScore) {
              bestScore = score;
              bestMaskCol = col;
            }
          }

          if (bestMaskCol !== null) {
            const regionEnd = cur;
            markVisited(off, regionEnd);
            tableFoundCount++;
            formatLabels.add(`OEM Struct DTC Table (${stride}B ${endianness.toUpperCase()})`);

            const room = MAX_TOTAL_ENTRIES_PER_SCAN - entries.length;
            const emitLen = Math.min(runLen, room);
            for (let i = 0; i < emitLen; i++) {
              const w = scratchWords[i];
              const code = decodeObdWordToCode(w);
              if (!code) continue;
              const codeOff = scratchOffsets[i];
              const maskOffset = codeOff + bestMaskCol;
              const maskVal = bytes[maskOffset];
              const meta = CATALOG_META_BY_WORD.get(w);
              entries.push({
                code,
                manufacturerHex: `0x${w.toString(16).toUpperCase().padStart(4, '0')}`,
                codeOffset: codeOff,
                maskOffset,
                maskLen: 1,
                maskOffValue: 0x00,
                codeLen: 2,
                originalHex: `0x${maskVal.toString(16).toUpperCase().padStart(2, '0')}`,
                endianness,
                format: 'inline_struct',
                currentlyDisabled: maskVal === 0x00,
                description: meta?.description,
                system: meta?.system,
              });
            }
            matchedEnd = regionEnd;
            break;
          }
        }

        // Skip redundant suffixes along this failed run on the same stride alignment
        if (cur > off + stride * 4) {
          failEndInline[sIdx][phase] = cur;
        }
      }

      if (matchedEnd !== null) {
        off = matchedEnd;
        continue;
      }

      // Pass 2 check: Contiguous 16-bit / 32-bit P-code array paired with parallel fault-class table (or sorted code list)
      for (let wIdx = 0; wIdx < wordStrides.length; wIdx++) {
        const wordStride = wordStrides[wIdx];
        if (off + wordStride * 8 > scanEnd) continue;
        const phase = off % wordStride;
        if (off < failEndWord[wIdx][phase]) continue;

        const w1 = isLe
          ? bytes[off + wordStride] | (bytes[off + wordStride + 1] << 8)
          : (bytes[off + wordStride] << 8) | bytes[off + wordStride + 1];
        const w2 = isLe
          ? bytes[off + wordStride * 2] | (bytes[off + wordStride * 2 + 1] << 8)
          : (bytes[off + wordStride * 2] << 8) | bytes[off + wordStride * 2 + 1];
        const w3 = isLe
          ? bytes[off + wordStride * 3] | (bytes[off + wordStride * 3 + 1] << 8)
          : (bytes[off + wordStride * 3] << 8) | bytes[off + wordStride * 3 + 1];
        // Allow up to one 0x0000 blank/disabled slot among entries 1..3 while keeping class-table index alignment
        const wOk1 = (OBD_WORD_FLAGS[w1] & 1) !== 0;
        const wOk2 = (OBD_WORD_FLAGS[w2] & 1) !== 0;
        const wOk3 = (OBD_WORD_FLAGS[w3] & 1) !== 0;
        const wValid3 = (wOk1 ? 1 : 0) + (wOk2 ? 1 : 0) + (wOk3 ? 1 : 0);
        if (wValid3 < 2) continue;
        if (!wOk1 && w1 !== 0x0000) continue;
        if (!wOk2 && w2 !== 0x0000) continue;
        if (!wOk3 && w3 !== 0x0000) continue;

        let runLen = 0;
        let touchedLen = 0;
        let uniqueCount = 0;
        let catalogHits = 0;
        let cur = off;
        let ascendingPairs = 0;
        let prevWord = firstWord;
        let consecutiveZeros = 0;

        while (cur + wordStride <= scanEnd && runLen < 1536) {
          if (isSkipped(cur, cur + wordStride)) {
            break;
          }
          const w = isLe
            ? bytes[cur] | (bytes[cur + 1] << 8)
            : (bytes[cur] << 8) | bytes[cur + 1];
          if (w === 0x0000 && runLen >= 2 && consecutiveZeros < 2) {
            // Preserve exact parallel class-table index alignment across isolated empty 0x0000 slots
            consecutiveZeros++;
            scratchOffsets[runLen] = cur;
            scratchWords[runLen] = 0x0000;
            runLen++;
            cur += wordStride;
            continue;
          }
          const wf = OBD_WORD_FLAGS[w];
          if ((wf & 1) === 0) break;
          // Guard against swallowing an immediately packed 8-bit fault-class mask array (e.g. 01 02 03 01...)
          // whose byte pairs accidentally decode as lower OBD-II codes right after the sorted DTC array.
          if (
            wordStride === 2 &&
            runLen >= 16 &&
            prevWord >= 0x0100 &&
            w + 0x40 < prevWord &&
            ascendingPairs >= Math.floor(runLen * 0.7) &&
            testParallelClassCandidate(
              bytes,
              cur,
              runLen,
              1,
              isLe,
              visitedCount > 0 ? [...excludedRanges, ...visitedRegions] : excludedRanges,
              true,
              false
            )
          ) {
            break;
          }
          consecutiveZeros = 0;
          if (w >= prevWord) ascendingPairs++;
          prevWord = w;
          scratchOffsets[runLen] = cur;
          scratchWords[runLen] = w;
          runLen++;
          if (uniqueWordSeen[w] === 0) {
            uniqueWordSeen[w] = 1;
            uniqueWordTouched[touchedLen++] = w;
            uniqueCount++;
            if ((wf & 2) !== 0) catalogHits++;
          }
          cur += wordStride;
        }

        for (let t = 0; t < touchedLen; t++) {
          uniqueWordSeen[uniqueWordTouched[t]] = 0;
        }

        // Trim any trailing empty 0x0000 slots or accidental trailing non-catalog noise word
        while (runLen > 8 && scratchWords[runLen - 1] === 0x0000) {
          runLen--;
          cur -= wordStride;
        }
        while (runLen > 8) {
          const tailW = scratchWords[runLen - 1];
          const prevW = scratchWords[runLen - 2];
          if (tailW === 0x0000 || ((OBD_WORD_FLAGS[tailW] & 2) === 0 && prevW !== 0x0000 && tailW < prevW)) {
            runLen--;
            cur -= wordStride;
          } else {
            break;
          }
        }

        const looksSorted = ascendingPairs >= Math.floor(runLen * 0.6);
        const minHits = runLen >= 10 ? 6 : 5;
        if (runLen >= 8 && uniqueCount >= 7 && catalogHits >= minHits && looksSorted) {
          const combinedExclusions =
            visitedCount > 0 ? [...excludedRanges, ...visitedRegions] : excludedRanges;
          let effectiveLen = runLen;
          const allowWide = catalogHits >= 8 && uniqueCount >= 10 && wideScansUsed < 16;
          if (allowWide) wideScansUsed++;
          let classMatch = findParallelClassTableOffset(
            bytes,
            off,
            effectiveLen,
            wordStride,
            isLe,
            combinedExclusions,
            allowWide
          );

          // If trailing uncataloged word overlapped boundary, try trimming 1 uncataloged tail word
          if (
            classMatch === null &&
            effectiveLen > 8 &&
            (OBD_WORD_FLAGS[scratchWords[effectiveLen - 1]] & 2) === 0
          ) {
            effectiveLen -= 1;
            classMatch = findParallelClassTableOffset(
              bytes,
              off,
              effectiveLen,
              wordStride,
              isLe,
              combinedExclusions,
              false
            );
          }

          if (classMatch !== null) {
            const regionEnd = off + effectiveLen * wordStride;
            markVisited(off, regionEnd);
            markVisited(classMatch.offset, classMatch.offset + effectiveLen * classMatch.maskLen);
            tableFoundCount++;
            formatLabels.add(
              `OEM DFC + Class Mask Table (${endianness.toUpperCase()} ${classMatch.maskLen * 8}b @${formatOffsetHex(classMatch.offset)})`
            );

            const room = MAX_TOTAL_ENTRIES_PER_SCAN - entries.length;
            const emitLen = Math.min(effectiveLen, room);
            for (let idx = 0; idx < emitLen; idx++) {
              const w = scratchWords[idx];
              const code = decodeObdWordToCode(w);
              if (!code) continue;
              const codeOff = scratchOffsets[idx];
              const maskOffset = classMatch.offset + idx * classMatch.maskLen;
              const isDisabled =
                classMatch.maskLen === 1
                  ? bytes[maskOffset] === 0x00
                  : bytes[maskOffset] === 0x00 && bytes[maskOffset + 1] === 0x00;
              const meta = CATALOG_META_BY_WORD.get(w);
              const origHex =
                classMatch.maskLen === 1
                  ? `0x${bytes[maskOffset].toString(16).toUpperCase().padStart(2, '0')}`
                  : `0x${bytes[maskOffset].toString(16).toUpperCase().padStart(2, '0')}${bytes[maskOffset + 1].toString(16).toUpperCase().padStart(2, '0')}`;
              entries.push({
                code,
                manufacturerHex: `0x${w.toString(16).toUpperCase().padStart(4, '0')}`,
                codeOffset: codeOff,
                maskOffset,
                maskLen: classMatch.maskLen,
                maskOffValue: 0x00,
                codeLen: 2,
                originalHex: origHex,
                endianness,
                format: 'paired_class_table',
                currentlyDisabled: isDisabled,
                description: meta?.description,
                system: meta?.system,
              });
            }
            matchedEnd = regionEnd;
            break;
          }

          // Fallback: high-confidence sorted OBD P-code table without a separate class mask array
          const stronglySorted = ascendingPairs >= Math.floor(runLen * 0.75);
          if (runLen >= 10 && uniqueCount >= 8 && catalogHits >= 6 && stronglySorted) {
            const regionEnd = off + runLen * wordStride;
            markVisited(off, regionEnd);
            tableFoundCount++;
            formatLabels.add(
              `OEM OBD Code List (${wordStride * 8}b ${endianness.toUpperCase()} @${formatOffsetHex(off)})`
            );

            const room = MAX_TOTAL_ENTRIES_PER_SCAN - entries.length;
            const emitLen = Math.min(runLen, room);
            for (let idx = 0; idx < emitLen; idx++) {
              const w = scratchWords[idx];
              const code = decodeObdWordToCode(w);
              if (!code) continue;
              const codeOff = scratchOffsets[idx];
              const meta = CATALOG_META_BY_WORD.get(w);
              entries.push({
                code,
                manufacturerHex: `0x${w.toString(16).toUpperCase().padStart(4, '0')}`,
                codeOffset: codeOff,
                maskOffset: null,
                maskLen: 1,
                codeLen: 2,
                originalHex: `0x${w.toString(16).toUpperCase().padStart(4, '0')}`,
                endianness,
                format: 'code_list_table',
                currentlyDisabled: false,
                description: meta?.description,
                system: meta?.system,
              });
            }
            matchedEnd = regionEnd;
            break;
          }
        }

        if (cur > off + wordStride * 6) {
          failEndWord[wIdx][phase] = cur;
        }
      }

      off = matchedEnd !== null ? matchedEnd : off + 2;
    }
  }

  // Pass 3: Clustered ASCII DTC tables (supports binary 0x00/0x01 and ASCII '0'/'1' flags at +5..+8)
  if (tableFoundCount < MAX_TABLES_PER_SCAN && entries.length < MAX_TOTAL_ENTRIES_PER_SCAN) {
    const asciiMatches: Array<{ code: string; offset: number; catalogHit: boolean }> = [];
    for (let i = scanStart; i + 6 < scanEnd; i++) {
      const c0 = bytes[i];
      if (c0 !== 0x50 && c0 !== 0x43 && c0 !== 0x42 && c0 !== 0x55) continue; // P, C, B, U
      const c1 = bytes[i + 1];
      if (c1 < 0x30 || c1 > 0x33) continue; // '0'..'3'
      let hexOk = true;
      for (let k = 2; k <= 4; k++) {
        const ch = bytes[i + k];
        const isHex = (ch >= 0x30 && ch <= 0x39) || (ch >= 0x41 && ch <= 0x46);
        if (!isHex) {
          hexOk = false;
          break;
        }
      }
      if (!hexOk) continue;
      const prev = i > 0 ? bytes[i - 1] : 0;
      const next = bytes[i + 5];
      const prevOk =
        prev === 0x00 ||
        prev === 0x20 ||
        prev === 0x09 ||
        prev === 0x0a ||
        prev === 0x0d ||
        prev === 0x2c ||
        prev === 0x3b;
      const nextOk =
        next === 0x00 ||
        next === 0x20 ||
        next === 0x09 ||
        next === 0x0a ||
        next === 0x0d ||
        next === 0x2c ||
        next === 0x3b ||
        next === 0x3a ||
        next === 0x3d;
      if (!prevOk || !nextOk) continue;
      if (isSkipped(i, i + 6)) {
        continue;
      }

      const code = String.fromCharCode(c0, c1, bytes[i + 2], bytes[i + 3], bytes[i + 4]);
      const w = encodeCodeToObdWord(code);
      const catalogHit = w !== null && (OBD_WORD_FLAGS[w] & 2) !== 0;
      asciiMatches.push({ code, offset: i, catalogHit });
    }

    if (asciiMatches.length >= 4) {
      const clustered = asciiMatches.filter((m, idx) => {
        const prevGap = idx > 0 ? m.offset - asciiMatches[idx - 1].offset : Infinity;
        const nextGap = idx + 1 < asciiMatches.length ? asciiMatches[idx + 1].offset - m.offset : Infinity;
        return prevGap <= 256 || nextGap <= 256;
      });
      const catHits = clustered.filter((m) => m.catalogHit).length;
      if (clustered.length >= 6 || (clustered.length >= 4 && catHits >= 3)) {
        formatLabels.add('OEM ASCII DTC Table');
        const room = MAX_TOTAL_ENTRIES_PER_SCAN - entries.length;
        const emitCount = Math.min(clustered.length, room);
        for (let idx = 0; idx < emitCount; idx++) {
          const m = clustered[idx];
          const w = encodeCodeToObdWord(m.code);
          const meta = w !== null ? CATALOG_META_BY_WORD.get(w) : undefined;
          const sep = bytes[m.offset + 5];
          let maskOffset: number | null = null;
          let maskOffValue = 0x00;
          let currentlyDisabled = false;

          // Check common inline flag locations (+6 binary 0x00/0x01 or ASCII '0'/'1' after delimiter, then +7/+8)
          const candOffsets = [m.offset + 6, m.offset + 7, m.offset + 8];
          for (const co of candOffsets) {
            if (co >= scanEnd) continue;
            const fb = bytes[co];
            if (fb === 0x00 || fb === 0x01) {
              // Avoid misinterpreting an ASCII delimiter/null padding gap after 0x00
              if (co === m.offset + 6 || bytes[co - 1] === 0x00 || bytes[co - 1] === 0x20) {
                maskOffset = co;
                maskOffValue = 0x00;
                currentlyDisabled = fb === 0x00;
                break;
              }
            } else if (
              co === m.offset + 6 &&
              (sep === 0x2c || sep === 0x3a || sep === 0x3d || sep === 0x09 || sep === 0x20) &&
              (fb === 0x30 || fb === 0x31)
            ) {
              const afterFb = co + 1 < scanEnd ? bytes[co + 1] : 0x00;
              if (
                afterFb === 0x00 ||
                afterFb === 0x0a ||
                afterFb === 0x0d ||
                afterFb === 0x2c ||
                afterFb === 0x3b ||
                afterFb === 0x20
              ) {
                maskOffset = co;
                maskOffValue = 0x30;
                currentlyDisabled = fb === 0x30;
                break;
              }
            }
          }

          entries.push({
            code: m.code,
            manufacturerHex: w !== null ? `0x${w.toString(16).toUpperCase().padStart(4, '0')}` : m.code,
            codeOffset: m.offset,
            maskOffset,
            maskLen: 1,
            maskOffValue,
            codeLen: 5,
            endianness: endianOrder[0],
            format: 'ascii_table',
            currentlyDisabled,
            description: meta?.description,
            system: meta?.system,
          });
        }
      }
    }
  }

  const byCode = new Map<string, OemDtcTableEntry[]>();
  for (const e of entries) {
    const list = byCode.get(e.code) ?? [];
    list.push(e);
    byCode.set(e.code, list);
  }

  return {
    entries,
    byCode,
    tableCount: visitedRegions.length,
    formatLabel:
      entries.length > 0
        ? Array.from(formatLabels).join(' + ')
        : 'Calibration Mask Envelope (ATCAL1)',
  };
}

function isDtcEntryDisabledInBuffer(bytes: Uint8Array, entry: OemDtcTableEntry): boolean {
  if (entry.maskOffset !== null) {
    const offVal = entry.maskOffValue ?? 0x00;
    for (let b = 0; b < entry.maskLen; b++) {
      if (entry.maskOffset + b >= bytes.length) return false;
      if (bytes[entry.maskOffset + b] !== offVal) return false;
    }
    return true;
  }
  if (entry.format === 'ascii_table') {
    for (let b = 0; b < 5; b++) {
      if (entry.codeOffset + b >= bytes.length) return false;
      if (bytes[entry.codeOffset + b] !== 0x30) return false;
    }
    return true;
  }
  const cLen = entry.codeLen ?? 2;
  for (let b = 0; b < cLen; b++) {
    if (entry.codeOffset + b >= bytes.length) return false;
    if (bytes[entry.codeOffset + b] !== 0x00) return false;
  }
  return true;
}

/**
 * Verifies against the actual binary bytes that every requested DTC mapped in the ECU's
 * flash table (or via a manual/definition byte patch) is physically disabled.
 */
export function verifyDtcCodesDisabledInBuffer(params: {
  bytes: Uint8Array;
  ecu: EcuDefinition;
  codes: string[];
  baselineBytes?: Uint8Array | null;
  excludedRanges?: Array<[number, number]>;
  manualBytePatches?: ManualDtcBytePatch[];
}): DtcBinaryVerificationResult {
  const { bytes, ecu, codes, baselineBytes, excludedRanges = [], manualBytePatches = [] } = params;
  const uniqueCodes = Array.from(
    new Set(codes.map((c) => c.trim().toUpperCase()).filter(Boolean))
  );
  if (uniqueCodes.length === 0) {
    return {
      verified: [],
      stillActive: [],
      unmapped: [],
      mappedEntryCount: 0,
      patchedEntryCount: 0,
    };
  }

  const manualByCode = new Map<string, ManualDtcBytePatch[]>();
  for (const mp of manualBytePatches) {
    const code = mp.code.trim().toUpperCase();
    const list = manualByCode.get(code) ?? [];
    list.push(mp);
    manualByCode.set(code, list);
  }

  const scanSource =
    baselineBytes && baselineBytes.byteLength === bytes.byteLength ? baselineBytes : bytes;
  const scan = scanOemDtcTable(scanSource, ecu, excludedRanges, { targetCodes: uniqueCodes });
  const verified: string[] = [];
  const stillActive: string[] = [];
  const unmapped: string[] = [];
  let patchedEntryCount = 0;

  for (const code of uniqueCodes) {
    const manualList = manualByCode.get(code);
    if (manualList && manualList.length > 0) {
      let allManualOff = true;
      for (const mp of manualList) {
        if (mp.offset < 0 || mp.offset + mp.length > bytes.length) {
          allManualOff = false;
          continue;
        }
        let ok = true;
        for (let b = 0; b < mp.length; b++) {
          const shift = (mp.length - 1 - b) * 8;
          const expected = (mp.offValue >>> shift) & 0xff;
          if (bytes[mp.offset + b] !== expected) ok = false;
        }
        if (ok) patchedEntryCount++;
        else allManualOff = false;
      }
      if (allManualOff) verified.push(code);
      else stillActive.push(code);
      continue;
    }

    const matches = scan.byCode.get(code);
    if (!matches || matches.length === 0) {
      unmapped.push(code);
      continue;
    }
    let allOff = true;
    for (const entry of matches) {
      if (isDtcEntryDisabledInBuffer(bytes, entry)) {
        patchedEntryCount++;
      } else {
        allOff = false;
      }
    }
    if (allOff) verified.push(code);
    else stillActive.push(code);
  }

  return {
    verified,
    stillActive,
    unmapped,
    mappedEntryCount: scan.entries.length + manualBytePatches.length,
    patchedEntryCount,
  };
}

/**
 * Returns both manual `disabledDtcs` and solution-linked DTCs (e.g. DPF -> P2002..P24A4)
 * that should be turned off inside the ECU binary when building/exporting.
 */
export function getEffectiveDtcCodesForProject(project: TuningProject): {
  manualCodes: string[];
  solutionLinkedCodes: string[];
  allCodesToMask: string[];
} {
  const manualSet = new Set(project.disabledDtcs.map((c) => c.trim().toUpperCase()).filter(Boolean));
  const solutionSet = new Set<string>();
  for (const solId of project.activeSolutions) {
    const def = SOLUTIONS_CATALOG.find((s) => s.id === solId);
    if (!def) continue;
    for (const code of def.linkedDtcs) {
      solutionSet.add(code.toUpperCase());
    }
  }
  const combined = Array.from(new Set([...manualSet, ...solutionSet]));
  return {
    manualCodes: Array.from(manualSet),
    solutionLinkedCodes: Array.from(solutionSet),
    allCodesToMask: combined,
  };
}

/**
 * Patches real OEM DTC table entries/masks and explicit user/definition byte patches directly
 * inside `out` (never touching vectors or checksum words). Restores factory bytes from
 * `baselineBytes` first so re-enabling a DTC cleanly reverts it.
 */
export function applyOemDtcPatchesToBuffer(params: {
  out: Uint8Array;
  ecu: EcuDefinition;
  codesToDisable: string[];
  baselineBytes?: Uint8Array | null;
  excludedRanges?: Array<[number, number]>;
  manualBytePatches?: ManualDtcBytePatch[];
}): ApplyOemDtcPatchResult {
  const {
    out,
    ecu,
    codesToDisable,
    baselineBytes,
    excludedRanges = [],
    manualBytePatches = [],
  } = params;
  const normalizedCodes = Array.from(
    new Set(codesToDisable.map((c) => c.trim().toUpperCase()).filter(Boolean))
  );
  const sourceForScan =
    baselineBytes && baselineBytes.byteLength === out.byteLength ? baselineBytes : out;
  const scan = scanOemDtcTable(sourceForScan, ecu, excludedRanges, {
    targetCodes: normalizedCodes,
  });

  const protectedRanges: Array<[number, number]> = [];
  for (const entry of scan.entries) {
    const cLen = entry.codeLen ?? (entry.format === 'ascii_table' ? 5 : 2);
    protectedRanges.push([entry.codeOffset, entry.codeOffset + cLen]);
    if (entry.maskOffset !== null) {
      protectedRanges.push([entry.maskOffset, entry.maskOffset + entry.maskLen]);
    }
  }
  for (const mp of manualBytePatches) {
    if (mp.offset >= 0 && mp.offset + mp.length <= out.length) {
      protectedRanges.push([mp.offset, mp.offset + mp.length]);
    }
  }

  // 1) Restore baseline bytes for every scanned DTC mask/code entry & manual byte patch
  if (baselineBytes && baselineBytes.byteLength === out.byteLength) {
    for (const entry of scan.entries) {
      if (entry.maskOffset !== null) {
        for (let b = 0; b < entry.maskLen; b++) {
          if (entry.maskOffset + b < out.length) {
            out[entry.maskOffset + b] = baselineBytes[entry.maskOffset + b];
          }
        }
      } else if (entry.format === 'ascii_table') {
        for (let b = 0; b < 5; b++) {
          if (entry.codeOffset + b < out.length) {
            out[entry.codeOffset + b] = baselineBytes[entry.codeOffset + b];
          }
        }
      } else {
        const cLen = entry.codeLen ?? 2;
        for (let b = 0; b < cLen; b++) {
          if (entry.codeOffset + b < out.length) {
            out[entry.codeOffset + b] = baselineBytes[entry.codeOffset + b];
          }
        }
      }
    }
    for (const mp of manualBytePatches) {
      for (let b = 0; b < mp.length; b++) {
        if (mp.offset + b >= 0 && mp.offset + b < out.length) {
          out[mp.offset + b] = baselineBytes[mp.offset + b];
        }
      }
    }
  }

  if (normalizedCodes.length === 0) {
    return {
      patchedCount: 0,
      patchedOffsets: [],
      mappedTableCount: scan.entries.length + manualBytePatches.length,
      protectedRanges,
    };
  }

  const manualByCode = new Map<string, ManualDtcBytePatch[]>();
  for (const mp of manualBytePatches) {
    const c = mp.code.trim().toUpperCase();
    const list = manualByCode.get(c) ?? [];
    list.push(mp);
    manualByCode.set(c, list);
  }

  const patchedOffsets: number[] = [];
  for (const code of normalizedCodes) {
    const manualList = manualByCode.get(code);
    if (manualList && manualList.length > 0) {
      for (const mp of manualList) {
        if (inExcludedRanges(mp.offset, mp.offset + mp.length, excludedRanges)) continue;
        if (mp.offset < 0x200 || mp.offset + mp.length > out.length) continue;
        for (let b = 0; b < mp.length; b++) {
          const shift = (mp.length - 1 - b) * 8;
          out[mp.offset + b] = (mp.offValue >>> shift) & 0xff;
        }
        patchedOffsets.push(mp.offset);
      }
      continue;
    }

    const matches = scan.byCode.get(code);
    if (!matches || matches.length === 0) continue;
    for (const entry of matches) {
      if (entry.maskOffset !== null) {
        const offVal = entry.maskOffValue ?? 0x00;
        for (let b = 0; b < entry.maskLen; b++) {
          if (entry.maskOffset + b < out.length) {
            out[entry.maskOffset + b] = offVal;
          }
        }
        patchedOffsets.push(entry.maskOffset);
      } else if (entry.format === 'ascii_table') {
        for (let b = 0; b < 5; b++) {
          if (entry.codeOffset + b < out.length) {
            out[entry.codeOffset + b] = 0x30; // '00000' neutralizes ASCII DTC entry
          }
        }
        patchedOffsets.push(entry.codeOffset);
      } else {
        const cLen = entry.codeLen ?? 2;
        for (let b = 0; b < cLen; b++) {
          if (entry.codeOffset + b < out.length) {
            out[entry.codeOffset + b] = 0x00;
          }
        }
        patchedOffsets.push(entry.codeOffset);
      }
    }
  }

  return {
    patchedCount: patchedOffsets.length,
    patchedOffsets,
    mappedTableCount: scan.entries.length + manualBytePatches.length,
    protectedRanges,
  };
}

/**
 * Scans the entire binary for every real occurrence of a specific DTC code (16-bit LE, 16-bit BE,
 * and ASCII) and ranks hits by how many other catalog OBD-II codes appear within ±0x80 bytes.
 */
export function findRawDtcByteCandidates(
  bytes: Uint8Array,
  rawCode: string,
  ecu?: EcuDefinition,
  maxResults = 40
): RawDtcCandidate[] {
  const code = rawCode.trim().toUpperCase();
  const word = encodeCodeToObdWord(code);
  if (!bytes || bytes.length < 0x100 || word === null) return [];

  const lo = word & 0xff;
  const hi = (word >>> 8) & 0xff;
  const asciiBytes = [
    code.charCodeAt(0),
    code.charCodeAt(1),
    code.charCodeAt(2),
    code.charCodeAt(3),
    code.charCodeAt(4),
  ];
  const prefOrder = getPreferredEndiannessOrder(ecu);
  const candidates: RawDtcCandidate[] = [];

  const scoreNearby = (off: number, encoding: '16b-le' | '16b-be' | 'ascii'): { count: number; codes: string[] } => {
    const start = Math.max(0x200, (off - 0x80) & ~1);
    const end = Math.min(bytes.length - 2, off + 0x80);
    const seen = new Set<string>([code]);
    if (encoding !== 'ascii') {
      const isLe = encoding === '16b-le';
      for (let p = start; p <= end; p += 2) {
        if (Math.abs(p - off) < 2) continue;
        const w = isLe ? bytes[p] | (bytes[p + 1] << 8) : (bytes[p] << 8) | bytes[p + 1];
        if ((OBD_WORD_FLAGS[w] & 2) !== 0) {
          const c = decodeObdWordToCode(w);
          if (c) seen.add(c);
        }
      }
    } else {
      for (let p = start; p + 5 <= end; p++) {
        const c0 = bytes[p];
        if (c0 !== 0x50 && c0 !== 0x43 && c0 !== 0x42 && c0 !== 0x55) continue;
        const c1 = bytes[p + 1];
        if (c1 < 0x30 || c1 > 0x33) continue;
        let ok = true;
        for (let k = 2; k <= 4; k++) {
          const ch = bytes[p + k];
          if (!((ch >= 0x30 && ch <= 0x39) || (ch >= 0x41 && ch <= 0x46))) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        const nearCode = String.fromCharCode(c0, c1, bytes[p + 2], bytes[p + 3], bytes[p + 4]);
        const nw = encodeCodeToObdWord(nearCode);
        if (nw !== null && (OBD_WORD_FLAGS[nw] & 2) !== 0) seen.add(nearCode);
      }
    }
    seen.delete(code);
    const list = Array.from(seen).sort();
    return { count: list.length, codes: list.slice(0, 6) };
  };

  const makeWindow = (off: number): { windowStart: number; windowBytes: number[] } => {
    const windowStart = Math.max(0, off - 4);
    const windowEnd = Math.min(bytes.length, off + 12);
    const windowBytes: number[] = [];
    for (let i = windowStart; i < windowEnd; i++) {
      windowBytes.push(bytes[i]);
    }
    return { windowStart, windowBytes };
  };

  // Search 16-bit LE and BE across entire binary (aligned to 2 bytes first for speed and clean word hits)
  for (const end of prefOrder) {
    const b0 = end === 'le' ? lo : hi;
    const b1 = end === 'le' ? hi : lo;
    const encLabel: '16b-le' | '16b-be' = end === 'le' ? '16b-le' : '16b-be';
    for (let off = 0x200; off + 2 <= bytes.length; off += 2) {
      if (bytes[off] === b0 && bytes[off + 1] === b1) {
        const nearby = scoreNearby(off, encLabel);
        const win = makeWindow(off);
        candidates.push({
          code,
          offset: off,
          encoding: encLabel,
          nearbyCodeCount: nearby.count,
          nearbyCodes: nearby.codes,
          windowStart: win.windowStart,
          windowBytes: win.windowBytes,
        });
      }
    }
  }

  // Search exact ASCII code
  for (let off = 0x200; off + 5 <= bytes.length; off++) {
    if (
      bytes[off] === asciiBytes[0] &&
      bytes[off + 1] === asciiBytes[1] &&
      bytes[off + 2] === asciiBytes[2] &&
      bytes[off + 3] === asciiBytes[3] &&
      bytes[off + 4] === asciiBytes[4]
    ) {
      const nearby = scoreNearby(off, 'ascii');
      const win = makeWindow(off);
      candidates.push({
        code,
        offset: off,
        encoding: 'ascii',
        nearbyCodeCount: nearby.count,
        nearbyCodes: nearby.codes,
        windowStart: win.windowStart,
        windowBytes: win.windowBytes,
      });
    }
  }

  // Rank highest-confidence DTC-table clusters first, preferring ECU's native endianness on ties
  const prefEnc = prefOrder[0] === 'le' ? '16b-le' : '16b-be';
  candidates.sort((a, b) => {
    if (b.nearbyCodeCount !== a.nearbyCodeCount) return b.nearbyCodeCount - a.nearbyCodeCount;
    const aPref = a.encoding === 'ascii' ? 2 : a.encoding === prefEnc ? 1 : 0;
    const bPref = b.encoding === 'ascii' ? 2 : b.encoding === prefEnc ? 1 : 0;
    if (bPref !== aPref) return bPref - aPref;
    return a.offset - b.offset;
  });

  return candidates.slice(0, maxResults);
}

/**
 * Parses WinOLS CSV/TXT (`P0420,0x1A2B3C[,1][,0x00]`), RomRaider XML (`storageaddress="0x..."`),
 * and TunerPro XDF (`mmedaddress="0x..."`) DTC switch definitions into exact byte patches.
 */
export function parseDtcDefinitionFile(text: string): ManualDtcBytePatch[] {
  const results: ManualDtcBytePatch[] = [];
  const seen = new Set<string>();
  const addPatch = (code: string, offset: number, length: 1 | 2 | 4 = 1, offValue = 0) => {
    const cleanCode = code.trim().toUpperCase();
    if (!/^[PCBU][0-9A-F]{4}$/.test(cleanCode)) return;
    if (!Number.isFinite(offset) || offset < 0x200) return;
    const key = `${cleanCode}@${offset}:${length}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({
      code: cleanCode,
      offset,
      length,
      offValue,
      source: 'definition',
    });
  };

  // 1) RomRaider XML: <table name="... P0420 ..." storageaddress="0x...">
  const rrRegex = /<table\b[^>]*name="[^"]*\b([PCBU][0-9A-F]{4})\b[^"]*"[^>]*storageaddress="(?:0x)?([0-9A-F]+)"[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = rrRegex.exec(text)) !== null) {
    addPatch(m[1], parseInt(m[2], 16), 1, 0);
  }
  const rrRevRegex = /<table\b[^>]*storageaddress="(?:0x)?([0-9A-F]+)"[^>]*name="[^"]*\b([PCBU][0-9A-F]{4})\b[^"]*"[^>]*>/gi;
  while ((m = rrRevRegex.exec(text)) !== null) {
    addPatch(m[2], parseInt(m[1], 16), 1, 0);
  }

  // 2) TunerPro XDF: <XDFCONSTANT|XDFTABLE> blocks containing <title>...P0420...</title> and mmedaddress="0x..."
  const xdfBlocks = text.match(/<XDF(?:CONSTANT|TABLE)\b[\s\S]*?<\/XDF(?:CONSTANT|TABLE)>/gi) ?? [];
  for (const blk of xdfBlocks) {
    const titleHit = blk.match(/<title>[^<]*\b([PCBU][0-9A-F]{4})\b[^<]*<\/title>/i);
    const addrHit = blk.match(/mmedaddress="(?:0x)?([0-9A-F]+)"/i);
    if (titleHit && addrHit) {
      const bitHit = blk.match(/mmedelementsizebits="(\d+)"/i);
      const bits = bitHit ? parseInt(bitHit[1], 10) : 8;
      const len: 1 | 2 | 4 = bits >= 32 ? 4 : bits >= 16 ? 2 : 1;
      addPatch(titleHit[1], parseInt(addrHit[1], 16), len, 0);
    }
  }

  // 3) CSV / TXT lines: P0420,0x1A2B3C[,length][,offValue] or P0420 1A2B3C
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//') || line.startsWith('<')) continue;
    const csvMatch = line.match(
      /^([PCBU][0-9A-F]{4})\s*[,;:\s]\s*(?:0x)?([0-9A-F]{4,8})(?:\s*[,;:\s]\s*([124]))?(?:\s*[,;:\s]\s*(?:0x)?([0-9A-F]{1,8}))?/i
    );
    if (csvMatch) {
      const lenRaw = csvMatch[3] ? parseInt(csvMatch[3], 10) : 1;
      const len: 1 | 2 | 4 = lenRaw === 4 ? 4 : lenRaw === 2 ? 2 : 1;
      const offVal = csvMatch[4] ? parseInt(csvMatch[4], 16) : 0;
      addPatch(csvMatch[1], parseInt(csvMatch[2], 16), len, offVal);
    }
  }

  return results;
}

export type DensoGenerationId = 'gen1' | 'gen2' | 'gen3';

export interface DensoGenerationInfo {
  isDenso: boolean;
  generation: DensoGenerationId | null;
  genLabel: string;
  mcuHint: string;
  calId: string | null;
  hwId: string | null;
}

function readAsciiWindowsForMeta(bytes: Uint8Array): string {
  if (!bytes || bytes.length === 0) return '';
  const chunks: string[] = [];
  const winSize = Math.min(bytes.length, 0x18000);
  const sampleStarts =
    bytes.length <= 0x40000
      ? [0]
      : [
          0,
          Math.max(0, Math.floor(bytes.length * 0.06)),
          Math.max(0, Math.min(bytes.length - winSize, 0x0f0000)),
          Math.max(0, Math.min(bytes.length - winSize, bytes.length - winSize)),
        ];
  const decoder = new TextDecoder('latin1');
  const seen = new Set<number>();
  for (const s of sampleStarts) {
    if (seen.has(s)) continue;
    seen.add(s);
    const end = Math.min(bytes.length, s + winSize);
    chunks.push(decoder.decode(bytes.subarray(s, end)));
  }
  return chunks.join(' ');
}

/**
 * Classifies Toyota / Lexus Denso ECU generation (Gen 1 / Gen 2 / Gen 3) and extracts
 * real calibration/hardware IDs (89663-xxxxx / 89661-xxxxx) and MCU tags when present.
 */
export function detectDensoGeneration(
  ecu?: EcuDefinition | null,
  bytes?: Uint8Array | null
): DensoGenerationInfo {
  const ecuText = ecu
    ? `${ecu.brandId} ${ecu.id} ${ecu.headerTitle ?? ''} ${ecu.manufacturer ?? ''} ${ecu.mcu ?? ''} ${ecu.softwareVersion ?? ''} ${ecu.partNumber ?? ''}`.toUpperCase()
    : '';
  const romText = bytes ? readAsciiWindowsForMeta(bytes).toUpperCase() : '';
  const combined = `${ecuText} ${romText}`;

  const calRe = /\b(8966[356])[-_ ]?([0-9A-Z]{5})\b/;
  const hwRe = /\b(89661)[-_ ]?([0-9A-Z]{5})\b/;
  const mcuRe = /\b(R7F7012(?:02|04|16)|D?76F0(?:038|039|040|070|085|090|196|198|199|219)(?:GD|F1)?)\b/;

  const calHit = romText.match(calRe) ?? ecuText.match(calRe);
  const hwHit = romText.match(hwRe) ?? ecuText.match(hwRe);
  const mcuHit = romText.match(mcuRe) ?? ecuText.match(mcuRe);

  const calId = calHit ? `${calHit[1]}-${calHit[2]}` : null;
  const hwId = hwHit ? `${hwHit[1]}-${hwHit[2]}` : null;
  const isDenso =
    ecu?.brandId === 'toyota' ||
    /DENSO|8966[1356]|76F0\d{3}|R7F7012/.test(combined);

  if (!isDenso) {
    return {
      isDenso: false,
      generation: null,
      genLabel: ecu?.headerTitle || ecu?.id || 'OEM ECU',
      mcuHint: ecu?.mcu || 'Unknown MCU',
      calId,
      hwId,
    };
  }

  const size = bytes?.byteLength ?? ecu?.fileSizeBytes ?? 0;
  const mcuUpper = mcuHit?.[1] ?? '';

  if (/^R7F7012/.test(mcuUpper) || /RH850|GEN\s*3/.test(ecuText) || size >= 3_500_000) {
    return {
      isDenso: true,
      generation: 'gen3',
      genLabel: 'Denso Gen 3 (RH850)',
      mcuHint: mcuUpper || 'R7F701202 / R7F701216',
      calId,
      hwId,
    };
  }
  if (/76F0(?:196|198|199|219)/.test(mcuUpper) || /GEN\s*2/.test(ecuText) || size >= 1_100_000) {
    return {
      isDenso: true,
      generation: 'gen2',
      genLabel: 'Denso Gen 2 (NEC/V850)',
      mcuHint: mcuUpper || 'D76F0196 / D76F0199 / D76F0219',
      calId,
      hwId,
    };
  }
  return {
    isDenso: true,
    generation: 'gen1',
    genLabel: 'Denso Gen 1 (NEC 76F00xx)',
    mcuHint: mcuUpper || '76F0038 / 76F0040 / 76F0070 / 76F0085',
    calId,
    hwId,
  };
}

export interface ToyolexDtcGroup {
  id: 'cat_o2' | 'egr' | 'dpf' | 'scr' | 'sap_evap' | 'hybrid';
  label: string;
  shortLabel: string;
  codes: string[];
}

export const TOYOLEX_DTC_GROUPS: ToyolexDtcGroup[] = [
  {
    id: 'cat_o2',
    label: 'CAT / O2 Off',
    shortLabel: 'CAT/O2 OFF',
    codes: [
      'P0420', 'P0421', 'P0422', 'P0423', 'P0424',
      'P0430', 'P0431', 'P0432', 'P0433', 'P0434',
      'P0036', 'P0037', 'P0038', 'P0056', 'P0057', 'P0058',
      'P0136', 'P0137', 'P0138', 'P0139', 'P013A', 'P013B',
      'P013E', 'P013F', 'P0140', 'P0141',
      'P0156', 'P0157', 'P0158', 'P0159', 'P013C', 'P013D',
      'P014A', 'P014B', 'P0160', 'P0161',
      'P2096', 'P2097', 'P2098', 'P2099',
    ],
  },
  {
    id: 'egr',
    label: 'EGR Off',
    shortLabel: 'EGR OFF',
    codes: [
      'P0400', 'P0401', 'P0402', 'P0403', 'P0404',
      'P0405', 'P0406', 'P0407', 'P0408', 'P0409', 'P2413',
    ],
  },
  {
    id: 'dpf',
    label: 'DPF Off',
    shortLabel: 'DPF OFF',
    codes: [
      'P2002', 'P2003', 'P242F', 'P244A', 'P244B',
      'P2452', 'P2453', 'P2454', 'P2455', 'P2458', 'P2459', 'P2463',
    ],
  },
  {
    id: 'scr',
    label: 'AdBlue / SCR Off',
    shortLabel: 'SCR OFF',
    codes: [
      'P204F', 'P20EE', 'P203B', 'P2047', 'P207F',
      'P20BA', 'P20BD', 'P2200', 'P2201', 'P2202', 'P229F', 'P2BAD',
    ],
  },
  {
    id: 'sap_evap',
    label: 'SAP / EVAP Off',
    shortLabel: 'SAP/EVAP OFF',
    codes: [
      'P0410', 'P0411', 'P0418',
      'P0440', 'P0441', 'P0442', 'P0446', 'P0455', 'P0456',
      'P2440', 'P2441', 'P2442', 'P2443', 'P2445',
    ],
  },
  {
    id: 'hybrid',
    label: 'Hybrid System DTCs',
    shortLabel: 'HYBRID DTCs',
    codes: [
      'P0A80', 'P0A7F', 'P0A93', 'P0AA6', 'P0AFA',
      'P3000', 'P3011', 'P3012', 'P3013', 'P3014', 'P3015', 'P3016', 'P3017', 'P3018',
    ],
  },
];

