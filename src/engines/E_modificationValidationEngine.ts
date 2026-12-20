import { EcuDefinition, SolutionId } from '../types/ztune';
import {
  AuthorizedRepairCompliance,
  CalibrationAnalysisReport,
  ModificationValidationResult,
} from './types';

export const EMISSIONS_SOLUTIONS = new Set<SolutionId>([
  'dpf',
  'egr',
  'adblue',
  'nox',
  'lambda',
  'cat',
  'evap',
  'readiness',
]);

export const ANTI_THEFT_SOLUTIONS = new Set<SolutionId>(['immo', 'unlock']);
export const SAFETY_TORQUE_SOLUTIONS = new Set<SolutionId>(['torque']);

export function getRestrictedCategoriesForSolutions(
  solutions: SolutionId[]
): Array<'emissions' | 'safety_torque' | 'anti_theft'> {
  const cats = new Set<'emissions' | 'safety_torque' | 'anti_theft'>();
  for (const s of solutions) {
    if (EMISSIONS_SOLUTIONS.has(s)) cats.add('emissions');
    if (ANTI_THEFT_SOLUTIONS.has(s)) cats.add('anti_theft');
    if (SAFETY_TORQUE_SOLUTIONS.has(s)) cats.add('safety_torque');
  }
  return Array.from(cats);
}

export function isComplianceAttestationValid(
  compliance?: AuthorizedRepairCompliance | null
): boolean {
  if (!compliance || !compliance.authorized) return false;
  if (compliance.workflowType === 'unverified') return false;
  if (compliance.technicianName.trim().length < 2) return false;
  if (compliance.workOrderRef.trim().length < 2) return false;
  return true;
}

export function evaluateModificationValidationEngine(params: {
  ecu: EcuDefinition;
  ecuIdentified: boolean;
  fileValid: boolean;
  activeSolutions: SolutionId[];
  disabledDtcs: string[];
  calibrationReport: CalibrationAnalysisReport | null;
  repairCompliance?: AuthorizedRepairCompliance | null;
  candidateAddSolution?: SolutionId;
  candidateDisableDtc?: string;
}): ModificationValidationResult {
  const {
    ecu,
    ecuIdentified,
    fileValid,
    activeSolutions,
    disabledDtcs,
    calibrationReport,
    repairCompliance,
    candidateAddSolution,
    candidateDisableDtc,
  } = params;

  const errors: string[] = [];
  const warnings: string[] = [];

  if (!fileValid) {
    errors.push('Cannot modify a corrupted or unreadable binary file.');
  }
  if (!ecuIdentified || ecu.id === 'UNKNOWN_ECU') {
    errors.push('UNKNOWN ECU — Modifications are blocked until the ECU hardware/software is identified.');
  }

  const existingModDetected = Boolean(calibrationReport?.isModified);
  const partialModDetected = Boolean(calibrationReport?.isPartiallyModified);

  if (partialModDetected) {
    warnings.push(
      'Partially modified or tampered calibration sector detected — verify baseline integrity before patching.'
    );
  }

  let duplicateModSkipped = false;
  if (candidateAddSolution && activeSolutions.includes(candidateAddSolution)) {
    duplicateModSkipped = true;
    warnings.push(
      `Modification "${candidateAddSolution.toUpperCase()}" is already active in this calibration.`
    );
  }
  if (
    candidateDisableDtc &&
    disabledDtcs.some((d) => d.toUpperCase() === candidateDisableDtc.toUpperCase())
  ) {
    duplicateModSkipped = true;
    warnings.push(
      `DTC "${candidateDisableDtc.toUpperCase()}" is already disabled in the fault mask table.`
    );
  }

  const effectiveSolutions = candidateAddSolution
    ? Array.from(new Set([...activeSolutions, candidateAddSolution]))
    : activeSolutions;

  const restrictedCategories = getRestrictedCategoriesForSolutions(effectiveSolutions);
  const requiresComplianceAttestation = restrictedCategories.length > 0;
  const complianceOk = !requiresComplianceAttestation || isComplianceAttestationValid(repairCompliance);

  if (requiresComplianceAttestation && !complianceOk) {
    const labels = restrictedCategories
      .map((c) =>
        c === 'emissions'
          ? 'emissions control (DPF/EGR/AdBlue/NOx/CAT/Lambda/EVAP/Readiness)'
          : c === 'anti_theft'
            ? 'vehicle anti-theft / IMMO'
            : 'safety torque supervision'
      )
      .join(', ');
    errors.push(
      `SAFETY VALIDATION FAILED: ${labels} modifications require verified Authorized Repair / Off-Road Motorsport Workflow attestation (technician ID & work-order reference).`
    );
  }

  let status: ModificationValidationResult['status'] = 'VALID';
  if (requiresComplianceAttestation && !complianceOk) {
    status = 'SAFETY VALIDATION FAILED';
  } else if (errors.length > 0) {
    status = 'BLOCKED';
  }

  return {
    allowed: errors.length === 0,
    status,
    restrictedCategories,
    requiresComplianceAttestation,
    existingModDetected,
    duplicateModSkipped,
    partialModDetected,
    unrelatedRegionsPreserved: !partialModDetected,
    errors,
    warnings,
  };
}
