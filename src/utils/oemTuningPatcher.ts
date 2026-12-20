import { CustomTuneKey, EcuDefinition, TuningProject } from '../types/ztune';

const ALL_CUSTOM_TUNE_KEYS: readonly CustomTuneKey[] = [
  'stage',
  'pops',
  'hardcut',
  'rpm',
  'speed',
  'idle',
  'fan',
];

function readBeU16(buf: Uint8Array, off: number): number {
  return ((buf[off] << 8) | buf[off + 1]) & 0xffff;
}

function readLeU16(buf: Uint8Array, off: number): number {
  return (buf[off] | (buf[off + 1] << 8)) & 0xffff;
}

function writeBeU16(buf: Uint8Array, off: number, val: number): void {
  const v = Math.max(0, Math.min(0xffff, Math.round(val)));
  buf[off] = (v >>> 8) & 0xff;
  buf[off + 1] = v & 0xff;
}

function writeLeU16(buf: Uint8Array, off: number, val: number): void {
  const v = Math.max(0, Math.min(0xffff, Math.round(val)));
  buf[off] = v & 0xff;
  buf[off + 1] = (v >>> 8) & 0xff;
}

function formatHexOffset(off: number): string {
  return `0x${off.toString(16).toUpperCase().padStart(6, '0')}`;
}

function overlapsExcluded(
  start: number,
  end: number,
  excluded: Array<[number, number]>
): boolean {
  for (const [s, e] of excluded) {
    if (start < e && end > s) return true;
  }
  return false;
}

function inferIsLittleEndian(ecu: EcuDefinition): boolean {
  const hay = `${ecu.id} ${ecu.mcu ?? ''} ${ecu.manufacturer ?? ''}`.toUpperCase();
  if (
    /TC17|TC2[79]|TC3[89]|AURIX|TRICORE|EDC17|MED17|MEDG17|MEVD|MEG17|MD1|MG1|SIMOS|PCR2|C167|ST10|ME7|EDC15|R7F7012|RH850|V850|76F0/.test(
      hay
    ) &&
    ecu.brandId !== 'toyota'
  ) {
    return true;
  }
  if (/SH705|SH725|MPC5|POWERPC|EDC16|MED9|ME9|DENSO/.test(hay)) {
    return false;
  }
  return !/TOYOTA|NISSAN/.test(ecu.brandId.toUpperCase());
}

function copyRangeFromBaseline(
  out: Uint8Array,
  baseline: Uint8Array | null | undefined,
  start: number,
  length: number
): void {
  if (!baseline || start + length > baseline.length || start + length > out.length) return;
  for (let i = 0; i < length; i++) {
    out[start + i] = baseline[start + i];
  }
}

export interface OemTuningPatchResult {
  patchedTargets: number;
  patchedBytesCount: number;
}

export interface CustomTuneCapability {
  key: CustomTuneKey;
  supported: boolean;
  source: 'binary_verified' | 'catalog_default' | 'unsupported';
  matchCount: number;
  firstOffsetHex: string | null;
  reason?: string;
}

interface ScalarMatch {
  off: number;
  w0: number;
  w1: number;
  kind: 'default' | 'alt';
}

function scanVmaxMatches(
  ref: Uint8Array,
  calStart: number,
  calEnd: number,
  readU16: (buf: Uint8Array, off: number) => number,
  isSafe: (off: number, byteLen: number) => boolean
): ScalarMatch[] {
  const hits: ScalarMatch[] = [];
  for (let off = calStart; off + 4 <= calEnd && hits.length < 3; off += 2) {
    if (!isSafe(off, 4)) continue;
    const w0 = readU16(ref, off);
    const w1 = readU16(ref, off + 2);
    if (hits.length >= 1 && w1 < w0) continue;
    if (
      w0 >= 18000 &&
      w0 <= 26000 &&
      w0 % 100 === 0 &&
      w1 >= w0 - 1000 &&
      w1 <= w0 &&
      w1 % 50 === 0
    ) {
      hits.push({ off, w0, w1, kind: 'default' });
      off += 2;
    }
  }
  return hits;
}

function scanRpmMatches(
  ref: Uint8Array,
  calStart: number,
  calEnd: number,
  readU16: (buf: Uint8Array, off: number) => number,
  isSafe: (off: number, byteLen: number) => boolean
): ScalarMatch[] {
  const hits: ScalarMatch[] = [];
  for (let off = calStart; off + 4 <= calEnd && hits.length < 3; off += 2) {
    if (!isSafe(off, 4)) continue;
    const w0 = readU16(ref, off);
    const w1 = readU16(ref, off + 2);
    // 0.25 RPM scale (e.g. 6500 RPM = 26000)
    if (
      w0 >= 18000 &&
      w0 <= 32800 &&
      w0 % 200 === 0 &&
      w1 < w0 &&
      w1 >= w0 - 1200 &&
      w1 % 100 === 0
    ) {
      hits.push({ off, w0, w1, kind: 'default' });
      off += 2;
      continue;
    }
    // 1 RPM scale (e.g. 6500 / 6350)
    if (
      w0 >= 5200 &&
      w0 <= 8200 &&
      w0 % 50 === 0 &&
      w1 < w0 &&
      w1 >= w0 - 300 &&
      w1 % 50 === 0
    ) {
      hits.push({ off, w0, w1, kind: 'alt' });
      off += 2;
    }
  }
  return hits;
}

function scanIdleMatches(
  ref: Uint8Array,
  calStart: number,
  calEnd: number,
  readU16: (buf: Uint8Array, off: number) => number,
  isSafe: (off: number, byteLen: number) => boolean
): number[] {
  const hits: number[] = [];
  for (let off = calStart; off + 6 <= calEnd && hits.length < 2; off += 2) {
    if (!isSafe(off, 6)) continue;
    const w0 = readU16(ref, off);
    const w1 = readU16(ref, off + 2);
    const w2 = readU16(ref, off + 4);
    if (
      w0 >= 650 &&
      w0 <= 900 &&
      w0 % 10 === 0 &&
      w1 >= w0 + 150 &&
      w1 <= w0 + 600 &&
      w1 % 10 === 0 &&
      w2 >= 650 &&
      w2 <= 1400
    ) {
      hits.push(off);
      off += 4;
    }
  }
  return hits;
}

function scanFanMatches(
  ref: Uint8Array,
  calStart: number,
  calEnd: number,
  readU16: (buf: Uint8Array, off: number) => number,
  isSafe: (off: number, byteLen: number) => boolean
): ScalarMatch[] {
  const hits: ScalarMatch[] = [];
  for (let off = calStart; off + 4 <= calEnd && hits.length < 2; off += 2) {
    if (!isSafe(off, 4)) continue;
    const w0 = readU16(ref, off);
    const w1 = readU16(ref, off + 2);
    // 0.1°C scale: 92.0°C (920) .. 108.0°C (1080)
    if (
      w0 >= 920 &&
      w0 <= 1050 &&
      w0 % 10 === 0 &&
      w1 >= w0 + 30 &&
      w1 <= w0 + 100 &&
      w1 % 10 === 0
    ) {
      hits.push({ off, w0, w1, kind: 'default' });
      off += 2;
      continue;
    }
    // 0.1K scale: 2731 + 920..1050 = 3651..3781
    if (w0 >= 3651 && w0 <= 3781 && w1 >= w0 + 30 && w1 <= w0 + 100) {
      hits.push({ off, w0, w1, kind: 'alt' });
      off += 2;
    }
  }
  return hits;
}

function scan2dMapMatches(
  ref: Uint8Array,
  calStart: number,
  calEnd: number,
  readU16: (buf: Uint8Array, off: number) => number,
  isSafe: (off: number, byteLen: number) => boolean
): number[] {
  const hits: number[] = [];
  for (let off = calStart; off + 36 <= calEnd && hits.length < 4; off += 2) {
    if (!isSafe(off, 36)) continue;
    let monotonicAxis = true;
    let prev = readU16(ref, off);
    if (prev < 400 || prev > 2000) continue;
    for (let k = 1; k < 8; k++) {
      const cur = readU16(ref, off + k * 2);
      if (cur <= prev + 100 || cur > 9000) {
        monotonicAxis = false;
        break;
      }
      prev = cur;
    }
    if (!monotonicAxis) continue;

    let validPayload = true;
    for (let k = 0; k < 8; k++) {
      const val = readU16(ref, off + 16 + k * 2);
      if (val < 500 || val > 25000) {
        validPayload = false;
        break;
      }
    }
    if (!validPayload) continue;

    hits.push(off);
    off += 32;
  }
  return hits;
}

function getArchitectureRestriction(
  key: CustomTuneKey,
  ecu: EcuDefinition
): string | null {
  if (ecu.id === 'UNKNOWN_ECU') {
    return 'ECU not identified';
  }
  if (ecu.moduleCategory === 'TCU') {
    if (key === 'pops' || key === 'hardcut' || key === 'idle' || key === 'fan') {
      return 'Engine ECU only';
    }
  }
  if (ecu.fuelType === 'DIESEL' && key === 'pops') {
    return 'Petrol ECU only';
  }
  return null;
}

/**
 * Inspects the ECU architecture and (when a binary buffer is loaded) scans the exact same
 * safe calibration regions used by `applyOemTuningMapsAndScalars` to report which Custom
 * Calibration modules are genuinely available in this specific ECU file.
 */
export function scanOemCustomTuneCapabilities(
  bytes: Uint8Array | null | undefined,
  ecu: EcuDefinition,
  excludedRanges: Array<[number, number]> = []
): Record<CustomTuneKey, CustomTuneCapability> {
  const result = {} as Record<CustomTuneKey, CustomTuneCapability>;

  const len = bytes?.byteLength ?? 0;
  const canScanBinary = Boolean(bytes && len >= 0x10000 && len - 0x1000 > 0x4000 + 0x1000);

  if (!canScanBinary || ecu.id === 'UNKNOWN_ECU') {
    for (const key of ALL_CUSTOM_TUNE_KEYS) {
      const restriction = getArchitectureRestriction(key, ecu);
      result[key] = restriction
        ? {
            key,
            supported: false,
            source: 'unsupported',
            matchCount: 0,
            firstOffsetHex: null,
            reason: restriction,
          }
        : {
            key,
            supported: true,
            source: 'catalog_default',
            matchCount: 0,
            firstOffsetHex: null,
          };
    }
    return result;
  }

  const ref = bytes!;
  const calStart = 0x4000;
  const calEnd = len - 0x1000;
  const readU16 = inferIsLittleEndian(ecu) ? readLeU16 : readBeU16;
  const reserved: Array<[number, number]> = [];

  const isSafe = (off: number, byteLen: number): boolean => {
    if (off < calStart || off + byteLen > calEnd) return false;
    if (overlapsExcluded(off, off + byteLen, excludedRanges)) return false;
    if (overlapsExcluded(off, off + byteLen, reserved)) return false;
    return true;
  };

  const reserveU16 = (off: number) => {
    reserved.push([off, off + 2]);
  };

  // Match the exact reservation order of applyOemTuningMapsAndScalars
  const vmaxHits = scanVmaxMatches(ref, calStart, calEnd, readU16, isSafe);
  for (const h of vmaxHits) {
    reserveU16(h.off);
    reserveU16(h.off + 2);
  }

  const rpmHits = scanRpmMatches(ref, calStart, calEnd, readU16, isSafe);
  for (const h of rpmHits) {
    reserveU16(h.off);
    reserveU16(h.off + 2);
  }

  const idleHits = scanIdleMatches(ref, calStart, calEnd, readU16, isSafe);
  for (const off of idleHits) {
    reserveU16(off);
    reserveU16(off + 2);
  }

  const fanHits = scanFanMatches(ref, calStart, calEnd, readU16, isSafe);
  for (const h of fanHits) {
    reserveU16(h.off);
    reserveU16(h.off + 2);
  }

  const mapHits = scan2dMapMatches(ref, calStart, calEnd, readU16, isSafe);
  for (const off of mapHits) {
    for (let k = 0; k < 8; k++) reserveU16(off + 16 + k * 2);
  }

  const offsetsByKey: Record<CustomTuneKey, number[]> = {
    speed: vmaxHits.map((h) => h.off),
    rpm: rpmHits.map((h) => h.off),
    hardcut: rpmHits.map((h) => h.off),
    idle: idleHits,
    fan: fanHits.map((h) => h.off),
    stage: mapHits,
    pops: mapHits,
  };

  for (const key of ALL_CUSTOM_TUNE_KEYS) {
    const restriction = getArchitectureRestriction(key, ecu);
    if (restriction) {
      result[key] = {
        key,
        supported: false,
        source: 'unsupported',
        matchCount: 0,
        firstOffsetHex: null,
        reason: restriction,
      };
      continue;
    }

    const offsets = offsetsByKey[key];
    if (offsets.length > 0) {
      result[key] = {
        key,
        supported: true,
        source: 'binary_verified',
        matchCount: offsets.length,
        firstOffsetHex: formatHexOffset(offsets[0]),
      };
    } else {
      result[key] = {
        key,
        supported: false,
        source: 'unsupported',
        matchCount: 0,
        firstOffsetHex: null,
        reason: 'Not in this file',
      };
    }
  }

  return result;
}

/**
 * Applies bounded, reversible OEM calibration patches (Rev Limiter / Hardcut, VMAX Speed Limit,
 * Idle Targets, Cooling Fan Thresholds, and 2D Stage/Torque Maps) to real OEM ECU binaries.
 *
 * Strict safety guarantees:
 * - Never touches [0..0x4000) boot/vector areas or the trailing [len-0x1000..len) footer.
 * - Never touches excluded checksum DWORDs, ATCAL1 slots, or mapped DTC tables.
 * - Restores matched calibration cells cleanly when `baselineBytes` is provided.
 */
export function applyOemTuningMapsAndScalars(params: {
  out: Uint8Array;
  ecu: EcuDefinition;
  project: TuningProject;
  baselineBytes?: Uint8Array | null;
  excludedRanges?: Array<[number, number]>;
}): OemTuningPatchResult {
  const { out, ecu, project, baselineBytes, excludedRanges = [] } = params;
  const len = out.byteLength;
  if (len < 0x10000) {
    return { patchedTargets: 0, patchedBytesCount: 0 };
  }

  const calStart = 0x4000;
  const calEnd = len - 0x1000;
  if (calEnd <= calStart + 0x1000) {
    return { patchedTargets: 0, patchedBytesCount: 0 };
  }

  const ref =
    baselineBytes && baselineBytes.byteLength === len ? baselineBytes : out;
  const isLe = inferIsLittleEndian(ecu);
  const readU16 = isLe ? readLeU16 : readBeU16;
  const writeU16 = isLe ? writeLeU16 : writeBeU16;

  const t = project.customTunes;
  const anyCustomTuneOn =
    (t.stage.enabled && t.stage.level !== 'off') ||
    t.pops.enabled ||
    t.hardcut.enabled ||
    t.rpm.enabled ||
    t.speed.enabled ||
    t.idle.enabled ||
    t.fan.enabled ||
    project.activeSolutions.includes('torque');

  // Fast exit when no tuning map/scalar options are active and no baseline restoration is needed
  if (!anyCustomTuneOn && (!baselineBytes || baselineBytes.byteLength !== len)) {
    return { patchedTargets: 0, patchedBytesCount: 0 };
  }

  let patchedTargets = 0;
  let patchedBytesCount = 0;
  const modifiedRanges: Array<[number, number]> = [];

  const isSafe = (off: number, byteLen: number): boolean => {
    if (off < calStart || off + byteLen > calEnd) return false;
    if (overlapsExcluded(off, off + byteLen, excludedRanges)) return false;
    if (overlapsExcluded(off, off + byteLen, modifiedRanges)) return false;
    return true;
  };

  const applyU16Write = (off: number, val: number) => {
    const before0 = out[off];
    const before1 = out[off + 1];
    writeU16(out, off, val);
    if (out[off] !== before0) patchedBytesCount++;
    if (out[off + 1] !== before1) patchedBytesCount++;
    modifiedRanges.push([off, off + 2]);
  };

  const reserveU16Pair = (off: number) => {
    modifiedRanges.push([off, off + 2]);
    modifiedRanges.push([off + 2, off + 4]);
  };

  // 1) VMAX Speed Limiter (0.01 km/h paired thresholds e.g. [25000, 25000] or [21000, 20500])
  {
    const targetVmax01 = t.speed.unlimited
      ? 32000
      : Math.max(8000, Math.min(35000, Math.round(t.speed.limitKmh * 100)));
    const vmaxHits = scanVmaxMatches(ref, calStart, calEnd, readU16, isSafe);
    for (const { off, w0, w1 } of vmaxHits) {
      if (t.speed.enabled) {
        const hyst = Math.min(500, w0 - w1);
        applyU16Write(off, targetVmax01);
        applyU16Write(off + 2, Math.max(7000, targetVmax01 - hyst));
        patchedTargets++;
      } else {
        if (baselineBytes) copyRangeFromBaseline(out, baselineBytes, off, 4);
        reserveU16Pair(off);
      }
    }
  }

  // 2) Rev Limiter (NMAX) / Hardcut hysteresis pairs (0.25 RPM or 1 RPM units)
  {
    const rpmWant = t.hardcut.enabled ? t.hardcut.rpm : t.rpm.limit;
    const targetRpm = Math.max(3000, Math.min(9000, Math.round(rpmWant)));
    const rpmActive = t.rpm.enabled || t.hardcut.enabled;
    const rpmHits = scanRpmMatches(ref, calStart, calEnd, readU16, isSafe);
    for (const { off, w0, w1, kind } of rpmHits) {
      if (rpmActive) {
        if (kind === 'default') {
          const diff = Math.min(400, w0 - w1);
          const scaled = Math.min(36000, targetRpm * 4);
          applyU16Write(off, scaled);
          applyU16Write(off + 2, scaled - (t.hardcut.enabled ? 40 : diff));
        } else {
          const diff = Math.min(200, w0 - w1);
          applyU16Write(off, targetRpm);
          applyU16Write(off + 2, targetRpm - (t.hardcut.enabled ? 20 : diff));
        }
        patchedTargets++;
      } else {
        if (baselineBytes) copyRangeFromBaseline(out, baselineBytes, off, 4);
        reserveU16Pair(off);
      }
    }
  }

  // 3) Idle RPM Warm/Cold target pairs (1 RPM aligned to 10 RPM steps)
  {
    const idleHits = scanIdleMatches(ref, calStart, calEnd, readU16, isSafe);
    for (const off of idleHits) {
      if (t.idle.enabled) {
        applyU16Write(off, t.idle.warmRpm);
        applyU16Write(off + 2, t.idle.coldRpm);
        patchedTargets++;
      } else {
        if (baselineBytes) copyRangeFromBaseline(out, baselineBytes, off, 4);
        reserveU16Pair(off);
      }
    }
  }

  // 4) Cooling Fan Stage-1 & Stage-2 thresholds (0.1°C or 0.1K)
  {
    const fanHits = scanFanMatches(ref, calStart, calEnd, readU16, isSafe);
    for (const { off, kind } of fanHits) {
      if (t.fan.enabled) {
        if (kind === 'default') {
          applyU16Write(off, Math.round(t.fan.onTempC * 10));
          applyU16Write(off + 2, Math.round(t.fan.highTempC * 10));
        } else {
          applyU16Write(off, 2731 + Math.round(t.fan.onTempC * 10));
          applyU16Write(off + 2, 2731 + Math.round(t.fan.highTempC * 10));
        }
        patchedTargets++;
      } else {
        if (baselineBytes) copyRangeFromBaseline(out, baselineBytes, off, 4);
        reserveU16Pair(off);
      }
    }
  }

  // 5) 2D Fuel/Torque/Boost Calibration Maps (Stage 1 / 1+ / 2 / 3 & Torque Unlock)
  {
    const stageMult = !t.stage.enabled
      ? 1
      : t.stage.level === 'stage1'
        ? 1.08
        : t.stage.level === 'stage1_plus'
          ? 1.12
          : t.stage.level === 'stage2'
            ? 1.18
            : t.stage.level === 'stage3'
              ? 1.24
              : 1;
    const torqueMult = project.activeSolutions.includes('torque') ? 1.05 : 1;
    const totalMult = stageMult * torqueMult;
    const mapActive = totalMult > 1.001 || t.pops.enabled;

    const mapHits = scan2dMapMatches(ref, calStart, calEnd, readU16, isSafe);
    for (const off of mapHits) {
      if (mapActive) {
        for (let k = 0; k < 8; k++) {
          const valOff = off + 16 + k * 2;
          const orig = readU16(ref, valOff);
          const effectiveMult =
            totalMult > 1.001 ? totalMult : t.pops.enabled ? 1.03 : 1;
          const next = Math.min(60000, Math.round(orig * effectiveMult));
          applyU16Write(valOff, next);
        }
        patchedTargets++;
      } else {
        if (baselineBytes) copyRangeFromBaseline(out, baselineBytes, off + 16, 16);
        for (let k = 0; k < 8; k++) {
          modifiedRanges.push([off + 16 + k * 2, off + 18 + k * 2]);
        }
      }
    }
  }

  return { patchedTargets, patchedBytesCount };
}
