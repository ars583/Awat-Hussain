import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileSearch,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { WorkspaceSafetyReport } from '../../engines';
import { TuningProject } from '../../types/ztune';

interface ChecksumPanelProps {
  project: TuningProject;
  safetyReport: WorkspaceSafetyReport;
  hasUploadedBinary: boolean;
  checksumValid: boolean;
  checksumUnsupported: boolean;
  checksumProfessionalExt: boolean;
  onStartFix: () => void;
  onOpenRomTool: () => void;
  onOpenExport: () => void;
}

export const ChecksumPanel: React.FC<ChecksumPanelProps> = React.memo(({
  project,
  safetyReport,
  hasUploadedBinary,
  checksumValid,
  checksumUnsupported,
  checksumProfessionalExt,
  onStartFix,
  onOpenRomTool,
  onOpenExport,
}) => {
  const blocks = project.checksumBlocks;
  const okCount = blocks.filter((b) => b.currentHex === b.expectedHex).length;
  const isUnknown = project.ecuId === 'UNKNOWN_ECU';

  return (
    <div className="space-y-6">
      {/* Status & Actions */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3">
            {checksumValid ? (
              <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
            ) : checksumProfessionalExt ? (
              <ShieldCheck className="w-6 h-6 text-amber-700 shrink-0 mt-0.5" />
            ) : checksumUnsupported ? (
              <FileSearch className="w-6 h-6 text-slate-500 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-6 h-6 text-red-700 shrink-0 mt-0.5" />
            )}
            <div>
              <h2 className="text-[18px] font-semibold text-slate-900">
                {checksumValid
                  ? 'All Checksums Valid'
                  : checksumProfessionalExt
                    ? 'Ready for Export (External Flasher)'
                    : checksumUnsupported
                      ? 'No Native Checksum Formula Locked'
                      : 'Checksum Correction Required'}
              </h2>
              <p className="text-[13px] text-slate-600 mt-1 max-w-2xl">
                {checksumValid
                  ? `${okCount} of ${blocks.length} flash blocks verified against expected digests. Safe to export modified binary.`
                  : checksumProfessionalExt
                    ? 'Export is enabled. Your flasher tool (KESS3, Flex, AutoTuner, PCMFlash) will finalize the write signature.'
                    : checksumUnsupported
                      ? 'Run ROM Region Scanner to detect a native checksum formula for this file.'
                      : 'Modifications changed flash data. Run checksum correction before exporting your tuned file.'}
              </p>
              <div className="text-[12px] font-mono text-slate-500 mt-2">
                Algorithm: {safetyReport.checksumEvaluation.algorithmLabel || 'Auto-detect'} · Blocks: {okCount}/{blocks.length} valid
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasUploadedBinary && !isUnknown && (
              <button
                type="button"
                onClick={onOpenRomTool}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[12.5px] font-medium text-slate-800 cursor-pointer whitespace-nowrap"
              >
                <FileSearch className="w-3.5 h-3.5 text-slate-500" />
                <span>ROM Region Scanner</span>
              </button>
            )}
            {!checksumValid && !checksumUnsupported && !isUnknown && (
              <button
                type="button"
                onClick={onStartFix}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-semibold cursor-pointer whitespace-nowrap"
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Recalculate &amp; Fix</span>
              </button>
            )}
            {(checksumValid || checksumProfessionalExt) && (
              <button
                type="button"
                onClick={onOpenExport}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[12.5px] font-semibold cursor-pointer whitespace-nowrap"
              >
                <span>Export Verified File</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Block Integrity Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-[14px] font-semibold text-slate-900">
            Flash Checksum Blocks
          </h3>
          <span className="text-[12px] font-mono tabular-nums text-slate-500">
            {blocks.length} blocks
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
              <tr>
                <th className="py-2.5 px-5">Block</th>
                <th className="py-2.5 px-5">Original</th>
                <th className="py-2.5 px-5">Current</th>
                <th className="py-2.5 px-5">Expected</th>
                <th className="py-2.5 px-5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[13px]">
              {blocks.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-500">
                    No checksum blocks computed for this file yet.
                  </td>
                </tr>
              ) : (
                blocks.map((block) => {
                  const ok = block.currentHex === block.expectedHex;
                  return (
                    <tr key={block.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-5 font-medium text-slate-900">
                        {block.label}
                      </td>
                      <td className="py-3 px-5 font-mono text-[12px] text-slate-500 tabular-nums">
                        {block.originalHex}
                      </td>
                      <td
                        className={`py-3 px-5 font-mono text-[12px] tabular-nums font-medium ${
                          ok
                            ? 'text-slate-800'
                            : checksumProfessionalExt
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {block.currentHex}
                      </td>
                      <td className="py-3 px-5 font-mono text-[12px] text-slate-700 tabular-nums">
                        {block.expectedHex}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <span
                          className={`text-[12px] font-semibold ${
                            ok
                              ? 'text-emerald-700'
                              : checksumProfessionalExt
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }`}
                        >
                          {ok ? 'Valid' : checksumProfessionalExt ? 'Ext Flasher' : 'Mismatch'}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
});
