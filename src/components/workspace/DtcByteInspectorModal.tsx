import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Crosshair, Trash2, X } from 'lucide-react';
import { EcuDefinition } from '../../types/ztune';
import {
  ManualDtcBytePatch,
  OemDtcTableEntry,
  findRawDtcByteCandidates,
} from '../../utils/dtcBinaryEngine';

interface DtcByteInspectorModalProps {
  open: boolean;
  code: string;
  ecu: EcuDefinition;
  romBytes: Uint8Array;
  oemMatches: OemDtcTableEntry[];
  existingPatches: ManualDtcBytePatch[];
  onClose: () => void;
  onApplyPatch: (patch: ManualDtcBytePatch) => void;
  onRemovePatch: (code: string, offset: number) => void;
}

function toHexAddr(off: number): string {
  return `0x${off.toString(16).toUpperCase().padStart(6, '0')}`;
}

function readHexSlice(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset + length > bytes.length) return '--';
  const parts: string[] = [];
  for (let i = 0; i < length; i++) {
    parts.push(bytes[offset + i].toString(16).toUpperCase().padStart(2, '0'));
  }
  return parts.join(' ');
}

function formatOffValueHex(val: number, length: 1 | 2 | 4 | 8): string {
  return (val >>> 0)
    .toString(16)
    .toUpperCase()
    .padStart(length * 2, '0')
    .match(/.{2}/g)!
    .join(' ');
}

export const DtcByteInspectorModal: React.FC<DtcByteInspectorModalProps> = ({
  open,
  code,
  ecu,
  romBytes,
  oemMatches,
  existingPatches,
  onClose,
  onApplyPatch,
  onRemovePatch,
}) => {
  const [selectedOffset, setSelectedOffset] = useState<number | null>(null);
  const [customOffsetInput, setCustomOffsetInput] = useState('');
  const [patchLength, setPatchLength] = useState<1 | 2 | 4>(1);
  const [offValueHex, setOffValueHex] = useState('00');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const normalizedCode = code.trim().toUpperCase();

  const candidates = useMemo(() => {
    if (!open || !romBytes || romBytes.length === 0) return [];
    return findRawDtcByteCandidates(romBytes, normalizedCode, ecu, 40);
  }, [open, romBytes, normalizedCode, ecu]);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setPatchLength(1);
    setOffValueHex('00');
    const firstAssigned = existingPatches[0]?.offset ?? null;
    const firstOem = oemMatches[0]?.maskOffset ?? oemMatches[0]?.codeOffset ?? null;
    const firstCand = candidates[0] ? Math.min(romBytes.length - 1, candidates[0].offset + 2) : null;
    const initial = firstAssigned ?? firstOem ?? firstCand;
    setSelectedOffset(initial);
    setCustomOffsetInput(initial !== null ? toHexAddr(initial) : '');
  }, [open, normalizedCode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const parsedOffValue = parseInt(offValueHex.replace(/^0x/i, '').trim() || '0', 16);
  const maxValForLen = patchLength === 1 ? 0xff : patchLength === 2 ? 0xffff : 0xffffffff;
  const offValueValid =
    Number.isFinite(parsedOffValue) && parsedOffValue >= 0 && parsedOffValue <= maxValForLen;

  const currentOrigHex =
    selectedOffset !== null && selectedOffset >= 0 && selectedOffset + patchLength <= romBytes.length
      ? readHexSlice(romBytes, selectedOffset, patchLength)
      : '--';

  const handleSelectOffset = (off: number) => {
    if (off < 0 || off >= romBytes.length) return;
    setSelectedOffset(off);
    setCustomOffsetInput(toHexAddr(off));
    setErrorMsg(null);
  };

  const handleApplyCustomOffsetInput = () => {
    const clean = customOffsetInput.trim().replace(/^0x/i, '');
    if (!/^[0-9a-f]+$/i.test(clean)) {
      setErrorMsg('Enter a valid hexadecimal address (e.g. 0x04A210).');
      return;
    }
    const parsed = parseInt(clean, 16);
    if (!Number.isFinite(parsed) || parsed < 0x200 || parsed + patchLength > romBytes.length) {
      setErrorMsg(
        `Offset must be between 0x000200 and ${toHexAddr(Math.max(0x200, romBytes.length - patchLength))}.`
      );
      return;
    }
    setSelectedOffset(parsed);
    setCustomOffsetInput(toHexAddr(parsed));
    setErrorMsg(null);
  };

  const handleSavePatch = () => {
    let targetOff = selectedOffset;
    if (customOffsetInput.trim()) {
      const clean = customOffsetInput.trim().replace(/^0x/i, '');
      if (/^[0-9a-f]+$/i.test(clean)) {
        const parsed = parseInt(clean, 16);
        if (Number.isFinite(parsed)) targetOff = parsed;
      }
    }
    if (targetOff === null || targetOff < 0x200 || targetOff + patchLength > romBytes.length) {
      setErrorMsg(
        `Select or enter a valid byte offset between 0x000200 and ${toHexAddr(
          Math.max(0x200, romBytes.length - patchLength)
        )}.`
      );
      return;
    }
    if (!offValueValid) {
      setErrorMsg(`Invalid hex disable value for ${patchLength}-byte target.`);
      return;
    }
    const originalHex = readHexSlice(romBytes, targetOff, patchLength);
    onApplyPatch({
      code: normalizedCode,
      offset: targetOff,
      length: patchLength,
      offValue: parsedOffValue >>> 0,
      originalHex,
      source: 'manual_hex',
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Find byte for ${normalizedCode}`}
    >
      <div className="w-full max-w-[820px] max-h-[88vh] rounded-2xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden text-slate-900">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-orange-50 border border-orange-200 text-orange-600 flex items-center justify-center shrink-0">
              <Crosshair className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[16px] font-bold tracking-tight">
                Byte Inspector — <span className="font-mono text-orange-600">{normalizedCode}</span>
              </h2>
              <p className="text-[12px] text-slate-500 truncate">
                {ecu.id} · {romBytes.byteLength.toLocaleString()} bytes · Click the exact class/switch byte in the hex strip below
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto ztune-scroll-light p-6 space-y-5">
          {/* Active Manual/Definition Patches */}
          {existingPatches.length > 0 && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-2">
              <div className="flex items-center gap-2 text-[12.5px] font-semibold text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Assigned Exact Byte Patch{existingPatches.length > 1 ? 'es' : ''}</span>
              </div>
              <div className="space-y-1.5">
                {existingPatches.map((mp) => (
                  <div
                    key={`${mp.code}-${mp.offset}-${mp.length}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-emerald-200/80 px-3 py-2 text-[12px] font-mono"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900">{toHexAddr(mp.offset)}</span>
                      <span className="text-slate-400">({mp.length}B)</span>
                      <span className="text-slate-500 line-through">
                        {mp.originalHex ?? readHexSlice(romBytes, mp.offset, mp.length)}
                      </span>
                      <span className="text-slate-400">→</span>
                      <span className="font-semibold text-emerald-700">
                        {formatOffValueHex(mp.offValue, mp.length)}
                      </span>
                      <span className="text-[11px] font-sans text-slate-500">
                        · {mp.source === 'definition' ? 'Imported definition' : 'Manual hex selection'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemovePatch(mp.code, mp.offset)}
                      className="inline-flex items-center gap-1 text-[11.5px] font-sans font-medium text-red-600 hover:text-red-800 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Auto-mapped table hits */}
          {oemMatches.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
              <div className="text-[12.5px] font-semibold text-slate-800">
                Auto-Mapped ROM Table Match{oemMatches.length > 1 ? 'es' : ''} ({oemMatches.length})
              </div>
              <div className="space-y-1.5">
                {oemMatches.map((m, idx) => (
                  <div
                    key={`${m.codeOffset}-${m.maskOffset}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-slate-200 px-3 py-2 text-[12px] font-mono"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-slate-500">code</span>
                      <span className="font-semibold text-slate-900">{toHexAddr(m.codeOffset)}</span>
                      {m.maskOffset !== null && (
                        <>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-500">mask</span>
                          <span className="font-bold text-orange-600">{toHexAddr(m.maskOffset)}</span>
                        </>
                      )}
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500">{m.originalHex ?? '--'}</span>
                      <span className="text-slate-400">→</span>
                      <span className="text-emerald-700 font-semibold">
                        {formatOffValueHex(m.maskOffValue ?? 0, m.maskLen)}
                      </span>
                      <span className="text-[11px] font-sans text-slate-400">
                        ({m.format}, {m.endianness.toUpperCase()})
                      </span>
                    </div>
                    {m.maskOffset !== null && (
                      <button
                        type="button"
                        onClick={() => handleSelectOffset(m.maskOffset!)}
                        className="text-[11.5px] font-sans font-medium text-orange-600 hover:text-orange-800 cursor-pointer"
                      >
                        Select
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Target Patch Configurator */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="text-[12.5px] font-semibold text-slate-900">
              Patch Target Byte Configuration
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Target Byte Offset (Hex)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={customOffsetInput}
                    onChange={(e) => {
                      setCustomOffsetInput(e.target.value);
                      setErrorMsg(null);
                    }}
                    onBlur={handleApplyCustomOffsetInput}
                    placeholder="0x04A210"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 font-mono text-[12.5px] text-slate-900 focus:outline-none focus:border-orange-500 focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Byte Length
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg h-9">
                  {([1, 2, 4] as const).map((len) => (
                    <button
                      key={len}
                      type="button"
                      onClick={() => setPatchLength(len)}
                      className={`rounded-md text-[12px] font-mono font-semibold cursor-pointer ${
                        patchLength === len
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      {len}B
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-[11px] font-medium text-slate-500">
                    Disable Value (Hex)
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOffValueHex('00'.repeat(patchLength));
                        setErrorMsg(null);
                      }}
                      title="Zero / clear switch or error class byte"
                      className="h-5 px-1.5 rounded border border-slate-200 bg-slate-50 hover:border-orange-400 hover:bg-orange-50 text-[10px] font-mono font-semibold text-slate-700 hover:text-orange-800 cursor-pointer transition-colors"
                    >
                      0x00
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOffValueHex('FF'.repeat(patchLength));
                        setErrorMsg(null);
                      }}
                      title="Mask / ignore byte with 0xFF"
                      className="h-5 px-1.5 rounded border border-slate-200 bg-slate-50 hover:border-orange-400 hover:bg-orange-50 text-[10px] font-mono font-semibold text-slate-700 hover:text-orange-800 cursor-pointer transition-colors"
                    >
                      0xFF
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={offValueHex}
                  onChange={(e) => {
                    setOffValueHex(e.target.value);
                    setErrorMsg(null);
                  }}
                  placeholder={patchLength === 1 ? '00' : patchLength === 2 ? '0000' : '00000000'}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 font-mono text-[12.5px] text-slate-900 focus:outline-none focus:border-orange-500 focus:bg-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
              <span className="text-slate-600">
                Preview at{' '}
                <strong className="text-slate-900">
                  {selectedOffset !== null ? toHexAddr(selectedOffset) : '--'}
                </strong>
                :
              </span>
              <div className="flex items-center gap-2">
                <span className="text-slate-500 line-through">{currentOrigHex}</span>
                <span className="text-slate-400">→</span>
                <span className="font-bold text-emerald-700">
                  {offValueValid ? formatOffValueHex(parsedOffValue, patchLength) : 'invalid'}
                </span>
              </div>
            </div>

            {errorMsg && (
              <div className="flex items-center gap-2 text-[12px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>

          {/* Raw Hex Candidates */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13px] font-semibold text-slate-900">
                Raw Binary Occurrences of {normalizedCode} ({candidates.length})
              </h3>
              <span className="text-[11.5px] text-slate-500">
                Ranked by nearby OBD-II code cluster density (±0x80 bytes)
              </span>
            </div>

            {candidates.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-8 text-center text-[12.5px] text-slate-500">
                No direct 16-bit LE, 16-bit BE, or ASCII occurrences of{' '}
                <span className="font-mono font-semibold text-slate-700">{normalizedCode}</span>{' '}
                were found in this binary. Enter the exact switch/class byte offset above or import a `.csv` / `.xml` / `.xdf` definition file.
              </div>
            ) : (
              <div className="space-y-2.5">
                {candidates.map((cand) => {
                  const codeByteLen = cand.encoding === 'ascii' ? 5 : 2;
                  return (
                    <div
                      key={`${cand.encoding}-${cand.offset}`}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 hover:border-slate-300 transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                        <div className="flex flex-wrap items-center gap-2 text-[12px]">
                          <span className="font-mono font-bold text-slate-900">
                            {toHexAddr(cand.offset)}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10.5px] font-semibold uppercase">
                            {cand.encoding}
                          </span>
                          <span
                            className={`text-[11.5px] font-medium ${
                              cand.nearbyCodeCount >= 3
                                ? 'text-emerald-700'
                                : cand.nearbyCodeCount > 0
                                  ? 'text-amber-700'
                                  : 'text-slate-400'
                            }`}
                          >
                            {cand.nearbyCodeCount > 0
                              ? `${cand.nearbyCodeCount} nearby OBD code${cand.nearbyCodeCount === 1 ? '' : 's'}`
                              : 'isolated hit'}
                          </span>
                        </div>
                        {cand.nearbyCodes.length > 0 && (
                          <span className="text-[11px] font-mono text-slate-400 truncate max-w-[300px]">
                            near: {cand.nearbyCodes.slice(0, 6).join(', ')}
                          </span>
                        )}
                      </div>

                      {/* Clickable byte strip */}
                      <div className="flex flex-wrap gap-1">
                        {cand.windowBytes.map((b, idx) => {
                          const absOff = cand.windowStart + idx;
                          const isCodeByte =
                            absOff >= cand.offset && absOff < cand.offset + codeByteLen;
                          const isSelected =
                            selectedOffset !== null &&
                            absOff >= selectedOffset &&
                            absOff < selectedOffset + patchLength;
                          const hex = b.toString(16).toUpperCase().padStart(2, '0');
                          return (
                            <button
                              key={absOff}
                              type="button"
                              onClick={() => handleSelectOffset(absOff)}
                              title={`Offset ${toHexAddr(absOff)} · 0x${hex} (${b})`}
                              className={`w-8 py-1 rounded border text-center font-mono text-[11px] cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-slate-900 border-slate-900 text-white font-bold'
                                  : isCodeByte
                                    ? 'bg-orange-100 border-orange-300 text-orange-900 font-bold'
                                    : b === 0x00
                                      ? 'bg-slate-50 border-slate-200 text-slate-400 hover:border-orange-400'
                                      : 'bg-white border-slate-200 text-slate-800 hover:border-orange-400 hover:bg-orange-50'
                              }`}
                            >
                              {hex}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex justify-between mt-1.5 text-[10px] font-mono text-slate-400">
                        <span>{toHexAddr(cand.windowStart)}</span>
                        <span>Click any byte to target for patch (orange = code word)</span>
                        <span>{toHexAddr(cand.windowStart + cand.windowBytes.length - 1)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11.5px] text-slate-500">
            Saved locally for this exact binary SHA-256 and verified on export.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[12.5px] font-medium text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSavePatch}
              className="h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-semibold cursor-pointer"
            >
              Set Patch Offset
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
