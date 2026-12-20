import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  FileCode2,
  FolderOpen,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { BUNDLED_OFFICIAL_BINARIES } from '../data/bundledOfficialBinaries';
import { ORIGINAL_FILES_LIBRARY } from '../data/ecuCatalog';
import { OriginalFilePreset, TuningProject } from '../types/ztune';

interface OriginalFilesModalProps {
  open: boolean;
  onClose: () => void;
  activeProjectId: string;
  cloudProjects: TuningProject[];
  livePresets?: OriginalFilePreset[];
  isAdmin?: boolean;
  onOpenAdminUploader?: () => void;
  isSignedIn: boolean;
  onSignIn: () => void;
  onOpenPreset: (preset: OriginalFilePreset) => void;
  onSwitchProject: (project: TuningProject) => void;
  onDeleteProject: (projectId: string) => void;
  onUploadBinary: (fileName: string, bytes: Uint8Array) => void;
}

type BrandFilterId =
  | 'all'
  | 'toyota'
  | 'bmw'
  | 'kia_hyundai'
  | 'vag'
  | 'mercedes'
  | 'nissan'
  | 'other';

interface ToyotaCategoryInfo {
  order: number;
  label: string;
  badgeClass: string;
}

const MAIN_BRAND_IDS = new Set([
  'toyota',
  'bmw',
  'kia_hyundai',
  'vag',
  'mercedes',
  'nissan',
]);

function classifyToyotaPreset(preset: OriginalFilePreset): ToyotaCategoryInfo {
  const haystack = `${preset.ecuId} ${preset.engine} ${preset.softwareVersion} ${preset.hardwareNumber} ${preset.fileName} ${preset.readTool}`.toUpperCase();
  if (/EDC17CP07|EDC17CP37|ME7\.?9\.?5|TC1766|ST10F275|1ND-?TV|1AD-?FTV|2AD-?FTV|1KR-?FE/.test(haystack)) {
    return {
      order: 4,
      label: 'Bosch EDC17 / ME7.9.5',
      badgeClass: 'bg-amber-100 text-amber-900 border border-amber-200',
    };
  }
  if (/R7F701202|R7F701216|RH850|P5-UDS|GEN3|GEN4|A25A|V35A|M20A|T24A|MOD 74/.test(haystack)) {
    return {
      order: 3,
      label: 'Gen3/Gen4 RH850 P5-UDS',
      badgeClass: 'bg-emerald-100 text-emerald-900 border border-emerald-200',
    };
  }
  if (/76F00XX|76F0038|76F0039|76F0040|76F0070|76F0085|1ZZ-?FE|3UR-?FE|1KD|2KD|1VD|1GR|MOD 35/.test(haystack)) {
    return {
      order: 1,
      label: 'Gen1 NEC 76F00XX',
      badgeClass: 'bg-sky-100 text-sky-900 border border-sky-200',
    };
  }
  if (/76F0196|76F0199|D76F0219|0219|89663-07351|2ZR-?FXE|MOD 46|GEN2/.test(haystack)) {
    return {
      order: 2,
      label: 'Gen2 76F0196/0199/0219',
      badgeClass: 'bg-indigo-100 text-indigo-900 border border-indigo-200',
    };
  }
  return {
    order: 5,
    label: 'Toyota Denso',
    badgeClass: 'bg-neutral-100 text-neutral-800 border border-neutral-200',
  };
}

export const OriginalFilesModal: React.FC<OriginalFilesModalProps> = ({
  open,
  onClose,
  activeProjectId,
  cloudProjects,
  livePresets = [],
  isAdmin = false,
  onOpenAdminUploader,
  isSignedIn,
  onSignIn,
  onOpenPreset,
  onSwitchProject,
  onDeleteProject,
  onUploadBinary,
}) => {
  const [tab, setTab] = useState<'library' | 'cloud'>('library');
  const [brandFilter, setBrandFilter] = useState<BrandFilterId>('all');
  const [search, setSearch] = useState('');
  const [dragging, setDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleFile = async (file: File) => {
    setUploadError(null);
    if (file.size > 16 * 1024 * 1024) {
      setUploadError('ECU binary exceeds maximum 16 MB flash size.');
      return;
    }
    if (file.size === 0) {
      setUploadError('Uploaded file is empty.');
      return;
    }
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      onUploadBinary(file.name, buf);
      onClose();
    } catch {
      setUploadError('Could not read binary file. Please try again.');
    }
  };

  const livePresetIds = new Set(livePresets.map((p) => p.id));
  const bundledPresets: OriginalFilePreset[] = BUNDLED_OFFICIAL_BINARIES.map((b) => ({
    id: `bundled-${b.id}`,
    brandId: b.brandId,
    ecuId: b.ecuId,
    fuelType: b.fuelType,
    vehicle: b.vehicle,
    engine: b.engine,
    softwareVersion: b.softwareVersion,
    hardwareNumber: b.hardwareNumber,
    fileName: b.fileName,
    fileSizeBytes: b.fileSizeBytes,
    baseSeedHex: b.sha256Hex.slice(0, 8).toUpperCase() || '00000000',
    readTool: `${b.readTool} (Official Binary)`,
    sha256Hex: b.sha256Hex,
    assignmentMode: 'official',
    bundledAsset: true,
    hasBinaryPayload: true,
  }));
  const combinedPresets = [...livePresets, ...bundledPresets, ...ORIGINAL_FILES_LIBRARY];

  const brandTabs: Array<{ id: BrandFilterId; label: string; count: number }> = [
    { id: 'all', label: 'All', count: combinedPresets.length },
    {
      id: 'toyota',
      label: 'Toyota / Lexus',
      count: combinedPresets.filter((p) => p.brandId === 'toyota').length,
    },
    {
      id: 'bmw',
      label: 'BMW',
      count: combinedPresets.filter((p) => p.brandId === 'bmw').length,
    },
    {
      id: 'kia_hyundai',
      label: 'Kia / Hyundai',
      count: combinedPresets.filter((p) => p.brandId === 'kia_hyundai').length,
    },
    {
      id: 'vag',
      label: 'VAG',
      count: combinedPresets.filter((p) => p.brandId === 'vag').length,
    },
    {
      id: 'mercedes',
      label: 'Mercedes',
      count: combinedPresets.filter((p) => p.brandId === 'mercedes').length,
    },
    {
      id: 'nissan',
      label: 'Nissan',
      count: combinedPresets.filter((p) => p.brandId === 'nissan').length,
    },
    {
      id: 'other',
      label: 'Other',
      count: combinedPresets.filter((p) => !MAIN_BRAND_IDS.has(p.brandId)).length,
    },
  ];

  const q = search.trim().toLowerCase();
  const filteredPresets = combinedPresets
    .filter((p) => {
      if (brandFilter === 'other') {
        if (MAIN_BRAND_IDS.has(p.brandId)) return false;
      } else if (brandFilter !== 'all' && p.brandId !== brandFilter) {
        return false;
      }
      if (!q) return true;
      const toyotaCategory = p.brandId === 'toyota' ? classifyToyotaPreset(p).label.toLowerCase() : '';
      return (
        p.vehicle.toLowerCase().includes(q) ||
        p.engine.toLowerCase().includes(q) ||
        p.ecuId.toLowerCase().includes(q) ||
        p.softwareVersion.toLowerCase().includes(q) ||
        p.hardwareNumber.toLowerCase().includes(q) ||
        p.fileName.toLowerCase().includes(q) ||
        toyotaCategory.includes(q)
      );
    })
    .sort((a, b) => {
      if (brandFilter === 'toyota') {
        const aLive = livePresetIds.has(a.id) || a.bundledAsset ? 0 : 1;
        const bLive = livePresetIds.has(b.id) || b.bundledAsset ? 0 : 1;
        if (aLive !== bLive) return aLive - bLive;
        const catDiff = classifyToyotaPreset(a).order - classifyToyotaPreset(b).order;
        if (catDiff !== 0) return catDiff;
        return a.ecuId.localeCompare(b.ecuId);
      }
      return 0;
    });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Original Files & Cloud Projects"
    >
      <div className="w-full max-w-[880px] max-h-[88vh] rounded-2xl bg-white border border-neutral-200 shadow-2xl flex flex-col overflow-hidden text-[#0F1115]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-neutral-100 border border-neutral-200 flex items-center justify-center text-neutral-700">
              <FolderOpen className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-[17px] font-extrabold tracking-tight">
                Original Files &amp; Workspace Sessions
              </h2>
              <p className="text-[12px] text-neutral-500">
                Upload your own ECU binary (.bin, .ori, .mod, .hex, .s19) or resume a synced session.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && onOpenAdminUploader && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAdminUploader();
                }}
                className="px-3 py-1.5 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                + Assign Official ECU File
              </button>
            )}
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

        {/* Drag-and-drop binary upload zone */}
        <div className="px-6 pt-4">
          <div
            role="button"
            tabIndex={0}
            aria-label="Upload ECU binary dump file"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void handleFile(f);
            }}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            className={`rounded-xl border-2 border-dashed px-5 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 cursor-pointer transition-colors ${
              dragging
                ? 'border-[#F97316] bg-orange-50'
                : 'border-neutral-200 hover:border-[#F97316]/70 bg-neutral-50/70'
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#F97316]/10 text-[#EA580C] flex items-center justify-center shrink-0">
                <Upload className="w-5 h-5" />
              </div>
              <div className="text-center sm:text-left">
                <div className="text-[13px] font-bold text-[#0F1115]">
                  Drop an ECU binary dump (.bin, .ori, .mod, .mpc)
                </div>
                <div className="text-[11.5px] text-neutral-500">
                  Auto-detects ECU family and calculates live CRC-16 block checksums up to 16 MB
                </div>
              </div>
            </div>
            <span className="px-3.5 py-2 rounded-lg bg-[#0F1115] text-white text-[12px] font-semibold whitespace-nowrap">
              Browse file
            </span>
            <input
              ref={inputRef}
              type="file"
              aria-label="Select ECU binary dump file"
              accept=".bin,.ori,.mod,.mpc,.fls,.hex,.s19,.srec,.mot,.cuw,*/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
                e.target.value = '';
              }}
            />
          </div>
          {uploadError && (
            <p className="text-[12px] text-red-600 mt-1.5 font-medium">{uploadError}</p>
          )}
        </div>

        {/* Tabs & Search */}
        <div className="px-6 pt-4 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-100">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 w-fit">
            <button
              type="button"
              onClick={() => setTab('library')}
              className={`px-3.5 py-1.5 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer ${
                tab === 'library'
                  ? 'bg-white text-[#0F1115] shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Stock Library ({combinedPresets.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('cloud')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer ${
                tab === 'cloud'
                  ? 'bg-white text-[#0F1115] shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              <Cloud className="w-3.5 h-3.5 text-[#F97316]" />
              Synced Projects ({cloudProjects.length})
            </button>
          </div>

          {tab === 'library' && (
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                aria-label="Filter stock ECU files"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter ECU, SW, vehicle..."
                className="w-full pl-8.5 pr-3 py-1.5 rounded-lg bg-neutral-50 border border-neutral-200 text-[12.5px] focus:outline-none focus:border-[#F97316]"
              />
            </div>
          )}
        </div>

        {/* Brand Filter Strip (Library tab) */}
        {tab === 'library' && (
          <div className="px-6 py-2.5 flex items-center gap-1.5 overflow-x-auto border-b border-neutral-100 bg-neutral-50/50">
            {brandTabs.map((bt) => {
              const active = brandFilter === bt.id;
              return (
                <button
                  key={bt.id}
                  type="button"
                  onClick={() => setBrandFilter(bt.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap border ${
                    active
                      ? 'bg-[#0F1115] text-white border-[#0F1115]'
                      : 'bg-white text-neutral-600 border-neutral-200 hover:border-neutral-300 hover:text-neutral-900'
                  }`}
                >
                  {bt.label} ({bt.count})
                </button>
              );
            })}
          </div>
        )}

        {/* Content List */}
        <div className="flex-1 overflow-y-auto ztune-scroll-light p-6 pt-3">
          {tab === 'library' ? (
            filteredPresets.length === 0 ? (
              <div className="py-12 text-center text-[13px] text-neutral-500">
                {combinedPresets.length === 0
                  ? 'No pre-installed ECU files in this software. Drop or browse your own ECU binary above to begin.'
                  : 'No matching ECU files found for the current filter.'}
              </div>
            ) : (
              <div className="divide-y divide-neutral-100">
                {filteredPresets.map((preset) => {
                  const toyotaCat =
                    preset.brandId === 'toyota' ? classifyToyotaPreset(preset) : null;
                  return (
                    <div
                      key={preset.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-neutral-50/90 px-2.5 rounded-xl transition-colors"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-[#0F1115] text-[#FB923C] flex items-center justify-center shrink-0 mt-0.5">
                          <FileCode2 className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {livePresetIds.has(preset.id) && (
                              <span className="px-1.5 py-0.5 rounded bg-[#16A34A] text-white text-[9.5px] font-extrabold uppercase tracking-wider">
                                {preset.hasBinaryPayload ? 'LIVE BIN' : 'LIVE'}
                              </span>
                            )}
                            {preset.bundledAsset && (
                              <span className="px-1.5 py-0.5 rounded bg-[#0F1115] text-[#FB923C] text-[9.5px] font-extrabold uppercase tracking-wider">
                                OFFICIAL BIN
                              </span>
                            )}
                            {preset.assignmentMode === 'variant' && (
                              <span className="px-1.5 py-0.5 rounded bg-neutral-200 text-neutral-700 text-[9.5px] font-bold uppercase tracking-wider">
                                VARIANT
                              </span>
                            )}
                            <span className="text-[13.5px] font-bold text-[#0F1115]">
                              {preset.ecuId}
                            </span>
                            {toyotaCat && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold tracking-tight ${toyotaCat.badgeClass}`}
                              >
                                {toyotaCat.label}
                              </span>
                            )}
                            <span className="text-[11px] text-neutral-400">·</span>
                            <span className="text-[12.5px] font-medium text-neutral-700">
                              {preset.vehicle}
                            </span>
                            <span className="text-[11px] text-neutral-400">·</span>
                            <span className="text-[11.5px] text-neutral-500">
                              {preset.fuelType}
                            </span>
                          </div>
                          <div className="text-[11.5px] font-mono text-neutral-500 mt-0.5 truncate">
                            {preset.fileName}
                          </div>
                          <div className="text-[11px] text-neutral-400 mt-0.5 tabular-nums font-mono">
                            Cal {preset.softwareVersion} · HW {preset.hardwareNumber} ·{' '}
                            {(preset.fileSizeBytes / 1048576).toFixed(preset.fileSizeBytes % 1048576 === 0 ? 0 : 1)} MB ({preset.fileSizeBytes.toLocaleString()} bytes) · {preset.readTool}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onOpenPreset(preset);
                          onClose();
                        }}
                        className="px-3.5 py-2 rounded-lg border border-neutral-200 hover:border-[#F97316] hover:bg-[#F97316] hover:text-white text-[12px] font-semibold text-neutral-800 transition-colors cursor-pointer shrink-0 self-end sm:self-center"
                      >
                        Open file
                      </button>
                    </div>
                  );
                })}
              </div>
            )
          ) : !isSignedIn ? (
            <div className="py-12 text-center max-w-sm mx-auto">
              <Cloud className="w-9 h-9 text-[#F97316] mx-auto mb-3" />
              <h3 className="text-[15px] font-bold text-[#0F1115]">
                Sync sessions across devices
              </h3>
              <p className="text-[12.5px] text-neutral-500 mt-1 mb-4">
                Sign in with Google to save ECU files, checksum states, DTC overrides, and action logs in Firebase Firestore in real time.
              </p>
              <button
                type="button"
                onClick={onSignIn}
                className="px-4 py-2.5 rounded-xl bg-[#0F1115] hover:bg-neutral-800 text-white text-[12.5px] font-semibold cursor-pointer transition-colors"
              >
                Sign in with Google
              </button>
            </div>
          ) : cloudProjects.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-neutral-500">
              No saved projects yet. Open any ECU file or upload a .bin dump to start syncing.
            </div>
          ) : (
            <div className="divide-y divide-neutral-100">
              {cloudProjects.map((proj) => {
                const isCurrent = proj.id === activeProjectId;
                return (
                  <div
                    key={proj.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-2.5 rounded-xl hover:bg-neutral-50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-bold text-[#0F1115]">
                          {proj.ecuId}
                        </span>
                        <span className="text-[11px] text-neutral-400">·</span>
                        <span
                          className={`text-[11.5px] font-semibold ${
                            proj.checksumStatus === 'correct'
                              ? 'text-[#16A34A]'
                              : 'text-[#DC2626]'
                          }`}
                        >
                          {proj.checksumStatus === 'correct'
                            ? 'Checksum OK'
                            : 'Checksum incorrect'}
                        </span>
                        {isCurrent && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#EA580C]">
                            · <CheckCircle2 className="w-3 h-3" /> Active
                          </span>
                        )}
                      </div>
                      <div className="text-[11.5px] font-mono text-neutral-600 mt-0.5 truncate">
                        {proj.fileName}
                      </div>
                      <div className="text-[11px] text-neutral-400 mt-0.5 tabular-nums">
                        {proj.activeSolutions.length} solutions ON · {proj.disabledDtcs.length}{' '}
                        manual DTCs · Rev {proj.revisionCount}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!isCurrent && (
                        <button
                          type="button"
                          onClick={() => {
                            onSwitchProject(proj);
                            onClose();
                          }}
                          className="px-3.5 py-1.5 rounded-lg bg-[#0F1115] hover:bg-[#F97316] text-white text-[12px] font-semibold transition-colors cursor-pointer"
                        >
                          Resume
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteProject(proj.id)}
                        title="Delete project"
                        className="p-2 rounded-lg text-neutral-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
