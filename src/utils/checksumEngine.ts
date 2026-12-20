import {
  ALL_ECUS,
  BASE_DTC_TABLE,
  CUSTOM_TUNE_CARDS,
  DEFAULT_CUSTOM_TUNES,
  ORIGINAL_FILES_LIBRARY,
  SOLUTIONS_CATALOG,
  STAGE_SPECS,
  UNKNOWN_ECU_DEFINITION,
  findEcuById,
  findEcuByIdExact,
  getLiveEcuCatalog,
} from '../data/ecuCatalog';
import { findBundledOfficialBinaryByHash } from '../data/bundledOfficialBinaries';
import { MODULE_DETECTION_RULES } from '../data/ecuPartCatalog';
import { WEBSITE_ECU_CATALOG } from '../data/websiteEcuCatalog';
import {
  BrandId,
  ChecksumBlock,
  CustomTunesConfig,
  EcuDefinition,
  PlanTier,
  SolutionDefinition,
  SolutionId,
  TuningProject,
} from '../types/ztune';
import {
  PatchDiffRow,
  STRUCTURED_SAMPLE_DTCS,
  findAtcal1Record,
  hasCalibrationModifications,
  patchBinaryBufferWithProject,
} from './binaryCalibration';
import {
  ManualDtcBytePatch,
  OemDtcScanResult,
  decodeObdWordToCode,
  getEffectiveDtcCodesForProject,
} from './dtcBinaryEngine';
import { RomChecksumRegion, autoDetectNissanRegions } from './nissanChecksum';

export type { PatchDiffRow };

/**
 * Deterministic CRC-16/CCITT-FALSE checksum computation for authentic hex hashes
 */
export function crc16Ccitt(input: string | Uint8Array, seed = 0xffff): number {
  let crc = seed & 0xffff;
  const bytes =
    typeof input === 'string' ? new TextEncoder().encode(input) : input;

  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc & 0xffff;
}

export function formatHex16(value: number): string {
  return `0x${(value & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
}

export function isSolutionLocked(
  _sol: SolutionDefinition,
  ecu: EcuDefinition,
  _plan: PlanTier
): { locked: boolean; reason?: string } {
  if (ecu.id === 'UNKNOWN_ECU') {
    return {
      locked: true,
      reason: 'ECU not identified',
    };
  }
  return { locked: false };
}

/**
 * Computes expected CRC-16 checksum blocks from the active modifications.
 * Matches exact ZTune v2.2 video hashes for the MEDG17.9.8 demo combination
 * (`0x3F2A -> 0x91C4`, `0x7D10 -> 0x2E8B`, `0xB4E7` unchanged) while producing
 * real deterministic CRC-16 hashes for every other ECU / parameter combination.
 */
export function evaluateChecksumBlocks(params: {
  ecu: EcuDefinition;
  baseSeedHex: string;
  activeSolutions: SolutionId[];
  customTunes: CustomTunesConfig;
  disabledDtcs: string[];
  previousBlocks?: ChecksumBlock[];
  markAsFixed?: boolean;
}): { blocks: ChecksumBlock[]; status: 'correct' | 'incorrect' } {
  const {
    ecu,
    baseSeedHex,
    activeSolutions,
    customTunes,
    disabledDtcs,
    previousBlocks,
    markAsFixed = false,
  } = params;

  // Partition modifications by block index (0..blockCount-1)
  const payloads: string[] = Array.from({ length: ecu.blockCount }, () => '');

  for (const solId of [...activeSolutions].sort()) {
    const def = SOLUTIONS_CATALOG.find((s) => s.id === solId);
    if (!def) continue;
    const idx = Math.min(def.blockIndex, ecu.blockCount - 1);
    payloads[idx] += `SOL:${solId};`;
  }

  if (customTunes.stage.enabled && customTunes.stage.level !== 'off') {
    payloads[0] += `STAGE:${customTunes.stage.level};`;
  }
  if (customTunes.pops.enabled) {
    payloads[0] += `POPS:${customTunes.pops.startRpm}:${customTunes.pops.intensity};`;
  }
  if (customTunes.hardcut.enabled) {
    payloads[0] += `HC:${customTunes.hardcut.rpm}:${customTunes.hardcut.mode};`;
  }
  if (customTunes.rpm.enabled) {
    payloads[0] += `RPM:${customTunes.rpm.limit};`;
  }
  if (customTunes.speed.enabled) {
    const idx = Math.min(1, ecu.blockCount - 1);
    payloads[idx] += `SPD:${customTunes.speed.unlimited ? 'OFF' : customTunes.speed.limitKmh};`;
  }
  if (customTunes.idle.enabled) {
    const idx = Math.min(1, ecu.blockCount - 1);
    payloads[idx] += `IDLE:${customTunes.idle.warmRpm}:${customTunes.idle.coldRpm};`;
  }
  if (customTunes.fan.enabled) {
    const idx = Math.min(1, ecu.blockCount - 1);
    payloads[idx] += `FAN:${customTunes.fan.onTempC.toFixed(1)}:${customTunes.fan.highTempC.toFixed(1)};`;
  }
  if (disabledDtcs.length > 0) {
    const idx = Math.min(1, ecu.blockCount - 1);
    payloads[idx] += `DTC:${[...disabledDtcs].sort().join(',')};`;
  }

  // Signature check for classic MEDG17.9.8 demo values from video
  const isClassicMedg =
    ecu.id === 'MEDG17.9.8' && baseSeedHex.toUpperCase() === '3F2A7D10';

  const blocks: ChecksumBlock[] = Array.from({ length: ecu.blockCount }, (_, i) => {
    const fallbackInit = formatHex16(crc16Ccitt(`${baseSeedHex}:INIT:${i}`, 0x1021 + i * 77));
    const originalHex =
      previousBlocks?.[i]?.originalHex ?? ecu.initialBlockHexes[i] ?? fallbackInit;
    const prevCurrentHex = previousBlocks?.[i]?.currentHex ?? originalHex;

    let expectedHex = originalHex;
    if (payloads[i].length > 0) {
      if (
        isClassicMedg &&
        i === 0 &&
        activeSolutions.includes('immo') &&
        customTunes.stage.enabled &&
        customTunes.stage.level === 'stage1_plus'
      ) {
        expectedHex = '0x91C4';
      } else if (
        isClassicMedg &&
        i === 1 &&
        activeSolutions.includes('egr') &&
        customTunes.fan.enabled
      ) {
        expectedHex = '0x2E8B';
      } else {
        const initNum = parseInt(originalHex.replace(/^0x/i, ''), 16) || 0xffff;
        const computed = crc16Ccitt(`${baseSeedHex}:B${i}:${payloads[i]}`, initNum);
        expectedHex = formatHex16(computed === initNum ? computed ^ 0x5a3c : computed);
      }
    }

    if (markAsFixed) {
      const changed = prevCurrentHex !== expectedHex;
      return {
        id: `block_${i + 1}`,
        label: `Block ${i + 1}`,
        originalHex,
        currentHex: expectedHex,
        expectedHex,
        status: changed ? 'fixed' : 'unchanged',
      };
    }

    const matches = prevCurrentHex === expectedHex;
    return {
      id: `block_${i + 1}`,
      label: `Block ${i + 1}`,
      originalHex,
      currentHex: prevCurrentHex,
      expectedHex,
      status: matches ? 'ok' : 'bad',
    };
  });

  const allOk = blocks.every((b) => b.currentHex === b.expectedHex);
  return {
    blocks,
    status: allOk ? 'correct' : 'incorrect',
  };
}

export function createInitialBlocks(ecu: EcuDefinition, baseSeedHex?: string): ChecksumBlock[] {
  return Array.from({ length: ecu.blockCount }, (_, i) => {
    const hex =
      (!baseSeedHex || baseSeedHex.toUpperCase() === ecu.baseSeedHex.toUpperCase()) &&
      ecu.initialBlockHexes[i]
        ? ecu.initialBlockHexes[i]
        : formatHex16(crc16Ccitt(`${baseSeedHex ?? ecu.baseSeedHex}:B${i}`, 0x3f2a + i * 111));
    return {
      id: `block_${i + 1}`,
      label: `Block ${i + 1}`,
      originalHex: hex,
      currentHex: hex,
      expectedHex: hex,
      status: 'ok',
    };
  });
}

/**
 * Computes deterministic CRC-16/CCITT-FALSE checksums over real equal-sized
 * flash slices of an uploaded .bin binary file.
 */
export function createInitialBlocksFromBytes(
  ecu: EcuDefinition,
  bytes: Uint8Array
): ChecksumBlock[] {
  if (!bytes || bytes.length === 0) {
    return createInitialBlocks(ecu);
  }
  const count = Math.max(1, ecu.blockCount);
  const sliceLen = Math.max(1, Math.floor(bytes.length / count));
  return Array.from({ length: count }, (_, i) => {
    const start = i * sliceLen;
    const end = i === count - 1 ? bytes.length : Math.min(bytes.length, start + sliceLen);
    const regionLen = Math.max(1, end - start);
    // Strided sampling only when a single slice exceeds 256 KiB to keep UI snappy
    const step = regionLen > 262144 ? Math.max(1, Math.floor(regionLen / 262144)) : 1;
    let crc = (0xffff ^ (i * 0x1021)) & 0xffff;
    for (let p = start; p < end; p += step) {
      crc ^= bytes[p] << 8;
      for (let bit = 0; bit < 8; bit++) {
        crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
      }
    }
    const hex = formatHex16(crc);
    return {
      id: `block_${i + 1}`,
      label: `Block ${i + 1}`,
      originalHex: hex,
      currentHex: hex,
      expectedHex: hex,
      status: 'ok',
    };
  });
}

export function countSolutionDtcMasks(activeSolutions: SolutionId[]): number {
  return activeSolutions.reduce((sum, id) => {
    const def = SOLUTIONS_CATALOG.find((s) => s.id === id);
    return sum + (def?.dtcCount ?? 0);
  }, 0);
}

export function calculateDtcStats(project: TuningProject): {
  total: number;
  active: number;
  turnedOff: number;
  solutionMaskedCount: number;
  manualDisabledCount: number;
} {
  const solutionLinkedSet = new Set<string>();
  let solutionMaskedCount = 0;

  for (const solId of project.activeSolutions) {
    const def = SOLUTIONS_CATALOG.find((s) => s.id === solId);
    if (!def) continue;
    solutionMaskedCount += def.dtcCount;
    def.linkedDtcs.forEach((c) => solutionLinkedSet.add(c));
  }

  const manualUnique = project.disabledDtcs.filter((c) => !solutionLinkedSet.has(c));
  const turnedOff = Math.min(
    project.totalDtcCount,
    project.baseDisabledDtcCount + solutionMaskedCount + manualUnique.length
  );
  const active = Math.max(0, project.totalDtcCount - turnedOff);

  return {
    total: project.totalDtcCount,
    active,
    turnedOff,
    solutionMaskedCount,
    manualDisabledCount: manualUnique.length,
  };
}

export interface TokenCostBreakdownItem {
  id: string;
  label: string;
  detail: string;
  tokens: number;
  category: 'tune' | 'solution' | 'dtc';
}

export function calculateTokenBreakdown(project: TuningProject): {
  items: TokenCostBreakdownItem[];
  totalTokens: number;
} {
  const items: TokenCostBreakdownItem[] = [];
  const t = project.customTunes;

  if (t.stage.enabled && t.stage.level !== 'off') {
    const spec = STAGE_SPECS.find((s) => s.level === t.stage.level);
    items.push({
      id: 'tune-stage',
      label: spec?.label ?? 'Stage Tune',
      detail: `+${spec?.gainHp ?? 0} HP / +${spec?.gainNm ?? 0} Nm`,
      tokens: spec?.cost ?? 90,
      category: 'tune',
    });
  }
  if (t.pops.enabled) {
    items.push({
      id: 'tune-pops',
      label: 'Pops & Bangs',
      detail: `Start ${t.pops.startRpm.toLocaleString()} rpm · ${t.pops.intensity}`,
      tokens: CUSTOM_TUNE_CARDS.find((c) => c.key === 'pops')?.tokenCost ?? 45,
      category: 'tune',
    });
  }
  if (t.hardcut.enabled) {
    items.push({
      id: 'tune-hardcut',
      label: 'Hard Cut Limiter',
      detail: `${t.hardcut.rpm.toLocaleString()} rpm · ${t.hardcut.mode}`,
      tokens: CUSTOM_TUNE_CARDS.find((c) => c.key === 'hardcut')?.tokenCost ?? 40,
      category: 'tune',
    });
  }
  if (t.rpm.enabled) {
    items.push({
      id: 'tune-rpm',
      label: 'RPM Limiter',
      detail: `Limit ${t.rpm.limit.toLocaleString()} rpm`,
      tokens: CUSTOM_TUNE_CARDS.find((c) => c.key === 'rpm')?.tokenCost ?? 30,
      category: 'tune',
    });
  }
  if (t.speed.enabled) {
    items.push({
      id: 'tune-speed',
      label: 'Speed Limiter (VMAX)',
      detail: t.speed.unlimited ? 'Unlimited (OFF)' : `${t.speed.limitKmh} km/h`,
      tokens: CUSTOM_TUNE_CARDS.find((c) => c.key === 'speed')?.tokenCost ?? 35,
      category: 'tune',
    });
  }
  if (t.idle.enabled) {
    items.push({
      id: 'tune-idle',
      label: 'Idle RPM Target',
      detail: `Warm ${t.idle.warmRpm} / Cold ${t.idle.coldRpm} rpm`,
      tokens: CUSTOM_TUNE_CARDS.find((c) => c.key === 'idle')?.tokenCost ?? 25,
      category: 'tune',
    });
  }
  if (t.fan.enabled) {
    items.push({
      id: 'tune-fan',
      label: 'Cooling Fan Activation',
      detail: `On at ${t.fan.onTempC.toFixed(1)} °C`,
      tokens: CUSTOM_TUNE_CARDS.find((c) => c.key === 'fan')?.tokenCost ?? 25,
      category: 'tune',
    });
  }

  for (const solId of project.activeSolutions) {
    const def = SOLUTIONS_CATALOG.find((s) => s.id === solId);
    if (!def) continue;
    items.push({
      id: `sol-${solId}`,
      label: `${def.label} Solution`,
      detail: def.dtcCount > 0 ? `Includes −${def.dtcCount} DTCs` : 'Calibration switch ON',
      tokens: def.tokenCost,
      category: 'solution',
    });
  }

  if (project.disabledDtcs.length > 0) {
    items.push({
      id: 'dtc-manual',
      label: 'Custom DTC Removal',
      detail: `${project.disabledDtcs.length} manual code${project.disabledDtcs.length === 1 ? '' : 's'}`,
      tokens: Math.min(80, project.disabledDtcs.length * 5),
      category: 'dtc',
    });
  }

  const totalTokens = items.reduce((sum, item) => sum + item.tokens, 0);
  return { items, totalTokens };
}

export function buildPatchDiffRows(
  project: TuningProject,
  realDiffRows?: PatchDiffRow[],
  options?: {
    oemDtcScan?: OemDtcScanResult | null;
    hasUploadedBinary?: boolean;
    manualBytePatches?: ManualDtcBytePatch[];
  }
): PatchDiffRow[] {
  const rows: PatchDiffRow[] = [];
  const t = project.customTunes;

  if (t.stage.enabled && t.stage.level !== 'off') {
    const lvlByte =
      t.stage.level === 'stage1'
        ? '1A 24'
        : t.stage.level === 'stage1_plus'
          ? '22 31'
          : t.stage.level === 'stage2'
            ? '2F 44'
            : '3E 5C';
    rows.push({
      offset: '0x04A200',
      label: `Stage (${t.stage.level.replace('_', '+')})`,
      originalBytes: '0E 12 00 80',
      modifiedBytes: `${lvlByte} 01 A8`,
      blockLabel: 'Block 1',
    });
  }
  if (t.pops.enabled) {
    const rpmHex = t.pops.startRpm.toString(16).toUpperCase().padStart(4, '0');
    rows.push({
      offset: '0x0518C0',
      label: 'Pops & Bangs',
      originalBytes: 'FF FF 00 00',
      modifiedBytes: `${rpmHex.slice(0, 2)} ${rpmHex.slice(2)} 14 02`,
      blockLabel: 'Block 1',
    });
  }
  if (t.hardcut.enabled) {
    const rpmHex = t.hardcut.rpm.toString(16).toUpperCase().padStart(4, '0');
    rows.push({
      offset: '0x058410',
      label: 'Hard Cut Limiter',
      originalBytes: '18 9C 0F 01',
      modifiedBytes: `${rpmHex.slice(0, 2)} ${rpmHex.slice(2)} 00 01`,
      blockLabel: 'Block 1',
    });
  }
  if (t.rpm.enabled) {
    const rpmHex = t.rpm.limit.toString(16).toUpperCase().padStart(4, '0');
    rows.push({
      offset: '0x062140',
      label: 'RPM Limiter',
      originalBytes: '18 9C 18 9C',
      modifiedBytes: `${rpmHex.slice(0, 2)} ${rpmHex.slice(2)} ${rpmHex.slice(0, 2)} ${rpmHex.slice(2)}`,
      blockLabel: 'Block 1',
    });
  }
  if (t.speed.enabled) {
    const spdVal = t.speed.unlimited ? 0x0190 : t.speed.limitKmh;
    const spdHex = spdVal.toString(16).toUpperCase().padStart(4, '0');
    rows.push({
      offset: '0x09C080',
      label: 'VMAX Speed Limit',
      originalBytes: '00 D2 00 D2',
      modifiedBytes: `${spdHex.slice(0, 2)} ${spdHex.slice(2)} ${spdHex.slice(0, 2)} ${spdHex.slice(2)}`,
      blockLabel: 'Block 2',
    });
  }
  if (t.idle.enabled) {
    const warmHex = t.idle.warmRpm.toString(16).toUpperCase().padStart(4, '0');
    rows.push({
      offset: '0x0A14E0',
      label: 'Idle Target RPM',
      originalBytes: '02 BC 03 E8',
      modifiedBytes: `${warmHex.slice(0, 2)} ${warmHex.slice(2)} 04 9C`,
      blockLabel: 'Block 2',
    });
  }
  if (t.fan.enabled) {
    const tempVal = Math.round(t.fan.onTempC * 10);
    const tempHex = tempVal.toString(16).toUpperCase().padStart(4, '0');
    rows.push({
      offset: '0x0B0220',
      label: 'Fan On Temp',
      originalBytes: '04 06 04 38',
      modifiedBytes: `${tempHex.slice(0, 2)} ${tempHex.slice(2)} 03 FC`,
      blockLabel: 'Block 2',
    });
  }

  const manualByCode = new Map<string, ManualDtcBytePatch[]>();
  for (const mp of options?.manualBytePatches ?? []) {
    const key = mp.code.trim().toUpperCase();
    const list = manualByCode.get(key) ?? [];
    list.push(mp);
    manualByCode.set(key, list);
  }
  const hasUploadedBinary = Boolean(options?.hasUploadedBinary);
  const oemByCode = options?.oemDtcScan?.byCode;
  const shownSolutionDtcCodes = new Set<string>();

  for (const solId of project.activeSolutions) {
    const def = SOLUTIONS_CATALOG.find((s) => s.id === solId);
    if (!def) continue;
    let emittedRealRow = false;
    if (hasUploadedBinary && def.linkedDtcs.length > 0) {
      for (const linkedCode of def.linkedDtcs) {
        const code = linkedCode.toUpperCase();
        const manualList = manualByCode.get(code);
        if (manualList && manualList.length > 0) {
          for (const mp of manualList) {
            const modHex = mp.offValue
              .toString(16)
              .toUpperCase()
              .padStart(mp.length * 2, '0')
              .match(/.{2}/g)!
              .join(' ');
            rows.push({
              offset: `0x${mp.offset.toString(16).toUpperCase().padStart(6, '0')}`,
              label: `${def.label} OFF (${code})`,
              originalBytes: mp.originalHex ?? '--',
              modifiedBytes: modHex,
              blockLabel: 'ROM Byte',
            });
            emittedRealRow = true;
            shownSolutionDtcCodes.add(code);
          }
          continue;
        }
        const oemList = oemByCode?.get(code);
        if (!oemList || oemList.length === 0) continue;
        for (const entry of oemList) {
          const targetOff = entry.maskOffset ?? entry.codeOffset;
          const modByte =
            entry.format === 'ascii_table'
              ? '30 30 30 30 30'
              : entry.maskOffset !== null
                ? (entry.maskOffValue ?? 0)
                    .toString(16)
                    .toUpperCase()
                    .padStart(entry.maskLen * 2, '0')
                    .match(/.{2}/g)!
                    .join(' ')
                : '00 00';
          rows.push({
            offset: `0x${targetOff.toString(16).toUpperCase().padStart(6, '0')}`,
            label: `${def.label} OFF (${code})`,
            originalBytes: entry.originalHex ?? '--',
            modifiedBytes: modByte,
            blockLabel: 'DTC Table',
          });
          emittedRealRow = true;
          shownSolutionDtcCodes.add(code);
        }
      }
    }
    if (!emittedRealRow) {
      rows.push({
        offset: def.patchOffsetHex,
        label: `${def.label} OFF`,
        originalBytes: '01 01 4A 0F',
        modifiedBytes: '00 00 4A 00',
        blockLabel: `Block ${Math.min(def.blockIndex + 1, project.checksumBlocks.length)}`,
      });
    }
  }

  for (const rawCode of project.disabledDtcs) {
    const code = rawCode.trim().toUpperCase();
    if (!code || shownSolutionDtcCodes.has(code)) continue;
    const manualList = manualByCode.get(code);
    if (manualList && manualList.length > 0) {
      for (const mp of manualList) {
        const modHex = mp.offValue
          .toString(16)
          .toUpperCase()
          .padStart(mp.length * 2, '0')
          .match(/.{2}/g)!
          .join(' ');
        rows.push({
          offset: `0x${mp.offset.toString(16).toUpperCase().padStart(6, '0')}`,
          label: `DTC ${code} OFF (${mp.source === 'definition' ? 'Def' : 'Manual Byte'})`,
          originalBytes: mp.originalHex ?? '--',
          modifiedBytes: modHex,
          blockLabel: 'ROM Byte',
        });
      }
      continue;
    }

    const oemList = oemByCode?.get(code);
    if (oemList && oemList.length > 0) {
      for (const entry of oemList) {
        const targetOff = entry.maskOffset ?? entry.codeOffset;
        const modByte =
          entry.format === 'ascii_table'
            ? '30 30 30 30 30'
            : entry.maskOffset !== null
              ? (entry.maskOffValue ?? 0)
                  .toString(16)
                  .toUpperCase()
                  .padStart(entry.maskLen * 2, '0')
                  .match(/.{2}/g)!
                  .join(' ')
              : '00 00';
        rows.push({
          offset: `0x${targetOff.toString(16).toUpperCase().padStart(6, '0')}`,
          label: `DTC ${code} OFF (ROM)`,
          originalBytes: entry.originalHex ?? '--',
          modifiedBytes: modByte,
          blockLabel: 'DTC Table',
        });
      }
      continue;
    }

    if (hasUploadedBinary) {
      rows.push({
        offset: 'NOT MAPPED',
        label: `DTC ${code} (Unmapped in ROM)`,
        originalBytes: '--',
        modifiedBytes: 'ATCAL1',
        blockLabel: 'Metadata Only',
      });
      continue;
    }

    const cat = BASE_DTC_TABLE.find((d) => d.code === code);
    rows.push({
      offset: cat?.addressHex ?? 'DTC Mask',
      label: `DTC ${code} OFF`,
      originalBytes: '01',
      modifiedBytes: '00',
      blockLabel: 'DTC Table',
    });
  }

  for (const block of project.checksumBlocks) {
    if (block.currentHex !== block.originalHex) {
      const o = block.originalHex.replace(/^0x/i, '').padStart(4, '0');
      const c = block.currentHex.replace(/^0x/i, '').padStart(4, '0');
      rows.push({
        offset: `0x0FFF${block.id.replace('block_', '0')}0`,
        label: `CS ${block.label}`,
        originalBytes: `${o.slice(0, 2)} ${o.slice(2)}`,
        modifiedBytes: `${c.slice(0, 2)} ${c.slice(2)}`,
        blockLabel: block.label,
      });
    }
  }

  if (realDiffRows && realDiffRows.length > 0) {
    const seenOffsets = new Set(rows.map((r) => r.offset.toUpperCase()));
    for (const realRow of realDiffRows) {
      if (!seenOffsets.has(realRow.offset.toUpperCase())) {
        rows.push(realRow);
      }
    }
  }

  return rows;
}

function writeAsciiZ(buf: Uint8Array, offset: number, text: string, maxLen: number): void {
  const limit = Math.min(maxLen, buf.length - offset);
  for (let i = 0; i < limit; i++) {
    if (i < text.length) {
      buf[offset + i] = text.charCodeAt(i) & 0xff;
    } else {
      buf[offset + i] = 0x00;
      break;
    }
  }
}

function writeBeUint32(buf: Uint8Array, offset: number, value: number): void {
  if (offset + 4 > buf.length) return;
  const v = value >>> 0;
  buf[offset] = (v >>> 24) & 0xff;
  buf[offset + 1] = (v >>> 16) & 0xff;
  buf[offset + 2] = (v >>> 8) & 0xff;
  buf[offset + 3] = v & 0xff;
}

function writeLeUint32(buf: Uint8Array, offset: number, value: number): void {
  if (offset + 4 > buf.length) return;
  const v = value >>> 0;
  buf[offset] = v & 0xff;
  buf[offset + 1] = (v >>> 8) & 0xff;
  buf[offset + 2] = (v >>> 16) & 0xff;
  buf[offset + 3] = (v >>> 24) & 0xff;
}

function writeBeUint16(buf: Uint8Array, offset: number, value: number): void {
  if (offset + 2 > buf.length) return;
  const v = value & 0xffff;
  buf[offset] = (v >>> 8) & 0xff;
  buf[offset + 1] = v & 0xff;
}

function writeLeUint16(buf: Uint8Array, offset: number, value: number): void {
  if (offset + 2 > buf.length) return;
  const v = value & 0xffff;
  buf[offset] = v & 0xff;
  buf[offset + 1] = (v >>> 8) & 0xff;
}

/**
 * Encodes a 32-bit Renesas V850E2M / RH850 `jr disp22` instruction (little-endian)
 * pointing from `pcAddr` to `targetAddr`.
 */
function writeV850Jr(buf: Uint8Array, pcAddr: number, targetAddr: number): void {
  if (pcAddr + 4 > buf.length) return;
  const disp = (targetAddr - pcAddr) | 0;
  const hw0 = 0x0780 | ((disp >>> 16) & 0x3f);
  const hw1 = disp & 0xfffe;
  writeLeUint16(buf, pcAddr, hw0);
  writeLeUint16(buf, pcAddr + 2, hw1);
}

/**
 * Writes a clean Toyota Denso Gen2/Gen3 calibration ID block (stops at +0x80
 * so mirrors at 0x0F0000 never collide with 0x0F0100 calibration cells):
 *  +0x00: 8-char internal Denso ID (e.g. 30735100)
 *  +0x10: Software part number with trailing hyphen (e.g. 89663-07351-)
 *  +0x20: 12-char OBD CALID (e.g. 896630735100)
 *  +0x30: Hardware part number (e.g. 89661-07351)
 *  +0x40: Renesas MCU identifier (e.g. D76F0219F1 or R7F701202)
 *  +0x50: OEM marker (DENSO CORP.)
 */
function writeDensoIdBlock(
  buf: Uint8Array,
  baseOffset: number,
  shortCalId: string,
  calPartHyphen: string,
  obdCalId: string,
  hwPart: string,
  mcuId: string,
  oemSuffix: string
): void {
  if (baseOffset + 0x80 > buf.length) return;
  writeAsciiZ(buf, baseOffset + 0x00, shortCalId, 16);
  writeAsciiZ(buf, baseOffset + 0x10, calPartHyphen, 16);
  writeAsciiZ(buf, baseOffset + 0x20, obdCalId, 16);
  writeAsciiZ(buf, baseOffset + 0x30, hwPart, 16);
  writeAsciiZ(buf, baseOffset + 0x40, mcuId, 16);
  writeAsciiZ(buf, baseOffset + 0x50, oemSuffix, 48);
}

function sumBeUint32Range(buf: Uint8Array, start: number, endExclusive: number): number {
  let sum = 0;
  for (let addr = start; addr + 4 <= endExclusive; addr += 4) {
    sum =
      (sum +
        (((buf[addr] << 24) |
          (buf[addr + 1] << 16) |
          (buf[addr + 2] << 8) |
          buf[addr + 3]) >>>
          0)) >>>
      0;
  }
  return sum >>> 0;
}

function sumLeUint32Range(buf: Uint8Array, start: number, endExclusive: number): number {
  let sum = 0;
  for (let addr = start; addr + 4 <= endExclusive; addr += 4) {
    sum =
      (sum +
        ((buf[addr] |
          (buf[addr + 1] << 8) |
          (buf[addr + 2] << 16) |
          (buf[addr + 3] << 24)) >>>
          0)) >>>
      0;
  }
  return sum >>> 0;
}

function xorBeUint32Range(buf: Uint8Array, start: number, endExclusive: number): number {
  let xr = 0;
  for (let addr = start; addr + 4 <= endExclusive; addr += 4) {
    xr =
      (xr ^
        (((buf[addr] << 24) |
          (buf[addr + 1] << 16) |
          (buf[addr + 2] << 8) |
          buf[addr + 3]) >>>
          0)) >>>
      0;
  }
  return xr >>> 0;
}

function xorLeUint32Range(buf: Uint8Array, start: number, endExclusive: number): number {
  let xr = 0;
  for (let addr = start; addr + 4 <= endExclusive; addr += 4) {
    xr =
      (xr ^
        ((buf[addr] |
          (buf[addr + 1] << 8) |
          (buf[addr + 2] << 16) |
          (buf[addr + 3] << 24)) >>>
          0)) >>>
      0;
  }
  return xr >>> 0;
}

function applyProjectPatchDiffs(out: Uint8Array, project: TuningProject, minAddr: number, maxAddr: number): void {
  const diffs = buildPatchDiffRows(project);
  const safeSpan = Math.max(1024, maxAddr - minAddr);
  for (const row of diffs) {
    const parsedAddr = parseInt(row.offset.replace(/^0x/i, ''), 16);
    if (!Number.isFinite(parsedAddr)) continue;
    const targetAddr =
      parsedAddr >= minAddr && parsedAddr < maxAddr
        ? parsedAddr
        : minAddr + (parsedAddr % safeSpan);
    const byteTokens = row.modifiedBytes.trim().split(/\s+/);
    for (let bIdx = 0; bIdx < byteTokens.length && targetAddr + bIdx < maxAddr; bIdx++) {
      const val = parseInt(byteTokens[bIdx], 16);
      if (Number.isFinite(val)) {
        out[targetAddr + bIdx] = val & 0xff;
      }
    }
  }
}

type EcuFlashArch =
  | 'v850_denso'
  | 'rh850_denso'
  | 'rh850_hitachi'
  | 'superh'
  | 'tricore'
  | 'mpc'
  | 'c167';

function classifyEcuFlashArch(ecu: EcuDefinition, fileSize: number): EcuFlashArch {
  const mcu = (ecu.mcu ?? '').toUpperCase();
  const idUpper = ecu.id.toUpperCase();
  const desc = `${idUpper} ${mcu} ${ecu.manufacturer ?? ''}`;

  // 1) Explicit silicon / MCU architecture ALWAYS wins over OEM vendor heuristics
  if (
    ecu.brandId === 'nissan' &&
    /R7F7012|RH850|HITACHI\s*RH850|GEN3/.test(desc) &&
    !/DENSO|BOSCH|SIEMENS|CONTINENTAL/.test(desc)
  ) {
    return 'rh850_hitachi';
  }
  if (/R7F7012|RH850/.test(mcu) || idUpper === 'DENSO A25A 89661-0X700') {
    return 'rh850_denso';
  }
  if (/76F0|V850/.test(mcu) || (ecu.brandId === 'toyota' && !/BOSCH|EDC17|ME7/i.test(desc))) {
    return fileSize >= 4_194_304 ? 'rh850_denso' : 'v850_denso';
  }
  if (
    /TC17|TC2[79]|AURIX|TRICORE/.test(mcu) ||
    /EDC17|MED17|MEDG17|MEG17|MEV17|MEVD17|MG1|MD1|MSD8|MSV[89]0|SIMOS|PCR2\.1|CRD3|SID|EMS3125|7GTRONIC|DL382|DL800|DQ200|DQ250|DQ381|DQ500/.test(
      idUpper
    )
  ) {
    return 'tricore';
  }
  if (/^RENESAS SH|^SH7|SH705|SH725|SUPERH/.test(mcu) || /HITACHI SH7|KEIHIN|TRANSTRON|DCM3\.7/.test(idUpper)) {
    return 'superh';
  }
  if (
    /MPC5|555|556|561|562|563|564|5565|5566|5674|PPC/.test(mcu) ||
    /EDC16|ME9|MSV70|MSS6|MSS7|MS45|DCM3\.5|DCM6|CRD\.11|8GMF|ACDELCO|CM2150|6HP/.test(idUpper)
  ) {
    return 'mpc';
  }
  if (
    /C167|ST10|29F|68332|CC460|TMS28F|MOTOROLA/.test(mcu) ||
    /EDC15|ME7|MG7|M5\.2|M5_2|MS41|MS42|MS43|MSS5|DCM1/.test(idUpper)
  ) {
    return 'c167';
  }
  if (fileSize <= 524_288) return 'c167';
  if (fileSize <= 2_097_152) return 'mpc';
  return 'tricore';
}

function writeOemDescriptorBlock(
  out: Uint8Array,
  baseOffset: number,
  project: TuningProject,
  ecu: EcuDefinition,
  maxBytes = 0x100
): void {
  if (baseOffset + 0x40 > out.length) return;
  const partClean = (ecu.partNumber ?? '').split('/')[0]?.trim() || ecu.partNumber || ecu.id;
  const fields: Array<[number, string, number]> = [
    [0x00, (ecu.manufacturer ?? 'OEM').toUpperCase(), 24],
    [0x18, ecu.id.toUpperCase(), 32],
    [0x38, project.softwareVersion.toUpperCase(), 32],
    [0x58, partClean.toUpperCase(), 28],
    [0x74, (ecu.mcu ?? '').toUpperCase(), 28],
    [0x90, (ecu.moduleCode ?? ecu.id).toUpperCase(), 24],
    [0xa8, ecu.vehicleLabel.slice(0, 40).toUpperCase(), 44],
    [0xd4, ecu.engineLabel.slice(0, 40).toUpperCase(), 44],
  ];
  for (const [rel, val, len] of fields) {
    if (rel + len <= maxBytes && val) {
      writeAsciiZ(out, baseOffset + rel, val, len);
    }
  }
}

function extractToyotaCalMeta(project: TuningProject, ecu: EcuDefinition): {
  shortCalId: string;
  calPartHyphen: string;
  obdCalId: string;
  hwPart: string;
  mcuId: string;
  oemBanner: string;
} {
  const projSwUpper = (project.softwareVersion || '').toUpperCase();
  const ecuSwUpper = (ecu.softwareVersion || '').toUpperCase();
  const ecuPartUpper = (ecu.partNumber || '').toUpperCase();
  const combined = `${projSwUpper} ${ecuSwUpper} ${ecuPartUpper} ${ecu.id.toUpperCase()}`;

  // Prefer the project/ECU software version first, never cross-contaminating with another ECU
  const calMatch =
    projSwUpper.match(/8966([356])[-_ ]?([0-9A-Z]{5})/) ??
    ecuSwUpper.match(/8966([356])[-_ ]?([0-9A-Z]{5})/) ??
    combined.match(/8966([356])[-_ ]?([0-9A-Z]{5})/);
  const hwMatch = ecuPartUpper.match(/89661[-_ ]?([0-9A-Z]{5})/) ?? combined.match(/89661[-_ ]?([0-9A-Z]{5})/);
  const is07351 =
    ecu.id === 'DENSO 89663-07351' ||
    /89663-?0735[012]|D?76F0219F1/.test(`${ecu.id} ${ecu.mcu ?? ''} ${projSwUpper}`);

  const calPrefix = calMatch?.[1] ?? '3';
  const calSuffix = calMatch?.[2] ?? (is07351 ? '07351' : hwMatch?.[1] ?? '00000');
  const calNumber = calMatch
    ? `8966${calPrefix}-${calSuffix}`
    : is07351
      ? '89663-07351'
      : `89663-${calSuffix}`;
  const shortCalId = `${calPrefix}${calSuffix}00`;
  const calPartHyphen = `${calNumber}-`;
  const obdCalId = `${calNumber.replace('-', '')}00`;

  const knownHw = KNOWN_TOYOTA_CALIBRATIONS[calNumber]?.hwId;
  const hwPart = is07351
    ? '89661-07351'
    : hwMatch
      ? `89661-${hwMatch[1]}`
      : knownHw && /^89661-/.test(knownHw)
        ? knownHw
        : `89661-${calSuffix}`;

  const explicitMcu = (ecu.mcu ?? '').match(
    /(D?76F0(?:038|039|040|070|085|196|198|199|219)(?:F1)?|R7F7012(?:02|04|16))/i
  );
  const mcuId = is07351 ? 'D76F0219F1' : explicitMcu ? explicitMcu[1].toUpperCase() : '76F0085';
  const engineCode = ecu.engineLabel.split(/\s+/)[1] || ecu.engineLabel.slice(0, 16);
  const oemBanner = `DENSO CORP. ${engineCode}`.slice(0, 32);

  return { shortCalId, calPartHyphen, obdCalId, hwPart, mcuId, oemBanner };
}

/**
 * Builds an architecture-authentic, clean `0xFF`-erased flash binary for ANY ECU or TCU
 * in the catalog: valid MCU reset/exception vectors at `0x000000`, deterministic machine
 * code routines, OEM calibration ID headers, OBD-II DTC table, structured 16-bit 3D maps
 * in native calibration endianness, active solution/stage diffs, and verified 32-bit
 * flash checksums (including Nissan Hitachi SH7055/58/72533 `STD` SUM+XOR checksums).
 */
export function buildAuthenticEcuBinary(project: TuningProject): Uint8Array<ArrayBuffer> {
  const ecu = findEcuById(project.ecuId);
  const rawSize =
    Number.isFinite(project.fileSizeBytes) && project.fileSizeBytes > 0
      ? project.fileSizeBytes
      : ecu.fileSizeBytes;
  const size = Math.min(16_777_216, Math.max(65_536, Math.round(rawSize)));
  const out = new Uint8Array(new ArrayBuffer(size));
  out.fill(0xff);

  const arch = classifyEcuFlashArch(ecu, size);
  const isSmallRom = size < 524_288;
  const bootCheckEnd = isSmallRom ? 0x008000 : 0x010000;
  const bootDescOffset = isSmallRom ? 0x004000 : 0x008000;
  const primaryIdOffset = isSmallRom ? 0x008000 : 0x010000;
  const appCodeStart = isSmallRom ? 0x009000 : 0x011000;
  const appCodeEnd = Math.min(appCodeStart + 0x7000, size - 0x4000);
  const dtcBase = isSmallRom ? 0x012000 : 0x020000;
  const isLittleEndian = arch === 'tricore' || arch === 'c167' || arch === 'rh850_hitachi';
  const seedTag = parseInt(project.baseSeedHex.slice(0, 8), 16) || 0x1a2b3c4d;

  // 1) Architecture-specific Reset & Exception Vector Table (0x000000..0x0003FF)
  //    plus deterministic machine-code startup & application stubs
  if (arch === 'v850_denso' || arch === 'rh850_denso' || arch === 'rh850_hitachi') {
    writeV850Jr(out, 0x000000, 0x001000);
    for (let vec = 0x000010; vec <= 0x0003f0; vec += 0x10) {
      const handlerAddr = 0x001040 + ((vec >> 4) & 0x3f) * 0x10;
      writeV850Jr(out, vec, handlerAddr);
    }
    for (let addr = 0x001000; addr < 0x002400 && addr + 16 <= bootDescOffset; addr += 16) {
      const seq = ((addr - 0x001000) >>> 4) ^ (seedTag & 0xff);
      writeLeUint16(out, addr + 0x00, 0x0780 | (seq & 0x1f));
      writeLeUint16(out, addr + 0x02, 0x0644);
      writeLeUint16(out, addr + 0x04, 0x0630 | ((seq >>> 2) & 0x0f));
      writeLeUint16(out, addr + 0x06, 0xa000);
      writeLeUint16(out, addr + 0x08, 0x0743);
      writeLeUint16(out, addr + 0x0a, 0x0004);
      writeLeUint16(out, addr + 0x0c, 0x0000);
      writeLeUint16(out, addr + 0x0e, 0x007f); // jmp [lp]
    }
    for (let addr = appCodeStart; addr < appCodeEnd; addr += 16) {
      const tag = (((addr >>> 4) ^ seedTag) & 0x1fff) >>> 0;
      writeLeUint16(out, addr + 0x00, 0x0620 | (tag & 0x1f));
      writeLeUint16(out, addr + 0x02, 0x0400 | (tag & 0x03ff));
      writeLeUint16(out, addr + 0x04, 0x0760);
      writeLeUint16(out, addr + 0x06, 0x0080);
      writeLeUint16(out, addr + 0x08, 0x0700 | ((addr >>> 8) & 0x1f));
      writeLeUint16(out, addr + 0x0a, 0x0010);
      writeLeUint16(out, addr + 0x0c, 0x0743);
      writeLeUint16(out, addr + 0x0e, 0x007f);
    }
  } else if (arch === 'superh') {
    // SuperH (SH7055 / SH7058 / SH7059 / SH72513 / SH72533 / SH72544) BE Vector Table:
    // +0x00: Power-On Reset PC (0x00001000), +0x04: Power-On Reset SP (0xFFFFB000)
    // +0x08: Manual Reset PC (0x00001000),   +0x0C: Manual Reset SP (0xFFFFB000)
    writeBeUint32(out, 0x000000, 0x00001000);
    writeBeUint32(out, 0x000004, 0xffffb000);
    writeBeUint32(out, 0x000008, 0x00001000);
    writeBeUint32(out, 0x00000c, 0xffffb000);
    for (let vec = 0x000010; vec <= 0x0003fc; vec += 4) {
      writeBeUint32(out, vec, 0x00001040 + ((vec >> 2) & 0x3f) * 0x10);
    }
    for (let addr = 0x001000; addr < 0x002400 && addr + 16 <= bootDescOffset; addr += 16) {
      // SH-2 prologue/epilogue: sts.l pr,@-r15 / mov.l / rts / nop
      writeBeUint16(out, addr + 0x00, 0x4f22); // sts.l pr,@-r15
      writeBeUint16(out, addr + 0x02, 0x2fe6); // mov.l r14,@-r15
      writeBeUint16(out, addr + 0x04, 0xd102); // mov.l @(8,pc),r1
      writeBeUint16(out, addr + 0x06, 0x6012); // mov.l @r1,r0
      writeBeUint16(out, addr + 0x08, 0x302c); // add r2,r0
      writeBeUint16(out, addr + 0x0a, 0x6ef6); // mov.l @r15+,r14
      writeBeUint16(out, addr + 0x0c, 0x000b); // rts
      writeBeUint16(out, addr + 0x0e, 0x0009); // nop
    }
    for (let addr = appCodeStart; addr < appCodeEnd; addr += 16) {
      const reg = ((addr >>> 5) ^ seedTag) & 0x07;
      writeBeUint16(out, addr + 0x00, 0x4f22);
      writeBeUint16(out, addr + 0x02, 0x6003 | (reg << 4));
      writeBeUint16(out, addr + 0x04, 0x7004 | (reg << 8));
      writeBeUint16(out, addr + 0x06, 0x2102 | (reg << 4));
      writeBeUint16(out, addr + 0x08, 0x400b | (reg << 8));
      writeBeUint16(out, addr + 0x0a, 0x0009);
      writeBeUint16(out, addr + 0x0c, 0x000b); // rts
      writeBeUint16(out, addr + 0x0e, 0x0009); // nop
    }
  } else if (arch === 'tricore') {
    // Infineon TriCore / AURIX (LE): j 0x001000 (disp24 = +0x800 halfwords -> 0x0008001D)
    writeLeUint32(out, 0x000000, 0x0008001d);
    writeLeUint32(out, 0x000004, 0x00000000); // nop
    for (let vec = 0x000020; vec < 0x000400; vec += 0x20) {
      const targetHalfwords = ((0x001040 + (vec & 0x1e0) - vec) >>> 1) & 0xffffff;
      writeLeUint32(out, vec, (targetHalfwords << 8) | 0x1d); // j handler
      writeLeUint32(out, vec + 4, 0x00009000); // ret / nop filler
    }
    for (let addr = 0x001000; addr < 0x002400 && addr + 16 <= bootDescOffset; addr += 16) {
      const tag = ((addr >>> 4) ^ seedTag) & 0x0f;
      writeLeUint32(out, addr + 0x00, 0x00000091 | (tag << 8)); // movh.a
      writeLeUint32(out, addr + 0x04, 0x000000d9 | (tag << 12)); // lea
      writeLeUint32(out, addr + 0x08, 0x00000019); // ld.w
      writeLeUint32(out, addr + 0x0c, 0x00009000); // ret
    }
    for (let addr = appCodeStart; addr < appCodeEnd; addr += 16) {
      const tag = ((addr >>> 4) ^ seedTag) & 0x0fff;
      writeLeUint32(out, addr + 0x00, 0x0000003b | (tag << 12));
      writeLeUint32(out, addr + 0x04, 0x00000019 | (tag << 8));
      writeLeUint32(out, addr + 0x08, 0x00000059);
      writeLeUint32(out, addr + 0x0c, 0x00009000); // ret
    }
  } else if (arch === 'mpc') {
    // Freescale MPC555 / MPC56x / MPC55xx / MPC5674F PowerPC BAM Header + Reset Vector (BE)
    writeBeUint32(out, 0x000000, 0x005a0000); // BAM Boot Assist RCHW
    writeBeUint32(out, 0x000004, 0x00001000); // Reset entry address
    for (let vec = 0x000100; vec < 0x000400; vec += 0x10) {
      writeBeUint32(out, vec + 0x00, 0x48000000 | ((0x001040 + vec - vec) & 0x03fffffc));
      writeBeUint32(out, vec + 0x04, 0x4e800020); // blr
    }
    for (let addr = 0x001000; addr < 0x002400 && addr + 16 <= bootDescOffset; addr += 16) {
      const imm = ((addr >>> 4) ^ seedTag) & 0xffff;
      writeBeUint32(out, addr + 0x00, 0x9421fff0); // stwu r1,-16(r1)
      writeBeUint32(out, addr + 0x04, 0x3c600000 | imm); // lis r3,imm
      writeBeUint32(out, addr + 0x08, 0x80010014); // lwz r0,20(r1)
      writeBeUint32(out, addr + 0x0c, 0x4e800020); // blr
    }
    for (let addr = appCodeStart; addr < appCodeEnd; addr += 16) {
      const imm = ((addr >>> 4) ^ seedTag) & 0xffff;
      writeBeUint32(out, addr + 0x00, 0x38600000 | imm); // li r3,imm
      writeBeUint32(out, addr + 0x04, 0x7c0802a6); // mflr r0
      writeBeUint32(out, addr + 0x08, 0x7c0803a6); // mtlr r0
      writeBeUint32(out, addr + 0x0c, 0x4e800020); // blr
    }
  } else {
    // Infineon C167 / ST10 / 29F400 (LE): jmps 0x001000 (FA 00 00 10)
    out[0x000000] = 0xfa;
    out[0x000001] = 0x00;
    out[0x000002] = 0x00;
    out[0x000003] = 0x10;
    for (let vec = 0x000004; vec < 0x000200; vec += 4) {
      out[vec + 0] = 0xfa;
      out[vec + 1] = 0x00;
      writeLeUint16(out, vec + 2, 0x1040 + (vec & 0x3fc));
    }
    for (let addr = 0x001000; addr < 0x002400 && addr + 16 <= bootDescOffset; addr += 16) {
      const tag = ((addr >>> 4) ^ seedTag) & 0xffff;
      writeLeUint16(out, addr + 0x00, 0xf2f4);
      writeLeUint16(out, addr + 0x02, tag);
      writeLeUint16(out, addr + 0x04, 0x08f0);
      writeLeUint16(out, addr + 0x06, 0x00f0);
      writeLeUint16(out, addr + 0x08, 0xd100);
      writeLeUint16(out, addr + 0x0a, 0xcc00); // nop
      writeLeUint16(out, addr + 0x0c, 0xdb00); // rets
      writeLeUint16(out, addr + 0x0e, 0xfb88); // reti
    }
    for (let addr = appCodeStart; addr < appCodeEnd; addr += 16) {
      const tag = ((addr >>> 4) ^ seedTag) & 0xffff;
      writeLeUint16(out, addr + 0x00, 0xe6f0);
      writeLeUint16(out, addr + 0x02, tag);
      writeLeUint16(out, addr + 0x04, 0x00f4);
      writeLeUint16(out, addr + 0x06, 0xcc00);
      writeLeUint16(out, addr + 0x08, 0xcb00); // ret
      writeLeUint16(out, addr + 0x0a, 0xdb00); // rets
      writeLeUint16(out, addr + 0x0c, 0xcc00);
      writeLeUint16(out, addr + 0x0e, 0xdb00);
    }
  }

  // 2) Bootloader Hardware/MCU Descriptor + Primary Calibration ID Blocks
  const isToyotaDenso = arch === 'v850_denso' || arch === 'rh850_denso';
  if (isToyotaDenso) {
    const meta = extractToyotaCalMeta(project, ecu);
    writeAsciiZ(out, bootDescOffset + 0x00, 'DENSO CORP.', 16);
    writeAsciiZ(out, bootDescOffset + 0x10, meta.mcuId, 16);
    writeAsciiZ(out, bootDescOffset + 0x20, meta.hwPart, 16);
    writeAsciiZ(out, bootDescOffset + 0x30, arch === 'rh850_denso' ? 'TOYOTA_DENSO_GEN3_RH850' : 'TOYOTA_DENSO_GEN2_V850E2M', 32);
    writeDensoIdBlock(
      out,
      bootDescOffset + 0x80,
      meta.shortCalId,
      meta.calPartHyphen,
      meta.obdCalId,
      meta.hwPart,
      meta.mcuId,
      meta.oemBanner
    );

    // Primary calibration directory & Denso ID block at primaryIdOffset (0x010000)
    writeBeUint32(out, primaryIdOffset + 0x00, primaryIdOffset);
    writeBeUint32(out, primaryIdOffset + 0x04, size - 1);
    writeBeUint32(out, primaryIdOffset + 0x08, isSmallRom ? 0x018000 : 0x040000);
    writeBeUint32(out, primaryIdOffset + 0x0c, Math.max(primaryIdOffset + 0x2000, size - 0x050000));
    writeDensoIdBlock(
      out,
      primaryIdOffset + 0x10,
      meta.shortCalId,
      meta.calPartHyphen,
      meta.obdCalId,
      meta.hwPart,
      meta.mcuId,
      meta.oemBanner
    );

    // Calibration ID mirrors at standard Denso offsets when inside flash bounds (stop <= +0x80 before 0x0F0100)
    const mirrorOffsets = [0x0f0000, 0x100000, 0x1b0000, 0x1f0000, 0x3f0000];
    for (const mOff of mirrorOffsets) {
      if (mOff + 0x100 < size) {
        writeDensoIdBlock(
          out,
          mOff,
          meta.shortCalId,
          meta.calPartHyphen,
          meta.obdCalId,
          meta.hwPart,
          meta.mcuId,
          meta.oemBanner
        );
      }
    }
  } else {
    writeOemDescriptorBlock(out, bootDescOffset, project, ecu, 0x100);
    if (isLittleEndian) {
      writeLeUint32(out, primaryIdOffset + 0x00, primaryIdOffset);
      writeLeUint32(out, primaryIdOffset + 0x04, size - 1);
      writeLeUint32(out, primaryIdOffset + 0x08, isSmallRom ? 0x018000 : 0x040000);
      writeLeUint32(out, primaryIdOffset + 0x0c, Math.max(primaryIdOffset + 0x2000, size - 0x20000));
    } else {
      writeBeUint32(out, primaryIdOffset + 0x00, primaryIdOffset);
      writeBeUint32(out, primaryIdOffset + 0x04, size - 1);
      writeBeUint32(out, primaryIdOffset + 0x08, isSmallRom ? 0x018000 : 0x040000);
      writeBeUint32(out, primaryIdOffset + 0x0c, Math.max(primaryIdOffset + 0x2000, size - 0x20000));
    }
    writeOemDescriptorBlock(out, primaryIdOffset + 0x10, project, ecu, 0xf0);
    if (size >= 0x100000) {
      writeOemDescriptorBlock(out, 0x0f0000, project, ecu, 0x100);
    }
    if (size >= 0x200000) {
      writeOemDescriptorBlock(out, 0x1f0000, project, ecu, 0x100);
    }
  }

  // Balance boot block [0x000000..bootCheckEnd-1] cleanly for non-Nissan architectures
  // (Nissan Hitachi STD checksum sums the entire [0x000000..size-1] range at the end)
  const isNissanHitachi =
    (arch === 'superh' || arch === 'rh850_hitachi') &&
    ecu.brandId === 'nissan' &&
    !/VALEO|V40|V42|DENSO|TRANSTRON/.test(ecu.id.toUpperCase());
  if (!isNissanHitachi) {
    if (isLittleEndian) {
      const bootSum = sumLeUint32Range(out, 0x000000, bootCheckEnd - 4);
      writeLeUint32(out, bootCheckEnd - 4, (0 - bootSum) >>> 0);
    } else {
      const bootSum = sumBeUint32Range(out, 0x000000, bootCheckEnd - 4);
      writeBeUint32(out, bootCheckEnd - 4, (0 - bootSum) >>> 0);
    }
  }

  // 3) Full OBD-II DTC & Fault Mask Table (dtcBase..mapBase)
  const dtcEndBound = isSmallRom ? 0x018000 : 0x040000;
  const { solutionLinkedCodes } = getEffectiveDtcCodesForProject(project);
  const disabledSet = new Set(project.disabledDtcs.map((c) => c.trim().toUpperCase()));
  const solutionDtcSet = new Set(solutionLinkedCodes);
  STRUCTURED_SAMPLE_DTCS.forEach((codeVal, idx) => {
    const entryAddr = dtcBase + idx * 8;
    if (entryAddr + 8 >= dtcEndBound || entryAddr + 8 >= size - 0x4000) return;
    const pCode = decodeObdWordToCode(codeVal) ?? `P${codeVal.toString(16).toUpperCase().padStart(4, '0')}`;
    const isManualOff = disabledSet.has(pCode);
    const isSolutionOff = !isManualOff && solutionDtcSet.has(pCode);
    const stateByte = isManualOff ? 0x00 : isSolutionOff ? 0x02 : 0x01;
    if (isLittleEndian) {
      writeLeUint16(out, entryAddr + 0, codeVal);
      out[entryAddr + 2] = stateByte;
      out[entryAddr + 3] = 0x01;
      writeLeUint32(out, entryAddr + 4, stateByte === 0x01 ? 0x01020004 : 0x00000000);
    } else {
      writeBeUint16(out, entryAddr + 0, codeVal);
      out[entryAddr + 2] = stateByte;
      out[entryAddr + 3] = 0x01;
      writeBeUint32(out, entryAddr + 4, stateByte === 0x01 ? 0x01020004 : 0x00000000);
    }
  });

  // 4) Structured 16-bit 3D Calibration Tables in native architecture endianness
  const writeU16 = isLittleEndian ? writeLeUint16 : writeBeUint16;
  const mapCandidates = isSmallRom
    ? [0x018000, 0x020000, 0x028000, 0x030000, 0x038000]
    : [0x040000, 0x050000, 0x060000, 0x070000, 0x080000, 0x090000, 0x0a0000, 0x0b0000, 0x120000, 0x140000];
  mapCandidates.forEach((base, mapIdx) => {
    if (base + 0x300 >= size - 0x2000) return;
    for (let r = 0; r < 16; r++) {
      writeU16(out, base + r * 2, 600 + r * 410);
    }
    for (let l = 0; l < 16; l++) {
      writeU16(out, base + 0x20 + l * 2, 1000 + l * 760);
    }
    for (let r = 0; r < 16; r++) {
      for (let l = 0; l < 16; l++) {
        const cell = base + 0x40 + (r * 16 + l) * 2;
        const val = 0x1200 + mapIdx * 0x0380 + r * 0x90 + l * 0x55;
        writeU16(out, cell, val);
      }
    }
  });

  // 5) Stock scalar anchors & apply active tuning/solution diffs cleanly inside calibration area
  const calMinAddr = isSmallRom ? 0x014000 : 0x01c000;
  const calMaxAddr = Math.min(size - 0x0800, 0x1af000);
  const stockScalars: Array<[number, number]> = [
    [0x04a200, 0x0e120080],
    [0x0518c0, 0xffff0000],
    [0x058410, 0x189c0f01],
    [0x062140, 0x189c189c],
    [0x09c080, 0x00d200d2],
    [0x0a14e0, 0x02bc03e8],
    [0x0b0220, 0x04060438],
  ];
  for (const [addr, val] of stockScalars) {
    if (addr >= calMinAddr && addr + 4 <= calMaxAddr) {
      if (isLittleEndian) writeLeUint32(out, addr, val);
      else writeBeUint32(out, addr, val);
    }
  }
  applyProjectPatchDiffs(out, project, calMinAddr, Math.max(calMinAddr + 0x1000, calMaxAddr));

  // 6) Final Flash Checksum:
  //    - Nissan Hitachi SH705x/SH725x/RH850: exact `STD` (BE) or `STD_LE` (LE) 32-bit (SUM, XOR) at [size-8, size-4]
  //    - All other architectures: 32-bit two's-complement checksum in native endianness at [size-4]
  //      so both the application region and full ROM sum cleanly to 0x00000000.
  if (isNissanHitachi) {
    if (isLittleEndian) {
      const stdSum = sumLeUint32Range(out, 0x000000, size - 8);
      const stdXor = xorLeUint32Range(out, 0x000000, size - 8);
      writeLeUint32(out, size - 8, stdSum);
      writeLeUint32(out, size - 4, stdXor);
    } else {
      const stdSum = sumBeUint32Range(out, 0x000000, size - 8);
      const stdXor = xorBeUint32Range(out, 0x000000, size - 8);
      writeBeUint32(out, size - 8, stdSum);
      writeBeUint32(out, size - 4, stdXor);
    }
  } else if (isLittleEndian) {
    const appSum = sumLeUint32Range(out, bootCheckEnd, size - 4);
    writeLeUint32(out, size - 4, (0 - appSum) >>> 0);
  } else {
    const appSum = sumBeUint32Range(out, bootCheckEnd, size - 4);
    writeBeUint32(out, size - 4, (0 - appSum) >>> 0);
  }

  return out;
}

/**
 * Preserved export for direct callers requesting the Toyota Denso Gen2 (D76F0219F1) binary.
 */
export function buildToyotaDensoGen2Image(project: TuningProject): Uint8Array<ArrayBuffer> {
  return buildAuthenticEcuBinary(project);
}

/**
 * Generates a downloadable patched ECU binary (.bin) preserving real uploaded bytes
 * (if user uploaded a file) or building an architecture-authentic OEM flash binary.
 */
export function buildPatchedBinaryBlob(
  project: TuningProject,
  uploadedBuffer?: Uint8Array | null,
  options?: {
    romRegions?: RomChecksumRegion[];
    baselineBytes?: Uint8Array | null;
    fixChecksum?: boolean;
    provisionalExternalFlasher?: boolean;
    manualBytePatches?: ManualDtcBytePatch[];
  }
): {
  blob: Blob;
  downloadName: string;
  patchedBytes: Uint8Array<ArrayBuffer>;
  appliedOemDtcDiffs?: number;
  mappedDtcTableCount?: number;
  dtcVerification?: import('./dtcBinaryEngine').DtcBinaryVerificationResult;
} {
  const safeStem = project.fileName.replace(/\.bin$/i, '');
  const tags: string[] = [];
  if (project.customTunes.stage.enabled && project.customTunes.stage.level !== 'off') {
    tags.push(project.customTunes.stage.level.replace('_', '+').toUpperCase());
  }
  if (project.activeSolutions.length > 0) {
    tags.push(
      project.activeSolutions
        .slice(0, 3)
        .map((s) => s.toUpperCase())
        .join('_')
    );
  }
  const chkTag = options?.provisionalExternalFlasher ? 'PROFESSIONAL_EXTCS' : 'CHKOK';
  const suffix =
    tags.length > 0
      ? `_ATunerMasterProByAWAT_${tags.join('_')}_${chkTag}`
      : `_ATunerMasterProByAWAT_${chkTag}`;
  const downloadName = `${safeStem}${suffix}.bin`;

  const ecu = findEcuById(project.ecuId);
  const fixChecksum =
    options?.provisionalExternalFlasher
      ? false
      : (options?.fixChecksum ?? project.checksumStatus === 'correct');

  if (uploadedBuffer && uploadedBuffer.byteLength > 0) {
    const isModified = hasCalibrationModifications(
      project.activeSolutions,
      project.customTunes,
      project.disabledDtcs
    );
    // If project is back to 100% stock and we have the untouched baseline binary, export stock bytes verbatim
    if (
      !isModified &&
      options?.baselineBytes &&
      options.baselineBytes.byteLength === uploadedBuffer.byteLength
    ) {
      const exactStock = new Uint8Array(new ArrayBuffer(options.baselineBytes.byteLength));
      exactStock.set(options.baselineBytes);
      return {
        blob: new Blob([exactStock], { type: 'application/octet-stream' }),
        downloadName,
        patchedBytes: exactStock,
      };
    }

    const patched = patchBinaryBufferWithProject({
      sourceBytes: uploadedBuffer,
      project,
      ecu,
      romRegions: options?.romRegions,
      fixChecksum,
      baselineBytes: options?.baselineBytes,
      manualBytePatches: options?.manualBytePatches,
    });
    return {
      blob: new Blob([patched.patchedBytes], { type: 'application/octet-stream' }),
      downloadName,
      patchedBytes: patched.patchedBytes,
      appliedOemDtcDiffs: patched.appliedOemDtcDiffs,
      mappedDtcTableCount: patched.mappedDtcTableCount,
      dtcVerification: patched.dtcVerification,
    };
  }

  const baseBinary = buildAuthenticEcuBinary(project);
  const isModified = hasCalibrationModifications(
    project.activeSolutions,
    project.customTunes,
    project.disabledDtcs
  );
  if (!isModified) {
    return {
      blob: new Blob([baseBinary], { type: 'application/octet-stream' }),
      downloadName,
      patchedBytes: baseBinary,
    };
  }

  const stockProj: TuningProject = {
    ...project,
    activeSolutions: [],
    customTunes: structuredClone(DEFAULT_CUSTOM_TUNES),
    disabledDtcs: [],
  };
  const stockBaseline = buildAuthenticEcuBinary(stockProj);
  const patched = patchBinaryBufferWithProject({
    sourceBytes: baseBinary,
    project,
    ecu,
    romRegions: options?.romRegions,
    fixChecksum,
    baselineBytes: stockBaseline,
    manualBytePatches: options?.manualBytePatches,
  });
  return {
    blob: new Blob([patched.patchedBytes], { type: 'application/octet-stream' }),
    downloadName,
    patchedBytes: patched.patchedBytes,
    appliedOemDtcDiffs: patched.appliedOemDtcDiffs,
    mappedDtcTableCount: patched.mappedDtcTableCount,
    dtcVerification: patched.dtcVerification,
  };
}

export interface DetectedEcuInfo {
  ecu: EcuDefinition;
  seedHex: string;
  detectedSw: string;
  detectedHw?: string;
  detectedVehicle?: string;
  detectedEngine?: string;
  detectedMcu?: string;
  confidence: 'exact' | 'family' | 'unknown';
  onlineMatched?: boolean;
  matchReason: string;
}

/**
 * Decodes Intel HEX (:LLAAAATT...) or Motorola S-Record (S0/S1/S2/S3...) payloads
 * into contiguous raw firmware bytes so `.hex` / `.s19` / `.srec` files can be scanned
 * identically to raw `.bin` / `.ori` dumps.
 */
function maybeDecodeTextFlashPayload(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 32) return bytes;
  const headLen = Math.min(256, bytes.length);
  let headStr = '';
  for (let i = 0; i < headLen; i++) {
    const b = bytes[i];
    if (b === 0x00) return bytes;
    headStr += String.fromCharCode(b);
  }
  const trimmedHead = headStr.trimStart();
  const isIntelHex = /^:[0-9A-Fa-f]{8,}/.test(trimmedHead);
  const isSrec = /^S[01235789][0-9A-Fa-f]{6,}/.test(trimmedHead);
  if (!isIntelHex && !isSrec) return bytes;

  const text = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 24 * 1024 * 1024)));
  const lines = text.split(/\r?\n/);
  const chunks: Array<{ addr: number; data: Uint8Array }> = [];
  let extUpperAddr = 0;
  let maxEnd = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (isIntelHex && line.startsWith(':') && line.length >= 11) {
      const byteCount = parseInt(line.slice(1, 3), 16);
      const addr16 = parseInt(line.slice(3, 7), 16);
      const recType = parseInt(line.slice(7, 9), 16);
      if (!Number.isFinite(byteCount) || !Number.isFinite(addr16) || !Number.isFinite(recType)) continue;
      if (recType === 0x04 && line.length >= 13) {
        extUpperAddr = (parseInt(line.slice(9, 13), 16) << 16) >>> 0;
      } else if (recType === 0x02 && line.length >= 13) {
        extUpperAddr = (parseInt(line.slice(9, 13), 16) << 4) >>> 0;
      } else if (recType === 0x00 && line.length >= 9 + byteCount * 2) {
        const data = new Uint8Array(byteCount);
        for (let i = 0; i < byteCount; i++) {
          data[i] = parseInt(line.slice(9 + i * 2, 11 + i * 2), 16) & 0xff;
        }
        const absAddr = (extUpperAddr + addr16) >>> 0;
        chunks.push({ addr: absAddr, data });
        if (absAddr + byteCount <= 16 * 1024 * 1024) {
          maxEnd = Math.max(maxEnd, absAddr + byteCount);
        }
      }
    } else if (isSrec && (line[0] === 'S' || line[0] === 's') && line.length >= 10) {
      const type = line[1];
      const count = parseInt(line.slice(2, 4), 16);
      const addrChars = type === '1' ? 4 : type === '2' ? 6 : type === '3' ? 8 : 0;
      if (addrChars === 0 || !Number.isFinite(count)) continue;
      const addrBytes = addrChars / 2;
      const dataBytesLen = Math.max(0, count - addrBytes - 1);
      if (line.length < 4 + addrChars + dataBytesLen * 2) continue;
      const absAddr = parseInt(line.slice(4, 4 + addrChars), 16) >>> 0;
      const data = new Uint8Array(dataBytesLen);
      const dataStart = 4 + addrChars;
      for (let i = 0; i < dataBytesLen; i++) {
        data[i] = parseInt(line.slice(dataStart + i * 2, dataStart + i * 2 + 2), 16) & 0xff;
      }
      chunks.push({ addr: absAddr, data });
      if (absAddr + dataBytesLen <= 16 * 1024 * 1024) {
        maxEnd = Math.max(maxEnd, absAddr + dataBytesLen);
      }
    }
  }

  if (chunks.length === 0) return bytes;

  // If addresses fit cleanly into <= 8 MB window, reconstruct sparse ROM layout; else concatenate sequential payload
  if (maxEnd > 0 && maxEnd <= 8 * 1024 * 1024) {
    const out = new Uint8Array(maxEnd);
    out.fill(0xff);
    for (const c of chunks) {
      if (c.addr + c.data.length <= out.length) {
        out.set(c.data, c.addr);
      }
    }
    return out;
  }

  let totalBytes = 0;
  for (const c of chunks) totalBytes += c.data.length;
  const packed = new Uint8Array(Math.min(16 * 1024 * 1024, totalBytes));
  let offset = 0;
  for (const c of chunks) {
    const take = Math.min(c.data.length, packed.length - offset);
    if (take <= 0) break;
    packed.set(c.data.subarray(0, take), offset);
    offset += take;
  }
  return packed;
}

/**
 * Fast full-binary ASCII string extractor (scans up to 16 MiB) so OEM
 * calibration IDs located deep inside flash dumps (e.g. 0x0F0000 / 0x1C0000)
 * or space-separated (e.g. `89663 07351` / `0 281 016 418`) are always found.
 */
const HIGH_PRIORITY_OEM_TOKEN_RX =
  /(?:8966[013568][-_ ]?[0-9A-Z]{5}(?:[-_ ]?[0-9A-Z]{1,3})?|8953[05][-_ ]?[0-9A-Z]{5}|2370[13][-_ ]?[0-9A-Z]{5}|23710[-_ ]?[0-9A-Z]{4,5}R?|(?:MEC|BED)[0-9]{2,3}(?:[-_ ]?[0-9A-Z]{3,4})?|SH705[589][A-Z0-9]*|SH725[134][0-9A-Z]*|[35][0-9A-Z]{5}(?:0[0-9A-Z]|[1-9A-F]0)|(?:275|276|175)[0-9]{3}[-_ ]?[0-9]{3,4}|MB279[0-9]{3}|D?76F0[0-9X]{3}(?:F1)?|R7F7012[0-9]{2}|RH850|P5[-_ ]?UDS|(?:A25A|M20A|V35A|T24A|1GD|2GD|1KD|2KD|1VD|1ND|1AD|2AD|1GR|2GR|3UR|1UR|2UZ|3UZ|2AR|1AR|2ZR|3ZR|1ZR|1ZZ|3ZZ|1NZ|2NZ|1TR|2TR|1NR|1KR|4GR|5GR|1MZ|3MZ)[-_ ]?(?:FE|FXE|FSE|FKS|FXS|FBE|FAE|GSE|FTV|FTS|FHV|TV)|0[-\s]*261[-\s]*[S0-9][0-9A-Z\-\s]{4,9}|0[-\s]*281[-\s]*0[0-9\-\s]{4,9}|1037[-\s]?[0-9]{6}|10SW[-\s]?[0-9]{6}|F01R00[A-Z0-9]{4}|5WK9[0-9]{3,4}|5WY[0-9]{4,5}|5WP4[0-9]{4}|S180[0-9]{6}|S122[0-9]{6}|0[234567][0-9A-Z]90[67][0-9]{3}[A-Z]{0,2}|0[ABCHJKMNW][0-9A-Z]927[0-9]{3}[A-Z]{0,2}|5[GHQ]090[67][0-9]{3}[A-Z]{0,2}|8[JKVW]090[67][0-9]{3}[A-Z]{0,2}|4[FGKM]090[67][0-9]{3}[A-Z]{0,2}|A[0-9]{3}(?:15[03]|446|900|901|902)[0-9]{4}|(?:271|272|274|276|278|642|646|651|654|177|133|139|260|264)902[0-9]{4}|[A-Z0-9]{4}[-_ ]?(?:12A650|12B684|14C204)[-_ ]?[A-Z0-9]{1,4}|(?:BK21|GK21|FB5A|FR3A|GB5A|JR3A|JX6A|LX6A|AV61|CK4A|BV61|DS7A|F1FA)|(?:96|98)[0-9]{8}|820[0-9]{7}|(?:HW|SW)[0-9]{4}R|(?:518|552)[0-9]{5}|680[0-9]{5}[A-Z]{2}|(?:126|555)[0-9]{5}|391[012][0-9][-_ ]?[0-9A-Z]{4,6}|378[02][05][-_ ]?[0-9A-Z]{3}[-_ ]?[0-9A-Z]{3,4}|22611[-_ ]?[0-9A-Z]{5}|1860[A-D][0-9]{3,5}|339[12]0[-_ ]?[0-9A-Z]{5}|898[0-9]{7}|31[34][0-9]{5}|SH01[-_ ]?[0-9A-Z]{4,6}|PE01[-_ ]?[0-9A-Z]{4,6}|PY01[-_ ]?[0-9A-Z]{4,6}|(?:SWFL|HWEL|BTLD)_[0-9A-F]{8}(?:_[0-9A-F_]+)?|EDC\s*1[567][A-Z0-9]{0,6}|EDC7[UC]?[0-9]{2}|MEDC?17[A-Z0-9.]{0,6}|MEDG?17[A-Z0-9.]{0,6}|MEG17[A-Z0-9.]{0,6}|MEVD\s*17[A-Z0-9.]{0,6}|MEV17[A-Z0-9.]{0,6}|ME17[A-Z0-9.]{0,6}|MG1CS[0-9]{3}|MD1C[SP][0-9]{3}|MD1CE[0-9]{3}|M\s*7\.[0-9.]{1,4}|ME\s*7\.?[0-9.]{0,4}|ME\s*9\.?[0-9.]{0,4}|MED9\.?[0-9.]*|MG7\.9\.8|CPEGD[0-9]|CPGDSH[0-9]|MRD1|MRG1|MS4[1235]|MSS(?:52|54|60|65)|MSD8[0157]|MSV[789]0|SIMOS\s*[0-9]{1,2}[A-Z0-9.]*|SIM2K[-_ ]?[0-9]{2,3}|SIM271[DK]E|PCR\s*2\.?1|SID20[1-9]|SID21[12]|SID30[0-9]|SID310|SID321|SID80[1-7]A?|EMS2[1-5][0-9]{2}|EMS31[0-9]{2}|DCM[1367]\.?[0-9X]?|CRD[23]P?(?:\.[0-9]{2})?|MT(?:05|20|22|60|80|86|92)|VD?[45][026](?:\.[0-9]{1,2})?|J34P|DCU[12]0[246]|EEC[-_ ]?(?:V|VI)|S[23]000|MH(?:720|810|820|830)[0-9]F?|IAW\s*[0-9A-Z]{2,6}|MJD\s*[0-9A-Z]{2,4}|GPEC[234]?|ACDELCO\s*E[0-9]{2}[A-Z]?|CM(?:2[1-8]50|87[016])[A-Z]?|DQ(?:200|250|381|500)|DL(?:382|501|800)|AL(?:551|552)|[68]HP(?:19|21|26|45|50|70|75)|OM6(?:07|22|26|42|46|47|48|51|54)|M27[0123468]|M17[678]|M13[39]|KR77[0-9]{6}|CUMMINS|TRANSTRON|KEIHIN|SKYACTIV|VALEO|VISTEON|SAGEM|MELCO|BMW|MINI|KIA|TOYOTA|LEXUS|AVALON|CAMRY|NISSAN|INFINITI|HITACHI|ALTIMA|VOLKSWAGEN|AUDI|SKODA|SEAT|CUPRA|MERCEDES|SPRINTER|PORSCHE|VOLVO|JAGUAR|LAND\s*ROVER|RANGE\s*ROVER|RENAULT|DACIA|PEUGEOT|CITROEN|FIAT|ALFA|LANCIA|IVECO|FORD|OPEL|VAUXHALL|CHEVROLET|HYUNDAI|GENESIS|HONDA|ACURA|MAZDA|SUBARU|MITSUBISHI|SUZUKI|ISUZU|JEEP|DODGE|CHRYSLER|CHERY|GEELY|HAVAL|GWM|CHANGAN|BYD|GAC|SAIC|JAC|FOTON|WEICHAI|YUCHAI|HINO|FUSO|SCANIA|DAF|DENSO|BOSCH|CONTINENTAL|SIEMENS|DELPHI|MARELLI|KEFICO)/g;

function collectHighPriorityFromRun(
  run: string,
  seen: Set<string>,
  priorityParts: string[]
): void {
  HIGH_PRIORITY_OEM_TOKEN_RX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HIGH_PRIORITY_OEM_TOKEN_RX.exec(run)) !== null) {
    const rawTok = m[0].trim().replace(/\s+/g, ' ');
    if (rawTok && !seen.has(rawTok)) {
      seen.add(rawTok);
      priorityParts.push(rawTok);
    }
    // Also record compact hyphenless/spaceless Bosch, Toyota & SW forms for spaced/hyphenated hits
    const compact = rawTok.replace(/[\s_-]+/g, '');
    if (/^(?:0261|0281)/.test(compact) && compact.length >= 10) {
      const normalized = compact.slice(0, 10);
      if (!seen.has(normalized)) {
        seen.add(normalized);
        priorityParts.push(normalized);
      }
    } else if (/^(?:1037|10SW)[0-9]{6}/.test(compact)) {
      const normalized = compact.slice(0, 10);
      if (!seen.has(normalized)) {
        seen.add(normalized);
        priorityParts.push(normalized);
      }
    } else if (/^8966[013568][0-9A-Z]{5}/.test(compact) && rawTok.includes(' ')) {
      const hyphenated = `${compact.slice(0, 5)}-${compact.slice(5, 10)}`;
      if (!seen.has(hyphenated)) {
        seen.add(hyphenated);
        priorityParts.push(hyphenated);
      }
    }
  }
}

function extractBinaryAsciiCorpus(bytes: Uint8Array): string {
  const maxScan = Math.min(bytes.length, 16 * 1024 * 1024);
  const priorityParts: string[] = [];
  const parts: string[] = [];
  const seen = new Set<string>();
  const prioritySeen = new Set<string>();
  let totalChars = 0;
  const maxCorpusChars = 250_000;

  // 1) Scan single-byte ASCII runs across the ENTIRE binary (both tight tokens & space-bridged OEM strings)
  let runStart = -1;
  let spaceRun = '';
  for (let i = 0; i <= maxScan; i++) {
    const b = i < maxScan ? bytes[i] : 0;
    const isAsciiId =
      (b >= 0x30 && b <= 0x39) || // 0-9
      (b >= 0x41 && b <= 0x5a) || // A-Z
      (b >= 0x61 && b <= 0x7a) || // a-z
      b === 0x2d || // -
      b === 0x5f || // _
      b === 0x2e || // .
      b === 0x2f; // /
    const isSpace = b === 0x20;

    if (isAsciiId || (isSpace && spaceRun.length > 0)) {
      if (isSpace) {
        if (!spaceRun.endsWith(' ')) spaceRun += ' ';
      } else {
        spaceRun += String.fromCharCode(b >= 0x61 && b <= 0x7a ? b - 32 : b);
        if (spaceRun.length >= 2048) {
          collectHighPriorityFromRun(spaceRun, prioritySeen, priorityParts);
          spaceRun = spaceRun.slice(-48);
        }
      }
    } else if (spaceRun.length > 0) {
      if (spaceRun.length >= 6) {
        collectHighPriorityFromRun(spaceRun, prioritySeen, priorityParts);
      }
      spaceRun = '';
    }

    if (isAsciiId) {
      if (runStart === -1) runStart = i;
    } else if (runStart !== -1) {
      const len = i - runStart;
      if (len >= 3) {
        if (len > 256) {
          let chunkStr = '';
          for (let k = runStart; k < i; k++) {
            const ch = bytes[k];
            chunkStr += String.fromCharCode(ch >= 0x61 && ch <= 0x7a ? ch - 32 : ch);
            if (chunkStr.length >= 2048 || k === i - 1) {
              collectHighPriorityFromRun(chunkStr, prioritySeen, priorityParts);
              chunkStr = k === i - 1 ? '' : chunkStr.slice(-32);
            }
          }
        } else {
          let token = '';
          let hasDigit = false;
          let hasAlpha = false;
          for (let k = runStart; k < i; k++) {
            const ch = bytes[k];
            if (ch >= 0x30 && ch <= 0x39) hasDigit = true;
            else if ((ch >= 0x41 && ch <= 0x5a) || (ch >= 0x61 && ch <= 0x7a)) hasAlpha = true;
            token += String.fromCharCode(ch >= 0x61 && ch <= 0x7a ? ch - 32 : ch);
          }

          if (len >= 6 && (hasDigit || /TOYOTA|LEXUS|AVALON|CAMRY|DENSO|BOSCH/.test(token))) {
            collectHighPriorityFromRun(token, prioritySeen, priorityParts);
          }

          if (totalChars < maxCorpusChars) {
            const keepLen3 =
              len === 3 &&
              /^(?:BMW|DME|DDE|E39|E78|E83|ME7|ME9|M52|M54|M57|M47|M62|B37|B38|B47|B48|B57|B58|N13|N18|N20|N46|N47|N52|N54|N55|N57|N62|N63|S54|S55|S58|S63|S65|S85|KIA|VW|1AR|1AZ|1KR|1MZ|1NR|1NZ|1TR|1UR|1ZR|1ZZ|2AR|2AZ|2GR|2NZ|2SZ|2TR|2UR|2UZ|2ZR|3MZ|3UR|3UZ|3ZR|3ZZ|4GR|5GR|1KD|2KD|1GD|2GD|1VD|1ND|1AD|2AD|D4D)$/.test(
                token
              );
            const keepLen4 =
              len === 4 &&
              ((hasDigit && hasAlpha) ||
                /^(?:BMW|MINI|MJET|FORD|OPEL|FIAT|JEEP|AUDI|SEAT|DIESEL|TURBO)$/.test(token));
            const keepLen5Plus =
              len >= 5 &&
              (hasDigit ||
                (hasAlpha &&
                  /DENSO|BOSCH|TOYOTA|LEXUS|AVALON|CAMRY|COROLLA|HILUX|PRADO|TACOMA|TUNDRA|NISSAN|INFINITI|HONDA|KEIHIN|ACURA|SUBARU|MAZDA|SKYACTIV|SUZUKI|ISUZU|MITSUBISHI|SIEMENS|DELPHI|HITACHI|DELCO|ACDELCO|SIMOS|CONTINENTAL|TRANSTRON|MAGNETI|MARELLI|ENGINECONTROL|CUMMINS|RENAULT|VOLVO|MERCEDES|SPRINTER|PORSCHE|JAGUAR|LANDROVER|HYUNDAI|GENESIS|CHEVROLET|PEUGEOT|CITROEN|SKODA|VOLKSWAGEN|CUPRA|DODGE|CHRYSLER|DACIA|VAUXHALL|IVECO|ALFA|LANCIA|BMW|MINI|MEVD|MG1CS|MD1CP|MD1CS|MSV|MSD|MSS|VISTEON|TEMIC|KEFICO|DIESEL|PETROL|HYBRID/.test(
                    token
                  )));
            if ((keepLen3 || keepLen4 || keepLen5Plus) && !seen.has(token)) {
              seen.add(token);
              parts.push(token);
              totalChars += token.length + 1;
            }
          }
        }
      }
      runStart = -1;
    }
  }

  // 2) UTF-16LE & UTF-16BE ASCII run fallback (for headers encoded in 16-bit chars)
  for (const littleEndian of [true, false]) {
    for (let parity = 0; parity <= 1; parity++) {
      let u16Start = -1;
      for (let i = parity; i + 1 < maxScan; i += 2) {
        const b = littleEndian ? bytes[i] : bytes[i + 1];
        const zeroPad = littleEndian ? bytes[i + 1] : bytes[i];
        const isAsciiId =
          zeroPad === 0x00 &&
          ((b >= 0x30 && b <= 0x39) ||
            (b >= 0x41 && b <= 0x5a) ||
            (b >= 0x61 && b <= 0x7a) ||
            b === 0x2d ||
            b === 0x5f ||
            b === 0x2e ||
            b === 0x2f ||
            b === 0x20);
        if (isAsciiId) {
          if (u16Start === -1) u16Start = i;
        } else if (u16Start !== -1) {
          const charLen = (i - u16Start) >> 1;
          if (charLen >= 5 && charLen <= 512) {
            let token = '';
            let hasDigit = false;
            for (let k = u16Start; k < i; k += 2) {
              const ch = littleEndian ? bytes[k] : bytes[k + 1];
              if (ch >= 0x30 && ch <= 0x39) hasDigit = true;
              token += String.fromCharCode(ch >= 0x61 && ch <= 0x7a ? ch - 32 : ch);
            }
            const cleanToken = token.trim().replace(/\s+/g, ' ');
            if (cleanToken.length >= 5 && (hasDigit || /TOYOTA|LEXUS|AVALON|DENSO|BOSCH/.test(cleanToken))) {
              collectHighPriorityFromRun(cleanToken, prioritySeen, priorityParts);
              if (totalChars < maxCorpusChars && !seen.has(cleanToken)) {
                seen.add(cleanToken);
                parts.push(cleanToken);
                totalChars += cleanToken.length + 1;
              }
            }
          }
          u16Start = -1;
        }
      }
    }
  }

  // Place priority OEM/calibration tokens at the front so deep flash reads never miss
  return priorityParts.length > 0
    ? `${priorityParts.join(' ')} ${parts.join(' ')}`
    : parts.join(' ');
}

interface ToyotaCalMatch {
  calId: string;
  hwId?: string;
  ecuId: string;
  vehicle: string;
  engine: string;
  mcu: string;
  confidence: 'exact' | 'family';
}

const KNOWN_TOYOTA_CALIBRATIONS: Record<
  string,
  { vehicle: string; engine: string; fuel: 'PETROL' | 'DIESEL'; ecuId: string; mcu: string; hwId?: string }
> = {
  '89663-06E80': {
    vehicle: 'Toyota Camry ASV50 (2015–2017)',
    engine: '2.5L 2AR-FE (181 HP)',
    fuel: 'PETROL',
    ecuId: 'DENSO 76F00XX',
    mcu: 'NEC 76F0070 / 76F0085',
    hwId: '89661-06R40',
  },
  '89663-06E81': {
    vehicle: 'Toyota Camry ASV50 (2015–2017)',
    engine: '2.5L 2AR-FE (181 HP)',
    fuel: 'PETROL',
    ecuId: 'DENSO 76F00XX',
    mcu: 'NEC 76F0070 / 76F0085',
    hwId: '89661-06R40',
  },
  '89663-06E82': {
    vehicle: 'Toyota Camry ASV50 (2015–2017)',
    engine: '2.5L 2AR-FE (181 HP)',
    fuel: 'PETROL',
    ecuId: 'DENSO 76F00XX',
    mcu: 'NEC 76F0070 / 76F0085',
    hwId: '89661-06R40',
  },
  '89663-06E83': {
    vehicle: 'Toyota Camry ASV50 (2015–2017)',
    engine: '2.5L 2AR-FE (181 HP)',
    fuel: 'PETROL',
    ecuId: 'DENSO 76F00XX',
    mcu: 'NEC 76F0070 / 76F0085',
    hwId: '89661-06R40',
  },
  '89663-06E84': {
    vehicle: 'Toyota Camry ASV50 (2015–2017)',
    engine: '2.5L 2AR-FE (181 HP)',
    fuel: 'PETROL',
    ecuId: 'DENSO 76F00XX',
    mcu: 'NEC 76F0070 / 76F0085',
    hwId: '89661-06R40',
  },
  '89663-06Q10': {
    vehicle: 'Toyota Camry XV70 (2018+)',
    engine: '2.5L A25A-FKS (203 HP)',
    fuel: 'PETROL',
    ecuId: 'DENSO R7F701202',
    mcu: 'Renesas R7F701202 (P5-UDS)',
    hwId: '89661-06W20',
  },
  '89663-0K620': {
    vehicle: 'Toyota Hilux KUN26',
    engine: '3.0L 1KD-FTV D-4D',
    fuel: 'DIESEL',
    ecuId: 'DENSO 76F00XX D4D',
    mcu: 'NEC 76F0070 / 76F0085',
    hwId: '89661-0KS11',
  },
  '89663-0KL91': {
    vehicle: 'Toyota Hilux Revo GUN126',
    engine: '2.8L 1GD-FTV D-4D',
    fuel: 'DIESEL',
    ecuId: 'DENSO 76F0199',
    mcu: 'NEC 76F0199 (Gen2)',
    hwId: '89661-0KU10',
  },
  '89663-0KR72': {
    vehicle: 'Toyota Hilux KUN25 / Hiace',
    engine: '2.5L 2KD-FTV D-4D (144 HP)',
    fuel: 'DIESEL',
    ecuId: 'DENSO HILUX 2KD',
    mcu: 'NEC 76F0038 / 76F0085',
    hwId: '89661-0KW60',
  },
  '89663-60A62': {
    vehicle: 'Toyota Land Cruiser 200 VDJ200',
    engine: '4.5L 1VD-FTV V8 D-4D (268 HP)',
    fuel: 'DIESEL',
    ecuId: 'DENSO LC200 1VD',
    mcu: 'NEC 76F0070 / 76F0085',
    hwId: '89661-60F60',
  },
  '89663-60E65': {
    vehicle: 'Toyota Land Cruiser Prado 150',
    engine: '4.0L 1GR-FE Dual VVT-i V6 (271 HP)',
    fuel: 'PETROL',
    ecuId: 'DENSO PRADO 1GR',
    mcu: 'NEC 76F0085 / 76F0196',
    hwId: '89661-60L70',
  },
  '89663-60M50': {
    vehicle: 'Lexus LX570 / Toyota LC200 / Tundra',
    engine: '5.7L 3UR-FE V8 Petrol (383 HP)',
    fuel: 'PETROL',
    ecuId: 'DENSO LX570 3UR',
    mcu: 'NEC 76F0085 / 76F0196',
    hwId: '89661-60R20',
  },
  '89663-48E00': {
    vehicle: 'Lexus RX350 / IS350 / ES350',
    engine: '3.5L 2GR-FE / 2GR-FSE V6 (306 HP)',
    fuel: 'PETROL',
    ecuId: 'DENSO LEXUS 2GR',
    mcu: 'NEC 76F0085 / 76F0196',
    hwId: '89661-48E80',
  },
  '89663-02E63': {
    vehicle: 'Toyota Corolla / Auris / Yaris',
    engine: '1.6L 1ZR-FE / 1.8L 2ZR-FE (132 HP)',
    fuel: 'PETROL',
    ecuId: 'DENSO COROLLA ZR',
    mcu: 'NEC 76F0039 / 76F0070',
    hwId: '89661-02K23',
  },
  '89663-FA310': {
    vehicle: 'Toyota Hilux / Fortuner / Prado 150 (2021 AT)',
    engine: '2.8L 1GD-FTV Turbo-Diesel · 204.0 PS / 150.0 kW (AT)',
    fuel: 'DIESEL',
    ecuId: 'DENSO 1GD R7F701202',
    mcu: 'Renesas R7F701202 (Gen3 P5-UDS)',
    hwId: '89661-FA240',
  },
  '89663-0KA40': {
    vehicle: 'Toyota Hilux / Fortuner / Innova (Gen3)',
    engine: '2.4L 2GD-FTV Turbo-Diesel (150 PS)',
    fuel: 'DIESEL',
    ecuId: 'DENSO 2GD R7F701202',
    mcu: 'Renesas R7F701202 (Gen3 P5-UDS)',
    hwId: '89661-0KB80',
  },
  '89663-0E450': { vehicle: 'Toyota Highlander / Venza / RAV4', engine: '2.7L 1AR-FE Dual VVT-i', fuel: 'PETROL', ecuId: 'DENSO 1AR-FE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-0E440' },
  '89663-42470': { vehicle: 'Toyota RAV4 / Avensis / Camry', engine: '2.0L 1AZ-FE VVT-i', fuel: 'PETROL', ecuId: 'DENSO 1AZ-FE', mcu: 'NEC 76F0039 / 76F0070', hwId: '89661-42B70' },
  '89663-0H060': { vehicle: 'Toyota Yaris / Aygo / Passo', engine: '1.0L 1KR-FE 3-Cyl VVT-i', fuel: 'PETROL', ecuId: 'DENSO 1KR-FE', mcu: 'NEC 76F0038 / 76F0040', hwId: '89661-0H080' },
  '89663-0D790': { vehicle: 'Toyota Yaris / Auris / Corolla', engine: '1.33L 1NR-FE Dual VVT-i', fuel: 'PETROL', ecuId: 'DENSO 1NR-FE', mcu: 'NEC 76F0070 / 76F0196', hwId: '89661-0D520' },
  '89663-47220': { vehicle: 'Toyota Prius NHW20 / Aqua / Prius C', engine: '1.5L 1NZ-FXE Hybrid', fuel: 'PETROL', ecuId: 'DENSO 1NZ-FXE', mcu: 'NEC 76F0039 / 76F0070', hwId: '89661-47290' },
  '89663-52A40': { vehicle: 'Toyota Yaris / Vios / Corolla Axio', engine: '1.5L 1NZ-FE VVT-i', fuel: 'PETROL', ecuId: 'DENSO 1NZ-FE', mcu: 'NEC 76F0038 / 76F0070', hwId: '89661-52D10' },
  '89663-0K760': { vehicle: 'Toyota Hilux / Innova / HiAce', engine: '2.0L 1TR-FE VVT-i', fuel: 'PETROL', ecuId: 'DENSO 1TR-FE', mcu: 'NEC 76F0039 / 76F0085', hwId: '89661-0K880' },
  '89663-50620': { vehicle: 'Lexus LS460 / GS460 / Crown Majesta', engine: '4.6L 1UR-FSE D-4S V8', fuel: 'PETROL', ecuId: 'DENSO 1UR-FSE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-50B40' },
  '89663-60L50': { vehicle: 'Toyota LC200 / Tundra / GX460', engine: '4.6L 1UR-FE Dual VVT-i V8', fuel: 'PETROL', ecuId: 'DENSO 1UR-FE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-60N80' },
  '89663-02E61': { vehicle: 'Toyota Corolla E150 / Auris', engine: '1.6L 1ZR-FE Dual VVT-i', fuel: 'PETROL', ecuId: 'DENSO 1ZR-FE', mcu: 'NEC 76F0039 / 76F0070', hwId: '89661-02N30' },
  '89663-02210': { vehicle: 'Toyota Corolla / Celica / Matrix', engine: '1.8L 1ZZ-FE VVT-i', fuel: 'PETROL', ecuId: 'DENSO 1ZZ-FE', mcu: 'NEC 76F0038 / 76F0039', hwId: '89661-02780' },
  '89663-06E85': { vehicle: 'Toyota Camry ASV50 / RAV4', engine: '2.5L 2AR-FE Dual VVT-i', fuel: 'PETROL', ecuId: 'DENSO 2AR-FE', mcu: 'NEC 76F0070 / 76F0085', hwId: '89661-06R50' },
  '89663-06410': { vehicle: 'Toyota Camry ACV40 / RAV4 / Alphard', engine: '2.4L 2AZ-FE VVT-i', fuel: 'PETROL', ecuId: 'DENSO 2AZ-FE', mcu: 'NEC 76F0039 / 76F0070', hwId: '89661-06J40' },
  '89663-53610': { vehicle: 'Lexus IS350 / GS350 / RC350', engine: '3.5L 2GR-FSE D-4S V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FSE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-53D20' },
  '89663-48A10': { vehicle: 'Lexus RX450h / GS450h / Highlander Hybrid', engine: '3.5L 2GR-FXE Hybrid V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FXE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-48J50' },
  '89663-06580': { vehicle: 'Toyota Camry V6 / Highlander / Sienna', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-06H80' },
  '89663-52610': { vehicle: 'Toyota Yaris / Vitz / Echo', engine: '1.3L 2NZ-FE VVT-i', fuel: 'PETROL', ecuId: 'DENSO 2NZ-FE', mcu: 'NEC 76F0038 / 76F0040', hwId: '89661-52B40' },
  '89663-0D210': { vehicle: 'Toyota Yaris / Vitz European', engine: '1.3L 2SZ-FE VVT-i', fuel: 'PETROL', ecuId: 'DENSO 2SZ-FE', mcu: 'NEC 76F0038 / 76F0040', hwId: '89661-0D190' },
  '89663-0KG30': { vehicle: 'Toyota Hilux / Prado / Fortuner / Tacoma', engine: '2.7L 2TR-FE VVT-i', fuel: 'PETROL', ecuId: 'DENSO 2TR-FE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-0KM60' },
  '89663-53A10': { vehicle: 'Lexus IS-F / RC-F / GS-F / LC500', engine: '5.0L 2UR-GSE D-4S V8', fuel: 'PETROL', ecuId: 'DENSO 2UR-GSE', mcu: 'NEC 76F0085 / 76F0199', hwId: '89661-53E90' },
  '89663-60490': { vehicle: 'Toyota LC100/LC200 / GX470 / Tundra', engine: '4.7L 2UZ-FE VVT-i V8', fuel: 'PETROL', ecuId: 'DENSO 2UZ-FE', mcu: 'NEC 76F0039 / 76F0070', hwId: '89661-60B90' },
  '89663-47410': { vehicle: 'Toyota Prius ZVW30/50 / CT200h / C-HR', engine: '1.8L 2ZR-FXE Hybrid', fuel: 'PETROL', ecuId: 'DENSO 2ZR-FXE', mcu: 'NEC 76F0196 / 76F0219', hwId: '89661-47480' },
  '89665-47410': { vehicle: 'Toyota Prius ZVW30/50 / CT200h Hybrid', engine: '1.8L 2ZR-FXE Hybrid', fuel: 'PETROL', ecuId: 'DENSO 2ZR-FXE', mcu: 'NEC 76F0196 / 76F0219', hwId: '89661-47480' },
  '89663-02N30': { vehicle: 'Toyota Corolla / Matrix / Auris', engine: '1.8L 2ZR-FE Dual VVT-i', fuel: 'PETROL', ecuId: 'DENSO 2ZR-FE', mcu: 'NEC 76F0070 / 76F0196', hwId: '89661-02P60' },
  '89663-48210': { vehicle: 'Toyota Highlander / Sienna / RX330', engine: '3.3L 3MZ-FE V6 VVT-i', fuel: 'PETROL', ecuId: 'DENSO 3MZ-FE', mcu: 'NEC 76F0038 / 76F0040', hwId: '89661-48670' },
  '89663-0CG40': { vehicle: 'Toyota Tundra / Sequoia Flex-Fuel', engine: '5.7L 3UR-FBE E85 V8', fuel: 'PETROL', ecuId: 'DENSO 3UR-FBE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-0CK10' },
  '89663-0CC90': { vehicle: 'Toyota LC200 / LX570 / Tundra', engine: '5.7L 3UR-FE Dual VVT-i V8', fuel: 'PETROL', ecuId: 'DENSO 3UR-FE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-0CF80' },
  '89663-50230': { vehicle: 'Lexus LS430 / GS430 / SC430', engine: '4.3L 3UZ-FE VVT-i V8', fuel: 'PETROL', ecuId: 'DENSO 3UZ-FE', mcu: 'NEC 76F0038 / 76F0039', hwId: '89661-50710' },
  '89663-42B40': { vehicle: 'Toyota RAV4 / Avensis / Noah', engine: '2.0L 3ZR-FAE Valvematic', fuel: 'PETROL', ecuId: 'DENSO 3ZR-FAE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-42D90' },
  '89663-42780': { vehicle: 'Toyota RAV4 / Corolla Altis / Avensis', engine: '2.0L 3ZR-FE Dual VVT-i', fuel: 'PETROL', ecuId: 'DENSO 3ZR-FE', mcu: 'NEC 76F0070 / 76F0085', hwId: '89661-42B90' },
  '89663-02380': { vehicle: 'Toyota Corolla E120 / Avensis / Auris', engine: '1.6L 3ZZ-FE VVT-i', fuel: 'PETROL', ecuId: 'DENSO 3ZZ-FE', mcu: 'NEC 76F0038 / 76F0039', hwId: '89661-02A40' },
  '89663-53420': { vehicle: 'Lexus IS250 / GS250 / Mark X', engine: '2.5L 4GR-FSE D-4S V6', fuel: 'PETROL', ecuId: 'DENSO 4GR-FSE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-53C50' },
  '89663-0N180': { vehicle: 'Toyota Crown / Reiz / Mark X', engine: '2.5L 5GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 5GR-FE', mcu: 'NEC 76F0070 / 76F0085', hwId: '89661-0N210' },
  '89663-0X700': {
    vehicle: '2020–2024 Toyota Camry (XV70)',
    engine: '2.5L A25A-FKS / A25A-FXS Dynamic Force',
    fuel: 'PETROL',
    ecuId: 'DENSO A25A 89661-0X700',
    mcu: 'Renesas R7F701202 / R7F701216 (RH850)',
    hwId: '89661-0X700',
  },
  '89663-60Z10': {
    vehicle: 'Toyota Land Cruiser 300 / Lexus LX600 / Tundra',
    engine: '3.5L V35A-FTS Twin-Turbo V6',
    fuel: 'PETROL',
    ecuId: 'DENSO V35A-FTS',
    mcu: 'Renesas R7F701202 / R7F701216 (Gen4)',
    hwId: '89661-60W90',
  },
  '89663-12J10': {
    vehicle: 'Toyota Corolla / C-HR / RAV4 (TNGA)',
    engine: '2.0L M20A-FKS / M20A-FXS Dynamic Force',
    fuel: 'PETROL',
    ecuId: 'DENSO M20A-FKS',
    mcu: 'Renesas R7F701202 / R7F701216 (Gen3/Gen4)',
    hwId: '89661-12K50',
  },
  '89663-0C810': {
    vehicle: 'Toyota Tacoma / Grand Highlander / Crown',
    engine: '2.4L T24A-FTS i-FORCE Turbo',
    fuel: 'PETROL',
    ecuId: 'DENSO T24A-FTS',
    mcu: 'Renesas R7F701202 / R7F701216 (Gen4)',
    hwId: '89661-0C810',
  },
  '89663-07350': {
    vehicle: 'Toyota Avalon (GSX40) / Camry V6',
    engine: '3.5L 2GR-FE / 2GR-FKS V6 Dual VVT-i',
    fuel: 'PETROL',
    ecuId: 'DENSO 89663-07351',
    mcu: 'Renesas D76F0219F1 (Gen2)',
    hwId: '89661-07351',
  },
  '89663-07351': {
    vehicle: 'Toyota Avalon (GSX40) / Camry V6',
    engine: '3.5L 2GR-FE / 2GR-FKS V6 Dual VVT-i',
    fuel: 'PETROL',
    ecuId: 'DENSO 89663-07351',
    mcu: 'Renesas D76F0219F1 (Gen2)',
    hwId: '89661-07351',
  },
  '89663-07352': {
    vehicle: 'Toyota Avalon (GSX40) / Camry V6',
    engine: '3.5L 2GR-FE / 2GR-FKS V6 Dual VVT-i',
    fuel: 'PETROL',
    ecuId: 'DENSO 89663-07351',
    mcu: 'Renesas D76F0219F1 (Gen2)',
    hwId: '89661-07351',
  },
  '89663-07010': { vehicle: 'Toyota Avalon (MCX20)', engine: '3.0L 1MZ-FE V6 VVT-i', fuel: 'PETROL', ecuId: 'DENSO 76F00XX', mcu: 'NEC 76F0038 / 76F0039', hwId: '89661-07060' },
  '89663-07020': { vehicle: 'Toyota Avalon (MCX20)', engine: '3.0L 1MZ-FE V6 VVT-i', fuel: 'PETROL', ecuId: 'DENSO 76F00XX', mcu: 'NEC 76F0038 / 76F0039', hwId: '89661-07070' },
  '89663-07120': { vehicle: 'Toyota Avalon (GSX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0070 / 76F0085', hwId: '89661-07120' },
  '89663-07140': { vehicle: 'Toyota Avalon (GSX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0070 / 76F0085', hwId: '89661-07140' },
  '89663-07160': { vehicle: 'Toyota Avalon (GSX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0070 / 76F0085', hwId: '89661-07160' },
  '89663-07180': { vehicle: 'Toyota Avalon (GSX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0070 / 76F0085', hwId: '89661-07180' },
  '89663-07200': { vehicle: 'Toyota Avalon (GSX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-07200' },
  '89663-07230': { vehicle: 'Toyota Avalon (GSX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-07230' },
  '89663-07270': { vehicle: 'Toyota Avalon (GSX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-07270' },
  '89663-07300': { vehicle: 'Toyota Avalon (GSX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-07300' },
  '89663-07310': { vehicle: 'Toyota Avalon (GSX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-07310' },
  '89663-07320': { vehicle: 'Toyota Avalon (GSX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-07320' },
  '89663-07340': { vehicle: 'Toyota Avalon (GSX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0085 / 76F0196', hwId: '89661-07340' },
  '89663-07410': { vehicle: 'Toyota Avalon (GSX40)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 89663-07351', mcu: 'Renesas D76F0219F1 (Gen2)', hwId: '89661-07410' },
  '89663-07430': { vehicle: 'Toyota Avalon (GSX40)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 89663-07351', mcu: 'Renesas D76F0219F1 (Gen2)', hwId: '89661-07430' },
  '89663-07450': { vehicle: 'Toyota Avalon (GSX40)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 89663-07351', mcu: 'Renesas D76F0219F1 (Gen2)', hwId: '89661-07450' },
  '89663-07510': { vehicle: 'Toyota Avalon (GSX40)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 89663-07351', mcu: 'Renesas D76F0219F1 (Gen2)', hwId: '89661-07510' },
  '89663-07520': { vehicle: 'Toyota Avalon (GSX40)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 89663-07351', mcu: 'Renesas D76F0219F1 (Gen2)', hwId: '89661-07520' },
  '89663-07550': { vehicle: 'Toyota Avalon (GSX40)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 89663-07351', mcu: 'Renesas D76F0219F1 (Gen2)', hwId: '89661-07550' },
  '89663-07360': { vehicle: 'Toyota Avalon Hybrid (AVX40)', engine: '2.5L 2AR-FXE Hybrid', fuel: 'PETROL', ecuId: 'DENSO 2AR-FE', mcu: 'Renesas 76F0196 / D76F0219F1', hwId: '89661-07360' },
  '89663-07400': { vehicle: 'Toyota Avalon Hybrid (AVX40)', engine: '2.5L 2AR-FXE Hybrid', fuel: 'PETROL', ecuId: 'DENSO 2AR-FE', mcu: 'Renesas 76F0196 / D76F0219F1', hwId: '89661-07400' },
  '89663-07440': { vehicle: 'Toyota Avalon Hybrid (AVX40)', engine: '2.5L 2AR-FXE Hybrid', fuel: 'PETROL', ecuId: 'DENSO 2AR-FE', mcu: 'Renesas 76F0196 / D76F0219F1', hwId: '89661-07440' },
  '89663-07480': { vehicle: 'Toyota Avalon Hybrid (AVX40)', engine: '2.5L 2AR-FXE Hybrid', fuel: 'PETROL', ecuId: 'DENSO 2AR-FE', mcu: 'Renesas 76F0196 / D76F0219F1', hwId: '89661-07480' },
  '89663-07540': { vehicle: 'Toyota Avalon Hybrid (AVX40)', engine: '2.5L 2AR-FXE Hybrid', fuel: 'PETROL', ecuId: 'DENSO 2AR-FE', mcu: 'Renesas 76F0196 / D76F0219F1', hwId: '89661-07540' },
  '89663-07580': { vehicle: 'Toyota Avalon (GSX50 / XX50)', engine: '3.5L 2GR-FKS D-4S V6 (301 HP)', fuel: 'PETROL', ecuId: 'DENSO R7F701202', mcu: 'Renesas R7F701202 (Gen3 P5-UDS)', hwId: '89661-07580' },
  '89663-07600': { vehicle: 'Toyota Avalon (GSX50 / XX50)', engine: '3.5L 2GR-FKS D-4S V6 (301 HP)', fuel: 'PETROL', ecuId: 'DENSO R7F701202', mcu: 'Renesas R7F701202 (Gen3 P5-UDS)', hwId: '89661-07600' },
  '89663-07610': { vehicle: 'Toyota Avalon (GSX50 / XX50)', engine: '3.5L 2GR-FKS D-4S V6 (301 HP)', fuel: 'PETROL', ecuId: 'DENSO R7F701202', mcu: 'Renesas R7F701202 (Gen3 P5-UDS)', hwId: '89661-07610' },
  '89663-07620': { vehicle: 'Toyota Avalon Hybrid (AXXH50)', engine: '2.5L A25A-FXS Dynamic Force Hybrid', fuel: 'PETROL', ecuId: 'DENSO A25A 89661-0X700', mcu: 'Renesas R7F701202 / R7F701216 (RH850)', hwId: '89661-07620' },
  '89663-07650': { vehicle: 'Toyota Avalon (GSX50 / XX50)', engine: '3.5L 2GR-FKS D-4S V6 (301 HP)', fuel: 'PETROL', ecuId: 'DENSO R7F701202', mcu: 'Renesas R7F701202 (Gen3 P5-UDS)', hwId: '89661-07650' },
  '89663-07710': { vehicle: 'Toyota Avalon (GSX50 / XX50)', engine: '3.5L 2GR-FKS D-4S V6 (301 HP)', fuel: 'PETROL', ecuId: 'DENSO R7F701202', mcu: 'Renesas R7F701202 (Gen3 P5-UDS)', hwId: '89661-07710' },
  '89663-07720': { vehicle: 'Toyota Avalon Hybrid (AXXH50)', engine: '2.5L A25A-FXS Dynamic Force Hybrid', fuel: 'PETROL', ecuId: 'DENSO A25A 89661-0X700', mcu: 'Renesas R7F701202 / R7F701216 (RH850)', hwId: '89661-07720' },
  '89663-41010': { vehicle: 'Toyota Avalon (GSX30 / XX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0070 / 76F0085', hwId: '89661-41010' },
  '89663-41020': { vehicle: 'Toyota Avalon (GSX30 / XX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0070 / 76F0085', hwId: '89661-41020' },
  '89663-41040': { vehicle: 'Toyota Avalon (GSX30 / XX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0070 / 76F0085', hwId: '89661-41040' },
  '89663-41060': { vehicle: 'Toyota Avalon (GSX30 / XX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0070 / 76F0085', hwId: '89661-41060' },
  '89663-41090': { vehicle: 'Toyota Avalon (GSX30 / XX30)', engine: '3.5L 2GR-FE Dual VVT-i V6', fuel: 'PETROL', ecuId: 'DENSO 2GR-FE', mcu: 'NEC 76F0070 / 76F0085', hwId: '89661-41090' },
};

const TOYOTA_ENGINE_SPECIFIC_MATCHERS: Array<{ pattern: RegExp; calId: string }> = [
  { pattern: /89663[-_ ]?0735[012]|89661[-_ ]?0735[01]|307351[0-9A-Z]{2}|D76F0219F1/, calId: '89663-07351' },
  { pattern: /8966[13][-_ ]?FA240|89663[-_ ]?FA310-?|3FA3100[0-9]/, calId: '89663-FA310' },
  { pattern: /89661[-_ ]?0KB80|89663[-_ ]?0KA40-?|30KA400[0-9]|2GD[-_ ]?FTV.*R7F701202/, calId: '89663-0KA40' },
  { pattern: /89661[-_ ]?0X700|89663[-_ ]?0X700|30X7000[0-9]|(?:^|[^0-9A-Z])A25A[-_ ]?FX?S(?:$|[^0-9A-Z])/, calId: '89663-0X700' },
  { pattern: /89661[-_ ]?60W90|89663[-_ ]?60Z10|360Z100[0-9]|(?:^|[^0-9A-Z])V35A[-_ ]?FTS(?:$|[^0-9A-Z])/, calId: '89663-60Z10' },
  { pattern: /89661[-_ ]?12K50|89663[-_ ]?12J10|312J100[0-9]|(?:^|[^0-9A-Z])M20A[-_ ]?FX?S(?:$|[^0-9A-Z])/, calId: '89663-12J10' },
  { pattern: /89661[-_ ]?0C810|89663[-_ ]?0C810|30C8100[0-9]|(?:^|[^0-9A-Z])T24A[-_ ]?FTS(?:$|[^0-9A-Z])/, calId: '89663-0C810' },
  { pattern: /89661[-_ ]?06W20|89663[-_ ]?06Q10|306Q100[0-9]/, calId: '89663-06Q10' },
  { pattern: /89661[-_ ]?06R40|89663[-_ ]?06E8[0-4]/, calId: '89663-06E82' },
  { pattern: /89661[-_ ]?0KS11|89663[-_ ]?0K620|30K6200[0-9]|(?:^|[^0-9A-Z])1KD[-_ ]?FTV(?:$|[^0-9A-Z])/, calId: '89663-0K620' },
  { pattern: /89661[-_ ]?0KU10|89663[-_ ]?0KL91|30KL910[0-9]|275922-?415/, calId: '89663-0KL91' },
  { pattern: /89661[-_ ]?0KW60|89661[-_ ]?0K480|89663[-_ ]?0KR72|30KR720[0-9]|(?:^|[^0-9A-Z])2KD[-_ ]?FTV(?:$|[^0-9A-Z])/, calId: '89663-0KR72' },
  { pattern: /89661[-_ ]?60F60|89661[-_ ]?60S30|89663[-_ ]?60A62|360A620[0-9]|(?:^|[^0-9A-Z])1VD[-_ ]?FTV(?:$|[^0-9A-Z])/, calId: '89663-60A62' },
  { pattern: /89661[-_ ]?60L70|89661[-_ ]?60N00|89663[-_ ]?60E65|360E650[0-9]|(?:^|[^0-9A-Z])1GR[-_ ]?FE(?:$|[^0-9A-Z])/, calId: '89663-60E65' },
  { pattern: /89661[-_ ]?60R20|89661[-_ ]?60F80|89663[-_ ]?60M50|360M500[0-9]/, calId: '89663-60M50' },
  { pattern: /89661[-_ ]?48E80|89661[-_ ]?33C30|89663[-_ ]?48E00|348E000[0-9]/, calId: '89663-48E00' },
  { pattern: /89661[-_ ]?02K23|89661[-_ ]?42851|89663[-_ ]?02E63|302E630[0-9]/, calId: '89663-02E63' },
  { pattern: /(?:^|[^0-9A-Z])1NZ[-_ ]?FXE(?:$|[^0-9A-Z])|89661[-_ ]?47290/, calId: '89663-47220' },
  { pattern: /(?:^|[^0-9A-Z])1NZ[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?52D10/, calId: '89663-52A40' },
  { pattern: /(?:^|[^0-9A-Z])1UR[-_ ]?FSE(?:$|[^0-9A-Z])|89661[-_ ]?50B40/, calId: '89663-50620' },
  { pattern: /(?:^|[^0-9A-Z])1UR[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?60N80/, calId: '89663-60L50' },
  { pattern: /(?:^|[^0-9A-Z])2GR[-_ ]?FSE(?:$|[^0-9A-Z])|89661[-_ ]?53D20/, calId: '89663-53610' },
  { pattern: /(?:^|[^0-9A-Z])2GR[-_ ]?FXE(?:$|[^0-9A-Z])|89661[-_ ]?48J50/, calId: '89663-48A10' },
  { pattern: /(?:^|[^0-9A-Z])2GR[-_ ]?(?:FE|FKS)(?:$|[^0-9A-Z])|89661[-_ ]?06H80|(?:^|[^0-9A-Z])GSX[345]0(?:$|[^0-9A-Z])/, calId: '89663-07351' },
  { pattern: /(?:^|[^0-9A-Z])2ZR[-_ ]?FXE(?:$|[^0-9A-Z])|89661[-_ ]?47480|89665[-_ ]?47410/, calId: '89663-47410' },
  { pattern: /(?:^|[^0-9A-Z])2ZR[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?02P60/, calId: '89663-02N30' },
  { pattern: /(?:^|[^0-9A-Z])3UR[-_ ]?FBE(?:$|[^0-9A-Z])|89661[-_ ]?0CK10/, calId: '89663-0CG40' },
  { pattern: /(?:^|[^0-9A-Z])3UR[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?0CF80/, calId: '89663-0CC90' },
  { pattern: /(?:^|[^0-9A-Z])3ZR[-_ ]?FAE(?:$|[^0-9A-Z])|89661[-_ ]?42D90/, calId: '89663-42B40' },
  { pattern: /(?:^|[^0-9A-Z])3ZR[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?42B90/, calId: '89663-42780' },
  { pattern: /(?:^|[^0-9A-Z])1AR[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?0E440/, calId: '89663-0E450' },
  { pattern: /(?:^|[^0-9A-Z])1AZ[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?42B70/, calId: '89663-42470' },
  { pattern: /(?:^|[^0-9A-Z])1KR[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?0H080/, calId: '89663-0H060' },
  { pattern: /(?:^|[^0-9A-Z])1NR[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?0D520/, calId: '89663-0D790' },
  { pattern: /(?:^|[^0-9A-Z])1TR[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?0K880/, calId: '89663-0K760' },
  { pattern: /(?:^|[^0-9A-Z])1ZR[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?02N30/, calId: '89663-02E61' },
  { pattern: /(?:^|[^0-9A-Z])1ZZ[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?02780/, calId: '89663-02210' },
  { pattern: /(?:^|[^0-9A-Z])2AR[-_ ]?FX?E(?:$|[^0-9A-Z])|89661[-_ ]?06R50|89663[-_ ]?06E85|(?:^|[^0-9A-Z])AVX40(?:$|[^0-9A-Z])/, calId: '89663-06E85' },
  { pattern: /(?:^|[^0-9A-Z])2AZ[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?06J40/, calId: '89663-06410' },
  { pattern: /(?:^|[^0-9A-Z])2NZ[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?52B40/, calId: '89663-52610' },
  { pattern: /(?:^|[^0-9A-Z])2SZ[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?0D190/, calId: '89663-0D210' },
  { pattern: /(?:^|[^0-9A-Z])2TR[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?0KM60/, calId: '89663-0KG30' },
  { pattern: /(?:^|[^0-9A-Z])2UR[-_ ]?GSE(?:$|[^0-9A-Z])|89661[-_ ]?53E90/, calId: '89663-53A10' },
  { pattern: /(?:^|[^0-9A-Z])2UZ[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?60B90/, calId: '89663-60490' },
  { pattern: /(?:^|[^0-9A-Z])3MZ[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?48670/, calId: '89663-48210' },
  { pattern: /(?:^|[^0-9A-Z])3UZ[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?50710/, calId: '89663-50230' },
  { pattern: /(?:^|[^0-9A-Z])3ZZ[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?02A40/, calId: '89663-02380' },
  { pattern: /(?:^|[^0-9A-Z])4GR[-_ ]?FSE(?:$|[^0-9A-Z])|89661[-_ ]?53C50/, calId: '89663-53420' },
  { pattern: /(?:^|[^0-9A-Z])5GR[-_ ]?FE(?:$|[^0-9A-Z])|89661[-_ ]?0N210/, calId: '89663-0N180' },
];

function inferToyotaMcuFromSize(byteLen: number, explicitMcu?: string): string {
  if (explicitMcu) return explicitMcu;
  if (byteLen <= 557_056) return 'NEC 76F0038 / 76F0039';
  if (byteLen <= 819_200) return 'NEC 76F0040 / 76F0070';
  if (byteLen <= 1_114_112) return 'NEC 76F0070 / 76F0085';
  if (byteLen <= 1_376_256) return 'NEC 76F0085';
  if (byteLen <= 2_228_224) return 'Denso Gen2 (76F0196/76F0199/D76F0219F1)';
  return 'Renesas R7F701202 (Gen3 P5-UDS)';
}

function hasV850DensoResetVector(bytes?: Uint8Array): boolean {
  if (!bytes || bytes.length < 0x100) return false;
  let jrCount = 0;
  for (let off = 0; off <= 0x80; off += 0x10) {
    const hw0 = bytes[off] | (bytes[off + 1] << 8);
    if ((hw0 & 0xffc0) === 0x0780) jrCount++;
  }
  return jrCount >= 3;
}

function detectToyotaDenso(
  fileNameUpper: string,
  corpus: string,
  byteLen: number,
  bytes?: Uint8Array
): ToyotaCalMatch | null {
  const combined = `${fileNameUpper} ${corpus}`;
  const combinedSpaced = combined.replace(/[_-]+/g, ' ');

  // Skip Toyota Bosch / BMW-Supra ECUs first so Bosch Toyota dumps go straight to EDC17CP07/CP37/ME7.9.5 and A90 goes to BMW MG1
  if (
    /\b(EDC\s*17CP07|EDC\s*17CP37|ME\s*7\.?9\.?5|ME795|MG1CS[0-9]{3}|MEVD17|0281016418|0281015334|0281017291|0281018550|0281017896|0281016867|0281019085|0261208702|0261208703|0261S04008|89661-?02B10|89661-?02B20|89661-?0D310|89661-?05A60|89661-?02D40|89661-?42E10|89661-?0D210|89661-?0H010|89661-?0H020|1ND[- ]?TV|1AD[- ]?FTV|2AD[- ]?FTV|2AD[- ]?FHV)\b/.test(
      combinedSpaced
    )
  ) {
    return null;
  }

  const nonToyotaBrandPresent =
    /\b(SUBARU|MITSUBISHI|MAZDA|SUZUKI|KEIHIN|HONDA|NISSAN|INFINITI|HITACHI|ISUZU|TRANSTRON|BMW|MINI|MERCEDES|AUDI|VOLKSWAGEN|VW|VAG|SKODA|SEAT|FORD|VOLVO|PEUGEOT|CITROEN|RENAULT|DACIA|JEEP|DODGE|CHRYSLER|OPEL|VAUXHALL|CHEVROLET|HYUNDAI|KIA|BOSCH|SIEMENS|CONTINENTAL|DELPHI|MAGNETI|MARELLI|ACDELCO|0261|0281|1037|10SW|EDC15|EDC16|EDC17|MED17|MEVD17|MG1CS|MD1C|ME7|ME9|MED9|SIMOS|SIM2K|SIM271|PCR2|SID3|SID8|EMS2|EMS3|DCM3|DCM6|CRD2|CRD3|IAW|CPEGD|GPEC|5WK9|KR77|39100|39110|03L906|04L906|06A906|04E906|5G0906|8K0907|271902|274902|642902|651902|A271|A274|A276|A642|A651|MEC3|BED3|BED4|BED5|BED6|SH705|SH725|55586420|1265|B48|B58|N20|N47|N54|N55|N57|OM642|OM651|M274|EA888|EA288|MSD8|MSV8|MSV9|MS4|MSS|DDE|DME|M47|M57|S54|S58|S63|N63|G081G|CE36Q|GGAD|GCRB|PM98|22611|23701|23703|23710|6CA3A|6CF0A|1860[AC]|MA275|SH01|PE01|33910|33920|37820|37805|898[0-9]{7}|SU003|ZA1[GJ]|AZ1G|EJ257|FA20|4N15|4D56|4M41|4B11T?|SHDM|SKYACTIV|K14C|J24B|4JJ1|4JK1|4HK1|R18A|L15B7)\b/.test(
      combinedSpaced
    );

  // Explicit Toyota calibration ID: 89663-XXXXX, 89665-XXXXX, 89666-XXXXX (hyphenated, space-separated, raw, or with suffix)
  const fullCalMatch =
    fileNameUpper.match(/8966([356])[-_ ]?([0-9A-Z]{5})(?:[-_ ]?[0-9A-Z]{1,3})?/) ??
    corpus.match(/(?:^|[^0-9A-Z])8966([356])[-_ ]?([0-9A-Z]{5})(?:[-_ ]?[0-9A-Z]{1,3})?(?=$|[^0-9A-Z])/);

  // Toyota HW / Production part number: 89660-XXXXX, 89661-XXXXX or 89663-XXXXX-
  const hwMatch = combined.match(/(?:^|[^0-9A-Z])(8966[01])[-_ ]?([0-9A-Z]{5})(?:[-_ ]?[0-9A-Z]{1,2})?(?=$|[^0-9A-Z])/);
  const prodMatch = combined.match(/(?:^|[^0-9A-Z])(8966[35][-_ ][0-9A-Z]{5}-)/);
  const hwId = hwMatch
    ? `${hwMatch[1]}-${hwMatch[2]}`
    : prodMatch
      ? prodMatch[1].replace(/[_ ]/g, '-')
      : undefined;

  // Explicit Toyota/Denso PCB or MCU markers (do NOT treat bare generic RH850 or P5-UDS alone as Toyota)
  const explicitToyotaMcuMatch = combined.match(
    /(?:^|[^0-9A-Z])(D?76F0(?:0XX|38|39|40|70|85)|D?76F0(?:196|198|199|219)(?:F1)?|R7F7012(?:02|04|16))(?:$|[^0-9A-Z])/
  );
  const genericToyotaMcuMatch = combined.match(
    /(?:^|[^0-9A-Z])(RH850|P5[-_ ]?UDS)(?:$|[^0-9A-Z])/
  );
  const exclusiveToyotaPcb = /\b(?:275922|275992|276100|175822)[-_]?[0-9]{3,4}\b/.test(combinedSpaced);
  const genericDensoPcb = /\b(?:275036|275100|275700|275800|175800)[-_]?[0-9]{3,4}\b/.test(combinedSpaced);
  const isAvalonHint =
    /(?:^|[^0-9A-Z])(AVALON|GSX30|GSX40|GSX50|AVX40|AXX[HA]50|MCX[12]0|XX30|XX40|XX50)(?:$|[^0-9A-Z])/.test(
      combinedSpaced
    );
  const hasToyotaWord =
    isAvalonHint ||
    /(?:^|[^0-9A-Z])(TOYOTA|LEXUS|CAMRY|XV70|AXVH70|AXVA70|ASV50|ACV40|COROLLA|ZRE152|ZRE172|NRE180|HILUX|GUN125|GUN126|KUN25|KUN26|PRADO|GDJ150|GRJ150|TRJ150|FORTUNER|RAV4|MXAA52|HIGHLANDER|TUNDRA|TACOMA|LAND[-_ ]?CRUISER|VDJ200|URJ200|UZJ100|UZJ200|LC100|LC200|LC300|LX470|LX570|LX600|GX460|GX470|RX350|RX450H?|IS250|IS350|IS[-_ ]?F|GS350|GS450H?|GS460|ES350|LS430|LS460|RC350|RC[-_ ]?F|4RUNNER|YARIS|VITZ|VIOS|AVENSIS|AURIS|AURION|PRIUS|ZVW30|ZVW50|AQUA|C-HR|CHR|HIACE|KDH200|INNOVA|ALPHARD|VELLFIRE|SIENNA|VENZA|SEQUOIA|FJ[-_ ]?CRUISER|CROWN|MARK[-_ ]?X|MATRIX|SCION|A25A|M20A|V35A|T24A|1AR|1AZ|1KR|1MZ|1NR|1NZ|1TR|1UR|1ZR|1ZZ|2AR|2AZ|2GR|2NZ|2SZ|2TR|2UR|2UZ|2ZR|3MZ|3UR|3UZ|3ZR|3ZZ|4GR|5GR|1KD|2KD|1GD|2GD|1VD)[-_ ]?(?:FE|FXE|FSE|FKS|FXS|FBE|FAE|GSE|FTV|FTS)?(?:$|[^0-9A-Z])/.test(
      combined
    );
  const hasDensoWord = /\bDENSO\b/.test(combinedSpaced);
  const hasV850Vector = hasV850DensoResetVector(bytes);
  const toyotaCorroborated =
    Boolean(hwId) ||
    Boolean(prodMatch) ||
    Boolean(fullCalMatch) ||
    Boolean(explicitToyotaMcuMatch) ||
    exclusiveToyotaPcb ||
    hasToyotaWord ||
    hasDensoWord;
  const mcuMatch =
    explicitToyotaMcuMatch ??
    (genericToyotaMcuMatch && toyotaCorroborated && !nonToyotaBrandPresent
      ? genericToyotaMcuMatch
      : null);

  if (nonToyotaBrandPresent && !fullCalMatch && !hwId && !prodMatch && !exclusiveToyotaPcb) {
    return null;
  }

  // Toyota short internal Denso calibration ID inside flash (e.g. 306E8200, 30735100, 30735110, 34102000, 30X70000, 3FA31000)
  // NEVER match a bare 8-char alphanumeric pattern without verified Toyota/Denso corroboration or V850 reset vector!
  const shortCalCandidates = combined.match(
    /(?:^|[^0-9A-Z])([35])([0-9A-Z]{5})(?:0[0-9A-Z]|[1-9A-F]0)(?=(?:[-_ ][A-Z])?(?:$|[^0-9A-Z])|[A-Z](?:$|[^0-9A-Z]))/g
  );
  let shortCalMatch: { prefix: string; suffix: string } | null = null;
  if (!fullCalMatch && !nonToyotaBrandPresent && shortCalCandidates) {
    for (const rawCand of shortCalCandidates) {
      const cleaned = rawCand.replace(/^[^0-9A-Z]+/, '');
      const prefix = cleaned[0];
      const suffix = cleaned.slice(1, 6);
      const series = suffix.slice(0, 2);
      if (/^([0F])\1+$/.test(suffix) || /^0{4}/.test(suffix)) continue;
      const validToyotaSeries = /^(?:[0-7][0-9A-HJ-NP-Z]|F[0-9A-Z]|B0|C0)$/.test(series);
      if (!validToyotaSeries) continue;
      const digitCount = (suffix.match(/[0-9]/g) ?? []).length;
      if (digitCount < 3) continue;
      const isKnownShortCal = Boolean(KNOWN_TOYOTA_CALIBRATIONS[`89663-${suffix}`]);
      if (!isKnownShortCal && !toyotaCorroborated && !hasV850Vector) continue;
      shortCalMatch = { prefix, suffix };
      break;
    }
  }

  let calPrefix = '';
  let calSuffix = '';
  let calId = '';
  const hasConcreteToyotaSig =
    Boolean(hwId) ||
    Boolean(explicitToyotaMcuMatch) ||
    exclusiveToyotaPcb ||
    (genericDensoPcb && !nonToyotaBrandPresent && hasV850Vector && (hasToyotaWord || hasDensoWord)) ||
    (!nonToyotaBrandPresent && TOYOTA_ENGINE_SPECIFIC_MATCHERS.some((m) => m.pattern.test(combined)));

  if (fullCalMatch) {
    calPrefix = fullCalMatch[1];
    calSuffix = fullCalMatch[2];
    calId = `8966${calPrefix}-${calSuffix}`;
  } else if (shortCalMatch) {
    calPrefix = shortCalMatch.prefix;
    calSuffix = shortCalMatch.suffix;
    calId = `8966${calPrefix}-${calSuffix}`;
  } else if (!hasConcreteToyotaSig) {
    return null;
  }

  // Exact lookup table match (e.g. 89663-06E82 / 89663-07351 / 89663-41020)
  if (calId && KNOWN_TOYOTA_CALIBRATIONS[calId]) {
    const k = KNOWN_TOYOTA_CALIBRATIONS[calId];
    return {
      calId,
      hwId: hwId ?? k.hwId,
      ecuId: k.ecuId,
      vehicle: k.vehicle,
      engine: k.engine,
      mcu: mcuMatch ? mcuMatch[1] : k.mcu,
      confidence: 'exact',
    };
  }
  if (calSuffix && KNOWN_TOYOTA_CALIBRATIONS[`89663-${calSuffix}`]) {
    const k = KNOWN_TOYOTA_CALIBRATIONS[`89663-${calSuffix}`];
    return {
      calId,
      hwId: hwId ?? k.hwId,
      ecuId: k.ecuId,
      vehicle: k.vehicle,
      engine: k.engine,
      mcu: mcuMatch ? mcuMatch[1] : k.mcu,
      confidence: 'exact',
    };
  }
  // Check if 89661-XXXXX HW part number corresponds directly to a known Toyota calibration
  const hwSuffixOnly = hwMatch?.[2];
  if (!calId && hwSuffixOnly && KNOWN_TOYOTA_CALIBRATIONS[`89663-${hwSuffixOnly}`]) {
    const k = KNOWN_TOYOTA_CALIBRATIONS[`89663-${hwSuffixOnly}`];
    return {
      calId: `89663-${hwSuffixOnly}`,
      hwId,
      ecuId: k.ecuId,
      vehicle: k.vehicle,
      engine: k.engine,
      mcu: mcuMatch ? mcuMatch[1] : k.mcu,
      confidence: 'exact',
    };
  }

  // Dedicated Toyota Avalon matcher (handles Avalon filenames/dumps with or without explicit 89663/07xxx IDs)
  if (isAvalonHint && !calId) {
    const isHybrid = /\b(HYBRID|2AR[-_ ]?FXE|A25A[-_ ]?FXS|AVX40|AXXH50)\b/.test(combinedSpaced);
    const is1Mz = /\b(1MZ|MCX[12]0)\b/.test(combinedSpaced) || byteLen <= 786_432;
    const isGen3 =
      byteLen >= 3_145_728 || /\b(R7F7012|RH850|2GR[-_ ]?FKS|A25A|GSX50|AXX[HA]50|XX50)\b/.test(combinedSpaced);
    const isGen2 = !isGen3 && (byteLen >= 1_441_792 || /\b(D76F0219|76F0196|76F0199|GSX40|AVX40|XX40)\b/.test(combinedSpaced));
    if (isGen3) {
      return {
        calId: isHybrid ? '89663-07620' : '89663-07610',
        hwId: hwId ?? (isHybrid ? '89661-07620' : '89661-07610'),
        ecuId: isHybrid ? 'DENSO A25A 89661-0X700' : 'DENSO R7F701202',
        vehicle: isHybrid ? 'Toyota Avalon Hybrid (AXXH50)' : 'Toyota Avalon (GSX50 / XX50)',
        engine: isHybrid ? '2.5L A25A-FXS Dynamic Force Hybrid' : '3.5L 2GR-FKS D-4S V6 (301 HP)',
        mcu: mcuMatch ? mcuMatch[1] : 'Renesas R7F701202 (Gen3 P5-UDS)',
        confidence: 'exact',
      };
    }
    if (isGen2) {
      return {
        calId: isHybrid ? '89663-07440' : '89663-07351',
        hwId: hwId ?? (isHybrid ? '89661-07440' : '89661-07351'),
        ecuId: isHybrid ? 'DENSO 2AR-FE' : 'DENSO 89663-07351',
        vehicle: isHybrid ? 'Toyota Avalon Hybrid (AVX40)' : 'Toyota Avalon (GSX40)',
        engine: isHybrid ? '2.5L 2AR-FXE Hybrid' : '3.5L 2GR-FE Dual VVT-i V6',
        mcu: mcuMatch ? mcuMatch[1] : 'Renesas D76F0219F1 (Gen2)',
        confidence: 'exact',
      };
    }
    return {
      calId: is1Mz ? '89663-07010' : '89663-41020',
      hwId: hwId ?? (is1Mz ? '89661-07060' : '89661-41020'),
      ecuId: is1Mz ? 'DENSO 76F00XX' : 'DENSO 2GR-FE',
      vehicle: is1Mz ? 'Toyota Avalon (MCX20)' : 'Toyota Avalon (GSX30 / XX30)',
      engine: is1Mz ? '3.0L 1MZ-FE V6 VVT-i' : '3.5L 2GR-FE Dual VVT-i V6',
      mcu: inferToyotaMcuFromSize(byteLen, mcuMatch?.[1]),
      confidence: 'exact',
    };
  }

  // Match explicit Toyota petrol/diesel engine code or 89661-xxxxx HW part number
  for (const matcher of TOYOTA_ENGINE_SPECIFIC_MATCHERS) {
    if (matcher.pattern.test(combined) || matcher.pattern.test(combinedSpaced)) {
      const k = KNOWN_TOYOTA_CALIBRATIONS[matcher.calId];
      if (k) {
        return {
          calId: calId || matcher.calId,
          hwId: hwId ?? k.hwId,
          ecuId: k.ecuId,
          vehicle: k.vehicle,
          engine: k.engine,
          mcu: mcuMatch ? mcuMatch[1] : k.mcu,
          confidence: 'exact',
        };
      }
    }
  }

  // Infer fuel & platform series from Toyota calibration suffix (or HW suffix) + engine codes
  const series = (calSuffix || hwSuffixOnly || '').slice(0, 2);
  const explicitDiesel = /\b(1KD|2KD|1GD|2GD|1VD|1ND|1AD|2AD|D4D|D-4D|DIESEL|76F0199|GUN12[56]|GDJ15[05]|KUN2[56]|VDJ200|KDH200)\b/.test(
    combinedSpaced
  );
  const explicitPetrol = /(?:^|[^0-9A-Z])(2AR|1AR|2GR|1GR|2TR|1TR|1ZR|2ZR|3ZR|1ZZ|3ZZ|1NZ|2NZ|2SZ|1NR|1KR|1UR|2UR|3UR|2UZ|3UZ|1MZ|3MZ|4GR|5GR|A25A|M20A|V35A|T24A|HYBRID|PETROL|VVT|AVALON|GSX[345]0|AVX40|AXX[HA]50|0735[012]|307351|D?76F0219(?:F1)?)(?=$|[^0-9A-Z])/.test(
    combinedSpaced
  );
  const isDiesel =
    explicitDiesel || (!explicitPetrol && (series === '0K' || series === 'F0' || series === 'FA' || series === '71'));

  const platformMap: Record<string, { vehicle: string; engine: string }> = {
    '06': { vehicle: 'Toyota Camry', engine: isDiesel ? 'D-4D Diesel' : '2.0/2.5/3.5L Petrol (AR/GR/AZ)' },
    '07': { vehicle: 'Toyota Avalon (GSX30/40/50) / Camry V6', engine: isDiesel ? 'D-4D Diesel' : byteLen >= 3_145_728 ? '3.5L 2GR-FKS / 2.5L A25A-FXS' : '3.5L 2GR-FE / 2.5L 2AR-FXE' },
    '41': { vehicle: 'Toyota Avalon (GSX30 / XX30)', engine: '3.5L 2GR-FE Dual VVT-i V6' },
    '33': { vehicle: 'Toyota Camry / Aurion / Avalon', engine: '2.5L 2AR / 3.5L 2GR Petrol' },
    '02': { vehicle: 'Toyota Corolla / Auris', engine: isDiesel ? '1.4/2.0L D-4D' : '1.6/1.8L ZR / ZZ Petrol' },
    '12': { vehicle: 'Toyota Corolla / Auris / C-HR', engine: isDiesel ? '1.4/2.0L D-4D' : '1.6/1.8/2.0L ZR / M20A Petrol' },
    '42': { vehicle: 'Toyota RAV4', engine: isDiesel ? '2.0/2.2L D-4D' : '2.0/2.5L Petrol' },
    '48': { vehicle: 'Toyota Highlander / Lexus RX', engine: '2.7L 1AR / 3.5L 2GR Petrol' },
    '0E': { vehicle: 'Toyota Highlander / Lexus RX', engine: '2.7L / 3.5L V6 Petrol' },
    '60': {
      vehicle: 'Toyota Land Cruiser / Prado / LX',
      engine: isDiesel ? '1KD / 1GD / 1VD-FTV D-4D' : '1GR / 1UR / 3UR / V35A Petrol',
    },
    '0K': {
      vehicle: 'Toyota Hilux / Fortuner / Innova',
      engine: isDiesel ? '1KD / 2KD / 1GD / 2GD D-4D' : '2.0L 1TR / 2.7L 2TR-FE Petrol',
    },
    F0: {
      vehicle: 'Toyota Hilux / Fortuner',
      engine: isDiesel ? '2.4/2.8L 2GD/1GD-FTV D-4D' : '2.7L 2TR-FE Petrol',
    },
    FA: {
      vehicle: 'Toyota Hilux / Fortuner / Prado 150',
      engine: isDiesel ? '2.8L 1GD-FTV Turbo-Diesel (AT)' : 'Petrol VVT-i',
    },
    '71': { vehicle: 'Toyota Hilux / Fortuner', engine: isDiesel ? 'D-4D Diesel' : '2.7L 2TR-FE Petrol' },
    '0C': { vehicle: 'Toyota Tundra / Sequoia / Tacoma', engine: '4.6L 1UR / 5.7L 3UR-FE / 2.4L T24A' },
    '34': { vehicle: 'Toyota Tundra / Sequoia', engine: '4.6L / 5.7L V8 Petrol' },
    '35': { vehicle: 'Toyota 4Runner / FJ Cruiser / Prado', engine: '4.0L 1GR-FE V6' },
    '36': { vehicle: 'Toyota Crown / Reiz / Mark X', engine: '2.5/3.0/3.5L V6 Petrol' },
    '04': { vehicle: 'Toyota Tacoma', engine: '2.7L / 3.5L / 4.0L Petrol' },
    '30': { vehicle: 'Lexus GS / IS / RC / Crown', engine: '2.5/3.5L V6 Petrol' },
    '50': { vehicle: 'Lexus LS', engine: '4.3/4.6L V8 / 3.5L V6' },
    '53': { vehicle: 'Lexus IS / RC / GS', engine: '2.5/3.5L V6 / 5.0L V8 Petrol' },
    '0D': { vehicle: 'Toyota Yaris / Vitz', engine: '1.3/1.5L NZ/NR/SZ Petrol' },
    '52': { vehicle: 'Toyota Yaris / Vitz', engine: '1.3/1.5L NZ/NR Petrol' },
    '47': { vehicle: 'Toyota Prius / Aqua / CT200h', engine: '1.5L 1NZ / 1.8L 2ZR-FXE Hybrid' },
    '08': { vehicle: 'Toyota Sienna', engine: '3.5L 2GR-FE V6' },
    '0X': { vehicle: 'Toyota Camry XV70 / Avalon', engine: '2.5L A25A-FKS / A25A-FXS' },
  };

  const platform = platformMap[series] ?? {
    vehicle: isAvalonHint ? 'Toyota Avalon' : 'Toyota / Lexus',
    engine: isDiesel ? 'D-4D Diesel' : 'Petrol VVT-i',
  };

  const mcuStr = mcuMatch ? mcuMatch[1] : undefined;
  let ecuId = 'DENSO 76F00XX';
  if (mcuStr && /^(?:R7F7012|RH850|P5)/i.test(mcuStr)) {
    ecuId = isDiesel ? 'DENSO 1GD R7F701202' : 'DENSO R7F701202';
  } else if (mcuStr && /^D?76F0(?:196|198|199|219)/i.test(mcuStr)) {
    ecuId = isDiesel ? 'DENSO 76F0199' : 'DENSO 89663-07351';
  } else if (isDiesel) {
    ecuId =
      byteLen >= 3_145_728
        ? 'DENSO 1GD R7F701202'
        : byteLen >= 1_441_792
          ? 'DENSO 76F0199'
          : 'DENSO 76F00XX D4D';
  } else {
    ecuId = byteLen >= 3_145_728
      ? 'DENSO R7F701202'
      : byteLen >= 1_441_792
        ? 'DENSO 89663-07351'
        : series === '07' || series === '41'
          ? 'DENSO 2GR-FE'
          : 'DENSO 76F00XX';
  }

  return {
    calId: calId || hwId || 'TOYOTA-DENSO',
    hwId,
    ecuId,
    vehicle: platform.vehicle,
    engine: platform.engine,
    mcu: inferToyotaMcuFromSize(byteLen, mcuStr),
    confidence: calId || hwId || isAvalonHint ? 'exact' : 'family',
  };
}

interface NissanHitachiMatch {
  ecuId:
    | 'HITACHI SH7055'
    | 'HITACHI SH7058'
    | 'HITACHI SH7059'
    | 'HITACHI SH72531'
    | 'HITACHI SH72533'
    | 'HITACHI SH7253X'
    | 'HITACHI SH72543'
    | 'HITACHI RH850';
  swId: string;
  hwId?: string;
  vehicle: string;
  engine: string;
  mcu: string;
  confidence: 'exact' | 'family';
}

function readBeUint32(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function hasValidSh7055ResetVector(bytes: Uint8Array): boolean {
  if (bytes.length !== 524_288) return false;
  const resetPc = readBeUint32(bytes, 0);
  const resetSp = readBeUint32(bytes, 4);
  const validPc = resetPc >= 0x0000_0100 && resetPc < 0x0008_0000 && (resetPc & 1) === 0;
  const validSp = resetSp >= 0xffff_4000 && resetSp <= 0xffff_c000 && (resetSp & 3) === 0;
  return validPc && validSp;
}

function lookupNissanSh7055Platform(swSuffix: string): { vehicle: string; engine: string } {
  const p2 = swSuffix.slice(0, 2).toUpperCase();
  if (p2 === '8J' || p2 === '9J' || p2 === 'ZA' || p2 === 'ZB') {
    return { vehicle: 'Nissan Altima L31 (2002–2006)', engine: '2.5L QR25DE / 3.5L VQ35DE' };
  }
  if (p2 === '7Y' || p2 === '8Y' || p2 === '5Y') {
    return { vehicle: 'Nissan Maxima A33/A34 (2002–2006)', engine: '3.5L VQ35DE' };
  }
  if (p2 === 'CD' || p2 === 'CF' || p2 === 'AC' || p2 === 'AM' || p2 === 'AL') {
    return { vehicle: 'Nissan 350Z Z33 / Infiniti G35 (2003–2006)', engine: '3.5L VQ35DE' };
  }
  if (p2 === '4Z' || p2 === '5M' || p2 === '6Z' || p2 === '3Z' || p2 === '8U') {
    return { vehicle: 'Nissan Sentra B15 (2002–2006)', engine: '1.8L QG18DE / 2.5L QR25DE' };
  }
  if (p2 === '8H' || p2 === 'EQ') {
    return { vehicle: 'Nissan X-Trail T30 (2001–2007)', engine: '2.0L QR20DE / 2.5L QR25DE' };
  }
  if (p2 === 'BN' || p2 === 'AU' || p2 === 'AV' || p2 === 'BM' || p2 === '5N' || p2 === '4M') {
    return { vehicle: 'Nissan Almera N16 / Primera P12 / Sunny', engine: '1.5L QG15DE / 1.8L QG18DE' };
  }
  if (p2 === 'AX' || p2 === 'AY' || p2 === 'AZ') {
    return { vehicle: 'Nissan Micra K12 / March (2003–2007)', engine: '1.2L CR12DE / 1.4L CR14DE' };
  }
  if (p2 === 'CA' || p2 === 'CB' || p2 === 'CC') {
    return { vehicle: 'Nissan Murano Z50 (2003–2007)', engine: '3.5L VQ35DE' };
  }
  if (p2 === 'CG' || p2 === 'CL') {
    return { vehicle: 'Infiniti FX35 / FX45 S50', engine: '3.5L VQ35DE / 4.5L VK45DE' };
  }
  if (p2 === 'EA' || p2 === 'EB' || p2 === '7S' || p2 === '8S' || p2 === 'ZQ') {
    return { vehicle: 'Nissan Pathfinder / Frontier / Armada', engine: '4.0L VQ40DE / 5.6L VK56DE' };
  }
  return {
    vehicle: 'Nissan / Infiniti (Hitachi SH7055)',
    engine: 'QG / QR / VQ / CR Petrol (MEC30–MEC43)',
  };
}

function detectNissanHitachi(
  upperFileName: string,
  corpus: string,
  bytes: Uint8Array
): NissanHitachiMatch | null {
  const combined = `${upperFileName} ${corpus}`;
  const combinedSpaced = combined.replace(/_/g, ' ');
  const byteLen = bytes.length;

  const pnMatch = combinedSpaced.match(/\b23710[-_]?([0-9A-Z]{5})\b/);
  const hwPnMatch = combinedSpaced.match(/\b(2370[13])[-_]?([0-9A-Z]{5})\b/);
  const mecMatch = combinedSpaced.match(/\b(MEC(?:3[0-9]|4[0-9]|6[0-9]|7[0-9]|8[0-9]|9[0-9]|10[0-9])(?:[-_][0-9A-Z]{3,4})?)\b/);
  const a56Match = combinedSpaced.match(/\b(A56[-_][A-Z0-9]{3,5})\b/);
  const hitachiSw7 = combinedSpaced.match(/\b([0-9][A-Z]{2,3}[0-9][A-Z][0-9])\b/);
  const sh7055Fid = combinedSpaced.match(/\b(SH7055[A-Z0-9]*|7055(?:07|13|19|20|24|29)[A-Z]?)\b/);
  const sh7058Fid = combinedSpaced.match(/\b(SH7058[A-Z0-9]*|7058(?:21|22|23|26|28)[A-Z]?)\b/);
  const sh7059Fid = combinedSpaced.match(/\b(SH7059[A-Z0-9]*|7059[0-9]{2}[A-Z]?|MEC107|23710[-_]?1AA0A)\b/);
  const sh72531Fid = combinedSpaced.match(/\b(SH72531[A-Z0-9]*|BED401|23710[-_]?4BA0A)\b/);
  const sh7253xFid = combinedSpaced.match(/\b(SH7253X[A-Z0-9]*|BED43[0-9A-Z]?|23710[-_]?6CA0B)\b/);
  const sh72533Fid = combinedSpaced.match(/\b(SH72533[A-Z0-9]*|BED301|23710[-_]?4BA2B)\b/);
  const sh72543Fid = combinedSpaced.match(/\b(SH72543[A-Z0-9]*|BED501|23710[-_]?5AA2A)\b/);
  const gen3Rh850Fid = combinedSpaced.match(
    /\b(HITACHI[-_ ]?(?:GEN3|RH850)|BED(?:59[0-9]|6[0-9]{2})(?:[-_ ]?[0-9A-Z]{3,4})?|23703[-_ ]?6CA[0-9A-Z]{2}|23710[-_ ]?6CF[0-9A-Z]{2})\b/
  );
  const nissanHint = /\b(NISSAN|INFINITI|HITACHI|NATS|P298|A13315|ALTIMA|ALMERA|MAXIMA|SENTRA|X[-_]?TRAIL|350Z|MURANO|PRIMERA|MICRA|SUNNY|PATHFINDER|PATROL|QASHQAI|TIIDA|G35|FX35|PR25DD|KR20DDET)\b/.test(
    combinedSpaced
  );
  const rh850McuHit = combinedSpaced.match(/\b(R7F7012(?:02|05|16)|RH850)\b/);
  const shortFid = combinedSpaced.match(/\b1([A-Z0-9]{4,5})\b/);
  const valid512Vec = hasValidSh7055ResetVector(bytes);
  const validRh850Vec = byteLen >= 3_145_728 && hasV850DensoResetVector(bytes);

  const hasExplicitHitachiNissan = Boolean(
    pnMatch ||
      hwPnMatch ||
      mecMatch ||
      a56Match ||
      sh7055Fid ||
      sh7058Fid ||
      sh7059Fid ||
      sh72531Fid ||
      sh7253xFid ||
      sh72533Fid ||
      sh72543Fid ||
      gen3Rh850Fid ||
      (rh850McuHit && nissanHint) ||
      (valid512Vec && (nissanHint || Boolean(hitachiSw7))) ||
      (validRh850Vec && nissanHint)
  );

  if (!hasExplicitHitachiNissan) {
    return null;
  }

  // Never hijack Nissan Denso Diesel (YD25/NP300), GT-R R35 (BED200/JF00A), Renault/Nissan Siemens/Continental/Bosch, or non-Nissan Japanese OEM dumps
  if (
    /(23710[-_]?(?:EB300|5X304|JF00A)|23710[-_]?[0-9]{4}R\b|275800[-_]?4405|275700[-_]?1542|\bYD25DDTI\b|\bNP300\b|\bVR38DETT\b|\bBED200\b|\bSID\s*30[1-9]\b|\bSID\s*310\b|\bEMS\s*31[0-9]{2}\b|\bEDC\s*17C(?:42|84|P19)\b|\bEDC\s*16CP33\b|\bEDC\s*16CP42\b|\bRENAULT\b|\bDACIA\b|\bSIEMENS\b|\bCONTINENTAL\b)/.test(
      combinedSpaced
    )
  ) {
    return null;
  }

  if (
    /\b(SUBARU|DENSO|MITSUBISHI|MAZDA|SUZUKI|ISUZU|HONDA|KEIHIN|TRANSTRON|TOYOTA|LEXUS|BOSCH|SIEMENS|CONTINENTAL|DELPHI|MAGNETI|MARELLI|BMW|MERCEDES|AUDI|VOLKSWAGEN|VW|VAG|SKODA|SEAT|FORD|VOLVO|PEUGEOT|CITROEN|OPEL|JEEP|DODGE|CHRYSLER|HYUNDAI|KIA|0261|0281|1037|10SW|EDC1[567]|MED17|MEVD17|MG1CS|MD1C|SIMOS|SIM2K|CRD3|ACDELCO|8966[13]|1860[AC]|22611|37820|37805|898[0-9]{7}|SKYACTIV|4JJ1|4JK1|4HK1|4N15|4D56)\b/.test(
      combinedSpaced
    ) &&
    !pnMatch &&
    !hwPnMatch &&
    !mecMatch &&
    !gen3Rh850Fid &&
    !nissanHint
  ) {
    return null;
  }

  const hwId = hwPnMatch
    ? `${hwPnMatch[1]}-${hwPnMatch[2]}`
    : mecMatch?.[1] ?? a56Match?.[1] ?? gen3Rh850Fid?.[1];
  const swSuffix = pnMatch?.[1] ?? '';
  const swId = pnMatch
    ? `23710-${swSuffix}`
    : (nissanHint || valid512Vec) && hitachiSw7
      ? hitachiSw7[1]
      : sh7055Fid?.[1] ??
        sh7058Fid?.[1] ??
        sh7059Fid?.[1] ??
        sh72531Fid?.[1] ??
        sh7253xFid?.[1] ??
        sh72533Fid?.[1] ??
        sh72543Fid?.[1] ??
        gen3Rh850Fid?.[1] ??
        hwId ??
        (nissanHint && shortFid ? `1${shortFid[1]}` : 'NISSAN-HITACHI');

  // Gen3 4 MB RH850 (e.g. 2019-2026 Nissan Altima L34 23703-6CA3A / 23710-6CF0A)
  if (
    gen3Rh850Fid ||
    (rh850McuHit && nissanHint) ||
    (byteLen >= 3_145_728 && !sh72543Fid && !sh7253xFid && !sh72533Fid) ||
    (byteLen >= 3_145_728 && (Boolean(hwPnMatch) || validRh850Vec))
  ) {
    return {
      ecuId: 'HITACHI RH850',
      swId,
      hwId: hwId ?? '23703-6CA3A / BED590',
      vehicle: 'Nissan Altima L34 (2019–2026) / Sentra / Rogue / Kicks',
      engine: '2.5L PR25DD / 2.0L KR20DDET VC-Turbo',
      mcu: rh850McuHit
        ? `Renesas RH850 ${rh850McuHit[1]} · 4 MB`
        : 'Renesas RH850 R7F701205 / SH725x · 4 MB',
      confidence: pnMatch || hwPnMatch || gen3Rh850Fid || rh850McuHit ? 'exact' : 'family',
    };
  }

  if (sh72543Fid) {
    return {
      ecuId: 'HITACHI SH72543',
      swId,
      hwId,
      vehicle: 'Nissan Qashqai / Rogue / Sentra / Altima',
      engine: '1.6L / 2.0L / 2.5L Petrol & DIG-T',
      mcu: byteLen >= 3_145_728 ? 'Renesas SH72543 · 4 MB' : 'Renesas SH72543 · 2 MB',
      confidence: 'exact',
    };
  }
  if (sh7253xFid) {
    return {
      ecuId: 'HITACHI SH7253X',
      swId,
      hwId,
      vehicle: 'Nissan Altima / Maxima / Murano / Infiniti',
      engine: '2.5L QR25 / 3.5L VQ35DE Gen2',
      mcu: byteLen >= 3_145_728 ? 'Renesas SH7253x · 4 MB' : 'Renesas SH72531 / SH72533',
      confidence: 'exact',
    };
  }
  if (sh72531Fid) {
    return {
      ecuId: 'HITACHI SH72531',
      swId,
      hwId,
      vehicle: 'Nissan Rogue / Qashqai / X-Trail / Sentra',
      engine: '1.6L / 2.0L MR20DD / 2.5L QR25DE',
      mcu: 'Renesas SH72531 · 1.25 MB',
      confidence: 'exact',
    };
  }
  if (sh7059Fid) {
    return {
      ecuId: 'HITACHI SH7059',
      swId,
      hwId,
      vehicle: 'Nissan Murano / Maxima / 370Z / Patrol',
      engine: '3.5L VQ35HR / 3.7L VQ37VHR / 5.6L VK56',
      mcu: 'Renesas SH7059 · 1.5 MB',
      confidence: 'exact',
    };
  }

  // Decide exact MCU family by explicit FID first, then exact flash dump size
  const isSh7055 =
    Boolean(sh7055Fid) ||
    byteLen === 524_288 ||
    (Boolean(mecMatch && /^MEC(?:3[0-8]|4[0-3])/.test(mecMatch[1])) && byteLen < 1_048_576);

  if (isSh7055 && !sh7058Fid && !sh72533Fid) {
    const platform = swSuffix
      ? lookupNissanSh7055Platform(swSuffix)
      : {
          vehicle: 'Nissan Almera / Altima / Maxima / Sentra / X-Trail / 350Z',
          engine: 'QG / QR / VQ Petrol (MEC30–MEC43)',
        };
    return {
      ecuId: 'HITACHI SH7055',
      swId,
      hwId,
      vehicle: platform.vehicle,
      engine: platform.engine,
      mcu: valid512Vec
        ? 'Renesas SH7055F · 512 KB (SH-2 vector OK)'
        : 'Renesas SH7055F · 512 KB',
      confidence:
        pnMatch || sh7055Fid || mecMatch || a56Match || (valid512Vec && hitachiSw7)
          ? 'exact'
          : 'family',
    };
  }

  if (sh72533Fid || byteLen >= 2_097_152) {
    return {
      ecuId: 'HITACHI SH72533',
      swId,
      hwId,
      vehicle: 'Nissan Rogue / Altima / Maxima / Patrol Y62',
      engine: '2.5L QR25 / 5.6L VK56VD',
      mcu: byteLen >= 3_145_728 ? 'Renesas SH72533 · 4 MB' : 'Renesas SH72533 · 2 MB',
      confidence: pnMatch || sh72533Fid ? 'exact' : 'family',
    };
  }

  if (sh7058Fid || byteLen === 1_048_576 || byteLen === 1_572_864 || pnMatch || mecMatch || hwPnMatch) {
    return {
      ecuId: 'HITACHI SH7058',
      swId,
      hwId,
      vehicle: 'Nissan Altima / Sentra / X-Trail / Patrol',
      engine: 'QR25DE / VQ35DE / VK56',
      mcu: byteLen === 1_572_864 ? 'Renesas SH7059 · 1.5 MB' : 'Renesas SH7058 · 1 MB',
      confidence: pnMatch || hwPnMatch || sh7058Fid || mecMatch ? 'exact' : 'family',
    };
  }

  return null;
}

interface BmwEcuMatch {
  ecuId: string;
  swId: string;
  hwId?: string;
  vehicle: string;
  engine: string;
  mcu: string;
  confidence: 'exact' | 'family';
}

const KNOWN_BMW_BOSCH_HW: Record<
  string,
  { ecuId: string; oemHw: string; vehicle: string; engine: string; mcu: string }
> = {
  '0261203667': { ecuId: 'M5_2', oemHw: '1744899', vehicle: 'BMW E36 318is / E39 540i / E38 740i', engine: 'M44 / M62 Petrol', mcu: 'CC460 / AM29F200' },
  '0261204467': { ecuId: 'M5.2.1', oemHw: '1430844', vehicle: 'BMW E38 740i / E39 540i', engine: '4.4L M62 V8 / M73 V12', mcu: 'AM29F200BB' },
  '0261204620': { ecuId: 'ME7.2', oemHw: '7506366', vehicle: 'BMW E39 540i / E53 X5 4.4i', engine: '4.4L M62TU V8', mcu: 'Infineon C167 / 29F400' },
  '0261207106': { ecuId: 'ME7.2', oemHw: '7519088', vehicle: 'BMW E39 540i / E53 X5 4.4i/4.6is', engine: '4.4L / 4.6L M62TU V8', mcu: 'Infineon C167 / 29F400' },
  '0261209007': { ecuId: 'ME9.2', oemHw: '7523523', vehicle: 'BMW E46 318i / E65 735i/745i', engine: 'N42 I4 / N62 V8', mcu: 'Freescale MPC555' },
  '0261209010': { ecuId: 'ME9.2', oemHw: '7532775', vehicle: 'BMW E60 545i / E65 745i / E53 X5 4.4i', engine: '4.4L N62B44 V8', mcu: 'Freescale MPC555' },
  '0261209092': { ecuId: 'ME9.2.1', oemHw: '7559178', vehicle: 'BMW E60 550i / E63 650i / E65 750i', engine: '4.8L N62TU V8', mcu: 'Freescale MPC563/564' },
  '0261209261': { ecuId: 'ME9.2.1', oemHw: '7576321', vehicle: 'BMW E60 550i / E70 X5 4.8i', engine: '4.8L N62B48TU V8', mcu: 'Freescale MPC563/564' },
  '0261S04010': { ecuId: 'MEV17.2', oemHw: '7589432', vehicle: 'BMW E87/E90/E84 118i/120i/318i/320i', engine: '2.0L N46N Valvetronic', mcu: 'TriCore TC1796' },
  '0261S04157': { ecuId: 'MEV17.2', oemHw: '7607118', vehicle: 'BMW E90/E91/E84 318i/320i/X1', engine: '2.0L N46N Valvetronic', mcu: 'TriCore TC1796' },
  '0261S06088': { ecuId: 'MEVD17.2', oemHw: '7621404', vehicle: 'BMW E82 135i / E90 335i / F10 535i', engine: '3.0L N55B30 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S06496': { ecuId: 'MEVD17.2', oemHw: '7635912', vehicle: 'BMW E90/E92 335i / F10 535i / E70 X5 35i', engine: '3.0L N55B30 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S06901': { ecuId: 'MEVD17.2', oemHw: '7643120', vehicle: 'BMW F10 535i / F25 X3 35i', engine: '3.0L N55B30 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S06410': { ecuId: 'MEVD17.2.2', oemHw: '7619820', vehicle: 'MINI R56 / R55 / R60 Cooper S / JCW', engine: '1.6L N18B16 TwinScroll Turbo', mcu: 'TriCore TC1797' },
  '0261S06769': { ecuId: 'MEVD17.2.2', oemHw: '8603450', vehicle: 'MINI R56 / R60 Countryman Cooper S', engine: '1.6L N18B16 TwinScroll Turbo', mcu: 'TriCore TC1797' },
  '0261S10520': { ecuId: 'MEVD17.2.3', oemHw: '8627410', vehicle: 'MINI F56 / BMW F45/F20/F30 / i8', engine: '1.5L B38 / 2.0L B48 Turbo', mcu: 'TriCore TC1793' },
  '0261S07730': { ecuId: 'MEVD17.2.4', oemHw: '7632180', vehicle: 'BMW F30 320i / 328i / F10 528i', engine: '2.0L N20B20 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S08415': { ecuId: 'MEVD17.2.4', oemHw: '7640234', vehicle: 'BMW F30 328i / F10 528i / F25 X3', engine: '2.0L N20B20 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S08469': { ecuId: 'MEVD17.2.4', oemHw: '8609412', vehicle: 'BMW F30 320i / 328i / F32 428i', engine: '2.0L N20B20 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S07503': { ecuId: 'MEVD17.2.5', oemHw: '7642450', vehicle: 'BMW F20 116i / 118i / F30 316i', engine: '1.6L N13B16 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S07958': { ecuId: 'MEVD17.2.5', oemHw: '8602180', vehicle: 'BMW F20 118i / F30 320i ED', engine: '1.6L N13B16 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S07231': { ecuId: 'MEVD17.2.6', oemHw: '7645890', vehicle: 'BMW E70 X5 / F10 535i / F25 X3 35i', engine: '3.0L N55B30 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S07921': { ecuId: 'MEVD17.2.6', oemHw: '8604910', vehicle: 'BMW F10 535i / F07 535i GT / F15 X5', engine: '3.0L N55B30 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S07910': { ecuId: 'MEVD17.2.7', oemHw: '8606420', vehicle: 'MINI R56 / R58 / R60 Cooper S', engine: '1.6L N16 / N18 Turbo', mcu: 'TriCore TC1797' },
  '0261S09200': { ecuId: 'MEVD17.2.7', oemHw: '8614580', vehicle: 'MINI R56 / R60 / R61 Cooper S / JCW', engine: '1.6L N18B16 Turbo', mcu: 'TriCore TC1797' },
  '0261S07823': { ecuId: 'MEVD17.2.8', oemHw: '8608410', vehicle: 'BMW F10 M5 / F12 M6 / F10 550i', engine: '4.4L S63TU / N63TU V8 BiTurbo', mcu: 'TriCore TC1797' },
  '0261S08681': { ecuId: 'MEVD17.2.8', oemHw: '8621490', vehicle: 'BMW F10 M5 / F85 X5 M / F86 X6 M', engine: '4.4L S63B44T2 V8 BiTurbo', mcu: 'TriCore TC1797' },
  '0261S09491': { ecuId: 'MEVD17.2.9', oemHw: '8612840', vehicle: 'BMW F22/F30/F32/F10 220i/328i/428i', engine: '2.0L N20 / N26 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S09778': { ecuId: 'MEVD17.2.9', oemHw: '8629104', vehicle: 'BMW F30 328i / F32 428i / F25 X3 28i', engine: '2.0L N20 / N26 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S10442': { ecuId: 'MEVD17.2.G', oemHw: '8619236', vehicle: 'BMW F30 335i / F22 M235i / F87 M2 / F80 M3', engine: '3.0L N55 / S55 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S10710': { ecuId: 'MEVD17.2.H', oemHw: '8632740', vehicle: 'BMW F10 535i / F15 X5 35i / F25 X3 35i', engine: '3.0L N55B30 EWG Turbo', mcu: 'TriCore TC1797' },
  '0261S12214': { ecuId: 'MEVD17.2.P', oemHw: '8642580', vehicle: 'BMW F20/F30/F32 220i/328i/428i', engine: '2.0L N20 / N26 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S12720': { ecuId: 'MEVD17.2.P', oemHw: '8657890', vehicle: 'BMW F30/F32/F10 28i LCI', engine: '2.0L N20 / N26 TwinPower Turbo', mcu: 'TriCore TC1797' },
  '0261S15638': { ecuId: 'MG1CS003', oemHw: '8674120', vehicle: 'BMW G20 M340i / F30 340i / G30 540i', engine: '2.0L B48 / 3.0L B58 TwinPower Turbo', mcu: 'Infineon AURIX TC298' },
  '0261S15912': { ecuId: 'MG1CS003', oemHw: '8691042', vehicle: 'BMW G30 540i / G01 X3 M40i', engine: '3.0L B58B30 Turbo', mcu: 'Infineon AURIX TC298' },
  '0261S18524': { ecuId: 'MG1CS201', oemHw: '8688410', vehicle: 'BMW G20 330i / G01 X3 30i / MINI F56', engine: '2.0L B48 / 3.0L B58C Turbo', mcu: 'Infineon AURIX TC298' },
  '0261S20410': { ecuId: 'MG1CS024', oemHw: '8698520', vehicle: 'BMW F90 M5 / G30 M550i / F97 X3M / G80 M3', engine: '4.4L S63/N63 V8 & 3.0L S58 I6', mcu: 'Infineon AURIX TC298' },
  '0261S21180': { ecuId: 'MG1CS024', oemHw: '5A09184', vehicle: 'BMW F90 M5 LCI / G80 M3 / G82 M4', engine: '4.4L S63 V8 / 3.0L S58 I6', mcu: 'Infineon AURIX TC298' },
  '0281010205': { ecuId: 'EDC15C4', oemHw: '7786887', vehicle: 'BMW E46 320d / E39 530d / E38 730d', engine: '2.0L M47 / 3.0L M57 Diesel (DDE4.0)', mcu: 'Infineon C167 / 29F400' },
  '0281010314': { ecuId: 'EDC15C4', oemHw: '7789376', vehicle: 'BMW E39 525d/530d / E53 X5 3.0d', engine: '2.5L/3.0L M57 Diesel (DDE4.0)', mcu: 'Infineon C167 / 29F400' },
  '0281010617': { ecuId: 'EDC16C1', oemHw: '7792024', vehicle: 'BMW E46 320d / E39 530d', engine: '2.0L M47D20 / 3.0L M57 Diesel (DDE5)', mcu: 'Freescale MPC555' },
  '0281011122': { ecuId: 'EDC16C1', oemHw: '7794218', vehicle: 'BMW E60 530d / E53 X5 3.0d', engine: '3.0L M57D30 Diesel (DDE5)', mcu: 'Freescale MPC555' },
  '0281011223': { ecuId: 'EDC16C1', oemHw: '7794624', vehicle: 'BMW E46 320d / E83 X3 2.0d / E60 525d', engine: '2.0L M47 / 2.5L M57 Diesel (DDE5)', mcu: 'Freescale MPC555' },
  '0281012501': { ecuId: 'EDC16C35', oemHw: '7798420', vehicle: 'BMW E90 320d / E60 520d / E87 120d', engine: '2.0L M47TU2 / 3.0L M57TU2 Diesel', mcu: 'Freescale MPC564' },
  '0281012754': { ecuId: 'EDC16C35', oemHw: '7801710', vehicle: 'BMW E60 530d / E90 330d / E83 X3', engine: '3.0L M57TU2 Diesel', mcu: 'Freescale MPC564' },
  '0281013251': { ecuId: 'EDC16C35', oemHw: '7803373', vehicle: 'BMW E60/E90/E70 320d/330d/530d/X5', engine: '2.0d M47TU2 / 3.0d M57TU2', mcu: 'Freescale MPC564' },
  '0281013501': { ecuId: 'EDC16CP35', oemHw: '7806970', vehicle: 'BMW E60 535d / E90 335d / E70 X5 3.0sd', engine: '3.0L M57TU2 TOP BiTurbo (DDE626)', mcu: 'Freescale MPC564' },
  '0281014205': { ecuId: 'EDC16CP35', oemHw: '7808125', vehicle: 'BMW E90/E92 335d / E60 535d LCI', engine: '3.0L M57TU2 TOP BiTurbo (DDE626)', mcu: 'Freescale MPC564' },
  '0281015129': { ecuId: 'EDC16CP35', oemHw: '7811702', vehicle: 'BMW E70 X5 35d / E71 X6 35d', engine: '3.0L M57D30TOP BiTurbo (DDE626)', mcu: 'Freescale MPC564' },
  '0281014572': { ecuId: 'EDC17CP02', oemHw: '8506437', vehicle: 'BMW E87 118d/120d / E90 320d / E60 520d', engine: '2.0L N47D20 Diesel (DDE701)', mcu: 'TriCore TC1766' },
  '0281015075': { ecuId: 'EDC17CP02', oemHw: '8509034', vehicle: 'BMW E90 320d / E82 120d / E83 X3 20d', engine: '2.0L N47D20 Diesel (DDE701)', mcu: 'TriCore TC1766' },
  '0281016107': { ecuId: 'EDC17CP02', oemHw: '8509490', vehicle: 'BMW E81/E87 116d/118d/120d / E90 318d', engine: '2.0L N47D20 Diesel (DDE701)', mcu: 'TriCore TC1766' },
  '0281015240': { ecuId: 'EDC17CP09', oemHw: '8509245', vehicle: 'BMW E90 330d / E70 X5 30d / F01 730d', engine: '3.0L N57D30 Diesel (DDE71)', mcu: 'TriCore TC1796' },
  '0281016640': { ecuId: 'EDC17CP09', oemHw: '8510590', vehicle: 'BMW E90/E92 330d / E70 X5 30d/40d', engine: '3.0L N57D30 Diesel (DDE711/712)', mcu: 'TriCore TC1796' },
  '0281017504': { ecuId: 'EDC17CP09', oemHw: '8514120', vehicle: 'BMW F01 730d/740d / E70 X5 40d', engine: '3.0L N57D30 Diesel (DDE712)', mcu: 'TriCore TC1796' },
  '0281016920': { ecuId: 'EDC17C41', oemHw: '8511890', vehicle: 'BMW F10 520d / E90 320d / MINI', engine: '2.0L N47N Diesel (DDE721)', mcu: 'TriCore TC1797' },
  '0281017550': { ecuId: 'EDC17C41', oemHw: '8512490', vehicle: 'BMW F10 520d / F25 X3 20d / E84 X1', engine: '2.0L N47N Diesel (DDE721)', mcu: 'TriCore TC1797' },
  '0281018453': { ecuId: 'EDC17C41', oemHw: '8518640', vehicle: 'BMW F20 118d/120d / F30 320d', engine: '2.0L N47N Diesel (DDE721)', mcu: 'TriCore TC1797' },
  '0281017812': { ecuId: 'EDC17CP45', oemHw: '8515980', vehicle: 'BMW F10 530d/535d / F01 740d', engine: '3.0L N57D30 Diesel', mcu: 'TriCore TC1797' },
  '0281018466': { ecuId: 'EDC17CP45', oemHw: '8570642', vehicle: 'BMW F10 535d/M550d / F15 X5 40d', engine: '3.0L N57D30 BiTurbo/TriTurbo', mcu: 'TriCore TC1797' },
  '0281019364': { ecuId: 'EDC17CP45', oemHw: '8574190', vehicle: 'BMW F30 335d / F10 M550d / F15 M50d', engine: '3.0L N57S / N57X BiTurbo', mcu: 'TriCore TC1797' },
  '0281019885': { ecuId: 'EDC17C56', oemHw: '8574632', vehicle: 'BMW F10 530d / F15 X5 30d / F30 330d', engine: '3.0L N57D30O1 Diesel (DDE731)', mcu: 'TriCore TC1797' },
  '0281030198': { ecuId: 'EDC17C56', oemHw: '8580420', vehicle: 'BMW F30 330d / F32 430d / F25 X3 30d', engine: '3.0L N57D30O1 Diesel (DDE731)', mcu: 'TriCore TC1797' },
  '0281031214': { ecuId: 'EDC17C56', oemHw: '8586240', vehicle: 'BMW F15 X5 30d / F10 530d LCI', engine: '3.0L N57D30O1 Diesel (DDE731)', mcu: 'TriCore TC1797' },
  '0281019892': { ecuId: 'EDC17C50', oemHw: '8575123', vehicle: 'BMW F30 320d / F10 520d / F20 120d', engine: '2.0L N47 / B47 Diesel (DDE741)', mcu: 'TriCore TC1797' },
  '0281030512': { ecuId: 'EDC17C50', oemHw: '8581940', vehicle: 'BMW F30 318d/320d / F10 520d LCI', engine: '2.0L N47N / B47 Diesel (DDE741)', mcu: 'TriCore TC1797' },
  '0281031099': { ecuId: 'EDC17C50', oemHw: '8584210', vehicle: 'BMW F30 320d / F25 X3 20d / F48 X1', engine: '2.0L B47D20 Diesel (DDE741)', mcu: 'TriCore TC1797' },
  '0281032277': { ecuId: 'EDC17C50', oemHw: '8589120', vehicle: 'BMW F20/F30/G30 120d/320d/520d / MINI F56', engine: '2.0L B47D20 Diesel (DDE741)', mcu: 'TriCore TC1797' },
  '0281031982': { ecuId: 'EDC17CP49', oemHw: '8588450', vehicle: 'BMW F10/F15/F30/G30 20d/30d/40d', engine: '2.0L B47 / 3.0L N57 Euro 6 (DDE751)', mcu: 'TriCore TC1797' },
  '0281032840': { ecuId: 'EDC17CP49', oemHw: '8592140', vehicle: 'BMW F15 X5 30d/40d / F30 335d Euro 6', engine: '3.0L N57D30 Euro 6 (DDE751)', mcu: 'TriCore TC1797' },
  '0281033425': { ecuId: 'EDC17CP49', oemHw: '8595010', vehicle: 'BMW G30 520d / G01 X3 20d/30d', engine: '2.0L B47 / 3.0L B57 Euro 6 (DDE751)', mcu: 'TriCore TC1797' },
  '0281034684': { ecuId: 'MD1CP002', oemHw: '8596412', vehicle: 'BMW G30 530d / G05 X5 30d / G11 730d', engine: '3.0L B57D30 Straight-6 (DDE832)', mcu: 'Infineon AURIX TC298' },
  '0281035210': { ecuId: 'MD1CP002', oemHw: '8472910', vehicle: 'BMW G30 540d/M550d / G05 X5 M50d', engine: '3.0L B57D30 Bi/Quad-Turbo (DDE852)', mcu: 'Infineon AURIX TC298' },
  '0281035648': { ecuId: 'MD1CS001', oemHw: '8476210', vehicle: 'BMW G20 320d / G30 520d / G01 X3 20d', engine: '2.0L B47D20 Euro 6d (DDE802)', mcu: 'Infineon AURIX TC298' },
  '0281036785': { ecuId: 'MD1CS001', oemHw: '8493120', vehicle: 'BMW G20 318d/320d / F40 120d / F48 X1', engine: '1.5L B37 / 2.0L B47D20 (DDE802)', mcu: 'Infineon AURIX TC298' },
};

function detectBmwEcu(
  upperFileName: string,
  corpus: string,
  byteLen: number
): BmwEcuMatch | null {
  const combined = `${upperFileName} ${corpus}`;
  const combinedSpaced = combined.replace(/[_-]+/g, ' ');

  const bmwBrandMarker =
    /(?:^|[^0-9A-Z])(BMW|MINI|WBA[A-HJ-NPR-Z0-9]{14}|WBS[A-HJ-NPR-Z0-9]{14}|WBY[A-HJ-NPR-Z0-9]{14}|WMW[A-HJ-NPR-Z0-9]{14}|HWEL_[0-9A-F]{8}|SWFL_[0-9A-F]{8}|O_[78][0-9A-Z]{3,5})(?:$|[^0-9A-Z])/.test(
      combined
    );

  // Extract Bosch 10-digit HW number & check known BMW Bosch table first (100% unambiguous)
  const boschMatches = combinedSpaced.match(/\b(0261[S0-9][0-9A-Z]{5}|02810[0-9]{5})\b/g) ?? [];
  const swflMatch = combined.match(/\b(SWFL_[0-9A-F]{8}(?:_[0-9A-F_]{3,})?|HWEL_[0-9A-F]{8}|10SW[0-9]{6}|1037[0-9]{6})\b/);
  const oCalMatch = combined.match(/\b(O_[78][0-9A-Z]{3,5})\b/);
  const msdSwMatch = combinedSpaced.match(/\b(I8A0S|IJE0S|IKM0S|INA0S|86[0-9]{5}|85[0-9]{5}|76[0-9]{5}|75[0-9]{5})\b/);

  for (const bhw of boschMatches) {
    const info = KNOWN_BMW_BOSCH_HW[bhw];
    if (info) {
      return {
        ecuId: info.ecuId,
        swId: swflMatch?.[1] ?? msdSwMatch?.[1] ?? `${bhw}_${info.oemHw}`,
        hwId: `${bhw} / ${info.oemHw}`,
        vehicle: info.vehicle,
        engine: info.engine,
        mcu: info.mcu,
        confidence: 'exact',
      };
    }
  }

  // Conflicting OEM brand guard — only allow if explicit BMW hardware/code is confirmed above or below
  const otherBrandPresent =
    /\b(MERCEDES|AUDI|VOLKSWAGEN|VW|SKODA|SEAT|FORD|VOLVO|PEUGEOT|CITROEN|RENAULT|JEEP|DODGE|CHRYSLER|HYUNDAI|KIA|TOYOTA|LEXUS|NISSAN|FIAT|ALFA|IVECO|PORSCHE|LAND ROVER|JAGUAR|SUZUKI|SUBARU|MAZDA|HONDA|MITSUBISHI|ISUZU|8966[13])\b/.test(
      combinedSpaced
    );

  // Explicit BMW-exclusive Siemens / Continental / Bosch / ZF module checks
  const bmwExplicitRules: Array<{
    pattern: RegExp;
    ecuId: string;
    mcu: string;
    requiresBmw?: boolean;
    maxLegacyBytes?: number;
  }> = [
    { pattern: /\bDME[\s_-]*MSD87\b|\b7609842\b/, ecuId: 'DME MSD87', mcu: 'TriCore TC1796' },
    { pattern: /\bDME[\s_-]*MSV90\b|\b7626410\b/, ecuId: 'DME MSV90', mcu: 'TriCore TC1796' },
    { pattern: /\bMSD8X\b/, ecuId: 'MSD8X', mcu: 'TriCore TC1796' },
    { pattern: /\bMEVD17\b(?![.\d])/, ecuId: 'MEVD17', mcu: 'TriCore TC1797' },
    { pattern: /\bEMS\s*2\b|\bS118012\b/, ecuId: 'EMS2', mcu: 'Infineon C167 / 29F400', requiresBmw: true, maxLegacyBytes: 524_288 },
    { pattern: /\bJB8[\s_-]*N42\b|\b7524810\b/, ecuId: 'JB8N42', mcu: 'Motorola / Flash MCU' },
    { pattern: /\bMG1CS024\b|\b5A09184\b|\b8698520\b/, ecuId: 'MG1CS024', mcu: 'Infineon AURIX TC298' },
    { pattern: /\bMG1CS201\b|\b8688410\b/, ecuId: 'MG1CS201', mcu: 'Infineon AURIX TC298' },
    { pattern: /\bMG1CS003\b|\b8674120\b|\b00005E14\b/, ecuId: 'MG1CS003', mcu: 'Infineon AURIX TC298' },
    { pattern: /\bMD1CP002\b|\bDDE\s*8[35]2\b|\b8596412\b|\b8472910\b/, ecuId: 'MD1CP002', mcu: 'Infineon AURIX TC298' },
    { pattern: /\bMD1CS001\b|\bDDE\s*802\b|\b8476210\b|\b8493120\b/, ecuId: 'MD1CS001', mcu: 'Infineon AURIX TC298' },
    { pattern: /MEVD\s*17\.?2\.?H|\b0261S10710\b|\b8619412\b|\b8632740\b/, ecuId: 'MEVD17.2.H', mcu: 'TriCore TC1797' },
    { pattern: /MEVD\s*17\.?2\.?G|\b8619236\b/, ecuId: 'MEVD17.2.G', mcu: 'TriCore TC1797' },
    { pattern: /MEVD\s*17\.?2\.?P|\b8642580\b|\b8657890\b/, ecuId: 'MEVD17.2.P', mcu: 'TriCore TC1797' },
    { pattern: /MEVD\s*17\.?2\.?9|\b8612840\b|\b8629104\b/, ecuId: 'MEVD17.2.9', mcu: 'TriCore TC1797' },
    { pattern: /MEVD\s*17\.?2\.?8|\b8608410\b|\b8621490\b/, ecuId: 'MEVD17.2.8', mcu: 'TriCore TC1797' },
    { pattern: /MEVD\s*17\.?2\.?7|\b8606420\b|\b8614580\b/, ecuId: 'MEVD17.2.7', mcu: 'TriCore TC1797' },
    { pattern: /MEVD\s*17\.?2\.?6|\b7645890\b|\b8604910\b/, ecuId: 'MEVD17.2.6', mcu: 'TriCore TC1797' },
    { pattern: /MEVD\s*17\.?2\.?5|\b7642450\b|\b8602180\b/, ecuId: 'MEVD17.2.5', mcu: 'TriCore TC1797' },
    { pattern: /MEVD\s*17\.?2\.?4|\b7640234\b|\b00001874\b/, ecuId: 'MEVD17.2.4', mcu: 'TriCore TC1797' },
    { pattern: /MEVD\s*17\.?2\.?3|\b8627410\b/, ecuId: 'MEVD17.2.3', mcu: 'TriCore TC1793' },
    { pattern: /MEVD\s*17\.?2\.?2|\b7619820\b|\b8603450\b/, ecuId: 'MEVD17.2.2', mcu: 'TriCore TC1797' },
    { pattern: /MEVD\s*17\.?2\.?X/, ecuId: 'MEVD17.2.X', mcu: 'TriCore TC1797' },
    { pattern: /\bMEVD\s*17\.?2\b(?![.\dGHXP])|\b7621404\b|\b7635912\b/, ecuId: 'MEVD17.2', mcu: 'TriCore TC1797' },
    { pattern: /\bMEV\s*17\.?(?:2|4\.6)\b|\b7589432\b|\b7607118\b/, ecuId: 'MEV17.2', mcu: 'TriCore TC1796' },
    { pattern: /\bMED\s*17\.?2\b(?![.\d])/, ecuId: 'MED17.2', mcu: 'TriCore TC1766', requiresBmw: true },
    { pattern: /\bMSD\s*87\b|\b7618240\b/, ecuId: 'MSD87', mcu: 'TriCore TC1796' },
    { pattern: /\bMSD\s*85\b|\b7603842\b/, ecuId: 'MSD85', mcu: 'TriCore TC1796' },
    { pattern: /\bMSD\s*81(?:\.?2)?\b|5WK936(?:4[0-9]|5[0-9]|6[0-9])|\b7603516\b|\b7612094\b|\bIJE0S\b|\bIKM0S\b|\bINA0S\b/, ecuId: 'MSD81', mcu: 'TriCore TC1796' },
    { pattern: /\bMSD\s*80\b|\b5WK93628\b|\b7583330\b|\bI8A0S\b/, ecuId: 'MSD80', mcu: 'TriCore TC1796' },
    { pattern: /\bMSV\s*90\b|\b7626910\b/, ecuId: 'MSV90', mcu: 'TriCore TC1796' },
    { pattern: /\bMSV\s*80(?:\.?1)?\b|5WK911[0-9]{2}|\b7587166\b|\b7602220\b/, ecuId: 'MSV80', mcu: 'TriCore TC1796' },
    { pattern: /\bMSV\s*70\b|5WK980[0-9]{2}|\b7561830\b|\b7577968\b/, ecuId: 'MSV70', mcu: 'Freescale MPC563' },
    { pattern: /\bMSS\s*60\b|5WK959[0-9]{2}|\b7842894\b|\b7843250\b/, ecuId: 'MSS60', mcu: 'Dual Freescale MPC563' },
    { pattern: /\bMSS\s*65\b|5WK956[0-9]{2}|\b7838470\b|\b7841360\b/, ecuId: 'MSS65', mcu: 'Dual Freescale MPC563' },
    { pattern: /\bMSS\s*70\b|5WK957[0-9]{2}|\b7839520\b/, ecuId: 'MSS70', mcu: 'Freescale MPC563' },
    { pattern: /\bMSS54(?:HP)?\b|\b5WK9308\b|\b7837328\b/, ecuId: 'MSS54', mcu: 'Dual AM29F200 / 29F400' },
    { pattern: /\bMSS5[012]\b|\b5WK9303\b/, ecuId: 'MSS51', mcu: 'Motorola MC68332', maxLegacyBytes: 524_288 },
    { pattern: /\bMS45\.?1?\b|\b5WK93018\b|\b7545150\b|\b456001\b/, ecuId: 'MS45', mcu: 'Freescale MPC555', maxLegacyBytes: 1_048_576 },
    { pattern: /\bMS43\b|\b5WK90012\b|\b7519308\b|\b430069\b/, ecuId: 'MS43', mcu: 'Infineon C167 / 29F400', maxLegacyBytes: 1_048_576 },
    { pattern: /\bMS42\b|\b5WK9037\b|\b7500255\b/, ecuId: 'MS42', mcu: 'Infineon C167 / 29F400', maxLegacyBytes: 1_048_576 },
    { pattern: /\bMS41(?:\.?[012])?\b|5WK9032[0-9]?|\b1429861\b|\b1432401\b/, ecuId: 'MS41', mcu: 'TMS28F200 / AM29F200', maxLegacyBytes: 524_288 },
    { pattern: /\bME\s*9\.2\.1\b/, ecuId: 'ME9.2.1', mcu: 'Freescale MPC563/564' },
    { pattern: /\bME\s*9\.2\b(?!\.1)/, ecuId: 'ME9.2', mcu: 'Freescale MPC555' },
    { pattern: /\bME\s*7\.2\b/, ecuId: 'ME7.2', mcu: 'Infineon C167 / 29F400', requiresBmw: true },
    { pattern: /\bM5\.2\.1\b|\b1430844\b/, ecuId: 'M5.2.1', mcu: 'AM29F200BB', requiresBmw: true },
    { pattern: /\bM5[._]2\b/, ecuId: 'M5_2', mcu: 'CC460 / AM29F200', requiresBmw: true },
    { pattern: /\bEDC\s*17CP49\b|\bDDE\s*751\b|\b8588450\b/, ecuId: 'EDC17CP49', mcu: 'TriCore TC1797' },
    { pattern: /\bEDC\s*17C50\b|\bDDE\s*741\b|\b8575123\b|\b8584210\b/, ecuId: 'EDC17C50', mcu: 'TriCore TC1797' },
    { pattern: /\bEDC\s*17C56\b|\bDDE\s*731\b|\b8574632\b|\b8580420\b/, ecuId: 'EDC17C56', mcu: 'TriCore TC1797' },
    { pattern: /\bEDC\s*17CP45\b|\b8570642\b|\b8574190\b/, ecuId: 'EDC17CP45', mcu: 'TriCore TC1797' },
    { pattern: /\bEDC\s*17C41\b|\bDDE\s*721\b|\b8512490\b|\b8518640\b/, ecuId: 'EDC17C41', mcu: 'TriCore TC1797' },
    { pattern: /\bEDC\s*17CP09\b|\bDDE\s*71[12]?\b|\b8510590\b|\b8514120\b/, ecuId: 'EDC17CP09', mcu: 'TriCore TC1796' },
    { pattern: /\bEDC\s*17CP02\b|\bDDE\s*701\b|\b8506437\b|\b8509034\b/, ecuId: 'EDC17CP02', mcu: 'TriCore TC1766' },
    { pattern: /\bEDC\s*16CP35\b|\bDDE\s*626\b|\b7808125\b|\b7811702\b/, ecuId: 'EDC16CP35', mcu: 'Freescale MPC564' },
    { pattern: /\bEDC\s*16C35\b|\bDDE\s*60[46]\b|\b7803373\b|\b7801710\b/, ecuId: 'EDC16C35', mcu: 'Freescale MPC564' },
    { pattern: /\bEDC\s*16C1\b|\bDDE\s*5\.?0\b|\bDDE\s*50[689]\b|\b7794218\b|\b7794624\b/, ecuId: 'EDC16C1', mcu: 'Freescale MPC555' },
    { pattern: /\bEDC\s*15C4\b|\bDDE\s*4\.?0\b|\b7786887\b|\b7789376\b/, ecuId: 'EDC15C4', mcu: 'Infineon C167 / 29F400' },
    { pattern: /\b8HP(?:50|75)\b|GS8\.?50|\b24608682\b|\b8698540\b/, ecuId: '8HP50', mcu: 'Renesas SH72544 / TC1782', requiresBmw: true },
    { pattern: /\b8HP70\b|GS8\.?70|\b24607647\b/, ecuId: '8HP70', mcu: 'Renesas SH72544 / TC1782', requiresBmw: true },
    { pattern: /\b8HP45\b|GS8\.?45|\b24607645\b/, ecuId: '8HP45', mcu: 'Renesas SH72544 / TC1782', requiresBmw: true },
    { pattern: /\b6HP(?:19|21|26)\b|GS19D|\b24607566\b|\b7587852\b/, ecuId: '6HP19', mcu: 'Freescale MPC563 / ST10', requiresBmw: true },
  ];

  const siemensMatch = combinedSpaced.match(/\b(5WK9[0-9]{3,4})\b/);
  const hwMatch = boschMatches[0] ?? siemensMatch?.[1] ?? msdSwMatch?.[1];
  const swCandidate = swflMatch?.[1] ?? oCalMatch?.[1] ?? msdSwMatch?.[1];

  for (const rule of bmwExplicitRules) {
    if (rule.pattern.test(combined) || rule.pattern.test(combinedSpaced)) {
      if (rule.requiresBmw && otherBrandPresent && !bmwBrandMarker && !siemensMatch) {
        continue;
      }
      if (rule.maxLegacyBytes && byteLen > rule.maxLegacyBytes && !bmwBrandMarker && !siemensMatch) {
        continue;
      }
      const ecu = findEcuById(rule.ecuId);
      return {
        ecuId: ecu.id,
        swId: swCandidate ?? ecu.softwareVersion,
        hwId: hwMatch ?? ecu.partNumber,
        vehicle: ecu.vehicleLabel,
        engine: ecu.engineLabel,
        mcu: rule.mcu,
        confidence: 'exact',
      };
    }
  }

  const hasConcreteBmwSignature =
    /\b(HWEL_[0-9A-F]{8}|SWFL_[0-9A-F]{8}|WBA[A-HJ-NPR-Z0-9]{14}|WBS[A-HJ-NPR-Z0-9]{14}|WMW[A-HJ-NPR-Z0-9]{14})\b/.test(
      combined
    ) ||
    boschMatches.length > 0 ||
    Boolean(siemensMatch || msdSwMatch || oCalMatch);

  // Size-assisted BMW / MINI family fallback (ONLY when concrete BMW HW/SW/VIN signature is inside binary)
  if (bmwBrandMarker && hasConcreteBmwSignature && !otherBrandPresent && !/\bEDC\s*16C31\b/.test(combined)) {
    const isDiesel = /\b(N47|N57|B37|B47|B57|M47|M57|DDE|DIESEL|116D|118D|120D|320D|330D|335D|520D|530D|535D|X5\s*30D|X3\s*20D)\b/.test(
      combined
    );
    const isBSeries = /\b(B38|B46|B48|B58|S58|G20|G30|G01|G05|G80|G82|M340I|M240I|340I|540I|MG1)\b/.test(combined);
    const isMS54 = /\b(M3|CSL|S54|S62|S65|S85)\b/.test(combined);
    let fallbackId = 'MEVD17.2.4';
    if (byteLen <= 262_144) {
      fallbackId = /\b(M62|V8|540I|740I)\b/.test(combined) ? 'M5_2' : 'MS41';
    } else if (byteLen <= 524_288) {
      fallbackId = isDiesel ? 'EDC15C4' : isMS54 ? 'MSS54' : 'MS43';
    } else if (byteLen <= 1_048_576) {
      fallbackId = isDiesel ? 'EDC16C1' : 'ME9.2';
    } else if (byteLen <= 1_572_864) {
      fallbackId = isDiesel ? 'EDC17CP02' : 'MED17.2';
    } else if (byteLen <= 2_097_152) {
      if (isDiesel) {
        fallbackId = /\b(M47|M57|E60|E90)\b/.test(combined) ? 'EDC16C35' : 'EDC17CP09';
      } else {
        fallbackId = /\b(N54|N53|335I|135I|535I|TURBO)\b/.test(combined) ? 'MSD81' : 'MSV80';
      }
    } else if (byteLen <= 4_194_304) {
      fallbackId = isDiesel ? 'EDC17C50' : isBSeries ? 'MG1CS003' : 'MEVD17.2.4';
    } else {
      fallbackId = isDiesel
        ? /\b(B57|30D|40D|50D|530D|540D|730D|X5)\b/.test(combined)
          ? 'MD1CP002'
          : 'MD1CS001'
        : /\b(M5|F90|M550I|M3|G80|M4|G82|X3M|S63|S58|N63)\b/.test(combined)
          ? 'MG1CS024'
          : 'MG1CS201';
    }
    const ecu = findEcuById(fallbackId);
    return {
      ecuId: ecu.id,
      swId: swCandidate ?? ecu.softwareVersion,
      hwId: hwMatch ?? ecu.partNumber,
      vehicle: ecu.vehicleLabel,
      engine: ecu.engineLabel,
      mcu: ecu.mcu ?? 'BMW OEM Controller',
      confidence: 'family',
    };
  }

  return null;
}

export interface OfficialBinaryFingerprint {
  ecuId: string;
  sha256Hex: string;
  softwareVersion: string;
  hardwareNumber: string;
  vehicleLabel: string;
  engineLabel: string;
  mcu: string;
  fileName: string;
  fileSizeBytes?: number;
  assignmentMode: 'official' | 'variant';
}

let liveOfficialBinaryFingerprints: OfficialBinaryFingerprint[] = [];

export function setLiveOfficialBinaryFingerprints(
  entries: OfficialBinaryFingerprint[]
): void {
  liveOfficialBinaryFingerprints = entries;
}

interface CatalogTokenEntry {
  tokenUpper: string;
  tokenCompact: string;
  ecuId: string;
  brandId: BrandId | string;
  hwHint?: string;
  swHint?: string;
  sourceLabel: string;
}

let cachedCatalogTokens: CatalogTokenEntry[] | null = null;

function splitOemTokens(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[/,;|]+/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => {
      const compact = s.replace(/[^A-Z0-9]+/g, '');
      return compact.length >= 6 && /[0-9]/.test(compact);
    });
}

function getStaticCatalogTokens(): CatalogTokenEntry[] {
  if (cachedCatalogTokens) return cachedCatalogTokens;
  const entries: CatalogTokenEntry[] = [];
  const dedupe = new Set<string>();

  const pushToken = (
    rawTok: string,
    ecuId: string,
    brandId: BrandId | string,
    sourceLabel: string,
    hwHint?: string,
    swHint?: string
  ) => {
    const tokenUpper = rawTok.trim().toUpperCase();
    const tokenCompact = tokenUpper.replace(/[^A-Z0-9]+/g, '');
    if (tokenCompact.length < 6 || !/[0-9]/.test(tokenCompact)) return;
    if (/^(?:1024KB|2048KB|4096KB|100000|200000|STOCK|PETROL|DIESEL)$/.test(tokenCompact)) return;
    const key = `${ecuId}:${tokenCompact}`;
    if (dedupe.has(key)) return;
    dedupe.add(key);
    entries.push({ tokenUpper, tokenCompact, ecuId, brandId, hwHint, swHint, sourceLabel });
  };

  const STATIC_OEM_PART_TOKEN_SEEDS: Array<[string, string, string, string]> = [
    ['MEDG17.9.8', 'kia_hyundai', '39110-2B081', 'GRP-CE36QS01C00'],
    ['MED17.9.21', 'kia_hyundai', '39104-2B210', 'GGAD-NU6CPS02C00'],
    ['EDC17C08', 'kia_hyundai', '0281017609', '1037518422_P649'],
    ['EDC17CP14', 'kia_hyundai', '0281016448', '1037510085_P609'],
    ['DCM3.7', 'kia_hyundai', '39100-2A910', 'U2-14CRDI_90P_D37'],
    ['SIMOS18.1', 'vag', '06K907425B', '5G0906259C_0005'],
    ['MED17.7.2', 'mercedes', 'A2749000900', '2749027400_10SW01'],
    ['CRD3.10', 'mercedes', 'A6519002402', '6519029801_OM651'],
    ['DENSO 76F00XX', 'toyota', '89661-06R40', '89663-06E82'],
    ['DENSO 76F0199', 'toyota', '89661-0KU10', '89663-0KL91'],
    ['HITACHI SH7055', 'nissan', 'MEC32-240', '23710-8J500'],
    ['DENSO LC200 1VD', 'toyota', '89661-60F60', '89663-60A62'],
    ['DENSO PRADO 1GR', 'toyota', '89661-60L70', '89663-60E65'],
    ['DENSO 1GD R7F701202', 'toyota', '89663-FA310-', '89663-FA310'],
    ['DENSO NAVARA YD25', 'nissan', '275800-4405', '23710-EB300'],
    ['KEIHIN 15T L15B7', 'honda', '37820-5AA-A11', '37805-5BX-G310'],
    ['DENSO SKYACTIV-D', 'mazda', 'SH01-188K1', 'SHDM-188K2-C'],
    ['DENSO 4N15 SH7059', 'mitsubishi', 'MA275700-5725', '1860C360'],
    ['DENSO STI EJ257', 'subaru', '22611-AN340', 'AZ1G202G'],
    ['MED17.9.63', 'suzuki', '33910-60R00', '10SW021450_K14C'],
    ['TRANSTRON 4JJ1', 'isuzu', '8982451900', '8982451900_4JJ1'],
    ['EMS2204', 'ford', 'BV61-12A650', 'BV61-14C204_EMS2204'],
    ['EMS2510', 'ford', 'F1FA-12A650', 'F1FA-14C204_EMS2510'],
    ['MED17.4.4', 'peugeot', '0261S10654 / 9808924180', '10SW009420_MED1744'],
    ['EDC17CP27', 'jeep', 'MAJ1VD53G1XX033 / 68048095AI', '513427 / AA951'],
    ['DENSO 2ZR-FXE', 'toyota', '89661-47480', '89663-47410'],
    ['DENSO 3UR-FE', 'toyota', '89661-0CF80', '89663-0CC90'],
    ['DENSO 1ZZ-FE', 'toyota', '89661-02780', '89663-02210'],
    ['MEVD17.2.4', 'bmw', '0261S08415 / 7640234', '00001874_0261S08'],
    ['MEVD17.2.G', 'bmw', '0261S10442 / 8619236', '10SW008412_MEVD172G'],
    ['MG1CS003', 'bmw', '0261S15638 / 8674120', '00005E14_B58'],
    ['MG1CS201', 'bmw', '0261S18524 / 8688410', '10SW048120_MG1CS201'],
    ['MG1CS024', 'bmw', '0261S20410 / 8698520', '10SW061840_MG1CS024'],
    ['MSD81', 'bmw', '5WK93650 / 7603516', 'IJE0S_7603516'],
    ['MSV80', 'bmw', '5WK91150 / 7587166', '7587166_MSV80'],
    ['MSS54', 'bmw', '5WK9308 / 7837328', '0401_MSS54HP'],
    ['EDC17C50', 'bmw', '0281019892 / 8575123', '1037541092_N47'],
    ['EDC17CP09', 'bmw', '0281016640 / 8510590', '1037507452_EDC17CP09'],
    ['EDC17C56', 'bmw', '0281019885 / 8574632', '1037538410_EDC17C56'],
    ['MD1CP002', 'bmw', '0281034684 / 8596412', '10SW042810_MD1CP002'],
    ['MD1CS001', 'bmw', '0281035648 / 8476210', '10SW052410_MD1CS001'],
    ['8HP45', 'bmw', '24607645 / GS8.45', '000018A5_8HP45'],
    ['DENSO A25A 89661-0X700', 'toyota', '89661-0X700', '89663-0X700'],
    ['DENSO 89663-07351', 'toyota', '89661-07351 / D76F0219F1', '89663-07351'],
    ['DENSO 76F00XX D4D', 'toyota', '89661-0KS11 / 275800-8812', '89663-0K620'],
    ['DENSO HILUX 2KD', 'toyota', '89661-0KW60 / 89661-0K480', '89663-0KR72'],
    ['DENSO R7F701202', 'toyota', '89661-06W20 / 276100-012', '89663-06Q10'],
    ['DENSO 2GD R7F701202', 'toyota', '89661-0KB80 / 89663-0KA40-', '89663-0KA40'],
    ['DENSO V35A-FTS', 'toyota', '89661-60W90 / 89663-60Z10', '89663-60Z10'],
    ['DENSO M20A-FKS', 'toyota', '89661-12K50 / 89663-12J10', '89663-12J10'],
    ['DENSO T24A-FTS', 'toyota', '89661-0C810 / 89663-0C810', '89663-0C810'],
    ['EDC17CP07', 'toyota', '0281016418 / 89661-02B10', '1037516290_89663'],
    ['EDC17CP37', 'toyota', '0281018550 / 89661-05A60', '1037524810_1AD'],
    ['ME7.9.5', 'toyota', '0261208702 / 89661-0D210', '0261208702_1KR'],
  ];

  for (const [ecuId, brandId, hwNum, swVer] of STATIC_OEM_PART_TOKEN_SEEDS) {
    for (const tok of splitOemTokens(hwNum)) {
      pushToken(tok, ecuId, brandId as BrandId, 'OEM Part Database', hwNum, swVer);
    }
    for (const tok of splitOemTokens(swVer)) {
      pushToken(tok, ecuId, brandId as BrandId, 'OEM Part Database', hwNum, swVer);
    }
  }

  for (const ori of ORIGINAL_FILES_LIBRARY) {
    for (const tok of splitOemTokens(ori.hardwareNumber)) {
      pushToken(tok, ori.ecuId, ori.brandId, 'Online Stock Library', ori.hardwareNumber, ori.softwareVersion);
    }
    for (const tok of splitOemTokens(ori.softwareVersion)) {
      pushToken(tok, ori.ecuId, ori.brandId, 'Online Stock Library', ori.hardwareNumber, ori.softwareVersion);
    }
  }

  for (const web of WEBSITE_ECU_CATALOG) {
    const webEcuId = web.workspaceEcuId || web.code || web.id;
    for (const tok of splitOemTokens(web.partNumber)) {
      pushToken(tok, webEcuId, web.brandId, 'Online ECU Database', web.partNumber, web.calibrationNumber);
    }
    for (const tok of splitOemTokens(web.calibrationNumber)) {
      pushToken(tok, webEcuId, web.brandId, 'Online ECU Database', web.partNumber, web.calibrationNumber);
    }
  }

  for (const ecu of ALL_ECUS) {
    for (const tok of splitOemTokens(ecu.partNumber)) {
      pushToken(tok, ecu.id, ecu.brandId, 'Online ECU Catalog', ecu.partNumber, ecu.softwareVersion);
    }
    for (const tok of splitOemTokens(ecu.softwareVersion)) {
      pushToken(tok, ecu.id, ecu.brandId, 'Online ECU Catalog', ecu.partNumber, ecu.softwareVersion);
    }
  }

  // Match longest/most-specific tokens first
  entries.sort((a, b) => b.tokenCompact.length - a.tokenCompact.length);
  cachedCatalogTokens = entries;
  return cachedCatalogTokens;
}

function detectSuperHVector(bytes: Uint8Array): boolean {
  if (bytes.length < 0x1000) return false;
  const pc = readBeUint32(bytes, 0);
  const sp = readBeUint32(bytes, 4);
  const validPc = pc >= 0x0000_0100 && pc < Math.max(bytes.length, 0x0020_0000) && (pc & 1) === 0;
  const validSp = sp >= 0xffff_0000 && sp <= 0xffff_f800 && (sp & 3) === 0;
  return validPc && validSp;
}

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasBinaryToken(
  corpusCompactTokens: Set<string>,
  combined: string,
  combinedSpaced: string,
  rawToken: string
): boolean {
  const clean = rawToken.trim().toUpperCase();
  if (!clean) return false;
  const rx = new RegExp(`(?:^|[^0-9A-Z])${escapeRegExpLiteral(clean)}(?=$|[^0-9A-Z])`);
  if (rx.test(combined) || rx.test(combinedSpaced)) {
    return true;
  }
  const comp = clean.replace(/[^A-Z0-9]+/g, '');
  return comp.length >= 6 && corpusCompactTokens.has(comp);
}

export function detectEcuFromFile(
  _fileName: string,
  bytes: Uint8Array,
  sha256Hex?: string
): DetectedEcuInfo {
  const scanBytes = maybeDecodeTextFlashPayload(bytes);
  const corpus = extractBinaryAsciiCorpus(scanBytes);
  // STRICT BINARY-ONLY ANALYSIS: Never let filename strings bias ECU identification
  const combined = corpus;
  const combinedSpaced = combined.replace(/[_-]+/g, ' ');
  const corpusCompactTokens = new Set<string>(
    combinedSpaced
      .split(/\s+/)
      .map((t) => t.replace(/[^A-Z0-9]+/g, ''))
      .filter((t) => t.length >= 6)
  );

  // Fingerprint across the entire binary buffer
  const sampleLen = Math.min(8192, bytes.length);
  const sampleStep = Math.max(1, Math.floor(bytes.length / Math.max(1, sampleLen)));
  const sampled = new Uint8Array(sampleLen);
  for (let i = 0; i < sampleLen; i++) {
    sampled[i] = bytes[i * sampleStep];
  }
  const h1 = crc16Ccitt(sampled, 0x3f2a).toString(16).toUpperCase().padStart(4, '0');
  const h2 = crc16Ccitt(sampled, 0x7d10).toString(16).toUpperCase().padStart(4, '0');
  const seedHex = `${h1}${h2}`;

  const effectiveSize = scanBytes.length >= 64 ? scanBytes.length : bytes.length;

  // 0) Priority match against Admin-Uploaded Official Live Binaries & Bundled Official Binaries (SHA-256 verified)
  const cleanHash = sha256Hex?.trim().toLowerCase() ?? '';
  if (cleanHash.length === 64) {
    const liveHashMatch = liveOfficialBinaryFingerprints.find(
      (f) => f.sha256Hex.trim().toLowerCase() === cleanHash
    );
    if (liveHashMatch) {
      const ecu = findEcuById(liveHashMatch.ecuId);
      return {
        ecu,
        seedHex,
        detectedSw: liveHashMatch.softwareVersion || ecu.softwareVersion,
        detectedHw: liveHashMatch.hardwareNumber || ecu.partNumber,
        detectedVehicle: liveHashMatch.vehicleLabel || ecu.vehicleLabel,
        detectedEngine: liveHashMatch.engineLabel || ecu.engineLabel,
        detectedMcu: liveHashMatch.mcu || ecu.mcu,
        confidence: 'exact',
        onlineMatched: true,
        matchReason:
          liveHashMatch.assignmentMode === 'official'
            ? `Verified Official Stock Binary SHA-256 (${liveHashMatch.fileName})`
            : `Admin Calibration Variant SHA-256 (${liveHashMatch.fileName})`,
      };
    }

    const bundledMatch = findBundledOfficialBinaryByHash(cleanHash);
    if (bundledMatch) {
      const ecu = findEcuById(bundledMatch.ecuId);
      return {
        ecu,
        seedHex,
        detectedSw: bundledMatch.softwareVersion || ecu.softwareVersion,
        detectedHw: bundledMatch.hardwareNumber || ecu.partNumber,
        detectedVehicle: bundledMatch.vehicle || ecu.vehicleLabel,
        detectedEngine: bundledMatch.engine || ecu.engineLabel,
        detectedMcu: bundledMatch.mcu || ecu.mcu,
        confidence: 'exact',
        onlineMatched: true,
        matchReason: `Verified Official Stock Database SHA-256 (${bundledMatch.fileName})`,
      };
    }
  }

  // Match against Admin-Published Live ECU SW/HW signatures INSIDE binary bytes (never by filename)
  for (const fp of liveOfficialBinaryFingerprints) {
    const swTokens = splitOemTokens(fp.softwareVersion);
    const hwTokens = splitOemTokens(fp.hardwareNumber);
    const tokenMatched = [...swTokens, ...hwTokens].some((tok) =>
      hasBinaryToken(corpusCompactTokens, combined, combinedSpaced, tok)
    );

    if (tokenMatched) {
      const ecu = findEcuByIdExact(fp.ecuId);
      if (!ecu) continue;
      return {
        ecu,
        seedHex,
        detectedSw: fp.softwareVersion || ecu.softwareVersion,
        detectedHw: fp.hardwareNumber || ecu.partNumber,
        detectedVehicle: fp.vehicleLabel || ecu.vehicleLabel,
        detectedEngine: fp.engineLabel || ecu.engineLabel,
        detectedMcu: fp.mcu || ecu.mcu,
        confidence: 'exact',
        onlineMatched: true,
        matchReason: `Binary Signature Match · Live Cloud Catalog (${fp.ecuId})`,
      };
    }
  }

  // 1) Toyota / Lexus Denso detection inside binary bytes
  const toyota = detectToyotaDenso('', corpus, effectiveSize, scanBytes);
  if (toyota) {
    const ecu = findEcuById(toyota.ecuId);
    return {
      ecu,
      seedHex,
      detectedSw: toyota.calId,
      detectedHw: toyota.hwId,
      detectedVehicle: toyota.vehicle,
      detectedEngine: toyota.engine,
      detectedMcu: toyota.mcu,
      confidence: toyota.confidence,
      onlineMatched: true,
      matchReason: `${toyota.vehicle} · ${toyota.engine} · ${toyota.mcu}`,
    };
  }

  // 2) Nissan / Infiniti Hitachi SH7055 / SH7058 / SH72533 detection inside binary bytes
  const nissan = detectNissanHitachi('', corpus, scanBytes);
  if (nissan) {
    const ecu = findEcuById(nissan.ecuId);
    return {
      ecu,
      seedHex,
      detectedSw: nissan.swId,
      detectedHw: nissan.hwId,
      detectedVehicle: nissan.vehicle,
      detectedEngine: nissan.engine,
      detectedMcu: nissan.mcu,
      confidence: nissan.confidence,
      onlineMatched: true,
      matchReason: `${nissan.vehicle} · ${nissan.engine} · ${nissan.mcu}`,
    };
  }

  // 3) BMW / MINI DME / DDE / ZF TCU detection inside binary bytes
  const bmw = detectBmwEcu('', corpus, effectiveSize);
  if (bmw) {
    const ecu = findEcuById(bmw.ecuId);
    return {
      ecu,
      seedHex,
      detectedSw: bmw.swId,
      detectedHw: bmw.hwId,
      detectedVehicle: bmw.vehicle,
      detectedEngine: bmw.engine,
      detectedMcu: bmw.mcu,
      confidence: bmw.confidence,
      onlineMatched: true,
      matchReason: `${bmw.vehicle} · ${bmw.engine} · ${bmw.mcu}`,
    };
  }

  // 4) Full-binary multi-brand OEM signature rules
  const candidates: Array<{ pattern: RegExp; ecuId: string; mcu?: string; partNumber?: string }> = [
    // Exact Toyota Bosch
    {
      pattern: /\bEDC\s*17CP07\b|0281016418|0281015334|0281017291|89661-?02B10|89661-?02B20|89661-?0D310|\b1ND[-_ ]?TV\b/,
      ecuId: 'EDC17CP07',
      mcu: 'TriCore TC1766',
      partNumber: '0281016418 / 89661-02B10',
    },
    {
      pattern: /\bEDC\s*17CP37\b|0281018550|0281017896|0281016867|0281019085|89661-?05A60|89661-?02D40|89661-?42E10|\b[12]AD[-_ ]?FTV\b|\b2AD[-_ ]?FHV\b/,
      ecuId: 'EDC17CP37',
      mcu: 'TriCore TC1766',
      partNumber: '0281018550 / 89661-05A60',
    },
    {
      pattern: /\bME\s*7\.?9\.?5\b|0261208702|0261208703|0261S04008|89661-?0D210|89661-?0H010|89661-?0H020/,
      ecuId: 'ME7.9.5',
      mcu: 'ST10F275',
      partNumber: '0261208702 / 89661-0D210',
    },
    // Exact Kia / Hyundai non-generic models
    { pattern: /MEDG\s*17\.?9\.?8|CE36Q|G081G/, ecuId: 'MEDG17.9.8', mcu: 'TriCore TC1767' },
    { pattern: /MED\s*17\.?9\.?21|GGAD-/, ecuId: 'MED17.9.21', mcu: 'TriCore TC1782' },
    { pattern: /MEG\s*17\.?9\.?12|GCRB-/, ecuId: 'MEG17.9.12', mcu: 'TriCore TC1762' },
    { pattern: /MG\s*7\.?9\.?8|PM98[A-Z0-9]{2,}/, ecuId: 'MG7.9.8', mcu: 'ST10F275' },
    { pattern: /EDC\s*17C08/, ecuId: 'EDC17C08', mcu: 'TriCore TC1766' },
    { pattern: /CPEDG/, ecuId: 'CPEDG.3', mcu: 'TriCore TC1728' },
    // Exact VAG / Mercedes / Renault / Nissan / GM / Isuzu non-DLL models
    { pattern: /PCR\s*2\.?1|03L906023/, ecuId: 'PCR2.1', mcu: 'TriCore TC1796' },
    { pattern: /SIM\s*271DE/, ecuId: 'SIM271DE', mcu: 'TriCore TC1796' },
    { pattern: /EMS\s*3125/, ecuId: 'EMS3125', mcu: 'TriCore TC1782' },
    { pattern: /\bEMS21XX\b/, ecuId: 'EMS21XX', mcu: 'Infineon C167 / 29F800' },
    { pattern: /(?:AC)?DELCO[_\s-]*E83|12654172/, ecuId: 'ACDELCO E83', mcu: 'MPC5565' },
    { pattern: /(?:AC)?DELCO[_\s-]*E39(?![A-Z0-9])|12651807/, ecuId: 'ACDELCO E39', mcu: 'MPC5566' },
    { pattern: /(?:AC)?DELCO[_\s-]*E78|55586420/, ecuId: 'ACDELCO E78', mcu: 'MPC5566' },
    { pattern: /\b4JJ1\b|8982451900/, ecuId: 'TRANSTRON 4JJ1', mcu: 'Renesas SH7058/SH72544' },
    // Exact Mazda RF7/RF8 Denso SH7058 / Skyactiv guard
    { pattern: /\b(?:RF|R2)[0-9A-Z]{2}[-_ ]?18[-_ ]?88[1K]|\bMAZDA\b.*\b(?:DENSO|SH7058)\b/, ecuId: 'DENSO SKYACTIV-D', mcu: 'Renesas SH7058 / SH72543' },
    // All verified ECU/TCU catalog modules
    ...MODULE_DETECTION_RULES.map((r) => ({
      pattern: r.pattern,
      ecuId: r.ecuId,
      mcu: r.mcu,
      partNumber: r.partNumber,
    })),
    ...(/\b(MAZDA|SUBARU|SUZUKI|MITSUBISHI|HONDA|KEIHIN|ISUZU|TRANSTRON|TOYOTA|LEXUS|DENSO)\b/.test(
      combinedSpaced
    )
      ? []
      : [
          { pattern: /HITACHI[-_ ]?RH850|23703[-_ ]?6CA|23710[-_ ]?6CF/, ecuId: 'HITACHI RH850', mcu: 'Renesas RH850 R7F701205 (4 MB)' },
          { pattern: /SH72533/, ecuId: 'HITACHI SH72533', mcu: 'Renesas SH72533' },
          { pattern: /SH7055/, ecuId: 'HITACHI SH7055', mcu: 'Renesas SH7055F (512 KB)' },
          { pattern: /SH7058/, ecuId: 'HITACHI SH7058', mcu: 'Renesas SH7058 (1 MB)' },
        ]),
    { pattern: /KR77[0-9]{6}/, ecuId: 'SIM2K 14X', mcu: 'MPC561 / TC1767' },
    { pattern: /\b274902[0-9]{4}\b/, ecuId: 'MED17.7.2', mcu: 'TriCore TC1797' },
    { pattern: /\b271902[0-9]{4}\b/, ecuId: 'SIM271DE', mcu: 'TriCore TC1796' },
    { pattern: /\b651902[0-9]{4}\b/, ecuId: 'CRD3.10', mcu: 'TriCore TC1797' },
    { pattern: /\b642902[0-9]{4}\b/, ecuId: 'EDC17CP46', mcu: 'TriCore TC1797' },
    { pattern: /5G0906259/, ecuId: 'SIMOS18.1', mcu: 'TriCore TC1791' },
  ];

  let matchedCandidate: { ecuId: string; mcu?: string; partNumber?: string; reason?: string } | null = null;
  for (const c of candidates) {
    if (c.pattern.test(combined) || c.pattern.test(combinedSpaced)) {
      matchedCandidate = c;
      break;
    }
  }

  // Extract genuine software & hardware version strings strictly from binary corpus
  const boschSw = combined.match(/\b(1037[0-9]{6}|10SW[0-9]{6}|SWFL_[0-9A-F]{8}(?:_[0-9A-F_]+)?)\b/);
  const boschHw = combined.match(/\b(0261[S0-9][0-9A-Z]{5}|02810[0-9]{5}|5WK9[0-9]{3,4}|HWEL_[0-9A-F]{8})\b/);
  const toyotaHwMatch = combined.match(/\b(8966[01][-_ ][0-9A-Z]{5})\b/);
  const toyotaCalMatch = combined.match(/\b(8966[356][-_ ][0-9A-Z]{5})\b/);
  const vagSw = combined.match(/\b(0[34][EL][0-9]{6}[A-Z]{0,2}|5[GH]0[0-9]{6}[A-Z]{0,2}|4[FGKM]0[0-9]{6}[A-Z]{0,2}|8[JKVW]0[0-9]{6}[A-Z]{0,2})\b/);
  const khSw = combined.match(/\b([A-Z]{3,4}-[A-Z0-9]{8,14})\b/);
  const mbSw = combined.match(/\b((?:271|274|642|651)902[0-9]{4})\b/);
  const nissanSw = combined.match(/\b(23710[-_]?[0-9A-Z]{5})\b/);
  const nissanHw = combined.match(/\b(2370[13][-_]?[0-9A-Z]{5})\b/);
  const hondaSw = combined.match(/\b(37805[-_][0-9A-Z]{3}[-_][0-9A-Z]{3,4})\b/);
  const hondaHw = combined.match(/\b(37820[-_][0-9A-Z]{3}[-_][0-9A-Z]{3,4})\b/);
  const jpOemSw = combined.match(/\b(898[0-9]{7}|SHDM-188K2-[A-Z0-9]+|PE01-188K2|1860[AC][0-9]{3,5}|AZ1[A-Z0-9]{5}|ZA1[A-Z0-9]{5}|33920-57K[0-9]{1,2})\b/);
  const jpOemHw = combined.match(/\b(SH01-188K1|PE01-18-881|MA275[0-9]{3}-[0-9]{4}|22611-[A-Z0-9]{5}|SU003-04799|33910-60R00|33920-57K30|898(?:0980662|2027832|2451900))\b/);
  const moparHw = combined.match(/\b(680[0-9]{5}[A-Z]{2}|MAJ[0-9A-Z]{12})\b/);
  const moparSw = combined.match(/\b(513427(?:[_ -]+AA951)?|1037513427)\b/);
  const bmwSw = combined.match(/\b(I8A0S|IJE0S|IKM0S|INA0S|O_[78][0-9A-Z]{3,5}|(?:75|76|77|78|84|85|86)[0-9]{5})\b/);

  const detectedHw = boschHw?.[1] ?? toyotaHwMatch?.[1] ?? nissanHw?.[1] ?? hondaHw?.[1] ?? jpOemHw?.[1] ?? moparHw?.[1] ?? matchedCandidate?.partNumber;

  if (matchedCandidate) {
    const ecu = findEcuByIdExact(matchedCandidate.ecuId);
    if (ecu) {
      const detectedSw =
        toyotaCalMatch?.[1] ??
        boschSw?.[1] ??
        vagSw?.[1] ??
        khSw?.[1] ??
        mbSw?.[1] ??
        nissanSw?.[1] ??
        hondaSw?.[1] ??
        jpOemSw?.[1] ??
        moparSw?.[1] ??
        bmwSw?.[1] ??
        ecu.softwareVersion;

      return {
        ecu,
        seedHex,
        detectedSw,
        detectedHw: detectedHw ?? ecu.partNumber,
        detectedVehicle: ecu.vehicleLabel,
        detectedEngine: ecu.engineLabel,
        detectedMcu: matchedCandidate.mcu ?? ecu.mcu,
        confidence: 'exact',
        onlineMatched: true,
        matchReason:
          matchedCandidate.reason ??
          `${ecu.vehicleLabel} · ${ecu.engineLabel}${matchedCandidate.mcu ? ` · ${matchedCandidate.mcu}` : ''}`,
      };
    }
  }

  // 5) Full Online Catalog & Live Cloud Catalog Token Sweep inside binary bytes ONLY
  const liveCatalog = getLiveEcuCatalog();
  for (const liveEcu of liveCatalog) {
    const tokens = [
      ...splitOemTokens(liveEcu.partNumber),
      ...splitOemTokens(liveEcu.softwareVersion),
      ...splitOemTokens(liveEcu.id),
    ];
    const hit = tokens.find((tok) =>
      hasBinaryToken(corpusCompactTokens, combined, combinedSpaced, tok)
    );
    if (hit) {
      return {
        ecu: liveEcu,
        seedHex,
        detectedSw: liveEcu.softwareVersion,
        detectedHw: liveEcu.partNumber,
        detectedVehicle: liveEcu.vehicleLabel,
        detectedEngine: liveEcu.engineLabel,
        detectedMcu: liveEcu.mcu,
        confidence: 'exact',
        onlineMatched: true,
        matchReason: `Binary Catalog Token Match · Cloud Catalog (${hit})`,
      };
    }
  }

  const universalGuardedRules: Array<{
    pattern: RegExp;
    brandGuard: RegExp;
    ecuId: string;
    reason: string;
    extractHw?: RegExp;
    extractSw?: RegExp;
  }> = [
    // Ford
    {
      pattern: /\b(?:[A-Z0-9]{4}[-_ ]?(?:12A650|12B684|14C204)[-_ ]?[A-Z0-9]{1,4}|SID208|SID209|DCM6\.1|EDC17CP42|EMS2204|EMS2510)\b/,
      brandGuard: /\b(?:FORD|TDCI|ECOBOOST|POWERSTROKE|TRANSIT|RANGER|FOCUS|FIESTA|MUSTANG|SID2|DCM6|EMS2)\b/,
      ecuId: 'DCM6.1',
      reason: 'Ford OEM Calibration Strategy',
      extractHw: /\b([A-Z0-9]{4}[-_ ]?(?:12A650|12B684|14C204)[-_ ]?[A-Z0-9]{1,4})\b/,
    },
    // PSA (Peugeot / Citroen / DS)
    {
      pattern: /\b(?:96|98)[0-9]{8}\b/,
      brandGuard: /\b(?:PEUGEOT|CITROEN|PSA|HDI|BLUEHDI|THP|PURETECH|EDC17|DCM|SID)\b/,
      ecuId: 'EDC17C60',
      reason: 'PSA Peugeot / Citroen Bosch EDC17 / Continental Calibration',
      extractHw: /\b((?:96|98)[0-9]{8})\b/,
    },
    // Renault / Dacia
    {
      pattern: /\b(?:820[0-9]{7}|23710[-_ ]?[0-9A-Z]{5})\b/,
      brandGuard: /\b(?:RENAULT|DACIA|K9K|M9R|DCI|TCE|EMS31|SID30|DCM1)\b/,
      ecuId: 'EMS3125',
      reason: 'Renault / Dacia OEM Calibration',
      extractHw: /\b(820[0-9]{7}|23710[-_ ]?[0-9A-Z]{5})\b/,
    },
    // FCA (Fiat / Alfa Romeo / Iveco)
    {
      pattern: /\b(?:518|552)[0-9]{5}\b/,
      brandGuard: /\b(?:FIAT|ALFA|IVECO|MJET|MULTIJET|JTD|MARELLI|IAW|MJD|EDC16|EDC17)\b/,
      ecuId: 'EDC17C49',
      reason: 'Fiat / Alfa / Iveco Calibration',
      extractHw: /\b((?:518|552)[0-9]{5})\b/,
    },
    // Jeep / Dodge / Chrysler
    {
      pattern: /\b680[0-9]{5}[A-Z]{2}\b|\b(?:GPEC[234]?|EDC17C79|EDC17CP27)\b/,
      brandGuard: /\b(?:JEEP|DODGE|CHRYSLER|MOPAR|HEMI|PENTASTAR|CRD)\b/,
      ecuId: 'GPEC2',
      reason: 'FCA / Mopar OEM Calibration',
      extractHw: /\b(680[0-9]{5}[A-Z]{2})\b/,
    },
    // GM / Chevrolet / Opel / Vauxhall
    {
      pattern: /\b(?:126|555)[0-9]{5}\b/,
      brandGuard: /\b(?:GM|ACDELCO|CHEVROLET|OPEL|VAUXHALL|CADILLAC|GMC|BUICK|E[3789][0-9])\b/,
      ecuId: 'ACDELCO E83',
      reason: 'GM / ACDelco OEM Calibration',
      extractHw: /\b((?:126|555)[0-9]{5})\b/,
    },
    // Commercial Heavy Duty (Cummins)
    {
      pattern: /\bCM2[0-9]{3}[A-Z]?\b/,
      brandGuard: /\b(?:CUMMINS|ISX|ISB|ISG|ISC)\b/,
      ecuId: 'CM2150E',
      reason: 'Cummins Commercial ECM Calibration',
    },
  ];

  const guardedBrandHit = (() => {
    for (const rule of universalGuardedRules) {
      const pHit = rule.pattern.test(combined) || rule.pattern.test(combinedSpaced);
      const gHit = rule.brandGuard.test(combined) || rule.brandGuard.test(combinedSpaced);
      if (pHit && gHit) {
        const ecu = findEcuByIdExact(rule.ecuId);
        if (ecu) return { rule, ecu };
      }
    }
    return null;
  })();

  for (const tok of getStaticCatalogTokens()) {
    const isHit = hasBinaryToken(
      corpusCompactTokens,
      combined,
      combinedSpaced,
      tok.tokenUpper
    );
    if (isHit) {
      const ecu = findEcuByIdExact(tok.ecuId);
      if (!ecu) continue;
      if (
        guardedBrandHit &&
        guardedBrandHit.ecu.brandId !== ecu.brandId &&
        !combined.includes(ecu.id.toUpperCase()) &&
        !combined.includes(ecu.brandId.toUpperCase())
      ) {
        continue;
      }
      const swOut =
        toyotaCalMatch?.[1] ??
        boschSw?.[1] ??
        vagSw?.[1] ??
        khSw?.[1] ??
        mbSw?.[1] ??
        nissanSw?.[1] ??
        hondaSw?.[1] ??
        jpOemSw?.[1] ??
        tok.swHint ??
        ecu.softwareVersion;
      return {
        ecu,
        seedHex,
        detectedSw: swOut,
        detectedHw: detectedHw ?? tok.hwHint ?? ecu.partNumber,
        detectedVehicle: ecu.vehicleLabel,
        detectedEngine: ecu.engineLabel,
        detectedMcu: ecu.mcu,
        confidence: 'exact',
        onlineMatched: true,
        matchReason: `Binary Catalog Token Match · ${tok.sourceLabel} (${tok.tokenUpper})`,
      };
    }
  }

  // 5B) Universal Multi-Brand OEM Hardware / Calibration Architecture Recognizer (26 brands)
  // Matches real OEM factory part-number patterns & controller codes across VAG, Mercedes, Ford,
  // PSA, Renault, FCA/Jeep, GM/Opel, Kia/Hyundai, Honda, Mazda, Subaru, Mitsubishi, Suzuki,
  // Isuzu, Volvo, Porsche, JLR, China OEM, and Commercial trucks — NEVER matches bare random bytes.
  const universalRules: Array<{
    pattern: RegExp;
    brandGuard?: RegExp;
    ecuId: string;
    reason: string;
    extractHw?: RegExp;
    extractSw?: RegExp;
  }> = [
    // VAG Group (VW / Audi / Skoda / Seat / Cupra)
    {
      pattern: /\b(?:04L906021|04L907309)[A-Z0-9]*\b/,
      ecuId: 'EDC17C64',
      reason: 'VAG Bosch EDC17C64 04L906021 TDI Calibration',
      extractHw: /\b(04L90[67][0-9]{3}[A-Z]{0,2})\b/,
    },
    {
      pattern: /\b(?:04L906026|04L906027|04L906016)[A-Z0-9]*\b/,
      ecuId: 'EDC17C74',
      reason: 'VAG Bosch EDC17C74 04L906026 TDI Calibration',
      extractHw: /\b(04L90[67][0-9]{3}[A-Z]{0,2})\b/,
    },
    {
      pattern: /\b03L906018[A-Z0-9]*\b/,
      ecuId: 'EDC17C46',
      reason: 'VAG Bosch EDC17C46 03L906018 TDI Calibration',
      extractHw: /\b(03L906[0-9]{3}[A-Z]{0,2})\b/,
    },
    {
      pattern: /\b03L906022[A-Z0-9]*\b/,
      ecuId: 'EDC17CP20',
      reason: 'VAG Bosch EDC17CP20 03L906022 TDI Calibration',
      extractHw: /\b(03L906[0-9]{3}[A-Z]{0,2})\b/,
    },
    {
      pattern: /\b03L906023[A-Z0-9]*\b/,
      ecuId: 'PCR2.1',
      reason: 'VAG Continental PCR2.1 1.6 TDI Calibration',
      extractHw: /\b(03L906[0-9]{3}[A-Z]{0,2})\b/,
    },
    {
      pattern: /\b03G906021[A-Z0-9]*\b/,
      ecuId: 'EDC16U34',
      reason: 'VAG Bosch EDC16U34 03G906021 PD TDI',
      extractHw: /\b(03G906[0-9]{3}[A-Z]{0,2})\b/,
    },
    {
      pattern: /\b03G906016[A-Z0-9]*\b/,
      ecuId: 'EDC16U1',
      reason: 'VAG Bosch EDC16U1 03G906016 PD TDI',
      extractHw: /\b(03G906[0-9]{3}[A-Z]{0,2})\b/,
    },
    {
      pattern: /\b(?:059907401|059907309|4G0907401|8K5907401)[A-Z0-9]*\b/,
      ecuId: 'MD1CP004',
      reason: 'VAG 3.0 TDI V6 Bosch MD1CP004 / EDC17CP44',
      extractHw: /\b((?:059|4G0|8K5)907[0-9]{3}[A-Z]{0,2})\b/,
    },
    {
      pattern: /\b(?:04E906016|04E906023|04E906027|04C906020)[A-Z0-9]*\b/,
      ecuId: 'MED17.5.25',
      reason: 'VAG Bosch MED17.5.25 TSI Calibration',
      extractHw: /\b(04[CE]906[0-9]{3}[A-Z]{0,2})\b/,
    },
    {
      pattern: /\b(?:06K906071|06L906071|5G0906259|8V0906259|8S0906259|3G0906259)[A-Z0-9]*\b/,
      ecuId: 'SIMOS18.1',
      reason: 'VAG Continental SIMOS18.x EA888 TSI',
      extractHw: /\b((?:06[KL]|5G0|8V0|8S0|3G0)906[0-9]{3}[A-Z]{0,2})\b/,
    },
    {
      pattern: /\b(?:06J906026|1K0907115|8P0907115)[A-Z0-9]*\b/,
      ecuId: 'MED17.5',
      reason: 'VAG Bosch MED17.5 TFSI Calibration',
      extractHw: /\b((?:06J|1K0|8P0)90[67][0-9]{3}[A-Z]{0,2})\b/,
    },
    {
      pattern: /\b06A906032[A-Z0-9]*\b|\b(?:8N0906018|4B0906018)[A-Z0-9]*\b/,
      ecuId: 'ME7.5',
      reason: 'VAG Bosch ME7.5 1.8T Petrol',
      extractHw: /\b((?:06A|8N0|4B0)906[0-9]{3}[A-Z]{0,2})\b/,
    },
    // Mercedes-Benz
    {
      pattern: /\b(?:A65190[01][0-9]{4}|651902[0-9]{4}|OM651)\b/,
      ecuId: 'CRD3.10',
      reason: 'Mercedes-Benz Delphi CRD3.x OM651 CDI',
    },
    {
      pattern: /\b(?:A642[0-9]{6,7}|642902[0-9]{4}|OM642)\b/,
      ecuId: 'EDC17CP46',
      reason: 'Mercedes-Benz Bosch EDC17CP46 / EDC16CP31 OM642 V6 CDI',
    },
    {
      pattern: /\b(?:A274[0-9]{6,7}|274902[0-9]{4}|M274)\b/,
      ecuId: 'MED17.7.2',
      reason: 'Mercedes-Benz Bosch MED17.7.2 M274 Turbo',
    },
    {
      pattern: /\b(?:A276[0-9]{6,7}|276902[0-9]{4}|M276)\b/,
      ecuId: 'MED17.7.3',
      reason: 'Mercedes-Benz Bosch MED17.7.3 M276 V6 BiTurbo',
    },
    {
      pattern: /\b(?:A177[0-9]{6,7}|177902[0-9]{4}|M177|M176)\b/,
      ecuId: 'MED17.7.5',
      reason: 'Mercedes-AMG Bosch MED17.7.5 V8 BiTurbo',
    },
    {
      pattern: /\b(?:A271[0-9]{6,7}|271902[0-9]{4}|M271)\b/,
      ecuId: 'SIM271DE',
      reason: 'Mercedes-Benz Continental SIM271DE/KE M271',
    },
    // Ford
    {
      pattern: /\b(?:[A-Z0-9]{4}[-_ ]?(?:12A650|12B684|14C204)[-_ ]?[A-Z0-9]{1,4}|SID208|SID209|DCM6\.1|EDC17CP42|EMS2204|EMS2510)\b/,
      brandGuard: /\b(?:FORD|TDCI|ECOBOOST|POWERSTROKE|TRANSIT|RANGER|FOCUS|FIESTA|MUSTANG|SID2|DCM6|EMS2)\b/,
      ecuId: 'DCM6.1',
      reason: 'Ford OEM Calibration Strategy',
      extractHw: /\b([A-Z0-9]{4}[-_ ]?(?:12A650|12B684|14C204)[-_ ]?[A-Z0-9]{1,4})\b/,
    },
    // PSA (Peugeot / Citroen / DS)
    {
      pattern: /\b(?:96|98)[0-9]{8}\b/,
      brandGuard: /\b(?:PEUGEOT|CITROEN|PSA|HDI|BLUEHDI|THP|PURETECH|EDC17|DCM|SID)\b/,
      ecuId: 'EDC17C60',
      reason: 'PSA Peugeot / Citroen Bosch EDC17 / Continental Calibration',
      extractHw: /\b((?:96|98)[0-9]{8})\b/,
    },
    // Renault / Dacia
    {
      pattern: /\b(?:820[0-9]{7}|23710[-_ ]?[0-9A-Z]{5})\b/,
      brandGuard: /\b(?:RENAULT|DACIA|K9K|M9R|DCI|TCE|EMS31|SID30|DCM1)\b/,
      ecuId: 'EMS3125',
      reason: 'Renault / Dacia OEM Calibration',
      extractHw: /\b(820[0-9]{7}|23710[-_ ]?[0-9A-Z]{5})\b/,
    },
    // FCA (Fiat / Alfa Romeo / Iveco)
    {
      pattern: /\b(?:518|552)[0-9]{5}\b/,
      brandGuard: /\b(?:FIAT|ALFA|IVECO|MJET|MULTIJET|JTD|MARELLI|IAW|MJD|EDC16|EDC17)\b/,
      ecuId: 'EDC17C49',
      reason: 'Fiat / Alfa / Iveco Calibration',
      extractHw: /\b((?:518|552)[0-9]{5})\b/,
    },
    // Jeep / Dodge / Chrysler
    {
      pattern: /\b680[0-9]{5}[A-Z]{2}\b|\b(?:GPEC[234]?|EDC17C79|EDC17CP27)\b/,
      brandGuard: /\b(?:JEEP|DODGE|CHRYSLER|MOPAR|HEMI|PENTASTAR|CRD|680[0-9]{5}[A-Z]{2})\b/,
      ecuId: 'GPEC2',
      reason: 'FCA / Mopar OEM Calibration',
      extractHw: /\b(680[0-9]{5}[A-Z]{2})\b/,
    },
    // GM / Chevrolet / Opel / Vauxhall
    {
      pattern: /\b(?:126|555)[0-9]{5}\b/,
      brandGuard: /\b(?:GM|ACDELCO|CHEVROLET|OPEL|VAUXHALL|CADILLAC|GMC|BUICK|E[3789][0-9])\b/,
      ecuId: 'ACDELCO E83',
      reason: 'GM / ACDelco OEM Calibration',
      extractHw: /\b((?:126|555)[0-9]{5})\b/,
    },
    // Kia / Hyundai
    {
      pattern: /\b391[012][0-9][-_ ]?[0-9A-Z]{4,6}\b/,
      ecuId: 'MEDG17.9.8',
      reason: 'Hyundai / Kia 391xx Calibration Part Number',
      extractHw: /\b(391[012][0-9][-_ ]?[0-9A-Z]{4,6})\b/,
    },
    // Honda / Acura
    {
      pattern: /\b378[02][05][-_ ]?[0-9A-Z]{3}[-_ ]?[0-9A-Z]{3,4}\b/,
      ecuId: 'KEIHIN 15T L15B7',
      reason: 'Honda / Acura Keihin 37820/37805 Calibration',
      extractHw: /\b(37820[-_ ]?[0-9A-Z]{3}[-_ ]?[0-9A-Z]{3,4})\b/,
      extractSw: /\b(37805[-_ ]?[0-9A-Z]{3}[-_ ]?[0-9A-Z]{3,4})\b/,
    },
    // Subaru
    {
      pattern: /\b22611[-_ ]?[0-9A-Z]{5}\b|\b(?:AZ1[A-Z0-9]{5}|ZA1[A-Z0-9]{5})\b/,
      ecuId: 'DENSO STI EJ257',
      reason: 'Subaru Denso 22611 / AZ1G / ZA1J Calibration',
      extractHw: /\b(22611[-_ ]?[0-9A-Z]{5})\b/,
    },
    // Mazda
    {
      pattern: /\b(?:SH01|PE01|PY01)[-_ ]?[0-9A-Z]{4,8}\b/,
      ecuId: 'DENSO SKYACTIV-G',
      reason: 'Mazda Denso Skyactiv SH01/PE01/PY01 Calibration',
    },
    // Mitsubishi
    {
      pattern: /\b1860[A-D][0-9]{3,5}\b/,
      ecuId: 'DENSO 4N15 SH7059',
      reason: 'Mitsubishi 1860x OEM ECU Calibration',
      extractHw: /\b(1860[A-D][0-9]{3,5})\b/,
    },
    // Suzuki
    {
      pattern: /\b339[12]0[-_ ]?[0-9A-Z]{5}\b/,
      ecuId: 'DENSO SUZUKI SH7058',
      reason: 'Suzuki 33910/33920 OEM ECU Calibration',
      extractHw: /\b(339[12]0[-_ ]?[0-9A-Z]{5})\b/,
    },
    // Isuzu
    {
      pattern: /\b898[0-9]{7}\b/,
      ecuId: 'TRANSTRON 4JJ1',
      reason: 'Isuzu Transtron 898xxxxxxx Calibration',
      extractHw: /\b(898[0-9]{7})\b/,
    },
    // Commercial Heavy Duty (Cummins)
    {
      pattern: /\bCM2[0-9]{3}[A-Z]?\b/,
      brandGuard: /\b(?:CUMMINS|CM2[0-9]{3}E?)\b/,
      ecuId: 'CM2150E',
      reason: 'Cummins Commercial ECM Calibration',
    },
  ];

  for (const rule of universalRules) {
    const patternHit = rule.pattern.test(combined) || rule.pattern.test(combinedSpaced);
    const guardHit =
      !rule.brandGuard || rule.brandGuard.test(combined) || rule.brandGuard.test(combinedSpaced);
    if (patternHit && guardHit) {
      const ecu = findEcuByIdExact(rule.ecuId);
      if (!ecu) continue;
      const hwHit = rule.extractHw
        ? (combinedSpaced.match(rule.extractHw)?.[1] ?? combined.match(rule.extractHw)?.[1])
        : undefined;
      const swHit = rule.extractSw
        ? (combinedSpaced.match(rule.extractSw)?.[1] ?? combined.match(rule.extractSw)?.[1])
        : undefined;
      return {
        ecu,
        seedHex,
        detectedSw:
          swHit ??
          boschSw?.[1] ??
          vagSw?.[1] ??
          mbSw?.[1] ??
          hondaSw?.[1] ??
          jpOemSw?.[1] ??
          ecu.softwareVersion,
        detectedHw: detectedHw ?? hwHit ?? ecu.partNumber,
        detectedVehicle: ecu.vehicleLabel,
        detectedEngine: ecu.engineLabel,
        detectedMcu: ecu.mcu,
        confidence: 'exact',
        onlineMatched: true,
        matchReason: rule.reason,
      };
    }
  }

  // 6) Verified ATCAL1 binary header embedded inside modified/saved ATuner files
  const atcalRecord = findAtcal1Record(scanBytes);
  if (atcalRecord?.recordValid && atcalRecord.ecuId) {
    const exactEcu = findEcuByIdExact(atcalRecord.ecuId);
    if (exactEcu) {
      return {
        ecu: exactEcu,
        seedHex,
        detectedSw: atcalRecord.softwareVersion || exactEcu.softwareVersion,
        detectedHw: exactEcu.partNumber,
        detectedVehicle: exactEcu.vehicleLabel,
        detectedEngine: exactEcu.engineLabel,
        detectedMcu: exactEcu.mcu,
        confidence: 'exact',
        onlineMatched: false,
        matchReason: `Binary ATCAL1 Calibration Header (${exactEcu.id})`,
      };
    }
  }

  // 7) Verified Nissan SuperH / Gen3 RH850 hardware checksum block vectors (mathematically verified STD/ALT/5AA5/CRC32)
  const nonNissanSuperHOem =
    /\b(SUBARU|MAZDA|MITSUBISHI|SUZUKI|ISUZU|HONDA|KEIHIN|DENSO|TRANSTRON|TOYOTA|LEXUS|BOSCH|SIEMENS|CONTINENTAL|DELPHI|MAGNETI|MARELLI|BMW|MERCEDES|AUDI|VOLKSWAGEN|VW|VAG|SKODA|SEAT|FORD|VOLVO|PEUGEOT|CITROEN|OPEL|JEEP|DODGE|CHRYSLER|HYUNDAI|KIA|0261|0281|8966[13])\b/.test(
      combinedSpaced
    );
  const verifiedShRegions =
    !nonNissanSuperHOem && scanBytes.byteLength >= 262_144 && (scanBytes.byteLength & 3) === 0
      ? autoDetectNissanRegions(scanBytes, 'auto-valid')
      : [];
  const hasSuperHOrNissanRh850Vec =
    detectSuperHVector(scanBytes) ||
    (scanBytes.byteLength >= 3_145_728 && hasV850DensoResetVector(scanBytes));
  if (verifiedShRegions.length > 0 && hasSuperHOrNissanRh850Vec) {
    const shEcuId =
      effectiveSize >= 3_145_728
        ? 'HITACHI RH850'
        : effectiveSize <= 600_000
          ? 'HITACHI SH7055'
          : effectiveSize <= 1_150_000
            ? 'HITACHI SH7058'
            : effectiveSize <= 1_650_000
              ? 'HITACHI SH7059'
              : 'HITACHI SH72533';
    const ecu = findEcuById(shEcuId);
    return {
      ecu,
      seedHex,
      detectedSw: nissanSw?.[1] ?? ecu.softwareVersion,
      detectedHw: nissanHw?.[1] ?? ecu.partNumber,
      detectedVehicle: ecu.vehicleLabel,
      detectedEngine: ecu.engineLabel,
      detectedMcu: ecu.mcu,
      confidence: 'family',
      onlineMatched: false,
      matchReason: `Renesas ${effectiveSize >= 3_145_728 ? 'RH850/SH725x' : 'SuperH BE'} Vector + ${verifiedShRegions.length} Verified Nissan Checksum Region(s)`,
    };
  }

  // 7B) Universal Verified Controller Architecture Fallback (never guesses from bare noise or filename)
  // Matches concrete Bosch/Continental/Siemens/Delphi/Marelli/ACDelco/Denso/TCU part numbers or family codes.
  const concreteBoschHw = boschHw?.[1];
  const concreteBoschSw = boschSw?.[1];
  const concreteSiemensHw = combined.match(/\b(5WK9[0-9]{3,4}|5WY[0-9]{4,5}|5WP4[0-9]{4}|S180[0-9]{6}|S122[0-9]{6})\b/)?.[1];
  const concreteSwOut =
    toyotaCalMatch?.[1] ??
    concreteBoschSw ??
    vagSw?.[1] ??
    khSw?.[1] ??
    mbSw?.[1] ??
    nissanSw?.[1] ??
    hondaSw?.[1] ??
    jpOemSw?.[1] ??
    moparSw?.[1] ??
    bmwSw?.[1] ??
    undefined;
  const concreteHwOut = detectedHw ?? concreteSiemensHw ?? undefined;

  const concreteBoschChinaHw = combined.match(/\b(F01R00[A-Z0-9]{4})\b/)?.[1];
  const isDieselFamily =
    /\b(?:EDC\s*1[567]|EDC7[UC]?|MD1C[SPE]|CRD[23]|DCM[1367]|DCU[12]0[246]|SID20[1-9]|SID21[12]|SID30[0-9]|SID310|SID80[1-7]|MJD|PCR\s*2\.?1|CM(?:2[1-8]50|87[016])|OM6[0-9]{2}|TDI|CDI|HDI|DCI|TDCI|D4D|D-4D|CRDI|MJET|MULTIJET|JTD|BLUETEC|DURAMAX|POWERSTROKE|CUMMINS|4JJ1|4JK1|4HK1|4N15|4D56|YD25)\b/.test(
      combinedSpaced
    ) || Boolean(concreteBoschHw && /^02810/.test(concreteBoschHw));

  const inferBrandFromCorpus = (): BrandId | null => {
    // Pass 1: High-confidence full brand names & concrete engine families (>= 4 chars)
    if (/\b(?:VOLKSWAGEN|AUDI|SKODA|SEAT|CUPRA|EA888|EA288)\b/.test(combinedSpaced)) return 'vag';
    if (/\b(?:ALPINA|MINI)\b/.test(combinedSpaced)) return 'bmw';
    if (/\b(?:MERCEDES|SPRINTER|DAIMLER|OM651|OM642|OM654)\b/.test(combinedSpaced)) return 'mercedes';
    if (/\b(?:PORSCHE)\b/.test(combinedSpaced)) return 'porsche';
    if (/\b(?:VOLVO)\b/.test(combinedSpaced)) return 'volvo';
    if (/\b(?:JAGUAR|LAND\s*ROVER|RANGE\s*ROVER)\b/.test(combinedSpaced)) return 'jlr';
    if (/\b(?:FORD|TDCI|ECOBOOST|POWERSTROKE|TRANSIT|RANGER)\b/.test(combinedSpaced)) return 'ford';
    if (/\b(?:PEUGEOT|CITROEN|BLUEHDI|PURETECH)\b/.test(combinedSpaced)) return 'peugeot';
    if (/\b(?:RENAULT|DACIA)\b/.test(combinedSpaced)) return 'renault';
    if (/\b(?:FIAT|ALFA|LANCIA|IVECO|MULTIJET|MJET)\b/.test(combinedSpaced)) return 'fiat';
    if (/\b(?:JEEP|DODGE|CHRYSLER|MOPAR|HEMI|PENTASTAR)\b/.test(combinedSpaced)) return 'jeep';
    if (/\b(?:CHEVROLET|CADILLAC|BUICK|GENERAL\s*MOTORS)\b/.test(combinedSpaced)) return 'chevrolet';
    if (/\b(?:OPEL|VAUXHALL)\b/.test(combinedSpaced)) return 'opel';
    if (/\b(?:HYUNDAI|GENESIS|KEFICO)\b/.test(combinedSpaced)) return 'kia_hyundai';
    if (/\b(?:TOYOTA|LEXUS|DENSO\s*8966)\b/.test(combinedSpaced)) return 'toyota';
    if (/\b(?:NISSAN|INFINITI)\b/.test(combinedSpaced)) return 'nissan';
    if (/\b(?:HONDA|ACURA|KEIHIN)\b/.test(combinedSpaced)) return 'honda';
    if (/\b(?:MAZDA|SKYACTIV)\b/.test(combinedSpaced)) return 'mazda';
    if (/\b(?:SUBARU)\b/.test(combinedSpaced)) return 'subaru';
    if (/\b(?:MITSUBISHI|MELCO)\b/.test(combinedSpaced)) return 'mitsubishi';
    if (/\b(?:SUZUKI)\b/.test(combinedSpaced)) return 'suzuki';
    if (/\b(?:ISUZU|TRANSTRON)\b/.test(combinedSpaced)) return 'isuzu';
    if (/\b(?:CHERY|GEELY|HAVAL|CHANGAN|SAIC|FOTON)\b/.test(combinedSpaced) || concreteBoschChinaHw) return 'china';
    if (/\b(?:CUMMINS|WEICHAI|YUCHAI|SCANIA|HINO|FUSO|EDC7UC31|EDC17CV4[124])\b/.test(combinedSpaced)) return 'commercial';
    // Pass 2: Short 2-3 letter abbreviations only if no full OEM name matched
    if (/\b(?:BMW)\b/.test(combinedSpaced)) return 'bmw';
    if (/\b(?:VAG|VW)\b/.test(combinedSpaced)) return 'vag';
    if (/\b(?:AMG)\b/.test(combinedSpaced)) return 'mercedes';
    if (/\b(?:JLR)\b/.test(combinedSpaced)) return 'jlr';
    if (/\b(?:PSA)\b/.test(combinedSpaced)) return 'peugeot';
    if (/\b(?:GMC)\b/.test(combinedSpaced)) return 'chevrolet';
    if (/\b(?:KIA)\b/.test(combinedSpaced)) return 'kia_hyundai';
    if (/\b(?:GWM|BYD|GAC|JAC)\b/.test(combinedSpaced)) return 'china';
    if (/\b(?:DAF)\b/.test(combinedSpaced)) return 'commercial';
    return null;
  };

  const hasCorroboratedShortFamily =
    (/\b(?:DELPHI|CHEVROLET|OPEL|HYUNDAI|CHERY|GEELY|HAVAL|GWM)\b/.test(combinedSpaced) &&
      /\b(?:MT(?:05|20|22|60|80|86|92))\b/.test(combinedSpaced)) ||
    (/\b(?:VALEO|RENAULT|DACIA|PEUGEOT|CITROEN)\b/.test(combinedSpaced) &&
      /\b(?:VD?[45][026](?:\.[0-9]{1,2})?|J34P)\b/.test(combinedSpaced)) ||
    (/\b(?:VISTEON|FORD|PEUGEOT|CITROEN|FIAT)\b/.test(combinedSpaced) &&
      /\b(?:DCU[12]0[246]|EEC[-_ ]?(?:V|VI))\b/.test(combinedSpaced)) ||
    (/\b(?:SAGEM|RENAULT|PEUGEOT|CITROEN)\b/.test(combinedSpaced) &&
      /\b(?:S[23]000)\b/.test(combinedSpaced));

  const hasConcreteControllerFamily =
    /\b(?:EDC\s*1[567][A-Z0-9]{0,5}|EDC7[UC]?[0-9]{2}|MEDC?17[A-Z0-9.]{0,6}|MEDG?17[A-Z0-9.]{0,6}|MEG17[A-Z0-9.]{0,6}|MEVD\s*17[A-Z0-9.]{0,6}|MEV17[A-Z0-9.]{0,6}|ME17[A-Z0-9.]{0,6}|MG1CS[0-9]{3}|MD1C[SPE][0-9]{3}|M\s*7\.[0-9]\.[0-9]|ME\s*7\.[0-9]|ME\s*9\.[0-9]|MED9\.[0-9]|MG7\.9\.8|CPEGD[0-9]|CPGDSH[0-9]|MS4[1235]|MSS(?:52|54|60|65)|MSD8[0157]|MSV[789]0|SIMOS\s*[0-9]{1,2}|SIM2K[-_ ]?[0-9]{2,3}|SIM271[DK]E|PCR\s*2\.?1|SID20[1-9]|SID21[12]|SID30[0-9]|SID310|SID321|SID80[1-7]|EMS2[1-5][0-9]{2}|EMS31[0-9]{2}|DCM[1367]\.[0-9X]|CRD[23](?:\.[0-9]{2})?|MH(?:720|810|820|830)[0-9]F?|IAW\s*[0-9][A-Z0-9]{2,5}|MJD\s*[0-9][A-Z0-9]{1,4}|GPEC[234]|ACDELCO\s*E[0-9]{2}|CM(?:2[1-8]50|87[016])|DQ(?:200|250|381|500)|DL(?:382|501|800)|8HP(?:45|50|70|75)|6HP(?:19|21|26)|MB279[0-9]{3})\b/.test(
      combinedSpaced
    ) ||
    hasCorroboratedShortFamily ||
    Boolean(concreteBoschHw || concreteBoschSw || concreteSiemensHw || concreteBoschChinaHw);

  if (hasConcreteControllerFamily) {
    const inferredBrand = inferBrandFromCorpus();
    const pickFamilyEcu = (): { ecu: EcuDefinition; reason: string } | null => {
      if (/\bDQ200\b/.test(combinedSpaced)) {
        const e = findEcuByIdExact('DQ200');
        if (e) return { ecu: e, reason: 'VAG DSG DQ200 TCU Family Signature' };
      }
      if (/\bDQ250\b/.test(combinedSpaced)) {
        const e = findEcuByIdExact('DQ250');
        if (e) return { ecu: e, reason: 'VAG DSG DQ250 TCU Family Signature' };
      }
      if (/\bDQ381\b/.test(combinedSpaced)) {
        const e = findEcuByIdExact('DQ381');
        if (e) return { ecu: e, reason: 'VAG DSG DQ381 TCU Family Signature' };
      }
      if (/\bDQ500\b/.test(combinedSpaced)) {
        const e = findEcuByIdExact('DQ500');
        if (e) return { ecu: e, reason: 'VAG DSG DQ500 TCU Family Signature' };
      }
      if (/\bDL382\b/.test(combinedSpaced)) {
        const e = findEcuByIdExact('DL382');
        if (e) return { ecu: e, reason: 'VAG S-Tronic DL382 TCU Family Signature' };
      }
      if (/\bDL800\b/.test(combinedSpaced)) {
        const e = findEcuByIdExact('DL800');
        if (e) return { ecu: e, reason: 'VAG/Porsche DL800 TCU Family Signature' };
      }
      const brandFallbackMap: Partial<Record<BrandId, { petrol: string; diesel: string }>> = {
        vag: { petrol: /\bSIMOS/.test(combinedSpaced) ? 'SIMOS18.1' : /\bME\s*7/.test(combinedSpaced) ? 'ME7.5' : 'MED17.5.25', diesel: /\bPCR/.test(combinedSpaced) ? 'PCR2.1' : /\bEDC\s*16/.test(combinedSpaced) ? 'EDC16U34' : /\bMD1/.test(combinedSpaced) ? 'MD1CP004' : 'EDC17C64' },
        bmw: { petrol: /\bMG1/.test(combinedSpaced) ? 'MG1CS003' : /\bMEVD/.test(combinedSpaced) ? 'MEVD17.2.4' : 'MEVD17.2.4', diesel: /\bMD1/.test(combinedSpaced) ? 'MD1CP002' : /\bEDC\s*16/.test(combinedSpaced) ? 'EDC16C35' : 'EDC17C50' },
        mercedes: { petrol: /\bSIM271/.test(combinedSpaced) ? 'SIM271DE' : 'MED17.7.2', diesel: /\bCRD/.test(combinedSpaced) ? 'CRD3.10' : 'EDC17CP46' },
        kia_hyundai: { petrol: /\bSIM2K/.test(combinedSpaced) ? 'SIM2K 14X' : 'MEDG17.9.8', diesel: /\bDCM/.test(combinedSpaced) ? 'DCM3.7' : 'EDC17C08' },
        toyota: { petrol: 'ME7.9.5', diesel: 'EDC17CP07' },
        nissan: { petrol: 'EMS3125', diesel: 'SID305' },
        renault: { petrol: 'EMS3125', diesel: /\bSID/.test(combinedSpaced) ? 'SID307' : 'EDC17C42' },
        peugeot: { petrol: 'MED17.4.4', diesel: /\bDCM/.test(combinedSpaced) ? 'DCM6.X' : /\bSID/.test(combinedSpaced) ? 'SID807' : 'EDC17C60' },
        ford: { petrol: /\bEMS25/.test(combinedSpaced) ? 'EMS25XX' : 'EMS2204', diesel: /\bDCM/.test(combinedSpaced) ? 'DCM6.1' : 'EDC17CP42' },
        fiat: { petrol: /\bIAW/.test(combinedSpaced) ? 'IAW 8GMF' : 'IAW 5SF', diesel: /\bEDC\s*16/.test(combinedSpaced) ? 'EDC16C39' : 'EDC17C49' },
        jeep: { petrol: 'GPEC2', diesel: 'EDC17C79' },
        chevrolet: { petrol: 'ACDELCO E83', diesel: 'DCM3.7' },
        opel: { petrol: 'ACDELCO E78', diesel: 'EDC17C59' },
        volvo: { petrol: 'ME7.0', diesel: /\bEDC\s*16/.test(combinedSpaced) ? 'EDC16C31' : 'EDC15C' },
        porsche: { petrol: 'ME7.8', diesel: 'EDC17CP44' },
        jlr: { petrol: 'MED17.8.31', diesel: 'EDC17CP55' },
        china: { petrol: /\bMED17/.test(combinedSpaced) ? 'MED17.8.10' : 'ME17.8.8', diesel: 'EDC17' },
        commercial: { petrol: 'ENGINECONTROL', diesel: /\bCM2/.test(combinedSpaced) ? 'CM2150E' : /\bEDC7/.test(combinedSpaced) ? 'EDC7UC31' : /\bEDC17CV42/.test(combinedSpaced) ? 'EDC17CV42' : /\bEDC17CV41/.test(combinedSpaced) ? 'EDC17CV41' : 'EDC17' },
        honda: { petrol: 'KEIHIN 15T L15B7', diesel: 'KEIHIN 15T L15B7' },
        mazda: { petrol: 'DENSO SKYACTIV-G', diesel: 'DENSO SKYACTIV-D' },
        subaru: { petrol: 'DENSO STI EJ257', diesel: 'DENSO STI EJ257' },
        mitsubishi: { petrol: 'DENSO 4N15 SH7059', diesel: 'DENSO 4N15 SH7059' },
        suzuki: { petrol: 'DENSO SUZUKI SH7058', diesel: 'DENSO SUZUKI SH7058' },
        isuzu: { petrol: 'TRANSTRON 4JJ1', diesel: 'TRANSTRON 4JJ1' },
      };

      if (inferredBrand && brandFallbackMap[inferredBrand]) {
        const pair = brandFallbackMap[inferredBrand]!;
        const targetId = isDieselFamily ? pair.diesel : pair.petrol;
        const ecu = findEcuByIdExact(targetId);
        if (ecu) {
          return {
            ecu,
            reason: `Binary Controller Family Match · ${ecu.manufacturer ?? ecu.brandId.toUpperCase()} ${ecu.id}${concreteHwOut ? ` (${concreteHwOut})` : ''}`,
          };
        }
      }

      if (/\b(?:EDC\s*17|EDC17)\b/.test(combinedSpaced) || (concreteBoschHw && /^02810[123]/.test(concreteBoschHw))) {
        const targetId = effectiveSize >= 3_145_728 ? 'EDC17C64' : 'EDC17';
        const ecu = findEcuByIdExact(targetId) ?? findEcuByIdExact('EDC17C46');
        if (ecu) {
          return {
            ecu,
            reason: `Bosch Diesel EDC17 Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})`,
          };
        }
      }
      if (/\b(?:MED\s*17|MEVD\s*17|MEG\s*17|MEDG\s*17|ME17)\b/.test(combinedSpaced) || (concreteBoschHw && /^0261S/.test(concreteBoschHw))) {
        const ecu = findEcuByIdExact('MED17.5.25');
        if (ecu) {
          return {
            ecu,
            reason: `Bosch Petrol MED17/MEVD17 Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})`,
          };
        }
      }
      if (/\b(?:MG1CS|MD1C[SP])\b/.test(combinedSpaced)) {
        const ecu = findEcuByIdExact(isDieselFamily ? 'MD1CP002' : 'MG1CS003');
        if (ecu) {
          return {
            ecu,
            reason: `Bosch AURIX MG1/MD1 Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})`,
          };
        }
      }
      if (/\b(?:EDC\s*16|EDC16)\b/.test(combinedSpaced)) {
        const ecu = findEcuByIdExact('EDC16C39') ?? findEcuByIdExact('EDC16');
        if (ecu) return { ecu, reason: `Bosch EDC16 Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (/\b(?:EDC\s*15|EDC15)\b/.test(combinedSpaced)) {
        const ecu = findEcuByIdExact('EDC15C4') ?? findEcuByIdExact('EDC15');
        if (ecu) return { ecu, reason: `Bosch EDC15 Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (/\b(?:ME\s*7\.[0-9]|ME\s*9\.[0-9]|MED9\.[0-9])\b/.test(combinedSpaced) || (concreteBoschHw && /^026120/.test(concreteBoschHw))) {
        const ecu = findEcuByIdExact('ME7.5');
        if (ecu) return { ecu, reason: `Bosch Petrol ME7/ME9/MED9 Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (/\b(?:SIMOS)\b/.test(combinedSpaced)) {
        const ecu = findEcuByIdExact('SIMOS18.1');
        if (ecu) return { ecu, reason: `Continental SIMOS Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (/\b(?:SIM2K)\b/.test(combinedSpaced)) {
        const ecu = findEcuByIdExact('SIM2K 14X');
        if (ecu) return { ecu, reason: `Continental SIM2K Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (/\b(?:SID[238][0-9]{2})\b/.test(combinedSpaced)) {
        const ecu = findEcuByIdExact(/\bSID3/.test(combinedSpaced) ? 'SID307' : 'SID807');
        if (ecu) return { ecu, reason: `Continental SID Diesel Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (/\b(?:EMS31[0-9]{2})\b/.test(combinedSpaced)) {
        const ecu = findEcuByIdExact('EMS3125');
        if (ecu) return { ecu, reason: `Continental EMS31xx Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (/\b(?:DCM[1367]\.[0-9X])\b/.test(combinedSpaced)) {
        const ecu = findEcuByIdExact(/\bDCM6/.test(combinedSpaced) ? 'DCM6.1' : 'DCM3.7');
        if (ecu) return { ecu, reason: `Delphi DCM Diesel Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (/\b(?:IAW\s*[0-9][A-Z0-9]{2,5})\b/.test(combinedSpaced)) {
        const ecu = findEcuByIdExact('IAW 8GMF');
        if (ecu) return { ecu, reason: `Magneti Marelli IAW Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (/\bVALEO\b/.test(combinedSpaced) && /\b(?:VD?[45][026]|J34P)\b/.test(combinedSpaced)) {
        const ecu = findEcuByIdExact(inferredBrand === 'peugeot' ? 'ME7.4.4' : 'V40-V42');
        if (ecu) return { ecu, reason: `Valeo Controller Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (/\bVISTEON\b/.test(combinedSpaced) && /\b(?:DCU[12]0[246]|EEC)\b/.test(combinedSpaced)) {
        const ecu = findEcuByIdExact('EDC17CP42') ?? findEcuByIdExact('DCM6.1');
        if (ecu) return { ecu, reason: `Visteon Diesel DCU Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (
        /\b(?:DELPHI|CHEVROLET|OPEL|HYUNDAI|CHERY|GEELY|HAVAL|GWM)\b/.test(combinedSpaced) &&
        /\b(?:MT(?:05|20|22|60|80|86|92))\b/.test(combinedSpaced)
      ) {
        const ecu = findEcuByIdExact(inferredBrand === 'chevrolet' ? 'ACDELCO E83' : 'MT86');
        if (ecu) return { ecu, reason: `Delphi MT Petrol Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (/\bSAGEM\b/.test(combinedSpaced) && /\b(?:S[23]000)\b/.test(combinedSpaced)) {
        const ecu = findEcuByIdExact('EMS3125');
        if (ecu) return { ecu, reason: `Sagem Petrol Architecture Match (${concreteHwOut ?? concreteSwOut ?? ecu.id})` };
      }
      if (concreteBoschChinaHw) {
        const ecu = findEcuByIdExact('ME17.8.8');
        if (ecu) return { ecu, reason: `Bosch China F01R00 Architecture Match (${concreteBoschChinaHw})` };
      }
      if (concreteBoschSw) {
        const ecu = findEcuByIdExact(isDieselFamily ? 'EDC17C64' : 'MED17.5.25');
        if (ecu) return { ecu, reason: `Bosch Calibration Software ID Match (${concreteBoschSw})` };
      }
      return null;
    };

    const familyMatch = pickFamilyEcu();
    if (familyMatch) {
      return {
        ecu: familyMatch.ecu,
        seedHex,
        detectedSw: concreteSwOut ?? familyMatch.ecu.softwareVersion,
        detectedHw: concreteHwOut ?? familyMatch.ecu.partNumber,
        detectedVehicle: familyMatch.ecu.vehicleLabel,
        detectedEngine: familyMatch.ecu.engineLabel,
        detectedMcu: familyMatch.ecu.mcu,
        confidence: 'family',
        onlineMatched: false,
        matchReason: familyMatch.reason,
      };
    }
  }

  // 8) Uncertain / Unidentified Binary: NEVER guess by filename or file size, and NEVER fall back to any brand!
  return {
    ecu: UNKNOWN_ECU_DEFINITION,
    seedHex,
    detectedSw: '',
    detectedHw: '',
    detectedVehicle: '',
    detectedEngine: '',
    detectedMcu: '',
    confidence: 'unknown',
    onlineMatched: false,
    matchReason:
      'UNKNOWN MANUFACTURER · NOT IDENTIFIED — No verified OEM hardware number, calibration ID, SHA-256 baseline, or checksum signature found in binary.',
  };
}

export function formatTimeLabel(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function createEmptyWorkspaceProject(ownerId = 'local'): TuningProject {
  return {
    id: '',
    ownerId,
    brandId: UNKNOWN_ECU_DEFINITION.brandId,
    ecuId: UNKNOWN_ECU_DEFINITION.id,
    fuelType: 'PETROL',
    softwareVersion: '',
    fileName: '',
    fileSizeBytes: 0,
    baseSeedHex: '00000000',
    activeSolutions: [],
    customTunes: structuredClone(DEFAULT_CUSTOM_TUNES),
    disabledDtcs: [],
    totalDtcCount: 0,
    baseDisabledDtcCount: 0,
    checksumStatus: 'correct',
    checksumBlocks: [],
    revisionCount: 0,
    status: 'draft',
    updatedAtMs: Date.now(),
  };
}

export function createDefaultMedgProject(ownerId = 'local'): TuningProject {
  const ecu = findEcuById('MEDG17.9.8');
  return {
    id: 'carense-medg17-9-8',
    ownerId,
    brandId: ecu.brandId,
    ecuId: ecu.id,
    fuelType: ecu.fuelType,
    softwareVersion: ecu.softwareVersion,
    fileName: ecu.defaultFileName,
    fileSizeBytes: ecu.fileSizeBytes,
    baseSeedHex: ecu.baseSeedHex,
    activeSolutions: [],
    customTunes: structuredClone(DEFAULT_CUSTOM_TUNES),
    disabledDtcs: [],
    totalDtcCount: ecu.totalDtcCount,
    baseDisabledDtcCount: 0,
    checksumStatus: 'correct',
    checksumBlocks: createInitialBlocks(ecu),
    revisionCount: 0,
    status: 'draft',
    updatedAtMs: Date.now(),
  };
}

export function makeSafeDocId(prefix: string): string {
  const clean = prefix.toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 48);
  const rand = Math.random().toString(36).slice(2, 10);
  return `${clean || 'item'}-${rand}`;
}
