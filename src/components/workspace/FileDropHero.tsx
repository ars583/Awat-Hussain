import React, { useRef, useState } from 'react';
import { FileCode2, FolderOpen, ShieldCheck, Upload } from 'lucide-react';
import { ALL_ECUS, CAR_BRANDS } from '../../data/ecuCatalog';

interface FileDropHeroProps {
  onUploadFile: (file: File) => Promise<void>;
  onOpenProjects: () => void;
  onOpenSafety: () => void;
  savedProjectCount: number;
}

export const FileDropHero: React.FC<FileDropHeroProps> = ({
  onUploadFile,
  onOpenProjects,
  onOpenSafety,
  savedProjectCount,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const ecuCount = ALL_ECUS.length;

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    void onUploadFile(file);
  };

  return (
    <div className="max-w-3xl mx-auto px-6 py-12 lg:py-20">
      <div className="mb-8">
        <div className="text-[12px] font-medium text-slate-500 mb-2">
          ATunerMasterProByAWAT · Clean Workspace
        </div>
        <h1 className="text-[28px] sm:text-[34px] font-bold tracking-tight text-slate-900 leading-[1.15] text-balance">
          Upload an ECU flash file to begin calibration.
        </h1>
        <p className="text-[15px] text-slate-600 leading-relaxed mt-3 max-w-2xl">
          Zero pre-loaded binary files and zero fault codes disabled by default. Every uploaded dump is fingerprinted directly from its bytes for brand, ECU family, hardware revision, and professional checksum verification.
        </p>
      </div>

      {/* Primary Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`rounded-xl border border-dashed bg-white p-8 sm:p-12 text-center transition-colors ${
          dragging
            ? 'border-orange-500 bg-orange-50/40'
            : 'border-slate-300 hover:border-slate-400'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".bin,.ori,.mod,.hex,.s19,.srec,.rom,.fls"
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center mx-auto mb-4">
          <FileCode2 className="w-6 h-6" />
        </div>
        <div className="text-[16px] font-semibold text-slate-900">
          Drop your original or modified binary here
        </div>
        <div className="text-[13px] text-slate-500 mt-1.5 font-mono">
          Supports .bin · .ori · .mod · .hex · .s19 · .rom (up to 16 MB)
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            <span>Select ECU File</span>
          </button>

          {savedProjectCount > 0 && (
            <button
              type="button"
              onClick={onOpenProjects}
              className="inline-flex items-center gap-2 h-10 px-5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <FolderOpen className="w-4 h-4 text-slate-500" />
              <span>Saved Projects ({savedProjectCount})</span>
            </button>
          )}
        </div>
      </div>

      {/* Quiet factual capabilities strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 mt-10 pt-8 border-t border-slate-200">
        <div>
          <div className="text-[20px] font-bold font-mono tabular-nums text-slate-900">
            {CAR_BRANDS.length} / {ecuCount}
          </div>
          <div className="text-[13px] font-medium text-slate-800 mt-1">
            Brand &amp; ECU Recognition
          </div>
          <div className="text-[12.5px] text-slate-500 mt-0.5 leading-relaxed">
            Direct byte inspection across Bosch, Denso, Continental, Delphi, Hitachi, and Marelli dumps.
          </div>
        </div>

        <div>
          <div className="text-[20px] font-bold font-mono tabular-nums text-slate-900">
            18 + 7
          </div>
          <div className="text-[13px] font-medium text-slate-800 mt-1">
            Solutions &amp; Custom Tunes
          </div>
          <div className="text-[12.5px] text-slate-500 mt-0.5 leading-relaxed">
            Full toggle matrix and Stage, Pops, Hard Cut, RPM, VMAX, Idle, and Cooling Fan editors.
          </div>
        </div>

        <div>
          <div className="text-[20px] font-bold font-mono tabular-nums text-slate-900">
            100%
          </div>
          <div className="text-[13px] font-medium text-slate-800 mt-1">
            Professional Checksum Guard
          </div>
          <div className="text-[12.5px] text-slate-500 mt-0.5 leading-relaxed">
            Multi-block CRC/sum recalculation with immutable backup vault before every export.
          </div>
        </div>
      </div>

      <div className="mt-8 flex items-center justify-between text-[12px] text-slate-500">
        <span>You can also browse definitions in the left catalog rail.</span>
        <button
          type="button"
          onClick={onOpenSafety}
          className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 font-medium cursor-pointer whitespace-nowrap"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Safety &amp; Backup Vault</span>
        </button>
      </div>
    </div>
  );
};
