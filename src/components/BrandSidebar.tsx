import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FolderUp, Pencil, Plus, Search, X } from 'lucide-react';
import { CAR_BRANDS } from '../data/ecuCatalog';
import { BrandId, EcuDefinition } from '../types/ztune';

interface BrandSidebarProps {
  selectedBrandId: BrandId | null;
  selectedEcuId: string;
  openFileName: string;
  fileSizeBytes: number;
  liveEcus?: EcuDefinition[];
  isAdmin?: boolean;
  onAdminEditEcu?: (ecu: EcuDefinition) => void;
  onAdminAddEcu?: () => void;
  onSelectEcu: (ecu: EcuDefinition) => void;
  onOpenFilesModal: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

function BrandEmblem({ brandId }: { brandId: BrandId }) {
  if (brandId === 'kia_hyundai') {
    return (
      <div className="w-7 h-7 rounded-full bg-linear-to-br from-white via-slate-100 to-slate-300 flex items-center justify-center shrink-0 border border-white/30 shadow-inner">
        <span className="text-[7px] font-extrabold tracking-tighter text-[#0B2A5B] leading-none">
          K/H
        </span>
      </div>
    );
  }
  if (brandId === 'toyota') {
    return (
      <div className="w-7 h-7 rounded-full bg-[#1C0B0D] border border-red-400/60 flex items-center justify-center shrink-0">
        <svg viewBox="0 0 24 24" className="w-4.5 h-4.5 text-red-400" fill="none" stroke="currentColor" strokeWidth="1.5">
          <ellipse cx="12" cy="12" rx="9" ry="6.2" />
          <ellipse cx="12" cy="12" rx="2.6" ry="5.8" />
          <ellipse cx="12" cy="9.4" rx="6.2" ry="2.2" />
        </svg>
      </div>
    );
  }
  if (brandId === 'vag') {
    return (
      <div className="w-7 h-7 rounded-full bg-[#0F2442] border border-slate-300/60 flex items-center justify-center shrink-0">
        <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-200" fill="none" stroke="currentColor" strokeWidth="1.9">
          <circle cx="12" cy="12" r="9.5" />
          <path d="M7.2 6.8L10.4 13L12 9.8L13.6 13L16.8 6.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M6.4 10.6L10.3 18L12 14.5L13.7 18L17.6 10.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    );
  }
  if (brandId === 'mercedes') {
    return (
      <div className="w-7 h-7 rounded-full bg-[#15171A] border border-slate-300/60 flex items-center justify-center shrink-0">
        <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-200" fill="none" stroke="currentColor" strokeWidth="1.7">
          <circle cx="12" cy="12" r="9.5" />
          <path d="M12 2.8V12M12 12L4.2 16.8M12 12L19.8 16.8" strokeLinecap="round" />
        </svg>
      </div>
    );
  }
  if (brandId === 'bmw') {
    return (
      <div className="w-7 h-7 rounded-full bg-[#0D1A2B] border border-sky-300/60 flex items-center justify-center shrink-0">
        <span className="text-[7px] font-extrabold tracking-tight text-sky-200 leading-none">
          BMW
        </span>
      </div>
    );
  }

  const labelMap: Record<string, string> = {
    nissan: 'NIS',
    renault: 'REN',
    peugeot: 'PSA',
    fiat: 'FCA',
    ford: 'FRD',
    volvo: 'VOL',
    porsche: 'POR',
    jlr: 'JLR',
    honda: 'HND',
    chevrolet: 'CHV',
    opel: 'OPL',
    isuzu: 'ISZ',
    mazda: 'MZD',
    mitsubishi: 'MIT',
    subaru: 'SUB',
    suzuki: 'SUZ',
    china: 'CN',
    jeep: 'JP',
    dodge: 'DDG',
    chrysler: 'CHR',
    commercial: 'HD',
  };
  return (
    <div className="w-7 h-7 rounded-full bg-[#17181C] border border-white/20 flex items-center justify-center shrink-0">
      <span className="text-[7px] font-extrabold tracking-tight text-neutral-200 leading-none">
        {labelMap[brandId] ?? 'ECU'}
      </span>
    </div>
  );
}

export const BrandSidebar: React.FC<BrandSidebarProps> = ({
  selectedBrandId,
  selectedEcuId,
  openFileName,
  fileSizeBytes,
  liveEcus = [],
  isAdmin = false,
  onAdminEditEcu,
  onAdminAddEcu,
  onSelectEcu,
  onOpenFilesModal,
  mobileOpen = false,
  onCloseMobile,
}) => {
  const [expandedBrand, setExpandedBrand] = useState<BrandId | null>(selectedBrandId);
  const [query, setQuery] = useState('');

  useEffect(() => {
    setExpandedBrand(selectedBrandId);
  }, [selectedBrandId]);

  const toggleBrand = (id: BrandId) => {
    setExpandedBrand((prev) => (prev === id ? null : id));
  };

  const liveEcuIds = useMemo(
    () => new Set(liveEcus.map((e) => e.id.toLowerCase())),
    [liveEcus]
  );

  const mergedBrands = useMemo(() => {
    if (liveEcus.length === 0) return CAR_BRANDS;
    return CAR_BRANDS.map((brand) => {
      const additions = liveEcus.filter((e) => e.brandId === brand.id);
      if (additions.length === 0) return brand;
      const additionById = new Map<string, EcuDefinition>();
      for (const add of additions) {
        const key = add.id.toLowerCase();
        if (!additionById.has(key)) additionById.set(key, add);
      }
      const existingIds = new Set(brand.ecus.map((e) => e.id.toLowerCase()));
      const updatedExisting = brand.ecus.map((e) => {
        const liveOverride = additionById.get(e.id.toLowerCase());
        if (!liveOverride) return e;
        return {
          ...e,
          displayName: liveOverride.displayName || e.displayName,
          headerTitle: liveOverride.headerTitle || e.headerTitle,
          fuelType: liveOverride.fuelType || e.fuelType,
          softwareVersion: liveOverride.softwareVersion || e.softwareVersion,
          partNumber: liveOverride.partNumber || e.partNumber,
          mcu: liveOverride.mcu || e.mcu,
          manufacturer: liveOverride.manufacturer || e.manufacturer,
          vehicleLabel: liveOverride.vehicleLabel || e.vehicleLabel,
          engineLabel: liveOverride.engineLabel || e.engineLabel,
          fileSizeBytes: liveOverride.fileSizeBytes || e.fileSizeBytes,
          defaultFileName: liveOverride.defaultFileName || e.defaultFileName,
        };
      });
      const uniqueAdditions = Array.from(additionById.values()).filter(
        (e) => !existingIds.has(e.id.toLowerCase())
      );
      return {
        ...brand,
        ecus: [...uniqueAdditions, ...updatedExisting],
      };
    });
  }, [liveEcus]);

  const totalEcuCount = useMemo(
    () => mergedBrands.reduce((s, b) => s + b.ecus.length, 0),
    [mergedBrands]
  );

  const trimmedQuery = query.trim().toLowerCase();
  const compactQuery = trimmedQuery.replace(/[^a-z0-9]+/g, '');

  const visibleBrands = useMemo(() => {
    if (!trimmedQuery) return mergedBrands;
    return mergedBrands.map((brand) => {
      const brandMatches = brand.name.toLowerCase().includes(trimmedQuery);
      const matchedEcus = brandMatches
        ? brand.ecus
        : brand.ecus.filter((e) => {
            const hay = `${e.id} ${e.displayName} ${e.moduleCode ?? ''} ${e.partNumber ?? ''} ${e.mcu ?? ''} ${e.softwareVersion} ${e.vehicleLabel} ${e.engineLabel}`.toLowerCase();
            if (hay.includes(trimmedQuery)) return true;
            if (compactQuery.length >= 2) {
              const compactHay = `${e.id}${e.moduleCode ?? ''}${e.partNumber ?? ''}${e.softwareVersion}`.toLowerCase().replace(/[^a-z0-9]+/g, '');
              return compactHay.includes(compactQuery);
            }
            return false;
          });
      return { ...brand, ecus: matchedEcus };
    }).filter((b) => b.ecus.length > 0);
  }, [mergedBrands, trimmedQuery, compactQuery]);

  const hasOpenFile = Boolean(openFileName) && fileSizeBytes > 0;
  const sizeLabel = !hasOpenFile
    ? 'Upload'
    : fileSizeBytes >= 1048576
      ? `${(fileSizeBytes / 1048576).toFixed(fileSizeBytes % 1048576 === 0 ? 0 : 1)} MB`
      : `${Math.round(fileSizeBytes / 1024)} KB`;

  const content = (
    <aside className="w-[244px] xl:w-[258px] shrink-0 bg-[#050506] text-white flex flex-col h-full border-r border-white/[0.06] select-none">
      {/* Brand Logo Area */}
      <div className="px-4 pt-4 pb-3 flex items-center justify-between gap-2">
        <div className="flex flex-col items-center justify-center w-full py-1.5 px-2 rounded-xl bg-linear-to-b from-[#1A0D05] to-[#08080A] border border-[#F97316]/25">
          <div className="flex items-center gap-1.5 min-w-0">
            <svg
              viewBox="0 0 28 28"
              className="w-5 h-5 shrink-0"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M14 2.5L4 23.5h4.8l1.9-4.3h6.6l1.9 4.3H24L14 2.5z"
                fill="url(#atunerGrad)"
              />
              <path d="M12.1 15.6L14 11.1l1.9 4.5h-3.8z" fill="#08080A" />
              <path
                d="M2.5 19.5l5.5-2M25.5 19.5l-5.5-2"
                stroke="#FB923C"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
              <defs>
                <linearGradient id="atunerGrad" x1="4" y1="2.5" x2="24" y2="23.5" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#FDBA74" />
                  <stop offset="0.45" stopColor="#F97316" />
                  <stop offset="1" stopColor="#DC2626" />
                </linearGradient>
              </defs>
            </svg>
            <div className="text-[13px] xl:text-[14px] font-extrabold italic tracking-tight leading-none whitespace-nowrap">
              <span className="text-[#F97316]">A</span>
              <span className="text-white">Tuner</span>
              <span className="text-[#FB923C]">Master</span>
              <span className="text-white">Pro</span>
            </div>
          </div>
          <div className="text-[9.5px] font-bold tracking-[0.2em] text-neutral-400 mt-1">
            By<span className="text-[#FB923C] ml-0.5">AWAT</span>
          </div>
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close menu"
            className="lg:hidden p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Car Brands Tree */}
      <div className="px-3.5 pt-1 pb-2 flex-1 overflow-y-auto ztune-scroll-dark">
        <div className="px-1.5 mb-2 flex items-center justify-between text-[10.5px] font-semibold tracking-[0.09em] text-neutral-500">
          <span>CAR BRANDS</span>
          <div className="flex items-center gap-1.5">
            {isAdmin && onAdminAddEcu && (
              <button
                type="button"
                onClick={() => {
                  onAdminAddEcu();
                  onCloseMobile?.();
                }}
                title="Admin only: Upload & assign ECU file or add new ECU"
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#F97316]/20 hover:bg-[#F97316] text-[#FB923C] hover:text-white text-[9px] font-extrabold tracking-wide transition-colors cursor-pointer"
              >
                <Plus className="w-2.5 h-2.5" />
                <span>UPLOAD</span>
              </button>
            )}
            <span className="font-mono tabular-nums text-[9.5px] text-neutral-600">
              {totalEcuCount}
            </span>
          </div>
        </div>

        {/* Fast ECU / Part Number / .dll code search */}
        <div className="relative mb-2.5">
          <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search ECU or part #..."
            aria-label="Search ECU or part number"
            className="w-full bg-[#111114] border border-white/[0.08] focus:border-[#F97316]/70 rounded-lg pl-8 pr-7 py-1.5 text-[11.5px] text-neutral-200 placeholder:text-neutral-500 outline-none transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear ECU search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-white cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="space-y-1.5">
          {visibleBrands.length === 0 && (
            <div className="px-2.5 py-4 text-center text-[11.5px] text-neutral-500">
              No ECU matched “{query}”
            </div>
          )}
          {visibleBrands.map((brand) => {
            const isExpanded = Boolean(trimmedQuery) || (expandedBrand !== null && expandedBrand === brand.id);
            const hasActiveEcu = Boolean(selectedEcuId) && brand.ecus.some((e) => e.id === selectedEcuId);

            return (
              <div key={brand.id} className="space-y-1">
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => toggleBrand(brand.id)}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl transition-colors cursor-pointer ${
                    isExpanded || hasActiveEcu
                      ? 'bg-[#17171A] text-white'
                      : 'text-neutral-300 hover:bg-white/[0.05] hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <BrandEmblem brandId={brand.id} />
                    <span className="text-[13px] font-semibold truncate">
                      {brand.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] font-mono tabular-nums text-neutral-500">
                      {brand.ecus.length}
                    </span>
                    {isExpanded ? (
                      <ChevronDown className="w-4 h-4 text-[#F97316]" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-neutral-500" />
                    )}
                  </div>
                </button>

                {isExpanded && (
                  <div className="pt-1 pb-1.5 space-y-0.5">
                    {brand.ecus.map((ecu) => {
                      const isActive = ecu.id === selectedEcuId;
                      const isTcu = ecu.moduleCategory === 'TCU';
                      const isPetrol = ecu.fuelType === 'PETROL';
                      const badgeText = isTcu ? 'TCU' : ecu.fuelType;

                      return (
                        <div key={ecu.id} className="group flex items-center gap-1">
                          <button
                            type="button"
                            title={
                              [
                                ecu.displayName,
                                ecu.moduleCode ? `Module: ${ecu.moduleCode}` : null,
                                ecu.partNumber ? `Part #: ${ecu.partNumber}` : null,
                                ecu.softwareVersion ? `Cal ID: ${ecu.softwareVersion}` : null,
                                ecu.mcu ? `MCU: ${ecu.mcu}` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')
                            }
                            onClick={() => {
                              onSelectEcu(ecu);
                              onCloseMobile?.();
                            }}
                            className={`flex-1 min-w-0 flex items-center justify-between pl-4 pr-2 py-[6px] rounded-xl text-left transition-all cursor-pointer border ${
                              isActive
                                ? 'bg-linear-to-r from-[#2A1406] via-[#1C0E05] to-[#120A05] border-[#B45309]/80 text-white shadow-[inset_0_1px_0_rgba(249,115,22,0.18)]'
                                : 'border-transparent text-neutral-300 hover:bg-white/[0.04] hover:text-white'
                            }`}
                          >
                            <div className="min-w-0 pr-1.5">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <div
                                  className={`text-[12px] truncate leading-tight ${
                                    isActive ? 'font-bold text-white' : 'font-medium text-neutral-300'
                                  }`}
                                >
                                  {ecu.displayName}
                                </div>
                                {liveEcuIds.has(ecu.id.toLowerCase()) && (
                                  <span className="shrink-0 px-1 py-0 rounded bg-[#16A34A]/25 text-[#4ADE80] text-[8px] font-extrabold tracking-wider">
                                    LIVE
                                  </span>
                                )}
                              </div>
                              {(ecu.partNumber || ecu.softwareVersion || ecu.moduleCode) && (
                                <div className="text-[9.5px] font-mono truncate text-neutral-500 leading-tight mt-0.5">
                                  {ecu.partNumber ?? ecu.moduleCode}
                                  {ecu.softwareVersion ? ` · Cal ${ecu.softwareVersion}` : ''}
                                </div>
                              )}
                            </div>
                            <span
                              className={`shrink-0 text-[8.5px] font-bold tracking-[0.06em] px-1.5 py-[2px] rounded-md border ${
                                isTcu
                                  ? isActive
                                    ? 'text-cyan-300 border-cyan-400/80 bg-cyan-500/15'
                                    : 'text-cyan-400 border-cyan-700/70 bg-transparent'
                                  : isPetrol
                                    ? isActive
                                      ? 'text-[#FB923C] border-[#F97316]/80 bg-[#F97316]/10'
                                      : 'text-[#D97706] border-[#9A3412]/70 bg-transparent'
                                    : isActive
                                      ? 'text-[#60A5FA] border-[#3B82F6]/80 bg-[#3B82F6]/10'
                                      : 'text-[#3B82F6] border-[#1D4ED8]/70 bg-transparent'
                              }`}
                            >
                              {badgeText}
                            </span>
                          </button>

                          {isAdmin && onAdminEditEcu && (
                            <button
                              type="button"
                              onClick={() => {
                                onAdminEditEcu(ecu);
                                onCloseMobile?.();
                              }}
                              title={`Admin: Edit & upload file for ${ecu.displayName}`}
                              aria-label={`Edit and upload file for ${ecu.displayName}`}
                              className={`shrink-0 p-1.5 rounded-lg border transition-all cursor-pointer ${
                                isActive
                                  ? 'opacity-100 border-[#F97316]/50 bg-[#F97316]/15 text-[#FB923C] hover:bg-[#F97316] hover:text-white'
                                  : 'opacity-70 group-hover:opacity-100 border-transparent text-neutral-500 hover:text-[#FB923C] hover:bg-white/[0.06]'
                              }`}
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Open File Box */}
      <div className="p-3.5 pt-2">
        <button
          type="button"
          onClick={() => {
            onOpenFilesModal();
            onCloseMobile?.();
          }}
          className="w-full text-left rounded-xl bg-linear-to-b from-[#140C07] to-[#0D0805] border border-[#6E350E] hover:border-[#F97316] p-3 transition-colors group cursor-pointer"
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-[9.5px] font-semibold tracking-[0.08em] text-neutral-400">
              OPEN FILE
            </span>
            <span className="inline-flex items-center gap-1 text-[9.5px] font-mono tabular-nums text-neutral-500 group-hover:text-[#FB923C] transition-colors">
              {sizeLabel}
              <FolderUp className="w-3 h-3" />
            </span>
          </div>
          <div
            className={`text-[11.5px] font-bold leading-[1.35] break-all font-mono ${
              hasOpenFile ? 'text-[#FB923C]' : 'text-neutral-300 group-hover:text-[#FB923C]'
            }`}
          >
            {hasOpenFile ? openFileName : 'No ECU file loaded'}
          </div>
        </button>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <div className="hidden lg:flex h-full">{content}</div>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
};
