import { EcuDefinition } from '../types/ztune';
import {
  RomChecksumAlgo,
  RomChecksumRegion,
  autoDetectNissanRegions,
  computeCrc32RangeWithSkips,
  evaluateRomChecksumRegion,
  formatOffsetHex,
  readBeU32,
  readLeU32,
} from './nissanChecksum';

/**
 * Normalizes TriCore PFLASH (0x80000000 / 0xA0000000), MPC5xx (0x00000000..0x00FFFFFF / 0xFFF00000),
 * or C167 (0x00800000) physical flash addresses into 0-based binary file offsets.
 */
function normalizeFlashAddress(addr: number, romLen: number): number | null {
  if (addr < romLen) return addr;
  // Infineon TriCore PFLASH0 / PFLASH1 cached & uncached segments
  if (addr >= 0x80000000 && addr < 0xc0000000) {
    const off = (addr & 0x01ffffff) >>> 0;
    if (off < romLen) return off;
  }
  // Infineon C167 / ST10 extended 800000h flash window
  if (addr >= 0x00800000 && addr < 0x01000000 && romLen <= 0x100000) {
    const off = (addr - 0x00800000) >>> 0;
    if (off < romLen) return off;
  }
  // Freescale MPC5xx / PowerPC mapped flash
  if (addr >= 0xfff00000 && romLen <= 0x100000) {
    const off = (addr - 0xfff00000) >>> 0;
    if (off < romLen) return off;
  }
  return null;
}

function isTrivialDword(val: number): boolean {
  const v = val >>> 0;
  return v === 0 || v === 0xffffffff || v === 0x55555555 || v === 0xaaaaaaaa;
}

/**
 * Scans OEM binaries for 16-byte Bosch/Siemens/Continental Multipoint Checksum Descriptor Tables:
 *   [startAddr, endAddr, storedSum32, storedInvSum32]
 * where `storedInvSum32 === (~storedSum32) >>> 0`, or 12-byte TriCore/Continental CRC-32 descriptors:
 *   [startAddr, endAddr, crcLocationOffset]
 */
function scanOemDescriptorChecksums(
  bytes: Uint8Array,
  sourceTag: 'auto-valid' | 'stock-ref'
): RomChecksumRegion[] {
  const len = bytes.length;
  if (len < 0x10000 || (len & 3) !== 0) return [];

  const found: RomChecksumRegion[] = [];
  const seen = new Set<string>();

  const addRegion = (r: RomChecksumRegion) => {
    const key = `${r.algo}:${r.start}:${r.end}:${r.sumloc}:${r.xorloc}`;
    if (seen.has(key)) return;
    if (evaluateRomChecksumRegion(bytes, r).valid) {
      seen.add(key);
      found.push(r);
    }
  };

  for (let off = 0; off + 16 <= len; off += 4) {
    // 1) Little-Endian check (TriCore EDC17/MED17/MG1/MD1/SIMOS/SID/C167 ME7/EDC15)
    const rawStartLe = readLeU32(bytes, off);
    const sLe = normalizeFlashAddress(rawStartLe, len);
    if (sLe !== null && (sLe & 0xfff) === 0) {
      const rawEndLe = readLeU32(bytes, off + 4);
      const eNormLe = normalizeFlashAddress(rawEndLe, len);
      const eLe = eNormLe === null && rawEndLe === rawStartLe + len ? len - 1 : eNormLe;
      if (
        eLe !== null &&
        eLe > sLe + 0x3fff &&
        eLe < len &&
        (((eLe + 1) & 3) === 0)
      ) {
        const w2 = readLeU32(bytes, off + 8);
        const w3 = readLeU32(bytes, off + 12);

        // Pattern A: Bosch ME7/EDC15/EDC17 multipoint [start, end, sum, ~sum]
        if (!isTrivialDword(w2) && w3 === (~w2 >>> 0)) {
          addRegion({
            id: `mp32_le_${sLe.toString(16)}_${off.toString(16)}`,
            label: `MP32 LE ${formatOffsetHex(sLe)}`,
            algo: 'mp32_le',
            start: sLe,
            end: eLe,
            sumloc: off + 8,
            xorloc: off + 12,
            source: sourceTag,
          });
        }

        // Pattern B: TriCore / Continental CRC-32 pointer descriptor [start, end, crcLoc]
        const crcLocLe = normalizeFlashAddress(w2, len);
        if (crcLocLe !== null && crcLocLe >= 0x100 && (crcLocLe & 3) === 0 && crcLocLe + 4 <= len) {
          const stored = readLeU32(bytes, crcLocLe);
          if (!isTrivialDword(stored)) {
            addRegion({
              id: `crc32_le_desc_${sLe.toString(16)}_${crcLocLe.toString(16)}`,
              label: `CRC32 DESC ${formatOffsetHex(sLe)}`,
              algo: 'crc32_le',
              start: sLe,
              end: eLe,
              sumloc: crcLocLe,
              xorloc: 0,
              source: sourceTag,
            });
          }
        }
      }
    }

    // 2) Big-Endian check (MPC5xx EDC16/MED9/Marelli/Denso)
    const rawStartBe = readBeU32(bytes, off);
    const sBe = normalizeFlashAddress(rawStartBe, len);
    if (sBe !== null && (sBe & 0xfff) === 0) {
      const rawEndBe = readBeU32(bytes, off + 4);
      const eNormBe = normalizeFlashAddress(rawEndBe, len);
      const eBe = eNormBe === null && rawEndBe === rawStartBe + len ? len - 1 : eNormBe;
      if (
        eBe !== null &&
        eBe > sBe + 0x3fff &&
        eBe < len &&
        (((eBe + 1) & 3) === 0)
      ) {
        const w2 = readBeU32(bytes, off + 8);
        const w3 = readBeU32(bytes, off + 12);

        if (!isTrivialDword(w2) && w3 === (~w2 >>> 0)) {
          addRegion({
            id: `mp32_be_${sBe.toString(16)}_${off.toString(16)}`,
            label: `MP32 BE ${formatOffsetHex(sBe)}`,
            algo: 'mp32_be',
            start: sBe,
            end: eBe,
            sumloc: off + 8,
            xorloc: off + 12,
            source: sourceTag,
          });
        }

        const crcLocBe = normalizeFlashAddress(w2, len);
        if (crcLocBe !== null && crcLocBe >= 0x100 && (crcLocBe & 3) === 0 && crcLocBe + 4 <= len) {
          const stored = readBeU32(bytes, crcLocBe);
          if (!isTrivialDword(stored)) {
            addRegion({
              id: `crc32_be_desc_${sBe.toString(16)}_${crcLocBe.toString(16)}`,
              label: `CRC32 BE ${formatOffsetHex(sBe)}`,
              algo: 'crc32_be',
              start: sBe,
              end: eBe,
              sumloc: crcLocBe,
              xorloc: 0,
              source: sourceTag,
            });
          }
        }
      }
    }

    if (found.length >= 6) break;
  }

  return found;
}

/**
 * Scans Bosch TriCore (EDC17/MED17/MEVD17/MG1/MD1), MPC5xx (EDC16/MED9),
 * Continental (SIMOS/SID/PCR/EMS), and Delphi (DCM/CRD) multi-sector flash layouts
 * for verified CRC-32 IEEE-802.3 or 32-bit two's-complement checksum blocks.
 */
function scanOemMultiSectorCrcAndSums(
  bytes: Uint8Array,
  sourceTag: 'auto-valid' | 'stock-ref'
): RomChecksumRegion[] {
  const len = bytes.length;
  if (len < 0x40000 || (len & 3) !== 0) return [];

  const candidateBlocks: Array<{ start: number; end: number; sumlocs: number[]; label: string }> = [
    // Calibration partition & ASW sector boundaries common across TriCore / AURIX / MPC5xx / C167
    { start: 0x0, end: 0x3ffff, sumlocs: [0x3fffc], label: 'BOOT 256K' },
    { start: 0x0, end: 0x7ffff, sumlocs: [0x7fffc], label: 'FLASH 512K' },
    { start: 0x0, end: 0xfffff, sumlocs: [0xffffc], label: 'BANK 1M' },
    { start: 0x20000, end: 0xfffff, sumlocs: [0xffffc, 0x20000], label: 'ASW 1M' },
    { start: 0x40000, end: 0xfffff, sumlocs: [0xffffc, 0x40000], label: 'CAL 1M' },
    { start: 0x80000, end: 0xfffff, sumlocs: [0xffffc], label: 'CAL HI 1M' },
    { start: 0x0, end: 0x17ffff, sumlocs: [0x17fffc], label: 'FLASH 1.5M' },
    { start: 0x100000, end: 0x17ffff, sumlocs: [0x17fffc], label: 'CAL 1.5M' },
    { start: 0x0, end: 0x1fffff, sumlocs: [0x1ffffc], label: 'BANK 2M' },
    { start: 0x100000, end: 0x1fffff, sumlocs: [0x1ffffc], label: 'ASW/CAL 2M' },
    { start: 0x140000, end: 0x1fffff, sumlocs: [0x1ffffc], label: 'CAL 2M' },
    { start: 0x180000, end: 0x1fffff, sumlocs: [0x1ffffc], label: 'CAL HI 2M' },
    { start: 0x1c0000, end: 0x1fffff, sumlocs: [0x1ffffc], label: 'MPC CAL' },
    { start: 0x200000, end: 0x27ffff, sumlocs: [0x27fffc], label: 'CAL 2.5M' },
    { start: 0x200000, end: 0x2fffff, sumlocs: [0x2ffffc], label: 'BANK 3M' },
    { start: 0x200000, end: 0x3fffff, sumlocs: [0x3ffffc], label: 'BANK 4M' },
    { start: 0x300000, end: 0x3fffff, sumlocs: [0x3ffffc], label: 'CAL 4M' },
    { start: 0x380000, end: 0x3fffff, sumlocs: [0x3ffffc], label: 'CAL HI 4M' },
    { start: 0x400000, end: 0x5fffff, sumlocs: [0x5ffffc], label: 'AURIX B2' },
    { start: 0x400000, end: 0x7fffff, sumlocs: [0x7ffffc], label: 'AURIX 8M' },
    { start: 0x600000, end: 0x7fffff, sumlocs: [0x7ffffc], label: 'AURIX CAL' },
  ];

  // Also check explicit footer at end of actual flash size
  candidateBlocks.push(
    { start: 0x0, end: len - 5, sumlocs: [len - 4], label: 'FULL ROM' },
    { start: 0x40000, end: len - 5, sumlocs: [len - 4], label: 'ASW/CAL' },
    { start: 0x80000, end: len - 5, sumlocs: [len - 4], label: 'APP/CAL' },
    { start: 0x100000, end: len - 5, sumlocs: [len - 4], label: 'UPPER CAL' }
  );

  const found: RomChecksumRegion[] = [];
  const seen = new Set<string>();

  const tryPush = (r: RomChecksumRegion) => {
    const key = `${r.algo}:${r.start}:${r.end}:${r.sumloc}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push(r);
  };

  for (const blk of candidateBlocks) {
    if (blk.start >= len || blk.end >= len || blk.end <= blk.start + 0x3fff) continue;
    for (const sumloc of blk.sumlocs) {
      if (sumloc < 0 || sumloc + 4 > len) continue;
      const storedLe = readLeU32(bytes, sumloc);
      const storedBe = readBeU32(bytes, sumloc);
      if (isTrivialDword(storedLe) && isTrivialDword(storedBe)) continue;

      const calcCrc = computeCrc32RangeWithSkips(bytes, blk.start, blk.end, [sumloc]);
      if (!isTrivialDword(storedLe) && storedLe === calcCrc) {
        tryPush({
          id: `crc32_le_${blk.start.toString(16)}_${sumloc.toString(16)}`,
          label: `${blk.label} CRC32`,
          algo: 'crc32_le',
          start: blk.start,
          end: blk.end,
          sumloc,
          xorloc: 0,
          source: sourceTag,
        });
      } else if (!isTrivialDword(storedBe) && storedBe === calcCrc) {
        tryPush({
          id: `crc32_be_${blk.start.toString(16)}_${sumloc.toString(16)}`,
          label: `${blk.label} CRC32`,
          algo: 'crc32_be',
          start: blk.start,
          end: blk.end,
          sumloc,
          xorloc: 0,
          source: sourceTag,
        });
      } else {
        // Also check 32-bit two's-complement zero-sum for MPC5xx / Bosch / Continental blocks
        const wordEnd = blk.end & ~3;
        let sumLe = 0;
        let sumBe = 0;
        for (let p = blk.start; p <= wordEnd; p += 4) {
          if (p === sumloc) continue;
          sumLe = (sumLe + readLeU32(bytes, p)) >>> 0;
          sumBe = (sumBe + readBeU32(bytes, p)) >>> 0;
        }
        const compLe = (0 - sumLe) >>> 0;
        const compBe = (0 - sumBe) >>> 0;
        if (!isTrivialDword(storedLe) && storedLe === compLe && sumLe !== 0) {
          tryPush({
            id: `sum0_le_${blk.start.toString(16)}_${sumloc.toString(16)}`,
            label: `${blk.label} SUM0-LE`,
            algo: 'sum0_le',
            start: blk.start,
            end: blk.end | 3,
            sumloc,
            xorloc: 0,
            source: sourceTag,
          });
        } else if (!isTrivialDword(storedBe) && storedBe === compBe && sumBe !== 0) {
          tryPush({
            id: `sum0_be_${blk.start.toString(16)}_${sumloc.toString(16)}`,
            label: `${blk.label} SUM0-BE`,
            algo: 'sum0_be',
            start: blk.start,
            end: blk.end | 3,
            sumloc,
            xorloc: 0,
            source: sourceTag,
          });
        }
      }
      if (found.length >= 6) break;
    }
    if (found.length >= 6) break;
  }

  return found;
}

/**
 * Universal Multi-Architecture OEM Checksum Scanner:
 * Works across Bosch TriCore (EDC17/MED17/MEVD17/MG1/MD1), Bosch MPC5xx (EDC16/MED9/ME9),
 * Bosch C167/ST10 (ME7/EDC15), Continental/Siemens (SIMOS/SID/PCR/EMS/MSD/MSV/SIM2K),
 * Delphi (DCM/CRD), Magneti Marelli (IAW), Nissan Hitachi (SuperH/RH850), and Toyota Denso (NEC/RH850).
 *
 * Strictly mathematical & fail-closed: only locks regions whose native stored checksum
 * or descriptor invariant verifies against the actual ROM bytes (zero guesswork on unchecksummed binaries).
 */
export function autoDetectUniversalOemRegions(
  bytes: Uint8Array,
  _ecu?: EcuDefinition | null,
  sourceTag: 'auto-valid' | 'stock-ref' = 'auto-valid'
): RomChecksumRegion[] {
  if (!bytes || bytes.byteLength < 0x1000 || (bytes.byteLength & 3) !== 0) {
    return [];
  }

  // 1) First check multipoint & TriCore/Bosch/Continental descriptor tables (e.g. ME7, EDC17)
  const descRegions = scanOemDescriptorChecksums(bytes, sourceTag);
  if (descRegions.length > 0) {
    return descRegions
      .sort((a, b) => a.end - a.start - (b.end - b.start))
      .slice(0, 6);
  }

  // 2) Run Renesas SuperH / RH850 / Denso / STD / ALT / 5AA5 / SUM0 / full CRC32 scanner
  const primaryRegions = autoDetectNissanRegions(bytes, sourceTag);
  if (primaryRegions.length > 0) {
    return primaryRegions;
  }

  // 3) Run Bosch / Continental / Delphi multi-bank CRC-32 & two's-complement sector scanner
  const multiSector = scanOemMultiSectorCrcAndSums(bytes, sourceTag);
  if (multiSector.length > 0) {
    return multiSector
      .sort((a, b) => a.end - a.start - (b.end - b.start))
      .slice(0, 6);
  }

  return [];
}

/**
 * Helper used to generate human-readable OEM checksum family descriptions.
 */
export function formatUniversalAlgorithmLabel(algo: RomChecksumAlgo): string {
  switch (algo) {
    case 'mp32_le':
      return 'Bosch Multipoint Sum/~Sum (LE)';
    case 'mp32_be':
      return 'Bosch/MPC5xx Multipoint Sum/~Sum (BE)';
    case 'crc32_le':
      return 'CRC-32 IEEE-802.3 (Little-Endian)';
    case 'crc32_be':
      return 'CRC-32 IEEE-802.3 (Big-Endian)';
    case 'sum0_le':
      return "32-bit Two's-Complement 0-Sum (LE)";
    case 'sum0_be':
      return "32-bit Two's-Complement 0-Sum (BE)";
    case 'sum5aa5':
      return 'SuperH / Denso 0x5AA5A55A Sum (BE)';
    case 'sum5aa5_le':
      return 'Hitachi RH850 0x5AA5A55A Sum (LE)';
    case 'std':
      return 'Renesas SuperH STD (Sum + XOR BE)';
    case 'alt':
      return 'Renesas SuperH ALT (Sub-block BE)';
    case 'alt2':
      return 'Renesas SuperH ALT2 (External BE)';
    case 'std_le':
      return 'Hitachi Gen3 RH850 STD-LE';
    case 'alt_le':
      return 'Hitachi Gen3 RH850 ALT-LE';
    case 'alt2_le':
      return 'Hitachi Gen3 RH850 ALT2-LE';
  }
}
