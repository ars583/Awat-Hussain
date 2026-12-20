import React, { useMemo, useState } from 'react';
import {
  Ban,
  Check,
  CheckSquare,
  CloudFog,
  Crosshair,
  Droplet,
  Filter,
  Flag,
  Flame,
  Gauge,
  KeyRound,
  Lock,
  Power,
  RefreshCcw,
  SlidersHorizontal,
  Snowflake,
  Target,
  Thermometer,
  Timer,
  Wind,
  Zap,
} from 'lucide-react';
import { CUSTOM_TUNE_CARDS, SOLUTIONS_CATALOG, STAGE_SPECS } from '../../data/ecuCatalog';
import {
  CustomTuneKey,
  CustomTunesConfig,
  EcuDefinition,
  PlanTier,
  SolutionId,
} from '../../types/ztune';
import { isSolutionLocked } from '../../utils/checksumEngine';
import type { CustomTuneCapability } from '../../utils/oemTuningPatcher';
import type { SolutionCapability } from '../../utils/solutionCapabilities';

interface TuningPanelProps {
  ecu: EcuDefinition;
  plan: PlanTier;
  activeSolutions: SolutionId[];
  customTunes: CustomTunesConfig;
  customTuneCapabilities?: Record<CustomTuneKey, CustomTuneCapability>;
  solutionCapabilities?: Record<SolutionId, SolutionCapability>;
  onToggleSolution: (id: SolutionId) => void;
  onLockedSolutionClick: (label: string, reason?: string) => void;
  onEditCustomTune: (key: CustomTuneKey) => void;
}

function SolutionIcon({ id }: { id: SolutionId }) {
  const cls = 'w-4 h-4';
  switch (id) {
    case 'immo':
      return <KeyRound className={cls} />;
    case 'dpf':
      return <Filter className={cls} />;
    case 'egr':
      return <RefreshCcw className={cls} />;
    case 'adblue':
      return <Droplet className={cls} />;
    case 'nox':
      return <CloudFog className={cls} />;
    case 'lambda':
      return <Target className={cls} />;
    case 'cat':
      return <Zap className={cls} />;
    case 'evap':
      return <Wind className={cls} />;
    case 'flaps':
      return <SlidersHorizontal className={cls} />;
    case 'tva':
      return <Ban className={cls} />;
    case 'maf':
      return <Wind className={cls} />;
    case 'torque':
      return <Crosshair className={cls} />;
    case 'start_stop':
      return <Power className={cls} />;
    case 'readiness':
      return <CheckSquare className={cls} />;
    case 'cold_start':
      return <Snowflake className={cls} />;
    case 'hot_start':
      return <Flame className={cls} />;
    case 'launch':
      return <Flag className={cls} />;
    case 'unlock':
      return <Lock className={cls} />;
  }
}

function TuneIcon({ tuneKey }: { tuneKey: CustomTuneKey }) {
  const cls = 'w-4 h-4';
  switch (tuneKey) {
    case 'stage':
      return <Gauge className={cls} />;
    case 'pops':
      return <Flame className={cls} />;
    case 'hardcut':
      return <Zap className={cls} />;
    case 'rpm':
      return <Timer className={cls} />;
    case 'speed':
      return <Flag className={cls} />;
    case 'idle':
      return <SlidersHorizontal className={cls} />;
    case 'fan':
      return <Thermometer className={cls} />;
  }
}

function getTuneValueLabel(key: CustomTuneKey, cfg: CustomTunesConfig): { active: boolean; text: string } {
  switch (key) {
    case 'stage': {
      if (!cfg.stage.enabled || cfg.stage.level === 'off') return { active: false, text: 'Stock' };
      const spec = STAGE_SPECS.find((s) => s.level === cfg.stage.level);
      return { active: true, text: `${spec?.label ?? 'Stage'} (+${spec?.gainHp ?? 0} HP)` };
    }
    case 'pops':
      return cfg.pops.enabled
        ? { active: true, text: `${cfg.pops.startRpm.toLocaleString()} rpm · ${cfg.pops.intensity}` }
        : { active: false, text: 'Stock' };
    case 'hardcut':
      return cfg.hardcut.enabled
        ? { active: true, text: `${cfg.hardcut.rpm.toLocaleString()} rpm · ${cfg.hardcut.mode}` }
        : { active: false, text: 'Stock' };
    case 'rpm':
      return cfg.rpm.enabled
        ? { active: true, text: `${cfg.rpm.limit.toLocaleString()} rpm` }
        : { active: false, text: 'Stock' };
    case 'speed':
      return cfg.speed.enabled
        ? { active: true, text: cfg.speed.unlimited ? 'VMAX Off' : `${cfg.speed.limitKmh} km/h` }
        : { active: false, text: 'Stock' };
    case 'idle':
      return cfg.idle.enabled
        ? { active: true, text: `${cfg.idle.warmRpm} / ${cfg.idle.coldRpm} rpm` }
        : { active: false, text: 'Stock' };
    case 'fan':
      return cfg.fan.enabled
        ? { active: true, text: `${cfg.fan.onTempC.toFixed(0)} / ${cfg.fan.highTempC.toFixed(0)} °C` }
        : { active: false, text: 'Stock' };
  }
}

interface SolutionCardProps {
  sol: (typeof SOLUTIONS_CATALOG)[number];
  isLocked: boolean;
  lockReason?: string;
  isOn: boolean;
  detectedDtcCount?: number | null;
  onToggle: (id: SolutionId) => void;
  onLockedClick: (label: string, reason?: string) => void;
}

const SolutionCard: React.FC<SolutionCardProps> = React.memo(({
  sol,
  isLocked,
  lockReason,
  isOn,
  detectedDtcCount,
  onToggle,
  onLockedClick,
}) => {
  if (isLocked) {
    return (
      <button
        type="button"
        onClick={() => onLockedClick(sol.label, lockReason)}
        title={`${sol.label}: ${lockReason ?? ''}`}
        className="flex flex-col justify-between text-left rounded-lg border border-slate-200 bg-slate-50 p-3.5 min-h-[124px] text-slate-400 cursor-not-allowed"
      >
        <div className="flex items-center justify-between w-full">
          <SolutionIcon id={sol.id} />
          <Lock className="w-3.5 h-3.5 shrink-0" />
        </div>
        <div className="mt-4">
          <div className="text-[13px] font-semibold text-slate-500 leading-tight">
            {sol.label}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 line-clamp-2 leading-tight">
            {lockReason}
          </div>
        </div>
      </button>
    );
  }

  const countLabel =
    sol.dtcCount === 0
      ? 'No linked DTCs'
      : typeof detectedDtcCount === 'number'
        ? isOn
          ? `−${detectedDtcCount} DTCs found`
          : `${detectedDtcCount} / ${sol.dtcCount} DTCs`
        : isOn
          ? `−${sol.dtcCount} DTCs`
          : `${sol.dtcCount} DTCs`;

  return (
    <button
      type="button"
      onClick={() => onToggle(sol.id)}
      aria-pressed={isOn}
      title={sol.description}
      className={`flex flex-col justify-between text-left rounded-lg border p-3.5 min-h-[124px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
        isOn
          ? 'bg-emerald-700 border-emerald-700 text-white hover:bg-emerald-800'
          : 'bg-white border-slate-200 text-slate-900 hover:border-slate-300 hover:bg-slate-50'
      }`}
    >
      <div className="flex items-center justify-between w-full">
        <span className={isOn ? 'text-emerald-100' : 'text-slate-500'}>
          <SolutionIcon id={sol.id} />
        </span>
        <span
          className={`inline-flex items-center gap-1 text-[11px] font-semibold font-mono ${
            isOn ? 'text-white' : 'text-slate-400'
          }`}
        >
          {isOn ? (
            <>
              <Check className="w-3.5 h-3.5 stroke-[2.6]" />
              ON
            </>
          ) : (
            'OFF'
          )}
        </span>
      </div>

      <div className="mt-4">
        <div className={`text-[13.5px] font-semibold leading-tight ${isOn ? 'text-white' : 'text-slate-900'}`}>
          {sol.label}
        </div>
        <div
          className={`text-[11px] font-mono tabular-nums mt-1 ${
            isOn ? 'text-emerald-100' : 'text-slate-500'
          }`}
        >
          {countLabel}
        </div>
      </div>
    </button>
  );
});

interface CustomTuneCardProps {
  card: (typeof CUSTOM_TUNE_CARDS)[number];
  active: boolean;
  text: string;
  disabled: boolean;
  lockReason?: string;
  capability?: CustomTuneCapability;
  onEdit: (key: CustomTuneKey) => void;
  onLockedClick: (label: string, reason?: string) => void;
}

const CustomTuneCard: React.FC<CustomTuneCardProps> = React.memo(({
  card,
  active,
  text,
  disabled,
  lockReason,
  capability,
  onEdit,
  onLockedClick,
}) => {
  const isLocked = disabled && !active;
  const subText = isLocked
    ? lockReason ?? 'Not in this file'
    : capability?.source === 'binary_verified' && capability.firstOffsetHex
      ? active
        ? `${text} · ${capability.matchCount > 1 ? `${capability.matchCount} maps` : capability.firstOffsetHex}`
        : `Stock · ${capability.firstOffsetHex}`
      : text;

  if (isLocked) {
    return (
      <button
        type="button"
        onClick={() => onLockedClick(card.title, lockReason ?? 'Not available in this file')}
        title={`${card.title}: ${lockReason ?? 'Not available in this file'}`}
        className="flex flex-col justify-between text-left rounded-lg border border-slate-200 bg-slate-50 p-3.5 min-h-[104px] text-slate-400 cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
      >
        <div className="flex items-center justify-between w-full">
          <span className="text-slate-400">
            <TuneIcon tuneKey={card.key} />
          </span>
          <Lock className="w-3.5 h-3.5 shrink-0 text-slate-400" />
        </div>
        <div className="mt-4">
          <div className="text-[13px] font-semibold text-slate-500 leading-tight">
            {card.title}
          </div>
          <div className="text-[11px] font-mono tabular-nums mt-0.5 truncate text-slate-400">
            {subText}
          </div>
        </div>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onEdit(card.key)}
      title={
        capability?.source === 'binary_verified' && capability.firstOffsetHex
          ? `${card.description} (${capability.matchCount} detected at ${capability.firstOffsetHex})`
          : card.description
      }
      className={`flex flex-col justify-between text-left rounded-lg border p-3.5 min-h-[104px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
        active
          ? 'bg-orange-50/70 border-orange-300 text-slate-900 hover:bg-orange-50 cursor-pointer'
          : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 hover:bg-slate-50 cursor-pointer'
      }`}
    >
      <div className="flex items-center justify-between w-full">
        <span className={active ? 'text-orange-600' : 'text-slate-500'}>
          <TuneIcon tuneKey={card.key} />
        </span>
        <span
          className={`text-[11px] font-medium ${
            active ? 'text-orange-700' : 'text-slate-400'
          }`}
        >
          {active ? 'Active' : 'Edit'}
        </span>
      </div>
      <div className="mt-4">
        <div className="text-[13px] font-semibold text-slate-900 leading-tight">
          {card.title}
        </div>
        <div
          className={`text-[11px] font-mono tabular-nums mt-0.5 truncate ${
            active ? 'text-orange-800' : 'text-slate-500'
          }`}
        >
          {subText}
        </div>
      </div>
    </button>
  );
});

export const TuningPanel: React.FC<TuningPanelProps> = React.memo(({
  ecu,
  plan,
  activeSolutions,
  customTunes,
  customTuneCapabilities,
  solutionCapabilities,
  onToggleSolution,
  onLockedSolutionClick,
  onEditCustomTune,
}) => {
  const [filter, setFilter] = useState<'all' | 'active' | 'available'>('all');
  const [tuneFilter, setTuneFilter] = useState<'all' | 'available'>('all');
  const isUnknown = ecu.id === 'UNKNOWN_ECU';

  const tuneAvailableCount = useMemo(() => {
    if (isUnknown) return 0;
    if (!customTuneCapabilities) return CUSTOM_TUNE_CARDS.length;
    return CUSTOM_TUNE_CARDS.filter((c) => customTuneCapabilities[c.key]?.supported !== false).length;
  }, [isUnknown, customTuneCapabilities]);

  const visibleTuneCards = useMemo(() => {
    if (tuneFilter === 'all') return CUSTOM_TUNE_CARDS;
    return CUSTOM_TUNE_CARDS.filter((c) => {
      const cap = customTuneCapabilities?.[c.key];
      const active = getTuneValueLabel(c.key, customTunes).active;
      if (isUnknown) return active;
      return cap ? cap.supported || active : true;
    });
  }, [tuneFilter, customTuneCapabilities, customTunes, isUnknown]);

  const activeSet = useMemo(() => new Set(activeSolutions), [activeSolutions]);

  // Compute lock status strictly when ECU, plan, active set, or scanned capabilities change
  const lockedMap = useMemo(() => {
    const map = new Map<SolutionId, { locked: boolean; reason?: string }>();
    for (const sol of SOLUTIONS_CATALOG) {
      const baseLock = isSolutionLocked(sol, ecu, plan);
      if (baseLock.locked) {
        map.set(sol.id, baseLock);
        continue;
      }
      const cap = solutionCapabilities?.[sol.id];
      if (cap && !cap.supported && !activeSet.has(sol.id)) {
        map.set(sol.id, { locked: true, reason: cap.reason ?? 'Not fitted on this ECU' });
      } else {
        map.set(sol.id, { locked: false });
      }
    }
    return map;
  }, [ecu, plan, solutionCapabilities, activeSet]);

  const counts = useMemo(() => {
    let active = 0;
    let locked = 0;
    for (const sol of SOLUTIONS_CATALOG) {
      if (lockedMap.get(sol.id)?.locked) locked++;
      else if (activeSet.has(sol.id)) active++;
    }
    return {
      active,
      locked,
      available: SOLUTIONS_CATALOG.length - locked,
    };
  }, [lockedMap, activeSet]);

  const visibleSolutions = useMemo(() => {
    return SOLUTIONS_CATALOG.filter((sol) => {
      const lockInfo = lockedMap.get(sol.id);
      const isOn = !lockInfo?.locked && activeSet.has(sol.id);
      if (filter === 'active') return isOn;
      if (filter === 'available') return !lockInfo?.locked;
      return true;
    });
  }, [lockedMap, activeSet, filter]);

  return (
    <div className="space-y-6">
      {/* Custom Calibration Section (7 modules) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <h2 className="text-[16px] font-semibold text-slate-900">
              Custom Calibration
            </h2>
            <p className="text-[12.5px] text-slate-500 mt-0.5">
              {tuneAvailableCount} of {CUSTOM_TUNE_CARDS.length} available
              {isUnknown
                ? ' · identify ECU to unlock parameters'
                : tuneAvailableCount < CUSTOM_TUNE_CARDS.length
                  ? ' in this ECU file'
                  : ' · select any module to adjust bounded engine parameters.'}
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
            {(
              [
                { id: 'all', label: `All (${CUSTOM_TUNE_CARDS.length})` },
                { id: 'available', label: `Available (${tuneAvailableCount})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTuneFilter(opt.id)}
                className={`px-3 py-1.5 rounded-md text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  tuneFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {visibleTuneCards.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-slate-500 border border-dashed border-slate-200 rounded-lg">
            No custom calibration modules detected in this ECU file.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2.5">
            {visibleTuneCards.map((card) => {
              const state = getTuneValueLabel(card.key, customTunes);
              const cap = customTuneCapabilities?.[card.key];
              const isUnsupported = isUnknown || (cap ? !cap.supported : false);
              const lockReason = isUnknown ? 'ECU not identified' : cap?.reason;
              return (
                <CustomTuneCard
                  key={card.key}
                  card={card}
                  active={state.active}
                  text={state.text}
                  disabled={isUnsupported}
                  lockReason={lockReason}
                  capability={cap}
                  onEdit={onEditCustomTune}
                  onLockedClick={onLockedSolutionClick}
                />
              );
            })}
          </div>
        )}
      </section>

      {/* Solutions Matrix (18 options) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <h2 className="text-[16px] font-semibold text-slate-900">
              Solutions Matrix
            </h2>
            <p className="text-[12.5px] text-slate-500 mt-0.5">
              {counts.active} active · {counts.available} available · {counts.locked} locked for this ECU
            </p>
          </div>

          {/* Segmented filter */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
            {(
              [
                { id: 'all', label: `All (${SOLUTIONS_CATALOG.length})` },
                { id: 'available', label: `Available (${counts.available})` },
                { id: 'active', label: `Active (${counts.active})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`px-3 py-1.5 rounded-md text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  filter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {visibleSolutions.length === 0 ? (
          <div className="py-10 text-center text-[13px] text-slate-500 border border-dashed border-slate-200 rounded-lg">
            No solutions match the selected filter.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-2.5">
            {visibleSolutions.map((sol) => {
              const lockInfo = lockedMap.get(sol.id) ?? { locked: false, reason: '' };
              const isOn = !lockInfo.locked && activeSet.has(sol.id);
              return (
                <SolutionCard
                  key={sol.id}
                  sol={sol}
                  isLocked={lockInfo.locked}
                  lockReason={lockInfo.reason}
                  isOn={isOn}
                  detectedDtcCount={solutionCapabilities?.[sol.id]?.presentDtcCount ?? null}
                  onToggle={onToggleSolution}
                  onLockedClick={onLockedSolutionClick}
                />
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
});
