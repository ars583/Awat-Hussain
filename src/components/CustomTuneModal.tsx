import React, { useEffect, useState } from 'react';
import { Check, Power, X } from 'lucide-react';
import { CUSTOM_TUNE_CARDS, STAGE_SPECS } from '../data/ecuCatalog';
import {
  CustomTuneKey,
  CustomTunesConfig,
  EcuDefinition,
  HardcutMode,
  PopsIntensity,
  StageLevel,
} from '../types/ztune';

import type { CustomTuneCapability } from '../utils/oemTuningPatcher';

interface CustomTuneModalProps {
  tuneKey: CustomTuneKey | null;
  ecu: EcuDefinition;
  currentConfig: CustomTunesConfig;
  capability?: CustomTuneCapability;
  onClose: () => void;
  onApply: (next: CustomTunesConfig, logMessage: string) => void;
}

export const CustomTuneModal: React.FC<CustomTuneModalProps> = ({
  tuneKey,
  ecu,
  currentConfig,
  capability,
  onClose,
  onApply,
}) => {
  const [draft, setDraft] = useState<CustomTunesConfig>(currentConfig);

  useEffect(() => {
    if (tuneKey) {
      setDraft(structuredClone(currentConfig));
    }
  }, [tuneKey, currentConfig]);

  useEffect(() => {
    if (!tuneKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tuneKey, onClose]);

  if (!tuneKey) return null;

  const meta = CUSTOM_TUNE_CARDS.find((c) => c.key === tuneKey)!;

  const handleSave = () => {
    const next = structuredClone(draft);
    let msg = '';

    switch (tuneKey) {
      case 'stage': {
        const level = next.stage.level === 'off' ? 'stage1_plus' : next.stage.level;
        next.stage.enabled = next.stage.level !== 'off';
        if (next.stage.enabled) {
          const spec = STAGE_SPECS.find((s) => s.level === level);
          msg = `${spec?.label ?? 'Stage 1+'} applied`;
        } else {
          msg = 'Stage tune reverted to stock';
        }
        break;
      }
      case 'pops':
        next.pops.enabled = true;
        msg = `Pops start → ${next.pops.startRpm.toLocaleString()} rpm`;
        break;
      case 'hardcut':
        next.hardcut.enabled = true;
        msg = `Hard cut → ${next.hardcut.rpm.toLocaleString()} rpm`;
        break;
      case 'rpm':
        next.rpm.enabled = true;
        msg = `RPM limit → ${next.rpm.limit.toLocaleString()}`;
        break;
      case 'speed':
        next.speed.enabled = true;
        msg = next.speed.unlimited
          ? 'Speed limit → OFF (unlimited)'
          : `Speed limit → ${next.speed.limitKmh} km/h`;
        break;
      case 'idle':
        next.idle.enabled = true;
        msg = `Idle target → ${next.idle.warmRpm} rpm`;
        break;
      case 'fan':
        next.fan.enabled = true;
        msg = `Fan on at ${next.fan.onTempC.toFixed(1)} °C`;
        break;
    }

    onApply(next, msg);
    onClose();
  };

  const handleDisable = () => {
    const next = structuredClone(currentConfig);
    let msg = '';
    switch (tuneKey) {
      case 'stage':
        next.stage = { enabled: false, level: 'off' };
        msg = 'Stage tune disabled';
        break;
      case 'pops':
        next.pops.enabled = false;
        msg = 'Pops & Bangs disabled';
        break;
      case 'hardcut':
        next.hardcut.enabled = false;
        msg = 'Hard cut disabled';
        break;
      case 'rpm':
        next.rpm.enabled = false;
        msg = 'RPM limit reset to stock';
        break;
      case 'speed':
        next.speed.enabled = false;
        msg = 'Speed limit reset to stock';
        break;
      case 'idle':
        next.idle.enabled = false;
        msg = 'Idle RPM reset to stock';
        break;
      case 'fan':
        next.fan.enabled = false;
        msg = 'Cooling fan reset to stock';
        break;
    }
    onApply(next, msg);
    onClose();
  };

  const isCurrentlyActive = currentConfig[tuneKey].enabled;
  const selectedStageSpec =
    STAGE_SPECS.find((s) => s.level === draft.stage.level) ?? STAGE_SPECS[2];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Configure ${meta.title}`}
    >
      <div className="w-full max-w-[490px] rounded-2xl bg-[#111215] border border-white/10 text-white shadow-2xl overflow-hidden">
        {/* Banner Header */}
        <div className="relative h-32 w-full overflow-hidden bg-black">
          <img
            src={meta.imageUrl}
            alt={meta.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover opacity-70 scale-105"
          />
          <div className="absolute inset-0 bg-linear-to-t from-[#111215] via-[#111215]/50 to-black/30" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-black/60 hover:bg-black/85 border border-white/15 flex items-center justify-center text-white/80 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="absolute bottom-3.5 left-5 right-5 flex items-end justify-between">
            <div>
              <div className="text-[11px] font-mono text-[#FB923C] tabular-nums">
                {ecu.headerTitle} · Offset{' '}
                {capability?.source === 'binary_verified' && capability.firstOffsetHex
                  ? `${capability.firstOffsetHex}${
                      capability.matchCount > 1 ? ` · ${capability.matchCount} tables` : ''
                    }`
                  : meta.patchOffsetHex}
              </div>
              <h3 className="text-[21px] font-extrabold tracking-tight leading-tight">
                {meta.title} calibration
              </h3>
            </div>
            <div className="text-right text-[11.5px] text-neutral-300 font-mono tabular-nums">
              {tuneKey === 'stage'
                ? `${selectedStageSpec.cost} tokens`
                : `${meta.tokenCost} tokens`}
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5">
          <p className="text-[13px] text-neutral-400 leading-relaxed">
            {meta.description}
          </p>

          {tuneKey === 'stage' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {STAGE_SPECS.filter((s) => s.level !== 'off').map((spec) => {
                  const selected =
                    (draft.stage.level === 'off' ? 'stage1_plus' : draft.stage.level) ===
                    spec.level;
                  return (
                    <button
                      key={spec.level}
                      type="button"
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          stage: { enabled: true, level: spec.level as StageLevel },
                        }))
                      }
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        selected
                          ? 'bg-[#F97316]/15 border-[#F97316] text-white'
                          : 'bg-white/[0.03] border-white/10 text-neutral-300 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-bold">{spec.label}</span>
                        {selected && <Check className="w-3.5 h-3.5 text-[#F97316]" />}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-[#34D399] mt-1">
                        +{spec.gainHp} HP · +{spec.gainNm} Nm
                      </div>
                      <div className="text-[10px] text-neutral-400 mt-0.5 truncate">
                        {spec.cost} tokens
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-xl bg-white/[0.03] border border-white/8 p-3.5">
                <div>
                  <div className="text-[11px] text-neutral-400">Projected Output</div>
                  <div className="text-[18px] font-extrabold font-mono tabular-nums mt-0.5 text-white">
                    {ecu.stockHp +
                      (draft.stage.level === 'off'
                        ? STAGE_SPECS[2].gainHp
                        : selectedStageSpec.gainHp)}{' '}
                    <span className="text-[12px] font-medium text-neutral-400">HP</span>
                  </div>
                  <div className="text-[11px] text-neutral-500 font-mono tabular-nums">
                    Stock {ecu.stockHp} HP
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-neutral-400">Projected Torque</div>
                  <div className="text-[18px] font-extrabold font-mono tabular-nums mt-0.5 text-white">
                    {ecu.stockNm +
                      (draft.stage.level === 'off'
                        ? STAGE_SPECS[2].gainNm
                        : selectedStageSpec.gainNm)}{' '}
                    <span className="text-[12px] font-medium text-neutral-400">Nm</span>
                  </div>
                  <div className="text-[11px] text-neutral-500 font-mono tabular-nums">
                    Stock {ecu.stockNm} Nm
                  </div>
                </div>
              </div>
            </div>
          )}

          {tuneKey === 'pops' && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between text-[13px] mb-2">
                  <span className="text-neutral-300 font-medium">Activation RPM</span>
                  <span className="font-mono font-bold text-[#FB923C] tabular-nums">
                    {draft.pops.startRpm.toLocaleString()} rpm
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Pops and bangs activation RPM"
                  min={1800}
                  max={5500}
                  step={100}
                  value={draft.pops.startRpm}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      pops: { ...d.pops, startRpm: Number(e.target.value) },
                    }))
                  }
                  className="w-full accent-[#F97316] cursor-pointer"
                />
                <div className="flex justify-between text-[10.5px] font-mono text-neutral-500 mt-1">
                  <span>1,800 rpm</span>
                  <span>2,800 rec.</span>
                  <span>5,500 rpm</span>
                </div>
              </div>

              <div>
                <div className="text-[13px] text-neutral-300 font-medium mb-2">
                  Crackle Intensity
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['mild', 'sport', 'aggressive'] as PopsIntensity[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() =>
                        setDraft((d) => ({ ...d, pops: { ...d.pops, intensity: mode } }))
                      }
                      className={`py-2 px-3 rounded-lg text-[12px] font-semibold capitalize border transition-colors cursor-pointer ${
                        draft.pops.intensity === mode
                          ? 'bg-[#F97316]/15 border-[#F97316] text-white'
                          : 'bg-white/[0.03] border-white/10 text-neutral-400 hover:text-white'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tuneKey === 'hardcut' && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between text-[13px] mb-2">
                  <span className="text-neutral-300 font-medium">Hard Cut Threshold</span>
                  <span className="font-mono font-bold text-[#FB923C] tabular-nums">
                    {draft.hardcut.rpm.toLocaleString()} rpm
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Hard cut RPM threshold"
                  min={3200}
                  max={7800}
                  step={100}
                  value={draft.hardcut.rpm}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      hardcut: { ...d.hardcut, rpm: Number(e.target.value) },
                    }))
                  }
                  className="w-full accent-[#F97316] cursor-pointer"
                />
                <div className="flex justify-between text-[10.5px] font-mono text-neutral-500 mt-1">
                  <span>3,200 rpm</span>
                  <span>4,500 rec.</span>
                  <span>7,800 rpm</span>
                </div>
              </div>

              <div>
                <div className="text-[13px] text-neutral-300 font-medium mb-2">
                  Cut Strategy
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['fuel', 'ignition', 'popcorn'] as HardcutMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() =>
                        setDraft((d) => ({ ...d, hardcut: { ...d.hardcut, mode } }))
                      }
                      className={`py-2 px-3 rounded-lg text-[12px] font-semibold capitalize border transition-colors cursor-pointer ${
                        draft.hardcut.mode === mode
                          ? 'bg-[#F97316]/15 border-[#F97316] text-white'
                          : 'bg-white/[0.03] border-white/10 text-neutral-400 hover:text-white'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tuneKey === 'rpm' && (
            <div>
              <div className="flex items-center justify-between text-[13px] mb-2">
                <span className="text-neutral-300 font-medium">Maximum Engine Speed</span>
                <span className="font-mono font-bold text-[#FB923C] tabular-nums">
                  {draft.rpm.limit.toLocaleString()} rpm
                </span>
              </div>
              <input
                type="range"
                aria-label="Maximum engine speed RPM limit"
                min={ecu.fuelType === 'DIESEL' ? 4500 : 5800}
                max={ecu.fuelType === 'DIESEL' ? 6000 : 8500}
                step={50}
                value={draft.rpm.limit}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    rpm: { ...d.rpm, limit: Number(e.target.value) },
                  }))
                }
                className="w-full accent-[#F97316] cursor-pointer"
              />
              <div className="flex justify-between text-[10.5px] font-mono text-neutral-500 mt-1">
                <span>{ecu.fuelType === 'DIESEL' ? '4,500' : '5,800'} rpm</span>
                <span>6,800 rec.</span>
                <span>{ecu.fuelType === 'DIESEL' ? '6,000' : '8,500'} rpm</span>
              </div>
            </div>
          )}

          {tuneKey === 'speed' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl bg-white/[0.03] border border-white/10 px-3.5 py-2.5">
                <span className="text-[13px] font-medium text-neutral-200">
                  Remove VMAX completely (Unlimited)
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.speed.unlimited}
                  aria-label="Remove VMAX completely"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      speed: { ...d.speed, unlimited: !d.speed.unlimited },
                    }))
                  }
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer ${
                    draft.speed.unlimited ? 'bg-[#22C55E]' : 'bg-neutral-700'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      draft.speed.unlimited ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className={draft.speed.unlimited ? 'opacity-40 pointer-events-none' : ''}>
                <div className="flex items-center justify-between text-[13px] mb-2">
                  <span className="text-neutral-300 font-medium">Speed Limiter Ceiling</span>
                  <span className="font-mono font-bold text-[#FB923C] tabular-nums">
                    {draft.speed.limitKmh} km/h
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Speed limiter ceiling in km/h"
                  min={140}
                  max={340}
                  step={5}
                  value={draft.speed.limitKmh}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      speed: { ...d.speed, limitKmh: Number(e.target.value) },
                    }))
                  }
                  className="w-full accent-[#F97316] cursor-pointer"
                />
                <div className="flex justify-between text-[10.5px] font-mono text-neutral-500 mt-1">
                  <span>140 km/h</span>
                  <span>250 km/h</span>
                  <span>340 km/h</span>
                </div>
              </div>
            </div>
          )}

          {tuneKey === 'idle' && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between text-[13px] mb-2">
                  <span className="text-neutral-300 font-medium">Warm Engine Idle</span>
                  <span className="font-mono font-bold text-[#FB923C] tabular-nums">
                    {draft.idle.warmRpm} rpm
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Warm engine idle RPM"
                  min={600}
                  max={1400}
                  step={10}
                  value={draft.idle.warmRpm}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      idle: { ...d.idle, warmRpm: Number(e.target.value) },
                    }))
                  }
                  className="w-full accent-[#F97316] cursor-pointer"
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-[13px] mb-2">
                  <span className="text-neutral-300 font-medium">Cold Start Idle</span>
                  <span className="font-mono font-bold text-neutral-200 tabular-nums">
                    {draft.idle.coldRpm} rpm
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Cold start idle RPM"
                  min={800}
                  max={1900}
                  step={20}
                  value={draft.idle.coldRpm}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      idle: { ...d.idle, coldRpm: Number(e.target.value) },
                    }))
                  }
                  className="w-full accent-[#F97316] cursor-pointer"
                />
              </div>
            </div>
          )}

          {tuneKey === 'fan' && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between text-[13px] mb-2">
                  <span className="text-neutral-300 font-medium">Stage 1 Fan On Temp</span>
                  <span className="font-mono font-bold text-[#FB923C] tabular-nums">
                    {draft.fan.onTempC.toFixed(1)} °C
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Stage 1 cooling fan activation temperature"
                  min={80}
                  max={106}
                  step={0.5}
                  value={draft.fan.onTempC}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setDraft((d) => ({
                      ...d,
                      fan: {
                        ...d.fan,
                        onTempC: val,
                        highTempC: Math.max(d.fan.highTempC, val + 4),
                      },
                    }));
                  }}
                  className="w-full accent-[#F97316] cursor-pointer"
                />
                <div className="flex justify-between text-[10.5px] font-mono text-neutral-500 mt-1">
                  <span>80.0 °C</span>
                  <span>96.0 °C rec.</span>
                  <span>106.0 °C</span>
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between text-[13px] mb-2">
                  <span className="text-neutral-300 font-medium">Stage 2 High-Speed Temp</span>
                  <span className="font-mono font-bold text-neutral-200 tabular-nums">
                    {draft.fan.highTempC.toFixed(1)} °C
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Stage 2 high-speed cooling fan temperature"
                  min={86}
                  max={114}
                  step={0.5}
                  value={draft.fan.highTempC}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      fan: { ...d.fan, highTempC: Number(e.target.value) },
                    }))
                  }
                  className="w-full accent-[#F97316] cursor-pointer"
                />
              </div>
            </div>
          )}

          <div className="text-[11px] text-amber-400/90 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
            Applying this modification modifies Block {meta.blockIndex + 1} and requires checksum correction before saving.
          </div>

          {/* Footer buttons */}
          <div className="flex items-center justify-between gap-3 pt-1">
            {isCurrentlyActive ? (
              <button
                type="button"
                onClick={handleDisable}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-[12.5px] font-semibold transition-colors cursor-pointer"
              >
                <Power className="w-3.5 h-3.5" />
                Remove tune
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/10 text-neutral-300 text-[12.5px] font-semibold transition-colors cursor-pointer"
              >
                Cancel
              </button>
            )}

            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[13px] font-bold transition-colors cursor-pointer shadow-lg shadow-orange-600/20"
            >
              <Check className="w-4 h-4" />
              {isCurrentlyActive ? 'Update calibration' : `Apply ${meta.title}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
