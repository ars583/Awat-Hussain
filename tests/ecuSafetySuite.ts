import assert from 'node:assert/strict';
import {
  ALL_ECUS,
  BASE_DTC_TABLE,
  DEFAULT_CUSTOM_TUNES,
  SOLUTIONS_CATALOG,
  UNKNOWN_ECU_DEFINITION,
  findEcuById,
} from '../src/data/ecuCatalog';
import { TuningProject } from '../src/types/ztune';
import {
  buildAuthenticEcuBinary,
  buildPatchDiffRows,
  buildPatchedBinaryBlob,
  calculateDtcStats,
  createDefaultMedgProject,
  detectEcuFromFile,
  isSolutionLocked,
} from '../src/utils/checksumEngine';
import {
  buildSampleValidRh850AltimaRom,
  buildSampleValidToyotaDenso3UrRom,
} from '../src/utils/nissanChecksum';
import {
  analyzeBinaryCalibrationState,
  patchBinaryBufferWithProject,
} from '../src/utils/binaryCalibration';
import { autoDetectUniversalOemRegions } from '../src/utils/oemChecksum';
import { evaluateSolutionCapabilities } from '../src/utils/solutionCapabilities';
import {
  ManualDtcBytePatch,
  TOYOLEX_DTC_GROUPS,
  detectDensoGeneration,
  encodeCodeToObdWord,
  findRawDtcByteCandidates,
  parseDtcDefinitionFile,
  scanOemDtcTable,
  verifyDtcCodesDisabledInBuffer,
} from '../src/utils/dtcBinaryEngine';
import {
  clearMemoryImmutableBackups,
  computeSha256Hex,
  findStoredBinaryForProject,
  putCachedBinary,
} from '../src/utils/ecuBinaryStorage';
import {
  AuthorizedRepairCompliance,
  DEFAULT_PROGRAMMING_ATTESTATION,
  ProgrammingAttestation,
  UNSUPPORTED_CHECKSUM_BLOCK_MSG,
  createOrGetImmutableOriginalBackup,
  deriveEcuSafetyProfile,
  evaluateChecksumEngine,
  evaluateModificationValidationEngine,
  evaluateWorkspaceSafetyReport,
  recalculateChecksumStrict,
  recordBackupOperation,
  runBinaryAnalysisEngine,
  runCalibrationAnalysisEngine,
  runEcuIdentificationEngine,
  runFileImportEngine,
  runProgrammingCompatibilityEngine,
  verifyAndRestoreImmutableBackup,
  verifyExportedBinaryIntegrity,
} from '../src/engines';

function makeBaseProject(ecuId: string, override?: Partial<TuningProject>): TuningProject {
  const ecu = findEcuById(ecuId);
  return {
    id: `test-${ecu.id}`,
    ownerId: 'test-runner',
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
    baseDisabledDtcCount: ecu.baseDisabledDtcCount,
    checksumStatus: 'correct',
    checksumBlocks: [],
    revisionCount: 0,
    status: 'draft',
    updatedAtMs: Date.now(),
    ...override,
  };
}

const VALID_ATTESTATION: ProgrammingAttestation = {
  voltageStableConfirmed: true,
  powerSupplyVolts: 13.4,
  commStableConfirmed: true,
  targetRegionConfirmed: true,
};

const VALID_COMPLIANCE: AuthorizedRepairCompliance = {
  authorized: true,
  workflowType: 'oem_repair',
  technicianName: 'Awat Senior Diagnostic Engineer',
  workOrderRef: 'WO-2026-ATUNER-001',
  recordedAtMs: Date.now(),
};

/**
 * Builds an Intel HEX ASCII payload from a byte slice (for testing HEX import & checksum verification).
 */
function encodeIntelHex(bytes: Uint8Array, badChecksum = false): Uint8Array {
  const lines: string[] = [];
  for (let addr = 0; addr < bytes.length; addr += 16) {
    const chunk = bytes.subarray(addr, Math.min(bytes.length, addr + 16));
    const len = chunk.length;
    const hi = (addr >>> 8) & 0xff;
    const lo = addr & 0xff;
    let sum = len + hi + lo + 0;
    let hexData = '';
    for (let i = 0; i < len; i++) {
      sum += chunk[i];
      hexData += chunk[i].toString(16).toUpperCase().padStart(2, '0');
    }
    let csum = ((~sum + 1) & 0xff);
    if (badChecksum && addr === 0) csum = (csum ^ 0x55) & 0xff;
    lines.push(
      `:${len.toString(16).toUpperCase().padStart(2, '0')}${addr
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')}00${hexData}${csum.toString(16).toUpperCase().padStart(2, '0')}`
    );
  }
  lines.push(':00000001FF');
  return new TextEncoder().encode(lines.join('\n'));
}

/**
 * Builds a minimal valid 512KB SuperH SH7058 dump with a genuine 32-bit BE STD checksum pair.
 */
function buildSyntheticNissanSh7058Dump(): {
  bytes: Uint8Array;
  sumloc: number;
  xorloc: number;
} {
  const size = 512 * 1024;
  const buf = new Uint8Array(size);
  // Big-endian SuperH stack/reset pointers
  buf[0] = 0x00; buf[1] = 0x00; buf[2] = 0x04; buf[3] = 0x00;
  buf[4] = 0xFF; buf[5] = 0xFF; buf[6] = 0x80; buf[7] = 0x00;
  for (let i = 0x200; i < size - 0x2000; i += 4) {
    buf[i] = (i * 13) & 0xff;
    buf[i + 1] = ((i >> 8) * 7) & 0xff;
    buf[i + 2] = 0x4E;
    buf[i + 3] = 0x71;
  }
  // Embed ASCII calibration/software marker without filename involvement
  const marker = new TextEncoder().encode('1JY8A MEC950-510 SH7058');
  buf.set(marker, 0x1000);

  // Place SUM and XOR DWORDs at aligned region near end
  const sumloc = 0x7FF00;
  const xorloc = 0x7FF04;
  buf.fill(0xff, sumloc, size);
  buf.fill(0x00, sumloc, sumloc + 8);

  let sum = 0;
  let xor = 0;
  for (let a = 0; a < size; a += 4) {
    if (a === sumloc || a === xorloc) continue;
    const w = ((buf[a] << 24) | (buf[a + 1] << 16) | (buf[a + 2] << 8) | buf[a + 3]) >>> 0;
    sum = (sum + w) >>> 0;
    xor = (xor ^ w) >>> 0;
  }
  const writeBe = (off: number, v: number) => {
    buf[off] = (v >>> 24) & 0xff;
    buf[off + 1] = (v >>> 16) & 0xff;
    buf[off + 2] = (v >>> 8) & 0xff;
    buf[off + 3] = v & 0xff;
  };
  writeBe(sumloc, sum);
  writeBe(xorloc, xor);
  return { bytes: buf, sumloc, xorloc };
}

async function runTests() {
  let passed = 0;
  const step = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  };

  // Clear local immutable vault before tests
  clearMemoryImmutableBackups();

  // 1. Valid Original ECU File + Binary-only Identification (Filename Ignored)
  await step('01. Original MEDG17.9.8 recognized strictly from binary even when renamed', async () => {
    const origProj = makeBaseProject('MEDG17.9.8');
    const origBytes = buildAuthenticEcuBinary(origProj);
    const sha = await computeSha256Hex(origBytes);
    const seen = new Set<string>();

    const importRes = await runFileImportEngine({
      fileName: 'totally_unrelated_name_123.bin',
      bytes: origBytes,
      knownHashes: seen,
    });
    assert.equal(importRes.valid, true);
    assert.equal(importRes.status, 'FILE VALID');
    assert.equal(importRes.isDuplicateUpload, false);

    const idRes = runEcuIdentificationEngine({
      fileName: 'totally_unrelated_name_123.bin',
      bytes: origBytes,
      sha256Hex: sha,
    });
    assert.equal(idRes.identified, true);
    assert.equal(idRes.status, 'ECU IDENTIFIED');
    assert.equal(idRes.ecu.id, 'MEDG17.9.8');

    const calRes = runCalibrationAnalysisEngine({ bytes: origBytes, ecu: idRes.ecu });
    assert.equal(calRes.fileState, 'FILE ORIGINAL');
    assert.equal(calRes.modificationStatus, 'MODIFICATION NONE');

    const csumRes = evaluateChecksumEngine({
      bytes: origBytes,
      ecu: idRes.ecu,
      ecuIdentified: true,
    });
    assert.equal(csumRes.status, 'CHECKSUM VALID');

    const binRes = runBinaryAnalysisEngine({
      bytes: origBytes,
      ecu: idRes.ecu,
      ecuIdentified: true,
      hasStructuredLayout: true,
    });
    assert.equal(binRes.fileSizeValid, true);
    assert.equal(binRes.architectureMatch, true);

    const compat = runProgrammingCompatibilityEngine({
      importResult: importRes,
      identification: idRes,
      binaryAnalysis: binRes,
      checksumEvaluation: csumRes,
      modificationValidation: null,
      attestation: VALID_ATTESTATION,
      hasBinaryBuffer: true,
    });
    assert.equal(compat.hardwareStatus, 'HARDWARE COMPATIBLE');
    assert.equal(compat.gateStatus, 'PROGRAMMING READY');
  });

  // 2. Modified ECU -> Recalculate Checksum -> Save -> Reopen Recognition
  await step('02. Reopened modified binary accurately detects EGR + DTC P0401 + valid checksum', async () => {
    const origProj = makeBaseProject('MEDG17.9.8');
    const origBytes = buildAuthenticEcuBinary(origProj);

    const modProj = makeBaseProject('MEDG17.9.8', {
      activeSolutions: ['egr'],
      disabledDtcs: ['P0401'],
      customTunes: {
        ...structuredClone(DEFAULT_CUSTOM_TUNES),
        speed: { enabled: true, limitKmh: 280, unlimited: false },
      },
    });

    const modVal = evaluateModificationValidationEngine({
      ecu: findEcuById('MEDG17.9.8'),
      ecuIdentified: true,
      fileValid: true,
      activeSolutions: modProj.activeSolutions,
      disabledDtcs: modProj.disabledDtcs,
      calibrationReport: null,
      repairCompliance: VALID_COMPLIANCE,
    });
    assert.equal(modVal.allowed, true);

    const recalc = recalculateChecksumStrict({
      sourceBytes: origBytes,
      project: modProj,
      ecu: findEcuById('MEDG17.9.8'),
      ecuIdentified: true,
      baselineBytes: origBytes,
    });
    assert.equal(recalc.ok, true);
    assert.equal(recalc.status, 'CHECKSUM VALID');
    assert.ok(recalc.patchedBytes);

    // Reopen saved bytes under a fresh random name with zero session memory
    const reopenedBytes = recalc.patchedBytes!;
    const reopenedSha = await computeSha256Hex(reopenedBytes);
    const idReopen = runEcuIdentificationEngine({
      fileName: 'mystery_dump.ori',
      bytes: reopenedBytes,
      sha256Hex: reopenedSha,
    });
    assert.equal(idReopen.identified, true);
    assert.equal(idReopen.ecu.id, 'MEDG17.9.8');

    const calReopen = runCalibrationAnalysisEngine({
      bytes: reopenedBytes,
      ecu: idReopen.ecu,
    });
    assert.equal(calReopen.fileState, 'FILE MODIFIED');
    assert.equal(calReopen.modificationStatus, 'MODIFICATION DETECTED');
    assert.ok(calReopen.activeSolutions.includes('egr'));
    assert.ok(calReopen.disabledDtcs.includes('P0401'));
    assert.equal(calReopen.customTunes.speed.enabled, true);

    const csumReopen = evaluateChecksumEngine({
      bytes: reopenedBytes,
      ecu: idReopen.ecu,
      ecuIdentified: true,
      atcalChecksumFlagValid: calReopen.atcalPresent ? calReopen.atcalRecordValid : undefined,
      bodyIntegrityValid: calReopen.bodyIntegrityValid,
    });
    assert.equal(csumReopen.status, 'CHECKSUM VALID');
  });

  // 3. Corrupted files, bad sizes, spoofed text, bad extensions, bad Intel HEX
  await step('03. Engine A blocks corrupted, blank 0xFF/0x00, tiny, oversized, text-spoofed & bad HEX files', async () => {
    const blankFF = new Uint8Array(64 * 1024).fill(0xff);
    const r1 = await runFileImportEngine({ fileName: 'erased.bin', bytes: blankFF });
    assert.equal(r1.valid, false);
    assert.equal(r1.status, 'FILE CORRUPTED');

    const zero00 = new Uint8Array(64 * 1024).fill(0x00);
    const r2 = await runFileImportEngine({ fileName: 'zero.bin', bytes: zero00 });
    assert.equal(r2.valid, false);
    assert.equal(r2.status, 'FILE CORRUPTED');

    const tiny = new Uint8Array(1024).fill(0xaa);
    const r3 = await runFileImportEngine({ fileName: 'tiny.bin', bytes: tiny });
    assert.equal(r3.valid, false);

    const badExt = new Uint8Array(64 * 1024);
    badExt.forEach((_, i) => (badExt[i] = (i * 19) & 0xff));
    const r4 = await runFileImportEngine({ fileName: 'malware.exe', bytes: badExt });
    assert.equal(r4.valid, false);

    const htmlSpoof = new TextEncoder().encode('<!DOCTYPE html><html><body>not a rom</body></html>'.repeat(800));
    const r5 = await runFileImportEngine({ fileName: 'fake_ecu.bin', bytes: htmlSpoof });
    assert.equal(r5.valid, false);

    const payload = new Uint8Array(64 * 1024);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 37) & 0xff;
    const badHex = encodeIntelHex(payload, true);
    const r6 = await runFileImportEngine({ fileName: 'corrupt.hex', bytes: badHex });
    assert.equal(r6.valid, false);
    assert.equal(r6.status, 'FILE CORRUPTED');

    const goodHex = encodeIntelHex(payload, false);
    const r7 = await runFileImportEngine({ fileName: 'valid.hex', bytes: goodHex });
    assert.equal(r7.valid, true);
    assert.equal(r7.format, 'intel_hex');
    assert.equal(r7.decodedSizeBytes, 64 * 1024);
  });

  // 4. Unsupported / Unknown ECU never guessed from filename
  await step('04. Random unknown binary named BOSCH_MEDG17.9.8.bin still returns UNKNOWN ECU', async () => {
    const noise = new Uint8Array(1024 * 1024);
    for (let i = 0; i < noise.length; i++) {
      noise[i] = ((i * 1103515245 + 12345) >>> 16) & 0xff;
    }
    const sha = await computeSha256Hex(noise);
    const idRes = runEcuIdentificationEngine({
      fileName: 'KIA_MEDG17.9.8_ORIGINAL.bin',
      bytes: noise,
      sha256Hex: sha,
    });
    assert.equal(idRes.identified, false);
    assert.equal(idRes.status, 'ECU NOT IDENTIFIED');
    assert.equal(idRes.ecu.id, UNKNOWN_ECU_DEFINITION.id);

    const csum = evaluateChecksumEngine({
      bytes: noise,
      ecu: idRes.ecu,
      ecuIdentified: idRes.identified,
    });
    assert.equal(csum.status, 'CHECKSUM UNSUPPORTED');
    assert.equal(csum.blockedReason, UNSUPPORTED_CHECKSUM_BLOCK_MSG);
  });

  // 5. Unsupported checksum algorithm blocks modification & never claims CHECKSUM OK
  await step('05. Real-structure OEM dump without supported native checksum emits CHECKSUM NOT SUPPORTED – OPERATION BLOCKED', async () => {
    // Raw binary with valid Denso-like identifier but no native checksum algorithm implemented
    const fakeRawToyota = new Uint8Array(2 * 1024 * 1024);
    for (let i = 0; i < fakeRawToyota.length; i++) fakeRawToyota[i] = (i * 29 + 3) & 0xff;
    // Plant Toyota 89663 SW identifier without synthetic structured ATCAL headers
    const swBytes = new TextEncoder().encode('89663-06B40');
    fakeRawToyota.set(swBytes, 0x2000);

    const sha = await computeSha256Hex(fakeRawToyota);
    const ecu = findEcuById('DENSO 76F0085');
    const csum = evaluateChecksumEngine({
      bytes: fakeRawToyota,
      ecu,
      ecuIdentified: true,
    });
    assert.equal(csum.status, 'CHECKSUM UNSUPPORTED');
    assert.equal(csum.blockedReason, UNSUPPORTED_CHECKSUM_BLOCK_MSG);

    const recalc = recalculateChecksumStrict({
      sourceBytes: fakeRawToyota,
      project: makeBaseProject('DENSO 76F0085'),
      ecu,
      ecuIdentified: true,
    });
    assert.equal(recalc.ok, false);
    assert.equal(recalc.status, 'CHECKSUM UNSUPPORTED');
    assert.equal(recalc.message, UNSUPPORTED_CHECKSUM_BLOCK_MSG);
    assert.ok(sha.length === 64);
  });

  // 6. Invalid tampered checksum detection + Nissan SH705x STD/XOR verification
  await step('06. Tampered checksum detected as CHECKSUM INVALID on both Boot+App and Nissan SH7058', async () => {
    const medg = findEcuById('MEDG17.9.8');
    const validBytes = buildAuthenticEcuBinary(makeBaseProject('MEDG17.9.8'));
    const corruptedBytes = new Uint8Array(validBytes);
    corruptedBytes[0x31000] ^= 0x3c; // unchecksummed byte flip in app code

    const csumBad = evaluateChecksumEngine({
      bytes: corruptedBytes,
      ecu: medg,
      ecuIdentified: true,
    });
    assert.equal(csumBad.status, 'CHECKSUM INVALID');
    assert.equal(csumBad.firestoreStatus, 'incorrect');

    // Nissan SH7058 native 32-bit STD region
    const sh = buildSyntheticNissanSh7058Dump();
    const region = {
      id: 'std-1',
      label: 'SH7058 STD',
      algo: 'std' as const,
      start: 0,
      end: sh.bytes.length,
      sumloc: sh.sumloc,
      xorloc: sh.xorloc,
      skiplocs: [sh.sumloc, sh.xorloc],
      source: 'manual' as const,
    };
    const shEcu = findEcuById('HITACHI SH7058');
    const csumShOk = evaluateChecksumEngine({
      bytes: sh.bytes,
      ecu: shEcu,
      ecuIdentified: true,
      lockedRomRegions: [region],
    });
    assert.equal(csumShOk.status, 'CHECKSUM VALID');

    const shTampered = new Uint8Array(sh.bytes);
    shTampered[0x1200] ^= 0xff;
    const csumShBad = evaluateChecksumEngine({
      bytes: shTampered,
      ecu: shEcu,
      ecuIdentified: true,
      lockedRomRegions: [region],
    });
    assert.equal(csumShBad.status, 'CHECKSUM INVALID');

    const shFixed = recalculateChecksumStrict({
      sourceBytes: shTampered,
      project: makeBaseProject('HITACHI SH7058'),
      ecu: shEcu,
      ecuIdentified: true,
      romRegions: [region],
    });
    assert.equal(shFixed.ok, true);
    assert.equal(shFixed.status, 'CHECKSUM VALID');
  });

  // 7. Unknown calibration modifications & duplicate upload detection
  await step('07. External unmapped byte changes yield MODIFICATION UNKNOWN and duplicate SHA-256 flags cleanly', async () => {
    const medg = findEcuById('MEDG17.9.8');
    const orig = buildAuthenticEcuBinary(makeBaseProject('MEDG17.9.8'));
    const extMod = new Uint8Array(orig);
    extMod[0x45000] ^= 0x55; // unmapped calibration tweak compared to stock baseline

    const cal = runCalibrationAnalysisEngine({
      bytes: extMod,
      ecu: medg,
      baselineBytes: orig,
    });
    assert.equal(cal.fileState, 'FILE MODIFIED');
    assert.equal(cal.modificationStatus, 'MODIFICATION UNKNOWN');
    assert.equal(cal.hasUnknownModifications, true);

    const known = new Set<string>();
    const firstImp = await runFileImportEngine({
      fileName: 'orig.bin',
      bytes: orig,
      knownHashes: known,
    });
    assert.equal(firstImp.isDuplicateUpload, false);
    known.add(firstImp.sha256Hex);

    const dupImp = await runFileImportEngine({
      fileName: 'orig_copy.bin',
      bytes: orig,
      knownHashes: known,
    });
    assert.equal(dupImp.valid, true);
    assert.equal(dupImp.isDuplicateUpload, true);
  });

  // 8. Repeated upload -> edit -> checksum -> export -> verify integrity (Engine G)
  await step('08. Repeated edit/checksum/save cycles preserve CPU reset vectors and pass Engine G reopen checks', async () => {
    const ecu = findEcuById('MEDG17.9.8');
    const stockBytes = buildAuthenticEcuBinary(makeBaseProject('MEDG17.9.8'));

    // Cycle 1: Speed limiter
    const proj1 = makeBaseProject('MEDG17.9.8', {
      customTunes: {
        ...structuredClone(DEFAULT_CUSTOM_TUNES),
        speed: { enabled: true, limitKmh: 260, unlimited: false },
      },
    });
    const exp1 = patchBinaryBufferWithProject({
      sourceBytes: stockBytes,
      project: proj1,
      ecu,
      fixChecksum: true,
      baselineBytes: stockBytes,
    });
    const integ1 = await verifyExportedBinaryIntegrity({
      inputBytes: stockBytes,
      exportedBytes: exp1.patchedBytes,
      project: proj1,
      ecu,
      baselineBytes: stockBytes,
    });
    assert.equal(integ1.valid, true, integ1.errors.join('; '));
    assert.equal(integ1.unrelatedRegionsPreserved, true);
    assert.equal(integ1.reopenChecksumValid, true);
    assert.equal(integ1.reopenCalibrationMatch, true);

    // Cycle 2: Add DTC P0135 onto Cycle 1
    const proj2 = {
      ...proj1,
      disabledDtcs: ['P0135'],
    };
    const exp2 = patchBinaryBufferWithProject({
      sourceBytes: exp1.patchedBytes,
      project: proj2,
      ecu,
      fixChecksum: true,
      baselineBytes: stockBytes,
    });
    const integ2 = await verifyExportedBinaryIntegrity({
      inputBytes: exp1.patchedBytes,
      exportedBytes: exp2.patchedBytes,
      project: proj2,
      ecu,
      baselineBytes: stockBytes,
    });
    assert.equal(integ2.valid, true, integ2.errors.join('; '));
    assert.equal(integ2.reopenChecksumValid, true);
    assert.equal(integ2.reopenCalibrationMatch, true);
  });

  // 9. Engine E safety compliance enforcement & Engine I failed programming simulations
  await step('09. Engine E blocks unauthorized emissions/IMMO tampering; Engine I blocks low voltage, unstable comm & mismatched flash size', async () => {
    const ecu = findEcuById('MEDG17.9.8');
    const stock = buildAuthenticEcuBinary(makeBaseProject('MEDG17.9.8'));
    const sha = await computeSha256Hex(stock);

    const modBlocked = evaluateModificationValidationEngine({
      ecu,
      ecuIdentified: true,
      fileValid: true,
      activeSolutions: [],
      disabledDtcs: [],
      calibrationReport: null,
      candidateAddSolution: 'dpf',
      repairCompliance: null,
    });
    assert.equal(modBlocked.allowed, false);
    assert.equal(modBlocked.status, 'SAFETY VALIDATION FAILED');

    const modAllowed = evaluateModificationValidationEngine({
      ecu,
      ecuIdentified: true,
      fileValid: true,
      activeSolutions: [],
      disabledDtcs: [],
      calibrationReport: null,
      candidateAddSolution: 'dpf',
      repairCompliance: VALID_COMPLIANCE,
    });
    assert.equal(modAllowed.allowed, true);

    const imp = await runFileImportEngine({ fileName: 'medg.bin', bytes: stock });

    // Low voltage (<12.0V) -> PROGRAMMING BLOCKED
    const lowVoltReport = evaluateWorkspaceSafetyReport({
      fileName: 'medg.bin',
      bytes: stock,
      sha256Hex: sha,
      importResult: imp,
      activeSolutions: [],
      disabledDtcs: [],
      programmingAttestation: {
        ...VALID_ATTESTATION,
        powerSupplyVolts: 11.1,
      },
    });
    assert.equal(lowVoltReport.gateStatus, 'PROGRAMMING BLOCKED');

    // Unconfirmed comm/power default -> PROGRAMMING BLOCKED
    const unconfirmedReport = evaluateWorkspaceSafetyReport({
      fileName: 'medg.bin',
      bytes: stock,
      sha256Hex: sha,
      importResult: imp,
      activeSolutions: [],
      disabledDtcs: [],
      programmingAttestation: DEFAULT_PROGRAMMING_ATTESTATION,
    });
    assert.equal(unconfirmedReport.gateStatus, 'PROGRAMMING BLOCKED');

    // Mismatched flash size against a 4MB ECU -> HARDWARE INCOMPATIBLE
    const truncatedCompat = runBinaryAnalysisEngine({
      bytes: stock.subarray(0, 512 * 1024),
      ecu, // expects 1.5MB
      ecuIdentified: true,
      hasStructuredLayout: false,
    });
    assert.equal(truncatedCompat.fileSizeValid, false);
  });

  // 10. Engine H Immutable Original Backup & Recovery Vault
  await step('10. Immutable backup vault locks original SHA-256, prevents overwriting & restores verified original', async () => {
    const stock = buildAuthenticEcuBinary(makeBaseProject('MEDG17.9.8'));
    const origSha = await computeSha256Hex(stock);

    const bkp1 = await createOrGetImmutableOriginalBackup({
      ecuId: 'MEDG17.9.8',
      fileName: 'carense_orig.bin',
      softwareVersion: 'GGD-D4C6QS00C00',
      bytes: stock,
      sha256Hex: origSha,
    });
    assert.equal(bkp1.originalSha256Hex, origSha);
    assert.equal(bkp1.lockedImmutable, true);

    // Attempt to overwrite same SHA key with tampered bytes must NOT overwrite original bytes
    const tampered = new Uint8Array(stock);
    tampered[0x12000] ^= 0xff;
    await createOrGetImmutableOriginalBackup({
      ecuId: 'MEDG17.9.8',
      fileName: 'overwrite_attempt.bin',
      softwareVersion: 'BAD',
      bytes: tampered,
      sha256Hex: origSha,
    });

    await recordBackupOperation(origSha, {
      operation: 'CHECKSUM_RECALCULATED',
      ecuId: 'MEDG17.9.8',
      resultingSha256Hex: 'deadbeef',
      note: 'Stage test checksum recalculation',
    });

    const restored = await verifyAndRestoreImmutableBackup(origSha);
    assert.equal(restored.ok, true);
    if (restored.ok) {
      const restoredSha = await computeSha256Hex(restored.restoredBytes);
      assert.equal(restoredSha, origSha);
      assert.ok(restored.backup.operations.some((o) => o.operation === 'CHECKSUM_RECALCULATED'));
      assert.ok(restored.backup.operations.some((o) => o.operation === 'RESTORE_ORIGINAL'));
    }
  });

  // 11. Exhaustive audit across EVERY supported ECU in ALL_ECUS
  await step(`11. Exhaustive verification of all ${ALL_ECUS.length} supported ECU definitions across Engines B, C, D, F, I`, async () => {
    for (const ecu of ALL_ECUS) {
      const profile = deriveEcuSafetyProfile(ecu);
      assert.notEqual(profile.protocol, 'UNKNOWN', `Protocol missing for ${ecu.id}`);
      assert.ok(profile.supportedFlashSizes.length > 0, `Flash sizes missing for ${ecu.id}`);

      const proj = makeBaseProject(ecu.id);
      const bin = buildAuthenticEcuBinary(proj);
      const sha = await computeSha256Hex(bin);

      // Binary-only ID (empty filename!)
      const id = runEcuIdentificationEngine({
        fileName: '',
        bytes: bin,
        sha256Hex: sha,
      });
      assert.equal(id.identified, true, `Failed binary ID for ${ecu.id}`);

      // Verify calibration & checksum engines
      const cal = runCalibrationAnalysisEngine({ bytes: bin, ecu: id.ecu });
      assert.equal(cal.fileState, 'FILE ORIGINAL', `Expected FILE ORIGINAL for ${ecu.id}`);

      const csum = evaluateChecksumEngine({
        bytes: bin,
        ecu: id.ecu,
        ecuIdentified: true,
      });
      assert.equal(csum.status, 'CHECKSUM VALID', `Checksum failed for ${ecu.id}: ${csum.blockedReason ?? csum.status}`);

      // Also test modified calibration roundtrip on representative export
      const modProj = makeBaseProject(ecu.id, {
        disabledDtcs: ['P0420'],
      });
      const blobRes = buildPatchedBinaryBlob(modProj, bin);
      assert.equal(blobRes.patchedBytes.byteLength, bin.byteLength, `Size altered for ${ecu.id}`);
    }
  });

  // 12. 2019-2026 Nissan Altima L34 (23703-6CA3A / 23710-6CF0A, 4,194,304 bytes) RH850 checksum verification & correction
  await step('12. 2019-2026 Nissan Altima 4MB Hitachi Gen3 RH850 (23703-6CA3A / 23710-6CF0A) STD-LE, CRC32-LE & fail-closed checks', async () => {
    const rh850Ecu = findEcuById('HITACHI RH850');

    // A) Clean 4 MB STD-LE Altima dump
    const stdLeClean = buildSampleValidRh850AltimaRom({ mode: 'std_le' });
    assert.equal(stdLeClean.byteLength, 4_194_304);
    const stdSha = await computeSha256Hex(stdLeClean);
    const idStd = runEcuIdentificationEngine({
      fileName: '237036CA3A_237106CF0A-20250309-162517.bin',
      bytes: stdLeClean,
      sha256Hex: stdSha,
    });
    assert.equal(idStd.identified, true);
    assert.equal(idStd.ecu.brandId, 'nissan');
    assert.equal(idStd.ecu.id, 'HITACHI RH850');
    assert.equal(idStd.detectedHw, '23703-6CA3A');
    assert.equal(idStd.detectedSw, '23710-6CF0A');

    const binStd = runBinaryAnalysisEngine({
      bytes: stdLeClean,
      ecu: idStd.ecu,
      ecuIdentified: true,
      hasStructuredLayout: false,
    });
    assert.equal(binStd.fileSizeValid, true);
    assert.equal(binStd.architectureMatch, true);

    const csumStdValid = evaluateChecksumEngine({
      bytes: stdLeClean,
      ecu: idStd.ecu,
      ecuIdentified: true,
    });
    assert.equal(csumStdValid.status, 'CHECKSUM VALID', csumStdValid.blockedReason ?? undefined);

    // Tamper calibration byte -> INVALID, then strict recalculate -> VALID
    const stdLeBad = new Uint8Array(stdLeClean);
    stdLeBad[0x120000] ^= 0x5a;
    const csumStdBad = evaluateChecksumEngine({
      bytes: stdLeBad,
      ecu: idStd.ecu,
      ecuIdentified: true,
    });
    assert.equal(csumStdBad.status, 'CHECKSUM INVALID');

    const fixedStd = recalculateChecksumStrict({
      sourceBytes: stdLeBad,
      project: makeBaseProject('HITACHI RH850'),
      ecu: idStd.ecu,
      ecuIdentified: true,
    });
    assert.equal(fixedStd.ok, true, fixedStd.message);
    assert.ok(fixedStd.patchedBytes);
    const csumStdFixed = evaluateChecksumEngine({
      bytes: fixedStd.patchedBytes,
      ecu: idStd.ecu,
      ecuIdentified: true,
    });
    assert.equal(csumStdFixed.status, 'CHECKSUM VALID');

    // B) Clean 4 MB CRC32-LE Altima dump + tamper/fix using detected regions
    const crcLeClean = buildSampleValidRh850AltimaRom({ mode: 'crc32_le' });
    const csumCrcValid = evaluateChecksumEngine({
      bytes: crcLeClean,
      ecu: rh850Ecu,
      ecuIdentified: true,
    });
    assert.equal(csumCrcValid.status, 'CHECKSUM VALID', csumCrcValid.blockedReason ?? undefined);
    assert.ok(csumCrcValid.romRegions.length > 0);

    const crcLeBad = new Uint8Array(crcLeClean);
    crcLeBad[0x180000] ^= 0xa5;
    const csumCrcBad = evaluateChecksumEngine({
      bytes: crcLeBad,
      ecu: rh850Ecu,
      ecuIdentified: true,
      lockedRomRegions: csumCrcValid.romRegions,
    });
    assert.equal(csumCrcBad.status, 'CHECKSUM INVALID');

    const fixedCrc = recalculateChecksumStrict({
      sourceBytes: crcLeBad,
      project: makeBaseProject('HITACHI RH850'),
      ecu: rh850Ecu,
      ecuIdentified: true,
      romRegions: csumCrcValid.romRegions,
    });
    assert.equal(fixedCrc.ok, true, fixedCrc.message);
    assert.ok(fixedCrc.patchedBytes);
    const csumCrcFixed = evaluateChecksumEngine({
      bytes: fixedCrc.patchedBytes,
      ecu: rh850Ecu,
      ecuIdentified: true,
    });
    assert.equal(csumCrcFixed.status, 'CHECKSUM VALID');

    // C) Unchecksummed 4 MB dump containing only ASCII IDs must STILL fail closed!
    const fake4Mb = new Uint8Array(4_194_304);
    for (let i = 0; i < fake4Mb.length; i++) {
      fake4Mb[i] = ((i * 73 + 19) & 0xff);
    }
    const enc = new TextEncoder();
    fake4Mb.set(enc.encode('NISSAN HITACHI 23703-6CA3A 23710-6CF0A R7F701205'), 0x100);
    const csumFake = evaluateChecksumEngine({
      bytes: fake4Mb,
      ecu: rh850Ecu,
      ecuIdentified: true,
    });
    assert.equal(csumFake.status, 'CHECKSUM UNSUPPORTED');
    assert.equal(csumFake.blockedReason, UNSUPPORTED_CHECKSUM_BLOCK_MSG);
  });

  // 13. Toyota DENSO 3UR-FE (NEC 76F0085/76F0196) native 32-bit checksums + Provisional External-Flasher Support
  await step('13. Toyota DENSO 3UR-FE (1280 KB) native 32-bit checksums & provisional external-flasher export workflow', async () => {
    const denso3UrEcu = findEcuById('DENSO 3UR-FE');
    const profile3Ur = deriveEcuSafetyProfile(denso3UrEcu);
    assert.equal(profile3Ur.checksumAlgorithm, 'denso_toyota_nec');
    assert.equal(profile3Ur.nativeChecksumCapable, true);
    assert.ok(profile3Ur.supportedFlashSizes.includes(1_015_808)); // 992 KB
    assert.ok(profile3Ur.supportedFlashSizes.includes(1_048_576)); // 1024 KB
    assert.ok(profile3Ur.supportedFlashSizes.includes(1_310_720)); // 1280 KB
    assert.ok(profile3Ur.supportedFlashSizes.includes(1_572_864)); // 1536 KB
    assert.ok(profile3Ur.supportedFlashSizes.includes(2_097_152)); // 2048 KB

    // A) Genuine 32-bit native checksums (sum0_be, sum5aa5, crc32_be) on 1280 KB 3UR-FE ROM
    for (const mode of ['sum0_be', 'sum5aa5', 'crc32_be'] as const) {
      const cleanRom = buildSampleValidToyotaDenso3UrRom({ mode });
      assert.equal(cleanRom.byteLength, 1_310_720);
      const cleanSha = await computeSha256Hex(cleanRom);

      const idRes = runEcuIdentificationEngine({
        fileName: '89661-0CF80_89663-0CC90.bin',
        bytes: cleanRom,
        sha256Hex: cleanSha,
      });
      assert.equal(idRes.identified, true);
      assert.equal(idRes.ecu.brandId, 'toyota');
      assert.equal(idRes.ecu.id, 'DENSO 3UR-FE');

      const csumValid = evaluateChecksumEngine({
        bytes: cleanRom,
        ecu: idRes.ecu,
        ecuIdentified: true,
      });
      assert.equal(
        csumValid.status,
        'CHECKSUM VALID',
        `Expected VALID for ${mode}: ${csumValid.blockedReason ?? csumValid.status}`
      );
      assert.ok(csumValid.romRegions.length > 0);
      assert.ok(!csumValid.algorithmLabel.includes('Denso DENSO'));

      // Tamper a byte -> CHECKSUM INVALID, then strict recalculate -> CHECKSUM VALID
      const dirtyRom = new Uint8Array(cleanRom);
      dirtyRom[0x50000] ^= 0x3c;
      const csumBad = evaluateChecksumEngine({
        bytes: dirtyRom,
        ecu: idRes.ecu,
        ecuIdentified: true,
        lockedRomRegions: csumValid.romRegions,
      });
      assert.equal(csumBad.status, 'CHECKSUM INVALID');

      const fixed = recalculateChecksumStrict({
        sourceBytes: dirtyRom,
        project: makeBaseProject('DENSO 3UR-FE'),
        ecu: idRes.ecu,
        ecuIdentified: true,
        romRegions: csumValid.romRegions,
      });
      assert.equal(fixed.ok, true, fixed.message);
      assert.ok(fixed.patchedBytes);
      const csumFixed = evaluateChecksumEngine({
        bytes: fixed.patchedBytes,
        ecu: idRes.ecu,
        ecuIdentified: true,
      });
      assert.equal(csumFixed.status, 'CHECKSUM VALID');
    }

    // B) Valid Toyota DENSO 3UR-FE 1280 KB dump using proprietary CVN (no auto-matched 32-bit DWORD)
    const opaque3Ur = new Uint8Array(1_310_720);
    for (let vec = 0; vec <= 0x80; vec += 0x10) {
      const disp = (0x1000 + vec - vec) >>> 1;
      const hw0 = 0x0780 | ((disp >> 16) & 0x3f);
      const hw1 = disp & 0xffff;
      opaque3Ur[vec] = hw0 & 0xff;
      opaque3Ur[vec + 1] = (hw0 >>> 8) & 0xff;
      opaque3Ur[vec + 2] = hw1 & 0xff;
      opaque3Ur[vec + 3] = (hw1 >>> 8) & 0xff;
    }
    for (let i = 0x100; i < opaque3Ur.length; i++) {
      opaque3Ur[i] = ((i * 53 + 11) & 0xff);
    }
    const enc = new TextEncoder();
    opaque3Ur.set(enc.encode('TOYOTA DENSO 89661-0CF80 89663-0CC90 3UR-FE '), 0x4000);
    opaque3Ur.fill(0xff, opaque3Ur.length - 0x2000, opaque3Ur.length - 4);
    const opaqueSha = await computeSha256Hex(opaque3Ur);
    const imp = await runFileImportEngine({
      fileName: '89663-0CC90.bin',
      bytes: opaque3Ur,
    });
    assert.equal(imp.valid, true);

    // Raw Engine F MUST still remain CHECKSUM UNSUPPORTED (never fake CHECKSUM VALID!)
    const rawEval = evaluateChecksumEngine({
      bytes: opaque3Ur,
      ecu: denso3UrEcu,
      ecuIdentified: true,
    });
    assert.equal(rawEval.status, 'CHECKSUM UNSUPPORTED');
    assert.equal(rawEval.blockedReason, UNSUPPORTED_CHECKSUM_BLOCK_MSG);
    assert.ok(!rawEval.algorithmLabel.includes('Denso DENSO'));

    // With provisionalExternalFlasher disabled -> PROGRAMMING BLOCKED
    const strictReport = evaluateWorkspaceSafetyReport({
      fileName: '89663-0CC90.bin',
      bytes: opaque3Ur,
      sha256Hex: opaqueSha,
      importResult: imp,
      activeSolutions: [],
      disabledDtcs: [],
      programmingAttestation: VALID_ATTESTATION,
      provisionalExternalFlasher: false,
    });
    assert.equal(strictReport.provisionalSupported, false);
    assert.equal(strictReport.gateStatus, 'PROGRAMMING BLOCKED');

    // With provisionalExternalFlasher enabled -> provisionally supported & PROGRAMMING READY
    const provReport = evaluateWorkspaceSafetyReport({
      fileName: '89663-0CC90.bin',
      bytes: opaque3Ur,
      sha256Hex: opaqueSha,
      importResult: imp,
      activeSolutions: [],
      disabledDtcs: [],
      programmingAttestation: VALID_ATTESTATION,
      provisionalExternalFlasher: true,
    });
    assert.equal(provReport.identification.identified, true);
    assert.equal(provReport.identification.ecu.id, 'DENSO 3UR-FE');
    assert.equal(provReport.checksumStatus, 'CHECKSUM UNSUPPORTED');
    assert.equal(provReport.provisionalSupported, true);
    assert.equal(provReport.gateStatus, 'PROGRAMMING READY');
    assert.ok(provReport.diagnostics.some((d) => d.code === 'CHECKSUM_PROFESSIONAL_EXTCS'));

    // Export in professional ext-CS mode: fixChecksum=false keeps native checksum bytes untouched & passes Engine G integrity
    const modProj = makeBaseProject('DENSO 3UR-FE', {
      disabledDtcs: ['P0420'],
    });
    const provExport = buildPatchedBinaryBlob(modProj, opaque3Ur, {
      fixChecksum: false,
      provisionalExternalFlasher: true,
    });
    assert.equal(provExport.patchedBytes.byteLength, opaque3Ur.byteLength);
    assert.ok(provExport.downloadName.includes('_PROFESSIONAL_EXTCS'));

    // Ensure non-calibration bytes & footer native checksum DWORD remain byte-identical
    for (let i = 0; i < 0x1000; i++) {
      assert.equal(provExport.patchedBytes[i], opaque3Ur[i]);
    }
    for (let i = opaque3Ur.length - 4; i < opaque3Ur.length; i++) {
      assert.equal(provExport.patchedBytes[i], opaque3Ur[i]);
    }

    const integrity = await verifyExportedBinaryIntegrity({
      inputBytes: opaque3Ur,
      exportedBytes: provExport.patchedBytes,
      project: modProj,
      ecu: denso3UrEcu,
      baselineBytes: opaque3Ur,
      provisionalExternalFlasher: true,
    });
    assert.equal(integrity.valid, true, integrity.errors.join('; '));
  });

  // 14. Universal provisional checksum & all 18 options across all verified OEM ECUs (before & now) + fail-closed UNKNOWN_ECU
  await step('14. Universal provisional checksum, all 18 options unlocked across OEM brands, prior upload recovery & UNKNOWN_ECU block', async () => {
    const enc = new TextEncoder();

    const makeOpaqueTriCoreRom = (sizeBytes: number, markerText: string): Uint8Array => {
      const buf = new Uint8Array(sizeBytes);
      // TriCore reset vector pattern (0x00, 0x00, 0x00, 0x91 / 0x0D / 0x05)
      buf[0] = 0x00;
      buf[1] = 0x00;
      buf[2] = 0x00;
      buf[3] = 0x91;
      for (let i = 0x100; i < buf.length; i++) {
        buf[i] = (i * 41 + 19) & 0xff;
      }
      buf.set(enc.encode(markerText), 0x4200);
      buf.fill(0xff, buf.length - 0x1000, buf.length - 4);
      return buf;
    };

    const oemTargets: Array<{
      ecuId: string;
      fileName: string;
      sizeBytes: number;
      marker: string;
    }> = [
      {
        ecuId: 'MG1CS003',
        fileName: 'BMW_G20_M340I_MG1CS003.bin',
        sizeBytes: 4 * 1024 * 1024,
        marker: 'BMW BOSCH MG1CS003 AURIX TC298 0261S15638 00005E14_B58 8674120 ',
      },
      {
        ecuId: 'MED17.7.2',
        fileName: 'C200_W205_MED1772_M274.bin',
        sizeBytes: 4 * 1024 * 1024,
        marker: 'MERCEDES BOSCH MED17.7.2 M274 2749027400_10SW01 ',
      },
      {
        ecuId: 'SIMOS18.1',
        fileName: 'GOLF7_GTI_SIMOS18_1.bin',
        sizeBytes: 4 * 1024 * 1024,
        marker: 'VOLKSWAGEN CONTINENTAL SIMOS18.1 5G0906259C_0005 EA888 ',
      },
      {
        ecuId: 'EDC17C50',
        fileName: 'BMW_F30_320D_EDC17C50_OBD.bin',
        sizeBytes: 2_621_440, // 2.5 MB OBD read variant of a 4 MB catalog entry
        marker: 'BMW BOSCH EDC17C50 TC1797 0281019892 1037541092_N47 ',
      },
    ];

    const hitachiSh7055 = findEcuById('HITACHI SH7055');
    for (const sol of SOLUTIONS_CATALOG) {
      const shLock = isSolutionLocked(sol, hitachiSh7055, 'pro');
      assert.equal(shLock.locked, false, `Expected ${sol.id} unlocked for HITACHI SH7055`);
    }

    for (const target of oemTargets) {
      const ecu = findEcuById(target.ecuId);
      // All 18 options unlocked regardless of petrol/diesel or supportsLaunch
      for (const sol of SOLUTIONS_CATALOG) {
        const lock = isSolutionLocked(sol, ecu, 'pro');
        assert.equal(lock.locked, false, `Expected ${sol.id} unlocked for ${target.ecuId}`);
      }

      const bytes = makeOpaqueTriCoreRom(target.sizeBytes, target.marker);
      const sha = await computeSha256Hex(bytes);
      const imp = await runFileImportEngine({ fileName: target.fileName, bytes });
      assert.equal(imp.valid, true, `${target.ecuId} import failed`);

      const binEval = runBinaryAnalysisEngine({
        bytes,
        ecu,
        ecuIdentified: true,
        hasStructuredLayout: false,
      });
      assert.equal(binEval.fileSizeValid, true, `${target.ecuId} size should be valid`);
      assert.equal(binEval.architectureMatch, true, `${target.ecuId} architecture should match`);

      // Raw checksum engine must stay CHECKSUM UNSUPPORTED (no fake CHECKSUM VALID)
      const rawCs = evaluateChecksumEngine({ bytes, ecu, ecuIdentified: true });
      assert.equal(rawCs.status, 'CHECKSUM UNSUPPORTED');

      // Provisional mode makes workspace PROGRAMMING READY
      const report = evaluateWorkspaceSafetyReport({
        fileName: target.fileName,
        bytes,
        sha256Hex: sha,
        importResult: imp,
        activeSolutions: SOLUTIONS_CATALOG.map((s) => s.id),
        disabledDtcs: ['P0420'],
        repairCompliance: VALID_COMPLIANCE,
        programmingAttestation: VALID_ATTESTATION,
        provisionalExternalFlasher: true,
      });
      assert.equal(report.identification.identified, true, `${target.ecuId} not identified`);
      assert.equal(report.identification.ecu.id, target.ecuId);
      assert.equal(report.provisionalSupported, true);
      assert.equal(report.gateStatus, 'PROGRAMMING READY');
      assert.ok(report.diagnostics.some((d) => d.code === 'CHECKSUM_PROFESSIONAL_EXTCS'));

      // Export with all 18 solutions & DTC disabled succeeds & passes Engine G integrity
      const allSolProj = makeBaseProject(target.ecuId, {
        fileName: target.fileName,
        fileSizeBytes: bytes.byteLength,
        activeSolutions: SOLUTIONS_CATALOG.map((s) => s.id),
        disabledDtcs: ['P0420'],
      });
      const exp = buildPatchedBinaryBlob(allSolProj, bytes, {
        fixChecksum: false,
        provisionalExternalFlasher: true,
      });
      assert.ok(exp.downloadName.includes('_PROFESSIONAL_EXTCS'));
      for (let i = bytes.length - 4; i < bytes.length; i++) {
        assert.equal(exp.patchedBytes[i], bytes[i]);
      }
      const integrity = await verifyExportedBinaryIntegrity({
        inputBytes: bytes,
        exportedBytes: exp.patchedBytes,
        project: allSolProj,
        ecu,
        baselineBytes: bytes,
        provisionalExternalFlasher: true,
      });
      assert.equal(integrity.valid, true, `${target.ecuId} integrity: ${integrity.errors.join('; ')}`);

      // Simulate previously uploaded binary persisted & recovered on next session/switch
      await putCachedBinary(sha, bytes, {
        fileName: target.fileName,
        ecuId: target.ecuId,
      });
      const restored = await findStoredBinaryForProject({
        ecuId: target.ecuId,
        fileName: target.fileName,
        fileSizeBytes: bytes.byteLength,
        preferredSha256: sha,
      });
      assert.ok(restored, `Expected prior uploaded binary recovery for ${target.ecuId}`);
      assert.equal(restored.sha256Hex, sha);
      assert.equal(restored.bytes.byteLength, bytes.byteLength);
    }

    // Fail-closed invariant: UNKNOWN_ECU locks all 18 options and blocks programming even with provisionalExternalFlasher=true
    for (const sol of SOLUTIONS_CATALOG) {
      const unkLock = isSolutionLocked(sol, UNKNOWN_ECU_DEFINITION, 'pro');
      assert.equal(unkLock.locked, true);
    }
    const unkBytes = new Uint8Array(1024 * 1024);
    for (let i = 0; i < unkBytes.length; i++) {
      unkBytes[i] = (i * 19 + 7) & 0xff;
    }
    const unkSha = await computeSha256Hex(unkBytes);
    const unkImp = await runFileImportEngine({ fileName: 'random_unknown.bin', bytes: unkBytes });
    const unkReport = evaluateWorkspaceSafetyReport({
      fileName: 'random_unknown.bin',
      bytes: unkBytes,
      sha256Hex: unkSha,
      importResult: unkImp,
      activeSolutions: [],
      disabledDtcs: [],
      programmingAttestation: VALID_ATTESTATION,
      provisionalExternalFlasher: true,
    });
    assert.equal(unkReport.identification.identified, false);
    assert.equal(unkReport.provisionalSupported, false);
    assert.equal(unkReport.gateStatus, 'PROGRAMMING BLOCKED');
  });

  // 15. Zero default disabled DTCs + real per-ECU OEM DTC table scanning, masking, solution-DTC linking & binary rebuilds
  await step('15. Zero default disabled DTCs, real OEM DTC table patching (LE paired & BE inline struct), baseline restore & packed binary builds', async () => {
    // A) Zero stock disabled DTCs on catalog & default project
    assert.equal(
      BASE_DTC_TABLE.some((row) => Boolean(row.stockDisabled)),
      false,
      'No DTC row should be pre-locked or disabled by default on stock ECUs'
    );
    const defaultProj = createDefaultMedgProject('test-user');
    assert.equal(defaultProj.baseDisabledDtcCount, 0);
    assert.equal(calculateDtcStats(defaultProj).turnedOff, 0);

    // B) Full BASE_DTC_TABLE structured binary patching across newer catalog codes (P2002, P20EE, P2200, P0443, U0101)
    const medgEcu = findEcuById('MEDG17.9.8');
    const stockMedg = buildAuthenticEcuBinary(makeBaseProject('MEDG17.9.8'));
    const stockMedgAnalysis = analyzeBinaryCalibrationState({ bytes: stockMedg, ecu: medgEcu });
    assert.equal(stockMedgAnalysis.isModified, false);
    assert.equal(stockMedgAnalysis.disabledDtcs.length, 0);

    const expandedCodes = ['P0443', 'P2002', 'P20EE', 'P2200', 'U0101'];
    const modMedgProj = makeBaseProject('MEDG17.9.8', {
      baseDisabledDtcCount: 0,
      disabledDtcs: expandedCodes,
    });
    const patchedMedg = patchBinaryBufferWithProject({
      sourceBytes: stockMedg,
      project: modMedgProj,
      ecu: medgEcu,
      fixChecksum: true,
      baselineBytes: stockMedg,
    });
    const reopenMedg = analyzeBinaryCalibrationState({
      bytes: patchedMedg.patchedBytes,
      ecu: medgEcu,
      baselineBytes: stockMedg,
    });
    for (const c of expandedCodes) {
      assert.ok(reopenMedg.disabledDtcs.includes(c), `Expected ${c} patched & reopened in structured table`);
    }

    // C) Bosch TriCore LE OEM ROM with paired OBD code table + fault-class mask array
    const enc = new TextEncoder();
    const boschBytes = new Uint8Array(2_097_152);
    boschBytes[0] = 0x00;
    boschBytes[1] = 0x00;
    boschBytes[2] = 0x00;
    boschBytes[3] = 0x91;
    for (let i = 0x100; i < boschBytes.length; i++) {
      boschBytes[i] = (i * 29 + 7) & 0xff;
    }
    boschBytes.set(enc.encode('BOSCH EDC17C64 TC1797 0281030511 1037539812 '), 0x4100);
    // Keep only compact 300B erased slack so we also test compact ATCAL1 fallback
    boschBytes.fill(0xff, boschBytes.length - 300, boschBytes.length - 4);

    const pairedCodes = [
      'P0101', 'P0113', 'P0191', 'P0234', 'P0299', 'P0300',
      'P0401', 'P0402', 'P0404', 'P0420', 'P0443', 'P0471',
      'P2002', 'P20EE', 'P2200', 'P2463', 'U0100', 'U0101',
    ];
    const codeTableOff = 0x140000;
    const maskTableOff = 0x140120;
    for (let i = 0; i < pairedCodes.length; i++) {
      const w = encodeCodeToObdWord(pairedCodes[i]);
      assert.ok(w !== null);
      boschBytes[codeTableOff + i * 2] = w & 0xff;
      boschBytes[codeTableOff + i * 2 + 1] = (w >>> 8) & 0xff;
      boschBytes[maskTableOff + i] = (i % 4) + 1; // realistic OEM non-zero fault classes (1..4)
    }

    const edcEcu = findEcuById('EDC17C64');
    const stockScan = scanOemDtcTable(boschBytes, edcEcu);
    assert.ok(stockScan.entries.length >= pairedCodes.length, `Scanned ${stockScan.entries.length}`);
    assert.equal(
      stockScan.entries.filter((e) => e.currentlyDisabled).length,
      0,
      'Untouched stock OEM ROM must report 0 disabled DTCs'
    );

    const edcProj = makeBaseProject('EDC17C64', {
      fileName: 'OEM_EDC17C64.bin',
      fileSizeBytes: boschBytes.byteLength,
      baseDisabledDtcCount: 0,
      activeSolutions: ['dpf'],
      disabledDtcs: ['P0420'],
    });
    const edcPatched = patchBinaryBufferWithProject({
      sourceBytes: boschBytes,
      project: edcProj,
      ecu: edcEcu,
      fixChecksum: false,
      baselineBytes: boschBytes,
    });
    assert.ok(edcPatched.appliedOemDtcDiffs > 0, 'Expected direct OEM DTC mask writes');
    assert.ok(edcPatched.mappedDtcTableCount >= pairedCodes.length);

    // Verify manual P0420 & DPF-linked P2002 / P2463 physical mask bytes became 0x00, while P0101 stayed stock
    const p0420Idx = pairedCodes.indexOf('P0420');
    const p2002Idx = pairedCodes.indexOf('P2002');
    const p2463Idx = pairedCodes.indexOf('P2463');
    const p0101Idx = pairedCodes.indexOf('P0101');
    assert.equal(edcPatched.patchedBytes[maskTableOff + p0420Idx], 0x00);
    assert.equal(edcPatched.patchedBytes[maskTableOff + p2002Idx], 0x00);
    assert.equal(edcPatched.patchedBytes[maskTableOff + p2463Idx], 0x00);
    assert.equal(edcPatched.patchedBytes[maskTableOff + p0101Idx], boschBytes[maskTableOff + p0101Idx]);

    const edcIntegrity = await verifyExportedBinaryIntegrity({
      inputBytes: boschBytes,
      exportedBytes: edcPatched.patchedBytes,
      project: edcProj,
      ecu: edcEcu,
      baselineBytes: boschBytes,
      provisionalExternalFlasher: true,
    });
    assert.equal(edcIntegrity.valid, true, edcIntegrity.errors.join('; '));

    // Re-enabling all DTCs & turning off solutions restores factory fault class bytes cleanly
    const restoredProj = makeBaseProject('EDC17C64', {
      fileName: 'OEM_EDC17C64.bin',
      fileSizeBytes: boschBytes.byteLength,
      baseDisabledDtcCount: 0,
      activeSolutions: [],
      disabledDtcs: [],
    });
    const edcRestored = patchBinaryBufferWithProject({
      sourceBytes: edcPatched.patchedBytes,
      project: restoredProj,
      ecu: edcEcu,
      fixChecksum: false,
      baselineBytes: boschBytes,
    });
    assert.equal(edcRestored.patchedBytes[maskTableOff + p0420Idx], boschBytes[maskTableOff + p0420Idx]);
    assert.equal(edcRestored.patchedBytes[maskTableOff + p2002Idx], boschBytes[maskTableOff + p2002Idx]);

    // D) Toyota Denso SH/NEC BE inline 8-byte struct OEM DTC table + native 32-bit checksum recalculation
    const densoEcu = findEcuById('DENSO 3UR-FE');
    const toyotaRom = buildSampleValidToyotaDenso3UrRom({ mode: 'crc32_be' });
    const csumToyota = evaluateChecksumEngine({
      bytes: toyotaRom,
      ecu: densoEcu,
      ecuIdentified: true,
    });
    assert.ok(csumToyota.romRegions.length > 0);

    const inlineOff = 0x080000; // safely outside checksum SUM/XOR words
    for (let i = 0; i < pairedCodes.length; i++) {
      const w = encodeCodeToObdWord(pairedCodes[i]);
      assert.ok(w !== null);
      const rec = inlineOff + i * 8;
      toyotaRom[rec + 0] = (w >>> 8) & 0xff;
      toyotaRom[rec + 1] = w & 0xff;
      toyotaRom[rec + 2] = 0x01; // enable flag
      toyotaRom[rec + 3] = 0x03; // MIL class
      toyotaRom[rec + 4] = 0x00;
      toyotaRom[rec + 5] = 0x10;
      toyotaRom[rec + 6] = 0x00;
      toyotaRom[rec + 7] = 0x01;
    }
    // Re-seal baseline checksum cleanly after adding the inline OEM DTC table
    const fixedToyotaBaseline = recalculateChecksumStrict({
      sourceBytes: toyotaRom,
      project: makeBaseProject('DENSO 3UR-FE'),
      ecu: densoEcu,
      ecuIdentified: true,
      romRegions: csumToyota.romRegions,
    });
    assert.equal(fixedToyotaBaseline.ok, true, fixedToyotaBaseline.message);
    assert.ok(fixedToyotaBaseline.patchedBytes);

    const toyotaProj = makeBaseProject('DENSO 3UR-FE', {
      baseDisabledDtcCount: 0,
      activeSolutions: ['egr'],
      disabledDtcs: ['P0420'],
    });
    const toyotaMod = patchBinaryBufferWithProject({
      sourceBytes: fixedToyotaBaseline.patchedBytes,
      project: toyotaProj,
      ecu: densoEcu,
      romRegions: csumToyota.romRegions,
      fixChecksum: true,
      baselineBytes: fixedToyotaBaseline.patchedBytes,
    });
    assert.equal(toyotaMod.nativeChecksumValid, true);
    assert.ok(toyotaMod.appliedOemDtcDiffs > 0);
    // P0401 (linked to EGR) + P0420 (manual) must have mask byte zeroed inside inline 8-byte struct
    assert.equal(toyotaMod.patchedBytes[inlineOff + pairedCodes.indexOf('P0401') * 8 + 2], 0x00);
    assert.equal(toyotaMod.patchedBytes[inlineOff + pairedCodes.indexOf('P0420') * 8 + 2], 0x00);
    assert.equal(toyotaMod.patchedBytes[inlineOff + pairedCodes.indexOf('P0101') * 8 + 2], 0x01);

    const toyotaPostCs = evaluateChecksumEngine({
      bytes: toyotaMod.patchedBytes,
      ecu: densoEcu,
      ecuIdentified: true,
      lockedRomRegions: csumToyota.romRegions,
    });
    assert.equal(toyotaPostCs.status, 'CHECKSUM VALID');

    const toyotaIntegrity = await verifyExportedBinaryIntegrity({
      inputBytes: fixedToyotaBaseline.patchedBytes,
      exportedBytes: toyotaMod.patchedBytes,
      project: toyotaProj,
      ecu: densoEcu,
      baselineBytes: fixedToyotaBaseline.patchedBytes,
      lockedRomRegions: csumToyota.romRegions,
    });
    assert.equal(toyotaIntegrity.valid, true, toyotaIntegrity.errors.join('; '));
  });

  // 16. Universal multi-architecture checksums (Bosch TriCore CRC32 / C167 MP32 / Continental CRC32), all 18 unlocked options, & OEM map patching
  await step('16. Universal Bosch TriCore, C167 Multipoint MP32, Continental CRC32 checksum correction, all 18 options & OEM map patching', async () => {
    const enc = new TextEncoder();

    const writeLe32 = (buf: Uint8Array, off: number, val: number) => {
      buf[off] = val & 0xff;
      buf[off + 1] = (val >>> 8) & 0xff;
      buf[off + 2] = (val >>> 16) & 0xff;
      buf[off + 3] = (val >>> 24) & 0xff;
    };
    const writeLe16 = (buf: Uint8Array, off: number, val: number) => {
      buf[off] = val & 0xff;
      buf[off + 1] = (val >>> 8) & 0xff;
    };

    // A) Bosch TriCore EDC17C64 (2.5 MB / 2,621,440 B) with PFLASH 0x80000000 CRC-32 pointer descriptor + real VMAX/RPM/Stage maps
    const edc17Ecu = findEcuById('EDC17C64');
    const edcSize = 2_621_440;
    const edcRom = new Uint8Array(edcSize);
    edcRom[0] = 0x1d;
    edcRom[0x100c] = 0x00;
    edcRom[0x100d] = 0x90;
    for (let i = 0x100; i < edcSize; i++) edcRom[i] = (i * 29 + 7) & 0xff;
    edcRom.set(enc.encode('BOSCH EDC17C64 04L906021E 0281030512 1037539812 '), 0x4200);
    // Embed OEM VMAX (25000 = 250 km/h pair), NMAX (24000 / 23600 = 6000 RPM 0.25x pair), & 2D torque map
    writeLe16(edcRom, 0x060000, 25000);
    writeLe16(edcRom, 0x060002, 24500);
    writeLe16(edcRom, 0x062000, 24000);
    writeLe16(edcRom, 0x062002, 23600);
    for (let k = 0; k < 8; k++) {
      writeLe16(edcRom, 0x070000 + k * 2, 1000 + k * 600);
      writeLe16(edcRom, 0x070010 + k * 2, 2000 + k * 400);
    }
    edcRom.fill(0xff, edcSize - 0x4000, edcSize - 0x2000);
    // Place TriCore PFLASH CRC-32 pointer descriptor at 0x010000 pointing to CRC @ 0x27FFFC covering [0x040000..0x27FFFF]
    const crcLoc = 0x27fffc;
    writeLe32(edcRom, 0x010000, 0x80040000);
    writeLe32(edcRom, 0x010004, 0x8027ffff);
    writeLe32(edcRom, 0x010008, 0x80000000 | crcLoc);
    writeLe32(edcRom, 0x01000c, 0x00000000);
    const { computeCrc32RangeWithSkips } = await import('../src/utils/nissanChecksum');
    const edcCrc = computeCrc32RangeWithSkips(edcRom, 0x040000, 0x27ffff, [crcLoc]);
    writeLe32(edcRom, crcLoc, edcCrc);

    const edcEval = evaluateChecksumEngine({
      bytes: edcRom,
      ecu: edc17Ecu,
      ecuIdentified: true,
    });
    assert.equal(edcEval.status, 'CHECKSUM VALID', edcEval.blockedReason ?? edcEval.status);
    assert.equal(edcEval.algorithmId, 'bosch_tricore_crc');
    assert.ok(edcEval.romRegions.length >= 1);

    // Unlock all 18 solutions across Standard & Pro plans
    for (const plan of ['standard', 'pro'] as const) {
      for (const sol of SOLUTIONS_CATALOG) {
        assert.equal(isSolutionLocked(sol, edc17Ecu, plan).locked, false);
        assert.equal(isSolutionLocked(sol, UNKNOWN_ECU_DEFINITION, plan).locked, true);
      }
    }

    // Apply Stage 2 + Torque + Speed Unlimiter + RPM Limiter + EGR Off + P0420 Off & verify real map/scalar changes + checksum recalculation
    const tunedProj = makeBaseProject('EDC17C64', {
      fileName: 'PASSAT_EDC17C64.bin',
      fileSizeBytes: edcSize,
      activeSolutions: ['egr', 'torque', 'unlock'],
      disabledDtcs: ['P0420'],
      customTunes: {
        ...DEFAULT_CUSTOM_TUNES,
        stage: { enabled: true, level: 'stage2' },
        speed: { enabled: true, limitKmh: 280, unlimited: true },
        rpm: { enabled: true, limit: 7000 },
      },
    });
    const tunedRes = recalculateChecksumStrict({
      sourceBytes: edcRom,
      project: tunedProj,
      ecu: edc17Ecu,
      ecuIdentified: true,
      romRegions: edcEval.romRegions,
      baselineBytes: edcRom,
    });
    assert.equal(tunedRes.ok, true, tunedRes.message);
    assert.ok(tunedRes.patchedBytes);
    // Verify VMAX & RPM & 2D torque map actually mutated
    const patchedVmax = tunedRes.patchedBytes[0x060000] | (tunedRes.patchedBytes[0x060001] << 8);
    const patchedRpm = tunedRes.patchedBytes[0x062000] | (tunedRes.patchedBytes[0x062001] << 8);
    const patchedMap0 = tunedRes.patchedBytes[0x070010] | (tunedRes.patchedBytes[0x070011] << 8);
    assert.equal(patchedVmax, 32000);
    assert.equal(patchedRpm, 28000);
    assert.ok(patchedMap0 > 2000, `Expected tuned map value > 2000, got ${patchedMap0}`);

    const tunedEval = evaluateChecksumEngine({
      bytes: tunedRes.patchedBytes,
      ecu: edc17Ecu,
      ecuIdentified: true,
      lockedRomRegions: edcEval.romRegions,
    });
    assert.equal(tunedEval.status, 'CHECKSUM VALID');

    const integrity = await verifyExportedBinaryIntegrity({
      inputBytes: edcRom,
      exportedBytes: tunedRes.patchedBytes,
      project: tunedProj,
      ecu: edc17Ecu,
      baselineBytes: edcRom,
      lockedRomRegions: edcEval.romRegions,
    });
    assert.equal(integrity.valid, true, integrity.errors.join('; '));

    // Reverting back to stock restores OEM scalars & map bytes cleanly
    const stockProj = makeBaseProject('EDC17C64', {
      fileName: 'PASSAT_EDC17C64.bin',
      fileSizeBytes: edcSize,
    });
    const reverted = recalculateChecksumStrict({
      sourceBytes: tunedRes.patchedBytes,
      project: stockProj,
      ecu: edc17Ecu,
      ecuIdentified: true,
      romRegions: edcEval.romRegions,
      baselineBytes: edcRom,
    });
    assert.equal(reverted.ok, true, reverted.message);
    assert.ok(reverted.patchedBytes);
    assert.equal(reverted.patchedBytes[0x060000] | (reverted.patchedBytes[0x060001] << 8), 25000);
    assert.equal(reverted.patchedBytes[0x062000] | (reverted.patchedBytes[0x062001] << 8), 24000);
    assert.equal(reverted.patchedBytes[0x070010] | (reverted.patchedBytes[0x070011] << 8), 2000);

    // B) Bosch C167 ME7.5 (512 KB / 524,288 B) with 16-byte Multipoint [start, end, sum, ~sum] descriptor
    const me7Ecu = findEcuById('ME7.5');
    const me7Size = 524_288;
    const me7Rom = new Uint8Array(me7Size);
    me7Rom[0] = 0xfa;
    me7Rom[1] = 0x00;
    for (let i = 0x100; i < me7Size; i++) me7Rom[i] = (i * 19 + 5) & 0xff;
    me7Rom.set(enc.encode('VAG BOSCH ME7.5 06A906032HN 0261207440 '), 0x4200);
    me7Rom.fill(0xff, 0x070000, 0x072000);
    // Multipoint descriptor at 0x01F000 covering [0x020000..0x07FFFF]
    writeLe32(me7Rom, 0x01f000, 0x00820000);
    writeLe32(me7Rom, 0x01f004, 0x0087ffff);
    let mpSum = 0;
    for (let a = 0x020000; a + 4 <= 0x080000; a += 4) {
      const w = (me7Rom[a] | (me7Rom[a + 1] << 8) | (me7Rom[a + 2] << 16) | (me7Rom[a + 3] << 24)) >>> 0;
      mpSum = (mpSum + w) >>> 0;
    }
    writeLe32(me7Rom, 0x01f008, mpSum);
    writeLe32(me7Rom, 0x01f00c, (~mpSum) >>> 0);

    const me7Eval = evaluateChecksumEngine({
      bytes: me7Rom,
      ecu: me7Ecu,
      ecuIdentified: true,
    });
    assert.equal(me7Eval.status, 'CHECKSUM VALID', me7Eval.blockedReason ?? me7Eval.status);
    assert.equal(me7Eval.algorithmId, 'bosch_c167_multipoint');
    assert.equal(me7Eval.romRegions[0]?.algo, 'mp32_le');

    // Tamper inside MP32 range -> CHECKSUM INVALID, then strict recalc -> CHECKSUM VALID
    const me7Bad = new Uint8Array(me7Rom);
    me7Bad[0x030000] ^= 0x5a;
    const me7BadEval = evaluateChecksumEngine({
      bytes: me7Bad,
      ecu: me7Ecu,
      ecuIdentified: true,
      lockedRomRegions: me7Eval.romRegions,
    });
    assert.equal(me7BadEval.status, 'CHECKSUM INVALID');

    const me7Fixed = recalculateChecksumStrict({
      sourceBytes: me7Bad,
      project: makeBaseProject('ME7.5'),
      ecu: me7Ecu,
      ecuIdentified: true,
      romRegions: me7Eval.romRegions,
    });
    assert.equal(me7Fixed.ok, true, me7Fixed.message);
    assert.ok(me7Fixed.patchedBytes);
    const me7Post = evaluateChecksumEngine({
      bytes: me7Fixed.patchedBytes,
      ecu: me7Ecu,
      ecuIdentified: true,
    });
    assert.equal(me7Post.status, 'CHECKSUM VALID');

    // C) Continental SIMOS18.1 (4 MB) sector CRC-32 IEEE-802.3 (LE) verification + correction
    const simosEcu = findEcuById('SIMOS18.1');
    const simosSize = 4_194_304;
    const simosRom = new Uint8Array(simosSize);
    simosRom[0] = 0x1d;
    for (let i = 0x100; i < simosSize; i++) simosRom[i] = (i * 37 + 13) & 0xff;
    simosRom.set(enc.encode('CONTINENTAL SIMOS18.1 5G0906259 8V0906259 '), 0x4200);
    const simosCrc = computeCrc32RangeWithSkips(simosRom, 0x300000, 0x3fffff, [0x3ffffc]);
    writeLe32(simosRom, 0x3ffffc, simosCrc);

    const simosEval = evaluateChecksumEngine({
      bytes: simosRom,
      ecu: simosEcu,
      ecuIdentified: true,
    });
    assert.equal(simosEval.status, 'CHECKSUM VALID', simosEval.blockedReason ?? simosEval.status);
    assert.equal(simosEval.algorithmId, 'continental_simos_crc');
  });

  // 17. DTC-off export -> re-upload round-trip recognition (Professional ExtCS + tight/tail-slack OEM ROMs + tamper guard)
  await step('17. DTC-off export & re-upload recognition (Professional ExtCS, tail 8KB slack, 192B compact slack, renamed file & tamper guard)', async () => {
    const enc = new TextEncoder();
    const makeToyotaRom = (size: number, fillSlack: (buf: Uint8Array) => void): Uint8Array => {
      const buf = new Uint8Array(size);
      for (let i = 0; i < size; i++) buf[i] = (i * 53 + (i >>> 8) * 19) & 0xff;
      buf.set(enc.encode('89663-26450 DENSO 76F0070 '), 0x10000);
      fillSlack(buf);
      return buf;
    };

    const signSum5aa5Be = (buf: Uint8Array) => {
      let sum = 0;
      for (let p = 0; p < buf.length - 4; p += 4) {
        sum = (sum + (((buf[p] << 24) | (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3]) >>> 0)) >>> 0;
      }
      const comp = (0x5aa5a55a - sum) >>> 0;
      buf[buf.length - 4] = (comp >>> 24) & 0xff;
      buf[buf.length - 3] = (comp >>> 16) & 0xff;
      buf[buf.length - 2] = (comp >>> 8) & 0xff;
      buf[buf.length - 1] = comp & 0xff;
    };

    // A) Valid native checksum (sum5aa5) exported with fixChecksum=false (Professional ExtCS) -> re-uploaded with NO baseline & renamed file
    const extRom = makeToyotaRom(512 * 1024, (b) => b.fill(0xff, 0x60000, 0x61000));
    signSum5aa5Be(extRom);
    const extRegions = autoDetectUniversalOemRegions(extRom);
    assert.ok(extRegions.length >= 1, 'Expected sum5aa5 region detected on original ROM');

    const detA = detectEcuFromFile('', extRom);
    assert.equal(detA.ecu.id, 'DENSO 76F00XX');
    const projA = makeBaseProject(detA.ecu.id, {
      fileName: '89663-26450.bin',
      fileSizeBytes: extRom.byteLength,
      softwareVersion: detA.detectedSw,
      disabledDtcs: ['P0401', 'P0420'],
    });
    const outA = buildPatchedBinaryBlob(projA, extRom, {
      romRegions: extRegions,
      baselineBytes: extRom,
      fixChecksum: false,
      provisionalExternalFlasher: true,
    });
    const reDetA = detectEcuFromFile('renamed_file.bin', outA.patchedBytes);
    assert.equal(reDetA.ecu.id, detA.ecu.id);
    assert.equal(reDetA.detectedSw, '89663-26450');
    const reAnaA = analyzeBinaryCalibrationState({
      bytes: outA.patchedBytes,
      ecu: reDetA.ecu,
      lockedRomRegions: autoDetectUniversalOemRegions(outA.patchedBytes),
    });
    assert.equal(reAnaA.isModified, true);
    assert.equal(reAnaA.source, 'atcal1');
    assert.equal(reAnaA.bodyIntegrityValid, true);
    assert.deepEqual(reAnaA.disabledDtcs, ['P0401', 'P0420']);

    // Verify tamper guard still catches external byte corruption on fixChecksum=false export
    const tamperedA = new Uint8Array(outA.patchedBytes);
    tamperedA[0x20000] ^= 0x55;
    const tamAnaA = analyzeBinaryCalibrationState({ bytes: tamperedA, ecu: reDetA.ecu });
    assert.equal(tamAnaA.bodyIntegrityValid, false);
    assert.equal(tamAnaA.source, 'atcal1_tampered');

    // Verify external flasher recalculating native checksum after ExtCS export still verifies cleanly
    const extSignedA = new Uint8Array(outA.patchedBytes);
    signSum5aa5Be(extSignedA);
    const reSignedRegions = autoDetectUniversalOemRegions(extSignedA);
    assert.ok(reSignedRegions.length >= 1);
    const reSignedAna = analyzeBinaryCalibrationState({
      bytes: extSignedA,
      ecu: reDetA.ecu,
      lockedRomRegions: reSignedRegions,
    });
    assert.equal(reSignedAna.bodyIntegrityValid, true);
    assert.equal(reSignedAna.source, 'atcal1');
    assert.deepEqual(reSignedAna.disabledDtcs, ['P0401', 'P0420']);

    // B) Tight ROM with slack ONLY in the final 8 KB (size - 0x2000..size - 0x40)
    const tailRom = makeToyotaRom(1024 * 1024, (b) => b.fill(0xff, 0xff000, 0xfff00));
    const detB = detectEcuFromFile('', tailRom);
    const projB = makeBaseProject(detB.ecu.id, {
      fileName: '89663-26450_tail.bin',
      fileSizeBytes: tailRom.byteLength,
      softwareVersion: detB.detectedSw,
      disabledDtcs: ['P0401', 'P0420', 'P2002'],
    });
    const outB = buildPatchedBinaryBlob(projB, tailRom, {
      baselineBytes: tailRom,
      fixChecksum: false,
      provisionalExternalFlasher: true,
    });
    const reAnaB = analyzeBinaryCalibrationState({ bytes: outB.patchedBytes, ecu: detB.ecu });
    assert.equal(reAnaB.isModified, true);
    assert.equal(reAnaB.source, 'atcal1');
    assert.ok(reAnaB.atcalOffset !== null && reAnaB.atcalOffset >= 0xff000);
    assert.deepEqual(reAnaB.disabledDtcs, ['P0401', 'P0420', 'P2002']);

    // C) Tight ROM with only 192B erased slack in post-boot region (0x12000..0x120C0)
    const microRom = makeToyotaRom(512 * 1024, (b) => b.fill(0xff, 0x12000, 0x120c0));
    const detC = detectEcuFromFile('', microRom);
    const projC = makeBaseProject(detC.ecu.id, {
      fileName: '89663-26450_tight.bin',
      fileSizeBytes: microRom.byteLength,
      softwareVersion: detC.detectedSw,
      disabledDtcs: ['P0401', 'P0420'],
    });
    const outC = buildPatchedBinaryBlob(projC, microRom, {
      baselineBytes: microRom,
      fixChecksum: false,
      provisionalExternalFlasher: true,
    });
    const reAnaC = analyzeBinaryCalibrationState({ bytes: outC.patchedBytes, ecu: detC.ecu });
    assert.equal(reAnaC.isModified, true);
    assert.equal(reAnaC.source, 'atcal1');
    assert.equal(reAnaC.atcalSlotSize, 160);
    assert.deepEqual(reAnaC.disabledDtcs, ['P0401', 'P0420']);

    // D) Native checksum mode (fixChecksum=true) round-trip
    const fixedOut = buildPatchedBinaryBlob(
      makeBaseProject(detA.ecu.id, {
        fileName: '89663-26450.bin',
        fileSizeBytes: extRom.byteLength,
        softwareVersion: detA.detectedSw,
        disabledDtcs: ['P0420'],
      }),
      extRom,
      {
        romRegions: extRegions,
        baselineBytes: extRom,
        fixChecksum: true,
      }
    );
    const fixedAna = analyzeBinaryCalibrationState({
      bytes: fixedOut.patchedBytes,
      ecu: detA.ecu,
      lockedRomRegions: autoDetectUniversalOemRegions(fixedOut.patchedBytes),
    });
    assert.equal(fixedAna.isModified, true);
    assert.equal(fixedAna.source, 'atcal1');
    assert.equal(fixedAna.bodyIntegrityValid, true);
    assert.equal(fixedAna.checksumSupportStatus, 'valid');
    assert.deepEqual(fixedAna.disabledDtcs, ['P0420']);
  });

  // 18. Comprehensive P0420 & multi-DTC-off across all OEM ECU architectures & table layouts
  await step('18. P0420 & all DTC-off layouts (Bosch LE >0x1F, u16 paired, Denso BE 0x01 switch, code-list, ASCII flag, CAT OFF, duplicates, second-pass & fail-closed)', async () => {
    const enc = new TextEncoder();
    const dtcWords = [
      'P0101', 'P0102', 'P0115', 'P0120', 'P0135', 'P0141',
      'P0401', 'P0420', 'P0421', 'P0422', 'P0430', 'P0431',
      'P0432', 'P0441', 'P0455', 'P2002',
    ].map((c) => ({ code: c, word: encodeCodeToObdWord(c)! }));

    const makeOemRom = (size: number, marker: string, vec: number[]): Uint8Array => {
      const buf = new Uint8Array(size);
      for (let i = 0; i < vec.length; i++) buf[i] = vec[i];
      for (let i = 0x100; i < buf.length; i++) buf[i] = (i * 53 + 17) & 0xff;
      buf.set(enc.encode(marker), 0x4100);
      return buf;
    };

    // A) Bosch TriCore LE 10-byte inline struct with error class bytes > 0x1F (0x24, 0x45) and a 0x0000 blank slot
    const boschStruct = makeOemRom(
      1024 * 1024,
      'BOSCH EDC17C64 TC1797 0281030511 1037539812 ',
      [0x00, 0x00, 0x00, 0x91]
    );
    const boschEcu = findEcuById('EDC17C64');
    const structBase = 0x48000;
    const structClasses = [0x24, 0x45, 0x12, 0x24, 0x33, 0x45, 0x24, 0x24, 0x12, 0x33, 0x45, 0x24, 0x24, 0x12, 0x33, 0x45];
    let slotIdx = 0;
    for (let i = 0; i < dtcWords.length; i++) {
      if (i === 2) {
        // Blank 0x0000 slot inside first 3 entries
        const p = structBase + slotIdx * 10;
        boschStruct.fill(0x00, p, p + 10);
        slotIdx++;
      }
      const p = structBase + slotIdx * 10;
      const w = dtcWords[i].word;
      boschStruct[p] = w & 0xff;
      boschStruct[p + 1] = (w >>> 8) & 0xff;
      boschStruct[p + 2] = 0x00;
      boschStruct[p + 3] = 0x00;
      boschStruct[p + 4] = structClasses[i];
      boschStruct[p + 5] = 0x88;
      boschStruct[p + 6] = 0xaa;
      boschStruct[p + 7] = 0xbb;
      boschStruct[p + 8] = 0xcc;
      boschStruct[p + 9] = 0xdd;
      slotIdx++;
    }
    const boschScan = scanOemDtcTable(boschStruct, boschEcu);
    assert.ok(boschScan.byCode.has('P0420'), 'Bosch 10B inline struct should map P0420');
    assert.equal(boschScan.byCode.get('P0420')![0].maskOffset! - boschScan.byCode.get('P0420')![0].codeOffset, 4);

    // Disable P0420 directly via patchBinaryBufferWithProject (even with NO slack for ATCAL1!)
    const p0420Proj = makeBaseProject('EDC17C64', { disabledDtcs: ['P0420'] });
    const boschPatched = patchBinaryBufferWithProject({
      sourceBytes: boschStruct,
      project: p0420Proj,
      ecu: boschEcu,
      fixChecksum: false,
      baselineBytes: boschStruct,
    });
    assert.equal(boschPatched.dtcVerification?.verified.includes('P0420'), true);
    assert.equal(boschPatched.dtcVerification?.stillActive.length, 0);
    const boschP0420Mask = boschScan.byCode.get('P0420')![0].maskOffset!;
    assert.equal(boschPatched.patchedBytes[boschP0420Mask], 0x00);

    // Second-pass: add P0430, verify both P0420 & P0430 are OFF; then restore P0420, verify P0420 restored & P0430 OFF
    const boschBoth = patchBinaryBufferWithProject({
      sourceBytes: boschPatched.patchedBytes,
      project: makeBaseProject('EDC17C64', { disabledDtcs: ['P0420', 'P0430'] }),
      ecu: boschEcu,
      fixChecksum: false,
      baselineBytes: boschStruct,
    });
    const boschP0430Mask = boschScan.byCode.get('P0430')![0].maskOffset!;
    assert.equal(boschBoth.patchedBytes[boschP0420Mask], 0x00);
    assert.equal(boschBoth.patchedBytes[boschP0430Mask], 0x00);
    const boschRestored = patchBinaryBufferWithProject({
      sourceBytes: boschBoth.patchedBytes,
      project: makeBaseProject('EDC17C64', { disabledDtcs: ['P0430'] }),
      ecu: boschEcu,
      fixChecksum: false,
      baselineBytes: boschStruct,
    });
    assert.equal(boschRestored.patchedBytes[boschP0420Mask], 0x24, 'P0420 should restore to original class byte');
    assert.equal(boschRestored.patchedBytes[boschP0430Mask], 0x00, 'P0430 should remain disabled');

    // Verify Engine G blocks an unpatched ROM even in provisionalExternalFlasher mode
    const unpatchedIntegrity = await verifyExportedBinaryIntegrity({
      inputBytes: boschStruct,
      exportedBytes: boschStruct, // intentionally untouched — P0420 still active!
      project: p0420Proj,
      ecu: boschEcu,
      baselineBytes: boschStruct,
      provisionalExternalFlasher: true,
    });
    assert.equal(unpatchedIntegrity.valid, false, 'Unpatched P0420 must fail integrity even in Professional ExtCS mode');
    assert.ok(unpatchedIntegrity.errors.some((e) => e.includes('P0420')));

    // B) Paired LE P-code array + 16-bit (u16) class mask array separated by > 256 KB
    const pairedU16 = makeOemRom(
      1024 * 1024,
      'BOSCH MED17.7.2 M274 2749027400_10SW01 ',
      [0x00, 0x00, 0x00, 0x91]
    );
    const medEcu = findEcuById('MED17.7.2');
    const codeArrBase = 0x30000;
    const u16MaskBase = 0x32200; // nearby u16 mask table
    for (let i = 0; i < dtcWords.length; i++) {
      const w = dtcWords[i].word;
      pairedU16[codeArrBase + i * 2] = w & 0xff;
      pairedU16[codeArrBase + i * 2 + 1] = (w >>> 8) & 0xff;
      pairedU16[u16MaskBase + i * 2] = (i % 3) + 1;
      pairedU16[u16MaskBase + i * 2 + 1] = 0x00;
    }
    const pairedScan = scanOemDtcTable(pairedU16, medEcu);
    assert.ok(pairedScan.byCode.has('P0420'), 'Paired u16 class table should map P0420');
    assert.equal(pairedScan.byCode.get('P0420')![0].maskLen, 2);

    // CAT OFF disables ALL 6 catalyst DTCs physically
    const catProj = makeBaseProject('MED17.7.2', { activeSolutions: ['cat'], disabledDtcs: [] });
    const catPatched = patchBinaryBufferWithProject({
      sourceBytes: pairedU16,
      project: catProj,
      ecu: medEcu,
      fixChecksum: false,
      baselineBytes: pairedU16,
    });
    const catVerify = verifyDtcCodesDisabledInBuffer({
      bytes: catPatched.patchedBytes,
      ecu: medEcu,
      codes: ['P0420', 'P0421', 'P0422', 'P0430', 'P0431', 'P0432'],
      baselineBytes: pairedU16,
    });
    assert.deepEqual(catVerify.stillActive, []);
    assert.equal(catVerify.verified.length, 6);

    // C) Big-Endian Denso/Hitachi paired table with UNIFORM 0x01 enable switches + duplicate P0420 shadow table
    const densoBe = makeOemRom(
      1024 * 1024,
      'TOYOTA DENSO 89663-26450 D76F0219F1 ',
      [0x00, 0x00, 0x80, 0x00]
    );
    const densoEcu = findEcuById('DENSO 3UR-FE');
    const placeBeTable = (cBase: number, mBase: number) => {
      for (let i = 0; i < dtcWords.length; i++) {
        const w = dtcWords[i].word;
        densoBe[cBase + i * 2] = (w >>> 8) & 0xff;
        densoBe[cBase + i * 2 + 1] = w & 0xff;
        densoBe[mBase + i] = 0x01; // ALL 0x01 uniform enable switch table!
      }
    };
    placeBeTable(0x40000, 0x40040); // Primary bank
    placeBeTable(0x60000, 0x60040); // Shadow bank
    const densoScan = scanOemDtcTable(densoBe, densoEcu);
    assert.equal(densoScan.byCode.get('P0420')?.length, 2, 'Both primary and shadow P0420 entries should be mapped');
    const densoPatched = patchBinaryBufferWithProject({
      sourceBytes: densoBe,
      project: makeBaseProject('DENSO 3UR-FE', { disabledDtcs: ['P0420'] }),
      ecu: densoEcu,
      fixChecksum: false,
      baselineBytes: densoBe,
    });
    assert.equal(densoPatched.patchedBytes[0x40040 + 7], 0x00);
    assert.equal(densoPatched.patchedBytes[0x60040 + 7], 0x00);
    const densoReupload = analyzeBinaryCalibrationState({
      bytes: densoPatched.patchedBytes,
      ecu: densoEcu,
      baselineBytes: densoBe,
    });
    assert.ok(densoReupload.disabledDtcs.includes('P0420'));

    // D) Sorted code-only OBD P-code list (NO parallel class table)
    const codeListRom = makeOemRom(
      512 * 1024,
      'BOSCH EDC17C50 TC1797 0281019892 1037541092 ',
      [0x00, 0x00, 0x00, 0x91]
    );
    const edc50 = findEcuById('EDC17C50');
    const listBase = 0x38000;
    for (let i = 0; i < dtcWords.length; i++) {
      const w = dtcWords[i].word;
      codeListRom[listBase + i * 2] = w & 0xff;
      codeListRom[listBase + i * 2 + 1] = (w >>> 8) & 0xff;
    }
    const listScan = scanOemDtcTable(codeListRom, edc50);
    assert.equal(listScan.byCode.get('P0420')?.[0].format, 'code_list_table');
    const listPatched = patchBinaryBufferWithProject({
      sourceBytes: codeListRom,
      project: makeBaseProject('EDC17C50', { disabledDtcs: ['P0420'] }),
      ecu: edc50,
      fixChecksum: false,
      baselineBytes: codeListRom,
    });
    assert.equal(listPatched.patchedBytes[listBase + 7 * 2], 0x00);
    assert.equal(listPatched.patchedBytes[listBase + 7 * 2 + 1], 0x00);

    // E) ASCII DTC table with comma-delimited ASCII '1'/'0' flag (P0420,1\n -> P0420,0\n) + re-upload recognition
    const asciiRom = makeOemRom(
      512 * 1024,
      'CONTINENTAL SIMOS18.1 5G0906259C_0005 ',
      [0x00, 0x00, 0x00, 0x91]
    );
    const simosEcu = findEcuById('SIMOS18.1');
    const asciiLines = ['P0101,1\n', 'P0135,1\n', 'P0401,1\n', 'P0420,1\n', 'P0430,1\n', 'P0441,1\n'];
    const asciiBytes = enc.encode('\n' + asciiLines.join(''));
    asciiRom.set(asciiBytes, 0x45000);
    const asciiPatched = patchBinaryBufferWithProject({
      sourceBytes: asciiRom,
      project: makeBaseProject('SIMOS18.1', { disabledDtcs: ['P0420'] }),
      ecu: simosEcu,
      fixChecksum: false,
      baselineBytes: asciiRom,
    });
    const asciiAfter = new TextDecoder().decode(asciiPatched.patchedBytes.subarray(0x45001, 0x45001 + 32));
    assert.ok(asciiAfter.includes('P0420,0\n'), `Expected P0420,0 in ASCII table, got: ${asciiAfter}`);
    const asciiReupload = analyzeBinaryCalibrationState({
      bytes: asciiPatched.patchedBytes,
      ecu: simosEcu,
      baselineBytes: asciiRom,
    });
    assert.ok(asciiReupload.disabledDtcs.includes('P0420'), 'ASCII P0420,0 must be recognized on re-upload');
  });

  await step('19. Gap-aligned paired class table, raw byte finder, CSV/XML/XDF parser, manual byte patches & honest diff rows', async () => {
    const enc = new TextEncoder();
    const makeRom = (size: number, sig: string, hdr: number[]): Uint8Array => {
      const buf = new Uint8Array(size).fill(0xff);
      buf.set(hdr, 0);
      buf.set(enc.encode(sig), 0x1000);
      return buf;
    };

    // A) Paired class table with isolated 0x0000 empty slot MUST keep exact index alignment for P0420
    const gapRom = makeRom(
      512 * 1024,
      'BOSCH EDC17C50 TC1797 0281019892 1037541092 ',
      [0x00, 0x00, 0x00, 0x91]
    );
    const edc50 = findEcuById('EDC17C50');
    const codeWords = [
      0x0010, 0x0011, 0x0000, // slot 2 is unused 0x0000 gap!
      0x0101, 0x0135, 0x0401, 0x0420, 0x0430, 0x0441, 0x0455,
    ];
    const codeBase = 0x30000;
    const classBase = 0x31000;
    const classBytes = [0x01, 0x02, 0x00, 0x03, 0x01, 0x04, 0x07, 0x02, 0x05, 0x01];
    for (let i = 0; i < codeWords.length; i++) {
      gapRom[codeBase + i * 2] = codeWords[i] & 0xff;
      gapRom[codeBase + i * 2 + 1] = (codeWords[i] >>> 8) & 0xff;
      gapRom[classBase + i] = classBytes[i];
    }
    const gapScan = scanOemDtcTable(gapRom, edc50);
    const p0420Gap = gapScan.byCode.get('P0420')?.[0];
    assert.ok(p0420Gap, 'P0420 must be found even across an isolated 0x0000 gap');
    assert.equal(p0420Gap.format, 'paired_class_table');
    assert.equal(p0420Gap.maskOffset, classBase + 6, 'P0420 mask offset must stay aligned at index 6');
    assert.equal(p0420Gap.originalHex, '0x07', 'Original mask byte hex must be captured verbatim');

    // B) findRawDtcByteCandidates ranks the clustered P0420 hit above isolated decoys in both LE and BE
    const candRom = makeRom(
      256 * 1024,
      'DENSO 89663-07351 ',
      [0x00, 0x00, 0x00, 0x00]
    );
    const densoEcu = findEcuById('DENSO 89663-07351');
    // Isolated decoy BE 0x0420 at 0x08000
    candRom[0x08000] = 0x04;
    candRom[0x08001] = 0x20;
    // Real BE cluster around 0x24000
    const clusterBe = [0x0101, 0x0135, 0x0401, 0x0420, 0x0430, 0x0441, 0x0455];
    for (let i = 0; i < clusterBe.length; i++) {
      candRom[0x24000 + i * 4] = (clusterBe[i] >>> 8) & 0xff;
      candRom[0x24000 + i * 4 + 1] = clusterBe[i] & 0xff;
      candRom[0x24000 + i * 4 + 2] = 0x01;
      candRom[0x24000 + i * 4 + 3] = 0x00;
    }
    const candsBe = findRawDtcByteCandidates(candRom, 'P0420', densoEcu);
    assert.ok(candsBe.length >= 2, 'Expected both clustered and decoy P0420 candidates');
    assert.equal(candsBe[0].offset, 0x2400c, 'Clustered BE P0420 hit must rank first');
    assert.ok(candsBe[0].nearbyCodeCount >= 4, 'Top candidate must show nearby OBD cluster count');

    // Also LE ranking
    candRom[0x09000] = 0x20;
    candRom[0x09001] = 0x04;
    const candsLe = findRawDtcByteCandidates(candRom, 'P0420', edc50);
    assert.ok(candsLe.some((c) => c.offset === 0x09000 && c.encoding === '16b-le'));

    // C) parseDtcDefinitionFile handles WinOLS CSV, RomRaider XML, and TunerPro XDF
    const csvPatches = parseDtcDefinitionFile('P0420,0x048010,1,0x00\nP0430;0x048012;2;0x0000\n');
    assert.equal(csvPatches.length, 2);
    assert.equal(csvPatches[0].code, 'P0420');
    assert.equal(csvPatches[0].offset, 0x048010);
    assert.equal(csvPatches[1].length, 2);

    const xmlPatches = parseDtcDefinitionFile(
      '<rom><table name="DTC P0420 Catalyst Efficiency" storageaddress="0x052104" /></rom>'
    );
    assert.equal(xmlPatches.length, 1);
    assert.equal(xmlPatches[0].code, 'P0420');
    assert.equal(xmlPatches[0].offset, 0x052104);

    const xdfPatches = parseDtcDefinitionFile(
      '<XDFCONSTANT><title>P0420 Switch</title><EMBEDDEDDATA mmedaddress="0x061234" mmedelementsizebits="16" /></XDFCONSTANT>'
    );
    assert.equal(xdfPatches.length, 1);
    assert.equal(xdfPatches[0].offset, 0x061234);
    assert.equal(xdfPatches[0].length, 2);

    // D) manualBytePatches end-to-end through patchBinaryBufferWithProject & verifyExportedBinaryIntegrity
    const customRom = makeRom(
      256 * 1024,
      'BOSCH EDC17C50 TC1797 0281019892 1037541092 ',
      [0x00, 0x00, 0x00, 0x91]
    );
    customRom[0x02a010] = 0x03; // real custom switch byte for P0420
    const manualPatches: ManualDtcBytePatch[] = [
      {
        code: 'P0420',
        offset: 0x02a010,
        length: 1,
        offValue: 0x00,
        originalHex: '03',
        source: 'manual_hex',
      },
    ];
    const proj = makeBaseProject('EDC17C50', { disabledDtcs: ['P0420'] });
    const patchedManual = patchBinaryBufferWithProject({
      sourceBytes: customRom,
      project: proj,
      ecu: edc50,
      fixChecksum: false,
      baselineBytes: customRom,
      manualBytePatches: manualPatches,
    });
    assert.equal(patchedManual.patchedBytes[0x02a010], 0x00, 'Manual byte patch must zero exact offset');
    assert.ok(patchedManual.dtcVerification?.verified.includes('P0420'));

    // Removing the manual byte patch / disabling off must cleanly restore factory byte 0x03
    const restoredProj = makeBaseProject('EDC17C50', { disabledDtcs: [] });
    const restored = patchBinaryBufferWithProject({
      sourceBytes: patchedManual.patchedBytes,
      project: restoredProj,
      ecu: edc50,
      fixChecksum: false,
      baselineBytes: customRom,
      manualBytePatches: manualPatches,
    });
    assert.equal(restored.patchedBytes[0x02a010], 0x03, 'Restoring DTC must revert exact manual byte from baseline');

    // Integrity check MUST pass when patched and FAIL when manual byte is untouched
    const okIntegrity = await verifyExportedBinaryIntegrity({
      inputBytes: customRom,
      exportedBytes: patchedManual.patchedBytes,
      project: proj,
      ecu: edc50,
      baselineBytes: customRom,
      provisionalExternalFlasher: true,
      manualBytePatches: manualPatches,
    });
    assert.equal(okIntegrity.valid, true, `Expected valid integrity for manual patch: ${okIntegrity.errors.join('; ')}`);

    const badIntegrity = await verifyExportedBinaryIntegrity({
      inputBytes: customRom,
      exportedBytes: customRom,
      project: proj,
      ecu: edc50,
      baselineBytes: customRom,
      provisionalExternalFlasher: true,
      manualBytePatches: manualPatches,
    });
    assert.equal(badIntegrity.valid, false, 'Untouched manual patch offset MUST fail integrity verification');
    assert.ok(badIntegrity.errors.some((e) => e.includes('P0420')));

    // E) buildPatchDiffRows must NEVER show fake catalog address 0x18A510 for uploaded unmapped binary
    const unmappedRows = buildPatchDiffRows(proj, [], {
      oemDtcScan: null,
      hasUploadedBinary: true,
      manualBytePatches: [],
    });
    const unmappedP0420 = unmappedRows.find((r) => r.label.includes('P0420'));
    assert.ok(unmappedP0420, 'Expected P0420 row');
    assert.equal(unmappedP0420.offset, 'NOT MAPPED');
    assert.equal(unmappedP0420.modifiedBytes, 'ATCAL1');

    const manualRows = buildPatchDiffRows(proj, [], {
      oemDtcScan: null,
      hasUploadedBinary: true,
      manualBytePatches: manualPatches,
    });
    const manualP0420 = manualRows.find((r) => r.label.includes('P0420'));
    assert.ok(manualP0420);
    assert.equal(manualP0420.offset, '0x02A010');
    assert.equal(manualP0420.originalBytes, '03');
    assert.equal(manualP0420.modifiedBytes, '00');
  });

  await step('20. ToyoLex 3 Denso Gen 1/2/3 detection, 28B inline struct, high-bit flag table, dual-table sync, quick groups & 4 MB scan guard', async () => {
    const enc = new TextEncoder();

    const makeDensoRom = (size: number, marker: string): Uint8Array => {
      const buf = new Uint8Array(size).fill(0xff);
      buf[0] = 0x00;
      buf[1] = 0x00;
      buf[2] = 0x80;
      buf[3] = 0x00;
      buf.set(enc.encode(marker), 0x1000);
      return buf;
    };

    // A) detectDensoGeneration accurately classifies Gen 1 / Gen 2 / Gen 3 + extracts CAL/HW IDs
    const gen1Rom = makeDensoRom(512 * 1024, 'TOYOTA DENSO 76F0085 89663-06E82 89661-06E82 ');
    const gen1Info = detectDensoGeneration(findEcuById('DENSO 76F00XX'), gen1Rom);
    assert.equal(gen1Info.generation, 'gen1');
    assert.equal(gen1Info.calId, '89663-06E82');
    assert.equal(gen1Info.hwId, '89661-06E82');

    const gen2Rom = makeDensoRom(2 * 1024 * 1024, 'TOYOTA DENSO D76F0219F1 89663-07351 89661-07351 ');
    const gen2Info = detectDensoGeneration(findEcuById('DENSO 89663-07351'), gen2Rom);
    assert.equal(gen2Info.generation, 'gen2');
    assert.equal(gen2Info.calId, '89663-07351');
    assert.equal(gen2Info.hwId, '89661-07351');

    const gen3Rom = makeDensoRom(4 * 1024 * 1024, 'TOYOTA DENSO R7F701202 89663-F0A10 89661-F0A10 ');
    const gen3Info = detectDensoGeneration(findEcuById('DENSO 3UR-FE'), gen3Rom);
    assert.equal(gen3Info.generation, 'gen3');
    assert.equal(gen3Info.calId, '89663-F0A10');
    assert.equal(gen3Info.hwId, '89661-F0A10');

    // B) Large-stride (28B) Denso inline struct containing high-bit flags (0x80 / 0xFF / 0x01)
    const densoEcu = findEcuById('DENSO 89663-07351');
    const structCodes = [
      'P0101', 'P0113', 'P0135', 'P0141', 'P0171', 'P0300',
      'P0401', 'P0420', 'P0430', 'P0441', 'P0455', 'P2002',
    ];
    const inline28Rom = makeDensoRom(1024 * 1024, 'TOYOTA DENSO D76F0219F1 89663-07351 ');
    const inlineBase = 0x50000;
    const inlineFlags = [0x80, 0x01, 0xff, 0x81, 0x80, 0x01, 0x80, 0x80, 0xff, 0x01, 0x80, 0x81];
    for (let i = 0; i < structCodes.length; i++) {
      const w = encodeCodeToObdWord(structCodes[i])!;
      const rec = inlineBase + i * 28;
      inline28Rom.fill(0x00, rec, rec + 28);
      inline28Rom[rec] = (w >>> 8) & 0xff;
      inline28Rom[rec + 1] = w & 0xff;
      inline28Rom[rec + 2] = inlineFlags[i];
      inline28Rom[rec + 3] = 0x00;
      inline28Rom[rec + 6] = 0xaa;
      inline28Rom[rec + 10] = 0x55;
      inline28Rom[rec + 20] = 0x33;
    }
    const inline28Scan = scanOemDtcTable(inline28Rom, densoEcu);
    const p0420Inline = inline28Scan.byCode.get('P0420')?.[0];
    assert.ok(p0420Inline, '28B Denso inline struct must detect P0420');
    assert.equal(p0420Inline.format, 'inline_struct');
    assert.equal(p0420Inline.maskOffset, inlineBase + 7 * 28 + 2);

    const inline28Patched = patchBinaryBufferWithProject({
      sourceBytes: inline28Rom,
      project: makeBaseProject('DENSO 89663-07351', { disabledDtcs: ['P0420'] }),
      ecu: densoEcu,
      fixChecksum: false,
      baselineBytes: inline28Rom,
    });
    assert.equal(inline28Patched.patchedBytes[p0420Inline.maskOffset!], 0x00);
    assert.ok(inline28Patched.dtcVerification?.verified.includes('P0420'));
    const inline28Reupload = analyzeBinaryCalibrationState({
      bytes: inline28Patched.patchedBytes,
      ecu: densoEcu,
      baselineBytes: inline28Rom,
    });
    assert.ok(inline28Reupload.disabledDtcs.includes('P0420'));

    // C) Paired class table with high-bit flag bytes (0x01, 0x80, 0x81, 0xC0, 0xFF) + dual shadow table sync
    const hiFlagRom = makeDensoRom(1024 * 1024, 'TOYOTA DENSO R7F701202 89663-F0A10 ');
    const hiFlags = [0x01, 0x80, 0x81, 0xc0, 0xff, 0x01, 0x80, 0x81, 0xc0, 0xff, 0x80, 0x01];
    const writeHiTable = (cBase: number, mBase: number) => {
      for (let i = 0; i < structCodes.length; i++) {
        const w = encodeCodeToObdWord(structCodes[i])!;
        hiFlagRom[cBase + i * 2] = (w >>> 8) & 0xff;
        hiFlagRom[cBase + i * 2 + 1] = w & 0xff;
        hiFlagRom[mBase + i] = hiFlags[i];
      }
    };
    writeHiTable(0x40000, 0x40200);
    writeHiTable(0x80000, 0x80200);

    const hiScan = scanOemDtcTable(hiFlagRom, gen3Info.generation === 'gen3' ? findEcuById('DENSO 3UR-FE') : densoEcu);
    const hiP0420Entries = hiScan.byCode.get('P0420') ?? [];
    assert.equal(hiP0420Entries.length, 2, 'Both primary and shadow high-bit flag tables must be mapped for P0420');
    assert.equal(hiP0420Entries[0].format, 'paired_class_table');

    const hiPatched = patchBinaryBufferWithProject({
      sourceBytes: hiFlagRom,
      project: makeBaseProject('DENSO 3UR-FE', { disabledDtcs: ['P0420'] }),
      ecu: findEcuById('DENSO 3UR-FE'),
      fixChecksum: false,
      baselineBytes: hiFlagRom,
    });
    assert.equal(hiPatched.patchedBytes[0x40200 + 7], 0x00, 'Primary high-bit P0420 mask must be zeroed');
    assert.equal(hiPatched.patchedBytes[0x80200 + 7], 0x00, 'Shadow high-bit P0420 mask must be zeroed');
    assert.equal(hiPatched.patchedBytes[0x40200 + 0], 0x01, 'Adjacent P0101 flag must remain untouched');

    // D) TOYOLEX_DTC_GROUPS membership checks
    const groupById = new Map(TOYOLEX_DTC_GROUPS.map((g) => [g.id, g]));
    assert.ok(groupById.get('cat_o2')?.codes.includes('P0420'));
    assert.ok(groupById.get('cat_o2')?.codes.includes('P0430'));
    assert.ok(groupById.get('egr')?.codes.includes('P0401'));
    assert.ok(groupById.get('dpf')?.codes.includes('P2002'));
    assert.ok(groupById.get('scr')?.codes.includes('P20EE'));
    assert.ok(groupById.get('sap_evap')?.codes.includes('P2440'));
    assert.ok(groupById.get('hybrid')?.codes.includes('P0A80'));

    // E) 4 MB pseudo-random benchmark: zero false positives & fast execution
    const rand4Mb = new Uint8Array(4 * 1024 * 1024);
    let seed = 0x12345678;
    for (let i = 0; i < rand4Mb.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      rand4Mb[i] = seed >>> 24;
    }
    const t0 = performance.now();
    const randScan = scanOemDtcTable(rand4Mb, findEcuById('DENSO 3UR-FE'));
    const elapsedMs = performance.now() - t0;
    assert.equal(randScan.entries.length, 0, `Expected 0 false positives on 4 MB noise, got ${randScan.entries.length}`);
    assert.ok(elapsedMs < 1000, `4 MB scan took too long: ${elapsedMs.toFixed(1)} ms`);
    console.log(`    [bench] 4 MB pseudo-random DTC scan: ${elapsedMs.toFixed(1)} ms, 0 false positives`);
  });

  await step('21. Real Toyota 89663-06E82 ToyoLex 3 byte-exact match (denso_8b_record LE, 0x00CAEC zeroed & zero ATCAL1 pollution)', async () => {
    const hexRows = [
      // 0x0000CA80 .. 0x0000CBBF (exact hex bytes from verified 89663-06E82 binary)
      '01 00 00 7A 43 03 12 01 01 00 00 7A 33 23 3D 00', // CA80
      '40 03 12 01 01 00 00 68 12 10 13 10 14 10 15 10', // CA90
      '51 03 14 01 01 00 00 6A 52 03 15 01 01 00 00 6A', // CAA0
      '53 03 14 01 01 00 00 6A 54 03 15 01 01 00 00 6A', // CAB0
      'E8 01 F4 00 C5 04 A4 F0 5C 0F 00 03 BA 0F B2 10', // CAC0
      'B4 10 4C 02 65 03 18 01 01 00 00 7A 67 03 18 01', // CAD0
      '01 00 00 7A 68 03 18 01 01 00 00 7A 20 04 94 01', // CAE0  <-- P0420 @ CAEC
      '01 00 00 7A 56 04 94 01 01 00 00 28 55 04 94 01', // CAF0
      '01 00 00 28 01 24 94 01 01 00 00 28 02 24 94 01', // CB00
      '01 00 00 28 20 24 94 01 01 00 00 28 19 24 94 01', // CB10
      '01 00 00 28 3E 04 94 01 01 00 00 28 3F 04 94 01', // CB20
      '01 00 00 28 41 04 94 01 01 00 00 28 41 04 94 01', // CB30  <-- P0441 x2
      '01 00 00 28 51 04 94 01 01 00 00 28 51 04 94 01', // CB40  <-- P0451 x2
      '01 00 00 28 41 04 94 01 01 00 00 78 08 7A 08 00', // CB50  <-- P0441 #3
      '52 04 94 01 01 00 00 3A 53 04 94 01 01 00 00 3A', // CB60  <-- P0452, P0453 (shifted!)
      '0A 17 E1 FA 00 05 42 01 01 00 00 7A 2E 00 00 03', // CB70
      '7A 00 27 07 20 00 12 00 1F 00 00 00 00 05 42 01', // CB80
      '01 00 00 7A F4 00 3D 00 04 05 51 01 00 00 00 32', // CB90
      '05 05 33 01 01 00 00 78 0A 05 33 01 01 00 00 78', // CBA0
      '0B 05 89 01 01 00 00 78 33 0B 2E 00 60 05 96 01', // CBB0
    ];

    const rom = new Uint8Array(512 * 1024).fill(0xff);
    // Marker text similar to 89663-06E82
    rom.set(new TextEncoder().encode('DENSO 76F0085 89663-06E82 89661-06E82 '), 0x1000);
    // Write exact CA80..CBBF block
    hexRows.forEach((row, rIdx) => {
      const vals = row.trim().split(/\s+/).map((h) => parseInt(h, 16));
      for (let c = 0; c < vals.length; c++) {
        rom[0xca80 + rIdx * 16 + c] = vals[c];
      }
    });

    const ecu = findEcuById('DENSO 76F00XX');
    const scan = scanOemDtcTable(rom, ecu);
    const p0420 = scan.byCode.get('P0420');
    assert.ok(p0420 && p0420.length === 1, 'Expected exact single P0420 denso_8b_record hit');
    assert.equal(p0420[0].format, 'denso_8b_record');
    assert.equal(p0420[0].endianness, 'le');
    assert.equal(p0420[0].codeOffset, 0xcaec);
    assert.equal(p0420[0].maskOffset, 0xcaec);
    assert.equal(p0420[0].maskLen, 8);
    assert.equal(p0420[0].originalHex, '20 04 94 01 01 00 00 7A');
    assert.equal(scan.byCode.has('P2004'), false, 'LE 20 04 must never be misread as BE P2004');
    assert.equal(scan.byCode.get('P0441')?.length, 3, 'All 3 duplicate P0441 records must be mapped');
    assert.equal(scan.byCode.get('P0451')?.length, 2, 'Both duplicate P0451 records must be mapped');
    assert.ok(scan.byCode.get('P0452')?.some((e) => e.codeOffset === 0xcb60), 'Shifted P0452 must be mapped');
    assert.ok(scan.byCode.get('P0456')?.some((e) => e.codeOffset === 0xcaf4), 'P0456 must be mapped');
    assert.ok(scan.byCode.get('P2401')?.some((e) => e.codeOffset === 0xcb04), 'P2401 must be mapped');

    // Disable P0420 -> MUST match ToyoLex 3 byte-for-byte with ZERO ATCAL1 written in 0xFF space!
    const p0420Proj = makeBaseProject('DENSO 76F00XX', {
      softwareVersion: '89663-06E82',
      disabledDtcs: ['P0420'],
    });
    const patched = patchBinaryBufferWithProject({
      sourceBytes: rom,
      project: p0420Proj,
      ecu,
      fixChecksum: false,
      baselineBytes: rom,
    });

    assert.equal(patched.atcalOffset, null, 'Clean direct OEM DTC patch MUST NOT write ATCAL1 into 0xFF flash space');
    const diffOffsets: number[] = [];
    for (let i = 0; i < rom.length; i++) {
      if (patched.patchedBytes[i] !== rom[i]) diffOffsets.push(i);
    }
    assert.deepEqual(
      diffOffsets,
      [0xcaec, 0xcaed, 0xcaee, 0xcaef, 0xcaf0, 0xcaf3],
      'ONLY the non-zero bytes inside P0420 at 0x00CAEC..0x00CAF3 may change — identical to ToyoLex 3!'
    );
    for (let off = 0xcaec; off <= 0xcaf3; off++) {
      assert.equal(patched.patchedBytes[off], 0x00);
    }

    // Re-upload patched file with baseline -> detects P0420 disabled cleanly without ATCAL1!
    const reAna = analyzeBinaryCalibrationState({
      bytes: patched.patchedBytes,
      ecu,
      baselineBytes: rom,
    });
    assert.equal(reAna.isModified, true);
    assert.equal(reAna.source, 'baseline_diff');
    assert.ok(reAna.disabledDtcs.includes('P0420'));

    // Re-enabling P0420 restores original 8 bytes verbatim
    const restored = patchBinaryBufferWithProject({
      sourceBytes: patched.patchedBytes,
      project: makeBaseProject('DENSO 76F00XX', { softwareVersion: '89663-06E82', disabledDtcs: [] }),
      ecu,
      fixChecksum: false,
      baselineBytes: rom,
    });
    assert.deepEqual(
      Array.from(restored.patchedBytes.subarray(0xcaec, 0xcaf4)),
      [0x20, 0x04, 0x94, 0x01, 0x01, 0x00, 0x00, 0x7a]
    );

    // Disabling P0441 zeros ALL 3 occurrences (CB34, CB3C, CB54) cleanly with zero ATCAL1
    const p0441Patched = patchBinaryBufferWithProject({
      sourceBytes: rom,
      project: makeBaseProject('DENSO 76F00XX', { softwareVersion: '89663-06E82', disabledDtcs: ['P0441'] }),
      ecu,
      fixChecksum: false,
      baselineBytes: rom,
    });
    assert.equal(p0441Patched.atcalOffset, null);
    for (const recOff of [0xcb34, 0xcb3c, 0xcb54]) {
      for (let b = 0; b < 8; b++) {
        assert.equal(p0441Patched.patchedBytes[recOff + b], 0x00);
      }
    }

    // Engine G integrity check passes cleanly on the ToyoLex 3–identical export
    const integrity = await verifyExportedBinaryIntegrity({
      inputBytes: rom,
      exportedBytes: patched.patchedBytes,
      project: p0420Proj,
      ecu,
      baselineBytes: rom,
      provisionalExternalFlasher: true,
    });
    assert.equal(integrity.valid, true, integrity.errors.join('; '));
  });

  await step('22. 89663-06E8200 CAT-off & EVAP-off Solutions Matrix clean patch (no ATCAL1, real Hex Diff, re-upload detects CAT OFF)', async () => {
    const hexRows = [
      '01 00 00 7A 43 03 12 01 01 00 00 7A 33 23 3D 00', // CA80
      '40 03 12 01 01 00 00 68 12 10 13 10 14 10 15 10', // CA90
      '51 03 14 01 01 00 00 6A 52 03 15 01 01 00 00 6A', // CAA0
      '53 03 14 01 01 00 00 6A 54 03 15 01 01 00 00 6A', // CAB0
      'E8 01 F4 00 C5 04 A4 F0 5C 0F 00 03 BA 0F B2 10', // CAC0
      'B4 10 4C 02 65 03 18 01 01 00 00 7A 67 03 18 01', // CAD0
      '01 00 00 7A 68 03 18 01 01 00 00 7A 20 04 94 01', // CAE0  <-- P0420 @ CAEC
      '01 00 00 7A 56 04 94 01 01 00 00 28 55 04 94 01', // CAF0  <-- P0456 @ CAF4, P0455 @ CAFC
      '01 00 00 28 01 24 94 01 01 00 00 28 02 24 94 01', // CB00
      '01 00 00 28 20 24 94 01 01 00 00 28 19 24 94 01', // CB10
      '01 00 00 28 3E 04 94 01 01 00 00 28 3F 04 94 01', // CB20
      '01 00 00 28 41 04 94 01 01 00 00 28 41 04 94 01', // CB30  <-- P0441 x2
      '01 00 00 28 51 04 94 01 01 00 00 28 51 04 94 01', // CB40  <-- P0451 x2
      '01 00 00 28 41 04 94 01 01 00 00 78 08 7A 08 00', // CB50  <-- P0441 #3
      '52 04 94 01 01 00 00 3A 53 04 94 01 01 00 00 3A', // CB60  <-- P0452, P0453
      '0A 17 E1 FA 00 05 42 01 01 00 00 7A 2E 00 00 03', // CB70
      '7A 00 27 07 20 00 12 00 1F 00 00 00 00 05 42 01', // CB80
      '01 00 00 7A F4 00 3D 00 04 05 51 01 00 00 00 32', // CB90
      '05 05 33 01 01 00 00 78 0A 05 33 01 01 00 00 78', // CBA0
      '0B 05 89 01 01 00 00 78 33 0B 2E 00 60 05 96 01', // CBB0
    ];

    const rom = new Uint8Array(512 * 1024).fill(0xff);
    rom.set(new TextEncoder().encode('DENSO 76F0085 89663-06E8200 89661-06R40 '), 0x1000);
    hexRows.forEach((row, rIdx) => {
      const vals = row.trim().split(/\s+/).map((h) => parseInt(h, 16));
      for (let c = 0; c < vals.length; c++) {
        rom[0xca80 + rIdx * 16 + c] = vals[c];
      }
    });

    const detected = detectEcuFromFile('89663-06E8200.bin', rom);
    assert.equal(detected.ecu.id, 'DENSO 76F00XX');
    const ecu = detected.ecu;
    const scan = scanOemDtcTable(rom, ecu);
    assert.ok(scan.entries.length >= 10, `Expected >= 10 DTC entries, got ${scan.entries.length}`);

    // Capability scanner must keep CAT unlocked & binary_verified (1 / 6 DTCs found)
    const caps = evaluateSolutionCapabilities({
      ecu,
      detectedSw: detected.detectedSw,
      oemDtcScan: scan,
    });
    assert.equal(caps.cat.supported, true);
    assert.equal(caps.cat.source, 'binary_verified');
    assert.equal(caps.cat.presentDtcCount, 1);

    // Enable CAT solution directly (without manually adding P0420 to disabledDtcs)
    const catProj = makeBaseProject(ecu.id, {
      fileName: '89663-06E8200.bin',
      softwareVersion: detected.detectedSw,
      activeSolutions: ['cat'],
      disabledDtcs: [],
    });

    // Hex Diff must show real 0x00CAEC bytes for CAT OFF (P0420), never synthetic 0x0A8900
    const diffRows = buildPatchDiffRows(catProj, [], {
      oemDtcScan: scan,
      hasUploadedBinary: true,
    });
    const catDiff = diffRows.find((r) => r.offset === '0x00CAEC');
    assert.ok(catDiff, `Expected real 0x00CAEC row in Hex Diff, got: ${JSON.stringify(diffRows)}`);
    assert.equal(catDiff.label, 'CAT OFF (P0420)');
    assert.equal(catDiff.originalBytes, '20 04 94 01 01 00 00 7A');
    assert.equal(catDiff.modifiedBytes, '00 00 00 00 00 00 00 00');
    assert.equal(diffRows.some((r) => r.offset === '0x0A8900'), false);

    // Patching with activeSolutions: ['cat'] must match ToyoLex 3 byte-for-byte with ZERO ATCAL1 pollution
    const catPatched = patchBinaryBufferWithProject({
      sourceBytes: rom,
      project: catProj,
      ecu,
      fixChecksum: false,
      baselineBytes: rom,
    });
    assert.equal(catPatched.atcalOffset, null, 'CAT-only direct OEM DTC patch MUST NOT pollute flash with ATCAL1');
    assert.ok(catPatched.dtcVerification?.verified.includes('P0420'));
    assert.equal(catPatched.dtcVerification?.stillActive.length, 0);

    const diffOffsets: number[] = [];
    for (let i = 0; i < rom.length; i++) {
      if (catPatched.patchedBytes[i] !== rom[i]) diffOffsets.push(i);
    }
    assert.deepEqual(
      diffOffsets,
      [0xcaec, 0xcaed, 0xcaee, 0xcaef, 0xcaf0, 0xcaf3],
      'ONLY P0420 at 0x00CAEC..0x00CAF3 may change when CAT is disabled on 89663-06E8200'
    );

    // Same clean zero-ATCAL1 result even when baselineBytes is omitted/null (must fall back to sourceBytes)
    const catPatchedNoBaseline = patchBinaryBufferWithProject({
      sourceBytes: rom,
      project: catProj,
      ecu,
      fixChecksum: false,
      baselineBytes: null,
    });
    assert.equal(catPatchedNoBaseline.atcalOffset, null, 'CAT patch without baselineBytes MUST NOT write ATCAL1');
    assert.ok(catPatchedNoBaseline.dtcVerification?.verified.includes('P0420'));
    assert.deepEqual(
      Array.from(catPatchedNoBaseline.patchedBytes.subarray(0xcaec, 0xcaf4)),
      [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]
    );
    assert.deepEqual(Array.from(catPatchedNoBaseline.patchedBytes), Array.from(catPatched.patchedBytes));

    // Re-uploading the clean CAT-off binary detects BOTH P0420 disabled AND cat solution active!
    const reAna = analyzeBinaryCalibrationState({
      bytes: catPatched.patchedBytes,
      ecu,
      baselineBytes: rom,
    });
    assert.equal(reAna.isModified, true);
    assert.equal(reAna.hasCalibrationRecord, false);
    assert.ok(reAna.disabledDtcs.includes('P0420'));
    assert.ok(reAna.activeSolutions.includes('cat'), 'Single-bank P0420 CAT-off must be recognized as CAT active');

    // Engine G integrity check passes cleanly on the clean CAT-off export
    const catIntegrity = await verifyExportedBinaryIntegrity({
      inputBytes: rom,
      exportedBytes: catPatched.patchedBytes,
      project: catProj,
      ecu,
      baselineBytes: rom,
      provisionalExternalFlasher: true,
    });
    assert.equal(catIntegrity.valid, true, catIntegrity.errors.join('; '));

    // CAT + EVAP together cleanly zero P0420 + all EVAP records with ZERO ATCAL1
    const catEvapPatched = patchBinaryBufferWithProject({
      sourceBytes: rom,
      project: makeBaseProject(ecu.id, {
        softwareVersion: detected.detectedSw,
        activeSolutions: ['cat', 'evap'],
      }),
      ecu,
      fixChecksum: false,
      baselineBytes: rom,
    });
    assert.equal(catEvapPatched.atcalOffset, null);
    for (const off of [0xcaec, 0xcaf4, 0xcafc, 0xcb34, 0xcb3c, 0xcb54]) {
      for (let b = 0; b < 8; b++) {
        assert.equal(catEvapPatched.patchedBytes[off + b], 0x00);
      }
    }

    // Solutions with 0 linked DTCs (e.g. IMMO) must still fall back to ATCAL1 envelope
    const immoPatched = patchBinaryBufferWithProject({
      sourceBytes: rom,
      project: makeBaseProject(ecu.id, {
        softwareVersion: detected.detectedSw,
        activeSolutions: ['immo'],
      }),
      ecu,
      fixChecksum: false,
      baselineBytes: rom,
    });
    assert.ok(immoPatched.atcalOffset !== null);
  });

  await step('23. Universal CAT-off across any petrol/hybrid ECU (large 650+ entry table, Denso alt attrHi, P0420-P0424/P0430-P0434, never falsely locked)', async () => {
    // 1) Full 10-code SAE J2012 catalyst monitor coverage
    const catDef = SOLUTIONS_CATALOG.find((s) => s.id === 'cat')!;
    for (const c of ['P0420', 'P0421', 'P0422', 'P0423', 'P0424', 'P0430', 'P0431', 'P0432', 'P0433', 'P0434']) {
      assert.ok(catDef.linkedDtcs.includes(c), `Expected ${c} in cat.linkedDtcs`);
    }

    // 2) Petrol ECU whose raw scan found >=10 non-CAT codes must NEVER falsely lock CAT
    const petrolEcu = findEcuById('DENSO 76F00XX');
    const dieselEcu = findEcuById('DENSO 76F00XX D4D');
    const nonCatCodes = [
      'P0101', 'P0102', 'P0103', 'P0113', 'P0118',
      'P0122', 'P0123', 'P0131', 'P0132', 'P0171',
    ];
    const mockEntries = nonCatCodes.map((code, i) => ({
      code,
      manufacturerHex: `0x0${(0x101 + i).toString(16).toUpperCase()}`,
      codeOffset: 0x10000 + i * 8,
      maskOffset: 0x10000 + i * 8,
      maskLen: 8 as const,
      maskOffValue: 0x00,
      endianness: 'le' as const,
      format: 'denso_8b_record' as const,
      currentlyDisabled: false,
    }));
    const mockScan = {
      entries: mockEntries,
      byCode: new Map(mockEntries.map((e) => [e.code, [e]])),
      tableCount: 1,
      formatLabel: 'Mock Non-CAT',
    };
    const petrolCaps = evaluateSolutionCapabilities({
      ecu: petrolEcu,
      detectedSw: '89663-06E82',
      oemDtcScan: mockScan,
    });
    assert.equal(petrolCaps.cat.supported, true, 'CAT must never be falsely locked on a petrol ECU');
    assert.equal(petrolCaps.cat.source, 'catalog_default');
    assert.equal(petrolCaps.egr.supported, false, 'EGR must stay locked when absent in binary scan');

    const dieselCaps = evaluateSolutionCapabilities({
      ecu: dieselEcu,
      oemDtcScan: mockScan,
    });
    assert.equal(dieselCaps.cat.supported, false, 'CAT must stay locked on a diesel ECU');
    assert.equal(dieselCaps.cat.reason, 'Petrol ECU only');

    // 3) Large 650-entry sorted Bosch/Continental paired class table with P0420/P0430 past index 512
    const med17Ecu = findEcuById('MED17.7.2');
    const largeRom = new Uint8Array(1024 * 1024).fill(0xff);
    largeRom.set(new TextEncoder().encode('BOSCH MED17.7.2 0261S09123 1037543210 '), 0x4200);
    const codeTableOff = 0x040000;
    const count = 650;
    const maskTableOff = codeTableOff + count * 2;
    const p0420Idx = 590;
    const p0423Idx = 593;
    const p0430Idx = 606;
    const p0434Idx = 610;
    for (let i = 0; i < count; i++) {
      // Sorted valid OBD P-codes spanning 0x0101..0x04FF (past the old 512 limit!)
      let w = 0x0101 + i;
      if (i === p0420Idx) w = 0x0420;
      else if (i === p0423Idx) w = 0x0423;
      else if (i === p0430Idx) w = 0x0430;
      else if (i === p0434Idx) w = 0x0434;
      else if (w >= 0x0420 && w <= 0x0434) w = 0x0440 + (i % 0x20);
      if (i > 0 && i < p0420Idx) w = 0x0101 + Math.floor((i * 0x2f0) / p0420Idx);
      if (i > p0420Idx && i < p0423Idx) w = 0x0421 + (i - p0420Idx - 1) % 2;
      if (i > p0423Idx && i < p0430Idx) w = 0x0424 + (i - p0423Idx - 1) % 5;
      if (i > p0430Idx && i < p0434Idx) w = 0x0431 + (i - p0430Idx - 1) % 3;
      if (i > p0434Idx) w = 0x0440 + (i - p0434Idx);
      largeRom[codeTableOff + i * 2] = w & 0xff;
      largeRom[codeTableOff + i * 2 + 1] = (w >>> 8) & 0xff;
      largeRom[maskTableOff + i] = (i % 3) + 1; // 1, 2, 3 fault classes
    }

    const largeScan = scanOemDtcTable(largeRom, med17Ecu);
    assert.ok(largeScan.byCode.has('P0420'), 'P0420 at index 590 must NOT be truncated');
    assert.ok(largeScan.byCode.has('P0423'), 'P0423 at index 593 must NOT be truncated');
    assert.ok(largeScan.byCode.has('P0430'), 'P0430 at index 606 must NOT be truncated');
    assert.ok(largeScan.byCode.has('P0434'), 'P0434 at index 610 must NOT be truncated');

    const largeCatPatched = patchBinaryBufferWithProject({
      sourceBytes: largeRom,
      project: makeBaseProject('MED17.7.2', { activeSolutions: ['cat'], disabledDtcs: [] }),
      ecu: med17Ecu,
      fixChecksum: false,
      baselineBytes: largeRom,
    });
    assert.equal(largeCatPatched.atcalOffset, null, 'Large table CAT-off must be clean with zero ATCAL1');
    assert.equal(largeCatPatched.patchedBytes[maskTableOff + p0420Idx], 0x00);
    assert.equal(largeCatPatched.patchedBytes[maskTableOff + p0423Idx], 0x00);
    assert.equal(largeCatPatched.patchedBytes[maskTableOff + p0430Idx], 0x00);
    assert.equal(largeCatPatched.patchedBytes[maskTableOff + p0434Idx], 0x00);
    assert.equal(largeCatPatched.patchedBytes[maskTableOff + 10], largeRom[maskTableOff + 10]);

    // 4) Alternate Denso 8-byte record format (attrHi = 0x02) clustered with catalog DTCs
    const altDenso = new Uint8Array(512 * 1024).fill(0xff);
    altDenso.set(new TextEncoder().encode('DENSO 76F0070 89663-33B10 '), 0x1000);
    const altRecords: Array<[number, number, number, number]> = [
      [0x0340, 0x12, 0x02, 0x68],
      [0x0351, 0x14, 0x02, 0x6a],
      [0x0420, 0x94, 0x02, 0x7a],
      [0x0430, 0x94, 0x02, 0x7a],
      [0x0441, 0x94, 0x02, 0x28],
    ];
    altRecords.forEach(([w, attrLo, attrHi, cls], idx) => {
      const off = 0x020000 + idx * 8;
      altDenso[off + 0] = w & 0xff;
      altDenso[off + 1] = (w >>> 8) & 0xff;
      altDenso[off + 2] = attrLo;
      altDenso[off + 3] = attrHi;
      altDenso[off + 4] = 0x01;
      altDenso[off + 5] = 0x00;
      altDenso[off + 6] = 0x00;
      altDenso[off + 7] = cls;
    });
    const altPatched = patchBinaryBufferWithProject({
      sourceBytes: altDenso,
      project: makeBaseProject('DENSO 76F00XX', { activeSolutions: ['cat'], disabledDtcs: [] }),
      ecu: petrolEcu,
      fixChecksum: false,
      baselineBytes: altDenso,
    });
    assert.equal(altPatched.atcalOffset, null);
    for (const off of [0x020000 + 2 * 8, 0x020000 + 3 * 8]) {
      for (let b = 0; b < 8; b++) {
        assert.equal(altPatched.patchedBytes[off + b], 0x00);
      }
    }
    // Unrelated P0340 must remain untouched
    assert.equal(altPatched.patchedBytes[0x020000], 0x40);
    assert.equal(altPatched.patchedBytes[0x020001], 0x03);
  });

  await step('24. ToyoLex 3 exact CAT-off match on 89663-06E8200 (all 9 catalyst + B1S2 O2/heater records zeroed, upstream S1 & P0607/P102D untouched, zero ATCAL1)', async () => {
    const rom = new Uint8Array(0xf8000).fill(0xff); // 1,015,808 bytes
    rom.set(new TextEncoder().encode('DENSO 76F0085 89663-06E8200 89661-06R40 '), 0x1000);
    const writeRows = (base: number, rows: string[]) => {
      rows.forEach((row, rIdx) => {
        const vals = row.trim().split(/\s+/).map((h) => parseInt(h, 16));
        for (let c = 0; c < vals.length; c++) rom[base + rIdx * 16 + c] = vals[c];
      });
    };

    // Screenshot 4: 0x00C540..0x00C55F (P0038 @ C548, P0037 @ C550, P102D @ C558 kept)
    writeRows(0xc540, [
      '99 7B FF FF BE 7B FF FF 38 00 27 01 01 00 00 7A',
      '37 00 27 01 01 00 00 7A 2D 10 89 01 01 00 00 7A',
    ]);
    // Screenshots 2 & 3: 0x00C830..0x00C85F (P0137 @ C830, P0138 @ C838, P0607 @ C840 kept, P0136 @ C848, P0137 @ C850, P013A @ C858)
    writeRows(0xc830, [
      '37 01 27 01 01 00 00 78 38 01 27 01 01 00 00 78',
      '07 06 63 01 01 00 00 7A 36 01 27 01 01 00 00 78',
      '37 01 27 01 01 00 00 78 3A 01 27 01 01 00 00 7A',
    ]);
    // Screenshot 1: 0x00C960..0x00C99F (P0141 @ C960 zeroed; upstream S1 P014C/P014D/P015A/P015B @ C984..C99C kept!)
    writeRows(0xc960, [
      '41 01 27 01 01 00 00 78 FF FF 00 00 3E 36 FF FF',
      '40 36 FF FF 3A 36 FF FF 3C 36 FF FF 08 00 05 00',
      '07 00 04 00 4C 01 21 01 01 00 00 78 4D 01 21 01',
      '01 00 00 78 5A 01 21 01 01 00 00 78 5B 01 21 01',
      '01 00 00 78 00 00 00 00 00 00 00 00 00 00 00 00',
    ]);
    // Verified 89663-06E82 block: 0x00CAD0..0x00CAF7 (P0420 @ CAEC)
    writeRows(0xcad0, [
      'B4 10 4C 02 65 03 18 01 01 00 00 7A 67 03 18 01',
      '01 00 00 7A 68 03 18 01 01 00 00 7A 20 04 94 01',
      '01 00 00 7A 56 04 94 01 01 00 00 28 55 04 94 01',
      '01 00 00 28 01 24 94 01 01 00 00 28 02 24 94 01',
    ]);

    const detected = detectEcuFromFile('89663-06E8200.bin', rom);
    const ecu = detected.ecu;
    const catProj = makeBaseProject(ecu.id, {
      fileName: '89663-06E8200.bin',
      softwareVersion: detected.detectedSw,
      activeSolutions: ['cat'],
      disabledDtcs: [],
    });

    const patched = patchBinaryBufferWithProject({
      sourceBytes: rom,
      project: catProj,
      ecu,
      fixChecksum: false,
      baselineBytes: rom,
    });
    assert.equal(patched.atcalOffset, null, 'Must never write ATCAL1 into 0xFF flash space');

    const zeroedRecords = [
      0xc548, // P0038
      0xc550, // P0037
      0xc830, // P0137 #1
      0xc838, // P0138
      0xc848, // P0136
      0xc850, // P0137 #2
      0xc858, // P013A
      0xc960, // P0141
      0xcaec, // P0420
    ];
    for (const off of zeroedRecords) {
      assert.deepEqual(
        Array.from(patched.patchedBytes.subarray(off, off + 8)),
        [0, 0, 0, 0, 0, 0, 0, 0],
        `Expected 0x${off.toString(16).toUpperCase()} zeroed identically to ToyoLex 3`
      );
    }

    const keptRecords = [
      0xc558, // P102D
      0xc840, // P0607
      0xc984, // P014C (upstream S1)
      0xc98c, // P014D (upstream S1)
      0xc994, // P015A (upstream S1)
      0xc99c, // P015B (upstream S1)
      0xcaf4, // P0456 (EVAP)
    ];
    for (const off of keptRecords) {
      assert.deepEqual(
        Array.from(patched.patchedBytes.subarray(off, off + 8)),
        Array.from(rom.subarray(off, off + 8)),
        `Expected unrelated / upstream S1 record 0x${off.toString(16).toUpperCase()} untouched`
      );
    }

    // Confirm ZERO bytes changed anywhere outside the 9 exact ToyoLex 3 records
    const allowedDiffSet = new Set<number>();
    for (const off of zeroedRecords) {
      for (let b = 0; b < 8; b++) allowedDiffSet.add(off + b);
    }
    for (let i = 0; i < rom.length; i++) {
      if (patched.patchedBytes[i] !== rom[i]) {
        assert.ok(allowedDiffSet.has(i), `Unexpected byte change at 0x${i.toString(16).toUpperCase()}`);
      }
    }

    // Verify clean re-upload detection
    const reAna = analyzeBinaryCalibrationState({
      bytes: patched.patchedBytes,
      ecu,
      baselineBytes: rom,
    });
    assert.ok(reAna.activeSolutions.includes('cat'));
    for (const c of ['P0037', 'P0038', 'P0136', 'P0137', 'P0138', 'P013A', 'P0141', 'P0420']) {
      assert.ok(reAna.disabledDtcs.includes(c), `Expected ${c} detected disabled on re-upload`);
    }

    // Also verify without baselineBytes -> still zero ATCAL1 and identical output
    const noBase = patchBinaryBufferWithProject({
      sourceBytes: rom,
      project: catProj,
      ecu,
      fixChecksum: false,
      baselineBytes: null,
    });
    assert.equal(noBase.atcalOffset, null);
    assert.deepEqual(Array.from(noBase.patchedBytes), Array.from(patched.patchedBytes));
  });

  console.log(`\nALL ${passed} ECU ENGINEERING SAFETY TESTS PASSED.`);
}

runTests().catch((err) => {
  console.error('TEST SUITE FAILED:', err);
  process.exit(1);
});
