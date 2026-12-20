import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  History,
  Lock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  AuthorizedRepairCompliance,
  HARDWARE_SAFETY_DISCLAIMER,
  ImmutableBackupRecord,
  ProgrammingAttestation,
  UNSUPPORTED_CHECKSUM_BLOCK_MSG,
  WorkspaceSafetyReport,
  isComplianceAttestationValid,
} from '../engines';

interface SafetyComplianceModalProps {
  open: boolean;
  initialTab?: 'gate' | 'compliance' | 'backups';
  onClose: () => void;
  safetyReport: WorkspaceSafetyReport;
  canEnableProvisional?: boolean;
  onToggleProvisional?: (enabled: boolean) => void;
  repairCompliance: AuthorizedRepairCompliance;
  onUpdateCompliance: (next: AuthorizedRepairCompliance) => void;
  programmingAttestation: ProgrammingAttestation;
  onUpdateProgrammingAttestation: (next: ProgrammingAttestation) => void;
  immutableBackups: ImmutableBackupRecord[];
  onRestoreBackup: (originalSha256Hex: string) => Promise<{ ok: boolean; error?: string }>;
}

function StatusCell({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: 'ok' | 'warn' | 'bad' | 'neutral';
}) {
  const toneStyles =
    tone === 'ok'
      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
      : tone === 'bad'
        ? 'border-red-200 bg-red-50/80 text-red-800'
        : tone === 'warn'
          ? 'border-amber-200 bg-amber-50/80 text-amber-900'
          : 'border-neutral-200 bg-neutral-50 text-neutral-700';

  return (
    <div className={`rounded-xl border px-3 py-2.5 ${toneStyles}`}>
      <div className="text-[10px] font-bold uppercase tracking-[0.07em] opacity-75">
        {label}
      </div>
      <div className="mt-1 font-mono text-[12px] font-extrabold tracking-tight tabular-nums">
        {value}
      </div>
    </div>
  );
}

export const SafetyComplianceModal: React.FC<SafetyComplianceModalProps> = ({
  open,
  initialTab = 'gate',
  onClose,
  safetyReport,
  canEnableProvisional = false,
  onToggleProvisional,
  repairCompliance,
  onUpdateCompliance,
  programmingAttestation,
  onUpdateProgrammingAttestation,
  immutableBackups,
  onRestoreBackup,
}) => {
  const [tab, setTab] = useState<'gate' | 'compliance' | 'backups'>(initialTab);
  const [workflowType, setWorkflowType] =
    useState<AuthorizedRepairCompliance['workflowType']>(
      repairCompliance.workflowType === 'unverified'
        ? 'oem_repair'
        : repairCompliance.workflowType
    );
  const [techName, setTechName] = useState(repairCompliance.technicianName);
  const [workOrder, setWorkOrder] = useState(repairCompliance.workOrderRef);
  const [restoringSha, setRestoringSha] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setTechName(repairCompliance.technicianName);
      setWorkOrder(repairCompliance.workOrderRef);
      if (repairCompliance.workflowType !== 'unverified') {
        setWorkflowType(repairCompliance.workflowType);
      }
    }
  }, [open, initialTab, repairCompliance]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const complianceValid = isComplianceAttestationValid(repairCompliance);
  const modVal = safetyReport.modificationValidation;
  const bin = safetyReport.binaryAnalysis;
  const compat = safetyReport.compatibilityResult;

  const handleSaveCompliance = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateCompliance({
      authorized: true,
      workflowType,
      technicianName: techName.trim(),
      workOrderRef: workOrder.trim(),
      recordedAtMs: Date.now(),
    });
  };

  const handleRevokeCompliance = () => {
    onUpdateCompliance({
      authorized: false,
      workflowType: 'unverified',
      technicianName: '',
      workOrderRef: '',
      recordedAtMs: 0,
    });
    setTechName('');
    setWorkOrder('');
  };

  const handleRestore = async (sha: string) => {
    setRestoringSha(sha);
    try {
      await onRestoreBackup(sha);
    } finally {
      setRestoringSha(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="ECU Engineering Safety, Hardware Compatibility and Compliance"
    >
      <div className="w-full max-w-[920px] max-h-[90vh] rounded-2xl bg-white border border-neutral-200 shadow-2xl flex flex-col overflow-hidden text-[#0F1115]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-4 bg-[#0B0B0D] text-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#F97316]/20 border border-[#F97316]/40 text-[#FB923C] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[16px] font-extrabold tracking-tight truncate">
                ECU Safety, Checksum &amp; Hardware Programming Gate
              </h2>
              <p className="text-[11.5px] text-neutral-400 font-mono truncate">
                {safetyReport.identification.ecu.id} · {compat.protocol} · {compat.mcu}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close safety panel"
            className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center text-neutral-400 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-6 py-2.5 border-b border-neutral-200 bg-neutral-50 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTab('gate')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              tab === 'gate'
                ? 'bg-white text-[#0F1115] border border-neutral-200 shadow-2xs'
                : 'text-neutral-600 hover:text-neutral-900'
            }`}
          >
            <Cpu className="w-3.5 h-3.5 text-[#F97316]" />
            Safety &amp; Hardware Gate
          </button>
          <button
            type="button"
            onClick={() => setTab('compliance')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              tab === 'compliance'
                ? 'bg-white text-[#0F1115] border border-neutral-200 shadow-2xs'
                : 'text-neutral-600 hover:text-neutral-900'
            }`}
          >
            <Lock className="w-3.5 h-3.5 text-[#F97316]" />
            Authorized Repair Workflow
            {!complianceValid && modVal?.requiresComplianceAttestation && (
              <span className="font-mono text-[10.5px] font-extrabold text-red-600">
                · BLOCKED
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('backups')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              tab === 'backups'
                ? 'bg-white text-[#0F1115] border border-neutral-200 shadow-2xs'
                : 'text-neutral-600 hover:text-neutral-900'
            }`}
          >
            <History className="w-3.5 h-3.5 text-[#F97316]" />
            Immutable Backups ({immutableBackups.length}) &amp; Diagnostics ({safetyReport.diagnostics.length})
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto ztune-scroll-light p-6 space-y-5">
          {safetyReport.provisionalSupported ? (
            <div className="rounded-xl bg-amber-50 border border-amber-300 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-mono text-[13px] font-extrabold text-amber-950">
                    PROFESSIONAL CHECKSUM MODE · EXTERNAL FLASHER CS
                  </div>
                  <div className="text-[12px] text-amber-900 mt-0.5">
                    {safetyReport.checksumEvaluation.algorithmLabel}. No unknown checksum algorithm
                    is applied; native checksum bytes stay untouched and an external flasher must
                    compute checksums/CVN during programming.
                  </div>
                </div>
              </div>
              {onToggleProvisional && (
                <button
                  type="button"
                  onClick={() => onToggleProvisional(false)}
                  className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100/70 text-[11.5px] font-bold text-amber-900 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  Revert to Strict Block
                </button>
              )}
            </div>
          ) : (
            safetyReport.checksumStatus === 'CHECKSUM UNSUPPORTED' && (
              <div className="rounded-xl bg-red-50 border border-red-300 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-mono text-[13px] font-extrabold text-red-900">
                      {UNSUPPORTED_CHECKSUM_BLOCK_MSG}
                    </div>
                    <div className="text-[12px] text-red-800 mt-0.5">
                      {safetyReport.checksumEvaluation.algorithmLabel}. Calibration modification and
                      programming export are locked to prevent bricking the control module.
                    </div>
                  </div>
                </div>
                {canEnableProvisional && onToggleProvisional && (
                  <button
                    type="button"
                    onClick={() => onToggleProvisional(true)}
                    className="px-3.5 py-2 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white text-[12px] font-bold cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    Enable Professional (Ext Flasher)
                  </button>
                )}
              </div>
            )
          )}

          {tab === 'gate' && (
            <>
              {/* Canonical 7-Stage Technical Status Matrix */}
              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-[0.08em] text-neutral-500 mb-2">
                  Canonical Engine Statuses (A–I)
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <StatusCell
                    label="ECU ID (Engine B)"
                    value={safetyReport.ecuStatus}
                    tone={safetyReport.identification.identified ? 'ok' : 'bad'}
                  />
                  <StatusCell
                    label="Binary Integrity (A/C)"
                    value={safetyReport.fileValidityStatus}
                    tone={safetyReport.fileValidityStatus === 'FILE VALID' ? 'ok' : 'bad'}
                  />
                  <StatusCell
                    label="Dump State (Engine D)"
                    value={safetyReport.fileStateStatus}
                    tone={safetyReport.fileStateStatus === 'FILE ORIGINAL' ? 'ok' : 'warn'}
                  />
                  <StatusCell
                    label="Calibration Scan (D)"
                    value={safetyReport.modificationStatus}
                    tone={
                      safetyReport.modificationStatus === 'MODIFICATION NONE'
                        ? 'neutral'
                        : safetyReport.modificationStatus === 'MODIFICATION DETECTED'
                          ? 'ok'
                          : 'warn'
                    }
                  />
                  <StatusCell
                    label="Checksum (Engine F)"
                    value={
                      safetyReport.provisionalSupported
                        ? 'PROFESSIONAL (EXT CS)'
                        : safetyReport.checksumStatus
                    }
                    tone={
                      safetyReport.checksumStatus === 'CHECKSUM VALID'
                        ? 'ok'
                        : safetyReport.provisionalSupported
                          ? 'warn'
                          : 'bad'
                    }
                  />
                  <StatusCell
                    label="Hardware Match (C/I)"
                    value={safetyReport.hardwareStatus}
                    tone={
                      safetyReport.hardwareStatus === 'HARDWARE COMPATIBLE' ? 'ok' : 'bad'
                    }
                  />
                  <StatusCell
                    label="Programming Gate (I)"
                    value={safetyReport.gateStatus}
                    tone={safetyReport.gateStatus === 'PROGRAMMING READY' ? 'ok' : 'bad'}
                  />
                  <StatusCell
                    label="Original Vault (H)"
                    value={
                      safetyReport.hasImmutableBackup
                        ? `LOCKED ${safetyReport.immutableBackupSha256?.slice(0, 8).toUpperCase()}`
                        : 'NO BACKUP YET'
                    }
                    tone={safetyReport.hasImmutableBackup ? 'ok' : 'neutral'}
                  />
                </div>
              </div>

              {/* Engine C: Binary & MCU Architecture */}
              {bin && (
                <div className="rounded-xl border border-neutral-200 overflow-hidden">
                  <div className="px-4 py-2.5 bg-neutral-50 border-b border-neutral-200 flex items-center justify-between">
                    <span className="text-[12px] font-bold text-[#0F1115]">
                      Engine C · Binary Structure &amp; Memory Layout
                    </span>
                    <span className="font-mono text-[11px] text-neutral-600 tabular-nums">
                      Arch: {bin.detectedArchitecture.toUpperCase()} ({bin.endianness.toUpperCase()}) · Reset: {bin.resetVectorHex} · Entropy: {bin.entropyEstimate.toFixed(2)} b/B
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 bg-white">
                    {bin.calibrationRegions.map((reg) => (
                      <div key={reg.name} className="p-3">
                        <div className="text-[11px] font-bold text-neutral-800">{reg.name}</div>
                        <div className="font-mono text-[11px] text-neutral-500 tabular-nums mt-0.5">
                          0x{reg.startOffset.toString(16).toUpperCase().padStart(6, '0')}–0x
                          {reg.endOffset.toString(16).toUpperCase().padStart(6, '0')}
                        </div>
                        <div className="font-mono text-[11px] font-semibold text-neutral-700 mt-1 tabular-nums">
                          CRC32 {reg.crc32Hex}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Engine I: Pre-Programming Attestation & 9-Point Gate */}
              <div className="rounded-xl border border-neutral-200 p-4 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[13.5px] font-extrabold text-[#0F1115]">
                      Pre-Programming Safety &amp; Bench Power Interlocks
                    </h3>
                    <p className="text-[11.5px] text-neutral-500">
                      Erase/write operations remain blocked until all hardware, checksum, and power checks pass.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <label className="text-[11.5px] font-semibold text-neutral-600" htmlFor="psu-volts">
                      Supply Voltage (V):
                    </label>
                    <input
                      id="psu-volts"
                      type="number"
                      step="0.1"
                      min="9.0"
                      max="16.5"
                      value={programmingAttestation.powerSupplyVolts}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        onUpdateProgrammingAttestation({
                          ...programmingAttestation,
                          powerSupplyVolts: Number.isFinite(v) ? v : 0,
                        });
                      }}
                      className="w-20 px-2.5 py-1 rounded-lg border border-neutral-300 font-mono text-[12px] font-bold tabular-nums text-right"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="flex items-center gap-2.5 rounded-lg border border-neutral-200 px-3 py-2 cursor-pointer hover:bg-neutral-50 text-[12px] font-medium">
                    <input
                      type="checkbox"
                      checked={programmingAttestation.voltageStableConfirmed}
                      onChange={(e) =>
                        onUpdateProgrammingAttestation({
                          ...programmingAttestation,
                          voltageStableConfirmed: e.target.checked,
                        })
                      }
                    />
                    <span>Battery / Bench PSU stable (12.0–15.5V)</span>
                  </label>
                  <label className="flex items-center gap-2.5 rounded-lg border border-neutral-200 px-3 py-2 cursor-pointer hover:bg-neutral-50 text-[12px] font-medium">
                    <input
                      type="checkbox"
                      checked={programmingAttestation.commStableConfirmed}
                      onChange={(e) =>
                        onUpdateProgrammingAttestation({
                          ...programmingAttestation,
                          commStableConfirmed: e.target.checked,
                        })
                      }
                    />
                    <span>Interface CAN / K-Line / Bootlink stable</span>
                  </label>
                  <label className="flex items-center gap-2.5 rounded-lg border border-neutral-200 px-3 py-2 cursor-pointer hover:bg-neutral-50 text-[12px] font-medium">
                    <input
                      type="checkbox"
                      checked={programmingAttestation.targetRegionConfirmed}
                      onChange={(e) =>
                        onUpdateProgrammingAttestation({
                          ...programmingAttestation,
                          targetRegionConfirmed: e.target.checked,
                        })
                      }
                    />
                    <span>Target flash/cal regions verified</span>
                  </label>
                </div>

                <div className="rounded-xl border border-neutral-200 divide-y divide-neutral-100 overflow-hidden">
                  {compat.checks.map((chk) => (
                    <div
                      key={chk.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white text-[12px]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {chk.passed ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : (
                          <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold text-[#0F1115]">{chk.label}</div>
                          <div className="text-[11px] text-neutral-500 truncate">{chk.detail}</div>
                        </div>
                      </div>
                      <span
                        className={`font-mono text-[11px] font-bold shrink-0 ${
                          chk.passed ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {chk.passed ? 'PASS' : 'BLOCK'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-[11.5px] text-amber-950 leading-relaxed flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{HARDWARE_SAFETY_DISCLAIMER}</span>
              </div>
            </>
          )}

          {tab === 'compliance' && (
            <div className="space-y-4">
              <div
                className={`rounded-xl border p-4 ${
                  complianceValid
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : 'bg-amber-50/80 border-amber-200'
                }`}
              >
                <div className="text-[13px] font-extrabold text-[#0F1115]">
                  {complianceValid
                    ? 'Authorized Repair Compliance Recorded'
                    : 'Emissions, Anti-Theft (IMMO) & Torque Supervision Lock'}
                </div>
                <p className="text-[12px] text-neutral-700 mt-1 leading-relaxed">
                  Modifying emissions controls (DPF, EGR, AdBlue/SCR, NOx, CAT, Lambda, EVAP,
                  Readiness), vehicle anti-theft (IMMO / Unlock), or safety torque monitoring is
                  strictly blocked unless part of an authorized OEM diagnostic repair, certified
                  bench recovery, or documented off-road competition workflow.
                </p>
                {complianceValid && (
                  <div className="mt-2 font-mono text-[11.5px] text-emerald-900">
                    Active Authorization: {repairCompliance.workflowType.toUpperCase()} · Tech:{' '}
                    {repairCompliance.technicianName} · WO/VIN: {repairCompliance.workOrderRef}
                  </div>
                )}
              </div>

              <form onSubmit={handleSaveCompliance} className="rounded-xl border border-neutral-200 p-4 space-y-3.5">
                <div>
                  <label className="block text-[11.5px] font-bold text-neutral-700 mb-1" htmlFor="wf-type">
                    Verified Repair / Legal Workflow Classification
                  </label>
                  <select
                    id="wf-type"
                    value={workflowType}
                    onChange={(e) =>
                      setWorkflowType(e.target.value as AuthorizedRepairCompliance['workflowType'])
                    }
                    className="w-full px-3 py-2 rounded-lg border border-neutral-300 text-[12.5px] bg-white"
                  >
                    <option value="oem_repair">Authorized OEM Diagnostic Repair / Component Replacement</option>
                    <option value="offroad_motorsport">Off-Road / Closed-Course Motorsport Competition</option>
                    <option value="bench_recovery">Authorized Bench ECU Cloning &amp; Immobilizer Recovery</option>
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11.5px] font-bold text-neutral-700 mb-1" htmlFor="tech-name">
                      Certified Technician Name / ID *
                    </label>
                    <input
                      id="tech-name"
                      type="text"
                      required
                      minLength={2}
                      placeholder="e.g. Awat M. / Tech #104"
                      value={techName}
                      onChange={(e) => setTechName(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-300 text-[12.5px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-bold text-neutral-700 mb-1" htmlFor="wo-ref">
                      Work Order / VIN Reference *
                    </label>
                    <input
                      id="wo-ref"
                      type="text"
                      required
                      minLength={2}
                      placeholder="e.g. WO-2026-441 / VIN..."
                      value={workOrder}
                      onChange={(e) => setWorkOrder(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-300 text-[12.5px]"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {complianceValid ? (
                    <button
                      type="button"
                      onClick={handleRevokeCompliance}
                      className="px-3.5 py-2 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[12px] font-bold cursor-pointer whitespace-nowrap"
                    >
                      Revoke Authorization
                    </button>
                  ) : (
                    <span className="text-[11px] text-neutral-500">
                      Recorded in local operation audit log.
                    </span>
                  )}
                  <button
                    type="submit"
                    disabled={techName.trim().length < 2 || workOrder.trim().length < 2}
                    className="px-4 py-2 rounded-lg bg-[#F97316] hover:bg-[#EA580C] disabled:opacity-45 text-white text-[12.5px] font-bold cursor-pointer whitespace-nowrap"
                  >
                    Record Authorized Workflow Attestation
                  </button>
                </div>
              </form>
            </div>
          )}

          {tab === 'backups' && (
            <div className="space-y-4">
              <div>
                <h3 className="text-[11.5px] font-bold uppercase tracking-[0.07em] text-neutral-500 mb-2">
                  Engine H · Immutable SHA-256 Original Backup Vault
                </h3>
                {immutableBackups.length === 0 ? (
                  <div className="rounded-xl border border-neutral-200 p-6 text-center text-[12.5px] text-neutral-500">
                    Upload an ECU binary dump to create a write-once SHA-256 immutable original backup.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {immutableBackups.map((b) => (
                      <div
                        key={b.originalSha256Hex}
                        className="rounded-xl border border-neutral-200 p-3.5 bg-white space-y-2"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[13px] font-extrabold text-[#0F1115] truncate">
                              {b.ecuId} · {b.fileName}
                            </div>
                            <div className="font-mono text-[11px] text-neutral-500 tabular-nums truncate">
                              SHA-256: {b.originalSha256Hex} · {b.fileSizeBytes.toLocaleString()} B ·{' '}
                              {new Date(b.createdAtMs).toLocaleString()}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={restoringSha === b.originalSha256Hex}
                            onClick={() => void handleRestore(b.originalSha256Hex)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B0B0D] hover:bg-[#1F232B] text-white text-[11.5px] font-bold cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-[#F97316]" />
                            {restoringSha === b.originalSha256Hex
                              ? 'Verifying SHA-256...'
                              : 'Restore Verified Original'}
                          </button>
                        </div>
                        {b.operations.length > 0 && (
                          <div className="border-t border-neutral-100 pt-2 space-y-1">
                            {b.operations.slice(-4).map((op, idx) => (
                              <div
                                key={`${op.timestampMs}-${idx}`}
                                className="flex items-center justify-between gap-2 text-[11px] font-mono text-neutral-600"
                              >
                                <span className="truncate">
                                  <span className="font-bold text-neutral-800">{op.operation}</span> · {op.note}
                                </span>
                                <span className="shrink-0 tabular-nums text-neutral-400">
                                  {new Date(op.timestampMs).toLocaleTimeString()}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-[11.5px] font-bold uppercase tracking-[0.07em] text-neutral-500 mb-2">
                  Engine J · Active Diagnostics &amp; Safety Findings
                </h3>
                {safetyReport.diagnostics.length === 0 ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-[12px] font-semibold text-emerald-800">
                    No active safety blockers or file diagnostics reported.
                  </div>
                ) : (
                  <div className="rounded-xl border border-neutral-200 divide-y divide-neutral-100 overflow-hidden">
                    {safetyReport.diagnostics.map((d) => (
                      <div
                        key={d.id}
                        className="px-3.5 py-2.5 flex items-start justify-between gap-3 bg-white text-[12px]"
                      >
                        <div className="min-w-0">
                          <span className="font-mono text-[11px] font-bold text-[#EA580C] mr-2">
                            [Engine {d.engine}] {d.code}
                          </span>
                          <span className="text-neutral-800">{d.message}</span>
                        </div>
                        <span
                          className={`font-mono text-[10.5px] font-bold uppercase shrink-0 ${
                            d.severity === 'block' || d.severity === 'error'
                              ? 'text-red-600'
                              : d.severity === 'warn'
                                ? 'text-amber-600'
                                : 'text-neutral-500'
                          }`}
                        >
                          {d.severity}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
