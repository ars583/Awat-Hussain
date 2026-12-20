import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import { CAR_BRANDS } from '../../data/ecuCatalog';
import { WorkspaceSafetyReport } from '../../engines';
import { EcuDefinition, TuningProject } from '../../types/ztune';
import { DetectedEcuInfo } from '../../utils/checksumEngine';

interface WorkspaceOverviewProps {
  project: TuningProject;
  ecu: EcuDefinition;
  detection: DetectedEcuInfo | null;
  safetyReport: WorkspaceSafetyReport;
  hasUploadedBinary: boolean;
  checksumValid: boolean;
  checksumUnsupported: boolean;
  checksumProfessionalExt: boolean;
  activeSolutionsCount: number;
  disabledDtcsCount: number;
  onUploadNew: () => void;
  onFixChecksum: () => void;
  onOpenSafety: () => void;
  onResetStock: () => void;
  onDeleteProject: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${mb % 1 === 0 ? mb.toFixed(0) : mb.toFixed(2)} MB (${bytes.toLocaleString()} bytes)`;
  }
  return `${Math.round(bytes / 1024)} KB (${bytes.toLocaleString()} bytes)`;
}

export const WorkspaceOverview: React.FC<WorkspaceOverviewProps> = React.memo(({
  project,
  ecu,
  detection,
  safetyReport,
  hasUploadedBinary,
  checksumValid,
  checksumUnsupported,
  checksumProfessionalExt,
  activeSolutionsCount,
  disabledDtcsCount,
  onUploadNew,
  onFixChecksum,
  onOpenSafety,
  onResetStock,
  onDeleteProject,
}) => {
  const brandName =
    CAR_BRANDS.find((b) => b.id === ecu.brandId)?.name ?? ecu.brandId.toUpperCase();
  const isUnknown = ecu.id === 'UNKNOWN_ECU';

  const statusTone = checksumValid
    ? 'text-emerald-700'
    : checksumProfessionalExt
      ? 'text-amber-700'
      : 'text-red-700';

  const statusText = checksumValid
    ? 'Checksum Valid'
    : checksumProfessionalExt
      ? 'Professional · External Flasher CS'
      : checksumUnsupported
        ? 'Checksum Unsupported'
        : 'Checksum Correction Required';

  const partNo = detection?.detectedHw || ecu.partNumber || '—';
  const swVer = detection?.detectedSw || project.softwareVersion || ecu.softwareVersion || '—';
  const mcu = detection?.detectedMcu || ecu.mcu || '—';
  const shaShort = safetyReport.immutableBackupSha256
    ? `${safetyReport.immutableBackupSha256.slice(0, 12).toUpperCase()}…`
    : '—';

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
      {/* Top Identity Row */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-slate-500">
            <span className="font-medium text-slate-700">{brandName}</span>
            <span aria-hidden="true">·</span>
            <span>{ecu.manufacturer || 'OEM'}</span>
            <span aria-hidden="true">·</span>
            <span>{ecu.moduleCategory === 'TCU' ? 'TCU' : ecu.fuelType}</span>
            {hasUploadedBinary && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{safetyReport.identification.confidence}</span>
              </>
            )}
          </div>

          <h1 className="text-[22px] sm:text-[26px] font-bold tracking-tight text-slate-900 mt-1 truncate">
            {isUnknown ? 'Unrecognized ECU Binary' : ecu.displayName}
          </h1>

          <div className="text-[12.5px] font-mono text-slate-600 mt-1.5 break-all">
            {project.fileName || 'No file loaded'}
            {project.fileSizeBytes > 0 ? ` · ${formatBytes(project.fileSizeBytes)}` : ''}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onUploadNew}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[12.5px] font-medium text-slate-800 cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-slate-500" />
            <span>Replace File</span>
          </button>
          {!checksumValid && !checksumUnsupported && !isUnknown && (
            <button
              type="button"
              onClick={onFixChecksum}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-medium cursor-pointer whitespace-nowrap"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Fix Checksum</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSafety}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[12.5px] font-medium text-slate-700 cursor-pointer whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-slate-500" />
            <span>Safety</span>
          </button>
          <button
            type="button"
            onClick={onResetStock}
            title="Revert all modifications to original stock baseline"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onDeleteProject}
            title="Close and remove project"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-red-50 hover:border-red-200 text-slate-600 hover:text-red-700 cursor-pointer shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Flat divided specification strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-6 gap-y-4 mt-5 pt-5 border-t border-slate-100">
        <div>
          <div className="text-[11px] font-medium text-slate-500">Part / HW No.</div>
          <div className="text-[12.5px] font-mono tabular-nums font-medium text-slate-900 mt-0.5 truncate" title={partNo}>
            {partNo}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-medium text-slate-500">Software Version</div>
          <div className="text-[12.5px] font-mono tabular-nums font-medium text-slate-900 mt-0.5 truncate" title={swVer}>
            {swVer}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-medium text-slate-500">Processor / MCU</div>
          <div className="text-[12.5px] font-mono font-medium text-slate-900 mt-0.5 truncate" title={mcu}>
            {mcu}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-medium text-slate-500">SHA-256</div>
          <div className="text-[12.5px] font-mono tabular-nums font-medium text-slate-900 mt-0.5 truncate">
            {shaShort}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-medium text-slate-500">Active Changes</div>
          <div className="text-[12.5px] font-mono tabular-nums font-medium text-slate-900 mt-0.5">
            {activeSolutionsCount} sol · {disabledDtcsCount} DTC
          </div>
        </div>
        <div>
          <div className="text-[11px] font-medium text-slate-500">Checksum Status</div>
          <div className={`inline-flex items-center gap-1.5 text-[12.5px] font-semibold mt-0.5 ${statusTone}`}>
            {checksumValid ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : checksumProfessionalExt ? (
              <Wrench className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">{statusText}</span>
          </div>
        </div>
      </div>
    </section>
  );
});
