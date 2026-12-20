import React, { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Save,
} from 'lucide-react';
import { CUSTOM_OPTION_META } from '../../data/websiteEcuCatalog';
import { CURRENT_RELEASE_META } from '../../data/ecuUpdates';
import { getWorkspaceUrl, isEmbeddedInIframe } from '../../utils/workspaceUrl';

interface HeroShowcaseProps {
  onOpenWebApp: (ecuCode?: string) => void;
}

interface TourStep {
  id: number;
  label: string;
  zone: 'brand' | 'file' | 'custom' | 'auto' | 'dtc' | 'checksum' | 'save';
}

const TOUR_STEPS: TourStep[] = [
  { id: 1, label: 'Choose the car brand', zone: 'brand' },
  { id: 2, label: 'Open an original BIN file', zone: 'file' },
  { id: 3, label: 'Pick Custom Tune maps', zone: 'custom' },
  { id: 4, label: 'Toggle Automatic Map switches', zone: 'auto' },
  { id: 5, label: 'Turn off DTC codes', zone: 'dtc' },
  { id: 6, label: 'Verify & fix checksums', zone: 'checksum' },
  { id: 7, label: 'Save the tuned file', zone: 'save' },
];

const PREVIEW_ECUS = [
  {
    code: 'MEDG17.9.8',
    brand: 'Kia / Hyundai',
    file: 'CARENSE_G081GG_ORI.bin',
    out: 'Save_MEDG17.9.8_TUNED.bin',
    size: '1.5 MB',
  },
  {
    code: 'EDC17CP14',
    brand: 'Kia / Hyundai',
    file: 'SORENTO_22CRDI_197HP.bin',
    out: 'Save_EDC17CP14_TUNED.bin',
    size: '2.0 MB',
  },
  {
    code: 'MED17.5.2',
    brand: 'VAG',
    file: 'GOLF6_GTI_20TSI_ORI.bin',
    out: 'Save_MED17.5.2_TUNED.bin',
    size: '2.0 MB',
  },
];

const SIDEBAR_BRANDS = [
  'Kia / Hyundai',
  'VAG',
  'BMW',
  'Renault',
  'Nissan',
  'Mercedes',
  'Toyota',
  'Peugeot',
];

const AUTO_SWITCHES = [
  { key: 'immo', label: 'IMMO OFF' },
  { key: 'dpf', label: 'DPF OFF' },
  { key: 'egr', label: 'EGR OFF' },
  { key: 'lambda', label: 'Lambda OFF' },
  { key: 'adblue', label: 'AdBlue OFF' },
  { key: 'dtc', label: 'DTC OFF' },
] as const;

const SAMPLE_DTCS = [
  { code: 'P0014', desc: 'Camshaft Position Timing Over-Advanced Bank 1' },
  { code: 'P0136', desc: 'O2 Sensor Circuit Malfunction (Bank 1 Sensor 2)' },
  { code: 'P0420', desc: 'Catalyst System Efficiency Below Threshold Bank 1' },
  { code: 'P2096', desc: 'Post Catalyst Fuel Trim System Too Lean Bank 1' },
];

export const HeroShowcase: React.FC<HeroShowcaseProps> = ({ onOpenWebApp }) => {
  const [stepIdx, setStepIdx] = useState(4); // starts on "Turn off DTC codes" like 00:00 in video
  const [paused, setPaused] = useState(false);
  const [selectedEcuIdx, setSelectedEcuIdx] = useState(0);
  const [enabledTunes, setEnabledTunes] = useState<string[]>(['stage1', 'pops']);
  const [autoMap, setAutoMap] = useState<Record<string, boolean>>({
    immo: true,
    dpf: false,
    egr: false,
    lambda: true,
    adblue: false,
    dtc: true,
  });
  const [disabledDtcs, setDisabledDtcs] = useState<string[]>(['P0136', 'P0420']);
  const [actionFeed, setActionFeed] = useState<string[]>([
    '10:53 · Disabled DTC P0420',
    '10:53 · Lambda OFF enabled',
    '10:52 · Stage 1 map loaded',
    '10:52 · Checksum verified OK',
  ]);

  useEffect(() => {
    if (paused) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const timer = window.setInterval(() => {
      setStepIdx((prev) => (prev + 1) % TOUR_STEPS.length);
    }, 3400);
    return () => window.clearInterval(timer);
  }, [paused]);

  const currentStep = TOUR_STEPS[stepIdx];
  const currentEcu = PREVIEW_ECUS[selectedEcuIdx];
  const previewTunes = CUSTOM_OPTION_META.slice(0, 5);

  const pushFeed = (msg: string) => {
    setActionFeed((prev) => [`10:54 · ${msg}`, ...prev.slice(0, 3)]);
  };

  const toggleTune = (key: string, label: string) => {
    setPaused(true);
    setStepIdx(2);
    setEnabledTunes((prev) => {
      const exists = prev.includes(key);
      pushFeed(`${label} ${exists ? 'disabled' : 'enabled'}`);
      return exists ? prev.filter((k) => k !== key) : [...prev, key];
    });
  };

  const toggleAuto = (key: string, label: string) => {
    setPaused(true);
    setStepIdx(3);
    setAutoMap((prev) => {
      const next = !prev[key];
      pushFeed(`${label} ${next ? 'ON' : 'OFF'}`);
      return { ...prev, [key]: next };
    });
  };

  const toggleDtc = (code: string) => {
    setPaused(true);
    setStepIdx(4);
    setDisabledDtcs((prev) => {
      const isOff = prev.includes(code);
      pushFeed(`${isOff ? 'Restored' : 'Disabled'} DTC ${code}`);
      return isOff ? prev.filter((c) => c !== code) : [...prev, code];
    });
  };

  const ringFor = (zone: TourStep['zone']) =>
    currentStep.zone === zone
      ? 'ring-2 ring-[#F97316] ring-offset-2 ring-offset-[#F7F8FA]'
      : '';

  return (
    <div
      className="w-full max-w-[920px] mx-auto"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {/* Desktop Application Mockup Window */}
      <div className="rounded-2xl border border-[#DCE0E5] bg-[#0B0B0D] shadow-[0_32px_70px_-28px_rgba(15,17,21,0.28)] overflow-hidden">
        {/* Window Top Chrome */}
        <div className="min-h-11 py-1.5 bg-[#0B0B0D] border-b border-white/[0.07] px-3.5 flex items-center justify-between gap-3 text-[11px] select-none">
          <div className="flex flex-col items-start min-w-0 leading-tight">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2.5 h-2.5 rounded-[3px] bg-[#F97316] shrink-0" />
              <span className="font-semibold text-neutral-300 truncate">
                ATunerMasterProByAWAT · v{CURRENT_RELEASE_META.version}
              </span>
            </div>
            <span
              dir="rtl"
              lang="ckb"
              className="mt-0.5 text-[10px] sm:text-[10.5px] font-medium text-[#FDBA74] leading-snug max-w-full truncate font-arabic"
            >
              زۆر بەخێربێی بۆ سۆڤت وێری ئاوات
            </span>
          </div>
          <a
            href={getWorkspaceUrl(currentEcu.code)}
            target={isEmbeddedInIframe() ? '_blank' : undefined}
            rel={isEmbeddedInIframe() ? 'noopener noreferrer' : undefined}
            onClick={(e) => {
              if (!isEmbeddedInIframe()) {
                e.preventDefault();
                onOpenWebApp(currentEcu.code);
              }
            }}
            className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-[#FB923C] hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Open live Web App</span>
            <ArrowUpRight className="w-3 h-3" />
          </a>
        </div>

        {/* App Split Body */}
        <div className="grid grid-cols-1 md:grid-cols-[182px_minmax(0,1fr)] bg-[#F7F8FA] text-[#0F1115]">
          {/* Dark Left Sidebar */}
          <div
            className={`hidden md:flex flex-col justify-between bg-[#08080A] text-white p-2.5 border-r border-white/[0.06] transition-shadow duration-200 ${
              currentStep.zone === 'brand' ? 'ring-2 ring-inset ring-[#F97316]' : ''
            }`}
          >
            <div>
              <div className="px-2 py-2 mb-2 rounded-lg bg-linear-to-b from-[#231207] to-[#0B0B0D] border border-[#F97316]/30 text-center">
                <div className="text-[9.5px] font-extrabold tracking-tight text-white truncate">
                  ATunerMasterPro
                </div>
                <div className="text-[8px] font-semibold text-[#FB923C] tracking-wider uppercase">
                  By AWAT
                </div>
              </div>

              <div className="space-y-0.5 text-[10.5px]">
                {SIDEBAR_BRANDS.map((brand) => {
                  const expanded = brand === 'Kia / Hyundai' || brand === 'VAG';
                  const brandEcus = PREVIEW_ECUS.filter((e) => e.brand === brand);
                  return (
                    <div key={brand}>
                      <button
                        type="button"
                        onClick={() => {
                          setPaused(true);
                          setStepIdx(0);
                          if (brandEcus.length > 0) {
                            const idx = PREVIEW_ECUS.findIndex(
                              (e) => e.code === brandEcus[0].code
                            );
                            if (idx >= 0) {
                              setSelectedEcuIdx(idx);
                              pushFeed(`Selected ${brandEcus[0].code}`);
                            }
                          }
                        }}
                        className={`w-full flex items-center justify-between px-2 py-1.5 rounded-md transition-colors cursor-pointer ${
                          currentEcu.brand === brand
                            ? 'bg-white/[0.08] text-white font-semibold'
                            : 'text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.04]'
                        }`}
                      >
                        <span className="truncate">{brand}</span>
                        {expanded && (
                          <ChevronDown className="w-3 h-3 text-neutral-500 shrink-0" />
                        )}
                      </button>

                      {brand === 'Kia / Hyundai' && (
                        <div className="pl-2.5 pr-1 py-1 space-y-0.5">
                          {PREVIEW_ECUS.filter((e) => e.brand === 'Kia / Hyundai').map(
                            (ecu) => {
                              const idx = PREVIEW_ECUS.findIndex(
                                (p) => p.code === ecu.code
                              );
                              const active = idx === selectedEcuIdx;
                              return (
                                <button
                                  key={ecu.code}
                                  type="button"
                                  onClick={() => {
                                    setPaused(true);
                                    setStepIdx(0);
                                    setSelectedEcuIdx(idx);
                                    pushFeed(`Opened ${ecu.code}`);
                                  }}
                                  className={`w-full text-left px-2 py-1 rounded text-[10px] font-mono transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-[#F97316] text-white font-bold'
                                      : 'text-neutral-400 hover:text-white hover:bg-white/[0.05]'
                                  }`}
                                >
                                  {ecu.code}
                                </button>
                              );
                            }
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-3 pt-2 border-t border-white/[0.08] px-1">
              <div className="text-[9px] text-neutral-500 truncate font-mono">
                {currentEcu.file}
              </div>
              <div className="text-[9px] text-neutral-400 font-mono tabular-nums mt-0.5">
                Size · {currentEcu.size}
              </div>
            </div>
          </div>

          {/* Light Workspace Surface */}
          <div className="p-3 sm:p-4 space-y-3 min-w-0">
            {/* Header Row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[13px] sm:text-[14px] font-extrabold text-[#0B0D11] tracking-tight truncate">
                  ECU: {currentEcu.code}
                </div>
                <div className="text-[10px] text-[#6B7280] font-mono truncate">
                  {currentEcu.brand} · {currentEcu.file}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenWebApp(currentEcu.code)}
                  className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-white border border-[#DCE0E5] text-[10px] font-semibold text-[#111827] hover:bg-neutral-50 transition-all cursor-pointer whitespace-nowrap ${ringFor('file')}`}
                >
                  <FolderOpen className="w-3 h-3 text-neutral-500" />
                  <span>Original Files</span>
                </button>
                <span
                  className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[#ECFDF5] border border-[#A7F3D0] text-[9.5px] font-extrabold text-[#15803D] transition-all whitespace-nowrap ${ringFor('checksum')}`}
                >
                  <CheckCircle2 className="w-3 h-3" />
                  <span>CHECKSUM OK</span>
                </span>
                <button
                  type="button"
                  onClick={() => onOpenWebApp(currentEcu.code)}
                  className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[#F97316] hover:bg-[#EA580C] text-white text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${ringFor('save')}`}
                >
                  <Save className="w-3 h-3" />
                  <span>Save File</span>
                </button>
              </div>
            </div>

            {/* Custom Tune Mini Thumbnails */}
            <div
              className={`rounded-xl p-1 -m-1 transition-all duration-200 ${ringFor('custom')}`}
            >
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {previewTunes.map((tune) => {
                  const active = enabledTunes.includes(tune.key);
                  return (
                    <button
                      key={tune.key}
                      type="button"
                      onClick={() => toggleTune(tune.key, tune.label)}
                      className={`group relative aspect-[16/10] rounded-lg overflow-hidden bg-[#111318] text-left transition-all cursor-pointer ${
                        active
                          ? 'ring-2 ring-[#22C55E]'
                          : 'ring-1 ring-black/10 hover:ring-[#F97316]'
                      }`}
                    >
                      <img
                        src={tune.imageUrl}
                        alt={tune.label}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                      <div className="absolute inset-0 bg-linear-to-t from-black/80 via-black/20 to-transparent" />
                      <span className="absolute bottom-1 left-1.5 right-1.5 text-[9px] font-bold text-white truncate">
                        {tune.shortLabel}
                      </span>
                      {active && (
                        <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#22C55E] text-white flex items-center justify-center">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Automatic Map Dark Switch Row */}
            <div
              className={`rounded-xl p-1 -m-1 transition-all duration-200 ${ringFor('auto')}`}
            >
              <div className="text-[9.5px] font-bold text-[#4B5563] mb-1.5">
                Automatic Map
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {AUTO_SWITCHES.map((sw) => {
                  const on = Boolean(autoMap[sw.key]);
                  return (
                    <button
                      key={sw.key}
                      type="button"
                      role="switch"
                      aria-checked={on}
                      onClick={() => toggleAuto(sw.key, sw.label)}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#111318] hover:bg-[#191C24] text-white transition-colors cursor-pointer"
                    >
                      <span className="text-[9.5px] font-bold tracking-tight whitespace-nowrap">
                        {sw.label}
                      </span>
                      <span
                        className={`w-7 h-3.5 rounded-full p-0.5 transition-colors flex items-center ${
                          on ? 'bg-[#F97316] justify-end' : 'bg-white/20 justify-start'
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-full bg-white shadow-xs" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* DTC Table + Mini Action Log */}
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_200px] gap-2.5">
              <div
                className={`rounded-xl bg-white border border-[#E5E7EB] overflow-hidden transition-all duration-200 ${ringFor('dtc')}`}
              >
                <div className="px-2.5 py-1.5 bg-[#FAFAFB] border-b border-[#E5E7EB] flex items-center justify-between">
                  <span className="text-[9.5px] font-extrabold text-[#111827] tracking-tight">
                    DTC TABLE
                  </span>
                  <span className="text-[9px] font-mono tabular-nums text-[#6B7280]">
                    {disabledDtcs.length} turned off
                  </span>
                </div>
                <div className="divide-y divide-[#F0F1F4]">
                  {SAMPLE_DTCS.map((row) => {
                    const isOff = disabledDtcs.includes(row.code);
                    return (
                      <button
                        key={row.code}
                        type="button"
                        onClick={() => toggleDtc(row.code)}
                        className="w-full px-2.5 py-1.5 flex items-center gap-2 text-left hover:bg-[#FAFAFB] transition-colors cursor-pointer"
                      >
                        <span
                          className={`text-[8.5px] font-mono font-extrabold px-1.5 py-0.5 rounded shrink-0 ${
                            isOff
                              ? 'bg-[#FEF2F2] text-[#DC2626]'
                              : 'bg-[#ECFDF5] text-[#15803D]'
                          }`}
                        >
                          {isOff ? 'OFF' : 'ON'}
                        </span>
                        <span className="font-mono font-bold text-[10px] text-[#0F1115] shrink-0">
                          {row.code}
                        </span>
                        <span
                          className={`text-[9.5px] truncate ${
                            isOff ? 'text-neutral-400 line-through' : 'text-[#4B5563]'
                          }`}
                        >
                          {row.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl bg-white border border-[#E5E7EB] p-2.5 flex flex-col justify-between">
                <div>
                  <div className="text-[9px] font-bold text-[#6B7280] mb-1.5">
                    Action Log
                  </div>
                  <div className="space-y-1">
                    {actionFeed.map((item, i) => (
                      <div
                        key={`${item}-${i}`}
                        className={`text-[9px] font-mono truncate px-1.5 py-0.5 rounded ${
                          i === 0 ? 'bg-[#FFF7ED] text-[#9A3412] font-semibold' : 'text-[#6B7280]'
                        }`}
                      >
                        {item}
                      </div>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenWebApp(currentEcu.code)}
                  className={`mt-2 w-full py-1.5 px-2 rounded-lg bg-[#0B0B0D] hover:bg-[#1F232B] text-white text-[9px] font-mono font-semibold truncate transition-all cursor-pointer ${ringFor('save')}`}
                >
                  {currentEcu.out}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive 7-Step Walkthrough Indicator (directly matching video 00:00-00:08) */}
      <div className="mt-4 flex items-center justify-center gap-2">
        <button
          type="button"
          aria-label="Previous workflow step"
          onClick={() => {
            setPaused(true);
            setStepIdx((prev) => (prev - 1 + TOUR_STEPS.length) % TOUR_STEPS.length);
          }}
          className="w-8 h-8 rounded-lg text-neutral-500 hover:text-[#0F1115] hover:bg-neutral-200/70 flex items-center justify-center transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="inline-flex items-center gap-3 px-4 py-2 rounded-xl bg-white border border-[#E5E7EB] shadow-2xs">
          <span className="w-5 h-5 rounded-full bg-[#FFF0E5] text-[#EA580C] text-[11px] font-extrabold font-mono tabular-nums flex items-center justify-center shrink-0">
            {currentStep.id}
          </span>
          <span className="text-[12.5px] font-semibold text-[#111827] whitespace-nowrap">
            {currentStep.label}
          </span>
          <div className="hidden sm:flex items-center gap-1 pl-1" role="tablist" aria-label="Workflow tour steps">
            {TOUR_STEPS.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={idx === stepIdx}
                aria-label={`Step ${s.id}: ${s.label}`}
                onClick={() => {
                  setPaused(true);
                  setStepIdx(idx);
                }}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                  idx === stepIdx
                    ? 'w-4 bg-[#F97316]'
                    : 'w-1.5 bg-[#D1D5DB] hover:bg-[#9CA3AF]'
                }`}
              />
            ))}
          </div>
        </div>

        <button
          type="button"
          aria-label="Next workflow step"
          onClick={() => {
            setPaused(true);
            setStepIdx((prev) => (prev + 1) % TOUR_STEPS.length);
          }}
          className="w-8 h-8 rounded-lg text-neutral-500 hover:text-[#0F1115] hover:bg-neutral-200/70 flex items-center justify-center transition-colors cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
