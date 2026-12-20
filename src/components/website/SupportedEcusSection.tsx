import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import {
  AUTO_OPTION_META,
  CUSTOM_OPTION_META,
  EUR_TO_USD_RATE,
  TOTAL_BRAND_COUNT,
  TOTAL_ECU_COUNT,
  TOTAL_NEW_ECU_COUNT,
  TOTAL_TUNE_FUNCTIONS,
  WEBSITE_BRANDS,
  WEBSITE_ECU_CATALOG,
  WebsiteBrandId,
  WebsiteEcuEntry,
  WebsiteFuelType,
  countEcuOptions,
  usdToEur,
} from '../../data/websiteEcuCatalog';
import { CURRENT_RELEASE_META } from '../../data/ecuUpdates';
import { getWorkspaceUrl, isEmbeddedInIframe } from '../../utils/workspaceUrl';

interface SupportedEcusSectionProps {
  onOpenWebApp: (ecuCode?: string) => void;
  onDownloadPackage: () => void;
  downloadingPackage?: boolean;
}

const DEFAULT_VISIBLE_LIMIT = 18;

export const SupportedEcusSection: React.FC<SupportedEcusSectionProps> = ({
  onOpenWebApp,
  onDownloadPackage,
  downloadingPackage = false,
}) => {
  const [searchText, setSearchText] = useState('');
  const [fuelFilter, setFuelFilter] = useState<'ALL' | WebsiteFuelType>('ALL');
  const [newOnly, setNewOnly] = useState(false);
  const [selectedBrand, setSelectedBrand] = useState<'ALL' | WebsiteBrandId>('ALL');
  const [showAll, setShowAll] = useState(false);
  const [activeEcu, setActiveEcu] = useState<WebsiteEcuEntry | null>(null);

  useEffect(() => {
    if (!activeEcu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveEcu(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [activeEcu]);

  const brandCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const ecu of WEBSITE_ECU_CATALOG) {
      map[ecu.brandId] = (map[ecu.brandId] ?? 0) + 1;
    }
    return map;
  }, []);

  const hasActiveFilter =
    searchText.trim().length > 0 ||
    fuelFilter !== 'ALL' ||
    newOnly ||
    selectedBrand !== 'ALL';

  const filteredEcus = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const compactQ = q.replace(/[^a-z0-9]+/g, '');
    return WEBSITE_ECU_CATALOG.filter((ecu) => {
      if (selectedBrand !== 'ALL' && ecu.brandId !== selectedBrand) return false;
      if (fuelFilter !== 'ALL' && ecu.fuel !== fuelFilter) return false;
      if (newOnly && !ecu.isNew) return false;
      if (!q) return true;
      const hay = `${ecu.code} ${ecu.brandName} ${ecu.fuel} ${ecu.moduleCode ?? ''} ${ecu.partNumber ?? ''} ${ecu.calibrationNumber ?? ''} ${ecu.vehicleLabel ?? ''} ${ecu.mcu ?? ''} ${ecu.manufacturer ?? ''}`.toLowerCase();
      if (hay.includes(q)) return true;
      if (compactQ.length >= 2) {
        const compactHay = `${ecu.code}${ecu.moduleCode ?? ''}${ecu.partNumber ?? ''}${ecu.calibrationNumber ?? ''}`.toLowerCase().replace(/[^a-z0-9]+/g, '');
        return compactHay.includes(compactQ);
      }
      return false;
    });
  }, [searchText, fuelFilter, newOnly, selectedBrand]);

  const visibleEcus =
    hasActiveFilter || showAll
      ? filteredEcus
      : filteredEcus.slice(0, DEFAULT_VISIBLE_LIMIT);

  const resetFilters = () => {
    setSearchText('');
    setFuelFilter('ALL');
    setNewOnly(false);
    setSelectedBrand('ALL');
  };

  return (
    <section
      id="ecus"
      className="py-16 sm:py-22 border-t border-[#E5E7EB] bg-[#F7F8FA] scroll-mt-16"
    >
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 space-y-8">
        {/* Header Row + 3 Counters (exact layout from video 00:22-00:25) */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div>
            <p className="text-[12px] font-bold text-[#EA580C] tracking-wide mb-1.5">
              ECU Support List
            </p>
            <h2 className="text-[30px] sm:text-[38px] font-extrabold tracking-[-0.025em] text-[#0B0D11] leading-tight">
              Supported ECUs
            </h2>
            <p className="text-[14.5px] text-[#525866] mt-1.5">
              Every ECU and the options it supports. Updated with software v{CURRENT_RELEASE_META.version}.
            </p>
          </div>

          <div className="flex items-center gap-7 sm:gap-9 shrink-0">
            <div>
              <div className="text-[28px] sm:text-[32px] font-extrabold font-mono tabular-nums text-[#0B0D11] leading-none">
                {TOTAL_ECU_COUNT}
              </div>
              <div className="text-[12px] text-[#6B7280] mt-1 font-medium">ECUs</div>
            </div>
            <div>
              <div className="text-[28px] sm:text-[32px] font-extrabold font-mono tabular-nums text-[#0B0D11] leading-none">
                {TOTAL_BRAND_COUNT}
              </div>
              <div className="text-[12px] text-[#6B7280] mt-1 font-medium">Brands</div>
            </div>
            <div>
              <div className="text-[28px] sm:text-[32px] font-extrabold font-mono tabular-nums text-[#15803D] leading-none">
                {TOTAL_NEW_ECU_COUNT}
              </div>
              <div className="text-[12px] text-[#6B7280] mt-1 font-medium">New</div>
            </div>
          </div>
        </div>

        {/* Custom Tune Options Legend (7 cards with real artwork, 00:25-00:29) */}
        <div className="space-y-2.5">
          <h3 className="text-[12px] font-bold text-[#4B5563] tracking-wide">
            Custom Tune Options
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
            {CUSTOM_OPTION_META.map((opt) => (
              <div
                key={opt.key}
                className="rounded-xl bg-white border border-[#E5E7EB] overflow-hidden flex flex-col"
              >
                <div className="aspect-[16/10] bg-[#0B0B0D] relative overflow-hidden">
                  <img
                    src={opt.imageUrl}
                    alt={opt.label}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-2.5 flex-1">
                  <div className="text-[12px] font-bold text-[#0B0D11] leading-snug">
                    {opt.label}
                  </div>
                  <p className="text-[10.5px] text-[#6B7280] leading-[1.4] mt-1">
                    {opt.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Automatic Map Options Legend (6 dark cards, 00:28-00:31) */}
        <div className="space-y-2.5">
          <h3 className="text-[12px] font-bold text-[#4B5563] tracking-wide">
            Automatic Map Options
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {AUTO_OPTION_META.map((opt) => (
              <div
                key={opt.key}
                className="rounded-xl bg-[#111318] text-white p-3.5 border border-white/[0.06]"
              >
                <div className="text-[12.5px] font-extrabold tracking-tight text-white">
                  {opt.label}
                </div>
                <p className="text-[11px] text-neutral-400 leading-[1.4] mt-1">
                  {opt.description}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Search + Fuel Type + New Only Filter Row */}
        <div className="space-y-3 pt-1">
          <div className="flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="ecu-search-input"
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                aria-label="Search supported ECUs"
                placeholder="Search ECU, part #, or calibration ID (e.g. 89661-60F60, 89663-60A62, MED17)..."
                className="w-full h-11 pl-10 pr-4 rounded-xl bg-white border border-[#DCE0E5] text-[13.5px] text-[#0B0D11] placeholder:text-neutral-400 focus:outline-none focus:border-[#F97316] focus:ring-1 focus:ring-[#F97316]/50 transition-colors"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <div
                className="inline-flex items-center p-1 rounded-xl bg-white border border-[#DCE0E5]"
                role="group"
                aria-label="Filter by fuel or controller type"
              >
                {(['ALL', 'PETROL', 'DIESEL', 'TCU'] as const).map((fuel) => {
                  const active = fuelFilter === fuel;
                  const label =
                    fuel === 'ALL'
                      ? 'All'
                      : fuel === 'PETROL'
                        ? 'Petrol'
                        : fuel === 'DIESEL'
                          ? 'Diesel'
                          : 'TCU';
                  return (
                    <button
                      key={fuel}
                      type="button"
                      onClick={() => setFuelFilter(fuel)}
                      className={`h-8.5 px-3.5 rounded-lg text-[12.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#0B0B0D] text-white'
                          : 'text-[#4B5563] hover:text-[#0B0D11]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <label className="inline-flex items-center gap-2 h-11 px-3.5 rounded-xl bg-white border border-[#DCE0E5] text-[12.5px] font-semibold text-[#111827] cursor-pointer select-none whitespace-nowrap hover:border-[#F97316]/60 transition-colors">
                <input
                  type="checkbox"
                  checked={newOnly}
                  onChange={(e) => setNewOnly(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#F97316] cursor-pointer"
                />
                <span>New only</span>
                <span className="font-mono tabular-nums text-[11px] text-[#15803D] font-bold">
                  {TOTAL_NEW_ECU_COUNT}
                </span>
              </label>
            </div>
          </div>

          {/* Horizontal Scrollable 15-Brand Filter Bar (exact video pattern 00:30-00:43) */}
          <div className="flex items-center gap-2 overflow-x-auto pb-2 ztune-scroll-light">
            <button
              type="button"
              onClick={() => setSelectedBrand('ALL')}
              className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-[12.5px] font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                selectedBrand === 'ALL'
                  ? 'bg-[#0B0B0D] border-[#0B0B0D] text-white'
                  : 'bg-white border-[#DCE0E5] text-[#374151] hover:border-[#0B0B0D]/40 hover:text-[#0B0D11]'
              }`}
            >
              <span>All brands</span>
              <span
                className={`font-mono tabular-nums text-[11px] ${
                  selectedBrand === 'ALL' ? 'text-neutral-300' : 'text-neutral-400'
                }`}
              >
                {TOTAL_ECU_COUNT}
              </span>
            </button>

            {WEBSITE_BRANDS.map((brand) => {
              const active = selectedBrand === brand.id;
              return (
                <button
                  key={brand.id}
                  type="button"
                  onClick={() => setSelectedBrand(brand.id)}
                  className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-[12.5px] font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#0B0B0D] border-[#0B0B0D] text-white'
                      : 'bg-white border-[#DCE0E5] text-[#374151] hover:border-[#0B0B0D]/40 hover:text-[#0B0D11]'
                  }`}
                >
                  <span>{brand.name}</span>
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      active ? 'text-neutral-300' : 'text-neutral-400'
                    }`}
                  >
                    {brandCounts[brand.id] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Active Results Summary */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[#6B7280]">
            <span className="tabular-nums">
              Showing <strong className="text-[#0B0D11]">{visibleEcus.length}</strong> of{' '}
              <strong className="text-[#0B0D11]">{filteredEcus.length}</strong> matching ECUs
            </span>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-[12px] font-semibold text-[#EA580C] hover:text-[#C2410C] cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        </div>

        {/* 3-Column ECU Cards Grid */}
        {visibleEcus.length === 0 ? (
          <div className="rounded-2xl bg-white border border-[#E5E7EB] py-14 px-6 text-center">
            <div className="text-[15px] font-bold text-[#0B0D11]">
              No ECUs match your filter
            </div>
            <p className="text-[13px] text-[#6B7280] mt-1">
              Try a different ECU code such as EDC17CP14, MEDG17.9.8, SID807, or MEVD17.2.
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="mt-4 inline-flex items-center justify-center h-9 px-4 rounded-lg bg-[#0B0B0D] text-white text-[12.5px] font-semibold hover:bg-[#23262F] transition-colors cursor-pointer"
            >
              Reset all filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {visibleEcus.map((ecu) => {
              const supportedCount = countEcuOptions(ecu);
              const fuelLabelColor =
                ecu.fuel === 'DIESEL'
                  ? 'text-[#1D4ED8]'
                  : ecu.fuel === 'TCU'
                    ? 'text-[#7C3AED]'
                    : 'text-[#C2410C]';

              return (
                <article
                  key={ecu.id}
                  className="rounded-2xl bg-white border border-[#E5E7EB] hover:border-[#C7CCD6] p-4 flex flex-col justify-between transition-colors"
                >
                  <div>
                    {/* Card Header */}
                    <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#F0F1F4]">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="text-[15.5px] font-extrabold font-mono tracking-tight text-[#0B0D11] truncate">
                            {ecu.code}
                          </h4>
                          {ecu.isNew && (
                            <span className="text-[10px] font-extrabold text-[#15803D] tracking-wide">
                              NEW
                            </span>
                          )}
                        </div>
                        <p className="text-[12px] text-[#6B7280] mt-0.5 truncate">
                          {ecu.brandName}
                          {ecu.manufacturer ? ` · ${ecu.manufacturer}` : ''}
                        </p>
                        {(ecu.partNumber || ecu.calibrationNumber || ecu.moduleCode) && (
                          <p
                            className="text-[10.5px] font-mono text-[#4B5563] mt-0.5 truncate"
                            title={[
                              ecu.moduleCode ? `Module: ${ecu.moduleCode}` : null,
                              ecu.partNumber ? `Part #: ${ecu.partNumber}` : null,
                              ecu.calibrationNumber ? `Cal ID: ${ecu.calibrationNumber}` : null,
                              ecu.mcu ? `MCU: ${ecu.mcu}` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          >
                            {ecu.partNumber ? `HW ${ecu.partNumber}` : ecu.moduleCode}
                            {ecu.calibrationNumber ? ` · Cal ${ecu.calibrationNumber}` : ''}
                            {ecu.mcu ? ` · ${ecu.mcu}` : ''}
                          </p>
                        )}
                      </div>
                      <span
                        className={`text-[10.5px] font-extrabold font-mono tracking-wide shrink-0 ${fuelLabelColor}`}
                      >
                        {ecu.fuel}
                      </span>
                    </div>

                    {/* Custom Tune 4 + 3 Mini Artwork Grid */}
                    <div className="mt-3">
                      <div className="text-[10px] font-bold text-[#6B7280] tracking-wide mb-1.5">
                        Custom Tune
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {CUSTOM_OPTION_META.map((opt) => {
                          const price = ecu.customPrices[opt.key];
                          const supported = price !== undefined;
                          const eurPrice = supported ? usdToEur(price) : 0;
                          return (
                            <div
                              key={opt.key}
                              title={
                                supported
                                  ? `${opt.label}: €${eurPrice} (≈ $${price} USD)`
                                  : `${opt.label}: Not supported`
                              }
                              className={`relative aspect-[16/12] rounded-md overflow-hidden border ${
                                supported
                                  ? 'bg-[#0B0B0D] border-black/20'
                                  : 'bg-[#F3F4F6] border-[#E5E7EB]'
                              }`}
                            >
                              {supported && (
                                <img
                                  src={opt.imageUrl}
                                  alt=""
                                  aria-hidden="true"
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover opacity-80"
                                />
                              )}
                              <div
                                className={`absolute inset-0 flex flex-col justify-end p-1 leading-tight ${
                                  supported
                                    ? 'bg-linear-to-t from-black/90 via-black/45 to-transparent text-white'
                                    : 'text-[#9CA3AF]'
                                }`}
                              >
                                <span className="text-[7.5px] font-bold truncate">
                                  {opt.shortLabel}
                                </span>
                                <span className="text-[8px] font-mono tabular-nums font-extrabold">
                                  {supported ? `€${eurPrice}` : '—'}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Automatic Map 3x2 Dark Matrix */}
                    <div className="mt-3">
                      <div className="text-[10px] font-bold text-[#6B7280] tracking-wide mb-1.5">
                        Automatic Map
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {AUTO_OPTION_META.map((opt) => {
                          const price = ecu.autoPrices[opt.key];
                          const supported = price !== undefined;
                          const eurPrice = supported ? usdToEur(price) : 0;
                          return (
                            <div
                              key={opt.key}
                              title={
                                supported
                                  ? `${opt.label}: €${eurPrice} (≈ $${price} USD)`
                                  : `${opt.label}: Not supported`
                              }
                              className={`px-1.5 py-1.5 rounded-md text-center text-[8.5px] font-mono tabular-nums font-bold truncate ${
                                supported
                                  ? 'bg-[#111318] text-white'
                                  : 'bg-[#F3F4F6] text-[#9CA3AF] line-through'
                              }`}
                            >
                              {supported
                                ? `${opt.label.replace(' OFF', '')} · €${eurPrice}`
                                : opt.label}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="mt-3.5 pt-2.5 border-t border-[#F0F1F4] flex items-center justify-between gap-2 text-[11px] text-[#6B7280]">
                    <span className="tabular-nums truncate">
                      {supportedCount} of {TOTAL_TUNE_FUNCTIONS} options · BASIC per file
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveEcu(ecu)}
                      className="inline-flex items-center gap-1 font-bold text-[#0B0D11] hover:text-[#EA580C] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <span>Details</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Show All / Collapse Toggle when browsing unfiltered catalog */}
        {!hasActiveFilter && filteredEcus.length > DEFAULT_VISIBLE_LIMIT && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setShowAll((prev) => !prev)}
              className="inline-flex items-center gap-2 h-11 px-6 rounded-xl bg-white hover:bg-[#0B0B0D] text-[#0B0D11] hover:text-white border border-[#DCE0E5] hover:border-[#0B0B0D] text-[13.5px] font-bold transition-colors cursor-pointer"
            >
              {showAll ? (
                <>
                  <ChevronUp className="w-4 h-4" />
                  <span>Show fewer ECUs</span>
                </>
              ) : (
                <>
                  <ChevronDown className="w-4 h-4" />
                  <span>Show all {filteredEcus.length} supported ECUs</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* ECU Detail & Plan Pricing Modal */}
      {activeEcu && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setActiveEcu(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ecu-detail-title"
            className="w-full max-w-[640px] max-h-[88vh] rounded-2xl bg-white text-[#0B0D11] border border-[#E5E7EB] shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="px-6 py-4 bg-[#0B0B0D] text-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3
                    id="ecu-detail-title"
                    className="text-[18px] font-extrabold font-mono tracking-tight truncate"
                  >
                    {activeEcu.code}
                  </h3>
                  {activeEcu.isNew && (
                    <span className="text-[10.5px] font-extrabold text-[#4ADE80]">
                      NEW
                    </span>
                  )}
                </div>
                <p className="text-[12px] text-neutral-400 mt-0.5">
                  {activeEcu.brandName} · {activeEcu.fuel} ·{' '}
                  {countEcuOptions(activeEcu)} of {TOTAL_TUNE_FUNCTIONS} supported functions
                </p>
                {(activeEcu.partNumber || activeEcu.calibrationNumber || activeEcu.mcu) && (
                  <p className="text-[11px] font-mono text-neutral-300 mt-1 truncate">
                    {[
                      activeEcu.partNumber ? `Part #: ${activeEcu.partNumber}` : null,
                      activeEcu.calibrationNumber ? `Cal ID: ${activeEcu.calibrationNumber}` : null,
                      activeEcu.mcu ? activeEcu.mcu : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveEcu(null)}
                aria-label="Close ECU details"
                className="w-8 h-8 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto ztune-scroll-light space-y-5">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12.5px]">
                  <thead>
                    <tr className="border-b border-[#E5E7EB] text-[11px] font-bold text-[#6B7280]">
                      <th className="py-2 pr-3">Function</th>
                      <th className="py-2 px-3">BASIC</th>
                      <th className="py-2 px-3 text-[#EA580C]">ADVANCED</th>
                      <th className="py-2 pl-3">SELECTED CAR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F1F4]">
                    {CUSTOM_OPTION_META.map((opt) => {
                      const price = activeEcu.customPrices[opt.key];
                      const supported = price !== undefined;
                      const eurPrice = supported ? usdToEur(price) : 0;
                      const advUsd = supported ? Math.max(1, Math.round(price * 0.6)) : 0;
                      const advEur = supported ? Math.max(1, Math.round(eurPrice * 0.6)) : 0;
                      return (
                        <tr key={opt.key} className={supported ? '' : 'opacity-45'}>
                          <td className="py-2 pr-3 font-semibold text-[#0B0D11]">
                            {opt.label}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums">
                            {supported ? (
                              <>
                                €{eurPrice}{' '}
                                <span className="text-[11px] text-[#6B7280]">(${price})</span>
                              </>
                            ) : (
                              'Not supported'
                            )}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums font-bold text-[#EA580C]">
                            {supported ? (
                              <>
                                €{advEur}{' '}
                                <span className="text-[11px] font-normal text-[#6B7280]">
                                  (${advUsd} · -40%)
                                </span>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2 pl-3 text-[#15803D] font-semibold">
                            {supported ? 'Included (10/day)' : '—'}
                          </td>
                        </tr>
                      );
                    })}
                    {AUTO_OPTION_META.map((opt) => {
                      const price = activeEcu.autoPrices[opt.key];
                      const supported = price !== undefined;
                      const freeInAdv = opt.key === 'immo' || opt.key === 'dtc';
                      const eurPrice = supported ? usdToEur(price) : 0;
                      const advUsd = supported ? Math.max(1, Math.round(price * 0.6)) : 0;
                      const advEur = supported ? Math.max(1, Math.round(eurPrice * 0.6)) : 0;
                      return (
                        <tr key={opt.key} className={supported ? '' : 'opacity-45'}>
                          <td className="py-2 pr-3 font-semibold text-[#0B0D11]">
                            {opt.label}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums">
                            {supported ? (
                              <>
                                €{eurPrice}{' '}
                                <span className="text-[11px] text-[#6B7280]">(${price})</span>
                              </>
                            ) : (
                              'Not supported'
                            )}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums font-bold text-[#15803D]">
                            {!supported ? (
                              '—'
                            ) : freeInAdv ? (
                              'FREE unlimited'
                            ) : (
                              <>
                                €{advEur}{' '}
                                <span className="text-[11px] font-normal text-[#6B7280]">
                                  (${advUsd} · -40%)
                                </span>
                              </>
                            )}
                          </td>
                          <td className="py-2 pl-3 text-[#15803D] font-semibold">
                            {supported ? (
                              <span className="inline-flex items-center gap-1">
                                <Check className="w-3.5 h-3.5" />
                                Unlimited
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <p className="text-[11px] text-[#6B7280] font-mono tabular-nums">
                Prices converted to EUR (€) from USD ($) at 1 EUR ≈ ${EUR_TO_USD_RATE.toFixed(2)} USD.
              </p>

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-[#E5E7EB]">
                <button
                  type="button"
                  onClick={onDownloadPackage}
                  disabled={downloadingPackage}
                  className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#0B0D11] text-[12.5px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                >
                  {downloadingPackage ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {downloadingPackage ? 'Verifying ZIP...' : 'Download Windows package'}
                  </span>
                </button>
                <a
                  href={getWorkspaceUrl(activeEcu.workspaceEcuId ?? activeEcu.code)}
                  target={isEmbeddedInIframe() ? '_blank' : undefined}
                  rel={isEmbeddedInIframe() ? 'noopener noreferrer' : undefined}
                  onClick={(e) => {
                    const ecuTarget = activeEcu.workspaceEcuId ?? activeEcu.code;
                    setActiveEcu(null);
                    if (!isEmbeddedInIframe()) {
                      e.preventDefault();
                      onOpenWebApp(ecuTarget);
                    }
                  }}
                  className="inline-flex items-center gap-2 h-10 px-5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[12.5px] font-bold transition-colors cursor-pointer"
                >
                  <span>Open in Web App</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
