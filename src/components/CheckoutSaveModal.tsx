import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crown,
  Download,
  FileDiff,
  Receipt,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import { PRO_UPGRADE_TOKEN_COST } from '../data/ecuCatalog';
import {
  HARDWARE_SAFETY_DISCLAIMER,
  UNSUPPORTED_CHECKSUM_BLOCK_MSG,
  WorkspaceSafetyReport,
} from '../engines';
import { CheckoutOrder, PlanTier, TuningProject } from '../types/ztune';
import {
  PatchDiffRow,
  buildPatchDiffRows,
  calculateTokenBreakdown,
} from '../utils/checksumEngine';
import { ManualDtcBytePatch, OemDtcScanResult } from '../utils/dtcBinaryEngine';

interface CheckoutSaveModalProps {
  open: boolean;
  initialTab?: 'summary' | 'diff' | 'orders';
  onClose: () => void;
  project: TuningProject;
  realDiffRows?: PatchDiffRow[];
  oemDtcScan?: OemDtcScanResult | null;
  manualBytePatches?: ManualDtcBytePatch[];
  safetyReport?: WorkspaceSafetyReport;
  hasUploadedBinary?: boolean;
  canEnableProvisional?: boolean;
  onToggleProvisional?: (enabled: boolean) => void;
  onOpenSafetyGate?: () => void;
  tokens: number;
  plan: PlanTier;
  orders: CheckoutOrder[];
  onFixChecksum: () => void;
  onExportAndSave: (tokenCost: number, summary: string) => Promise<void>;
  onUpgradePro: () => Promise<void>;
}

export const CheckoutSaveModal: React.FC<CheckoutSaveModalProps> = ({
  open,
  initialTab = 'summary',
  onClose,
  project,
  realDiffRows,
  oemDtcScan,
  manualBytePatches,
  safetyReport,
  hasUploadedBinary = false,
  canEnableProvisional = false,
  onToggleProvisional,
  onOpenSafetyGate,
  tokens,
  plan,
  orders,
  onFixChecksum,
  onExportAndSave,
  onUpgradePro,
}) => {
  const [tab, setTab] = useState<'summary' | 'diff' | 'orders'>(initialTab);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const { items, totalTokens } = calculateTokenBreakdown(project);
  const diffRows = buildPatchDiffRows(project, realDiffRows, {
    oemDtcScan,
    hasUploadedBinary,
    manualBytePatches,
  });
  const isProvisional = Boolean(hasUploadedBinary && safetyReport?.provisionalSupported);
  const isUnsupportedChecksum =
    hasUploadedBinary &&
    safetyReport?.checksumStatus === 'CHECKSUM UNSUPPORTED' &&
    !isProvisional;
  const isChecksumOk =
    (project.checksumStatus === 'correct' &&
      (!hasUploadedBinary || safetyReport?.checksumStatus === 'CHECKSUM VALID')) ||
    isProvisional;
  const gateReady =
    !hasUploadedBinary ||
    (safetyReport ? safetyReport.gateStatus === 'PROGRAMMING READY' : true);
  const canAfford = tokens >= totalTokens;
  const canAffordPro = tokens >= PRO_UPGRADE_TOKEN_COST;

  const handleCheckout = async () => {
    if (!isChecksumOk || !gateReady || !canAfford || busy) return;
    setBusy(true);
    try {
      const summary =
        items.length > 0
          ? items.map((i) => i.label).slice(0, 4).join(', ') +
            (items.length > 4 ? ` +${items.length - 4}` : '')
          : 'Verified Stock Binary Export';
      await onExportAndSave(totalTokens, summary);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handlePro = async () => {
    if (plan === 'pro' || !canAffordPro || busy) return;
    setBusy(true);
    try {
      await onUpgradePro();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Checkout & Export"
    >
      <div className="w-full max-w-[760px] max-h-[88vh] rounded-2xl bg-white border border-neutral-200 shadow-2xl flex flex-col overflow-hidden text-[#0F1115]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-[17px] font-extrabold tracking-tight">
              Checkout &amp; Calibration Export
            </h2>
            <p className="text-[12px] text-neutral-500 font-mono truncate">
              {project.ecuId} · {project.fileName} · {project.fileSizeBytes.toLocaleString()} bytes
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="px-3 py-1.5 rounded-xl bg-[#FFF7ED] border border-[#FED7AA] text-[12.5px] font-mono tabular-nums">
              <span className="font-extrabold text-[#EA580C]">
                {tokens.toLocaleString()}
              </span>{' '}
              <span className="text-neutral-500 font-sans text-[11.5px]">tokens</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-8 h-8 rounded-lg hover:bg-neutral-100 flex items-center justify-center text-neutral-500 hover:text-neutral-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className="px-6 py-3 border-b border-neutral-100 flex items-center gap-1 bg-neutral-50/70">
          <button
            type="button"
            onClick={() => setTab('summary')}
            className={`px-3.5 py-1.5 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer ${
              tab === 'summary'
                ? 'bg-white text-[#0F1115] shadow-xs border border-neutral-200/70'
                : 'text-neutral-600 hover:text-neutral-900'
            }`}
          >
            Order Summary ({items.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('diff')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer ${
              tab === 'diff'
                ? 'bg-white text-[#0F1115] shadow-xs border border-neutral-200/70'
                : 'text-neutral-600 hover:text-neutral-900'
            }`}
          >
            <FileDiff className="w-3.5 h-3.5" />
            Hex Diff ({diffRows.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('orders')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer ${
              tab === 'orders'
                ? 'bg-white text-[#0F1115] shadow-xs border border-neutral-200/70'
                : 'text-neutral-600 hover:text-neutral-900'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            History ({orders.length})
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto ztune-scroll-light p-6 space-y-5">
          {isProvisional && (
            <div className="rounded-xl bg-amber-50 border border-amber-300 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4.5 h-4.5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="text-[13px] font-bold text-amber-950">
                    Professional Checksum Mode · External Flasher CS
                  </div>
                  <div className="text-[11.5px] text-amber-900">
                    No unverified checksum algorithm will be written into your ROM. Native checksum bytes remain untouched; export saves as <span className="font-mono font-semibold">_PROFESSIONAL_EXTCS.bin</span> for your bench/OBD flasher to compute checksums during write.
                  </div>
                </div>
              </div>
              {onToggleProvisional && (
                <button
                  type="button"
                  onClick={() => onToggleProvisional(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100/70 text-amber-900 text-[11.5px] font-bold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  Revert to Strict Block
                </button>
              )}
            </div>
          )}

          {!isChecksumOk && (
            <div className="rounded-xl bg-[#FEF2F2] border border-[#FCA5A5] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4.5 h-4.5 text-[#DC2626] shrink-0 mt-0.5" />
                <div>
                  <div className="text-[13px] font-bold text-[#991B1B]">
                    {isUnsupportedChecksum
                      ? UNSUPPORTED_CHECKSUM_BLOCK_MSG
                      : 'Export blocked · checksum is invalid'}
                  </div>
                  <div className="text-[11.5px] text-[#B91C1C]">
                    {isUnsupportedChecksum
                      ? 'Unsupported flash checksum algorithm. ATunerMasterProByAWAT never guesses or forces an unverified checksum algorithm onto an ECU binary.'
                      : 'ATunerMasterProByAWAT never exports a file with an unverified checksum. Fix blocks first.'}
                  </div>
                </div>
              </div>
              {isUnsupportedChecksum && canEnableProvisional && onToggleProvisional && (
                <button
                  type="button"
                  onClick={() => onToggleProvisional(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white text-[12px] font-bold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  Enable Professional (Ext Flasher)
                </button>
              )}
              {!isUnsupportedChecksum && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onFixChecksum();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-[12px] font-bold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  Fix checksum
                </button>
              )}
            </div>
          )}

          {hasUploadedBinary && safetyReport && !gateReady && (
            <div className="rounded-xl bg-amber-50 border border-amber-300 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="w-4.5 h-4.5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="text-[13px] font-bold text-amber-950 font-mono">
                    {safetyReport.gateStatus}
                  </div>
                  <div className="text-[11.5px] text-amber-900">
                    {safetyReport.compatibilityResult.blockers[0] ??
                      'Confirm hardware compatibility, supply voltage (>=12.0V), and target sectors in the Safety Gate.'}
                  </div>
                </div>
              </div>
              {onOpenSafetyGate && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSafetyGate();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0B0B0D] hover:bg-[#1F232B] text-white text-[12px] font-bold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#F97316]" />
                  Open Safety Gate
                </button>
              )}
            </div>
          )}

          {!canAfford && (
            <div className="rounded-xl bg-[#FFFBEB] border border-[#FCD34D] px-4 py-3 flex items-start gap-2.5">
              <AlertTriangle className="w-4.5 h-4.5 text-[#D97706] shrink-0 mt-0.5" />
              <div>
                <div className="text-[13px] font-bold text-[#92400E]">
                  Insufficient tokens · need {(totalTokens - tokens).toLocaleString()} more
                </div>
                <div className="text-[11.5px] text-[#B45309]">
                  Your current balance is {tokens.toLocaleString()} tokens and this export requires {totalTokens.toLocaleString()} tokens. Ask the administrator to top up your wallet.
                </div>
              </div>
            </div>
          )}

          {tab === 'summary' && (
            <>
              {items.length === 0 ? (
                <div className="py-8 text-center rounded-xl border border-neutral-200 bg-neutral-50/70">
                  <p className="text-[13.5px] font-semibold text-neutral-700">
                    No active modifications selected
                  </p>
                  <p className="text-[12px] text-neutral-500 mt-1">
                    Enable Custom Tunes, Solution switches, or DTC removals — or export the verified stock binary for 0 tokens.
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-neutral-200 divide-y divide-neutral-100 overflow-hidden">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 bg-white"
                    >
                      <div>
                        <div className="text-[13px] font-bold text-[#0F1115]">
                          {item.label}
                        </div>
                        <div className="text-[11.5px] text-neutral-500">
                          {item.detail}
                        </div>
                      </div>
                      <span className="font-mono tabular-nums text-[12.5px] font-bold text-[#EA580C] shrink-0">
                        {item.tokens} tokens
                      </span>
                    </div>
                  ))}
                  <div className="px-4 py-3 bg-neutral-50 flex items-center justify-between text-[13.5px]">
                    <span className="font-bold text-[#0F1115]">Total Export Cost</span>
                    <span className="font-mono tabular-nums font-extrabold text-[#0F1115]">
                      {totalTokens.toLocaleString()} tokens
                    </span>
                  </div>
                </div>
              )}

              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-[11.5px] text-amber-900 leading-relaxed">
                <strong>Hardware &amp; Binary Integrity Notice:</strong> {HARDWARE_SAFETY_DISCLAIMER}
              </div>

              {/* Pro Plan Unlock Card */}
              <div className="rounded-xl bg-[#0F1115] text-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-[#F97316]/20 text-[#FB923C] flex items-center justify-center shrink-0">
                    <Crown className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-[13.5px] font-bold flex items-center gap-2">
                      ATunerMasterProByAWAT Pro Tier
                      {plan === 'pro' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#34D399]">
                          · <CheckCircle2 className="w-3.5 h-3.5" /> Active
                        </span>
                      )}
                    </div>
                    <p className="text-[11.5px] text-neutral-400 mt-0.5">
                      Unlocks Torque monitoring removal and TPROT / OBD Unlock solutions across all supported ECUs.
                    </p>
                  </div>
                </div>
                {plan === 'standard' && (
                  <button
                    type="button"
                    disabled={!canAffordPro || busy}
                    onClick={handlePro}
                    className="px-4 py-2 rounded-lg bg-[#F97316] hover:bg-[#EA580C] disabled:opacity-50 text-white text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 font-mono tabular-nums"
                  >
                    Unlock · {PRO_UPGRADE_TOKEN_COST} tok
                  </button>
                )}
              </div>
            </>
          )}

          {tab === 'diff' && (
            <div className="rounded-xl border border-neutral-200 overflow-hidden">
              {diffRows.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-neutral-500">
                  Binary matches original dump byte-for-byte. No patched addresses yet.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-500 font-semibold">
                    <tr>
                      <th className="py-2.5 px-4">Address</th>
                      <th className="py-2.5 px-3">Patch</th>
                      <th className="py-2.5 px-3">Original Hex</th>
                      <th className="py-2.5 px-3">Modified Hex</th>
                      <th className="py-2.5 px-4 text-right">Block</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 font-mono tabular-nums">
                    {diffRows.map((row) => (
                      <tr key={`${row.offset}-${row.label}`}>
                        <td className="py-2.5 px-4 text-neutral-700 font-semibold">
                          {row.offset}
                        </td>
                        <td className="py-2.5 px-3 font-sans text-neutral-800">
                          {row.label}
                        </td>
                        <td className="py-2.5 px-3 text-neutral-400 line-through">
                          {row.originalBytes}
                        </td>
                        <td className="py-2.5 px-3 text-[#16A34A] font-semibold">
                          {row.modifiedBytes}
                        </td>
                        <td className="py-2.5 px-4 text-right font-sans text-neutral-500">
                          {row.blockLabel}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {tab === 'orders' && (
            <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 overflow-hidden">
              {orders.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-neutral-500">
                  No completed exports or upgrades yet.
                </div>
              ) : (
                orders.map((ord) => (
                  <div
                    key={ord.id}
                    className="px-4 py-3 flex items-center justify-between gap-3 bg-white"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-bold text-[#0F1115] truncate">
                        {ord.summary}
                      </div>
                      <div className="text-[11px] text-neutral-500 font-mono truncate mt-0.5">
                        {ord.ecuId} · {ord.fileName} ·{' '}
                        {new Date(ord.createdAtMs).toLocaleString()}
                      </div>
                    </div>
                    <span className="font-mono tabular-nums text-[12px] font-bold text-neutral-700 shrink-0">
                      −{ord.tokenCost.toLocaleString()} tok
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-neutral-200 bg-neutral-50 flex flex-wrap items-center justify-between gap-3">
          <div className="text-[12px] text-neutral-600 tabular-nums">
            Remaining balance after export:{' '}
            <span className="font-mono font-bold text-[#0F1115]">
              {Math.max(0, tokens - totalTokens).toLocaleString()} tokens
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-100 text-[12.5px] font-semibold text-neutral-700 cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              disabled={!isChecksumOk || !gateReady || !canAfford || busy}
              onClick={handleCheckout}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] disabled:bg-neutral-200 disabled:text-neutral-400 text-white text-[12.5px] font-bold transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              {busy
                ? 'Verifying & Exporting...'
                : isProvisional
                  ? totalTokens > 0
                    ? `Checkout & Export Professional .bin (${totalTokens} tok)`
                    : 'Export Professional .bin'
                  : totalTokens > 0
                    ? `Checkout & Save .bin (${totalTokens} tok)`
                    : 'Save verified .bin'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
