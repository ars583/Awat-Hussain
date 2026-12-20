import assert from 'node:assert/strict';
import {
  ALL_ECUS,
  DEFAULT_CUSTOM_TUNES,
  ORIGINAL_FILES_LIBRARY,
  SOLUTIONS_CATALOG,
  UNKNOWN_ECU_DEFINITION,
  findEcuByIdExact,
} from '../src/data/ecuCatalog';
import { WEBSITE_ECU_CATALOG } from '../src/data/websiteEcuCatalog';
import { TuningProject } from '../src/types/ztune';
import {
  detectEcuFromFile,
  isSolutionLocked,
} from '../src/utils/checksumEngine';
import { computeSha256Hex } from '../src/utils/ecuBinaryStorage';
import { scanOemCustomTuneCapabilities } from '../src/utils/oemTuningPatcher';
import { evaluateSolutionCapabilities } from '../src/utils/solutionCapabilities';
import {
  DEFAULT_PROGRAMMING_ATTESTATION,
  evaluateWorkspaceSafetyReport,
  runEcuIdentificationEngine,
  runFileImportEngine,
} from '../src/engines';

function makeBinaryWithAscii(sizeBytes: number, asciiStrings: string[]): Uint8Array {
  const bytes = makePseudoRandomBytes(sizeBytes, 0x51a7f00d ^ sizeBytes);
  const enc = new TextEncoder();
  let cursor = 0x120;
  for (const s of asciiStrings) {
    const encoded = enc.encode(s);
    if (cursor + encoded.length + 16 < bytes.length) {
      bytes[cursor - 1] = 0x00;
      bytes.set(encoded, cursor);
      bytes[cursor + encoded.length] = 0x00;
      cursor += encoded.length + 32;
    }
  }
  return bytes;
}

function makePseudoRandomBytes(sizeBytes: number, seed = 0x12345678): Uint8Array {
  const bytes = new Uint8Array(sizeBytes);
  let x = seed >>> 0;
  for (let i = 0; i < sizeBytes; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    bytes[i] = (x >>> 24) & 0xff;
  }
  return bytes;
}

function makeProjectFromDetection(
  fileName: string,
  bytes: Uint8Array,
  det: ReturnType<typeof detectEcuFromFile>
): TuningProject {
  const identified = det.confidence !== 'unknown' && det.ecu.id !== 'UNKNOWN_ECU';
  return {
    id: `proj-${fileName}`,
    ownerId: 'test-user',
    brandId: det.ecu.brandId,
    ecuId: det.ecu.id,
    fuelType: det.ecu.fuelType,
    softwareVersion: identified ? det.detectedSw : '',
    fileName,
    fileSizeBytes: bytes.byteLength,
    baseSeedHex: det.seedHex,
    activeSolutions: [],
    customTunes: structuredClone(DEFAULT_CUSTOM_TUNES),
    disabledDtcs: [],
    totalDtcCount: identified ? det.ecu.totalDtcCount : 0,
    baseDisabledDtcCount: identified ? det.ecu.baseDisabledDtcCount : 0,
    checksumStatus: 'incorrect',
    checksumBlocks: [],
    revisionCount: 0,
    status: 'draft',
    updatedAtMs: Date.now(),
  };
}

async function main() {
  console.log('Running ATunerMasterProByAWAT ECU Identification & Manufacturer Auto-Detection Suite...');

  // =========================================================================
  // TEST A: Toyota verified binaries -> ONLY Toyota when verified
  // =========================================================================
  {
    const avalonGen2 = makeBinaryWithAscii(2_097_152, ['TOYOTA DENSO', '89661-07351', '89663-07351', 'D76F0219F1']);
    const r1 = detectEcuFromFile('unnamed.bin', avalonGen2);
    assert.equal(r1.ecu.brandId, 'toyota');
    assert.equal(r1.ecu.id, 'DENSO 89663-07351');
    assert.equal(r1.detectedSw, '89663-07351');

    // Short internal cal ID WITH corroborated Toyota calibration entry (30735100 -> 89663-07351)
    const avalonShortCal = makeBinaryWithAscii(2_097_152, ['30735100', 'DENSO']);
    const r2 = detectEcuFromFile('dump.bin', avalonShortCal);
    assert.equal(r2.ecu.brandId, 'toyota');
    assert.equal(r2.ecu.id, 'DENSO 89663-07351');

    // Hilux Revo 1GD
    const hilux1Gd = makeBinaryWithAscii(4_194_304, ['89661-FA240', '89663-FA310', 'R7F701202']);
    const r3 = detectEcuFromFile('hilux.bin', hilux1Gd);
    assert.equal(r3.ecu.brandId, 'toyota');
    assert.equal(r3.ecu.id, 'DENSO 1GD R7F701202');

    // Toyota Bosch EDC17CP07
    const toyotaBosch = makeBinaryWithAscii(1_572_864, ['BOSCH', 'EDC17CP07', '0281016418', '89661-02B10', '1ND-TV']);
    const r4 = detectEcuFromFile('auris.bin', toyotaBosch);
    assert.equal(r4.ecu.brandId, 'toyota');
    assert.equal(r4.ecu.id, 'EDC17CP07');

    console.log('✓ Test A passed: Toyota Denso & Bosch ECUs identified strictly as Toyota');
  }

  // =========================================================================
  // TEST B: Nissan verified binaries -> Nissan only (never Toyota)
  // =========================================================================
  {
    const nissan7055 = makeBinaryWithAscii(524_288, ['NISSAN', 'MEC32-240', '23710-9Y405']);
    const r1 = detectEcuFromFile('nissan_altima.bin', nissan7055);
    assert.equal(r1.ecu.brandId, 'nissan');
    assert.equal(r1.ecu.id, 'HITACHI SH7055');

    const nissan7058 = makeBinaryWithAscii(1_048_576, ['HITACHI', 'SH7058', '23710-EY00A']);
    const r2 = detectEcuFromFile('nissan_patrol.bin', nissan7058);
    assert.equal(r2.ecu.brandId, 'nissan');
    assert.equal(r2.ecu.id, 'HITACHI SH7058');

    const nissan72533 = makeBinaryWithAscii(2_097_152, ['BED301', '23710-4BA2B', 'SH72533']);
    const r3 = detectEcuFromFile('nissan_rogue.bin', nissan72533);
    assert.equal(r3.ecu.brandId, 'nissan');
    assert.equal(r3.ecu.id, 'HITACHI SH72533');

    const nissanDenso = makeBinaryWithAscii(1_048_576, ['NISSAN', '23710-5X304', 'YD25DDTI', 'DENSO']);
    const r4 = detectEcuFromFile('navara.bin', nissanDenso);
    assert.equal(r4.ecu.brandId, 'nissan');

    // 2019-2026 Nissan Altima L34 (4,194,304 bytes) Hitachi Gen3 RH850
    const altimaGen3 = makeBinaryWithAscii(4_194_304, [
      'NISSAN',
      'HITACHI',
      'BED590',
      '23703-6CA3A',
      '23710-6CF0A',
      'R7F701205',
    ]);
    const r5 = detectEcuFromFile('unnamed_4mb.bin', altimaGen3);
    assert.equal(r5.ecu.brandId, 'nissan');
    assert.equal(r5.ecu.id, 'HITACHI RH850');
    assert.equal(r5.detectedHw, '23703-6CA3A');
    assert.equal(r5.detectedSw, '23710-6CF0A');

    console.log('✓ Test B passed: Nissan Hitachi SH/RH850 & Denso ECUs identified strictly as Nissan');
  }

  // =========================================================================
  // TEST C: BMW verified binaries -> BMW only (never Toyota; MG1CS003 rule order fixed)
  // =========================================================================
  {
    const bmwMg1 = makeBinaryWithAscii(4_194_304, ['BMW', 'BOSCH', '0261S15638', '00005E14_B58', 'SWFL_00005E14_001']);
    const r1 = detectEcuFromFile('g20.bin', bmwMg1);
    assert.equal(r1.ecu.brandId, 'bmw');
    assert.equal(r1.ecu.id, 'MG1CS003');

    // Without Bosch HW number, bare 00005E14_B58 must STILL match MG1CS003 (not MEVD17!)
    const bmwMg1B58 = makeBinaryWithAscii(4_194_304, ['BMW', '00005E14_B58', 'B58']);
    const r1b = detectEcuFromFile('b58.bin', bmwMg1B58);
    assert.equal(r1b.ecu.brandId, 'bmw');
    assert.equal(r1b.ecu.id, 'MG1CS003');

    const bmwMevd = makeBinaryWithAscii(4_194_304, ['BOSCH', '0261S08415', 'MEVD17.2.4', 'N20B20']);
    const r2 = detectEcuFromFile('f30.bin', bmwMevd);
    assert.equal(r2.ecu.brandId, 'bmw');
    assert.equal(r2.ecu.id, 'MEVD17.2.4');

    const bmwEdc = makeBinaryWithAscii(4_194_304, ['BMW', '0281031099', 'DDE741', 'EDC17C50']);
    const r3 = detectEcuFromFile('320d.bin', bmwEdc);
    assert.equal(r3.ecu.brandId, 'bmw');
    assert.equal(r3.ecu.id, 'EDC17C50');

    const bmwMsd81 = makeBinaryWithAscii(2_097_152, ['SIEMENS', '5WK93660', 'MSD81', 'IJE0S']);
    const r4 = detectEcuFromFile('335i.bin', bmwMsd81);
    assert.equal(r4.ecu.brandId, 'bmw');
    assert.equal(r4.ecu.id, 'MSD81');

    console.log('✓ Test C passed: BMW MG1CS003/MEVD17/EDC17/MSD81 ECUs identified strictly as BMW');
  }

  // =========================================================================
  // TEST D: Mercedes-Benz verified binaries -> Mercedes only (never Toyota)
  // =========================================================================
  {
    const mbMed = makeBinaryWithAscii(4_194_304, ['MERCEDES', 'BOSCH', 'MED17.7.2', '2749021200', '1037548120']);
    const r1 = detectEcuFromFile('c200.bin', mbMed);
    assert.equal(r1.ecu.brandId, 'mercedes');
    assert.equal(r1.ecu.id, 'MED17.7.2');

    const mbCrd3 = makeBinaryWithAscii(4_194_304, ['MERCEDES', 'DELPHI', 'CRD3.10', '6519029800', 'OM651']);
    const r2 = detectEcuFromFile('e220d.bin', mbCrd3);
    assert.equal(r2.ecu.brandId, 'mercedes');
    assert.equal(r2.ecu.id, 'CRD3.10');

    const mbCp46 = makeBinaryWithAscii(4_194_304, ['MERCEDES', 'BOSCH', 'EDC17CP46', '6429024100', 'OM642']);
    const r3 = detectEcuFromFile('ml350.bin', mbCp46);
    assert.equal(r3.ecu.brandId, 'mercedes');
    assert.equal(r3.ecu.id, 'EDC17CP46');

    console.log('✓ Test D passed: Mercedes-Benz ECUs identified strictly as Mercedes-Benz');
  }

  // =========================================================================
  // TEST E: Volkswagen / Audi verified binaries -> VAG only (never Toyota)
  // =========================================================================
  {
    const vwSimos = makeBinaryWithAscii(4_194_304, ['CONTINENTAL', 'SIMOS18.1', '5G0906259', 'SC800']);
    const r1 = detectEcuFromFile('gti.bin', vwSimos);
    assert.equal(r1.ecu.brandId, 'vag');
    assert.equal(r1.ecu.id, 'SIMOS18.1');

    const vwEdc64 = makeBinaryWithAscii(4_194_304, ['BOSCH', 'EDC17C64', '04L906021EL', '1037539011']);
    const r2 = detectEcuFromFile('tdi.bin', vwEdc64);
    assert.equal(r2.ecu.brandId, 'vag');
    assert.equal(r2.ecu.id, 'EDC17C64');

    const vwMed = makeBinaryWithAscii(2_621_440, ['BOSCH', 'MED17.5.25', '04E906027']);
    const r3 = detectEcuFromFile('tsi.bin', vwMed);
    assert.equal(r3.ecu.brandId, 'vag');
    assert.equal(r3.ecu.id, 'MED17.5.25');

    const vwPcr = makeBinaryWithAscii(2_097_152, ['SIEMENS', 'PCR2.1', '03L906023AB']);
    const r4 = detectEcuFromFile('pcr.bin', vwPcr);
    assert.equal(r4.ecu.brandId, 'vag');
    assert.equal(r4.ecu.id, 'PCR2.1');

    console.log('✓ Test E passed: Volkswagen / Audi ECUs identified strictly as VAG');
  }

  // =========================================================================
  // Additional OEMs & Former Misdetection Traps (Kia/Hyundai, Renault, Opel, Jeep)
  // =========================================================================
  {
    const hyundai = makeBinaryWithAscii(1_572_864, ['BOSCH', 'MEDG17.9.8', 'G081GGRP-CE36QS01C00', '39110-2B081']);
    assert.equal(detectEcuFromFile('carens.bin', hyundai).ecu.brandId, 'kia_hyundai');

    const sim2k = makeBinaryWithAscii(2_097_152, ['SIEMENS', 'SIM2K-141', 'KR77285115']);
    assert.equal(detectEcuFromFile('sonata.bin', sim2k).ecu.brandId, 'kia_hyundai');

    const renaultEms = makeBinaryWithAscii(2_097_152, ['RENAULT', 'CONTINENTAL', 'EMS3125', 'HW4912R']);
    assert.equal(detectEcuFromFile('clio.bin', renaultEms).ecu.brandId, 'renault');

    const renaultSid = makeBinaryWithAscii(4_194_304, ['RENAULT', 'SID307', 'HW1414R']);
    assert.equal(detectEcuFromFile('megane.bin', renaultSid).ecu.brandId, 'renault');

    // Opel ACDelco E78 with 55586420 (formerly falsely matched Toyota short cal [5]55864[20]!)
    const opelE78 = makeBinaryWithAscii(2_097_152, ['ACDELCO', 'E78', '55586420']);
    const rOpel = detectEcuFromFile('astra.bin', opelE78);
    assert.equal(rOpel.ecu.brandId, 'opel');
    assert.equal(rOpel.ecu.id, 'ACDELCO E78');

    // Jeep EDC17CP27 with 513427 (formerly falsely matched Toyota short cal if 51342700!)
    const jeepCp27 = makeBinaryWithAscii(2_097_152, ['JEEP', 'BOSCH', 'EDC17CP27', '1037513427', '51342700']);
    const rJeep = detectEcuFromFile('wrangler.bin', jeepCp27);
    assert.equal(rJeep.ecu.brandId, 'jeep');
    assert.equal(rJeep.ecu.id, 'EDC17CP27');

    console.log('✓ Other OEMs & shortCal regression traps verified (zero Toyota hijacking)');
  }

  // =========================================================================
  // False-Positive & Filename Spoofing Guards
  // =========================================================================
  {
    // Spoofed Toyota Avalon filename on arbitrary non-Toyota binary -> MUST be UNKNOWN_ECU
    const randomNamedToyota = makePseudoRandomBytes(1_048_576, 0x99887766);
    const rSpoof = detectEcuFromFile('TOYOTA_AVALON_89663-07351.bin', randomNamedToyota);
    assert.equal(rSpoof.ecu.id, 'UNKNOWN_ECU');
    assert.equal(rSpoof.confidence, 'unknown');

    // Bare RH850 or P5-UDS string without Toyota/Denso evidence -> MUST NOT be Toyota
    const bareRh850 = makeBinaryWithAscii(1_048_576, ['RH850', 'P5-UDS', 'BOOTLOADER_V2']);
    const rRh850 = detectEcuFromFile('cluster_or_bcm.bin', bareRh850);
    assert.equal(rRh850.ecu.id, 'UNKNOWN_ECU');
    assert.equal(rRh850.confidence, 'unknown');

    // Arbitrary 8-char numeric token matching [35]xxxxx00 without corroboration -> MUST NOT be Toyota
    const bareNumeric = makeBinaryWithAscii(1_048_576, ['30012300', '55999900', 'SERIAL_NO']);
    const rNum = detectEcuFromFile('unknown_controller.bin', bareNumeric);
    assert.equal(rNum.ecu.id, 'UNKNOWN_ECU');
    assert.equal(rNum.confidence, 'unknown');

    // Non-Nissan binary containing BOSCH + SH7058 vector pattern -> never Nissan or Toyota
    const boschWith55 = makeBinaryWithAscii(524_288, ['BOSCH', 'UNSUPPORTED_CONTROLLER_XYZ99']);
    const rNonNissan = detectEcuFromFile('unknown_bosch.bin', boschWith55);
    assert.notEqual(rNonNissan.ecu.brandId, 'toyota');
    assert.notEqual(rNonNissan.ecu.brandId, 'nissan');

    console.log('✓ Filename spoofing & false-positive signature guards verified');
  }

  // =========================================================================
  // TEST F: Unknown / Unsupported Binary Lockout
  // =========================================================================
  {
    const unknownBytes = makePseudoRandomBytes(524_288, 0xdeadbeef);
    const sha = await computeSha256Hex(unknownBytes);
    const imp = await runFileImportEngine({
      fileName: 'mystery_ecu_dump.bin',
      bytes: unknownBytes,
    });
    assert.equal(imp.valid, true);

    const det = detectEcuFromFile('mystery_ecu_dump.bin', imp.decodedBytes, sha);
    assert.equal(det.ecu.id, 'UNKNOWN_ECU');
    assert.equal(det.confidence, 'unknown');
    assert.equal(det.detectedSw, '');
    assert.equal(det.detectedHw, '');
    assert.equal(det.detectedMcu, '');
    assert.equal(det.detectedVehicle, '');
    assert.equal(det.detectedEngine, '');

    const ident = runEcuIdentificationEngine({
      fileName: 'mystery_ecu_dump.bin',
      bytes: imp.decodedBytes,
      sha256Hex: sha,
    });
    assert.equal(ident.identified, false);
    assert.equal(ident.ecu.id, 'UNKNOWN_ECU');
    assert.equal(ident.detectedSw, '');
    assert.equal(ident.detectedHw, '');
    assert.equal(ident.detectedMcu, '');
    assert.equal(ident.detectedVehicle, '');
    assert.equal(ident.detectedEngine, '');

    // All 18 solutions must be locked for UNKNOWN_ECU even on Pro tier
    for (const sol of SOLUTIONS_CATALOG) {
      const lock = isSolutionLocked(sol, UNKNOWN_ECU_DEFINITION, 'pro');
      assert.equal(lock.locked, true, `Solution ${sol.id} must be locked for UNKNOWN_ECU`);
    }

    const unknownProj = makeProjectFromDetection('mystery_ecu_dump.bin', imp.decodedBytes, det);
    assert.equal(unknownProj.totalDtcCount, 0);
    assert.equal(unknownProj.disabledDtcs.length, 0);

    const safety = evaluateWorkspaceSafetyReport({
      fileName: unknownProj.fileName,
      bytes: imp.decodedBytes,
      sha256Hex: sha,
      importResult: imp,
      activeSolutions: unknownProj.activeSolutions,
      customTunes: unknownProj.customTunes,
      disabledDtcs: unknownProj.disabledDtcs,
      programmingAttestation: DEFAULT_PROGRAMMING_ATTESTATION,
    });
    assert.equal(safety.identification.identified, false);
    assert.equal(safety.modificationValidation?.allowed, false);
    assert.equal(safety.compatibilityResult.compatible, false);
    assert.equal(safety.gateStatus, 'PROGRAMMING BLOCKED');

    console.log('✓ Test F passed: Unknown binary leaves fields empty, locks all 18 solutions & DTCs, and blocks writes');
  }

  // =========================================================================
  // TEST G: Sequential Multi-Brand Upload Sequence (Zero Carryover)
  // =========================================================================
  {
    const sequence: Array<{
      label: string;
      fileName: string;
      bytes: Uint8Array;
      expectedIdentified: boolean;
      expectedBrand: string | null;
      expectedEcuId: string;
    }> = [
      {
        label: '1. Toyota',
        fileName: 'avalon.bin',
        bytes: makeBinaryWithAscii(2_097_152, ['TOYOTA', 'DENSO', '89661-07351', '89663-07351']),
        expectedIdentified: true,
        expectedBrand: 'toyota',
        expectedEcuId: 'DENSO 89663-07351',
      },
      {
        label: '2. Nissan',
        fileName: 'altima.bin',
        bytes: makeBinaryWithAscii(524_288, ['NISSAN', 'MEC32-240', '23710-9Y405']),
        expectedIdentified: true,
        expectedBrand: 'nissan',
        expectedEcuId: 'HITACHI SH7055',
      },
      {
        label: '3. BMW',
        fileName: 'm340i.bin',
        bytes: makeBinaryWithAscii(4_194_304, ['BMW', '0261S15638', '00005E14_B58']),
        expectedIdentified: true,
        expectedBrand: 'bmw',
        expectedEcuId: 'MG1CS003',
      },
      {
        label: '4. Unknown',
        fileName: 'random_after_bmw.bin',
        bytes: makePseudoRandomBytes(1_048_576, 0xabcdef01),
        expectedIdentified: false,
        expectedBrand: null,
        expectedEcuId: 'UNKNOWN_ECU',
      },
      {
        label: '5. Mercedes',
        fileName: 'c300.bin',
        bytes: makeBinaryWithAscii(4_194_304, ['MERCEDES', 'MED17.7.2', '2749021200']),
        expectedIdentified: true,
        expectedBrand: 'mercedes',
        expectedEcuId: 'MED17.7.2',
      },
      {
        label: '6. VAG',
        fileName: 'golf_gti.bin',
        bytes: makeBinaryWithAscii(4_194_304, ['SIMOS18.1', '5G0906259']),
        expectedIdentified: true,
        expectedBrand: 'vag',
        expectedEcuId: 'SIMOS18.1',
      },
      {
        label: '7. Toyota again',
        fileName: 'camry.bin',
        bytes: makeBinaryWithAscii(4_194_304, ['89661-06W20', '89663-06Q10', 'R7F701202']),
        expectedIdentified: true,
        expectedBrand: 'toyota',
        expectedEcuId: 'DENSO R7F701202',
      },
    ];

    const seenHashes = new Set<string>();
    for (const step of sequence) {
      const imp = await runFileImportEngine({
        fileName: step.fileName,
        bytes: step.bytes,
        knownHashes: seenHashes,
      });
      assert.equal(imp.valid, true, `${step.label}: import failed`);
      seenHashes.add(imp.sha256Hex);

      const ident = runEcuIdentificationEngine({
        fileName: step.fileName,
        bytes: imp.decodedBytes,
        sha256Hex: imp.sha256Hex,
      });
      assert.equal(ident.identified, step.expectedIdentified, `${step.label}: identified mismatch`);
      assert.equal(ident.ecu.id, step.expectedEcuId, `${step.label}: ecuId mismatch`);
      if (step.expectedBrand) {
        assert.equal(ident.ecu.brandId, step.expectedBrand, `${step.label}: brandId mismatch`);
      } else {
        assert.equal(ident.detectedSw, '');
        assert.equal(ident.detectedHw, '');
      }
    }

    console.log('✓ Test G passed: Sequential Toyota -> Nissan -> BMW -> Unknown -> Mercedes -> VAG -> Toyota analyzed independently with zero carryover');
  }

  // =========================================================================
  // Database Integrity Audit: No cross-brand catalog mismatches or Toyota hijacking
  // =========================================================================
  {
    for (const ori of ORIGINAL_FILES_LIBRARY) {
      const ecu = findEcuByIdExact(ori.ecuId);
      assert.ok(ecu, `ORIGINAL_FILES_LIBRARY entry ${ori.id} references unknown ecuId ${ori.ecuId}`);
      assert.equal(
        ecu.brandId,
        ori.brandId,
        `ORIGINAL_FILES_LIBRARY ${ori.id} brandId ${ori.brandId} != ECU catalog brandId ${ecu.brandId}`
      );
    }

    const VERIFIED_SHARED_PLATFORM_PAIRS = new Set<string>([
      'kia_hyundai->peugeot:EDC15C2',
      'kia_hyundai->fiat:EDC15C7',
      'kia_hyundai->fiat:EDC16C39',
      'vag->kia_hyundai:DCM3.7',
      'renault->nissan:SID305',
      'nissan->renault:EMS3110',
      'nissan->renault:EMS3120',
      'nissan->renault:EMS3125',
      'nissan->renault:EMS3150',
      'nissan->renault:EMS3155',
      'chevrolet->kia_hyundai:DCM3.7',
      'chevrolet->opel:ACDELCO E78',
      'chevrolet->kia_hyundai:MT86',
      'opel->kia_hyundai:DCM3.7',
      'opel->chevrolet:ACDELCO E37',
      'opel->chevrolet:ACDELCO E38',
      'opel->chevrolet:ACDELCO E39',
      'opel->chevrolet:ACDELCO E83',
      'peugeot->china:ME17.8.8',
      'peugeot->fiat:EDC17C49',
      'dodge->jeep:GPEC2',
      'chrysler->jeep:GPEC2',
    ]);

    for (const web of WEBSITE_ECU_CATALOG) {
      const targetId = web.workspaceEcuId || web.code || web.id;
      const ecu = findEcuByIdExact(targetId);
      assert.ok(ecu, `WEBSITE_ECU_CATALOG entry ${web.id} references unknown ECU ${targetId}`);
      if (ecu.brandId !== web.brandId) {
        const pairKey = `${web.brandId}->${ecu.brandId}:${ecu.id}`;
        assert.ok(
          VERIFIED_SHARED_PLATFORM_PAIRS.has(pairKey),
          `WEBSITE_ECU_CATALOG ${web.id} unexpected brand mismatch: ${pairKey}`
        );
      }
    }

    // Verify 4 MB pure random binary is UNKNOWN_ECU (no accidental 4-char ASCII false positives)
    const pureRandom4Mb = makePseudoRandomBytes(4_194_304, 0x51a7f00d ^ 4_194_304);
    const detRandom4Mb = detectEcuFromFile('TOYOTA_BMW_NISSAN_RANDOM.bin', pureRandom4Mb);
    assert.equal(detRandom4Mb.ecu.id, 'UNKNOWN_ECU');
    assert.equal(detRandom4Mb.confidence, 'unknown');

    // Check every non-Toyota ECU across ALL_ECUS: feeding its own authentic metadata tokens must NEVER produce brandId === 'toyota'
    const nonToyotaEcus = ALL_ECUS.filter((e) => e.brandId !== 'toyota');
    for (const ecu of nonToyotaEcus) {
      const probeTokens = [
        ecu.brandId.toUpperCase(),
        ecu.id,
        ecu.partNumber ?? '',
        ecu.softwareVersion,
      ].filter((t) => t.trim().length > 0);
      const synthetic = makeBinaryWithAscii(1_048_576, probeTokens);
      const det = detectEcuFromFile('probe.bin', synthetic);
      assert.notEqual(
        det.ecu.brandId,
        'toyota',
        `Non-Toyota ECU ${ecu.brandId}/${ecu.id} (HW=${ecu.partNumber}, SW=${ecu.softwareVersion}) falsely detected as Toyota (${det.ecu.id})`
      );
    }

    console.log(`✓ Database Integrity Audit passed across ${ALL_ECUS.length} ECUs, ${ORIGINAL_FILES_LIBRARY.length} stock files, and ${WEBSITE_ECU_CATALOG.length} web catalog entries`);
  }

  // =========================================================================
  // TEST H: Universal Multi-Brand & Multi-Format Recognition (26 OEMs + HEX/S19/UTF-16LE)
  // =========================================================================
  {
    const oemCases: Array<{ label: string; size: number; tokens: string[]; expectedBrand: string }> = [
      { label: 'VAG EDC17C64', size: 2_621_440, tokens: ['04L906021E', 'BOSCH'], expectedBrand: 'vag' },
      { label: 'VAG SIMOS18.1', size: 4_194_304, tokens: ['06K906071A', 'CONTINENTAL'], expectedBrand: 'vag' },
      { label: 'VAG ME7.5', size: 524_288, tokens: ['06A906032HN', '0261207440'], expectedBrand: 'vag' },
      { label: 'Mercedes CRD3', size: 4_194_304, tokens: ['6519027201', 'OM651', 'DELPHI'], expectedBrand: 'mercedes' },
      { label: 'Mercedes EDC17CP46', size: 4_194_304, tokens: ['6429021100', 'OM642'], expectedBrand: 'mercedes' },
      { label: 'Ford DCM6.1', size: 4_194_304, tokens: ['FORD', 'DS7A-12A650-AA', 'TDCI'], expectedBrand: 'ford' },
      { label: 'Peugeot EDC17C60', size: 4_194_304, tokens: ['PEUGEOT', '9811547980', 'BLUEHDI'], expectedBrand: 'peugeot' },
      { label: 'Renault EMS3125', size: 2_097_152, tokens: ['RENAULT', '8201534120', 'TCE'], expectedBrand: 'renault' },
      { label: 'Fiat EDC17C49', size: 4_194_304, tokens: ['FIAT', '55264120', 'MJET'], expectedBrand: 'fiat' },
      { label: 'Jeep GPEC2', size: 2_097_152, tokens: ['JEEP', '68091234AA', 'GPEC2'], expectedBrand: 'jeep' },
      { label: 'GM ACDelco E83', size: 2_097_152, tokens: ['CHEVROLET', 'ACDELCO', '12654172'], expectedBrand: 'chevrolet' },
      { label: 'Kia/Hyundai 391xx', size: 1_572_864, tokens: ['HYUNDAI', '39110-2B100'], expectedBrand: 'kia_hyundai' },
      { label: 'Honda Keihin', size: 2_097_152, tokens: ['HONDA', '37820-5AA-A52', 'KEIHIN'], expectedBrand: 'honda' },
      { label: 'Subaru Denso', size: 1_048_576, tokens: ['SUBARU', '22611-AN340'], expectedBrand: 'subaru' },
      { label: 'Mazda Skyactiv', size: 2_097_152, tokens: ['MAZDA', 'PE01-188K2-A'], expectedBrand: 'mazda' },
      { label: 'Mitsubishi Denso', size: 1_572_864, tokens: ['MITSUBISHI', '1860C258'], expectedBrand: 'mitsubishi' },
      { label: 'Suzuki Denso', size: 1_048_576, tokens: ['SUZUKI', '33920-57K30'], expectedBrand: 'suzuki' },
      { label: 'Isuzu Transtron', size: 2_097_152, tokens: ['ISUZU', '8982451900'], expectedBrand: 'isuzu' },
      { label: 'Cummins Commercial', size: 3_145_728, tokens: ['CUMMINS', 'CM2150E'], expectedBrand: 'commercial' },
    ];

    for (const c of oemCases) {
      const deepRom = new Uint8Array(c.size);
      for (let i = 0; i < deepRom.length; i++) deepRom[i] = (i * 13 + 7) & 0xff;
      // Place OEM string deep inside the calibration area (near 75% offset) with unrelated filler filename
      deepRom.set(new TextEncoder().encode(c.tokens.join(' ')), Math.floor(c.size * 0.72));
      const det = detectEcuFromFile('unknown_upload_file.bin', deepRom);
      assert.equal(
        det.ecu.brandId,
        c.expectedBrand,
        `${c.label}: expected brand ${c.expectedBrand}, got ${det.ecu.brandId}/${det.ecu.id}`
      );
      assert.notEqual(det.confidence, 'unknown');
    }

    // Intel HEX & Motorola S19 calibration wrapper recognition
    const asciiPayload = 'BOSCH EDC17C46 03L906018BB 0281016419';
    const hexDataBytes = Array.from(new TextEncoder().encode(asciiPayload));
    const byteCountHex = hexDataBytes.length.toString(16).padStart(2, '0').toUpperCase();
    const recordBody = [
      hexDataBytes.length,
      0x00,
      0x00,
      0x00,
      ...hexDataBytes,
    ];
    const ihexSum = ((~recordBody.reduce((a, b) => a + b, 0) + 1) & 0xff)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
    const ihexText = `:020000040000FA\n:${byteCountHex}000000${hexDataBytes.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('')}${ihexSum}\n:00000001FF\n`;
    const detHex = detectEcuFromFile('vag_read.hex', new TextEncoder().encode(ihexText));
    assert.equal(detHex.ecu.brandId, 'vag');
    assert.equal(detHex.ecu.id, 'EDC17C46');

    const srecAddrBytes = [0x00, 0x00, 0x00, 0x00];
    const srecBytes = [...srecAddrBytes, ...Array.from(new TextEncoder().encode('BOSCH MED17.7.2 2749021200'))];
    const srecCnt = (srecBytes.length + 1).toString(16).padStart(2, '0').toUpperCase();
    const srecCk = ((~(srecBytes.length + 1 + srecBytes.reduce((a, b) => a + b, 0))) & 0xff)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
    const srecText = `S0030000FC\nS3${srecCnt}${srecBytes.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('')}${srecCk}\nS70500000000FA\n`;
    const detSrec = detectEcuFromFile('mb_read.s19', new TextEncoder().encode(srecText));
    assert.equal(detSrec.ecu.brandId, 'mercedes');
    assert.equal(detSrec.ecu.id, 'MED17.7.2');

    console.log(`✓ Test H passed: Universal 26-brand deep flash + Intel HEX + Motorola S19 identification verified`);
  }

  // =========================================================================
  // TEST I: Universal Step 7B Recognition + Per-ECU Custom Calibration Capabilities
  // =========================================================================
  {
    const familyCases: Array<{ label: string; size: number; tokens: string[]; expectedBrand?: string }> = [
      { label: 'Hyphenated Bosch HW', size: 2_097_152, tokens: ['BOSCH', '0-281-016-418', 'EDC17CP07', '89661-02B10'], expectedBrand: 'toyota' },
      { label: 'Bosch 10SW + EDC17C69', size: 4_194_304, tokens: ['BOSCH', 'FIAT', 'EDC17C69', '10SW052410'], expectedBrand: 'fiat' },
      { label: 'Generic Bosch MED17.5.2', size: 2_097_152, tokens: ['BOSCH', 'MED17.5.2', '1037510123'], expectedBrand: 'vag' },
      { label: 'Continental SIMOS12', size: 4_194_304, tokens: ['CONTINENTAL', 'VAG', 'SIMOS12'], expectedBrand: 'vag' },
      { label: 'Continental SID310', size: 4_194_304, tokens: ['CONTINENTAL', 'RENAULT', 'SID310'], expectedBrand: 'renault' },
      { label: 'Continental EMS3120', size: 2_097_152, tokens: ['CONTINENTAL', 'RENAULT', 'EMS3120'], expectedBrand: 'renault' },
      { label: 'Delphi DCM6.2 (VAG/PSA)', size: 4_194_304, tokens: ['DELPHI', 'VAG', 'DCM6.2'], expectedBrand: 'vag' },
      { label: 'Delphi DCM6.X (Peugeot)', size: 4_194_304, tokens: ['DELPHI', 'PEUGEOT', 'DCM6.X'], expectedBrand: 'peugeot' },
      { label: 'Marelli IAW 7GF', size: 1_048_576, tokens: ['FIAT', 'MARELLI', 'IAW 7GF'], expectedBrand: 'fiat' },
      { label: 'VAG DSG DQ250', size: 2_097_152, tokens: ['VAG', 'DQ250', 'DSG'], expectedBrand: 'vag' },
      { label: 'VAG DSG DQ381', size: 2_097_152, tokens: ['VAG', 'DQ381', 'S-TRONIC'], expectedBrand: 'vag' },
      { label: 'China Diesel EDC17', size: 4_194_304, tokens: ['WEICHAI', 'CHERY', 'EDC17', 'DIESEL'], expectedBrand: 'commercial' },
      { label: 'China Petrol ME17.8.8', size: 1_572_864, tokens: ['CHERY', 'ME17.8.8'], expectedBrand: 'china' },
      { label: 'Unknown random BOSCH text', size: 524_288, tokens: ['BOSCH', 'NOT_A_REAL_ECU_ZZZ99'] },
    ];

    for (const c of familyCases) {
      const bin = makeBinaryWithAscii(c.size, c.tokens);
      const det = detectEcuFromFile('uploaded_unknown_name.bin', bin);
      if (c.expectedBrand) {
        assert.notEqual(det.ecu.id, 'UNKNOWN_ECU', `${c.label}: should be recognized`);
        assert.equal(det.ecu.brandId, c.expectedBrand, `${c.label}: expected ${c.expectedBrand}, got ${det.ecu.brandId}/${det.ecu.id}`);
      } else {
        assert.equal(det.ecu.id, 'UNKNOWN_ECU', `${c.label}: must stay UNKNOWN_ECU`);
      }
    }

    // 1) UNKNOWN_ECU -> all 7 Custom Calibration modules locked
    const unknownCaps = scanOemCustomTuneCapabilities(null, UNKNOWN_ECU_DEFINITION);
    for (const key of ['stage', 'pops', 'hardcut', 'rpm', 'speed', 'idle', 'fan'] as const) {
      assert.equal(unknownCaps[key].supported, false);
      assert.equal(unknownCaps[key].reason, 'ECU not identified');
    }

    // 2) Diesel ECU without binary -> pops locked as Petrol ECU only
    const dieselEcu = findEcuByIdExact('EDC17C64')!;
    assert.ok(dieselEcu);
    const dieselCaps = scanOemCustomTuneCapabilities(null, dieselEcu);
    assert.equal(dieselCaps.pops.supported, false);
    assert.equal(dieselCaps.pops.reason, 'Petrol ECU only');
    assert.equal(dieselCaps.stage.supported, true);

    // 3) TCU without binary -> pops, hardcut, idle, fan locked as Engine ECU only
    const tcuEcu = findEcuByIdExact('DQ250')!;
    assert.ok(tcuEcu);
    const tcuCaps = scanOemCustomTuneCapabilities(null, tcuEcu);
    assert.equal(tcuCaps.pops.supported, false);
    assert.equal(tcuCaps.pops.reason, 'Engine ECU only');
    assert.equal(tcuCaps.hardcut.supported, false);
    assert.equal(tcuCaps.idle.supported, false);
    assert.equal(tcuCaps.fan.supported, false);
    assert.equal(tcuCaps.rpm.supported, true);
    assert.equal(tcuCaps.speed.supported, true);

    // 4) Real-layout synthetic binary containing ONLY VMAX + RPM pairs (LE) on petrol TriCore
    const petrolEcu = findEcuByIdExact('MED17.5.25')!;
    assert.ok(petrolEcu);
    const calOnly = new Uint8Array(0x20000).fill(0xff);
    // VMAX pair at 0x008000: 25000 (0x61A8), 24500 (0x5FB4) LE
    calOnly[0x8000] = 0xa8; calOnly[0x8001] = 0x61;
    calOnly[0x8002] = 0xb4; calOnly[0x8003] = 0x5f;
    // RPM pair at 0x009000: 6500 (0x1964), 6350 (0x18CE) LE
    calOnly[0x9000] = 0x64; calOnly[0x9001] = 0x19;
    calOnly[0x9002] = 0xce; calOnly[0x9003] = 0x18;

    const binCaps = scanOemCustomTuneCapabilities(calOnly, petrolEcu);
    assert.equal(binCaps.speed.supported, true);
    assert.equal(binCaps.speed.source, 'binary_verified');
    assert.equal(binCaps.speed.firstOffsetHex, '0x008000');
    assert.equal(binCaps.rpm.supported, true);
    assert.equal(binCaps.rpm.source, 'binary_verified');
    assert.equal(binCaps.rpm.firstOffsetHex, '0x009000');
    assert.equal(binCaps.hardcut.supported, true);
    assert.equal(binCaps.stage.supported, false);
    assert.equal(binCaps.stage.reason, 'Not in this file');
    assert.equal(binCaps.pops.supported, false);
    assert.equal(binCaps.idle.supported, false);
    assert.equal(binCaps.fan.supported, false);

    console.log('✓ Test I passed: Universal controller family recognition & Custom Calibration capability scanner verified');
  }

  // =========================================================================
  // TEST J: 89663-06E8200 Hardware Profile + Binary DTC Verification + Extra Families
  // =========================================================================
  {
    const extraFamilies: Array<{ label: string; size: number; tokens: string[]; expectedBrand: string }> = [
      { label: 'Toyota Camry 89663-06E8200', size: 1_015_808, tokens: ['89663-06E8200 DENSO'], expectedBrand: 'toyota' },
      { label: 'Valeo V46.11 Peugeot', size: 1_048_576, tokens: ['VALEO V46.11 PEUGEOT'], expectedBrand: 'peugeot' },
      { label: 'Valeo V42 Renault', size: 1_048_576, tokens: ['VALEO-V42 RENAULT'], expectedBrand: 'renault' },
      { label: 'Delphi MT80 Chevrolet', size: 1_572_864, tokens: ['DELPHI MT80 CHEVROLET'], expectedBrand: 'chevrolet' },
      { label: 'Visteon DCU102 Ford', size: 1_048_576, tokens: ['VISTEON DCU102 FORD'], expectedBrand: 'ford' },
      { label: 'Sagem S3000 Renault', size: 524_288, tokens: ['SAGEM S3000 RENAULT'], expectedBrand: 'renault' },
      { label: 'Bosch China F01R00D892', size: 1_572_864, tokens: ['BOSCH F01R00D892'], expectedBrand: 'china' },
    ];
    for (const c of extraFamilies) {
      const bin = makeBinaryWithAscii(c.size, c.tokens);
      const det = detectEcuFromFile('unnamed.bin', bin);
      assert.notEqual(det.ecu.id, 'UNKNOWN_ECU', `${c.label}: must be recognized`);
      assert.equal(det.ecu.brandId, c.expectedBrand, `${c.label}: expected ${c.expectedBrand}, got ${det.ecu.brandId}/${det.ecu.id}`);
    }

    // Toyota Camry 89663-06E8200 (2.5L 2AR-FE Petrol): NO DPF/FAP, AdBlue, NOx, EGR, Start & Stop, Flaps, Hot start
    const camryEcu = findEcuByIdExact('DENSO 76F00XX')!;
    assert.ok(camryEcu);
    const camryCaps = evaluateSolutionCapabilities({
      ecu: camryEcu,
      detectedSw: '89663-06E8200',
    });
    for (const offSol of ['dpf', 'adblue', 'nox', 'egr', 'start_stop', 'flaps', 'hot_start'] as const) {
      assert.equal(camryCaps[offSol].supported, false, `89663-06E8200 must lock ${offSol}`);
    }
    assert.equal(camryCaps.dpf.reason, 'Diesel ECU only');
    assert.equal(camryCaps.adblue.reason, 'Diesel ECU only');
    assert.equal(camryCaps.nox.reason, 'Diesel ECU only');
    assert.equal(camryCaps.egr.reason, 'Not fitted on this ECU');
    assert.equal(camryCaps.start_stop.reason, 'Not fitted on this ECU');
    assert.equal(camryCaps.cat.supported, true);
    assert.equal(camryCaps.lambda.supported, true);

    // Binary-verified DTC scan refines solution availability on ANY uploaded file
    const mockScanEntries = [
      'P0420', 'P0430', 'P0136', 'P0141', 'P0441', 'P0455', 'P0100', 'P0101', 'P2100', 'P2101',
    ].map((code, idx) => ({
      code,
      manufacturerHex: `0x${code.slice(1)}`,
      codeOffset: 0x00ca00 + idx * 8,
      maskOffset: 0x00ca04 + idx * 8,
      maskLen: 2 as const,
      endianness: 'le' as const,
      format: 'denso_8b_record' as const,
      currentlyDisabled: false,
    }));
    const byCode = new Map<string, typeof mockScanEntries>();
    for (const entry of mockScanEntries) byCode.set(entry.code, [entry]);
    const verifiedCaps = evaluateSolutionCapabilities({
      ecu: camryEcu,
      detectedSw: '89663-06E8200',
      oemDtcScan: {
        entries: mockScanEntries,
        byCode,
        tableCount: 1,
        formatLabel: 'Toyota Denso 8B',
      },
    });
    assert.equal(verifiedCaps.cat.supported, true);
    assert.equal(verifiedCaps.cat.source, 'binary_verified');
    assert.equal(verifiedCaps.cat.presentDtcCount, 4);
    assert.equal(verifiedCaps.egr.supported, false);
    assert.equal(verifiedCaps.egr.source, 'binary_verified');
    assert.equal(verifiedCaps.egr.reason, 'Not in this file');
    assert.equal(verifiedCaps.flaps.supported, false);
    assert.equal(verifiedCaps.flaps.reason, 'Not in this file');

    console.log('✓ Test J passed: 89663-06E8200 solution locking, binary DTC verification & extra families verified');
  }

  console.log('\nALL ECU IDENTIFICATION & AUTO-DETECTION CHECKS PASSED (13/13)!');
}

main().catch((err) => {
  console.error('ECU Identification Suite failed:', err);
  process.exit(1);
});
