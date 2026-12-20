import React, { useEffect, useRef } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Crown,
  Download,
  ExternalLink,
  FolderOpen,
  Laptop,
  LogOut,
  Menu,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { ChecksumSafetyStatus } from '../../engines';
import { PlanTier } from '../../types/ztune';

export type WorkspaceTab = 'workbench' | 'dtc' | 'checksum' | 'activity';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenMobileSidebar: () => void;
  hasFile: boolean;
  fileName: string;
  ecuLabel: string;
  dtcDisabledCount: number;
  checksumValid: boolean;
  checksumUnsupported: boolean;
  checksumProfessionalExt: boolean;
  checksumSafetyStatus?: ChecksumSafetyStatus;
  canExport: boolean;
  isOnline: boolean;
  soundEnabled: boolean;
  plan: PlanTier;
  tokens: number;
  userDisplayName: string;
  userEmail: string;
  userInitials: string;
  isAdmin: boolean;
  pendingCount: number;
  hasUpdateBadge: boolean;
  canInstallPwa: boolean;
  isPwaInstalled: boolean;
  downloadingPkg: boolean;
  onOpenUpload: () => void;
  onOpenExport: () => void;
  onOpenSafety: () => void;
  onOpenFilesLibrary: () => void;
  onOpenUpdates: () => void;
  onOpenAdminCustomers: () => void;
  onOpenWindowsGuide: () => void;
  onOpenWebsite: () => void;
  onDownloadPackage: () => void;
  onInstallPwa: () => void;
  onToggleSound: () => void;
  onCheckUpdates: () => void;
  onSignOut: () => void;
}

const NAV_TABS: { id: WorkspaceTab; label: string }[] = [
  { id: 'workbench', label: 'Workbench' },
  { id: 'dtc', label: 'DTC Codes' },
  { id: 'checksum', label: 'Checksum' },
  { id: 'activity', label: 'Activity' },
];

export const TopBar: React.FC<TopBarProps> = React.memo(({
  activeTab,
  onSelectTab,
  onOpenMobileSidebar,
  hasFile,
  fileName,
  ecuLabel,
  dtcDisabledCount,
  checksumValid,
  checksumUnsupported,
  checksumProfessionalExt,
  canExport,
  isOnline,
  soundEnabled,
  plan,
  tokens,
  userDisplayName,
  userEmail,
  userInitials,
  isAdmin,
  pendingCount,
  hasUpdateBadge,
  canInstallPwa,
  isPwaInstalled,
  downloadingPkg,
  onOpenUpload,
  onOpenExport,
  onOpenSafety,
  onOpenFilesLibrary,
  onOpenUpdates,
  onOpenAdminCustomers,
  onOpenWindowsGuide,
  onOpenWebsite,
  onDownloadPackage,
  onInstallPwa,
  onToggleSound,
  onCheckUpdates,
  onSignOut,
}) => {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  return (
    <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-6 shrink-0 z-30">
      {/* Zone 1: Brand mark & mobile rail trigger */}
      <div className="flex items-center gap-3 min-w-0 shrink-0">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          aria-label="Open ECU catalog"
          className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
        >
          <Menu className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('workbench')}
          className="text-[15px] font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 rounded"
        >
          ATunerMasterProByAWAT
        </button>
      </div>

      {/* Zone 2: Clean single-line navigation tabs */}
      <nav
        aria-label="Workspace sections"
        className="hidden md:flex items-center gap-6 shrink-0"
      >
        {NAV_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative py-4 text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none ${
                isActive
                  ? 'text-slate-900'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <span>{tab.label}</span>
              {tab.id === 'dtc' && hasFile && dtcDisabledCount > 0 && (
                <span className="ml-1.5 font-mono tabular-nums text-[11px] text-slate-500">
                  {dtcDisabledCount}
                </span>
              )}
              {tab.id === 'checksum' && hasFile && (
                <span
                  className={`ml-1.5 font-mono text-[11px] ${
                    checksumValid
                      ? 'text-emerald-700'
                      : checksumProfessionalExt
                        ? 'text-amber-700'
                        : 'text-red-700'
                  }`}
                >
                  {checksumValid ? 'OK' : checksumProfessionalExt ? 'PRO' : checksumUnsupported ? '—' : '!'}
                </span>
              )}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2px] bg-orange-600 rounded-t-full"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single primary action + compact account menu */}
      <div className="flex items-center gap-2.5 shrink-0">
        {!isOnline && (
          <span
            title="Offline mode"
            className="hidden sm:inline-flex items-center gap-1.5 text-[12px] font-medium text-amber-700 whitespace-nowrap"
          >
            <WifiOff className="w-3.5 h-3.5" />
            Offline
          </span>
        )}

        {isAdmin && (
          <button
            type="button"
            onClick={onOpenAdminCustomers}
            className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border text-[12.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              pendingCount > 0
                ? 'border-orange-300 bg-orange-50 text-orange-800 hover:bg-orange-100'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>Approvals</span>
            {pendingCount > 0 && (
              <span className="font-mono tabular-nums font-bold">
                ({pendingCount})
              </span>
            )}
          </button>
        )}

        {hasFile ? (
          <button
            type="button"
            onClick={onOpenExport}
            className={`inline-flex items-center gap-2 h-9 px-4 rounded-lg text-[13px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
              canExport
                ? 'bg-orange-600 text-white hover:bg-orange-700'
                : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export .bin</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenUpload}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[13px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Open ECU File</span>
          </button>
        )}

        {/* Account & utility menu */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label="Account and tools menu"
            aria-expanded={menuOpen}
            className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[12px] font-bold text-slate-800 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          >
            {userInitials}
            {(hasUpdateBadge || (isAdmin && pendingCount > 0)) && (
              <span
                aria-hidden="true"
                className="sr-only"
              >
                Updates available
              </span>
            )}
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-[calc(100%+8px)] w-64 rounded-xl bg-white border border-slate-200 shadow-lg py-2 z-50">
              <div className="px-4 py-2.5 border-b border-slate-100">
                <div className="text-[13px] font-semibold text-slate-900 truncate">
                  {userDisplayName}
                </div>
                <div className="text-[12px] text-slate-500 truncate mt-0.5">
                  {userEmail}
                </div>
                <div className="flex items-center gap-2 text-[12px] text-slate-600 mt-2 font-mono tabular-nums">
                  <Crown className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                  <span>{plan === 'pro' ? 'Pro' : 'Standard'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{tokens.toLocaleString()} cr</span>
                </div>
              </div>

              {hasFile && (
                <div className="px-4 py-2 border-b border-slate-100 text-[11px] text-slate-500">
                  <div className="truncate font-mono text-slate-700">{fileName}</div>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    {checksumValid ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                    ) : checksumProfessionalExt ? (
                      <Wrench className="w-3 h-3 text-amber-600 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3 h-3 text-red-600 shrink-0" />
                    )}
                    <span className="truncate">{ecuLabel}</span>
                  </div>
                </div>
              )}

              <div className="py-1 border-b border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenFilesLibrary();
                  }}
                  className="w-full px-4 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4 text-slate-400" />
                  <span>Saved Projects</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSafety();
                  }}
                  className="w-full px-4 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-slate-400" />
                  <span>Safety &amp; Backups</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenUpdates();
                  }}
                  className="w-full px-4 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50 flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <Sparkles className="w-4 h-4 text-slate-400" />
                    <span>ECU Updates</span>
                  </span>
                  {hasUpdateBadge && (
                    <span className="text-[11px] font-medium text-orange-600">New</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onCheckUpdates();
                  }}
                  className="w-full px-4 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4 text-slate-400" />
                  <span>Check for Updates</span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenAdminCustomers();
                    }}
                    className="w-full px-4 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50 flex items-center justify-between cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <ShieldCheck className="w-4 h-4 text-orange-600" />
                      <span>Customers</span>
                    </span>
                    {pendingCount > 0 && (
                      <span className="font-mono tabular-nums text-[11px] font-semibold text-orange-600">
                        {pendingCount}
                      </span>
                    )}
                  </button>
                )}
              </div>

              <div className="py-1 border-b border-slate-100">
                <button
                  type="button"
                  onClick={onToggleSound}
                  className="w-full px-4 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50 flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    {soundEnabled ? (
                      <Volume2 className="w-4 h-4 text-slate-400" />
                    ) : (
                      <VolumeX className="w-4 h-4 text-slate-400" />
                    )}
                    <span>Audio Feedback</span>
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    {soundEnabled ? 'ON' : 'OFF'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenWindowsGuide();
                  }}
                  className="w-full px-4 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                >
                  <Laptop className="w-4 h-4 text-slate-400" />
                  <span>Windows Desktop App</span>
                </button>
                {canInstallPwa && !isPwaInstalled && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onInstallPwa();
                    }}
                    className="w-full px-4 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-slate-400" />
                    <span>Install Web App</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={downloadingPkg}
                  onClick={() => {
                    setMenuOpen(false);
                    onDownloadPackage();
                  }}
                  className="w-full px-4 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-4 h-4 text-slate-400" />
                  <span>{downloadingPkg ? 'Preparing Package…' : 'Download Package'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenWebsite();
                  }}
                  className="w-full px-4 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                >
                  <ExternalLink className="w-4 h-4 text-slate-400" />
                  <span>Product Overview</span>
                </button>
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onSignOut();
                  }}
                  className="w-full px-4 py-2 text-left text-[13px] text-red-700 hover:bg-red-50 flex items-center gap-2.5 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
});
