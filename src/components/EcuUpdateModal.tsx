import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  FileCode2,
  FolderOpen,
  HardDrive,
  History,
  Loader2,
  Pencil,
  PlusCircle,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  EcuUpdateHighlight,
  PublishedVersionManifest,
  RELEASE_HISTORY,
} from '../data/ecuUpdates';
import {
  CAR_BRANDS,
  ORIGINAL_FILES_LIBRARY,
  findEcuById,
} from '../data/ecuCatalog';
import {
  LiveAppRelease,
  LiveEcuDoc,
  PublishLiveUpdateInput,
} from '../hooks/useLiveCatalogUpdates';
import { BrandId, EcuDefinition, FuelType, OriginalFilePreset } from '../types/ztune';
import { DetectedEcuInfo, detectEcuFromFile } from '../utils/checksumEngine';
import {
  BinaryTransferProgress,
  MAX_ECU_BINARY_BYTES,
  prepareUploadBinaryPayload,
} from '../utils/ecuBinaryStorage';

interface EcuUpdateModalProps {
  open: boolean;
  initialTab?: 'all' | 'publish';
  initialTarget?: { ecu?: EcuDefinition; liveDoc?: LiveEcuDoc } | null;
  onClose: () => void;
  currentRelease: PublishedVersionManifest;
  remoteUpdate: PublishedVersionManifest | null;
  swNeedsRefresh: boolean;
  checkingUpdate: boolean;
  applyingUpdate: boolean;
  onCheckUpdates: () => void;
  onApplyUpdateNow: () => void;
  onSelectEcu: (ecu: EcuDefinition) => void;
  onOpenPreset: (preset: OriginalFilePreset) => void;
  onOpenFilesLibrary: () => void;
  liveReleases?: LiveAppRelease[];
  liveEcus?: EcuDefinition[];
  liveEcuDocs?: LiveEcuDoc[];
  livePresets?: OriginalFilePreset[];
  isAdmin?: boolean;
  publishingLive?: boolean;
  onPublishLiveUpdate?: (
    input: PublishLiveUpdateInput
  ) => Promise<{ releaseId: string; ecuAdded: boolean }>;
  onDeleteLiveRelease?: (releaseId: string) => Promise<void>;
  onDeleteLiveEcu?: (docId: string) => Promise<void>;
}

interface InspectedUploadFile {
  fileName: string;
  bytes: Uint8Array;
  sha256Hex: string;
  compressedSizeBytes: number;
  compression: 'gzip' | 'raw' | 'none';
  chunkCount: number;
  detection: DetectedEcuInfo;
}

function formatLiveDate(ms: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return 'Live';
  }
}

function formatExactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${mb % 1 === 0 ? mb.toFixed(0) : mb.toFixed(2)} MB`;
  }
  return `${Math.round(bytes / 1024)} KB`;
}

function suggestNextVersion(baseVersion: string, liveCount: number): string {
  const parts = baseVersion.split('.').map((p) => Number(p));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return `${parts[0]}.${parts[1]}.${parts[2] + 1 + liveCount}`;
  }
  return `2.4.${1 + liveCount}`;
}

export const EcuUpdateModal: React.FC<EcuUpdateModalProps> = ({
  open,
  initialTab = 'all',
  initialTarget = null,
  onClose,
  currentRelease,
  remoteUpdate,
  swNeedsRefresh,
  checkingUpdate,
  applyingUpdate,
  onCheckUpdates,
  onApplyUpdateNow,
  onSelectEcu,
  onOpenPreset,
  onOpenFilesLibrary,
  liveReleases = [],
  liveEcus = [],
  liveEcuDocs = [],
  livePresets = [],
  isAdmin = false,
  publishingLive = false,
  onPublishLiveUpdate,
  onDeleteLiveRelease,
  onDeleteLiveEcu,
}) => {
  const [activeTab, setActiveTab] = useState<'all' | 'publish'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Admin binary inspection & target assignment state
  const [inspectedFile, setInspectedFile] = useState<InspectedUploadFile | null>(null);
  const [inspectingFile, setInspectingFile] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const [selectedExistingEcuId, setSelectedExistingEcuId] = useState<string>('');
  const [assignmentMode, setAssignmentMode] = useState<'official' | 'variant'>('official');
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<BinaryTransferProgress | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Admin Live Publish metadata state
  const [versionInput, setVersionInput] = useState('2.4.1');
  const [titleInput, setTitleInput] = useState('');
  const [summaryInput, setSummaryInput] = useState('');
  const [brandIdInput, setBrandIdInput] = useState<BrandId>(CAR_BRANDS[0].id);
  const [fuelTypeInput, setFuelTypeInput] = useState<FuelType>('PETROL');
  const [ecuNameInput, setEcuNameInput] = useState('');
  const [ecuDisplayNameInput, setEcuDisplayNameInput] = useState('');
  const [manufacturerInput, setManufacturerInput] = useState('');
  const [partNumberInput, setPartNumberInput] = useState('');
  const [mcuInput, setMcuInput] = useState('');
  const [softwareVersionInput, setSoftwareVersionInput] = useState('');
  const [vehicleInput, setVehicleInput] = useState('');
  const [engineInput, setEngineInput] = useState('');
  const [readToolInput, setReadToolInput] = useState('PCMflash / Bench');
  const [fileNameInput, setFileNameInput] = useState('');
  const [fileSizeMbInput, setFileSizeMbInput] = useState('4');
  const [addToCatalogInput, setAddToCatalogInput] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [publishSuccessMsg, setPublishSuccessMsg] = useState<string | null>(null);

  const loadLiveDocForEdit = (docItem: LiveEcuDoc) => {
    const effectiveId = docItem.targetEcuId || docItem.ecuId;
    setEditingDocId(docItem.docId);
    setInspectedFile(null);
    setBrandIdInput(docItem.brandId);
    setSelectedExistingEcuId(effectiveId);
    setEcuNameInput(effectiveId);
    setEcuDisplayNameInput(docItem.displayName || effectiveId);
    setAssignmentMode(docItem.assignmentMode);
    setFuelTypeInput(docItem.fuelType);
    setManufacturerInput(docItem.manufacturer || '');
    setPartNumberInput(docItem.partNumber || effectiveId);
    setMcuInput(docItem.mcu || '');
    setSoftwareVersionInput(docItem.softwareVersion || '');
    setVehicleInput(docItem.vehicleLabel || '');
    setEngineInput(docItem.engineLabel || '');
    setReadToolInput(docItem.readTool || 'PCMflash / Bench');
    setFileNameInput(docItem.fileName || '');
    setFileSizeMbInput((docItem.fileSizeBytes / 1048576).toFixed(2));
    setAddToCatalogInput(true);
    setTitleInput(`Updated ${effectiveId} (${docItem.vehicleLabel || docItem.brandId})`);
    setSummaryInput(
      `Admin updated calibration details & file assignment for ${effectiveId}.`
    );
    setFormError(null);
    setPublishSuccessMsg(null);
    setActiveTab('publish');
  };

  const loadCatalogEcuForTarget = (ecu: EcuDefinition) => {
    const existingOfficial = liveEcuDocs.find(
      (d) =>
        d.assignmentMode === 'official' &&
        (d.targetEcuId || d.ecuId).trim().toLowerCase() === ecu.id.trim().toLowerCase()
    );
    if (existingOfficial) {
      loadLiveDocForEdit(existingOfficial);
      return;
    }
    setEditingDocId(null);
    setInspectedFile(null);
    setBrandIdInput(ecu.brandId);
    setSelectedExistingEcuId(ecu.id);
    setEcuNameInput(ecu.id);
    setEcuDisplayNameInput(ecu.displayName || ecu.id);
    setAssignmentMode('official');
    setFuelTypeInput(ecu.fuelType);
    setManufacturerInput(ecu.manufacturer || '');
    setPartNumberInput(ecu.partNumber || ecu.id);
    setMcuInput(ecu.mcu || '');
    setSoftwareVersionInput(ecu.softwareVersion || '');
    setVehicleInput(ecu.vehicleLabel || '');
    setEngineInput(ecu.engineLabel || '');
    setFileNameInput(ecu.defaultFileName || '');
    setFileSizeMbInput((ecu.fileSizeBytes / 1048576).toFixed(2));
    setAddToCatalogInput(true);
    setTitleInput(`${ecu.id} Official Original File (${ecu.vehicleLabel})`);
    setSummaryInput(
      `Admin-assigned official stock calibration for ${ecu.displayName} (${ecu.vehicleLabel}).`
    );
    setFormError(null);
    setPublishSuccessMsg(null);
    setActiveTab('publish');
  };

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setPublishSuccessMsg(null);
    setUploadProgress(null);
    setVersionInput(suggestNextVersion(currentRelease.version, liveReleases.length));
    if (isAdmin && initialTarget?.liveDoc) {
      loadLiveDocForEdit(initialTarget.liveDoc);
      return;
    }
    if (isAdmin && initialTarget?.ecu) {
      loadCatalogEcuForTarget(initialTarget.ecu);
      return;
    }
    setEditingDocId(null);
    setSelectedExistingEcuId('');
    setEcuNameInput('');
    setEcuDisplayNameInput('');
    setActiveTab(initialTab === 'publish' && isAdmin ? 'publish' : 'all');
  }, [open, initialTab, initialTarget, isAdmin, currentRelease.version, liveReleases.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const allPresets = useMemo(
    () => [...livePresets, ...ORIGINAL_FILES_LIBRARY],
    [livePresets]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredLiveReleases = useMemo(() => {
    if (!normalizedQuery) return liveReleases;
    return liveReleases.filter((rel) =>
      `${rel.version} ${rel.title} ${rel.summary} ${rel.brand} ${rel.ecu} ${rel.partNumbers} ${rel.fileName}`
        .toLowerCase()
        .includes(normalizedQuery)
    );
  }, [liveReleases, normalizedQuery]);

  const filteredLiveEcuDocs = useMemo(() => {
    if (!normalizedQuery) return liveEcuDocs;
    return liveEcuDocs.filter((d) =>
      `${d.ecuId} ${d.targetEcuId} ${d.fileName} ${d.softwareVersion} ${d.partNumber} ${d.vehicleLabel} ${d.mcu}`
        .toLowerCase()
        .includes(normalizedQuery)
    );
  }, [liveEcuDocs, normalizedQuery]);

  const filteredHistory = useMemo(() => {
    if (!normalizedQuery) return RELEASE_HISTORY;
    return RELEASE_HISTORY.map((entry) => {
      const entryMatches = `${entry.version} ${entry.title} ${entry.summary}`
        .toLowerCase()
        .includes(normalizedQuery);
      const matchingItems = entryMatches
        ? entry.items
        : entry.items.filter((item) =>
            `${item.brand} ${item.ecu} ${item.partNumbers} ${item.fileName} ${item.description}`
              .toLowerCase()
              .includes(normalizedQuery)
          );
      return { ...entry, items: matchingItems };
    }).filter((entry) => entry.items.length > 0);
  }, [normalizedQuery]);

  const editingLiveDoc = useMemo(
    () => (editingDocId ? liveEcuDocs.find((d) => d.docId === editingDocId) ?? null : null),
    [editingDocId, liveEcuDocs]
  );

  if (!open) return null;

  const hasPendingPublishedUpdate = Boolean(remoteUpdate || swNeedsRefresh);
  const displayedRelease = remoteUpdate ?? currentRelease;
  const totalEcuCount = displayedRelease.ecuCount + liveEcus.length;
  const totalStockCount = displayedRelease.originalFileCount + livePresets.length;
  const latestVersionDisplay = liveReleases[0]?.version || displayedRelease.version;

  const handleAdminBinarySelected = async (file: File) => {
    setFormError(null);
    setPublishSuccessMsg(null);
    if (file.size < 64) {
      setFormError('Selected file is too small (minimum 64 bytes).');
      return;
    }
    if (file.size > MAX_ECU_BINARY_BYTES) {
      setFormError('ECU binary exceeds the 16 MB flash size limit.');
      return;
    }

    setInspectingFile(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const prepared = await prepareUploadBinaryPayload(bytes);
      const detection = detectEcuFromFile('', bytes, prepared.sha256Hex);
      const nextInspected: InspectedUploadFile = {
        fileName: file.name,
        bytes,
        sha256Hex: prepared.sha256Hex,
        compressedSizeBytes: prepared.compressedSizeBytes,
        compression: prepared.compression,
        chunkCount: prepared.chunks.length,
        detection,
      };
      setInspectedFile(nextInspected);
      setFileNameInput(file.name);
      setFileSizeMbInput((bytes.byteLength / 1048576).toFixed(2));
      setAddToCatalogInput(true);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to inspect ECU binary.');
    } finally {
      setInspectingFile(false);
    }
  };

  const handleLoadEcuOrPreset = (
    ecuId: string,
    presetId?: string,
    fileName?: string
  ) => {
    const byPresetId = presetId ? allPresets.find((p) => p.id === presetId) : undefined;
    const byFileName = fileName
      ? allPresets.find((p) => p.fileName.toLowerCase() === fileName.toLowerCase())
      : undefined;
    const byEcuId = ecuId
      ? allPresets.find((p) => p.ecuId.toLowerCase() === ecuId.toLowerCase())
      : undefined;

    const matchedPreset = byPresetId ?? byFileName ?? byEcuId;
    if (matchedPreset) {
      onOpenPreset(matchedPreset);
      onClose();
      return;
    }

    const ecu = findEcuById(ecuId);
    onSelectEcu(ecu);
    onClose();
  };

  const handleSelectHighlightEcu = (ecuId: string) => {
    const ecu = findEcuById(ecuId);
    onSelectEcu(ecu);
    onClose();
  };

  const handleLoadHighlight = (item: EcuUpdateHighlight) => {
    handleLoadEcuOrPreset(item.ecuId, item.presetId, item.fileName);
  };

  const handleSubmitLivePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onPublishLiveUpdate) return;
    setFormError(null);
    setPublishSuccessMsg(null);
    setUploadProgress(null);

    const cleanFile = (inspectedFile?.fileName || fileNameInput || '').trim();
    const derivedFromFile = inspectedFile
      ? inspectedFile.detection.confidence !== 'unknown' &&
        inspectedFile.detection.ecu.id !== 'UNKNOWN_ECU'
        ? inspectedFile.detection.detectedSw || inspectedFile.detection.ecu.id
        : cleanFile
            .replace(/\.(bin|ori|mpc|fls|hex|s19|srec|mot|mod|cuw)$/i, '')
            .trim()
      : '';
    const effectiveEcuId =
      ecuNameInput.trim() ||
      selectedExistingEcuId.trim() ||
      ecuDisplayNameInput.trim() ||
      derivedFromFile;

    if (!effectiveEcuId) {
      setFormError('Please attach an ECU binary file to upload.');
      return;
    }

    const brandObj = CAR_BRANDS.find((b) => b.id === brandIdInput);
    const cleanTitle =
      titleInput.trim() ||
      `${effectiveEcuId} ${assignmentMode === 'official' ? 'Official Original File' : 'Calibration Variant'}${vehicleInput.trim() ? ` (${vehicleInput.trim()})` : ''}`;
    const parsedMb = Number(fileSizeMbInput);
    const fileSizeBytes = inspectedFile
      ? inspectedFile.bytes.byteLength
      : editingLiveDoc?.fileSizeBytes ??
        (Number.isFinite(parsedMb) && parsedMb > 0
          ? Math.round(parsedMb * 1024 * 1024)
          : 4 * 1024 * 1024);

    try {
      const result = await onPublishLiveUpdate({
        version: versionInput.trim() || '2.4.1',
        title: cleanTitle,
        summary:
          summaryInput.trim() ||
          `${assignmentMode === 'official' ? 'Official Original File' : 'Calibration variant'} published for ${brandObj?.name ?? 'ECU'} ${effectiveEcuId}.`,
        brandLabel: brandObj?.name ?? 'Multi-Brand',
        brandId: brandIdInput,
        ecuName: ecuDisplayNameInput.trim() || ecuNameInput.trim() || effectiveEcuId,
        targetEcuId: effectiveEcuId,
        assignmentMode,
        fuelType: fuelTypeInput,
        manufacturer: manufacturerInput.trim(),
        partNumber: partNumberInput.trim() || effectiveEcuId,
        mcu: mcuInput.trim(),
        softwareVersion:
          softwareVersionInput.trim() ||
          (inspectedFile && inspectedFile.detection.confidence !== 'unknown'
            ? inspectedFile.detection.detectedSw
            : '') ||
          `${effectiveEcuId}_SW_LIVE`,
        vehicleLabel: vehicleInput.trim() || `${brandObj?.name ?? ''} Vehicle`,
        engineLabel:
          engineInput.trim() || `${fuelTypeInput === 'DIESEL' ? 'Diesel' : 'Petrol'} Calibration`,
        readTool: readToolInput.trim() || 'Bench / OBD',
        fileName:
          cleanFile ||
          `${effectiveEcuId.replace(/[^A-Za-z0-9._-]+/g, '_').toUpperCase()}_STOCK.bin`,
        fileSizeBytes,
        binaryBytes: inspectedFile?.bytes ?? null,
        addToCatalog: addToCatalogInput || Boolean(inspectedFile),
        editingDocId: editingDocId ?? undefined,
        onProgress: (p) => setUploadProgress(p),
      });

      setPublishSuccessMsg(
        inspectedFile
          ? `Real ECU binary (${formatExactBytes(inspectedFile.bytes.byteLength)}) ${editingDocId ? 'updated & replaced' : 'uploaded & assigned'} for ${effectiveEcuId} (${assignmentMode === 'official' ? 'Official Original File' : 'Variant'})!`
          : editingDocId
            ? `Updated Car Brand ECU entry for ${effectiveEcuId} synced to all verified users!`
            : result.ecuAdded
              ? 'Live update & new ECU metadata pushed to all users in this app!'
              : 'Live update announcement pushed to all users in this app!'
      );
      setEditingDocId(null);
      setInspectedFile(null);
      setUploadProgress(null);
      setTitleInput('');
      setSummaryInput('');
      setEcuNameInput('');
      setEcuDisplayNameInput('');
      setManufacturerInput('');
      setPartNumberInput('');
      setMcuInput('');
      setSoftwareVersionInput('');
      setVehicleInput('');
      setEngineInput('');
      setFileNameInput('');
      setActiveTab('all');
    } catch (err) {
      setUploadProgress(null);
      setFormError(err instanceof Error ? err.message : 'Failed to publish live update.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="All ECU Database & Live Updates"
    >
      <div className="w-full max-w-[920px] max-h-[90vh] rounded-2xl bg-white border border-neutral-200 shadow-2xl flex flex-col overflow-hidden text-[#0F1115]">
        {/* Header */}
        <div className="px-6 py-4 bg-[#0B0B0D] text-white border-b border-white/10 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#F97316]/15 border border-[#F97316]/40 text-[#FB923C] flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[16.5px] font-extrabold tracking-tight truncate">
                  All ECU &amp; Live App Updates
                </h2>
                <span className="px-2 py-0.5 rounded bg-[#F97316] text-white text-[11px] font-mono font-bold tabular-nums">
                  v{latestVersionDisplay}
                </span>
                {liveReleases.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#15803D]/25 border border-[#22C55E]/40 text-[#4ADE80] text-[10.5px] font-bold">
                    <Radio className="w-3 h-3" />
                    <span className="tabular-nums">{liveReleases.length} Live</span>
                  </span>
                )}
              </div>
              <p className="text-[12px] text-neutral-400 truncate mt-0.5 tabular-nums">
                {totalStockCount > 0
                  ? `${totalEcuCount} supported ECUs · ${totalStockCount} Original Stock Files · Updates apply directly in this app`
                  : `${totalEcuCount} supported ECU definitions · Upload your own binary to begin`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center text-neutral-400 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Status Bar */}
        <div
          className={`px-6 py-3 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            hasPendingPublishedUpdate
              ? 'bg-[#FFF7ED] border-[#FDBA74]'
              : 'bg-[#F8FAFC] border-neutral-200'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            {hasPendingPublishedUpdate ? (
              <RefreshCw className="w-4.5 h-4.5 text-[#EA580C] shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <CheckCircle2 className="w-4.5 h-4.5 text-[#16A34A] shrink-0 mt-0.5 sm:mt-0" />
            )}
            <div className="min-w-0">
              <div className="text-[13px] font-bold text-[#0F1115]">
                {hasPendingPublishedUpdate
                  ? `New Release Ready (v${displayedRelease.version}) — Refresh to Load Latest Assets`
                  : `Live Sync Active inside Published App (v${latestVersionDisplay})`}
              </div>
              <div className="text-[11.5px] text-neutral-600 mt-0.5 truncate">
                {liveReleases[0]
                  ? `Latest live push: ${liveReleases[0].title} — ${liveReleases[0].summary}`
                  : displayedRelease.summary}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasPendingPublishedUpdate ? (
              <button
                type="button"
                onClick={onApplyUpdateNow}
                disabled={applyingUpdate}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#EA580C] hover:bg-[#DC2626] text-white text-[12.5px] font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                {applyingUpdate ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>{applyingUpdate ? 'Updating...' : 'Update Now'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onCheckUpdates}
                disabled={checkingUpdate}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-200 text-[#0F1115] text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                {checkingUpdate ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#EA580C]" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 text-[#EA580C]" />
                )}
                <span>{checkingUpdate ? 'Checking...' : 'Check Updates'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Navigation Tabs & Search */}
        <div className="px-6 pt-3 pb-2.5 border-b border-neutral-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'all'
                  ? 'bg-[#0B0B0D] text-white'
                  : 'bg-neutral-100 hover:bg-neutral-200 text-neutral-700'
              }`}
            >
              <History className="w-3.5 h-3.5 text-[#F97316]" />
              <span>All Updates ({liveReleases.length + RELEASE_HISTORY.length})</span>
            </button>

            {isAdmin && onPublishLiveUpdate && (
              <button
                type="button"
                onClick={() => {
                  setPublishSuccessMsg(null);
                  setFormError(null);
                  setActiveTab('publish');
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'publish'
                    ? 'bg-[#F97316] text-white'
                    : 'bg-[#FFF7ED] hover:bg-[#FFEDD5] border border-[#FED7AA] text-[#C2410C]'
                }`}
              >
                <PlusCircle className="w-3.5 h-3.5" />
                <span>Upload &amp; Assign ECU File</span>
              </button>
            )}
          </div>

          {activeTab === 'all' && (
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Filter updates by version, brand, ECU, or part number"
                placeholder="Search version, ECU, part #..."
                className="w-full h-8.5 pl-8.5 pr-3 rounded-lg bg-neutral-50 border border-neutral-200 text-[12px] text-[#0F1115] placeholder:text-neutral-400 focus:outline-none focus:border-[#F97316] focus:bg-white"
              />
            </div>
          )}
        </div>

        {/* Modal Body */}
        {activeTab === 'publish' && isAdmin && onPublishLiveUpdate ? (
          <form
            onSubmit={(e) => void handleSubmitLivePublish(e)}
            className="flex-1 overflow-y-auto ztune-scroll-light p-6 space-y-4 bg-[#FAFAFB]"
          >
            <div className="rounded-xl bg-[#0B0B0D] text-white border border-white/10 px-4 py-3 flex items-start gap-3">
              <ShieldCheck className="w-4.5 h-4.5 text-[#F97316] shrink-0 mt-0.5" />
              <div className="text-[12px] text-neutral-300 leading-relaxed">
                <strong className="text-white">Admin Only · Car Brand ECU Editor &amp; Binary Studio:</strong>{' '}
                Drop a real <span className="font-mono text-[#FDBA74]">.bin / .ori / .mpc / .fls</span> file,
                edit any Car Brand ECU details, and push changes live to all approved users in this app.
              </div>
            </div>

            {editingLiveDoc && (
              <div className="rounded-xl bg-[#FFF7ED] border border-[#FDBA74] px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-extrabold text-[#9A3412]">
                    Editing Live ECU Assignment: {editingLiveDoc.targetEcuId || editingLiveDoc.ecuId}
                  </div>
                  <div className="text-[11.5px] text-[#C2410C] mt-0.5">
                    {editingLiveDoc.hasBinaryPayload
                      ? `Current stored binary: ${editingLiveDoc.fileName} (${formatExactBytes(editingLiveDoc.fileSizeBytes)}). Attach a file below to replace it, or save metadata edits directly.`
                      : 'Metadata entry currently has no binary payload — attach a .bin / .ori file below to upload one.'}
                  </div>
                </div>
              </div>
            )}

            {formError && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-2.5 text-[12px] font-semibold text-red-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {/* Step 1: Real ECU Binary Dropzone */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-neutral-700">
                  1. ECU Binary File (.bin / .ori / .mpc / .fls)
                </span>
                {inspectedFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setInspectedFile(null);
                      setFileNameInput('');
                    }}
                    className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                  >
                    Clear attached binary
                  </button>
                )}
              </div>

              <div
                role="button"
                tabIndex={0}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDraggingFile(true);
                }}
                onDragLeave={() => setDraggingFile(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDraggingFile(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void handleAdminBinarySelected(f);
                }}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`rounded-xl border-2 border-dashed px-5 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 cursor-pointer transition-colors ${
                  draggingFile
                    ? 'border-[#F97316] bg-orange-50'
                    : inspectedFile
                      ? 'border-[#16A34A]/60 bg-[#ECFDF5]/60'
                      : 'border-neutral-300 hover:border-[#F97316] bg-white'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      inspectedFile
                        ? 'bg-[#16A34A] text-white'
                        : 'bg-[#F97316]/12 text-[#EA580C]'
                    }`}
                  >
                    {inspectingFile ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : inspectedFile ? (
                      <HardDrive className="w-5 h-5" />
                    ) : (
                      <Upload className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0 text-center sm:text-left">
                    <div className="text-[13px] font-bold text-[#0F1115] truncate">
                      {inspectingFile
                        ? 'Inspecting binary & computing SHA-256...'
                        : inspectedFile
                          ? inspectedFile.fileName
                          : 'Drop real ECU binary file here or click to browse (up to 16 MB)'}
                    </div>
                    <div className="text-[11.5px] text-neutral-500 font-mono tabular-nums mt-0.5">
                      {inspectedFile
                        ? `${inspectedFile.bytes.byteLength.toLocaleString()} bytes (${formatExactBytes(inspectedFile.bytes.byteLength)}) · ${inspectedFile.compression.toUpperCase()} ${formatExactBytes(inspectedFile.compressedSizeBytes)} (${inspectedFile.chunkCount} chunks)`
                        : 'Auto-scans SW/HW/MCU signatures and compresses securely for cloud sync'}
                    </div>
                  </div>
                </div>
                <span className="px-3.5 py-2 rounded-lg bg-[#0F1115] text-white text-[12px] font-semibold whitespace-nowrap shrink-0">
                  {inspectedFile ? 'Replace File' : 'Browse ECU File'}
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".bin,.ori,.mpc,.fls,.hex,.s19,.srec,.mot,.mod,.cuw,*/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleAdminBinarySelected(f);
                    e.target.value = '';
                  }}
                />
              </div>

              {inspectedFile && (
                <div className="rounded-xl border border-neutral-200 bg-white px-4 py-3 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11.5px]">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                      Extracted IDs
                    </div>
                    <div className="mt-0.5 font-mono text-[#0F1115] truncate">
                      SW {inspectedFile.detection.detectedSw || '—'}
                    </div>
                    <div className="font-mono text-neutral-500 truncate mt-0.5">
                      HW {inspectedFile.detection.detectedHw || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                      SHA-256 Fingerprint
                    </div>
                    <div className="mt-0.5 font-mono tabular-nums text-[#0F1115] truncate">
                      {inspectedFile.sha256Hex.slice(0, 20)}...
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Step 2: Target ECU Assignment */}
            <div className="rounded-xl border border-neutral-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-neutral-700">
                  2. Assign Brand &amp; ECU Details
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-neutral-600 mb-1">
                    Car Brand *
                  </label>
                  <select
                    value={brandIdInput}
                    onChange={(e) => {
                      setBrandIdInput(e.target.value as BrandId);
                    }}
                    className="w-full h-9 px-2.5 rounded-lg bg-white border border-neutral-200 text-[12.5px] font-semibold focus:outline-none focus:border-[#F97316]"
                  >
                    {CAR_BRANDS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.ecus.length})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-neutral-600 mb-1">
                    Fuel Type
                  </label>
                  <select
                    value={fuelTypeInput}
                    onChange={(e) => setFuelTypeInput(e.target.value as FuelType)}
                    className="w-full h-9 px-2.5 rounded-lg bg-white border border-neutral-200 text-[12.5px] font-semibold focus:outline-none focus:border-[#F97316]"
                  >
                    <option value="PETROL">PETROL</option>
                    <option value="DIESEL">DIESEL</option>
                  </select>
                </div>
              </div>

              {/* Official vs Variant Mode Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setAssignmentMode('official')}
                  className={`text-left rounded-xl border px-3.5 py-2.5 transition-colors cursor-pointer ${
                    assignmentMode === 'official'
                      ? 'border-[#F97316] bg-[#FFF7ED]'
                      : 'border-neutral-200 bg-neutral-50 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-extrabold text-[#0F1115]">
                      Set as Official Original File
                    </span>
                    <span
                      className={`w-3.5 h-3.5 rounded-full border-2 ${
                        assignmentMode === 'official'
                          ? 'border-[#F97316] bg-[#F97316]'
                          : 'border-neutral-300'
                      }`}
                    />
                  </div>
                  <p className="text-[11px] text-neutral-600 mt-0.5">
                    Replaces/becomes the primary OEM stock binary loaded when any verified user selects this ECU.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setAssignmentMode('variant')}
                  className={`text-left rounded-xl border px-3.5 py-2.5 transition-colors cursor-pointer ${
                    assignmentMode === 'variant'
                      ? 'border-[#F97316] bg-[#FFF7ED]'
                      : 'border-neutral-200 bg-neutral-50 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-extrabold text-[#0F1115]">
                      Add as Selectable Variant
                    </span>
                    <span
                      className={`w-3.5 h-3.5 rounded-full border-2 ${
                        assignmentMode === 'variant'
                          ? 'border-[#F97316] bg-[#F97316]'
                          : 'border-neutral-300'
                      }`}
                    />
                  </div>
                  <p className="text-[11px] text-neutral-600 mt-0.5">
                    Keeps the current Official Original File untouched and lists this binary as an alternate SW variant.
                  </p>
                </button>
              </div>
            </div>

            {/* Step 3: Calibration Metadata */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-neutral-600 mb-1">
                  Version
                </label>
                <input
                  type="text"
                  required
                  value={versionInput}
                  onChange={(e) => setVersionInput(e.target.value)}
                  placeholder="2.4.1"
                  className="w-full h-9 px-3 rounded-lg bg-white border border-neutral-200 text-[12.5px] font-mono font-bold focus:outline-none focus:border-[#F97316]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-[0.06em] text-neutral-600 mb-1">
                  Read Tool / Source
                </label>
                <input
                  type="text"
                  value={readToolInput}
                  onChange={(e) => setReadToolInput(e.target.value)}
                  placeholder="PCMflash / Autotuner / KTAG"
                  className="w-full h-9 px-3 rounded-lg bg-white border border-neutral-200 text-[12.5px] focus:outline-none focus:border-[#F97316]"
                />
              </div>
            </div>

            {uploadProgress && (
              <div className="rounded-xl bg-[#0B0B0D] text-white px-4 py-3 space-y-1.5">
                <div className="flex items-center justify-between text-[12px] font-semibold">
                  <span>{uploadProgress.label}</span>
                  <span className="font-mono tabular-nums text-[#FB923C]">
                    {uploadProgress.total > 0
                      ? `${Math.round((uploadProgress.done / uploadProgress.total) * 100)}%`
                      : '0%'}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full bg-[#F97316] transition-all duration-150"
                    style={{
                      width: `${
                        uploadProgress.total > 0
                          ? Math.min(100, Math.round((uploadProgress.done / uploadProgress.total) * 100))
                          : 20
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}

            <div className="pt-2 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setActiveTab('all')}
                className="px-4 py-2 rounded-xl bg-neutral-200 hover:bg-neutral-300 text-neutral-800 text-[12.5px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={publishingLive || inspectingFile}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[12.5px] font-bold cursor-pointer disabled:opacity-60"
              >
                {publishingLive ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Radio className="w-4 h-4" />
                )}
                <span>
                  {publishingLive
                    ? 'Uploading & Syncing...'
                    : editingDocId
                      ? inspectedFile
                        ? 'Replace Binary & Save ECU'
                        : 'Save ECU Edits & Sync'
                      : inspectedFile
                        ? 'Upload Binary & Push Live'
                        : 'Push Metadata Update Now'}
                </span>
              </button>
            </div>
          </form>
        ) : (
          <div className="flex-1 overflow-y-auto ztune-scroll-light p-6 space-y-5">
            {publishSuccessMsg && (
              <div className="rounded-xl bg-[#ECFDF5] border border-[#86EFAC] px-4 py-3 text-[12.5px] font-semibold text-[#166534] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{publishSuccessMsg}</span>
              </div>
            )}

            {/* Admin-Uploaded Live ECU Files & Assignments */}
            {filteredLiveEcuDocs.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[12px] font-extrabold uppercase tracking-[0.07em] text-[#15803D] flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5" />
                    <span>Cloud-Synced ECU Binaries &amp; Official Assignments</span>
                  </h3>
                  <span className="text-[11px] font-mono tabular-nums text-neutral-400">
                    {filteredLiveEcuDocs.length} synced
                  </span>
                </div>

                <div className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white overflow-hidden">
                  {filteredLiveEcuDocs.map((docItem) => {
                    const matchedPreset = livePresets.find(
                      (p) => p.liveDocId === docItem.docId
                    );
                    return (
                      <div
                        key={docItem.docId}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wider ${
                                docItem.assignmentMode === 'official'
                                  ? 'bg-[#0F1115] text-[#FB923C]'
                                  : 'bg-neutral-100 text-neutral-700'
                              }`}
                            >
                              {docItem.assignmentMode === 'official' ? 'Official File' : 'Variant'}
                            </span>
                            {docItem.hasBinaryPayload && (
                              <span className="px-1.5 py-0.5 rounded bg-[#DCFCE7] text-[#166534] text-[10px] font-bold">
                                Real Binary
                              </span>
                            )}
                            <span className="text-[13.5px] font-extrabold text-[#0F1115]">
                              {docItem.targetEcuId || docItem.ecuId}
                            </span>
                            <span className="text-[11.5px] font-mono tabular-nums text-neutral-500">
                              {formatExactBytes(docItem.fileSizeBytes)}
                            </span>
                          </div>
                          <div className="text-[12px] font-mono text-neutral-700 truncate">
                            {docItem.fileName} · Cal {docItem.softwareVersion} · HW {docItem.partNumber}
                          </div>
                          <div className="text-[11px] text-neutral-500 font-mono truncate">
                            {docItem.vehicleLabel} · {docItem.mcu}
                            {docItem.sha256Hex
                              ? ` · SHA256 ${docItem.sha256Hex.slice(0, 12)}...`
                              : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {matchedPreset && (
                            <button
                              type="button"
                              onClick={() => {
                                onOpenPreset(matchedPreset);
                                onClose();
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-[12px] font-bold cursor-pointer whitespace-nowrap"
                            >
                              <span>Load in Workspace</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => loadLiveDocForEdit(docItem)}
                              title="Admin: Edit ECU metadata or replace binary file"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-[#0F1115] text-[12px] font-semibold cursor-pointer whitespace-nowrap"
                            >
                              <Pencil className="w-3.5 h-3.5 text-[#EA580C]" />
                              <span>Edit</span>
                            </button>
                          )}
                          {isAdmin && onDeleteLiveEcu && (
                            <button
                              type="button"
                              onClick={() => void onDeleteLiveEcu(docItem.docId)}
                              title="Remove live ECU file & binary chunks"
                              className="p-1.5 rounded-lg text-neutral-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Live Updates Pushed Inside This Published App */}
            {filteredLiveReleases.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[12px] font-extrabold uppercase tracking-[0.07em] text-[#EA580C] flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5" />
                    <span>Live Updates Pushed Directly Inside This App</span>
                  </h3>
                  <span className="text-[11px] font-mono text-neutral-400">
                    Real-time sync
                  </span>
                </div>

                {filteredLiveReleases.map((rel) => (
                  <div
                    key={rel.releaseId}
                    className="rounded-xl border-2 border-[#F97316]/45 bg-[#FFF7ED]/50 p-4 space-y-2"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-[#16A34A] text-white text-[10px] font-extrabold tracking-wider uppercase">
                            LIVE
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#F97316] text-white text-[11px] font-mono font-bold tabular-nums">
                            v{rel.version}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-[#0F1115] text-[#FB923C] text-[11px] font-bold">
                            {rel.brand}
                          </span>
                          <span className="text-[14px] font-extrabold text-[#0F1115]">
                            {rel.title}
                          </span>
                        </div>
                        <p className="text-[12.5px] text-neutral-700 leading-relaxed">
                          {rel.summary}
                        </p>
                        <div className="text-[12px] font-mono text-neutral-600 tabular-nums">
                          {rel.ecu}
                          {rel.partNumbers ? ` · ${rel.partNumbers}` : ''}
                          {rel.fileSize ? ` · ${rel.fileSize}` : ''}
                        </div>
                        {rel.fileName && (
                          <div className="inline-flex items-center gap-1.5 text-[11.5px] font-mono text-[#EA580C]">
                            <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{rel.fileName}</span>
                          </div>
                        )}
                        <div className="text-[11px] text-neutral-400 font-mono tabular-nums">
                          Published {formatLiveDate(rel.publishedAtMs)}
                        </div>
                      </div>

                      <div className="flex sm:flex-col gap-2 shrink-0">
                        {rel.ecuId && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                handleLoadEcuOrPreset(rel.ecuId, undefined, rel.fileName)
                              }
                              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <span>Load Stock File</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectHighlightEcu(rel.ecuId)}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-200 text-neutral-800 text-[11.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Cpu className="w-3.5 h-3.5 text-neutral-600" />
                              <span>Select ECU</span>
                            </button>
                          </>
                        )}
                        {isAdmin && onDeleteLiveRelease && (
                          <button
                            type="button"
                            onClick={() => void onDeleteLiveRelease(rel.releaseId)}
                            className="inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Complete Release History Timeline */}
            {filteredHistory.length === 0 &&
            filteredLiveReleases.length === 0 &&
            filteredLiveEcuDocs.length === 0 ? (
              <div className="py-10 text-center text-[13px] text-neutral-500">
                No updates matched “{searchQuery}”.
              </div>
            ) : (
              filteredHistory.map((release, rIdx) => (
                <div key={release.version} className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-neutral-100 first:border-t-0 first:pt-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold tabular-nums ${
                          rIdx === 0 && filteredLiveReleases.length === 0
                            ? 'bg-[#F97316] text-white'
                            : 'bg-[#0B0B0D] text-white'
                        }`}
                      >
                        v{release.version}
                      </span>
                      <h3 className="text-[13.5px] font-extrabold text-[#0F1115] truncate">
                        {release.title}
                      </h3>
                    </div>
                    <span className="text-[11.5px] font-mono tabular-nums text-neutral-400">
                      {release.releasedAt}
                    </span>
                  </div>
                  <p className="text-[12px] text-neutral-600 leading-relaxed">
                    {release.summary}
                  </p>

                  {release.items.map((item) => (
                    <div
                      key={`${release.version}-${item.id}`}
                      className="rounded-xl border border-neutral-200 bg-white hover:border-[#F97316]/60 p-4 transition-colors"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded-md bg-[#0F1115] text-[#FB923C] text-[11px] font-bold">
                              {item.brand}
                            </span>
                            <span className="text-[14px] font-extrabold text-[#0F1115]">
                              {item.ecu}
                            </span>
                            <span className="text-[11px] font-mono tabular-nums text-neutral-500">
                              {item.fileSize}
                            </span>
                          </div>
                          <div className="text-[12px] font-mono text-neutral-600">
                            {item.partNumbers}
                          </div>
                          <p className="text-[12.5px] text-neutral-600 leading-relaxed">
                            {item.description}
                          </p>
                          {item.fileName && (
                            <div className="inline-flex items-center gap-1.5 text-[11.5px] font-mono text-[#EA580C] pt-0.5">
                              <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{item.fileName}</span>
                            </div>
                          )}
                        </div>

                        {!hasPendingPublishedUpdate && (
                          <div className="flex sm:flex-col gap-2 shrink-0">
                            {item.fileName && (
                              <button
                                type="button"
                                onClick={() => handleLoadHighlight(item)}
                                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <span>Load Stock File</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleSelectHighlightEcu(item.ecuId)}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-[11.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Cpu className="w-3.5 h-3.5 text-neutral-600" />
                              <span>Select ECU</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>
        )}

        {/* Footer */}
        <div className="px-6 py-3.5 bg-neutral-50 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenFilesLibrary();
            }}
            className="inline-flex items-center gap-2 text-[12.5px] font-semibold text-[#EA580C] hover:text-[#C2410C] cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            <span className="tabular-nums">
              {allPresets.length > 0
                ? `Browse all ${allPresets.length} Original Stock Files`
                : 'Upload & Manage ECU Files'}
            </span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[#0F1115] hover:bg-neutral-800 text-white text-[12.5px] font-semibold cursor-pointer transition-colors"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
