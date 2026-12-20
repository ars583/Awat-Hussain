import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  Code2,
  Download,
  FileSearch,
  FolderOpen,
  Plus,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  RomChecksumAlgo,
  RomChecksumRegion,
  RomChecksumSource,
  SH_TARGET_MAGIC,
  countChangedBytes,
  evaluateRomChecksumRegion,
  formatHex32,
  formatOffsetHex,
  isCrc32RomAlgo,
  isSingleWordRomAlgo,
  parseHexOrDecOffset,
  parseRomRaiderChecksumXml,
  validateRomChecksumRegion,
} from '../utils/nissanChecksum';
import {
  autoDetectUniversalOemRegions,
  formatUniversalAlgorithmLabel,
} from '../utils/oemChecksum';

function formatSourceLabel(source: RomChecksumSource, routinePc?: number): string {
  switch (source) {
    case 'auto-valid':
      return 'Auto-verified';
    case 'auto-sh2-code':
      return routinePc !== undefined
        ? `SH-2 code @${formatOffsetHex(routinePc)}`
        : 'SH-2 code scan';
    case 'auto-descriptor':
      return 'ROM descriptor';
    case 'stock-ref':
      return 'Stock ROM ref';
    case 'xml':
      return 'RomRaider XML';
    case 'manual':
      return 'Manual';
  }
}

interface RomChecksumModalProps {
  open: boolean;
  onClose: () => void;
  fileName: string;
  ecuTitle: string;
  romBytes: Uint8Array | null;
  regions: RomChecksumRegion[];
  onSetRegions: (regions: RomChecksumRegion[], note?: string) => Promise<void>;
  onApplyCorrection: (regions: RomChecksumRegion[]) => Promise<{
    ok: boolean;
    patchedBytes?: Uint8Array;
    diffCount: number;
    message: string;
  }>;
  onUploadRom: (fileName: string, bytes: Uint8Array) => Promise<void>;
}

export const RomChecksumModal: React.FC<RomChecksumModalProps> = ({
  open,
  onClose,
  fileName,
  ecuTitle,
  romBytes,
  regions,
  onSetRegions,
  onApplyCorrection,
  onUploadRom,
}) => {
  const [inputMode, setInputMode] = useState<'none' | 'manual' | 'xml'>('none');
  const [algo, setAlgo] = useState<RomChecksumAlgo>('std');
  const [startHex, setStartHex] = useState('0x00000');
  const [endHex, setEndHex] = useState('0x7FFFF');
  const [sumlocHex, setSumlocHex] = useState('0x6500');
  const [xorlocHex, setXorlocHex] = useState('0x64F8');
  const [skiplocHex, setSkiplocHex] = useState('');
  const [xmlText, setXmlText] = useState(
    '<checksum type="std" start="0" end="0x7FFFF" sumloc="0x6500" xorloc="0x64F8" />'
  );
  const [feedback, setFeedback] = useState<{
    tone: 'ok' | 'err' | 'info';
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const stockInputRef = useRef<HTMLInputElement>(null);
  const romInputRef = useRef<HTMLInputElement>(null);

  const evaluations = useMemo(() => {
    if (!romBytes || regions.length === 0) return [];
    return regions.map((r) => evaluateRomChecksumRegion(romBytes, r));
  }, [romBytes, regions]);

  const anyInvalid = evaluations.some((e) => !e.valid);
  const allValid = evaluations.length > 0 && !anyInvalid;

  if (!open) return null;

  const romLen = romBytes?.byteLength ?? 0;
  const defaultEndStr = romLen > 0 ? formatOffsetHex(romLen - 1) : '0x7FFFF';

  const handleOpenManual = () => {
    setFeedback(null);
    setEndHex(defaultEndStr);
    setInputMode((m) => (m === 'manual' ? 'none' : 'manual'));
  };

  const handleOpenXml = () => {
    setFeedback(null);
    if (romLen > 0) {
      setXmlText(
        `<checksum type="std" start="0" end="${formatOffsetHex(romLen - 1)}" sumloc="0x6500" xorloc="0x64F8" />`
      );
    }
    setInputMode((m) => (m === 'xml' ? 'none' : 'xml'));
  };

  const handleRescanCurrent = async () => {
    if (!romBytes) return;
    setBusy(true);
    setFeedback(null);
    try {
      const detected = autoDetectUniversalOemRegions(romBytes, null, 'auto-valid');
      if (detected.length === 0) {
        setFeedback({
          tone: 'info',
          text: 'No native checksum descriptor or CRC-32 / Sum block auto-located in this dump (common if modified or proprietary bootloader CVN). Load the original stock .bin or enter offsets below.',
        });
        return;
      }
      await onSetRegions(
        detected,
        `Auto-located ${detected.length} real 32-bit checksum region${detected.length > 1 ? 's' : ''}`
      );
      setFeedback({
        tone: 'ok',
        text: `Located ${detected.length} checksum region${detected.length > 1 ? 's' : ''} directly in ${fileName}.`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStockFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !romBytes) return;
    setBusy(true);
    setFeedback(null);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      if (buf.byteLength !== romBytes.byteLength) {
        setFeedback({
          tone: 'err',
          text: `Stock file size (${buf.byteLength.toLocaleString()} B) does not match active ROM (${romBytes.byteLength.toLocaleString()} B).`,
        });
        return;
      }
      const detected = autoDetectUniversalOemRegions(buf, null, 'stock-ref');
      if (detected.length === 0) {
        setFeedback({
          tone: 'err',
          text: 'Could not auto-locate a valid 32-bit checksum region or descriptor inside that stock reference file. Enter offsets manually or paste XML.',
        });
        return;
      }
      await onSetRegions(
        detected,
        `Located ${detected.length} checksum region${detected.length > 1 ? 's' : ''} from stock ${file.name}`
      );
      const checked = detected.map((r) => evaluateRomChecksumRegion(romBytes, r));
      const badCount = checked.filter((c) => !c.valid).length;
      const diffBytes = countChangedBytes(buf, romBytes);
      setFeedback({
        tone: badCount > 0 ? 'info' : 'ok',
        text:
          badCount > 0
            ? `Exact offsets locked from ${file.name} (${diffBytes.toLocaleString()} modified byte${diffBytes === 1 ? '' : 's'} vs stock). ${badCount} region${badCount > 1 ? 's' : ''} BAD — click "Correct & Apply Checksum" below.`
            : `Exact offsets locked from ${file.name} (${diffBytes.toLocaleString()} differing byte${diffBytes === 1 ? '' : 's'}). Active ROM checksum is already 100% VALID.`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUploadActiveRom = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setFeedback(null);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      await onUploadRom(file.name, buf);
      setFeedback({
        tone: 'info',
        text: `Loaded ${file.name} (${(buf.byteLength / 1024).toFixed(0)} KB).`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAddManualRegion = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!romBytes) return;
    setFeedback(null);

    const start = parseHexOrDecOffset(startHex);
    const end = parseHexOrDecOffset(endHex);
    const sumloc = parseHexOrDecOffset(sumlocHex);
    const xorloc = isSingleWordRomAlgo(algo) ? 0 : parseHexOrDecOffset(xorlocHex);

    if (start === null || end === null || sumloc === null || xorloc === null) {
      setFeedback({
        tone: 'err',
        text: 'Please enter valid hexadecimal addresses (for example 0x0, 0x7FFFF, 0x6500, 0x64F8).',
      });
      return;
    }

    const skiplocs: number[] = [];
    if (skiplocHex.trim()) {
      for (const token of skiplocHex.trim().split(/[\s,;]+/)) {
        const parsed = parseHexOrDecOffset(token);
        if (parsed === null) {
          setFeedback({ tone: 'err', text: `Invalid skiploc hex address: "${token}".` });
          return;
        }
        skiplocs.push(parsed);
      }
    }

    const candidate: RomChecksumRegion = {
      id: `man_${algo}_${Date.now().toString(36)}`,
      label: formatUniversalAlgorithmLabel(algo),
      algo,
      start,
      end: end === romBytes.byteLength ? romBytes.byteLength - 1 : end,
      sumloc,
      xorloc,
      skiplocs: skiplocs.length > 0 ? skiplocs : undefined,
      targetConst:
        algo === 'sum5aa5' || algo === 'sum5aa5_le'
          ? SH_TARGET_MAGIC
          : algo === 'sum0_be' || algo === 'sum0_le'
            ? 0
            : undefined,
      source: 'manual',
    };

    const err = validateRomChecksumRegion(candidate, romBytes.byteLength);
    if (err) {
      setFeedback({ tone: 'err', text: err });
      return;
    }

    const next = [...regions, candidate]
      .slice(0, 3)
      .sort((a, b) => a.end - a.start - (b.end - b.start));
    await onSetRegions(
      next,
      `Added ${candidate.label} checksum region (SUM @${formatOffsetHex(candidate.sumloc)})`
    );
    setInputMode('none');
    setFeedback({
      tone: 'ok',
      text: `Added ${candidate.label} (${formatOffsetHex(candidate.start)}–${formatOffsetHex(candidate.end)}).`,
    });
  };

  const handleImportXml = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!romBytes) return;
    setFeedback(null);
    const parsed = parseRomRaiderChecksumXml(xmlText, romBytes.byteLength);
    if (parsed.error || parsed.regions.length === 0) {
      setFeedback({ tone: 'err', text: parsed.error ?? 'Could not parse XML.' });
      return;
    }
    const next = parsed.regions.slice(0, 3);
    await onSetRegions(
      next,
      `Imported ${next.length} RomRaider checksum definition${next.length > 1 ? 's' : ''}`
    );
    setInputMode('none');
    setFeedback({
      tone: 'ok',
      text: `Imported ${next.length} RomRaider checksum region${next.length > 1 ? 's' : ''}.`,
    });
  };

  const handleRemoveRegion = async (id: string) => {
    const next = regions.filter((r) => r.id !== id);
    await onSetRegions(next);
  };

  const handleSwapSumXor = async (id: string) => {
    const next = regions.map((r) =>
      r.id === id && !isSingleWordRomAlgo(r.algo)
        ? { ...r, sumloc: r.xorloc, xorloc: r.sumloc }
        : r
    );
    await onSetRegions(next, 'Swapped sumloc ↔ xorloc offsets');
  };

  const handleFixNow = async () => {
    if (!romBytes || regions.length === 0 || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await onApplyCorrection(regions);
      setFeedback({
        tone: res.ok ? 'ok' : 'err',
        text: res.message,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCurrent = () => {
    if (!romBytes) return;
    const stem = fileName.replace(/\.(bin|ori|mod)$/i, '');
    const suffix = allValid ? '_CSOK' : '_RAW';
    const copy = new Uint8Array(romBytes);
    const blob = new Blob([copy], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${stem}${suffix}.bin`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="32-bit ROM Checksum Tool"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[660px] max-h-[90vh] flex flex-col rounded-2xl bg-white border border-neutral-200 shadow-[0_32px_80px_-16px_rgba(0,0,0,0.45)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-[#0B0B0D] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[15.5px] font-bold tracking-tight flex items-center gap-2">
              <Wrench className="w-4 h-4 text-[#F97316] shrink-0" />
              <span className="truncate">Universal Multi-Brand 32-Bit ROM Checksum Engine</span>
            </h2>
            <p className="text-[11.5px] text-neutral-400 mt-0.5 truncate font-mono">
              {ecuTitle} · {fileName}
              {romBytes ? ` · ${romBytes.byteLength.toLocaleString()} B` : ' · No binary loaded'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close checksum tool"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto text-[#0F1115]">
          <input
            ref={stockInputRef}
            type="file"
            accept=".bin,.ori,.rom,.mod,.hex,.s19,.srec,application/octet-stream"
            className="hidden"
            onChange={(e) => void handleStockFileSelected(e)}
          />
          <input
            ref={romInputRef}
            type="file"
            accept=".bin,.ori,.rom,.mod,.hex,.s19,.srec,application/octet-stream"
            className="hidden"
            onChange={(e) => void handleUploadActiveRom(e)}
          />

          <p className="text-[12.5px] text-neutral-600 leading-relaxed">
            Real 32-bit Big-Endian &amp; Little-Endian checksum verification &amp; correction across{' '}
            <strong>
              Bosch TriCore (EDC17/MED17/MG1/MD1), MPC5xx (EDC16/MED9), C167 (ME7/EDC15),
              Continental/Siemens (SIMOS/SID/EMS), Delphi, Marelli, Nissan Hitachi &amp; Toyota Denso
            </strong>{' '}
            (<code>MP32</code> multipoint, <code>CRC-32</code>, <code>0-SUM</code>,{' '}
            <code>STD/ALT/ALT2</code>, and <code>0x5AA5A55A</code>). Inner blocks update before
            outer blocks, modifying <strong>only</strong> verified checksum DWORDs.
          </p>

          {!romBytes ? (
            <div className="rounded-xl border border-dashed border-neutral-300 bg-neutral-50 p-6 text-center space-y-3">
              <div className="text-[13.5px] font-bold text-[#0F1115]">
                Load a real ECU flash dump to verify or correct checksums
              </div>
              <p className="text-[12px] text-neutral-500 max-w-md mx-auto">
                The current workspace uses a catalog preview preset without raw binary bytes.
                Upload a 256 KB–8 MB OEM dump (<code>.bin</code>, <code>.ori</code>,{' '}
                <code>.mod</code>, <code>.hex</code>, <code>.s19</code>) to run exact multi-block
                checksum verification.
              </p>
              <button
                type="button"
                onClick={() => romInputRef.current?.click()}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[12.5px] font-bold transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Upload .bin File
              </button>
            </div>
          ) : (
            <>
              {/* Action toolbar */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRescanCurrent()}
                  className="inline-flex items-center gap-1.5 h-8.5 px-3 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-[#0F1115] text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-60"
                >
                  <FileSearch className="w-3.5 h-3.5 text-[#EA580C]" />
                  Auto-Scan ROM
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => stockInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 h-8.5 px-3 rounded-lg bg-[#0B0B0D] hover:bg-[#1F232B] text-white text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-60"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#FB923C]" />
                  Locate from Stock .bin
                </button>
                <button
                  type="button"
                  onClick={handleOpenManual}
                  className={`inline-flex items-center gap-1.5 h-8.5 px-3 rounded-lg border text-[12px] font-semibold transition-colors cursor-pointer ${
                    inputMode === 'manual'
                      ? 'bg-[#FFF7ED] border-[#F97316] text-[#C2410C]'
                      : 'bg-white border-neutral-300 hover:bg-neutral-50 text-[#0F1115]'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  Manual Offsets
                </button>
                <button
                  type="button"
                  onClick={handleOpenXml}
                  className={`inline-flex items-center gap-1.5 h-8.5 px-3 rounded-lg border text-[12px] font-semibold transition-colors cursor-pointer ${
                    inputMode === 'xml'
                      ? 'bg-[#FFF7ED] border-[#F97316] text-[#C2410C]'
                      : 'bg-white border-neutral-300 hover:bg-neutral-50 text-[#0F1115]'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  RomRaider XML
                </button>
              </div>

              {/* Manual offset form */}
              {inputMode === 'manual' && (
                <form
                  onSubmit={(e) => void handleAddManualRegion(e)}
                  className="rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[12px]">
                    <label className="space-y-1">
                      <span className="font-semibold text-neutral-700 block">Algorithm</span>
                      <select
                        value={algo}
                        onChange={(e) => setAlgo(e.target.value as RomChecksumAlgo)}
                        className="w-full h-8.5 px-2.5 rounded-lg bg-white border border-neutral-300 font-medium focus:outline-none focus:border-[#F97316]"
                      >
                        <option value="crc32_le">Bosch / Continental / RH850 CRC-32 (LE)</option>
                        <option value="crc32_be">Motorola / Denso / OEM CRC-32 (BE)</option>
                        <option value="mp32_le">Bosch ME7 / EDC15 / TriCore Multipoint Sum+~Sum (LE)</option>
                        <option value="mp32_be">Bosch EDC16 / MPC5xx Multipoint Sum+~Sum (BE)</option>
                        <option value="sum0_le">OEM Two&apos;s-Comp 0-Sum (LE)</option>
                        <option value="sum0_be">Denso / MPC5xx Two&apos;s-Comp 0-Sum (BE)</option>
                        <option value="std">Nissan STD Big-Endian (sum + xor)</option>
                        <option value="alt">Nissan ALT Big-Endian (sum + xor)</option>
                        <option value="alt2">Nissan ALT2 Big-Endian (external sum+xor)</option>
                        <option value="sum5aa5">SuperH / Denso 0x5AA5A55A sum (BE)</option>
                        <option value="std_le">Hitachi Gen3 RH850 STD-LE (sum + xor)</option>
                        <option value="alt_le">Hitachi Gen3 RH850 ALT-LE (sum + xor)</option>
                        <option value="alt2_le">Hitachi Gen3 RH850 ALT2-LE (sum + xor)</option>
                        <option value="sum5aa5_le">Hitachi Gen3 RH850 0x5AA5A55A (LE)</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-neutral-700 block">Start (hex)</span>
                      <input
                        type="text"
                        value={startHex}
                        onChange={(e) => setStartHex(e.target.value)}
                        placeholder="0x0"
                        className="w-full h-8.5 px-2.5 rounded-lg bg-white border border-neutral-300 font-mono focus:outline-none focus:border-[#F97316]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-neutral-700 block">End inclusive (hex)</span>
                      <input
                        type="text"
                        value={endHex}
                        onChange={(e) => setEndHex(e.target.value)}
                        placeholder={defaultEndStr}
                        className="w-full h-8.5 px-2.5 rounded-lg bg-white border border-neutral-300 font-mono focus:outline-none focus:border-[#F97316]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-neutral-700 block">
                        {isCrc32RomAlgo(algo)
                          ? 'CRC32 DWORD (hex)'
                          : algo.startsWith('sum5aa5') || algo.startsWith('sum0_')
                            ? 'Comp DWORD (hex)'
                            : 'sumloc (hex)'}
                      </span>
                      <input
                        type="text"
                        value={sumlocHex}
                        onChange={(e) => setSumlocHex(e.target.value)}
                        placeholder="0x6500"
                        className="w-full h-8.5 px-2.5 rounded-lg bg-white border border-neutral-300 font-mono focus:outline-none focus:border-[#F97316]"
                      />
                    </label>
                    {!isSingleWordRomAlgo(algo) && (
                      <label className="space-y-1">
                        <span className="font-semibold text-neutral-700 block">
                          {algo === 'mp32_le' || algo === 'mp32_be' ? '~SUM loc (hex)' : 'xorloc (hex)'}
                        </span>
                        <input
                          type="text"
                          value={xorlocHex}
                          onChange={(e) => setXorlocHex(e.target.value)}
                          placeholder="0x64F8"
                          className="w-full h-8.5 px-2.5 rounded-lg bg-white border border-neutral-300 font-mono focus:outline-none focus:border-[#F97316]"
                        />
                      </label>
                    )}
                    <label className="space-y-1">
                      <span className="font-semibold text-neutral-700 block">skiploc (optional)</span>
                      <input
                        type="text"
                        value={skiplocHex}
                        onChange={(e) => setSkiplocHex(e.target.value)}
                        placeholder="e.g. 0x8200"
                        className="w-full h-8.5 px-2.5 rounded-lg bg-white border border-neutral-300 font-mono focus:outline-none focus:border-[#F97316]"
                      />
                    </label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setInputMode('none')}
                      className="h-8 px-3 rounded-lg text-[12px] font-semibold text-neutral-600 hover:bg-neutral-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="h-8 px-3.5 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-[12px] font-bold cursor-pointer"
                    >
                      Add &amp; Verify Region
                    </button>
                  </div>
                </form>
              )}

              {/* RomRaider XML paste form */}
              {inputMode === 'xml' && (
                <form
                  onSubmit={(e) => void handleImportXml(e)}
                  className="rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 space-y-2.5"
                >
                  <label className="block text-[12px] font-semibold text-neutral-700">
                    Paste one or more RomRaider <code>&lt;checksum ... /&gt;</code> tags
                  </label>
                  <textarea
                    rows={3}
                    value={xmlText}
                    onChange={(e) => setXmlText(e.target.value)}
                    className="w-full p-2.5 rounded-lg bg-white border border-neutral-300 font-mono text-[11.5px] focus:outline-none focus:border-[#F97316]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setInputMode('none')}
                      className="h-8 px-3 rounded-lg text-[12px] font-semibold text-neutral-600 hover:bg-neutral-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="h-8 px-3.5 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-[12px] font-bold cursor-pointer"
                    >
                      Parse &amp; Verify XML
                    </button>
                  </div>
                </form>
              )}

              {/* Feedback banner */}
              {feedback && (
                <div
                  className={`rounded-xl px-3.5 py-2.5 text-[12px] border flex items-start gap-2 ${
                    feedback.tone === 'ok'
                      ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                      : feedback.tone === 'err'
                        ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                        : 'bg-[#FFF7ED] border-[#FED7AA] text-[#9A3412]'
                  }`}
                >
                  {feedback.tone === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{feedback.text}</span>
                </div>
              )}

              {/* Evaluated Regions List */}
              {evaluations.length === 0 ? (
                <div className="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-5 text-center text-[12.5px] text-neutral-600 space-y-1.5">
                  <div className="font-bold text-[#0F1115]">
                    No 32-bit checksum addresses locked yet
                  </div>
                  <p className="text-[11.5px] text-neutral-500 max-w-md mx-auto">
                    For any stock Bosch, Continental, Delphi, Marelli, Nissan Hitachi, or Toyota
                    Denso dump, click <strong>Auto-Scan ROM</strong>. For an already-modified dump
                    with a broken checksum, click <strong>Locate from Stock .bin</strong> (select
                    your original stock dump) or enter offsets / XML manually so zero bytes are ever guessed.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {evaluations.map((ev) => (
                    <div
                      key={ev.region.id}
                      className={`rounded-xl border p-3.5 space-y-2 ${
                        ev.valid
                          ? 'bg-[#F3FAF6] border-[#CBEBD8]'
                          : 'bg-[#FEF2F2] border-[#FECACA]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span
                            className={`text-[10.5px] font-extrabold font-mono px-2 py-0.5 rounded ${
                              ev.valid
                                ? 'bg-[#16A34A] text-white'
                                : 'bg-[#DC2626] text-white'
                            }`}
                          >
                            {ev.valid ? 'VALID' : 'BAD'}
                          </span>
                          <span className="text-[13px] font-bold text-[#0F1115] truncate">
                            {ev.region.label} ({ev.region.algo.toUpperCase()})
                          </span>
                          <span className="text-[11px] font-mono text-neutral-500 whitespace-nowrap">
                            {formatOffsetHex(ev.region.start)}–{formatOffsetHex(ev.region.end)}
                          </span>
                          <span className="text-[10px] font-mono text-neutral-600 bg-white/80 border border-black/10 px-1.5 py-0.5 rounded whitespace-nowrap">
                            {formatSourceLabel(ev.region.source, ev.region.routinePc)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {!isSingleWordRomAlgo(ev.region.algo) && (
                            <button
                              type="button"
                              onClick={() => void handleSwapSumXor(ev.region.id)}
                              title="Swap sumloc and xorloc addresses"
                              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10.5px] font-semibold text-neutral-600 hover:text-[#0F1115] hover:bg-black/5 cursor-pointer"
                            >
                              <ArrowLeftRight className="w-3 h-3" />
                              <span className="hidden sm:inline">Swap</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleRemoveRegion(ev.region.id)}
                            title="Remove checksum region"
                            className="p-1 rounded-md text-neutral-400 hover:text-[#DC2626] hover:bg-black/5 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11.5px]">
                        <div className="rounded-lg bg-white/90 border border-black/[0.06] px-2.5 py-2">
                          <div className="flex items-center justify-between text-[10.5px] text-neutral-500 mb-0.5">
                            <span>
                              {isCrc32RomAlgo(ev.region.algo)
                                ? 'CRC32'
                                : ev.region.algo.startsWith('sum5aa5')
                                  ? 'COMP'
                                  : 'SUM'}{' '}
                              @ {formatOffsetHex(ev.region.sumloc)}
                            </span>
                            <span
                              className={`font-bold ${
                                ev.sumOk ? 'text-[#16A34A]' : 'text-[#DC2626]'
                              }`}
                            >
                              {ev.sumOk ? 'OK' : 'MISMATCH'}
                            </span>
                          </div>
                          <div className="tabular-nums">
                            {ev.sumOk ? (
                              <span className="text-[#0F1115] font-semibold">
                                {formatHex32(ev.storedSum)}
                              </span>
                            ) : (
                              <>
                                <span className="line-through text-neutral-400">
                                  {formatHex32(ev.storedSum)}
                                </span>{' '}
                                <span className="text-[#DC2626] font-bold">
                                  → {formatHex32(ev.calcSum)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        {!isSingleWordRomAlgo(ev.region.algo) && (
                          <div className="rounded-lg bg-white/90 border border-black/[0.06] px-2.5 py-2">
                            <div className="flex items-center justify-between text-[10.5px] text-neutral-500 mb-0.5">
                              <span>
                                {ev.region.algo === 'mp32_le' || ev.region.algo === 'mp32_be'
                                  ? '~SUM'
                                  : 'XOR'}{' '}
                                @ {formatOffsetHex(ev.region.xorloc)}
                              </span>
                              <span
                                className={`font-bold ${
                                  ev.xorOk ? 'text-[#16A34A]' : 'text-[#DC2626]'
                                }`}
                              >
                                {ev.xorOk ? 'OK' : 'MISMATCH'}
                              </span>
                            </div>
                            <div className="tabular-nums">
                              {ev.xorOk ? (
                                <span className="text-[#0F1115] font-semibold">
                                  {formatHex32(ev.storedXor)}
                                </span>
                              ) : (
                                <>
                                  <span className="line-through text-neutral-400">
                                    {formatHex32(ev.storedXor)}
                                  </span>{' '}
                                  <span className="text-[#DC2626] font-bold">
                                    → {formatHex32(ev.calcXor)}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="rounded-xl bg-neutral-100 border border-neutral-200 px-3.5 py-2.5 text-[11px] text-neutral-600 leading-relaxed">
                <strong>Flash Tool Export Note:</strong> Always export with{' '}
                <strong>Download Verified .bin</strong> after all regions show <code>VALID</code>.
                If an external flasher requires raw calibration bytes (or recalculates bootloader RSA/CVN
                during OBD write), use the workspace professional external-flasher export option.
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-neutral-50 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-xl border border-neutral-300 bg-white hover:bg-neutral-100 text-[12.5px] font-semibold text-neutral-700 cursor-pointer"
          >
            Close
          </button>

          {romBytes && (
            <div className="flex flex-wrap items-center gap-2">
              {allValid && (
                <button
                  type="button"
                  onClick={handleDownloadCurrent}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-[12.5px] font-bold transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Verified .bin
                </button>
              )}
              {anyInvalid && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleFixNow()}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[12.5px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  {busy ? 'Correcting...' : 'Correct & Apply Checksum'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
