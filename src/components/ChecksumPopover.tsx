import React, { useEffect, useRef } from 'react';
import { AlertCircle, CheckCircle2, FileSearch, RefreshCw, ShieldAlert, Wrench } from 'lucide-react';
import { ChecksumSafetyStatus, UNSUPPORTED_CHECKSUM_BLOCK_MSG } from '../engines';
import { ChecksumBlock, ChecksumStatus } from '../types/ztune';

interface ChecksumPopoverProps {
  open: boolean;
  onClose: () => void;
  ecuId: string;
  status: ChecksumStatus;
  checksumSafetyStatus?: ChecksumSafetyStatus;
  provisionalSupported?: boolean;
  canEnableProvisional?: boolean;
  onToggleProvisional?: (enabled: boolean) => void;
  algorithmLabel?: string;
  blocks: ChecksumBlock[];
  onReverify: () => void;
  onStartFix: () => void;
  onOpenRomTool?: () => void;
  needsRomRegionLock?: boolean;
  romToolLabel?: string;
}

export const ChecksumPopover: React.FC<ChecksumPopoverProps> = ({
  open,
  onClose,
  ecuId,
  status,
  checksumSafetyStatus,
  provisionalSupported = false,
  canEnableProvisional = false,
  onToggleProvisional,
  algorithmLabel,
  blocks,
  onReverify,
  onStartFix,
  onOpenRomTool,
  needsRomRegionLock = false,
  romToolLabel,
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const validCount = blocks.filter((b) => b.currentHex === b.expectedHex).length;
  const isProvisional = Boolean(provisionalSupported);
  const isUnsupported = checksumSafetyStatus === 'CHECKSUM UNSUPPORTED' && !isProvisional;
  const isCorrect = !isUnsupported && !isProvisional && status === 'correct';

  return (
    <div
      ref={ref}
      className="absolute right-0 top-[calc(100%+10px)] z-40 w-[320px] sm:w-[344px] rounded-2xl bg-white border border-neutral-200/90 shadow-[0_20px_50px_-12px_rgba(15,23,42,0.22)] p-4 text-left animate-[fadeIn_140ms_ease-out]"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 mb-3.5">
        <div className="flex items-center gap-2.5">
          {isCorrect ? (
            <div className="w-8 h-8 rounded-full bg-[#16A34A] text-white flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
          ) : isProvisional ? (
            <div className="w-8 h-8 rounded-full bg-[#D97706] text-white flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
          ) : (
            <div className="w-8 h-8 rounded-full bg-[#DC2626] text-white flex items-center justify-center shrink-0">
              <AlertCircle className="w-5 h-5" />
            </div>
          )}
          <div>
            <div className="text-[14px] font-bold text-[#0F1115] leading-tight">
              {isProvisional
                ? 'PROFESSIONAL · EXT CS'
                : isUnsupported
                  ? 'CHECKSUM UNSUPPORTED'
                  : isCorrect
                    ? 'CHECKSUM VALID'
                    : 'CHECKSUM INVALID'}
            </div>
            <div className="text-[11.5px] text-neutral-500 mt-0.5 tabular-nums">
              {isProvisional
                ? `${ecuId} · external flasher handles CS`
                : `${ecuId} · ${validCount} of ${blocks.length} blocks verified`}
            </div>
            {algorithmLabel && (
              <div className="text-[10.5px] font-mono text-neutral-500 mt-0.5 truncate max-w-[215px]">
                {algorithmLabel}
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onReverify}
          title="Re-verify flash blocks"
          className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 transition-colors cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Blocks List */}
      <div className="space-y-1.5">
        {blocks.map((block) => {
          const ok = block.currentHex === block.expectedHex;
          return (
            <div
              key={block.id}
              className={`flex items-center justify-between px-3 py-2.5 rounded-xl border text-[12px] transition-colors ${
                ok
                  ? 'bg-[#F3FAF6] border-[#E0F2E9]'
                  : isProvisional
                    ? 'bg-amber-50 border-amber-200'
                    : 'bg-[#FEF2F2] border-[#FECACA]'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="font-semibold text-[#111827] whitespace-nowrap">
                  {block.label}
                </span>
                {ok ? (
                  <span className="font-mono tabular-nums text-neutral-500 text-[11.5px]">
                    {block.currentHex}
                  </span>
                ) : (
                  <span className="font-mono tabular-nums text-[11px] truncate">
                    <span className="line-through text-neutral-400">
                      {block.currentHex}
                    </span>{' '}
                    <span className={`${isProvisional ? 'text-amber-700' : 'text-[#DC2626]'} font-semibold`}>
                      → {block.expectedHex}
                    </span>
                  </span>
                )}
              </div>
              <span
                className={`text-[11px] font-bold tracking-wide shrink-0 ${
                  ok ? 'text-[#16A34A]' : isProvisional ? 'text-amber-700' : 'text-[#DC2626]'
                }`}
              >
                {ok ? 'OK' : isProvisional ? 'EXT' : 'BAD'}
              </span>
            </div>
          );
        })}
      </div>

      {isProvisional && (
        <div className="mt-3 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 space-y-2 text-[11px] text-amber-950 leading-snug">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              <strong>Professional Ext CS Active:</strong> Native checksum bytes remain untouched; let your external flasher (KESS3 / Flex / Autotuner / PCMFlash / K-TAG) compute CVN on write.
            </span>
          </div>
          {onToggleProvisional && (
            <button
              type="button"
              onClick={() => onToggleProvisional(false)}
              className="w-full py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100/70 text-[11px] font-bold text-amber-900 cursor-pointer transition-colors"
            >
              Revert to Strict Checksum Block
            </button>
          )}
        </div>
      )}

      {isUnsupported && (
        <div className="mt-3 rounded-xl bg-red-50 border border-red-200 px-3 py-2.5 space-y-2 text-[11px] text-red-900 leading-snug">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span className="font-mono font-bold">{UNSUPPORTED_CHECKSUM_BLOCK_MSG}</span>
          </div>
          {canEnableProvisional && onToggleProvisional && (
            <button
              type="button"
              onClick={() => onToggleProvisional(true)}
              className="w-full py-1.5 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white text-[11.5px] font-bold cursor-pointer transition-colors"
            >
              Enable Professional Mode (External Flasher)
            </button>
          )}
        </div>
      )}

      {!isCorrect && !isUnsupported && !isProvisional && (
        <button
          type="button"
          onClick={() => {
            onClose();
            onStartFix();
          }}
          className="mt-3.5 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[12.5px] font-bold transition-colors cursor-pointer shadow-sm"
        >
          <Wrench className="w-3.5 h-3.5" />
          Fix checksum now
        </button>
      )}

      {needsRomRegionLock && (
        <div className="mt-3 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-900 leading-snug">
          <strong>32-bit checksum offsets not auto-matched yet</strong> (common on modified
          Hitachi SH705x/SH725x/RH850 or Toyota Denso NEC/RH850 dumps). Open the tool below and
          load your original stock <code>.bin</code> or scan for checksum regions.
        </div>
      )}

      {onOpenRomTool && (
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenRomTool();
          }}
          className={`mt-2 w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-[12px] font-semibold transition-colors cursor-pointer ${
            needsRomRegionLock
              ? 'bg-[#0B0B0D] hover:bg-[#1F232B] text-white'
              : 'bg-neutral-100 hover:bg-neutral-200 text-[#0F1115]'
          }`}
        >
          <FileSearch className="w-3.5 h-3.5 text-[#F97316]" />
          {romToolLabel ?? '32-Bit SuperH / NEC / RH850 Checksum Tool'}
        </button>
      )}
    </div>
  );
};
