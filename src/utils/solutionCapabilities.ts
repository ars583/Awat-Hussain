import { SOLUTIONS_CATALOG } from '../data/ecuCatalog';
import { EcuDefinition, SolutionDefinition, SolutionId } from '../types/ztune';
import type { OemDtcScanResult } from './dtcBinaryEngine';

export interface SolutionCapability {
  id: SolutionId;
  supported: boolean;
  source: 'binary_verified' | 'hardware_profile' | 'catalog_default' | 'unsupported';
  presentDtcCount: number | null;
  totalLinkedDtcs: number;
  reason?: string;
}

const TCU_ENGINE_ONLY_SOLUTIONS = new Set<SolutionId>([
  'dpf',
  'egr',
  'adblue',
  'nox',
  'lambda',
  'cat',
  'evap',
  'flaps',
  'tva',
  'maf',
  'start_stop',
  'cold_start',
  'hot_start',
]);

const DIESEL_ONLY_SOLUTIONS = new Set<SolutionId>(['dpf', 'adblue', 'nox']);
const PETROL_ONLY_SOLUTIONS = new Set<SolutionId>(['cat', 'evap']);

// Legacy / non-Start-Stop hardware profiles that never shipped with idle Start & Stop from factory
const NO_START_STOP_ECU_RX =
  /DENSO\s*76F00XX|\bME\s*7\.|\bM7\.|\bEDC\s*15|\bEDC\s*16|\bSH705[58]|\bIAW\s*5SF|\bIAW\s*8GMF|\bMSD8[01]|\bMS4[1235]|\bV4[02]\b|\bS2000|\bS3000/;

// Toyota Camry ASV50 2.5L 2AR-FE (89663-06E80..06E84 / 89663-06E8200) and non-EGR Denso Gen1 petrol
const TOYOTA_CAMRY_2ARFE_SW_RX = /8966[35][-_ ]?06E8[0-4]/;

function countLinkedDtcsInScan(
  sol: SolutionDefinition,
  oemDtcScan: OemDtcScanResult
): number {
  let count = 0;
  for (const code of sol.linkedDtcs) {
    const hits = oemDtcScan.byCode.get(code.toUpperCase());
    if (hits && hits.length > 0) count++;
  }
  return count;
}

/**
 * Determines which of the 18 Solutions Matrix options are genuinely supported
 * for the currently loaded ECU and (when scanned) its exact binary DTC table.
 *
 * Strict honesty rules:
 * - UNKNOWN_ECU locks all 18 options.
 * - TCU locks engine-only emission/sensor options.
 * - PETROL ECUs lock diesel-only systems (DPF/FAP, AdBlue/SCR, NOx).
 * - DIESEL ECUs lock petrol-only systems (three-way CAT, EVAP purge).
 * - Verified hardware profiles (e.g., Toyota Camry 89663-06E8200 / Denso 76F00XX petrol)
 *   lock systems that are not fitted on that engine/ECU (Start & Stop, EGR, Flaps, Hot Start).
 * - When a real OEM DTC table has been extracted from the binary (>= 10 codes),
 *   any DTC-linked solution with 0 matching DTCs in the file is marked unsupported
 *   ("Not in this file"), while any solution WITH matching DTCs is marked binary_verified.
 */
export function evaluateSolutionCapabilities(params: {
  ecu: EcuDefinition;
  detectedSw?: string | null;
  oemDtcScan?: OemDtcScanResult | null;
}): Record<SolutionId, SolutionCapability> {
  const { ecu, detectedSw, oemDtcScan } = params;
  const result = {} as Record<SolutionId, SolutionCapability>;

  const isUnknown = ecu.id === 'UNKNOWN_ECU';
  const isTcu = ecu.moduleCategory === 'TCU';
  const isPetrol = ecu.fuelType === 'PETROL';
  const isDiesel = ecu.fuelType === 'DIESEL';
  const swUpper = `${detectedSw ?? ''} ${ecu.softwareVersion ?? ''}`.toUpperCase();
  const ecuIdUpper = ecu.id.toUpperCase();
  const hasRealDtcScan = Boolean(oemDtcScan && oemDtcScan.entries.length >= 10);

  const isToyotaDensoGen1Petrol =
    ecu.brandId === 'toyota' && isPetrol && /DENSO\s*76F00XX/.test(ecuIdUpper);
  const isToyotaCamry06E8x =
    ecu.brandId === 'toyota' && isPetrol && TOYOTA_CAMRY_2ARFE_SW_RX.test(swUpper);
  const isNoStartStopProfile =
    isToyotaDensoGen1Petrol ||
    isToyotaCamry06E8x ||
    NO_START_STOP_ECU_RX.test(ecuIdUpper);

  for (const sol of SOLUTIONS_CATALOG) {
    const totalLinked = sol.linkedDtcs.length;

    if (isUnknown) {
      result[sol.id] = {
        id: sol.id,
        supported: false,
        source: 'unsupported',
        presentDtcCount: null,
        totalLinkedDtcs: totalLinked,
        reason: 'ECU not identified',
      };
      continue;
    }

    if (isTcu && TCU_ENGINE_ONLY_SOLUTIONS.has(sol.id)) {
      result[sol.id] = {
        id: sol.id,
        supported: false,
        source: 'unsupported',
        presentDtcCount: null,
        totalLinkedDtcs: totalLinked,
        reason: 'Engine ECU only',
      };
      continue;
    }

    if (isPetrol && DIESEL_ONLY_SOLUTIONS.has(sol.id)) {
      result[sol.id] = {
        id: sol.id,
        supported: false,
        source: 'unsupported',
        presentDtcCount: null,
        totalLinkedDtcs: totalLinked,
        reason: 'Diesel ECU only',
      };
      continue;
    }

    if (isDiesel && PETROL_ONLY_SOLUTIONS.has(sol.id)) {
      result[sol.id] = {
        id: sol.id,
        supported: false,
        source: 'unsupported',
        presentDtcCount: null,
        totalLinkedDtcs: totalLinked,
        reason: 'Petrol ECU only',
      };
      continue;
    }

    if (sol.id === 'start_stop' && isNoStartStopProfile) {
      result[sol.id] = {
        id: sol.id,
        supported: false,
        source: 'hardware_profile',
        presentDtcCount: null,
        totalLinkedDtcs: totalLinked,
        reason: 'Not fitted on this ECU',
      };
      continue;
    }

    if (sol.id === 'hot_start' && isToyotaDensoGen1Petrol) {
      result[sol.id] = {
        id: sol.id,
        supported: false,
        source: 'hardware_profile',
        presentDtcCount: null,
        totalLinkedDtcs: totalLinked,
        reason: 'Diesel ECU only',
      };
      continue;
    }

    // Binary DTC-table verification (exact truth from the uploaded file!)
    if (hasRealDtcScan && totalLinked > 0) {
      const presentCount = countLinkedDtcsInScan(sol, oemDtcScan!);
      if (presentCount === 0) {
        // Never falsely padlock CAT on an identified petrol/hybrid ECU just because
        // its catalyst monitor table uses an unrecognized layout or offset.
        if (sol.id === 'cat' && !isDiesel) {
          result[sol.id] = {
            id: sol.id,
            supported: true,
            source: 'catalog_default',
            presentDtcCount: null,
            totalLinkedDtcs: totalLinked,
          };
          continue;
        }
        result[sol.id] = {
          id: sol.id,
          supported: false,
          source: 'binary_verified',
          presentDtcCount: 0,
          totalLinkedDtcs: totalLinked,
          reason: 'Not in this file',
        };
      } else {
        result[sol.id] = {
          id: sol.id,
          supported: true,
          source: 'binary_verified',
          presentDtcCount: presentCount,
          totalLinkedDtcs: totalLinked,
        };
      }
      continue;
    }

    // Known non-EGR / non-swirl-flap petrol calibration profiles (when no binary DTC scan overrides)
    if (
      (isToyotaCamry06E8x || isToyotaDensoGen1Petrol) &&
      (sol.id === 'egr' || sol.id === 'flaps')
    ) {
      result[sol.id] = {
        id: sol.id,
        supported: false,
        source: 'hardware_profile',
        presentDtcCount: null,
        totalLinkedDtcs: totalLinked,
        reason: 'Not fitted on this ECU',
      };
      continue;
    }

    result[sol.id] = {
      id: sol.id,
      supported: true,
      source: 'catalog_default',
      presentDtcCount: null,
      totalLinkedDtcs: totalLinked,
    };
  }

  return result;
}
