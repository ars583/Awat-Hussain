import React, { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  Crosshair,
  FileUp,
  RotateCcw,
  Search,
  ShieldOff,
  X,
} from 'lucide-react';
import { BASE_DTC_TABLE, SOLUTIONS_CATALOG } from '../../data/ecuCatalog';
import { EcuDefinition, TuningProject } from '../../types/ztune';
import { calculateDtcStats } from '../../utils/checksumEngine';
import {
  ManualDtcBytePatch,
  OemDtcScanResult,
  TOYOLEX_DTC_GROUPS,
  detectDensoGeneration,
  parseDtcDefinitionFile,
} from '../../utils/dtcBinaryEngine';
import { DtcByteInspectorModal } from './DtcByteInspectorModal';

interface DtcPanelProps {
  project: TuningProject;
  ecu: EcuDefinition;
  oemDtcScan: OemDtcScanResult | null;
  hasUploadedBinary: boolean;
  romBytes: Uint8Array | null;
  manualBytePatches: ManualDtcBytePatch[];
  onToggleDtc: (code: string) => void;
  onBatchDisableDtcs: (codes: string[]) => void;
  onRestoreManualDtcs: () => void;
  onAddManualBytePatches: (patches: ManualDtcBytePatch[]) => void;
  onRemoveManualBytePatch: (code: string, offset: number) => void;
}

type StatusFilter = 'all' | 'active' | 'disabled' | 'mapped';
type PrefixFilter = 'ALL' | 'P' | 'C' | 'B' | 'U';

interface DtcRowData {
  code: string;
  description: string;
  system: string;
  addressHex: string;
  inBinary: boolean;
  isManualByte: boolean;
  maskHint: string | null;
  linkedSol: string | null;
}

interface DtcRowProps {
  row: DtcRowData;
  manualDisabled: boolean;
  selected: boolean;
  hasRomBytes: boolean;
  onToggle: (code: string) => void;
  onInspect: (code: string) => void;
  onSelectToggle: (code: string) => void;
}

const DtcRow: React.FC<DtcRowProps> = React.memo(
  ({ row, manualDisabled, selected, hasRomBytes, onToggle, onInspect, onSelectToggle }) => {
    const solutionDisabled = Boolean(row.linkedSol);
    const isDisabled = manualDisabled || solutionDisabled;
    const isUnmappedInRom = hasRomBytes && !row.inBinary;
    return (
      <tr
        className={
          selected
            ? 'bg-orange-50/60 hover:bg-orange-50'
            : isDisabled
              ? 'bg-red-50/40 hover:bg-red-50/70'
              : 'hover:bg-slate-50'
        }
      >
        <td className="py-2.5 pl-4 pr-2 w-10">
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onSelectToggle(row.code)}
            aria-label={`Select ${row.code}`}
            className="w-4 h-4 rounded border-slate-300 accent-orange-600 cursor-pointer"
          />
        </td>
        <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
          {row.code}
        </td>
        <td className="py-2.5 px-3 text-slate-700">
          <div>{row.description}</div>
          {(row.linkedSol || row.inBinary || (manualDisabled && isUnmappedInRom)) && (
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
              {row.linkedSol ? `Masked by: ${row.linkedSol} OFF` : ''}
              {row.linkedSol && (row.inBinary || (manualDisabled && isUnmappedInRom)) ? ' · ' : ''}
              {row.inBinary ? (
                <span className={row.isManualByte ? 'text-emerald-700' : 'text-slate-600'}>
                  {row.maskHint ?? 'Verified in ROM'}
                </span>
              ) : manualDisabled && isUnmappedInRom ? (
                <span className="text-amber-700">
                  Not mapped in ROM bytes — click Find Byte or Import Def
                </span>
              ) : null}
            </div>
          )}
        </td>
        <td className="py-2.5 px-3 hidden md:table-cell text-[12px] text-slate-600 whitespace-nowrap">
          {row.system}
        </td>
        <td
          className={`py-2.5 px-3 hidden sm:table-cell font-mono text-[12px] tabular-nums whitespace-nowrap ${
            row.isManualByte
              ? 'text-emerald-700 font-semibold'
              : row.inBinary
                ? 'text-slate-700 font-medium'
                : isUnmappedInRom
                  ? 'text-amber-700'
                  : 'text-slate-500'
          }`}
        >
          {row.addressHex}
        </td>
        <td className="py-2.5 px-3 whitespace-nowrap">
          <span
            className={`text-[12px] font-medium ${
              isDisabled
                ? isUnmappedInRom
                  ? 'text-amber-700'
                  : 'text-red-700'
                : 'text-emerald-700'
            }`}
          >
            {manualDisabled
              ? isUnmappedInRom
                ? 'Unmapped'
                : 'Disabled'
              : solutionDisabled
                ? `Off (${row.linkedSol})`
                : 'Active'}
          </span>
        </td>
        <td className="py-2.5 px-4 text-right whitespace-nowrap">
          <div className="inline-flex items-center gap-1.5">
            {hasRomBytes && (
              <button
                type="button"
                onClick={() => onInspect(row.code)}
                title={`Inspect raw binary occurrences of ${row.code}`}
                className="h-7 px-2.5 rounded-md text-[11.5px] font-medium border cursor-pointer border-slate-200 bg-white text-slate-700 hover:border-orange-400 hover:text-orange-700 inline-flex items-center gap-1"
              >
                <Crosshair className="w-3 h-3" />
                <span>Find Byte</span>
              </button>
            )}
            {manualDisabled ? (
              <button
                type="button"
                onClick={() => onToggle(row.code)}
                className="h-7 px-3 rounded-md text-[12px] font-medium border cursor-pointer border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
              >
                Restore
              </button>
            ) : solutionDisabled ? (
              <span
                title={`Controlled by ${row.linkedSol} solution in Tuning`}
                className="text-[11px] font-mono text-slate-500 px-1.5"
              >
                Auto Off
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onToggle(row.code)}
                className="h-7 px-3 rounded-md text-[12px] font-medium border cursor-pointer border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
              >
                Disable
              </button>
            )}
          </div>
        </td>
      </tr>
    );
  }
);

const BASE_DTC_MAP = new Map(BASE_DTC_TABLE.map((d) => [d.code, d]));
const DTC_PAGE_SIZE = 150;

function formatBytesHex(bytes: Uint8Array, offset: number, length: number): string | undefined {
  if (offset < 0 || offset + length > bytes.length) return undefined;
  const parts: string[] = [];
  for (let i = 0; i < length; i++) {
    parts.push(bytes[offset + i].toString(16).toUpperCase().padStart(2, '0'));
  }
  return parts.join(' ');
}

function formatOffValue(val: number, length: 1 | 2 | 4 | 8): string {
  if (length === 8) {
    return (val >>> 0)
      .toString(16)
      .toUpperCase()
      .padStart(16, '0')
      .match(/.{2}/g)!
      .join(' ');
  }
  return `0x${(val >>> 0).toString(16).toUpperCase().padStart(length * 2, '0')}`;
}

export const DtcPanel: React.FC<DtcPanelProps> = React.memo(
  ({
    project,
    ecu,
    oemDtcScan,
    hasUploadedBinary,
    romBytes,
    manualBytePatches,
    onToggleDtc,
    onBatchDisableDtcs,
    onRestoreManualDtcs,
    onAddManualBytePatches,
    onRemoveManualBytePatch,
  }) => {
    const [search, setSearch] = useState('');
    const deferredSearch = useDeferredValue(search);
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
    const [prefixFilter, setPrefixFilter] = useState<PrefixFilter>('ALL');
    const [systemFilter, setSystemFilter] = useState<string>('ALL');
    const [batchInput, setBatchInput] = useState('');
    const [visibleLimit, setVisibleLimit] = useState(DTC_PAGE_SIZE);
    const [inspectCode, setInspectCode] = useState<string | null>(null);
    const [defNotice, setDefNotice] = useState<string | null>(null);
    const [selectedCodes, setSelectedCodes] = useState<Set<string>>(() => new Set());
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const isUnknown = project.ecuId === 'UNKNOWN_ECU';
    const hasRomBytes = Boolean(hasUploadedBinary && romBytes && romBytes.byteLength > 0);

    const densoInfo = useMemo(
      () => detectDensoGeneration(ecu, romBytes),
      [ecu, romBytes]
    );

    const solutionLinkedMap = useMemo(() => {
      const map = new Map<string, string>();
      for (const solId of project.activeSolutions) {
        const def = SOLUTIONS_CATALOG.find((s) => s.id === solId);
        if (!def) continue;
        for (const code of def.linkedDtcs) {
          map.set(code.toUpperCase(), def.label);
        }
      }
      return map;
    }, [project.activeSolutions]);

    const disabledSet = useMemo(
      () => new Set(project.disabledDtcs.map((c) => c.trim().toUpperCase())),
      [project.disabledDtcs]
    );

    const manualByCode = useMemo(() => {
      const map = new Map<string, ManualDtcBytePatch[]>();
      for (const mp of manualBytePatches) {
        const key = mp.code.trim().toUpperCase();
        const list = map.get(key) ?? [];
        list.push(mp);
        map.set(key, list);
      }
      return map;
    }, [manualBytePatches]);

    const oemInfoByCode = useMemo(() => {
      const map = new Map<string, { offsetHex: string; maskHint: string }>();
      if (oemDtcScan?.entries) {
        for (const entry of oemDtcScan.entries) {
          if (map.has(entry.code)) continue;
          const targetOff = entry.maskOffset ?? entry.codeOffset;
          const offsetHex = `0x${targetOff.toString(16).toUpperCase().padStart(6, '0')}`;
          const offValStr =
            entry.format === 'ascii_table'
              ? '"00000"'
              : formatOffValue(entry.maskOffValue ?? 0, entry.maskLen);
          const changeText = entry.originalHex ? `${entry.originalHex} → ${offValStr}` : offValStr;
          const maskHint =
            entry.maskOffset !== null
              ? `ROM mask ${changeText}`
              : entry.format === 'ascii_table'
                ? `ROM ASCII ${changeText}`
                : `ROM code ${changeText}`;
          const count = oemDtcScan.byCode.get(entry.code)?.length ?? 1;
          map.set(entry.code, {
            offsetHex: count > 1 ? `${offsetHex} (+${count - 1})` : offsetHex,
            maskHint: count > 1 ? `${maskHint} · ${count} tables` : maskHint,
          });
        }
      }
      return map;
    }, [oemDtcScan]);

    const buildRowMeta = useCallback(
      (
        code: string,
        fallbackAddr: string
      ): { addressHex: string; inBinary: boolean; isManualByte: boolean; maskHint: string | null } => {
        const manualList = manualByCode.get(code);
        if (manualList && manualList.length > 0) {
          const first = manualList[0];
          const offHex = `0x${first.offset.toString(16).toUpperCase().padStart(6, '0')}`;
          const orig = first.originalHex ?? (romBytes ? formatBytesHex(romBytes, first.offset, first.length) : undefined);
          const target = formatOffValue(first.offValue, first.length);
          const srcLabel = first.source === 'definition' ? 'Def' : 'Manual byte';
          return {
            addressHex: manualList.length > 1 ? `${offHex} (+${manualList.length - 1})` : offHex,
            inBinary: true,
            isManualByte: true,
            maskHint: `${srcLabel} ${orig ? `${orig} → ` : ''}${target}`,
          };
        }

        const oemInfo = oemInfoByCode.get(code);
        if (oemInfo) {
          return {
            addressHex: oemInfo.offsetHex,
            inBinary: true,
            isManualByte: false,
            maskHint: oemInfo.maskHint,
          };
        }

        if (hasUploadedBinary) {
          return {
            addressHex: 'Unmapped',
            inBinary: false,
            isManualByte: false,
            maskHint: null,
          };
        }

        return {
          addressHex: fallbackAddr,
          inBinary: false,
          isManualByte: false,
          maskHint: null,
        };
      },
      [manualByCode, oemInfoByCode, hasUploadedBinary, romBytes]
    );

    const rows: DtcRowData[] = useMemo(() => {
      if (isUnknown) return [];
      const seen = new Set<string>();
      const result: DtcRowData[] = BASE_DTC_TABLE.map((rec) => {
        seen.add(rec.code);
        const meta = buildRowMeta(rec.code, rec.addressHex);
        return {
          code: rec.code,
          description: rec.description,
          system: rec.system,
          addressHex: meta.addressHex,
          inBinary: meta.inBinary,
          isManualByte: meta.isManualByte,
          maskHint: meta.maskHint,
          linkedSol: solutionLinkedMap.get(rec.code) ?? null,
        };
      });

      for (const code of oemInfoByCode.keys()) {
        if (BASE_DTC_MAP.has(code) || seen.has(code)) continue;
        seen.add(code);
        const meta = buildRowMeta(code, 'Unmapped');
        result.push({
          code,
          description: 'Detected in ECU flash DTC table',
          system: 'OEM Binary',
          addressHex: meta.addressHex,
          inBinary: meta.inBinary,
          isManualByte: meta.isManualByte,
          maskHint: meta.maskHint,
          linkedSol: solutionLinkedMap.get(code) ?? null,
        });
      }

      for (const code of manualByCode.keys()) {
        if (seen.has(code)) continue;
        seen.add(code);
        const meta = buildRowMeta(code, 'Unmapped');
        result.push({
          code,
          description: 'Mapped via Byte Inspector / Definition file',
          system: 'Custom Map',
          addressHex: meta.addressHex,
          inBinary: meta.inBinary,
          isManualByte: meta.isManualByte,
          maskHint: meta.maskHint,
          linkedSol: solutionLinkedMap.get(code) ?? null,
        });
      }

      for (const rawCode of project.disabledDtcs) {
        const code = rawCode.trim().toUpperCase();
        if (!code || seen.has(code)) continue;
        seen.add(code);
        const meta = buildRowMeta(code, hasUploadedBinary ? 'Unmapped' : 'Pending');
        result.push({
          code,
          description: `Manual fault code (${project.ecuId})`,
          system: 'Custom',
          addressHex: meta.addressHex,
          inBinary: meta.inBinary,
          isManualByte: meta.isManualByte,
          maskHint: meta.maskHint,
          linkedSol: solutionLinkedMap.get(code) ?? null,
        });
      }
      return result;
    }, [
      isUnknown,
      buildRowMeta,
      oemInfoByCode,
      manualByCode,
      solutionLinkedMap,
      project.disabledDtcs,
      project.ecuId,
      hasUploadedBinary,
    ]);

    const systems = useMemo(() => {
      const set = new Set<string>(['ALL']);
      for (const r of rows) set.add(r.system);
      return Array.from(set);
    }, [rows]);

    const filtered = useMemo(() => {
      const q = deferredSearch.trim().toLowerCase();
      return rows.filter((r) => {
        const isDisabled = disabledSet.has(r.code) || Boolean(r.linkedSol);
        if (statusFilter === 'active' && isDisabled) return false;
        if (statusFilter === 'disabled' && !isDisabled) return false;
        if (statusFilter === 'mapped' && !r.inBinary) return false;
        if (prefixFilter !== 'ALL' && !r.code.startsWith(prefixFilter)) return false;
        if (systemFilter !== 'ALL' && r.system !== systemFilter) return false;
        if (!q) return true;
        return (
          r.code.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q) ||
          r.system.toLowerCase().includes(q) ||
          r.addressHex.toLowerCase().includes(q)
        );
      });
    }, [rows, deferredSearch, statusFilter, prefixFilter, systemFilter, disabledSet]);

    const displayedRows = useMemo(
      () => (filtered.length > visibleLimit ? filtered.slice(0, visibleLimit) : filtered),
      [filtered, visibleLimit]
    );

    const mappedTotalCount = useMemo(() => {
      const codes = new Set<string>();
      for (const k of oemInfoByCode.keys()) codes.add(k);
      for (const k of manualByCode.keys()) codes.add(k);
      return codes.size;
    }, [oemInfoByCode, manualByCode]);

    const stats = useMemo(() => calculateDtcStats(project), [project]);
    const searchedValidCode = useMemo(() => {
      const candidate = search.trim().toUpperCase();
      return /^[PCBU][0-9A-F]{4}$/.test(candidate) ? candidate : null;
    }, [search]);

    const allVisibleSelected =
      displayedRows.length > 0 && displayedRows.every((r) => selectedCodes.has(r.code));

    const handleSelectToggle = useCallback((code: string) => {
      setSelectedCodes((prev) => {
        const next = new Set(prev);
        if (next.has(code)) next.delete(code);
        else next.add(code);
        return next;
      });
    }, []);

    const handleToggleSelectAllVisible = () => {
      setSelectedCodes((prev) => {
        const next = new Set(prev);
        if (allVisibleSelected) {
          for (const r of displayedRows) next.delete(r.code);
        } else {
          for (const r of displayedRows) next.add(r.code);
        }
        return next;
      });
    };

    const handleDisableSelected = () => {
      if (selectedCodes.size === 0) return;
      const list = Array.from(selectedCodes);
      onBatchDisableDtcs(list);
      setSelectedCodes(new Set());
    };

    const handleBatchSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      const parsed = batchInput
        .toUpperCase()
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter((s) => /^[PBCU][0-9A-F]{4}$/.test(s));
      if (parsed.length === 0) return;
      onBatchDisableDtcs(parsed);
      setBatchInput('');
    };

    const handleGroupClick = (codes: string[], label: string) => {
      onBatchDisableDtcs(codes);
      if (hasRomBytes) {
        const mappedCount = codes.filter((c) => oemInfoByCode.has(c) || manualByCode.has(c)).length;
        if (mappedCount > 0) {
          setDefNotice(`${label}: ${mappedCount}/${codes.length} code(s) matched in ROM table.`);
        } else {
          setDefNotice(
            `${label}: 0/${codes.length} codes auto-mapped in ROM bytes — use Find Byte or Import Def (.csv/.xml/.xdf) to apply real offsets.`
          );
        }
      }
    };

    const handleImportDefinition = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = parseDtcDefinitionFile(text);
        const validPatches = parsed
          .filter((p) => !romBytes || p.offset + p.length <= romBytes.length)
          .map((p) => ({
            ...p,
            originalHex: romBytes ? formatBytesHex(romBytes, p.offset, p.length) : p.originalHex,
          }));
        if (validPatches.length === 0) {
          setDefNotice(
            `No in-bounds DTC byte offsets found in ${file.name}. Use CSV (P0420,0x1A2B3C,1,0x00), RomRaider XML, or TunerPro XDF.`
          );
          return;
        }
        onAddManualBytePatches(validPatches);
        setDefNotice(`Imported ${validPatches.length} exact DTC byte offset(s) from ${file.name}.`);
      } catch {
        setDefNotice(`Failed to read definition file ${file.name}.`);
      }
    };

    const handleInspect = useCallback((code: string) => {
      setInspectCode(code);
    }, []);

    if (isUnknown) {
      return (
        <section className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <div className="text-[15px] font-semibold text-slate-900">
            DTC table locked for unrecognized binary
          </div>
          <p className="text-[13px] text-slate-500 mt-1.5 max-w-md mx-auto">
            Upload a recognized ECU file or assign an ECU definition before editing trouble codes.
          </p>
        </section>
      );
    }

    const noAutoTableFound =
      hasUploadedBinary && (!oemDtcScan || oemDtcScan.entries.length === 0);

    return (
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Header & ToyoLex-style Hardware / Denso Generation Bar */}
        <div className="p-5 sm:p-6 border-b border-slate-200">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <h2 className="text-[16px] font-semibold text-slate-900">
                DTC Listing &amp; Remover
              </h2>
              <p className="text-[12.5px] text-slate-500 mt-0.5 font-mono tabular-nums">
                {stats.active} active · {stats.turnedOff} disabled · {stats.total} total
                {hasUploadedBinary && mappedTotalCount > 0
                  ? ` · ${mappedTotalCount} mapped in ROM`
                  : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedCodes.size > 0 && (
                <button
                  type="button"
                  onClick={handleDisableSelected}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[12.5px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  <ShieldOff className="w-3.5 h-3.5" />
                  <span>Disable Selected ({selectedCodes.size})</span>
                </button>
              )}
              {hasRomBytes && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.txt,.xml,.xdf"
                    onChange={handleImportDefinition}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[12.5px] font-medium text-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <FileUp className="w-3.5 h-3.5 text-orange-600" />
                    <span>Import Def (.csv/.xml/.xdf)</span>
                  </button>
                </>
              )}
              {project.disabledDtcs.length > 0 && (
                <button
                  type="button"
                  onClick={onRestoreManualDtcs}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[12.5px] font-medium text-slate-800 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                  <span>Restore All ({project.disabledDtcs.length})</span>
                </button>
              )}
            </div>
          </div>

          {/* ToyoLex 3 Hardware / Generation Info Strip */}
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 grid grid-cols-2 lg:grid-cols-4 gap-3 text-[12px]">
            <div className="flex items-start gap-2 min-w-0">
              <Cpu className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-[10.5px] uppercase tracking-wider text-slate-500 font-semibold">
                  Architecture
                </div>
                <div className="font-mono font-semibold text-slate-900 truncate">
                  {densoInfo.genLabel}
                </div>
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[10.5px] uppercase tracking-wider text-slate-500 font-semibold">
                MCU Target
              </div>
              <div className="font-mono font-medium text-slate-800 truncate">
                {densoInfo.mcuHint}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[10.5px] uppercase tracking-wider text-slate-500 font-semibold">
                Calibration / HW ID
              </div>
              <div className="font-mono font-medium text-slate-800 truncate">
                {densoInfo.calId || project.softwareVersion || '—'}
                {densoInfo.hwId ? ` / ${densoInfo.hwId}` : ''}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[10.5px] uppercase tracking-wider text-slate-500 font-semibold">
                ROM DTC Table
              </div>
              <div
                className={`font-mono font-semibold truncate ${
                  !hasUploadedBinary
                    ? 'text-slate-600'
                    : mappedTotalCount > 0
                      ? 'text-emerald-700'
                      : 'text-amber-700'
                }`}
              >
                {!hasUploadedBinary
                  ? 'No .bin loaded'
                  : mappedTotalCount > 0
                    ? `${oemDtcScan?.tableCount || 1} table(s) · ${mappedTotalCount} codes`
                    : 'Not auto-mapped'}
              </div>
            </div>
          </div>

          {/* ToyoLex 3 One-Click System DTC Groups */}
          <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mr-1">
              Quick Off:
            </span>
            {TOYOLEX_DTC_GROUPS.map((grp) => (
              <button
                key={grp.id}
                type="button"
                onClick={() => handleGroupClick(grp.codes, grp.label)}
                className="h-7 px-2.5 rounded-md border border-slate-200 bg-white hover:border-orange-400 hover:bg-orange-50 text-[11.5px] font-mono font-semibold text-slate-800 hover:text-orange-800 cursor-pointer transition-colors"
                title={`Disable ${grp.label}: ${grp.codes.join(', ')}`}
              >
                {grp.shortLabel}
              </button>
            ))}
          </div>

          {noAutoTableFound && (
            <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 flex items-start gap-2.5 text-[12.5px] text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">
                  No raw DTC table was auto-mapped in this binary
                </div>
                <p className="text-[12px] text-amber-900 mt-0.5">
                  Toggling a DTC without a mapped ROM offset only records metadata and will{' '}
                  <strong>not</strong> disable the fault in the ECU. Use{' '}
                  <strong>Find Byte</strong> on any code row to inspect raw hex occurrences and pick
                  the exact switch/class byte (
                  <code className="font-mono font-semibold text-amber-950">0x00</code> or{' '}
                  <code className="font-mono font-semibold text-amber-950">0xFF</code>), or click{' '}
                  <strong>Import Def (.csv/.xml/.xdf)</strong> to load exact addresses from WinOLS,
                  RomRaider, or TunerPro.
                </p>
              </div>
            </div>
          )}

          {defNotice && (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 flex items-center justify-between gap-2 text-[12px] text-slate-700">
              <span>{defNotice}</span>
              <button
                type="button"
                onClick={() => setDefNotice(null)}
                aria-label="Dismiss notice"
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Search, Prefix Tabs (P/C/B/U), Status Filter & System Filter */}
          <div className="flex flex-col md:flex-row gap-3 mt-4">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setVisibleLimit(DTC_PAGE_SIZE);
                }}
                placeholder="Search code (e.g. P0420, P0430, U0100), system, or offset…"
                className="w-full h-9 pl-9 pr-8 rounded-lg border border-slate-200 bg-slate-50 text-[13px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-orange-500 focus:bg-white"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setVisibleLimit(DTC_PAGE_SIZE);
                  }}
                  aria-label="Clear DTC search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="inline-flex items-center gap-0.5 p-1 bg-slate-100 rounded-lg shrink-0 font-mono">
              {(['ALL', 'P', 'C', 'B', 'U'] as const).map((pfx) => (
                <button
                  key={pfx}
                  type="button"
                  onClick={() => {
                    setPrefixFilter(pfx);
                    setVisibleLimit(DTC_PAGE_SIZE);
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11.5px] font-semibold cursor-pointer ${
                    prefixFilter === pfx
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {pfx}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'active', label: 'Active' },
                  { id: 'disabled', label: 'Off' },
                  ...(hasUploadedBinary ? ([{ id: 'mapped', label: 'Mapped' }] as const) : []),
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setStatusFilter(opt.id);
                    setVisibleLimit(DTC_PAGE_SIZE);
                  }}
                  className={`px-2.5 py-1 rounded-md text-[12px] font-medium whitespace-nowrap cursor-pointer ${
                    statusFilter === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              value={systemFilter}
              onChange={(e) => {
                setSystemFilter(e.target.value);
                setVisibleLimit(DTC_PAGE_SIZE);
              }}
              aria-label="Filter by subsystem"
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-[12.5px] text-slate-700 focus:outline-none focus:border-orange-500 shrink-0"
            >
              {systems.map((sys) => (
                <option key={sys} value={sys}>
                  {sys === 'ALL' ? 'All Systems' : sys}
                </option>
              ))}
            </select>
          </div>

          {/* Batch P-code input */}
          <form onSubmit={handleBatchSubmit} className="flex flex-col sm:flex-row gap-2 mt-3">
            <input
              type="text"
              value={batchInput}
              onChange={(e) => setBatchInput(e.target.value)}
              placeholder="Paste DTC codes to disable (e.g. P0420, P0430, P0401, U0100)"
              className="flex-1 h-9 px-3 rounded-lg border border-slate-200 bg-white text-[12.5px] font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-orange-500"
            />
            <button
              type="submit"
              disabled={!batchInput.trim()}
              className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-[12.5px] font-medium cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
            >
              <ShieldOff className="w-3.5 h-3.5" />
              <span>Disable Listed Codes</span>
            </button>
          </form>
        </div>

        {/* High-density ToyoLex-style DTC grid */}
        <div className="overflow-x-auto max-h-[520px] overflow-y-auto ztune-scroll-light">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
              <tr>
                <th className="py-2.5 pl-4 pr-2 w-10">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={handleToggleSelectAllVisible}
                    aria-label="Select all visible DTCs"
                    className="w-4 h-4 rounded border-slate-300 accent-orange-600 cursor-pointer"
                  />
                </th>
                <th className="py-2.5 px-3 w-24">Code</th>
                <th className="py-2.5 px-3">Description</th>
                <th className="py-2.5 px-3 hidden md:table-cell w-32">System</th>
                <th className="py-2.5 px-3 hidden sm:table-cell w-32">Offset</th>
                <th className="py-2.5 px-3 w-28">Status</th>
                <th className="py-2.5 px-4 text-right w-48">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[13px]">
              {displayedRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    <div>No trouble codes match your current search or filter.</div>
                    {searchedValidCode && (
                      <div className="mt-3 inline-flex flex-wrap items-center justify-center gap-2">
                        {hasRomBytes && (
                          <button
                            type="button"
                            onClick={() => handleInspect(searchedValidCode)}
                            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg border border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-800 text-[12px] font-medium cursor-pointer"
                          >
                            <Crosshair className="w-3.5 h-3.5" />
                            <span>Find Byte for {searchedValidCode}</span>
                          </button>
                        )}
                        {!disabledSet.has(searchedValidCode) && (
                          <button
                            type="button"
                            onClick={() => onToggleDtc(searchedValidCode)}
                            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[12px] font-medium cursor-pointer"
                          >
                            <ShieldOff className="w-3.5 h-3.5" />
                            <span>Disable {searchedValidCode}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                displayedRows.map((row) => (
                  <DtcRow
                    key={row.code}
                    row={row}
                    manualDisabled={disabledSet.has(row.code)}
                    selected={selectedCodes.has(row.code)}
                    hasRomBytes={hasRomBytes}
                    onToggle={onToggleDtc}
                    onInspect={handleInspect}
                    onSelectToggle={handleSelectToggle}
                  />
                ))
              )}
            </tbody>
          </table>
          {filtered.length > displayedRows.length && (
            <div className="p-3 border-t border-slate-100 bg-slate-50 flex items-center justify-center gap-3">
              <span className="text-[12px] text-slate-500 font-mono tabular-nums">
                Showing {displayedRows.length} of {filtered.length} codes
              </span>
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + DTC_PAGE_SIZE)}
                className="h-8 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[12px] font-medium text-slate-800 cursor-pointer"
              >
                Show {Math.min(DTC_PAGE_SIZE, filtered.length - displayedRows.length)} more
              </button>
            </div>
          )}
        </div>

        {inspectCode !== null && romBytes && (
          <DtcByteInspectorModal
            open
            code={inspectCode}
            ecu={ecu}
            romBytes={romBytes}
            oemMatches={oemDtcScan?.byCode.get(inspectCode) ?? []}
            existingPatches={manualByCode.get(inspectCode) ?? []}
            onClose={() => setInspectCode(null)}
            onApplyPatch={(patch) => onAddManualBytePatches([patch])}
            onRemovePatch={onRemoveManualBytePatch}
          />
        )}
      </section>
    );
  }
);


