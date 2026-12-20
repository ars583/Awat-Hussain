import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Pencil,
  Plus,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { CAR_BRANDS } from '../../data/ecuCatalog';
import { BrandId, EcuDefinition } from '../../types/ztune';

interface CatalogSidebarProps {
  selectedBrandId: BrandId | null;
  selectedEcuId: string;
  liveEcus?: EcuDefinition[];
  isAdmin?: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onSelectEcu: (ecu: EcuDefinition) => void;
  onOpenUpload: () => void;
  onOpenProjects: () => void;
  onAdminEditEcu?: (ecu: EcuDefinition) => void;
  onAdminAddEcu?: () => void;
}

export const CatalogSidebar: React.FC<CatalogSidebarProps> = React.memo(({
  selectedBrandId,
  selectedEcuId,
  liveEcus = [],
  isAdmin = false,
  mobileOpen = false,
  onCloseMobile,
  onSelectEcu,
  onOpenUpload,
  onOpenProjects,
  onAdminEditEcu,
  onAdminAddEcu,
}) => {
  const [expandedBrand, setExpandedBrand] = useState<BrandId | null>(selectedBrandId);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (selectedBrandId) {
      setExpandedBrand(selectedBrandId);
    }
  }, [selectedBrandId]);

  const brandsWithLive = useMemo(() => {
    if (liveEcus.length === 0) return CAR_BRANDS;
    return CAR_BRANDS.map((brand) => {
      const additions = liveEcus.filter((e) => e.brandId === brand.id);
      if (additions.length === 0) return brand;
      const seen = new Set(brand.ecus.map((e) => e.id.toLowerCase()));
      const uniqueAdditions: typeof additions = [];
      for (const a of additions) {
        const key = a.id.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        uniqueAdditions.push(a);
      }
      if (uniqueAdditions.length === 0) return brand;
      return { ...brand, ecus: [...uniqueAdditions, ...brand.ecus] };
    });
  }, [liveEcus]);

  const totalEcuCount = useMemo(
    () => brandsWithLive.reduce((sum, b) => sum + b.ecus.length, 0),
    [brandsWithLive]
  );

  const normalizedQuery = query.trim().toLowerCase();

  const filteredBrands = useMemo(() => {
    if (!normalizedQuery) return brandsWithLive;
    return brandsWithLive
      .map((brand) => {
        const brandMatch = brand.name.toLowerCase().includes(normalizedQuery);
        if (brandMatch) return brand;
        const matchedEcus = brand.ecus.filter((e) => {
          const hay = [
            e.displayName,
            e.id,
            e.partNumber ?? '',
            e.mcu ?? '',
            e.manufacturer ?? '',
            e.vehicleLabel,
            e.engineLabel,
            e.categoryLabel ?? '',
          ]
            .join(' ')
            .toLowerCase();
          return hay.includes(normalizedQuery);
        });
        if (matchedEcus.length === 0) return null;
        return { ...brand, ecus: matchedEcus };
      })
      .filter((b): b is NonNullable<typeof b> => b !== null);
  }, [brandsWithLive, normalizedQuery]);

  const sidebarContent = (
    <aside className="flex flex-col h-full w-[264px] bg-[#0F1216] text-slate-200 border-r border-white/10 shrink-0 select-none">
      {/* Header & quick actions */}
      <div className="p-4 border-b border-white/[0.08]">
        <div className="flex items-center justify-between mb-3">
          <div>
            <div className="text-[13px] font-semibold text-white">ECU Catalog</div>
            <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
              {CAR_BRANDS.length} brands · {totalEcuCount} definitions
            </div>
          </div>
          {mobileOpen && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close catalog"
              className="lg:hidden p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onOpenUpload();
              onCloseMobile?.();
            }}
            className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenProjects();
              onCloseMobile?.();
            }}
            className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-slate-200 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap"
            title="Saved projects"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Projects</span>
          </button>
        </div>

        {/* Search input */}
        <div className="relative mt-3">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search brand, ECU, part no…"
            className="w-full h-9 pl-8 pr-7 rounded-lg bg-white/[0.05] border border-white/[0.09] text-[12px] text-white placeholder:text-slate-500 focus:outline-none focus:border-orange-500/70"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Brand accordion */}
      <div className="flex-1 overflow-y-auto ztune-scroll-dark py-2 px-2">
        {filteredBrands.length === 0 ? (
          <div className="px-3 py-8 text-center text-[12px] text-slate-500">
            No matching ECU definitions.
          </div>
        ) : (
          filteredBrands.map((brand) => {
            const isExpanded = Boolean(normalizedQuery) || expandedBrand === brand.id;
            const hasSelected = selectedBrandId === brand.id;
            return (
              <div key={brand.id} className="mb-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedBrand((prev) => (prev === brand.id ? null : brand.id))
                  }
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                    hasSelected
                      ? 'bg-white/[0.08] text-white'
                      : 'text-slate-300 hover:bg-white/[0.04] hover:text-white'
                  }`}
                >
                  <span className="text-[12.5px] font-medium truncate">
                    {brand.name}
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {brand.ecus.length}
                    </span>
                    {isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                    )}
                  </span>
                </button>

                {isExpanded && (
                  <div className="pl-2.5 pr-1 py-1 space-y-0.5">
                    {brand.ecus.map((ecu) => {
                      const isSelected = selectedEcuId === ecu.id;
                      return (
                        <div
                          key={ecu.id}
                          className={`group flex items-center justify-between gap-1 rounded-md px-2 py-1.5 transition-colors ${
                            isSelected
                              ? 'bg-orange-600/20 text-white'
                              : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectEcu(ecu);
                              onCloseMobile?.();
                            }}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div className="text-[12px] font-medium truncate leading-snug">
                              {ecu.displayName}
                            </div>
                            <div className="text-[10.5px] font-mono text-slate-500 truncate">
                              {ecu.moduleCategory === 'TCU' ? 'TCU' : ecu.fuelType}
                              {ecu.mcu ? ` · ${ecu.mcu}` : ''}
                            </div>
                          </button>
                          {isAdmin && onAdminEditEcu && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onAdminEditEcu(ecu);
                              }}
                              title="Edit ECU definition"
                              className="opacity-0 group-hover:opacity-100 p-1 rounded text-slate-400 hover:text-orange-400 transition-opacity cursor-pointer"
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
          })
        )}
      </div>

      {/* Admin add definition footer */}
      {isAdmin && onAdminAddEcu && (
        <div className="p-3 border-t border-white/[0.08]">
          <button
            type="button"
            onClick={() => {
              onAdminAddEcu();
              onCloseMobile?.();
            }}
            className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 hover:border-orange-500/60 text-[12px] font-medium text-slate-200 hover:text-white transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Live ECU Definition</span>
          </button>
        </div>
      )}
    </aside>
  );

  return (
    <>
      <div className="hidden lg:flex h-full shrink-0">{sidebarContent}</div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
});
