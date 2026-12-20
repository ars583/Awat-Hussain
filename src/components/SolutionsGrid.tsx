import React from 'react';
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
  KeyRound,
  Lock,
  Power,
  RefreshCcw,
  SlidersHorizontal,
  Snowflake,
  Target,
  Wind,
  Zap,
} from 'lucide-react';
import { SOLUTIONS_CATALOG } from '../data/ecuCatalog';
import { EcuDefinition, PlanTier, SolutionId } from '../types/ztune';
import { isSolutionLocked } from '../utils/checksumEngine';

interface SolutionsGridProps {
  ecu: EcuDefinition;
  plan: PlanTier;
  activeSolutions: SolutionId[];
  onToggleSolution: (id: SolutionId) => void;
  onLockedProClick: (label: string) => void;
}

function SolutionIcon({ id, className }: { id: SolutionId; className?: string }) {
  const props = { className: className ?? 'w-4 h-4' };
  switch (id) {
    case 'immo':
      return <KeyRound {...props} />;
    case 'dpf':
      return <Filter {...props} />;
    case 'egr':
      return <RefreshCcw {...props} />;
    case 'adblue':
      return <Droplet {...props} />;
    case 'nox':
      return <CloudFog {...props} />;
    case 'lambda':
      return <Target {...props} />;
    case 'cat':
      return <Zap {...props} />;
    case 'evap':
      return <Wind {...props} />;
    case 'flaps':
      return <SlidersHorizontal {...props} />;
    case 'tva':
      return <Ban {...props} />;
    case 'maf':
      return <Wind {...props} />;
    case 'torque':
      return <Crosshair {...props} />;
    case 'start_stop':
      return <Power {...props} />;
    case 'readiness':
      return <CheckSquare {...props} />;
    case 'cold_start':
      return <Snowflake {...props} />;
    case 'hot_start':
      return <Flame {...props} />;
    case 'launch':
      return <Flag {...props} />;
    case 'unlock':
      return <Lock {...props} />;
  }
}

export const SolutionsGrid: React.FC<SolutionsGridProps> = ({
  ecu,
  plan,
  activeSolutions,
  onToggleSolution,
  onLockedProClick,
}) => {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
      {SOLUTIONS_CATALOG.map((sol) => {
        const lockInfo = isSolutionLocked(sol, ecu, plan);
        const isOn = !lockInfo.locked && activeSolutions.includes(sol.id);

        if (lockInfo.locked) {
          return (
            <button
              key={sol.id}
              type="button"
              onClick={() => onLockedProClick(sol.label)}
              title={`${sol.label}: ${lockInfo.reason}`}
              className="group relative flex flex-col justify-between rounded-[14px] bg-[#EFEFF2] border border-[#E2E2E7] p-3 min-h-[146px] xl:min-h-[164px] text-left transition-colors cursor-not-allowed opacity-90"
            >
              <div>
                <div className="w-7 h-7 rounded-lg bg-[#E4E4E9] text-[#9CA3AF] flex items-center justify-center mb-3">
                  <SolutionIcon id={sol.id} className="w-3.5 h-3.5" />
                </div>
                <div className="text-[12.5px] font-bold text-[#7C818B] leading-tight">
                  {sol.label}
                </div>
                <div className="text-[10.5px] text-[#9CA3AF] mt-1 leading-tight">
                  {lockInfo.reason}
                </div>
              </div>

              <div className="flex items-center gap-1 text-[9.5px] font-bold tracking-[0.05em] text-[#8E939D] mt-3">
                <Lock className="w-3 h-3 shrink-0" />
                <span>LOCKED</span>
              </div>
            </button>
          );
        }

        const dtcLine =
          sol.dtcCount === 0
            ? 'No DTCs'
            : isOn
              ? `−${sol.dtcCount} DTCs`
              : `${sol.dtcCount} DTCs`;

        return (
          <button
            key={sol.id}
            type="button"
            onClick={() => onToggleSolution(sol.id)}
            title={sol.description}
            aria-pressed={isOn}
            className={`group relative flex flex-col justify-between rounded-[14px] p-3 min-h-[146px] xl:min-h-[164px] text-left text-white transition-all duration-150 cursor-pointer active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F97316] focus-visible:ring-offset-2 ${
              isOn
                ? 'bg-linear-to-b from-[#31B96B] via-[#1E9A53] to-[#12793E] shadow-[0_6px_18px_-6px_rgba(22,163,74,0.55)] hover:brightness-105'
                : 'bg-linear-to-b from-[#DC3B40] via-[#C32329] to-[#98151A] shadow-[0_6px_16px_-6px_rgba(185,28,28,0.45)] hover:brightness-105'
            }`}
          >
            <div>
              <div className="w-7 h-7 rounded-lg bg-white/15 backdrop-blur-xs text-white flex items-center justify-center mb-3 transition-transform duration-150 group-hover:scale-105">
                <SolutionIcon id={sol.id} className="w-3.5 h-3.5" />
              </div>
              <div className="text-[12.5px] font-bold leading-tight text-white">
                {sol.label}
              </div>
              <div
                className={`text-[10.5px] mt-1 leading-tight tabular-nums ${
                  isOn ? 'text-emerald-100/95 font-medium' : 'text-red-100/85'
                }`}
              >
                {dtcLine}
              </div>
            </div>

            <div className="flex items-center justify-between mt-3">
              <span className="text-[16px] font-extrabold tracking-tight leading-none">
                {isOn ? 'ON' : 'OFF'}
              </span>
              {isOn && (
                <Check className="w-4 h-4 text-white/95 stroke-[2.8]" />
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
};
