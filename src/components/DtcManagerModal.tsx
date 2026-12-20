import React, { useEffect, useMemo, useState } from 'react';
import { RotateCcw, Search, ShieldOff, X } from 'lucide-react';
import { BASE_DTC_TABLE, SOLUTIONS_CATALOG } from '../data/ecuCatalog';
import { TuningProject } from '../types/ztune';
import { calculateDtcStats } from '../utils/checksumEngine';
import { OemDtcScanResult } from '../utils/dtcBinaryEngine';

interface DtcManagerModalProps {
  open: boolean;
  project: TuningProject;
  oemDtcScan?: OemDtcScanResult | null;
  hasUploadedBinary?: boolean;
  onClose: () => void;
  onToggleDtc: (code: string) => void;
  onBatchDisableDtcs: (codes: string[]) => void;
  onRestoreManualDtcs: () => void;
}

type StatusFilter = 'all' | 'active' | 'off';

export const DtcManagerModal: React.FC<DtcManagerModalProps> = ({
  open,
  project,
  oemDtcScan,
  hasUploadedBinary = false,
  onClose,
  onToggleDtc,
  onBatchDisableDtcs,
  onRestoreManualDtcs,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [systemFilter, setSystemFilter] = useState<string>('ALL');
  const [batchInput, setBatchInput] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const solutionLinkedMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const solId of project.activeSolutions) {
      const def = SOLUTIONS_CATALOG.find((s) => s.id === solId);
      if (!def) continue;
      for (const code of def.linkedDtcs) {
        map.set(code, def.label);
      }
    }
    return map;
  }, [project.activeSolutions]);

  const isUnknownEcu = project.ecuId === 'UNKNOWN_ECU';

  const tableRows = useMemo(() => {
    if (isUnknownEcu) return [];
    const manualSet = new Set(project.disabledDtcs);
    const knownCodes = new Set(BASE_DTC_TABLE.map((r) => r.code));

    const scannedExtraRows: Array<{
      code: string;
      manufacturerHex: string;
      description: string;
      system: string;
      addressHex: string;
      linkedSolution?: string;
      stockDisabled?: boolean;
    }> = [];

    if (oemDtcScan && oemDtcScan.entries.length > 0) {
      const seenExtra = new Set<string>();
      for (const entry of oemDtcScan.entries) {
        if (knownCodes.has(entry.code) || seenExtra.has(entry.code)) continue;
        seenExtra.add(entry.code);
        scannedExtraRows.push({
          code: entry.code,
          manufacturerHex: entry.manufacturerHex,
          description:
            entry.description ||
            `OEM ROM Trouble Code (${entry.format.replace(/_/g, ' ')})`,
          system: entry.system || 'OEM ROM Table',
          addressHex: `0x${entry.codeOffset.toString(16).toUpperCase().padStart(6, '0')}`,
          linkedSolution: undefined,
          stockDisabled: false,
        });
      }
    }

    const customRows = project.disabledDtcs
      .filter((c) => !knownCodes.has(c) && !oemDtcScan?.byCode.has(c))
      .map((c) => ({
        code: c,
        manufacturerHex: `0x${c.replace(/^[A-Z]/, '')}`,
        description: `ECU Fault Mask (${project.ecuId})`,
        system: 'Custom',
        addressHex: hasUploadedBinary ? 'ATCAL1 Mask' : 'Pending Buffer',
        linkedSolution: undefined,
        stockDisabled: false,
      }));

    const relevant = [...BASE_DTC_TABLE, ...scannedExtraRows, ...customRows];

    return relevant.map((row) => {
      const maskedBySolution = solutionLinkedMap.get(row.code);
      const isManualOff = manualSet.has(row.code);
      const isOff = Boolean(row.stockDisabled || maskedBySolution || isManualOff);
      const oemMatches = oemDtcScan?.byCode.get(row.code);
      const firstMatch = oemMatches && oemMatches.length > 0 ? oemMatches[0] : null;
      const addressHex = firstMatch
        ? `0x${firstMatch.codeOffset.toString(16).toUpperCase().padStart(6, '0')}${
            oemMatches && oemMatches.length > 1 ? ` (+${oemMatches.length - 1})` : ''
          }`
        : hasUploadedBinary
          ? 'ATCAL1 Mask'
          : row.addressHex;
      const maskTargetHex = firstMatch
        ? firstMatch.maskOffset !== null
          ? `Mask @0x${firstMatch.maskOffset.toString(16).toUpperCase().padStart(6, '0')}`
          : `Code @0x${firstMatch.codeOffset.toString(16).toUpperCase().padStart(6, '0')}`
        : null;

      return {
        ...row,
        manufacturerHex: firstMatch ? firstMatch.manufacturerHex : row.manufacturerHex,
        addressHex,
        maskTargetHex,
        maskedBySolution,
        isManualOff,
        isOff,
      };
    });
  }, [
    hasUploadedBinary,
    isUnknownEcu,
    oemDtcScan,
    project.disabledDtcs,
    project.ecuId,
    solutionLinkedMap,
  ]);

  const systems = useMemo(() => {
    const set = new Set<string>(tableRows.map((r) => r.system));
    return ['ALL', ...Array.from(set)];
  }, [tableRows]);

  useEffect(() => {
    if (systemFilter !== 'ALL' && !systems.includes(systemFilter)) {
      setSystemFilter('ALL');
    }
  }, [systemFilter, systems]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tableRows.filter((row) => {
      if (statusFilter === 'active' && row.isOff) return false;
      if (statusFilter === 'off' && !row.isOff) return false;
      if (systemFilter !== 'ALL' && row.system !== systemFilter) return false;
      if (q) {
        return (
          row.code.toLowerCase().includes(q) ||
          row.manufacturerHex.toLowerCase().includes(q) ||
          row.description.toLowerCase().includes(q) ||
          row.system.toLowerCase().includes(q) ||
          row.addressHex.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [tableRows, search, statusFilter, systemFilter]);

  if (!open) return null;

  const stats = calculateDtcStats(project);
  const activeRatio = stats.total > 0 ? Math.round((stats.active / stats.total) * 100) : 0;

  const handleBatchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isUnknownEcu) return;
    const matches = batchInput
      .toUpperCase()
      .match(/[PBCU][0-9A-F]{4}/g);
    if (!matches || matches.length === 0) return;
    const unique = Array.from(new Set(matches));
    onBatchDisableDtcs(unique);
    setBatchInput('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-2 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="DTC Trouble Code Manager"
    >
      <div className="w-full max-w-[1160px] h-[92vh] rounded-2xl bg-[#0D0E11] border border-white/10 text-white shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 border-b border-white/[0.08] bg-[#121318]">
          <div>
            <div className="text-[11px] font-semibold tracking-[0.09em] text-[#FB923C]">
              {isUnknownEcu
                ? 'TROUBLE CODES · NOT IDENTIFIED'
                : oemDtcScan && oemDtcScan.entries.length > 0
                  ? `TROUBLE CODES · ${project.ecuId} · ${oemDtcScan.entries.length} ROM DTCS MAPPED (${oemDtcScan.formatLabel.toUpperCase()})`
                  : hasUploadedBinary
                    ? `TROUBLE CODES · ${project.ecuId} · ATCAL1 FAULT MASK ENVELOPE`
                    : `TROUBLE CODES · ${project.ecuId}`}
            </div>
            <h2 className="text-[20px] font-extrabold tracking-tight mt-0.5">
              DTC Table Manager
            </h2>
          </div>

          <div className="flex items-center gap-6">
            <div className="hidden sm:flex items-center gap-5 text-[12.5px] font-mono tabular-nums">
              <div>
                <span className="text-neutral-500 mr-2">Total</span>
                <span className="font-bold text-white">{stats.total}</span>
              </div>
              <div>
                <span className="text-neutral-500 mr-2">Active</span>
                <span className="font-bold text-[#22C55E]">{stats.active}</span>
              </div>
              <div>
                <span className="text-neutral-500 mr-2">Turned off</span>
                <span className="font-bold text-[#EF4444]">{stats.turnedOff}</span>
              </div>
              <div
                role="progressbar"
                aria-label="Active trouble codes ratio"
                aria-valuenow={Math.round(activeRatio)}
                aria-valuemin={0}
                aria-valuemax={100}
                className="w-28 h-2 rounded-full bg-white/10 overflow-hidden"
              >
                <div
                  className="h-full bg-[#22C55E] transition-all duration-300"
                  style={{ width: `${activeRatio}%` }}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close DTC manager"
              className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/12 flex items-center justify-center text-neutral-300 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Toolbar & Batch disable */}
        <div className="px-6 py-3.5 border-b border-white/[0.07] bg-[#101116] flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search diagnostic trouble codes"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search P-code (e.g. P0420), hex, or fault description..."
              className="w-full pl-10 pr-4 py-2 rounded-xl bg-[#181920] border border-white/10 text-[13px] text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#F97316]"
            />
          </div>

          {/* Status Segmented Tabs */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#181920] border border-white/10 shrink-0">
            {(['all', 'active', 'off'] as StatusFilter[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  statusFilter === tab
                    ? 'bg-[#F97316] text-white'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                {tab === 'all' ? 'All' : tab === 'active' ? 'Active' : 'Turned off'}
              </button>
            ))}
          </div>

          {/* Batch paste form */}
          <form onSubmit={handleBatchSubmit} className="flex items-center gap-2">
            <input
              type="text"
              aria-label="Batch disable P-codes"
              disabled={isUnknownEcu}
              value={batchInput}
              onChange={(e) => setBatchInput(e.target.value)}
              placeholder={isUnknownEcu ? 'ECU not identified' : 'Batch off: P0401, P0420...'}
              className="w-48 sm:w-56 px-3 py-2 rounded-xl bg-[#181920] border border-white/10 text-[12px] font-mono text-white placeholder:text-neutral-500 focus:outline-none focus:border-[#F97316] disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={isUnknownEcu}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-[#DC2626] text-white text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none"
            >
              <ShieldOff className="w-3.5 h-3.5" />
              Disable
            </button>
          </form>

          {!isUnknownEcu && project.disabledDtcs.length > 0 && (
            <button
              type="button"
              onClick={onRestoreManualDtcs}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/12 text-neutral-300 hover:text-white hover:bg-white/[0.06] text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset manual ({project.disabledDtcs.length})
            </button>
          )}
        </div>

        {/* System Filter Strip */}
        <div className="px-6 py-2.5 border-b border-white/[0.06] flex items-center gap-2 overflow-x-auto ztune-scroll-dark">
          {systems.map((sys) => (
            <button
              key={sys}
              type="button"
              onClick={() => setSystemFilter(sys)}
              className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                systemFilter === sys
                  ? 'bg-white/15 text-white'
                  : 'text-neutral-400 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              {sys === 'ALL' ? 'All Systems' : sys}
            </button>
          ))}
        </div>

        {/* Data Grid */}
        <div className="flex-1 overflow-y-auto ztune-scroll-dark">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[#121318] border-b border-white/[0.08] text-[11px] font-semibold text-neutral-400 z-10">
              <tr>
                <th className="py-2.5 px-6 w-28">OBD Code</th>
                <th className="py-2.5 px-3 w-24 hidden sm:table-cell">Hex ID</th>
                <th className="py-2.5 px-3">Fault Description</th>
                <th className="py-2.5 px-3 w-32 hidden md:table-cell">System</th>
                <th className="py-2.5 px-3 w-36 hidden lg:table-cell">Offset</th>
                <th className="py-2.5 px-3 w-36 hidden sm:table-cell">Mask</th>
                <th className="py-2.5 px-6 w-32 text-right">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-[12.5px]">
              {filtered.map((row) => {
                const lockedBySolution = Boolean(row.maskedBySolution);
                const lockedByOem = Boolean(row.stockDisabled);
                const canToggle = !lockedBySolution && !lockedByOem;

                return (
                  <tr
                    key={row.code}
                    className={`transition-colors ${
                      row.isOff
                        ? 'bg-red-500/[0.04] hover:bg-red-500/[0.08]'
                        : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <td className="py-2.5 px-6 font-mono font-bold tabular-nums text-white">
                      {row.code}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-neutral-400 hidden sm:table-cell">
                      {row.manufacturerHex}
                    </td>
                    <td className="py-2.5 px-3 text-neutral-200">
                      <div>{row.description}</div>
                      {lockedBySolution && (
                        <div className="text-[10.5px] text-emerald-400 mt-0.5">
                          Masked by {row.maskedBySolution} solution
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-neutral-400 hidden md:table-cell whitespace-nowrap">
                      {row.system}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-neutral-400 hidden lg:table-cell whitespace-nowrap">
                      {row.addressHex}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums hidden sm:table-cell whitespace-nowrap">
                      {row.isOff ? (
                        <span className="text-red-400">
                          {row.maskTargetHex ? `${row.maskTargetHex} → 0x00` : '0x01 → 0x00'}
                        </span>
                      ) : (
                        <span className="text-neutral-500">
                          {row.maskTargetHex ? row.maskTargetHex : '0x01'}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-6 text-right">
                      {canToggle ? (
                        <button
                          type="button"
                          onClick={() => onToggleDtc(row.code)}
                          className={`px-3 py-1 rounded-lg text-[11px] font-bold tracking-wide transition-colors cursor-pointer ${
                            row.isManualOff
                              ? 'bg-[#DC2626] hover:bg-[#B91C1C] text-white'
                              : 'bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-500/30'
                          }`}
                        >
                          {row.isManualOff ? 'OFF' : 'ACTIVE'}
                        </button>
                      ) : (
                        <span className="text-[11px] font-mono text-neutral-500">
                          {lockedBySolution ? 'AUTO OFF' : 'OEM OFF'}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-neutral-500 text-[13px]">
                    {isUnknownEcu
                      ? 'DTC table unavailable — manufacturer and ECU controller not identified from binary.'
                      : 'No trouble codes matched your search filter. You can paste any OBD-II code into the batch box above to mask it directly.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-white/[0.08] bg-[#121318] flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-neutral-400">
          <span className="tabular-nums">
            Showing {filtered.length} mapped diagnostic rows out of {stats.total} flash table entries ({project.fileName})
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-[12px] font-bold transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
