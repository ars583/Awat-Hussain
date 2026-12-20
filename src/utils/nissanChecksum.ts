import { ChecksumBlock } from '../types/ztune';

export type RomChecksumAlgo =
  | 'std'
  | 'alt'
  | 'alt2'
  | 'sum5aa5'
  | 'sum0_be'
  | 'std_le'
  | 'alt_le'
  | 'alt2_le'
  | 'sum5aa5_le'
  | 'sum0_le'
  | 'crc32_le'
  | 'crc32_be'
  | 'mp32_le'
  | 'mp32_be';

export type RomChecksumSource =
  | 'auto-valid'
  | 'auto-sh2-code'
  | 'auto-descriptor'
  | 'stock-ref'
  | 'manual'
  | 'xml';

export interface RomChecksumRegion {
  id: string;
  label: string;
  algo: RomChecksumAlgo;
  /** Inclusive start byte offset (4-byte aligned). */
  start: number;
  /** Inclusive end byte offset (end + 1 is 4-byte aligned, e.g. 0x7FFFF for 512 KB, 0x3FFFFF for 4 MB). */
  end: number;
  /** 4-byte aligned offset of stored 32-bit additive sum / compensation word / CRC-32. */
  sumloc: number;
  /** 4-byte aligned offset of stored 32-bit XOR checksum (unused for sum5aa5 / crc32). */
  xorloc: number;
  /** Optional extra 4-byte aligned word offsets skipped during summation/XOR/CRC. */
  skiplocs?: number[];
  /** Target constant for sum5aa5 / sum5aa5_le mode (defaults to 0x5AA5A55A). */
  targetConst?: number;
  /** Optional routine PC where pointers were discovered. */
  routinePc?: number;
  /** How this region was obtained. */
  source: RomChecksumSource;
}

export interface RomChecksumEvalResult {
  region: RomChecksumRegion;
  storedSum: number;
  calcSum: number;
  sumOk: boolean;
  storedXor: number;
  calcXor: number;
  xorOk: boolean;
  valid: boolean;
}

export interface RomChecksumPatchDiff {
  offset: number;
  label: string;
  before: number;
  after: number;
}

export interface RomChecksumCorrectionOutput {
  patchedBytes: Uint8Array;
  beforeResults: RomChecksumEvalResult[];
  afterResults: RomChecksumEvalResult[];
  allValid: boolean;
  diffs: RomChecksumPatchDiff[];
}

export const SH_TARGET_MAGIC = 0x5aa5a55a;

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

export function isLittleEndianRomAlgo(algo: RomChecksumAlgo): boolean {
  return (
    algo === 'std_le' ||
    algo === 'alt_le' ||
    algo === 'alt2_le' ||
    algo === 'sum5aa5_le' ||
    algo === 'sum0_le' ||
    algo === 'crc32_le' ||
    algo === 'mp32_le'
  );
}

export function isSingleWordRomAlgo(algo: RomChecksumAlgo): boolean {
  return (
    algo === 'sum5aa5' ||
    algo === 'sum5aa5_le' ||
    algo === 'sum0_be' ||
    algo === 'sum0_le' ||
    algo === 'crc32_le' ||
    algo === 'crc32_be'
  );
}

export function isCrc32RomAlgo(algo: RomChecksumAlgo): boolean {
  return algo === 'crc32_le' || algo === 'crc32_be';
}

export function formatHex32(value: number): string {
  return `0x${(value >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

export function formatOffsetHex(offset: number): string {
  const hex = (offset >>> 0).toString(16).toUpperCase();
  return `0x${hex.length < 4 ? hex.padStart(4, '0') : hex}`;
}

export function readBeU16(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 2 > bytes.length) return 0;
  return ((bytes[offset] << 8) | bytes[offset + 1]) >>> 0;
}

export function readBeU32(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > bytes.length) return 0;
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

export function writeBeU32(bytes: Uint8Array, offset: number, value: number): void {
  if (offset < 0 || offset + 4 > bytes.length) return;
  const v = value >>> 0;
  bytes[offset] = (v >>> 24) & 0xff;
  bytes[offset + 1] = (v >>> 16) & 0xff;
  bytes[offset + 2] = (v >>> 8) & 0xff;
  bytes[offset + 3] = v & 0xff;
}

export function readLeU16(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 2 > bytes.length) return 0;
  return (bytes[offset] | (bytes[offset + 1] << 8)) >>> 0;
}

export function readLeU32(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > bytes.length) return 0;
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

export function writeLeU32(bytes: Uint8Array, offset: number, value: number): void {
  if (offset < 0 || offset + 4 > bytes.length) return;
  const v = value >>> 0;
  bytes[offset] = v & 0xff;
  bytes[offset + 1] = (v >>> 8) & 0xff;
  bytes[offset + 2] = (v >>> 16) & 0xff;
  bytes[offset + 3] = (v >>> 24) & 0xff;
}

export function computeCrc32RangeWithSkips(
  bytes: Uint8Array,
  start: number,
  endInclusive: number,
  skipWordOffsets: number[]
): number {
  const skips = skipWordOffsets
    .filter((off) => off >= start && off + 3 <= endInclusive)
    .sort((a, b) => a - b);

  let crc = 0xffffffff;
  let pos = start;
  const limit = endInclusive + 1;

  for (const sk of skips) {
    if (sk > pos) {
      for (let i = pos; i < sk; i++) {
        crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
      }
    }
    pos = Math.max(pos, sk + 4);
  }
  for (let i = pos; i < limit; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function parseHexOrDecOffset(raw: string): number | null {
  const cleaned = raw.trim().replace(/^0x/i, '').replace(/h$/i, '').replace(/[_\s]/g, '');
  if (!cleaned) return null;
  if (!/^[0-9a-fA-F]+$/.test(cleaned)) return null;
  const val = Number.parseInt(cleaned, 16);
  if (!Number.isSafeInteger(val) || val < 0) return null;
  return val;
}

export function countChangedBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  let diff = Math.abs(a.length - b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) diff++;
  }
  return diff;
}

/**
 * Validates and normalizes a checksum region against the ROM byte length.
 */
export function validateRomChecksumRegion(
  region: RomChecksumRegion,
  romLength: number
): string | null {
  if (romLength < 16 || (romLength & 3) !== 0) {
    return 'ROM size must be at least 16 bytes and 4-byte aligned.';
  }
  if (region.start < 0 || region.start >= romLength || (region.start & 3) !== 0) {
    return `Start offset ${formatOffsetHex(region.start)} must be 4-byte aligned inside the ROM.`;
  }
  const normalizedEnd = region.end === romLength ? romLength - 1 : region.end;
  if (normalizedEnd <= region.start || normalizedEnd >= romLength) {
    return `End offset ${formatOffsetHex(region.end)} is outside ROM bounds (max ${formatOffsetHex(romLength - 1)}).`;
  }
  if (((normalizedEnd + 1) & 3) !== 0) {
    return `End offset ${formatOffsetHex(region.end)} must end on a 4-byte boundary (e.g. ...3, ...7, ...B, ...F).`;
  }
  if (region.sumloc < 0 || region.sumloc + 4 > romLength || (region.sumloc & 3) !== 0) {
    return `sumloc ${formatOffsetHex(region.sumloc)} must be 4-byte aligned inside the ROM.`;
  }
  if (!isSingleWordRomAlgo(region.algo)) {
    if (region.xorloc < 0 || region.xorloc + 4 > romLength || (region.xorloc & 3) !== 0) {
      return `xorloc ${formatOffsetHex(region.xorloc)} must be 4-byte aligned inside the ROM.`;
    }
    if (region.sumloc === region.xorloc) {
      return 'sumloc and xorloc must be two distinct 4-byte addresses.';
    }
  }
  if (region.skiplocs) {
    for (const sk of region.skiplocs) {
      if (sk < 0 || sk + 4 > romLength || (sk & 3) !== 0) {
        return `skiploc ${formatOffsetHex(sk)} must be 4-byte aligned inside the ROM.`;
      }
    }
  }
  return null;
}

/**
 * Evaluates a single 32-bit ROM checksum region (BE or LE SuperH/RH850).
 * - `std` / `alt` / `alt2` (+ `_le`): 32-bit word sum (mod 2^32) and XOR over [start..end]
 *   skipping `sumloc`, `xorloc`, and any `skiplocs`.
 * - `sum5aa5` (+ `_le`): 32-bit word sum targeting `targetConst` (default `0x5AA5A55A`)
 *   with compensation DWORD stored at `sumloc`.
 * - `crc32_le` / `crc32_be`: IEEE 802.3 CRC-32 over [start..end] excluding `sumloc` & `skiplocs`.
 */
export function evaluateRomChecksumRegion(
  bytes: Uint8Array,
  region: RomChecksumRegion
): RomChecksumEvalResult {
  const endInclusive = region.end === bytes.length ? bytes.length - 1 : region.end;
  const endWord = endInclusive - 3;
  const isLe = isLittleEndianRomAlgo(region.algo);
  const readWord = isLe ? readLeU32 : readBeU32;
  const skipSet =
    region.skiplocs && region.skiplocs.length > 0 ? new Set(region.skiplocs) : null;

  if (isCrc32RomAlgo(region.algo)) {
    const skips = [region.sumloc, ...(region.skiplocs ?? [])];
    const calcSum = computeCrc32RangeWithSkips(bytes, region.start, endInclusive, skips);
    const storedSum = readWord(bytes, region.sumloc);
    const sumOk = storedSum === calcSum;
    return {
      region,
      storedSum,
      calcSum,
      sumOk,
      storedXor: 0,
      calcXor: 0,
      xorOk: true,
      valid: sumOk,
    };
  }

  if (
    region.algo === 'sum5aa5' ||
    region.algo === 'sum5aa5_le' ||
    region.algo === 'sum0_be' ||
    region.algo === 'sum0_le'
  ) {
    const target =
      region.algo === 'sum0_be' || region.algo === 'sum0_le'
        ? 0
        : (region.targetConst ?? SH_TARGET_MAGIC) >>> 0;
    let sumWithoutComp = 0;
    for (let i = region.start; i <= endWord; i += 4) {
      if (i === region.sumloc || (skipSet && skipSet.has(i))) continue;
      sumWithoutComp = (sumWithoutComp + readWord(bytes, i)) >>> 0;
    }
    const storedSum = readWord(bytes, region.sumloc);
    const calcSum = (target - sumWithoutComp) >>> 0;
    const sumOk = storedSum === calcSum;
    return {
      region,
      storedSum,
      calcSum,
      sumOk,
      storedXor: 0,
      calcXor: 0,
      xorOk: true,
      valid: sumOk,
    };
  }

  if (region.algo === 'mp32_le' || region.algo === 'mp32_be') {
    let calcSum = 0;
    for (let i = region.start; i <= endWord; i += 4) {
      if (
        i === region.sumloc ||
        i === region.xorloc ||
        (skipSet && skipSet.has(i))
      ) {
        continue;
      }
      calcSum = (calcSum + readWord(bytes, i)) >>> 0;
    }
    const calcInv = (~calcSum) >>> 0;
    const storedSum = readWord(bytes, region.sumloc);
    const storedInv = readWord(bytes, region.xorloc);
    const sumOk = calcSum === storedSum;
    const xorOk = calcInv === storedInv;
    return {
      region,
      storedSum,
      calcSum,
      sumOk,
      storedXor: storedInv,
      calcXor: calcInv,
      xorOk,
      valid: sumOk && xorOk,
    };
  }

  let calcSum = 0;
  let calcXor = 0;
  for (let i = region.start; i <= endWord; i += 4) {
    if (
      i === region.sumloc ||
      i === region.xorloc ||
      (skipSet && skipSet.has(i))
    ) {
      continue;
    }
    const w = readWord(bytes, i);
    calcSum = (calcSum + w) >>> 0;
    calcXor = (calcXor ^ w) >>> 0;
  }

  const storedSum = readWord(bytes, region.sumloc);
  const storedXor = readWord(bytes, region.xorloc);
  const sumOk = calcSum === storedSum;
  const xorOk = calcXor === storedXor;

  return {
    region,
    storedSum,
    calcSum,
    sumOk,
    storedXor,
    calcXor,
    xorOk,
    valid: sumOk && xorOk,
  };
}

/**
 * SuperH-2 / SH-2A (Renesas SH7055 / SH7058 / SH7059 / SH7253x / SH72543) firmware machine-code scanner.
 * Finds the ECU's real `ck_std` / `ck_alt` checksum loop (`add Rn, Rs` + `xor Rn, Rx`
 * sharing the same source word register `Rn`) and extracts its PC-relative literal pool
 * (`mov.l @(disp*4, PC), Rk`, opcode `0xDkdd`) pointers for `[start, end, sumloc, xorloc]`.
 *
 * Works EVEN on already-modified ROMs whose checksums are currently broken!
 */
export function scanSh2ChecksumRoutines(bytes: Uint8Array): RomChecksumRegion[] {
  const len = bytes.length;
  if (len < 0x10000 || (len & 3) !== 0) return [];

  const found: RomChecksumRegion[] = [];
  const seen = new Set<string>();
  const romEnd = len - 1;

  for (let pc = 0x100; pc + 16 < len; pc += 2) {
    const op1 = readBeU16(bytes, pc);
    // Match `add Rm, Rn` (0x3nmC) or `xor Rm, Rn` (0x2nmA)
    const isAdd1 = (op1 & 0xf00f) === 0x300c;
    const isXor1 = (op1 & 0xf00f) === 0x200a;
    if (!isAdd1 && !isXor1) continue;

    const src1 = (op1 >> 4) & 0xf;
    const dst1 = (op1 >> 8) & 0xf;
    if (src1 === dst1) continue;

    let sumReg = -1;
    let xorReg = -1;
    let pairPc = -1;
    for (let d = 2; d <= 12; d += 2) {
      const op2 = readBeU16(bytes, pc + d);
      if (isAdd1 && (op2 & 0xf00f) === 0x200a) {
        const src2 = (op2 >> 4) & 0xf;
        const dst2 = (op2 >> 8) & 0xf;
        if (src2 === src1 && dst2 !== dst1 && dst2 !== src1) {
          sumReg = dst1;
          xorReg = dst2;
          pairPc = pc + d;
          break;
        }
      } else if (isXor1 && (op2 & 0xf00f) === 0x300c) {
        const src2 = (op2 >> 4) & 0xf;
        const dst2 = (op2 >> 8) & 0xf;
        if (src2 === src1 && dst2 !== dst1 && dst2 !== src1) {
          sumReg = dst2;
          xorReg = dst1;
          pairPc = pc + d;
          break;
        }
      }
    }
    if (pairPc < 0) continue;

    let hasLoad = false;
    for (let b = 2; b <= 16 && pc - b >= 0; b += 2) {
      const lop = readBeU16(bytes, pc - b);
      if (
        (lop & 0xff0f) === ((0x6006 | (src1 << 8)) & 0xff0f) ||
        (lop & 0xff0f) === ((0x6002 | (src1 << 8)) & 0xff0f)
      ) {
        hasLoad = true;
        break;
      }
    }
    if (!hasLoad) continue;

    interface LitRef {
      insPc: number;
      reg: number;
      val: number;
    }
    const lits: LitRef[] = [];
    const winStart = Math.max(0, pc - 0x60);
    const winEnd = Math.min(len - 2, pc + 0xb0);
    for (let ip = winStart; ip <= winEnd; ip += 2) {
      const iop = readBeU16(bytes, ip);
      if ((iop & 0xf000) !== 0xd000) continue;
      const reg = (iop >> 8) & 0xf;
      const disp = iop & 0xff;
      const litAddr = ((ip & ~3) + 4 + disp * 4) >>> 0;
      if (litAddr + 4 > len) continue;
      const val = readBeU32(bytes, litAddr);
      lits.push({ insPc: ip, reg, val });
    }

    if (lits.length < 3) continue;

    let matchedEnd: number | null = null;
    for (const l of lits) {
      if (l.val === len || l.val === romEnd || l.val === len - 4) {
        matchedEnd = romEnd;
        break;
      }
      if (
        l.val === len - 8 ||
        l.val === len - 9 ||
        l.val === 0x0ffff ||
        l.val === 0x10000 ||
        l.val === 0x07fff ||
        l.val === 0x08000 ||
        (len >= 0x200000 &&
          (l.val === 0x1fffff ||
            l.val === 0x200000 ||
            l.val === 0x3effff ||
            l.val === 0x3f0000 ||
            l.val === 0x3fffff))
      ) {
        matchedEnd = (l.val & 3) === 0 ? l.val - 1 : l.val;
      }
    }
    if (matchedEnd === null) continue;

    const addrRefs = lits.filter(
      (l) =>
        l.val >= 0x0100 &&
        l.val + 4 <= len &&
        (l.val & 3) === 0 &&
        l.val !== len - 4 &&
        l.val !== 0x1000 &&
        l.val !== 0x2000 &&
        l.val !== 0x4000 &&
        l.val !== 0x8000 &&
        l.val !== 0x10000 &&
        l.val !== 0x20000 &&
        l.val !== 0x40000 &&
        l.val !== 0x80000 &&
        l.val !== 0x100000 &&
        l.val !== 0x200000 &&
        l.val !== 0x300000
    );

    let bestPair: { a: LitRef; b: LitRef; dist: number } | null = null;
    for (let i = 0; i < addrRefs.length; i++) {
      for (let j = i + 1; j < addrRefs.length; j++) {
        const a = addrRefs[i];
        const b = addrRefs[j];
        if (a.val === b.val) continue;
        const dist = Math.abs(a.val - b.val);
        if (dist !== 4 && dist !== 8 && dist !== 12 && dist !== 16) continue;
        if (!bestPair || dist < bestPair.dist) {
          bestPair = { a, b, dist };
        }
      }
    }
    if (!bestPair) continue;

    let start = 0;
    const preLits = lits.filter((l) => l.insPc < pc);
    for (const pl of preLits) {
      if (
        (pl.val === 0x1000 ||
          pl.val === 0x2000 ||
          pl.val === 0x4000 ||
          pl.val === 0x8000 ||
          pl.val === 0x8204 ||
          pl.val === 0x10000 ||
          pl.val === 0x20000 ||
          pl.val === 0x40000 ||
          pl.val === 0x80000 ||
          pl.val === 0x100000 ||
          pl.val === 0x200000) &&
        pl.val < matchedEnd
      ) {
        start = pl.val;
        break;
      }
    }

    let sumloc = bestPair.a.val;
    let xorloc = bestPair.b.val;

    const inferTarget = (ref: LitRef): 'sum' | 'xor' | null => {
      let loadedReg = ref.reg;
      for (let k = 2; k <= 16 && ref.insPc + k < len; k += 2) {
        const kop = readBeU16(bytes, ref.insPc + k);
        if ((kop & 0xf0ff) === (0x6002 | (ref.reg << 4))) {
          loadedReg = (kop >> 8) & 0xf;
        }
        if ((kop & 0xf00f) === 0x3000) {
          const rn = (kop >> 8) & 0xf;
          const rm = (kop >> 4) & 0xf;
          if (
            (rn === sumReg && rm === loadedReg) ||
            (rm === sumReg && rn === loadedReg)
          ) {
            return 'sum';
          }
          if (
            (rn === xorReg && rm === loadedReg) ||
            (rm === xorReg && rn === loadedReg)
          ) {
            return 'xor';
          }
        }
      }
      return null;
    };

    const roleA = inferTarget(bestPair.a);
    const roleB = inferTarget(bestPair.b);
    if (roleA === 'xor' || roleB === 'sum') {
      sumloc = bestPair.b.val;
      xorloc = bestPair.a.val;
    } else if (roleA === null && roleB === null) {
      const testAB = evaluateRomChecksumRegion(bytes, {
        id: 't1',
        label: 'STD',
        algo: 'std',
        start,
        end: matchedEnd,
        sumloc: bestPair.a.val,
        xorloc: bestPair.b.val,
        source: 'auto-sh2-code',
      });
      const testBA = evaluateRomChecksumRegion(bytes, {
        id: 't2',
        label: 'STD',
        algo: 'std',
        start,
        end: matchedEnd,
        sumloc: bestPair.b.val,
        xorloc: bestPair.a.val,
        source: 'auto-sh2-code',
      });
      if (testBA.valid && !testAB.valid) {
        sumloc = bestPair.b.val;
        xorloc = bestPair.a.val;
      } else if (bestPair.b.val > bestPair.a.val && bestPair.b.val - bestPair.a.val === 8) {
        xorloc = bestPair.a.val;
        sumloc = bestPair.b.val;
      }
    }

    const isExternal = sumloc < start || sumloc > matchedEnd;
    const algo: RomChecksumAlgo =
      isExternal ? 'alt2' : start === 0 && matchedEnd === romEnd ? 'std' : 'alt';
    const key = `${start}:${matchedEnd}:${Math.min(sumloc, xorloc)}:${Math.max(sumloc, xorloc)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    found.push({
      id: `sh2_${algo}_${sumloc.toString(16)}`,
      label: algo.toUpperCase(),
      algo,
      start,
      end: matchedEnd,
      sumloc,
      xorloc,
      routinePc: pc,
      source: 'auto-sh2-code',
    });

    if (found.length >= 3) break;
  }

  found.sort((a, b) => a.end - a.start - (b.end - b.start));
  return found;
}

function isTrivialWordBlock(sum: number, xor: number, wordCount: number): boolean {
  if (sum === 0 && xor === 0) return true;
  if (xor === 0xffffffff || xor === 0) {
    if (sum === ((0xffffffff * wordCount) >>> 0) || sum === 0) return true;
  }
  return false;
}

/**
 * Exact O(N) mathematical solver for Nissan Hitachi ECUs:
 * - SH7055 / SH7058 / SH7059 / SH7253x / SH72543 (Big-Endian 32-bit `std` / `alt` / `alt2` / `sum5aa5`)
 * - Gen3 RH850 R7F701202 / R7F701205 / R7F701216 2 MB & 4 MB (`std_le` / `alt_le` / `alt2_le` / `sum5aa5_le` / `crc32_le` / `crc32_be`)
 * - Plus SuperH-2 machine-code routine discovery & BE/LE descriptor scanning for already-modified ROMs.
 */
export function autoDetectNissanRegions(
  bytes: Uint8Array,
  sourceTag: 'auto-valid' | 'stock-ref' = 'auto-valid'
): RomChecksumRegion[] {
  const len = bytes.length;
  if (len < 0x1000 || (len & 3) !== 0) return [];

  const found: RomChecksumRegion[] = [];
  const seenKey = new Set<string>();
  const addUnique = (r: RomChecksumRegion) => {
    const key = `${r.algo}:${r.start}:${r.end}:${r.sumloc}:${r.xorloc}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    found.push(r);
  };

  const romEnd = len - 1;
  const rawRanges: Array<[number, number]> = [
    [0x0, romEnd],
    [0x1000, romEnd],
    [0x2000, romEnd],
    [0x4000, romEnd],
    [0x8000, romEnd],
    [0x8204, romEnd],
    [0x10000, romEnd],
    [0x20000, romEnd],
    // Tail-excluded ranges (checksum stored right after end)
    [0x0, len - 5],
    [0x0, len - 9],
    [0x0, len - 0x101],
    [0x0, len - 0x401],
    [0x0, len - 0x801],
    [0x0, len - 0x1001],
    // Common Nissan SH7055 / MEC31-37 calibration sub-blocks
    [0x0, 0x7fff],
    [0x0, 0xffff],
    [0x1000, 0x7fff],
    [0x4000, 0xffff],
    [0x6000, 0xffff],
    [0x8000, 0xffff],
    [0x8000, 0x1ffff],
  ];

  // Toyota Denso NEC 76F00xx (992 KB / 1 MB / 1.25 MB / 1.5 MB) & Gen2/Gen3 2 MB / 4 MB blocks
  if (len >= 0x80000) {
    rawRanges.push(
      [0x0, 0xb7fff],
      [0x0, 0xf7fff],
      [0x10000, 0xf7fff],
      [0x0, 0x13ffff],
      [0x10000, 0x13ffff],
      [0x20000, 0x13ffff],
      [0x0, 0x17ffff],
      [0x10000, 0x17ffff]
    );
  }
  if (len >= 0x100000) {
    rawRanges.push(
      [0x40000, romEnd],
      [0x80000, romEnd],
      [0x100000, romEnd],
      [0x200000, romEnd],
      [0x300000, romEnd],
      [0x10000, len - 5],
      [0x20000, len - 5],
      [0x40000, len - 5],
      [0x80000, len - 5],
      [0x100000, len - 5],
      [0x200000, len - 5],
      [0x300000, len - 5],
      [0x10000, len - 9],
      [0x20000, len - 9],
      [0x40000, len - 9],
      [0x100000, len - 9],
      [0x200000, len - 9],
      [0x0, len - 0x2001],
      [0x0, len - 0x4001],
      [0x0, len - 0x10001],
      [0x10000, len - 0x10001],
      [0x20000, len - 0x10001],
      [0x0, 0xfffff],
      [0x0, 0x1fffff],
      [0x100000, 0x1fffff],
      [0x200000, 0x2fffff],
      [0x200000, 0x3fffff],
      [0x300000, 0x3fffff],
      [0x0, 0x3effff],
      [0x0, 0x3f7fff],
      [0x0, 0x3fbfff],
      [0x0, 0x3fdfff],
      [0x0, 0x3fefff],
      [0x20000, 0x1fffff],
      [0x20000, 0x3effff],
      [0x20000, 0x3f7fff],
      [0x20000, 0x3fbfff],
      [0x20000, 0x3fdfff],
      [0x20000, 0x3fefff]
    );
  }

  const rangeSeen = new Set<string>();
  const ranges: Array<[number, number]> = [];
  for (const [s, e] of rawRanges) {
    if (s < 0 || e <= s + 0x0fff || e >= len || ((e + 1) & 3) !== 0) continue;
    const k = `${s}:${e}`;
    if (rangeSeen.has(k)) continue;
    rangeSeen.add(k);
    ranges.push([s, e]);
  }

  // O(N) Single-pass prefix arrays for BE & LE 32-bit words
  const wordCount = len >>> 2;
  const prefBeSum = new Uint32Array(wordCount + 1);
  const prefBeXor = new Uint32Array(wordCount + 1);
  const prefLeSum = new Uint32Array(wordCount + 1);
  const prefLeXor = new Uint32Array(wordCount + 1);

  let runBeSum = 0;
  let runBeXor = 0;
  let runLeSum = 0;
  let runLeXor = 0;
  for (let wi = 0; wi < wordCount; wi++) {
    const off = wi << 2;
    const b0 = bytes[off];
    const b1 = bytes[off + 1];
    const b2 = bytes[off + 2];
    const b3 = bytes[off + 3];
    const wBe = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
    const wLe = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
    runBeSum = (runBeSum + wBe) >>> 0;
    runBeXor = (runBeXor ^ wBe) >>> 0;
    runLeSum = (runLeSum + wLe) >>> 0;
    runLeXor = (runLeXor ^ wLe) >>> 0;
    prefBeSum[wi + 1] = runBeSum;
    prefBeXor[wi + 1] = runBeXor;
    prefLeSum[wi + 1] = runLeSum;
    prefLeXor[wi + 1] = runLeXor;
  }

  interface InternalTarget {
    start: number;
    end: number;
    isLe: boolean;
    expectedS: number;
    expectedX: number;
    sOffsets: number[];
    xOffsets: number[];
  }
  const internalTargets: InternalTarget[] = [];
  const beWanted = new Set<number>();
  const leWanted = new Set<number>();

  // 1) Evaluate all ranges in O(1) each for external pairs + build single-pass lookup for internal STD/ALT pairs
  for (const [start, end] of ranges) {
    const wStart = start >>> 2;
    const wEndExcl = (end + 1) >>> 2;
    const spanWords = wEndExcl - wStart;

    for (const isLe of [false, true] as const) {
      const pSum = isLe ? prefLeSum : prefBeSum;
      const pXor = isLe ? prefLeXor : prefBeXor;
      const readW = isLe ? readLeU32 : readBeU32;
      const totalSum = (pSum[wEndExcl] - pSum[wStart]) >>> 0;
      const totalXor = (pXor[wEndExcl] ^ pXor[wStart]) >>> 0;

      const expectedS = totalXor >>> 0;
      const expectedX = (totalSum - expectedS - expectedS) >>> 0;

      const trivialInternal =
        expectedS === expectedX || isTrivialWordBlock(expectedS, expectedX, spanWords);
      if (!trivialInternal) {
        internalTargets.push({
          start,
          end,
          isLe,
          expectedS,
          expectedX,
          sOffsets: [],
          xOffsets: [],
        });
        if (isLe) {
          leWanted.add(expectedS);
          leWanted.add(expectedX);
        } else {
          beWanted.add(expectedS);
          beWanted.add(expectedX);
        }
      }

      // Check external header pair right BEFORE `start` AND footer right AFTER `end` (alt2 / alt2_le)
      if (!isTrivialWordBlock(totalSum, totalXor, spanWords)) {
        const extPairs: Array<[number, number]> = [];
        if (start >= 8) {
          extPairs.push([start - 4, start - 8], [start - 8, start - 4]);
        }
        if (start >= 12) {
          extPairs.push([start - 4, start - 12], [start - 12, start - 4]);
        }
        if (end + 8 < len) {
          const p1 = end + 1;
          const p2 = end + 5;
          extPairs.push([p1, p2], [p2, p1]);
        }
        for (const [sOff, xOff] of extPairs) {
          if (readW(bytes, sOff) === totalSum && readW(bytes, xOff) === totalXor) {
            const algo: RomChecksumAlgo = isLe ? 'alt2_le' : 'alt2';
            const candidate: RomChecksumRegion = {
              id: `${algo}_${start.toString(16)}_${sOff.toString(16)}`,
              label: isLe ? 'ALT2 LE' : 'ALT2',
              algo,
              start,
              end,
              sumloc: sOff,
              xorloc: xOff,
              source: sourceTag,
            };
            if (evaluateRomChecksumRegion(bytes, candidate).valid) {
              addUnique(candidate);
              break;
            }
          }
        }
      }
    }
  }

  // Single O(N) sweep to match all non-trivial internal (expectedS, expectedX) pairs
  if (beWanted.size > 0 || leWanted.size > 0) {
    const beHits = new Map<number, number[]>();
    const leHits = new Map<number, number[]>();

    for (let wi = 0; wi < wordCount; wi++) {
      const off = wi << 2;
      if (beWanted.size > 0) {
        const wBe =
          ((bytes[off] << 24) |
            (bytes[off + 1] << 16) |
            (bytes[off + 2] << 8) |
            bytes[off + 3]) >>>
          0;
        if (beWanted.has(wBe)) {
          const list = beHits.get(wBe);
          if (list) {
            if (list.length < 32) list.push(off);
          } else {
            beHits.set(wBe, [off]);
          }
        }
      }
      if (leWanted.size > 0) {
        const wLe =
          (bytes[off] |
            (bytes[off + 1] << 8) |
            (bytes[off + 2] << 16) |
            (bytes[off + 3] << 24)) >>>
          0;
        if (leWanted.has(wLe)) {
          const list = leHits.get(wLe);
          if (list) {
            if (list.length < 32) list.push(off);
          } else {
            leHits.set(wLe, [off]);
          }
        }
      }
    }

    for (const t of internalTargets) {
      const hitMap = t.isLe ? leHits : beHits;
      const sRaw = hitMap.get(t.expectedS);
      const xRaw = hitMap.get(t.expectedX);
      if (!sRaw || !xRaw) continue;
      const sOffsets = sRaw.filter((o) => o >= t.start && o <= t.end - 3);
      const xOffsets = xRaw.filter((o) => o >= t.start && o <= t.end - 3);
      if (sOffsets.length === 0 || xOffsets.length === 0) continue;

      let bestS = sOffsets[0];
      let bestX = xOffsets[0];
      let bestDist = Math.abs(bestS - bestX);
      for (const so of sOffsets) {
        for (const xo of xOffsets) {
          const d = Math.abs(so - xo);
          if (d < bestDist) {
            bestDist = d;
            bestS = so;
            bestX = xo;
          }
        }
      }
      const isFullRom = t.start === 0 && t.end === romEnd;
      const algo: RomChecksumAlgo = t.isLe
        ? isFullRom
          ? 'std_le'
          : 'alt_le'
        : isFullRom
          ? 'std'
          : 'alt';
      const candidate: RomChecksumRegion = {
        id: `${algo}_${t.start.toString(16)}_${bestS.toString(16)}`,
        label: t.isLe
          ? isFullRom
            ? 'STD LE'
            : `ALT LE ${formatOffsetHex(t.start)}`
          : isFullRom
            ? 'STD'
            : `ALT ${formatOffsetHex(t.start)}`,
        algo,
        start: t.start,
        end: t.end,
        sumloc: bestS,
        xorloc: bestX,
        source: sourceTag,
      };
      if (evaluateRomChecksumRegion(bytes, candidate).valid) {
        addUnique(candidate);
      }
    }
  }

  // 2) Check 32-bit 0x5AA5A55A & Two's-Complement 0-Sum footers (BE & LE) across SuperH/V850/RH850 blocks
  if (found.length === 0) {
    if (runBeSum === SH_TARGET_MAGIC) {
      addUnique({
        id: 'sum5aa5_full',
        label: 'SH 5AA5',
        algo: 'sum5aa5',
        start: 0,
        end: romEnd,
        sumloc: len - 4,
        xorloc: 0,
        targetConst: SH_TARGET_MAGIC,
        source: sourceTag,
      });
    } else if (runLeSum === SH_TARGET_MAGIC) {
      addUnique({
        id: 'sum5aa5_le_full',
        label: 'RH 5AA5 LE',
        algo: 'sum5aa5_le',
        start: 0,
        end: romEnd,
        sumloc: len - 4,
        xorloc: 0,
        targetConst: SH_TARGET_MAGIC,
        source: sourceTag,
      });
    } else {
      const zeroSumStarts = [0x0, 0x8000, 0x10000, 0x20000].filter((s) => s + 0x1000 <= len);
      for (const zStart of zeroSumStarts) {
        const wS = zStart >>> 2;
        const sumBeSeg = (prefBeSum[wordCount] - prefBeSum[wS]) >>> 0;
        const xorBeSeg = (prefBeXor[wordCount] ^ prefBeXor[wS]) >>> 0;
        const storedTailBe = readBeU32(bytes, len - 4);
        if (
          sumBeSeg === 0 &&
          xorBeSeg !== 0 &&
          storedTailBe !== 0 &&
          storedTailBe !== 0xffffffff
        ) {
          addUnique({
            id: `sum0_be_${zStart.toString(16)}`,
            label: zStart === 0 ? 'SUM0 BE' : `SUM0 BE ${formatOffsetHex(zStart)}`,
            algo: 'sum0_be',
            start: zStart,
            end: romEnd,
            sumloc: len - 4,
            xorloc: 0,
            source: sourceTag,
          });
          break;
        }
        const sumLeSeg = (prefLeSum[wordCount] - prefLeSum[wS]) >>> 0;
        const xorLeSeg = (prefLeXor[wordCount] ^ prefLeXor[wS]) >>> 0;
        const storedTailLe = readLeU32(bytes, len - 4);
        if (
          sumLeSeg === 0 &&
          xorLeSeg !== 0 &&
          storedTailLe !== 0 &&
          storedTailLe !== 0xffffffff
        ) {
          addUnique({
            id: `sum0_le_${zStart.toString(16)}`,
            label: zStart === 0 ? 'SUM0 LE' : `SUM0 LE ${formatOffsetHex(zStart)}`,
            algo: 'sum0_le',
            start: zStart,
            end: romEnd,
            sumloc: len - 4,
            xorloc: 0,
            source: sourceTag,
          });
          break;
        }
      }
    }
  }

  // 3) Check IEEE 802.3 CRC-32 (`crc32_le` / `crc32_be`) across Toyota Denso & Nissan Gen3 RH850 blocks
  if (found.length === 0 && len >= 0x80000) {
    const crcBlocks: Array<{ start: number; end: number; sumlocs: number[]; label: string }> = [
      { start: 0x0, end: len - 5, sumlocs: [len - 4], label: 'CRC32 FULL' },
      { start: 0x8000, end: len - 5, sumlocs: [len - 4], label: 'CRC32 8K' },
      { start: 0x10000, end: len - 5, sumlocs: [len - 4], label: 'CRC32 APP' },
      { start: 0x20000, end: len - 5, sumlocs: [len - 4], label: 'CRC32 CAL' },
      { start: 0x40000, end: len - 5, sumlocs: [len - 4], label: 'CRC32 40K' },
      { start: 0x80000, end: len - 5, sumlocs: [len - 4], label: 'CRC32 80K' },
      { start: 0x100000, end: len - 5, sumlocs: [len - 4], label: 'CRC32 HI' },
      { start: 0x200000, end: len - 5, sumlocs: [len - 4], label: 'CRC32 H2' },
    ];
    if (len >= 0x400000) {
      crcBlocks.push(
        { start: 0x20000, end: 0x3effff, sumlocs: [0x3efffc, 0x3f0000, len - 4], label: 'CRC32 CAL' },
        { start: 0x0, end: 0x1ffffb, sumlocs: [0x1ffffc], label: 'CRC32 B0' },
        { start: 0x200000, end: 0x3ffffb, sumlocs: [0x3ffffc], label: 'CRC32 B1' }
      );
    }
    for (const blk of crcBlocks) {
      if (blk.end <= blk.start || blk.end >= len) continue;
      for (const sumloc of blk.sumlocs) {
        if (sumloc < 0 || sumloc + 4 > len) continue;
        const storedLe = readLeU32(bytes, sumloc);
        const storedBe = readBeU32(bytes, sumloc);
        if (
          (storedLe === 0 || storedLe === 0xffffffff) &&
          (storedBe === 0 || storedBe === 0xffffffff)
        ) {
          continue;
        }
        const calcCrc = computeCrc32RangeWithSkips(bytes, blk.start, blk.end, [sumloc]);
        if (storedLe === calcCrc) {
          addUnique({
            id: `crc32_le_${blk.start.toString(16)}_${sumloc.toString(16)}`,
            label: `${blk.label} LE`,
            algo: 'crc32_le',
            start: blk.start,
            end: blk.end,
            sumloc,
            xorloc: 0,
            source: sourceTag,
          });
        } else if (storedBe === calcCrc) {
          addUnique({
            id: `crc32_be_${blk.start.toString(16)}_${sumloc.toString(16)}`,
            label: `${blk.label} BE`,
            algo: 'crc32_be',
            start: blk.start,
            end: blk.end,
            sumloc,
            xorloc: 0,
            source: sourceTag,
          });
        }
      }
    }
  }

  // 4) On modified ROMs where checksums are currently broken:
  //    a) Run SuperH-2 machine-code `ck_std` routine scanner
  if (found.length === 0 && sourceTag === 'auto-valid') {
    const codeFound = scanSh2ChecksumRoutines(bytes);
    for (const r of codeFound) {
      addUnique(r);
    }
  }

  //    b) Scan for explicit 16-byte checksum descriptor structs (BE and LE): [start, end, sumloc, xorloc]
  if (found.length === 0 && sourceTag === 'auto-valid') {
    const validStarts = new Set([
      0x0,
      0x1000,
      0x2000,
      0x8000,
      0x8204,
      0x10000,
      0x20000,
      0x40000,
      0x80000,
      0x100000,
      0x200000,
    ]);
    for (let i = 0; i + 16 <= len; i += 4) {
      for (const isLe of [false, true] as const) {
        const readW = isLe ? readLeU32 : readBeU32;
        const dStart = readW(bytes, i);
        if (!validStarts.has(dStart)) continue;
        const dEnd = readW(bytes, i + 4);
        const endValid =
          dEnd === romEnd ||
          dEnd === len - 4 ||
          (len >= 0x200000 && (dEnd === 0x1fffff || dEnd === 0x3effff || dEnd === 0x3fffff));
        if (!endValid || dEnd <= dStart + 0x1000) continue;

        const dSum = readW(bytes, i + 8);
        const dXor = readW(bytes, i + 12);
        if (
          (dSum & 3) !== 0 ||
          (dXor & 3) !== 0 ||
          dSum === dXor ||
          dSum < 0x100 ||
          dXor < 0x100 ||
          dSum + 4 > len ||
          dXor + 4 > len
        ) {
          continue;
        }
        const dist = Math.abs(dSum - dXor);
        if (dist !== 4 && dist !== 8) continue;
        const normEnd = dEnd === len - 4 ? romEnd : dEnd;
        const algo: RomChecksumAlgo = isLe
          ? dStart === 0 && normEnd === romEnd
            ? 'std_le'
            : 'alt_le'
          : dStart === 0 && normEnd === romEnd
            ? 'std'
            : 'alt';
        addUnique({
          id: `desc_${algo}_${dStart.toString(16)}_${dSum.toString(16)}`,
          label: isLe
            ? dStart === 0
              ? 'STD LE'
              : 'ALT LE'
            : dStart === 0
              ? 'STD'
              : 'ALT',
          algo,
          start: dStart,
          end: normEnd,
          sumloc: dSum,
          xorloc: dXor,
          source: 'auto-descriptor',
        });
        if (found.length >= 2) break;
      }
      if (found.length >= 2) break;
    }
  }

  // 5) Sort inner (smaller) regions before outer full-ROM region so corrections cascade properly
  found.sort((a, b) => a.end - a.start - (b.end - b.start));
  return found.slice(0, 3);
}

/**
 * Parses one or more RomRaider-format `<checksum ... />` XML definition lines.
 * Example:
 *   `<checksum type="std" start="0" end="0x7FFFF" sumloc="0x6500" xorloc="0x64F8" />`
 */
export function parseRomRaiderChecksumXml(
  input: string,
  romLength: number
): { regions: RomChecksumRegion[]; error?: string } {
  const tags = input.match(/<checksum\b[^>]*>/gi);
  if (!tags || tags.length === 0) {
    return {
      regions: [],
      error:
        'No <checksum ... /> tag found. Example: <checksum type="std" start="0" end="0x7FFFF" sumloc="0x6500" xorloc="0x64F8" />',
    };
  }

  const regions: RomChecksumRegion[] = [];
  for (let idx = 0; idx < tags.length; idx++) {
    const tag = tags[idx];
    const attrs: Record<string, string> = {};
    const attrRe = /([a-zA-Z0-9_-]+)\s*=\s*["']([^"']+)["']/g;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(tag)) !== null) {
      attrs[m[1].toLowerCase()] = m[2].trim();
    }

    const rawType = (attrs.type ?? 'std').toLowerCase();
    const isLeAttr = (attrs.endian ?? '').toLowerCase() === 'le' || rawType.endsWith('_le');
    let algo: RomChecksumAlgo;
    if (rawType.includes('mp32') || rawType.includes('multipoint') || rawType.includes('me7')) {
      algo = rawType.includes('be') && !isLeAttr ? 'mp32_be' : 'mp32_le';
    } else if (rawType.includes('crc32')) {
      algo = rawType.includes('be') && !isLeAttr ? 'crc32_be' : 'crc32_le';
    } else if (rawType.includes('sum0') || rawType.includes('twoscomp') || rawType.includes('comp0')) {
      algo = isLeAttr ? 'sum0_le' : 'sum0_be';
    } else if (rawType.includes('subaru') || rawType.includes('5aa5')) {
      algo = isLeAttr ? 'sum5aa5_le' : 'sum5aa5';
    } else if (rawType.startsWith('alt2')) {
      algo = isLeAttr ? 'alt2_le' : 'alt2';
    } else if (rawType.startsWith('alt')) {
      algo = isLeAttr ? 'alt_le' : 'alt';
    } else {
      algo = isLeAttr ? 'std_le' : 'std';
    }

    const start = parseHexOrDecOffset(attrs.start ?? '0');
    const end = parseHexOrDecOffset(attrs.end ?? (romLength - 1).toString(16));
    const sumloc = parseHexOrDecOffset(attrs.sumloc ?? attrs.comploc ?? attrs.crcloc ?? '');
    const xorloc = isSingleWordRomAlgo(algo)
      ? 0
      : parseHexOrDecOffset(attrs.xorloc ?? '');

    if (start === null || end === null || sumloc === null || xorloc === null) {
      return {
        regions: [],
        error: `Tag #${idx + 1} is missing valid hex addresses (start, end, sumloc${isSingleWordRomAlgo(algo) ? '' : ', xorloc'}).`,
      };
    }

    const skiplocs: number[] = [];
    if (attrs.skiploc) {
      for (const part of attrs.skiploc.split(/[\s,;]+/)) {
        if (!part) continue;
        const parsed = parseHexOrDecOffset(part);
        if (parsed === null) {
          return {
            regions: [],
            error: `Invalid skiploc address "${part}" in tag #${idx + 1}.`,
          };
        }
        skiplocs.push(parsed);
      }
    }

    const region: RomChecksumRegion = {
      id: `xml_${algo}_${idx}_${sumloc.toString(16)}`,
      label: algo.toUpperCase().replace(/_/g, ' '),
      algo,
      start,
      end: end === romLength ? romLength - 1 : end,
      sumloc,
      xorloc,
      skiplocs: skiplocs.length > 0 ? skiplocs : undefined,
      targetConst:
        algo === 'sum5aa5' || algo === 'sum5aa5_le' ? SH_TARGET_MAGIC : undefined,
      source: 'xml',
    };

    const err = validateRomChecksumRegion(region, romLength);
    if (err) {
      return { regions: [], error: `Tag #${idx + 1}: ${err}` };
    }
    regions.push(region);
  }

  regions.sort((a, b) => a.end - a.start - (b.end - b.start));
  return { regions };
}

/**
 * Applies genuine 32-bit BE/LE checksum correction to a cloned ROM buffer.
 * Inner (smaller) regions update BEFORE outer full-ROM regions so nested
 * checksums are all mathematically valid.
 * Only the exact 4-byte checksum DWORDs are modified; all other flash bytes
 * remain 100% untouched.
 */
export function applyRealChecksumCorrection(
  bytes: Uint8Array,
  regions: RomChecksumRegion[]
): RomChecksumCorrectionOutput {
  const ordered = [...regions].sort(
    (a, b) => a.end - a.start - (b.end - b.start)
  );
  const beforeResults = ordered.map((r) => evaluateRomChecksumRegion(bytes, r));

  const patchedBytes = new Uint8Array(bytes);
  const diffs: RomChecksumPatchDiff[] = [];

  for (const region of ordered) {
    const ev = evaluateRomChecksumRegion(patchedBytes, region);
    const writeWord = isLittleEndianRomAlgo(region.algo) ? writeLeU32 : writeBeU32;

    if (isSingleWordRomAlgo(region.algo)) {
      if (ev.storedSum !== ev.calcSum) {
        writeWord(patchedBytes, region.sumloc, ev.calcSum);
        diffs.push({
          offset: region.sumloc,
          label: isCrc32RomAlgo(region.algo)
            ? `${region.label} CRC32`
            : `${region.label} COMP`,
          before: ev.storedSum,
          after: ev.calcSum,
        });
      }
      continue;
    }

    if (ev.storedSum !== ev.calcSum) {
      writeWord(patchedBytes, region.sumloc, ev.calcSum);
      diffs.push({
        offset: region.sumloc,
        label: `${region.label} SUM`,
        before: ev.storedSum,
        after: ev.calcSum,
      });
    }
    if (ev.storedXor !== ev.calcXor) {
      writeWord(patchedBytes, region.xorloc, ev.calcXor);
      diffs.push({
        offset: region.xorloc,
        label: `${region.label} XOR`,
        before: ev.storedXor,
        after: ev.calcXor,
      });
    }
  }

  // Re-verify EVERY region after writing all patches
  const afterResults = ordered.map((r) =>
    evaluateRomChecksumRegion(patchedBytes, r)
  );
  const allValid = afterResults.every((r) => r.valid);

  return {
    patchedBytes,
    beforeResults,
    afterResults,
    allValid,
    diffs,
  };
}

/**
 * Converts real 32-bit ROM checksum evaluations into Firestore-compliant
 * `ChecksumBlock[]` (max 6 entries, exact 6 keys, label <= 32 chars, hex <= 16 chars).
 */
export function romResultsToChecksumBlocks(
  results: RomChecksumEvalResult[],
  markFixedFrom?: RomChecksumEvalResult[]
): ChecksumBlock[] {
  const blocks: ChecksumBlock[] = [];

  for (let idx = 0; idx < results.length; idx++) {
    const res = results[idx];
    const prev = markFixedFrom?.[idx];
    const prefix = res.region.label.slice(0, 10);

    if (isSingleWordRomAlgo(res.region.algo)) {
      if (blocks.length >= 6) break;
      const tag = isCrc32RomAlgo(res.region.algo) ? 'CRC32' : prefix;
      blocks.push({
        id: `rom_${idx}_sum`.slice(0, 32),
        label: `${tag} @${formatOffsetHex(res.region.sumloc)}`.slice(0, 32),
        originalHex: formatHex32(prev ? prev.storedSum : res.storedSum),
        currentHex: formatHex32(res.storedSum),
        expectedHex: formatHex32(res.calcSum),
        status: res.sumOk ? 'ok' : 'bad',
      });
      continue;
    }

    if (blocks.length + 2 > 6) break;
    const isMultipoint = res.region.algo === 'mp32_le' || res.region.algo === 'mp32_be';
    blocks.push({
      id: `rom_${idx}_sum`.slice(0, 32),
      label: `${prefix} SUM @${formatOffsetHex(res.region.sumloc)}`.slice(0, 32),
      originalHex: formatHex32(prev ? prev.storedSum : res.storedSum),
      currentHex: formatHex32(res.storedSum),
      expectedHex: formatHex32(res.calcSum),
      status: res.sumOk ? 'ok' : 'bad',
    });
    blocks.push({
      id: `rom_${idx}_xor`.slice(0, 32),
      label: `${prefix} ${isMultipoint ? '~SUM' : 'XOR'} @${formatOffsetHex(res.region.xorloc)}`.slice(0, 32),
      originalHex: formatHex32(prev ? prev.storedXor : res.storedXor),
      currentHex: formatHex32(res.storedXor),
      expectedHex: formatHex32(res.calcXor),
      status: res.xorOk ? 'ok' : 'bad',
    });
  }

  return blocks;
}

/**
 * Builds a valid synthetic 512 KB Nissan Hitachi SH7055 sample ROM with a real
 * SH-2 big-endian reset vector, ASCII metadata, and genuine verified 32-bit STD
 * (`sumloc=0x6500`, `xorloc=0x64F8`) checksums for bench demonstration/testing.
 */
export function buildSampleValidSh7055Rom(corruptChecksum = false): Uint8Array {
  const bytes = new Uint8Array(524_288);
  // SH7055 big-endian reset PC (0x00000400) & SP (0xFFFF9FFC)
  writeBeU32(bytes, 0x0000, 0x00000400);
  writeBeU32(bytes, 0x0004, 0xffff9ffc);
  // Deterministic filler data
  let state = 0x7055c301 >>> 0;
  for (let i = 0x0020; i < bytes.length; i += 4) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    writeBeU32(bytes, i, state);
  }
  const fid = new TextEncoder().encode('HITACHI SH7055 705513N MEC32-240 23710-8J500 ');
  bytes.set(fid, 0x1000);

  const region: RomChecksumRegion = {
    id: 'std_0_6500',
    label: 'STD',
    algo: 'std',
    start: 0x0,
    end: 0x7ffff,
    sumloc: 0x6500,
    xorloc: 0x64f8,
    source: 'auto-valid',
  };
  const fixed = applyRealChecksumCorrection(bytes, [region]);
  if (corruptChecksum) {
    fixed.patchedBytes[0x12340] ^= 0x17;
  }
  return fixed.patchedBytes;
}

/**
 * Builds a valid synthetic 4 MB (4,194,304-byte) Nissan Altima L34 Hitachi Gen3 RH850
 * (`23703-6CA3A` / `23710-6CF0A`) binary with Renesas RH850 LE `jr disp22` vectors
 * and genuine verified 32-bit LE `std_le` (or `crc32_le`) checksums for testing.
 */
export function buildSampleValidRh850AltimaRom(options?: {
  corruptChecksum?: boolean;
  mode?: 'std_le' | 'crc32_le';
}): Uint8Array {
  const bytes = new Uint8Array(4_194_304);
  const mode = options?.mode ?? 'std_le';
  // RH850 LE `jr disp22` vector entries at 0x00..0x80
  for (let vec = 0; vec <= 0x80; vec += 0x10) {
    const disp = (0x1000 + vec - vec) >>> 1;
    const hw0 = 0x0780 | ((disp >> 16) & 0x3f);
    const hw1 = disp & 0xffff;
    bytes[vec] = hw0 & 0xff;
    bytes[vec + 1] = (hw0 >>> 8) & 0xff;
    bytes[vec + 2] = hw1 & 0xff;
    bytes[vec + 3] = (hw1 >>> 8) & 0xff;
  }
  let state = 0x6ca3a6cf >>> 0;
  for (let i = 0x0100; i < bytes.length; i += 4) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    writeLeU32(bytes, i, state);
  }
  const fid = new TextEncoder().encode(
    'NISSAN HITACHI GEN3 RH850 R7F701205 BED590-100 23703-6CA3A 23710-6CF0A ALTIMA '
  );
  bytes.set(fid, 0x8000);

  const region: RomChecksumRegion =
    mode === 'crc32_le'
      ? {
          id: 'crc32_le_0_3ffffc',
          label: 'CRC32 FULL LE',
          algo: 'crc32_le',
          start: 0x0,
          end: 0x3ffffb,
          sumloc: 0x3ffffc,
          xorloc: 0,
          source: 'auto-valid',
        }
      : {
          id: 'std_le_0_3ffff8',
          label: 'STD LE',
          algo: 'std_le',
          start: 0x0,
          end: 0x3fffff,
          sumloc: 0x3ffff8,
          xorloc: 0x3ffffc,
          source: 'auto-valid',
        };
  if (mode === 'std_le') {
    // Embed 16-byte LE checksum descriptor [start, end, sumloc, xorloc] like Hitachi Gen3 flash tables
    writeLeU32(bytes, 0x2000, region.start);
    writeLeU32(bytes, 0x2004, region.end);
    writeLeU32(bytes, 0x2008, region.sumloc);
    writeLeU32(bytes, 0x200c, region.xorloc);
  }
  const fixed = applyRealChecksumCorrection(bytes, [region]);
  if (options?.corruptChecksum) {
    fixed.patchedBytes[0x120400] ^= 0x5a;
  }
  return fixed.patchedBytes;
}

export const autoDetectRomChecksumRegions = autoDetectNissanRegions;

/**
 * Builds a valid synthetic 1,310,720-byte (1280 KB) Toyota Land Cruiser 200 / LX570 / Tundra
 * Denso 3UR-FE (89661-0CF80 / 89663-0CC90, NEC 76F0085 / 76F0196) binary with V850 `jr disp22`
 * vectors and real verified 32-bit checksums (`sum0_be`, `sum5aa5`, or `crc32_be`) for testing.
 */
export function buildSampleValidToyotaDenso3UrRom(options?: {
  corruptChecksum?: boolean;
  mode?: 'sum0_be' | 'sum5aa5' | 'crc32_be';
}): Uint8Array {
  const bytes = new Uint8Array(1_310_720);
  const mode = options?.mode ?? 'sum0_be';
  for (let vec = 0; vec <= 0x80; vec += 0x10) {
    const disp = (0x1000 + vec - vec) >>> 1;
    const hw0 = 0x0780 | ((disp >> 16) & 0x3f);
    const hw1 = disp & 0xffff;
    bytes[vec] = hw0 & 0xff;
    bytes[vec + 1] = (hw0 >>> 8) & 0xff;
    bytes[vec + 2] = hw1 & 0xff;
    bytes[vec + 3] = (hw1 >>> 8) & 0xff;
  }
  let state = 0x30cc90f8 >>> 0;
  for (let i = 0x0100; i < bytes.length; i += 4) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    writeBeU32(bytes, i, state);
  }
  const fid = new TextEncoder().encode(
    'TOYOTA DENSO 89661-0CF80 89663-0CC90 3UR-FE 76F0085 76F0196 '
  );
  bytes.set(fid, 0x4000);
  // Leave a clean 2 KB 0xFF calibration slack area before footer for ATCAL1 if edited
  bytes.fill(0xff, bytes.length - 0x2000, bytes.length - 4);

  const region: RomChecksumRegion =
    mode === 'crc32_be'
      ? {
          id: 'crc32_be_3ur',
          label: 'CRC32 FULL BE',
          algo: 'crc32_be',
          start: 0x0,
          end: bytes.length - 5,
          sumloc: bytes.length - 4,
          xorloc: 0,
          source: 'auto-valid',
        }
      : mode === 'sum5aa5'
        ? {
            id: 'sum5aa5_3ur',
            label: 'DENSO 5AA5',
            algo: 'sum5aa5',
            start: 0x0,
            end: bytes.length - 1,
            sumloc: bytes.length - 4,
            xorloc: 0,
            targetConst: SH_TARGET_MAGIC,
            source: 'auto-valid',
          }
        : {
            id: 'sum0_be_3ur',
            label: 'SUM0 BE',
            algo: 'sum0_be',
            start: 0x0,
            end: bytes.length - 1,
            sumloc: bytes.length - 4,
            xorloc: 0,
            source: 'auto-valid',
          };

  const fixed = applyRealChecksumCorrection(bytes, [region]);
  if (options?.corruptChecksum) {
    fixed.patchedBytes[0x40000] ^= 0x5a;
  }
  return fixed.patchedBytes;
}
