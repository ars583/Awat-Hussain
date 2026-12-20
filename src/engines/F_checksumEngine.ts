import { EcuDefinition, TuningProject } from '../types/ztune';
import {
  hasStructuredCalibrationLayout,
  patchBinaryBufferWithProject,
} from '../utils/binaryCalibration';
import {
  RomChecksumRegion,
  evaluateRomChecksumRegion,
  isLittleEndianRomAlgo,
  romResultsToChecksumBlocks,
} from '../utils/nissanChecksum';
import {
  autoDetectUniversalOemRegions,
  formatUniversalAlgorithmLabel,
} from '../utils/oemChecksum';
import {
  deriveEcuSafetyProfile,
  isNissanHitachiEcu,
} from './C_binaryAnalysisEngine';
import {
  ChecksumAlgorithmId,
  ChecksumEvaluationResult,
  ChecksumRecalcResult,
} from './types';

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

function sumLeU32(buf: Uint8Array, start: number, endExclusive: number): number {
  let sum = 0;
  for (let addr = start; addr + 4 <= endExclusive; addr += 4) {
    sum = (sum + readLeU32(buf, addr)) >>> 0;
  }
  return sum >>> 0;
}

function sumBeU32(buf: Uint8Array, start: number, endExclusive: number): number {
  let sum = 0;
  for (let addr = start; addr + 4 <= endExclusive; addr += 4) {
    sum = (sum + readBeU32(buf, addr)) >>> 0;
  }
  return sum >>> 0;
}

function fmtHex32(val: number): string {
  return `0x${(val >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

export const UNSUPPORTED_CHECKSUM_BLOCK_MSG =
  'CHECKSUM NOT SUPPORTED – OPERATION BLOCKED';

function formatEcuShortLabel(ecu: EcuDefinition): string {
  const mfg = (ecu.manufacturer ?? '').trim();
  const id = ecu.id.trim();
  if (!mfg) return id || 'OEM ECU';
  if (id.toUpperCase().startsWith(mfg.toUpperCase())) return id;
  return `${mfg} ${id}`;
}

export function resolveChecksumAlgorithmForBinary(params: {
  ecu: EcuDefinition;
  ecuIdentified: boolean;
  bytes: Uint8Array | null;
  lockedRomRegions?: RomChecksumRegion[];
}): {
  algorithmId: ChecksumAlgorithmId;
  algorithmLabel: string;
  supported: boolean;
  romRegions: RomChecksumRegion[];
  structuredLayout: ReturnType<typeof hasStructuredCalibrationLayout>;
} {
  const { ecu, ecuIdentified, bytes, lockedRomRegions } = params;

  if (!ecuIdentified || ecu.id === 'UNKNOWN_ECU') {
    return {
      algorithmId: 'unsupported',
      algorithmLabel: 'Unknown ECU — No Verified Algorithm',
      supported: false,
      romRegions: [],
      structuredLayout: {
        detected: false,
        isLittleEndian: true,
        isSmallRom: false,
        bootCheckEnd: 0,
        calMinAddr: 0,
        calMaxAddr: 0,
        dtcBase: 0,
      },
    };
  }

  const profile = deriveEcuSafetyProfile(ecu);
  const structured = bytes
    ? hasStructuredCalibrationLayout(bytes, ecu)
    : {
        detected: false,
        isLittleEndian: profile.endianness === 'le',
        isSmallRom: false,
        bootCheckEnd: 0,
        calMinAddr: 0,
        calMaxAddr: 0,
        dtcBase: 0,
      };

  const isNissanHitachi = isNissanHitachiEcu(ecu);
  const isNissanHitachiTailStd = structured.detected && isNissanHitachi;

  const canUseUniversalScan = !structured.detected || isNissanHitachiTailStd;

  let romRegions: RomChecksumRegion[] =
    lockedRomRegions && lockedRomRegions.length > 0
      ? lockedRomRegions
      : canUseUniversalScan &&
          bytes &&
          bytes.byteLength >= 0x1000 &&
          (bytes.byteLength & 3) === 0
        ? autoDetectUniversalOemRegions(bytes, ecu, 'auto-valid')
        : [];

  if (
    romRegions.length === 0 &&
    isNissanHitachiTailStd &&
    bytes &&
    bytes.byteLength >= 0x1000 &&
    (bytes.byteLength & 3) === 0
  ) {
    const tailAlgo = structured.isLittleEndian ? 'std_le' : 'std';
    romRegions = [
      {
        id: `${tailAlgo}_0_${(bytes.byteLength - 8).toString(16)}`,
        label: structured.isLittleEndian ? 'STD LE' : 'STD',
        algo: tailAlgo,
        start: 0,
        end: bytes.byteLength - 1,
        sumloc: bytes.byteLength - 8,
        xorloc: bytes.byteLength - 4,
        source: 'auto-valid',
      },
    ];
  }

  if (romRegions.length > 0) {
    const usesLeOrRh850 =
      profile.architecture === 'rh850_hitachi' ||
      romRegions.some((r) => isLittleEndianRomAlgo(r.algo) || r.algo === 'crc32_be');
    if (profile.checksumAlgorithm === 'denso_toyota_nec') {
      return {
        algorithmId: 'denso_toyota_nec',
        algorithmLabel: `${formatEcuShortLabel(ecu)} (32-bit Native Checksum)`,
        supported: true,
        romRegions,
        structuredLayout: structured,
      };
    }
    if (profile.checksumAlgorithm === 'nissan_hitachi_sh') {
      return {
        algorithmId: 'nissan_hitachi_sh',
        algorithmLabel: usesLeOrRh850
          ? 'Nissan Hitachi Gen3 RH850 (32-bit LE / CRC-32)'
          : 'Renesas SuperH SH705x/SH725x STD/ALT/5AA5 32-bit BE',
        supported: true,
        romRegions,
        structuredLayout: structured,
      };
    }
    return {
      algorithmId: profile.checksumAlgorithm,
      algorithmLabel: `${formatEcuShortLabel(ecu)} · ${formatUniversalAlgorithmLabel(romRegions[0].algo)}`,
      supported: true,
      romRegions,
      structuredLayout: structured,
    };
  }

  if (structured.detected) {
    const algo: ChecksumAlgorithmId = structured.isLittleEndian
      ? 'twos_complement_boot_app_le'
      : 'twos_complement_boot_app_be';
    return {
      algorithmId: algo,
      algorithmLabel: structured.isLittleEndian
        ? 'Dual Boot+App 32-bit Two\'s-Complement (LE)'
        : 'Dual Boot+App 32-bit Two\'s-Complement (BE)',
      supported: true,
      romRegions: [],
      structuredLayout: structured,
    };
  }

  // Nissan Hitachi ECU without locked regions yet -> supported family, needs region lock before signing
  if (profile.checksumAlgorithm === 'nissan_hitachi_sh') {
    return {
      algorithmId: 'nissan_hitachi_sh',
      algorithmLabel:
        profile.architecture === 'rh850_hitachi'
          ? 'Nissan Hitachi Gen3 RH850 (Awaiting Checksum Region Lock)'
          : 'Renesas SuperH SH705x/SH725x (Awaiting Region Lock)',
      supported: false,
      romRegions: [],
      structuredLayout: structured,
    };
  }

  if (profile.checksumAlgorithm === 'denso_toyota_nec') {
    return {
      algorithmId: 'denso_toyota_nec',
      algorithmLabel: `${formatEcuShortLabel(ecu)} Proprietary NEC/RH850 CVN (Professional / External Flasher Checksum)`,
      supported: false,
      romRegions: [],
      structuredLayout: structured,
    };
  }

  return {
    algorithmId: 'unsupported',
    algorithmLabel: `${formatEcuShortLabel(ecu)} Native Checksum (Unverified / Unsupported)`,
    supported: false,
    romRegions: [],
    structuredLayout: structured,
  };
}

export function evaluateChecksumEngine(params: {
  bytes: Uint8Array | null;
  ecu: EcuDefinition;
  ecuIdentified: boolean;
  lockedRomRegions?: RomChecksumRegion[];
  atcalChecksumFlagValid?: boolean;
  bodyIntegrityValid?: boolean;
}): ChecksumEvaluationResult {
  const {
    bytes,
    ecu,
    ecuIdentified,
    lockedRomRegions,
    atcalChecksumFlagValid,
    bodyIntegrityValid,
  } = params;

  if (!bytes || bytes.byteLength === 0) {
    return {
      status: 'CHECKSUM UNSUPPORTED',
      firestoreStatus: 'incorrect',
      supported: false,
      algorithmId: 'unsupported',
      algorithmLabel: 'No Binary Loaded',
      preModValid: null,
      postModValid: null,
      blocks: [],
      romRegions: [],
      blockedReason: UNSUPPORTED_CHECKSUM_BLOCK_MSG,
    };
  }

  const resolved = resolveChecksumAlgorithmForBinary({
    ecu,
    ecuIdentified,
    bytes,
    lockedRomRegions,
  });

  if (!resolved.supported) {
    return {
      status: 'CHECKSUM UNSUPPORTED',
      firestoreStatus: 'incorrect',
      supported: false,
      algorithmId: resolved.algorithmId,
      algorithmLabel: resolved.algorithmLabel,
      preModValid: null,
      postModValid: null,
      blocks: [
        {
          id: 'unsupported_1',
          label: 'Native Checksum',
          originalHex: 'UNVERIFIED',
          currentHex: 'UNVERIFIED',
          expectedHex: 'ALGO_REQD',
          status: 'bad',
        },
      ],
      romRegions: [],
      blockedReason: UNSUPPORTED_CHECKSUM_BLOCK_MSG,
    };
  }

  if (
    resolved.romRegions.length > 0 ||
    resolved.algorithmId === 'nissan_hitachi_sh' ||
    resolved.algorithmId === 'denso_toyota_nec'
  ) {
    const evals = resolved.romRegions.map((r) => evaluateRomChecksumRegion(bytes, r));
    const blocks = romResultsToChecksumBlocks(evals);
    const nativeOk = evals.length > 0 && evals.every((e) => e.valid);
    const atcalOk =
      atcalChecksumFlagValid === undefined
        ? true
        : atcalChecksumFlagValid && bodyIntegrityValid !== false;
    const allOk = nativeOk && atcalOk;

    return {
      status: allOk ? 'CHECKSUM VALID' : 'CHECKSUM INVALID',
      firestoreStatus: allOk ? 'correct' : 'incorrect',
      supported: true,
      algorithmId: resolved.algorithmId,
      algorithmLabel: resolved.algorithmLabel,
      preModValid: allOk,
      postModValid: null,
      blocks,
      romRegions: resolved.romRegions,
      blockedReason: null,
    };
  }

  // Dual Boot + App 32-bit two's-complement verification
  const bEnd = resolved.structuredLayout.bootCheckEnd;
  const isLe = resolved.structuredLayout.isLittleEndian;
  const bootSum = isLe ? sumLeU32(bytes, 0, bEnd) : sumBeU32(bytes, 0, bEnd);
  const appSum = isLe
    ? sumLeU32(bytes, bEnd, bytes.length)
    : sumBeU32(bytes, bEnd, bytes.length);

  const bootOk = bootSum === 0;
  const appOk = appSum === 0;
  const atcalOk =
    atcalChecksumFlagValid === undefined
      ? true
      : atcalChecksumFlagValid && bodyIntegrityValid !== false;
  const allOk = bootOk && appOk && atcalOk;

  const blocks = [
    {
      id: 'boot_sum32',
      label: 'Boot Sector Sum32',
      originalHex: fmtHex32(0),
      currentHex: fmtHex32(bootSum),
      expectedHex: fmtHex32(0),
      status: bootOk ? ('ok' as const) : ('bad' as const),
    },
    {
      id: 'app_sum32',
      label: 'App & Cal Sum32',
      originalHex: fmtHex32(0),
      currentHex: fmtHex32(appSum),
      expectedHex: fmtHex32(0),
      status: appOk && atcalOk ? ('ok' as const) : ('bad' as const),
    },
  ];

  return {
    status: allOk ? 'CHECKSUM VALID' : 'CHECKSUM INVALID',
    firestoreStatus: allOk ? 'correct' : 'incorrect',
    supported: true,
    algorithmId: resolved.algorithmId,
    algorithmLabel: resolved.algorithmLabel,
    preModValid: allOk,
    postModValid: null,
    blocks,
    romRegions: [],
    blockedReason: null,
  };
}

/**
 * Recalculates checksum strictly using verified native algorithms,
 * and re-verifies post-write mathematical validity before ever claiming CHECKSUM VALID.
 */
export function recalculateChecksumStrict(params: {
  sourceBytes: Uint8Array;
  project: TuningProject;
  ecu: EcuDefinition;
  ecuIdentified: boolean;
  romRegions?: RomChecksumRegion[];
  baselineBytes?: Uint8Array | null;
}): ChecksumRecalcResult {
  const { sourceBytes, project, ecu, ecuIdentified, romRegions, baselineBytes } = params;

  const resolved = resolveChecksumAlgorithmForBinary({
    ecu,
    ecuIdentified,
    bytes: sourceBytes,
    lockedRomRegions: romRegions,
  });

  if (!resolved.supported) {
    return {
      ok: false,
      status: 'CHECKSUM UNSUPPORTED',
      diffCount: 0,
      blocks: [],
      message: UNSUPPORTED_CHECKSUM_BLOCK_MSG,
    };
  }

  const patched = patchBinaryBufferWithProject({
    sourceBytes,
    project: { ...project, checksumStatus: 'correct' },
    ecu,
    romRegions: resolved.romRegions,
    fixChecksum: true,
    baselineBytes,
  });

  const postEval = evaluateChecksumEngine({
    bytes: patched.patchedBytes,
    ecu,
    ecuIdentified,
    lockedRomRegions: resolved.romRegions,
  });

  if (!patched.nativeChecksumValid || postEval.status !== 'CHECKSUM VALID') {
    return {
      ok: false,
      status: postEval.status,
      diffCount: patched.appliedNativeDiffs,
      blocks: postEval.blocks,
      message:
        resolved.romRegions.length > 0 ||
        resolved.algorithmId === 'nissan_hitachi_sh' ||
        resolved.algorithmId === 'denso_toyota_nec'
          ? 'Post-write 32-bit ROM checksum verification failed. Check offsets/skiplocs.'
          : 'Post-write checksum verification failed — original binary preserved.',
    };
  }

  return {
    ok: true,
    status: 'CHECKSUM VALID',
    patchedBytes: patched.patchedBytes,
    diffCount: patched.appliedNativeDiffs,
    blocks: postEval.blocks,
    message: `Checksum recalculated and mathematically verified (${resolved.algorithmLabel}).`,
  };
}
