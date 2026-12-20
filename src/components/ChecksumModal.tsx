import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { ChecksumBlock } from '../types/ztune';
import { playTone } from '../utils/sound';

interface ChecksumModalProps {
  open: boolean;
  ecuId: string;
  blocks: ChecksumBlock[];
  soundEnabled: boolean;
  onComplete: () => void;
}

type StepPhase = 'wait' | 'working' | 'fixed' | 'ok';

export const ChecksumModal: React.FC<ChecksumModalProps> = ({
  open,
  ecuId,
  blocks,
  soundEnabled,
  onComplete,
}) => {
  const [progress, setProgress] = useState(0);
  const [phases, setPhases] = useState<StepPhase[]>([]);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!open) {
      setProgress(0);
      setDone(false);
      setPhases([]);
      return;
    }

    const totalBlocks = blocks.length;
    setPhases(blocks.map(() => 'wait'));
    setProgress(0);
    setDone(false);

    const totalDuration = 550 + totalBlocks * 70;
    const startTime = performance.now();
    let rafId = 0;
    let lastCompletedIndex = -1;
    let finishTimeout: number | undefined;
    let completed = false;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const ratio = Math.min(1, elapsed / totalDuration);
      const eased = 1 - Math.pow(1 - ratio, 1.55);
      const pct = Math.min(100, Math.round(eased * 100));
      setProgress(pct);

      const nextPhases: StepPhase[] = blocks.map((b, i) => {
        const blockStart = (i / totalBlocks) * 0.92;
        const blockEnd = ((i + 1) / totalBlocks) * 0.92;
        const needsFix = b.currentHex !== b.expectedHex;

        if (ratio >= blockEnd) {
          if (i > lastCompletedIndex) {
            lastCompletedIndex = i;
            playTone(soundEnabled, 'tick');
          }
          return needsFix ? 'fixed' : 'ok';
        }
        if (ratio >= blockStart) {
          return 'working';
        }
        return 'wait';
      });
      setPhases(nextPhases);

      if (ratio < 1) {
        rafId = requestAnimationFrame(tick);
      } else if (!completed) {
        completed = true;
        setDone(true);
        playTone(soundEnabled, 'success');
        finishTimeout = window.setTimeout(() => {
          onComplete();
        }, 220);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      if (finishTimeout) window.clearTimeout(finishTimeout);
    };
  }, [open, blocks, soundEnabled, onComplete]);

  if (!open) return null;

  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress / 100);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/62 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Correcting checksum"
    >
      <div className="w-full max-w-[448px] rounded-[22px] bg-[#111214] border border-white/[0.09] shadow-[0_32px_80px_-16px_rgba(0,0,0,0.8)] px-7 py-8 text-white">
        {/* Progress Ring / Done Check */}
        <div className="flex justify-center mb-5">
          {done ? (
            <div className="w-[104px] h-[104px] rounded-full bg-[#22C55E] flex items-center justify-center shadow-[0_0_40px_rgba(34,197,94,0.4)] transition-transform duration-300 scale-100">
              <Check className="w-12 h-12 text-white stroke-[3]" />
            </div>
          ) : (
            <div className="relative w-[104px] h-[104px] flex items-center justify-center">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 104 104">
                <circle
                  cx="52"
                  cy="52"
                  r={radius}
                  stroke="rgba(255,255,255,0.1)"
                  strokeWidth="7"
                  fill="none"
                />
                <circle
                  cx="52"
                  cy="52"
                  r={radius}
                  stroke="#F97316"
                  strokeWidth="7"
                  strokeLinecap="round"
                  fill="none"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                />
              </svg>
              <span className="absolute text-[26px] font-extrabold tabular-nums tracking-tight text-white">
                {progress}%
              </span>
            </div>
          )}
        </div>

        {/* Title & Subtitle */}
        <div className="text-center mb-6">
          <h2 className="text-[20px] font-bold tracking-tight text-white">
            {done ? 'Checksum corrected' : 'Correcting checksum'}
          </h2>
          <p className="text-[12.5px] text-neutral-400 mt-1 tabular-nums">
            {ecuId} · {blocks.length} {blocks.length === 1 ? 'block' : 'blocks'}
          </p>
        </div>

        {/* Live Block Rows */}
        <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
          {blocks.map((block, i) => {
            const phase = phases[i] ?? 'wait';
            const needsFix = block.currentHex !== block.expectedHex;

            return (
              <div
                key={block.id}
                className="flex items-center justify-between px-2 py-1.5 rounded-xl text-[12.5px]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {/* Status Indicator */}
                  {phase === 'fixed' || phase === 'ok' ? (
                    <div className="w-5 h-5 rounded-full bg-[#22C55E] flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3 text-white stroke-[3]" />
                    </div>
                  ) : phase === 'working' ? (
                    <div className="w-5 h-5 rounded-full border-2 border-[#F97316]/25 border-t-[#F97316] animate-spin shrink-0" />
                  ) : (
                    <div className="w-5 h-5 rounded-full border border-neutral-600 shrink-0" />
                  )}

                  <span className="font-semibold text-white whitespace-nowrap">
                    {block.label}
                  </span>

                  <span className="font-mono tabular-nums text-[11.5px] truncate">
                    {needsFix ? (
                      <>
                        <span className="line-through text-neutral-500">
                          {block.currentHex}
                        </span>
                        <span className="text-neutral-500 mx-1.5">→</span>
                        <span
                          className={
                            phase === 'fixed'
                              ? 'text-[#34D399] font-semibold'
                              : 'text-neutral-400'
                          }
                        >
                          {block.expectedHex}
                        </span>
                      </>
                    ) : (
                      <span className="text-neutral-400">
                        {block.currentHex}{' '}
                        <span className="text-neutral-500">· unchanged</span>
                      </span>
                    )}
                  </span>
                </div>

                {/* Right Label */}
                <span
                  className={`text-[10.5px] font-bold tracking-[0.06em] shrink-0 font-mono ${
                    phase === 'fixed'
                      ? 'text-[#34D399]'
                      : phase === 'ok'
                        ? 'text-[#22C55E]'
                        : phase === 'working'
                          ? 'text-[#F97316]'
                          : 'text-neutral-500'
                  }`}
                >
                  {phase === 'fixed'
                    ? 'FIXED'
                    : phase === 'ok'
                      ? 'OK'
                      : phase === 'working'
                        ? '...'
                        : 'WAIT'}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
