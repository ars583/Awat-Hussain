import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Cloud, Upload } from 'lucide-react';
import { AdminCustomersModal } from './components/AdminCustomersModal';
import { AuthAccessGate } from './components/AuthAccessGate';
import { CheckoutSaveModal } from './components/CheckoutSaveModal';
import { ChecksumModal } from './components/ChecksumModal';
import { CustomTuneModal } from './components/CustomTuneModal';
import { EcuUpdateModal } from './components/EcuUpdateModal';
import { OriginalFilesModal } from './components/OriginalFilesModal';
import { RomChecksumModal } from './components/RomChecksumModal';
import { SafetyComplianceModal } from './components/SafetyComplianceModal';
import { WindowsLaptopModal } from './components/WindowsLaptopModal';
import { MarketingWebsite } from './components/website/MarketingWebsite';
import { ActivityRail } from './components/workspace/ActivityRail';
import { CatalogSidebar } from './components/workspace/CatalogSidebar';
import { ChecksumPanel } from './components/workspace/ChecksumPanel';
import { DtcPanel } from './components/workspace/DtcPanel';
import { FileDropHero } from './components/workspace/FileDropHero';
import { TopBar, WorkspaceTab } from './components/workspace/TopBar';
import { TuningPanel } from './components/workspace/TuningPanel';
import { WorkspaceOverview } from './components/workspace/WorkspaceOverview';
import { findEcuById } from './data/ecuCatalog';
import { useAppUpdater } from './hooks/useAppUpdater';
import { LiveEcuDoc, useLiveCatalogUpdates } from './hooks/useLiveCatalogUpdates';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall';
import { useZTuneWorkspace } from './hooks/useZTuneWorkspace';
import { CustomTuneKey, EcuDefinition } from './types/ztune';
import { calculateDtcStats } from './utils/checksumEngine';
import { downloadLocalPackage } from './utils/downloadPackage';
import { playTone } from './utils/sound';
import { navigateToWorkspaceInSameApp } from './utils/workspaceUrl';

export default function App() {
  // Launch straight into the fresh workspace software by default
  const [appView, setAppView] = useState<'workspace' | 'website'>('workspace');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('workbench');

  const ws = useZTuneWorkspace({
    dtcScanEnabled: activeTab === 'dtc' || activeTab === 'workbench',
  });
  const pwa = usePWAInstall();
  const isOnline = useOnlineStatus();
  const updater = useAppUpdater();
  const liveCatalog = useLiveCatalogUpdates({
    authReady: ws.authReady,
    user: ws.user,
    enabled: ws.accessGranted,
    onNewLiveRelease: (rel) => {
      ws.showToast(
        `Live Update v${rel.version}: ${rel.ecu || rel.title}`,
        `${rel.brand} · Available now`,
        'info'
      );
    },
  });

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [downloadingPkg, setDownloadingPkg] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [pendingEcuLaunch, setPendingEcuLaunch] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const ecu = new URLSearchParams(window.location.search).get('ecu')?.trim();
    return ecu ? ecu : null;
  });

  // Modal state
  const [fixingChecksumOpen, setFixingChecksumOpen] = useState(false);
  const [romChecksumModalOpen, setRomChecksumModalOpen] = useState(false);
  const [editingTuneKey, setEditingTuneKey] = useState<CustomTuneKey | null>(null);
  const [filesModalOpen, setFilesModalOpen] = useState(false);
  const [checkoutModalOpen, setCheckoutModalOpen] = useState(false);
  const [checkoutInitialTab, setCheckoutInitialTab] = useState<'summary' | 'diff' | 'orders'>('summary');
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [windowsModalOpen, setWindowsModalOpen] = useState(false);
  const [safetyModalOpen, setSafetyModalOpen] = useState(false);
  const [safetyModalTab, setSafetyModalTab] = useState<'gate' | 'compliance' | 'backups'>('gate');
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateModalInitialTab, setUpdateModalInitialTab] = useState<'all' | 'publish'>('all');
  const [adminEditTarget, setAdminEditTarget] = useState<{
    ecu?: EcuDefinition;
    liveDoc?: LiveEcuDoc;
  } | null>(null);

  // Wire live binary resolver into workspace hook
  const registerLookup = ws.registerLiveBinaryLookup;
  const resolveOfficial = liveCatalog.resolveOfficialLiveEcu;
  const resolveByDocId = liveCatalog.resolveLiveEcuByDocId;
  useEffect(() => {
    registerLookup({
      resolveOfficialByEcuId: resolveOfficial,
      resolveByDocId,
    });
  }, [registerLookup, resolveOfficial, resolveByDocId]);

  // Hydrate binary bytes when switching active project
  const hydrateActiveBinary = ws.hydrateActiveProjectBinary;
  const activeProjId = ws.activeProject.id;
  const activeProjEcu = ws.activeProject.ecuId;
  const activeProjFileName = ws.activeProject.fileName;
  const activeProjFileSize = ws.activeProject.fileSizeBytes;
  useEffect(() => {
    if (!ws.accessGranted || !ws.profileReady || !activeProjId) return;
    void hydrateActiveBinary(
      activeProjId,
      activeProjEcu,
      activeProjFileName,
      activeProjFileSize
    );
  }, [
    ws.accessGranted,
    ws.profileReady,
    activeProjId,
    activeProjEcu,
    activeProjFileName,
    activeProjFileSize,
    liveCatalog.officialBinaryDocByEcuId,
    hydrateActiveBinary,
  ]);

  // Optional ?ecu= deep link launch
  const selectEcuFn = ws.selectEcu;
  useEffect(() => {
    if (!pendingEcuLaunch || appView !== 'workspace' || !ws.accessGranted || !ws.profileReady) return;
    const match = findEcuById(pendingEcuLaunch);
    if (match && match.id.toLowerCase() === pendingEcuLaunch.toLowerCase()) {
      void selectEcuFn(match);
    }
    setPendingEcuLaunch(null);
    if (typeof window !== 'undefined' && window.location.search) {
      const cleaned = new URL(window.location.href);
      cleaned.searchParams.delete('ecu');
      window.history.replaceState(null, '', cleaned.pathname + cleaned.search + cleaned.hash);
    }
  }, [pendingEcuLaunch, appView, ws.accessGranted, ws.profileReady, selectEcuFn]);

  useEffect(() => {
    if (!ws.isAdmin && adminModalOpen) {
      setAdminModalOpen(false);
    }
  }, [ws.isAdmin, adminModalOpen]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = 'ATunerMasterProByAWAT — ECU Tuning & Checksum Suite';
  }, []);

  const handleUploadFile = async (file: File) => {
    if (file.size <= 0) {
      ws.showToast('Import failed', 'Selected file is empty', 'error');
      return;
    }
    if (file.size > 16 * 1024 * 1024) {
      ws.showToast('Import failed', 'ECU file exceeds 16 MB maximum flash size', 'error');
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    await ws.uploadBinaryFile(file.name, bytes);
    setActiveTab('workbench');
  };

  const handleTriggerUpload = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleInstallPwa = useCallback(async () => {
    const accepted = await pwa.install();
    if (accepted) {
      ws.showToast('App installed', 'ATunerMasterProByAWAT added to your device', 'success');
    }
  }, [pwa.install, ws.showToast]);

  const handleDownloadPackage = useCallback(async () => {
    if (downloadingPkg) return;
    setDownloadingPkg(true);
    try {
      await downloadLocalPackage(ws.showToast);
    } finally {
      setDownloadingPkg(false);
    }
  }, [downloadingPkg, ws.showToast]);

  const handleCheckForUpdates = useCallback(async () => {
    const result = await updater.checkForUpdates(true);
    if (result === 'updated') {
      ws.showToast('Update available', 'New ECU database version ready', 'info');
    } else if (result === 'offline') {
      ws.showToast('Offline', 'Reconnect to check for updates', 'info');
    } else {
      ws.showToast(
        'Up to date',
        `v${updater.currentRelease.version} · ${updater.currentRelease.ecuCount} ECU definitions`,
        'success'
      );
    }
  }, [updater.checkForUpdates, updater.currentRelease.ecuCount, updater.currentRelease.version, ws.showToast]);

  const handleOpenUpdateDetails = useCallback(() => {
    updater.markNewFilesSeen();
    liveCatalog.markLiveUpdatesSeen();
    setAdminEditTarget(null);
    setUpdateModalInitialTab('all');
    setUpdateModalOpen(true);
  }, [updater.markNewFilesSeen, liveCatalog.markLiveUpdatesSeen]);

  const openAdminEcuEditor = useCallback(
    (target: { ecu?: EcuDefinition; liveDoc?: LiveEcuDoc } | null = null) => {
      if (!ws.isAdmin) return;
      updater.markNewFilesSeen();
      liveCatalog.markLiveUpdatesSeen();
      setAdminEditTarget(target);
      setUpdateModalInitialTab('publish');
      setUpdateModalOpen(true);
    },
    [ws.isAdmin, updater.markNewFilesSeen, liveCatalog.markLiveUpdatesSeen]
  );

  const openWorkspaceFromWebsite = (ecuCode?: string) => {
    navigateToWorkspaceInSameApp(ecuCode, (code) => {
      if (code) setPendingEcuLaunch(code);
      setAppView('workspace');
    });
  };

  const hasAnyFileOpen = ws.hasActiveProject || ws.hasUploadedBinary;
  const isChecksumProExt = Boolean(
    hasAnyFileOpen && ws.hasUploadedBinary && ws.safetyReport.provisionalSupported
  );
  const isChecksumUnsupported =
    hasAnyFileOpen &&
    ws.hasUploadedBinary &&
    ws.safetyReport.checksumStatus === 'CHECKSUM UNSUPPORTED' &&
    !isChecksumProExt;
  const isChecksumValid =
    hasAnyFileOpen &&
    ws.activeProject.checksumStatus === 'correct' &&
    (!ws.hasUploadedBinary || ws.safetyReport.checksumStatus === 'CHECKSUM VALID');
  const canExportFile = hasAnyFileOpen && (isChecksumValid || isChecksumProExt);
  const canEnableProExt =
    hasAnyFileOpen &&
    ws.hasUploadedBinary &&
    ws.safetyReport.identification.identified &&
    ws.safetyReport.fileValidityStatus === 'FILE VALID' &&
    ws.safetyReport.hardwareStatus === 'HARDWARE COMPATIBLE';

  const dtcStats = useMemo(() => calculateDtcStats(ws.activeProject), [ws.activeProject]);

  const handleOpenMobileSidebar = useCallback(() => setMobileSidebarOpen(true), []);
  const handleCloseMobileSidebar = useCallback(() => setMobileSidebarOpen(false), []);
  const handleOpenFilesLibrary = useCallback(() => setFilesModalOpen(true), []);
  const handleOpenSafetyGate = useCallback(() => {
    setSafetyModalTab('gate');
    setSafetyModalOpen(true);
  }, []);
  const handleOpenAdminCustomers = useCallback(() => setAdminModalOpen(true), []);
  const handleOpenWindowsGuide = useCallback(() => setWindowsModalOpen(true), []);
  const handleOpenWebsite = useCallback(() => setAppView('website'), []);
  const handleOpenFixChecksum = useCallback(() => setFixingChecksumOpen(true), []);
  const handleOpenRomTool = useCallback(() => setRomChecksumModalOpen(true), []);
  const handleSelectEcu = useCallback(
    (ecu: EcuDefinition) => {
      void ws.selectEcu(ecu);
      setActiveTab('workbench');
    },
    [ws.selectEcu]
  );
  const handleAdminEditEcu = useCallback(
    (ecu: EcuDefinition) => {
      openAdminEcuEditor({
        ecu,
        liveDoc: liveCatalog.resolveOfficialLiveEcu(ecu.id) ?? undefined,
      });
    },
    [liveCatalog.resolveOfficialLiveEcu, ws.isAdmin]
  );
  const handleAdminAddEcu = useCallback(() => openAdminEcuEditor(null), [ws.isAdmin]);
  const handleLockedSolutionClick = useCallback(
    (label: string, reason?: string) => {
      playTone(ws.profile.soundEnabled, 'locked');
      ws.showToast(`${label} unavailable`, reason ?? 'Not applicable to this ECU or plan tier', 'info');
    },
    [ws.profile.soundEnabled, ws.showToast]
  );
  const handleEditCustomTune = useCallback((key: CustomTuneKey) => setEditingTuneKey(key), []);
  const handleDeleteActiveProject = useCallback(
    () => void ws.deleteProject(ws.activeProject.id),
    [ws.deleteProject, ws.activeProject.id]
  );
  const handleResetStock = useCallback(() => void ws.resetProjectToStock(), [ws.resetProjectToStock]);
  const handleToggleSound = useCallback(() => void ws.toggleSound(), [ws.toggleSound]);
  const handleSignOutClick = useCallback(() => void ws.handleSignOut(), [ws.handleSignOut]);
  const handleDownloadPackageClick = useCallback(() => void handleDownloadPackage(), [handleDownloadPackage]);
  const handleInstallPwaClick = useCallback(() => void handleInstallPwa(), [handleInstallPwa]);
  const handleCheckUpdatesClick = useCallback(() => void handleCheckForUpdates(), [handleCheckForUpdates]);
  const handleToggleProfessionalExt = useCallback(
    (enabled: boolean) => void ws.setProvisionalExternalFlasher(enabled),
    [ws.setProvisionalExternalFlasher]
  );

  const handleQuickExport = useCallback(() => {
    if (!canExportFile) {
      playTone(ws.profile.soundEnabled, 'locked');
      setActiveTab('checksum');
      ws.showToast(
        'Checksum required',
        'Verify or correct checksum before exporting',
        'error'
      );
      return;
    }
    setCheckoutInitialTab('summary');
    setCheckoutModalOpen(true);
  }, [canExportFile, ws.profile.soundEnabled, ws.showToast]);

  const workspaceReady = ws.accessGranted && ws.profileReady;

  const renderWorkspaceShell = (embedded: boolean) => {
    if (!workspaceReady) {
      return (
        <AuthAccessGate
          accessState={ws.accessGranted ? 'loading' : ws.accessState}
          userEmail={ws.user?.email ?? null}
          userDisplayName={ws.user?.displayName ?? null}
          authBusy={ws.authBusy}
          syncError={ws.syncError}
          registration={ws.registration}
          submittingReg={ws.submittingReg}
          onSignIn={() => void ws.handleSignIn()}
          onSignOut={() => void ws.handleSignOut()}
          onRetrySync={ws.accessGranted ? ws.retrySync : undefined}
          onSubmitRegistration={ws.submitRegistration}
          onDownloadPackage={() => void handleDownloadPackage()}
          downloadingPackage={downloadingPkg}
          onOpenWindowsGuide={() => setWindowsModalOpen(true)}
          onBackToWebsite={embedded ? undefined : () => setAppView('website')}
          embedded={embedded}
          onExpandFullScreen={embedded ? () => openWorkspaceFromWebsite() : undefined}
        />
      );
    }

    return (
      <div
        className={`${
          embedded ? 'h-[780px]' : 'h-screen'
        } w-full bg-[#F6F7F9] text-slate-900 flex flex-col overflow-hidden relative`}
        onDragEnter={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          dragDepthRef.current += 1;
          setDraggingFile(true);
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
        }}
        onDragLeave={() => {
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) setDraggingFile(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          dragDepthRef.current = 0;
          setDraggingFile(false);
          const file = e.dataTransfer.files?.[0];
          if (file) void handleUploadFile(file);
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".bin,.ori,.mod,.hex,.s19,.srec,.rom,.fls"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleUploadFile(file);
            e.target.value = '';
          }}
        />

        {/* Drag overlay */}
        {draggingFile && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-6 pointer-events-none">
            <div className="rounded-2xl border-2 border-dashed border-orange-400 bg-white px-10 py-8 text-center shadow-xl">
              <Upload className="w-8 h-8 text-orange-600 mx-auto mb-3" />
              <div className="text-[16px] font-bold text-slate-900">
                Drop ECU binary file to analyze
              </div>
              <div className="text-[12.5px] font-mono text-slate-500 mt-1">
                .bin · .ori · .mod · .hex · .s19 · .rom
              </div>
            </div>
          </div>
        )}

        <TopBar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onOpenMobileSidebar={handleOpenMobileSidebar}
          hasFile={hasAnyFileOpen}
          fileName={ws.activeProject.fileName}
          ecuLabel={ws.activeEcu.displayName}
          dtcDisabledCount={dtcStats.turnedOff}
          checksumValid={isChecksumValid}
          checksumUnsupported={isChecksumUnsupported}
          checksumProfessionalExt={isChecksumProExt}
          checksumSafetyStatus={ws.safetyReport.checksumStatus}
          canExport={canExportFile}
          isOnline={isOnline}
          soundEnabled={ws.profile.soundEnabled}
          plan={ws.profile.plan}
          tokens={ws.profile.tokens}
          userDisplayName={ws.profile.displayName}
          userEmail={ws.user?.email ?? ''}
          userInitials={ws.profile.initials}
          isAdmin={ws.isAdmin}
          pendingCount={ws.pendingCount}
          hasUpdateBadge={
            updater.updateAvailable ||
            updater.hasUnreadNewFiles ||
            liveCatalog.hasUnreadLiveUpdate
          }
          canInstallPwa={pwa.isInstallable}
          isPwaInstalled={pwa.isInstalled}
          downloadingPkg={downloadingPkg}
          onOpenUpload={handleTriggerUpload}
          onOpenExport={handleQuickExport}
          onOpenSafety={handleOpenSafetyGate}
          onOpenFilesLibrary={handleOpenFilesLibrary}
          onOpenUpdates={handleOpenUpdateDetails}
          onOpenAdminCustomers={handleOpenAdminCustomers}
          onOpenWindowsGuide={handleOpenWindowsGuide}
          onOpenWebsite={handleOpenWebsite}
          onDownloadPackage={handleDownloadPackageClick}
          onInstallPwa={handleInstallPwaClick}
          onToggleSound={handleToggleSound}
          onCheckUpdates={handleCheckUpdatesClick}
          onSignOut={handleSignOutClick}
        />

        {/* Mobile navigation strip */}
        <div className="md:hidden bg-white border-b border-slate-200 px-3 flex items-center gap-1 overflow-x-auto shrink-0">
          {(
            [
              { id: 'workbench', label: 'Workbench' },
              { id: 'dtc', label: 'DTC Codes' },
              { id: 'checksum', label: 'Checksum' },
              { id: 'activity', label: 'Activity' },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-2.5 text-[12.5px] font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-orange-600 text-slate-900'
                    : 'border-transparent text-slate-500'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Workspace body: Left catalog rail + Main scrollable viewport */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <CatalogSidebar
            selectedBrandId={hasAnyFileOpen ? ws.activeProject.brandId : null}
            selectedEcuId={hasAnyFileOpen ? ws.activeProject.ecuId : ''}
            liveEcus={liveCatalog.liveEcus}
            isAdmin={ws.isAdmin}
            mobileOpen={mobileSidebarOpen}
            onCloseMobile={handleCloseMobileSidebar}
            onSelectEcu={handleSelectEcu}
            onOpenUpload={handleTriggerUpload}
            onOpenProjects={handleOpenFilesLibrary}
            onAdminEditEcu={handleAdminEditEcu}
            onAdminAddEcu={handleAdminAddEcu}
          />

          <main className="flex-1 overflow-y-auto ztune-scroll-light min-w-0">
            {!hasAnyFileOpen && activeTab !== 'activity' ? (
              <FileDropHero
                onUploadFile={handleUploadFile}
                onOpenProjects={() => setFilesModalOpen(true)}
                onOpenSafety={() => {
                  setSafetyModalTab('backups');
                  setSafetyModalOpen(true);
                }}
                savedProjectCount={ws.projects.length}
              />
            ) : (
              <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
                {hasAnyFileOpen && (
                  <WorkspaceOverview
                    project={ws.activeProject}
                    ecu={ws.activeEcu}
                    detection={ws.activeDetection}
                    safetyReport={ws.safetyReport}
                    hasUploadedBinary={ws.hasUploadedBinary}
                    checksumValid={isChecksumValid}
                    checksumUnsupported={isChecksumUnsupported}
                    checksumProfessionalExt={isChecksumProExt}
                    activeSolutionsCount={ws.activeProject.activeSolutions.length}
                    disabledDtcsCount={dtcStats.turnedOff}
                    onUploadNew={handleTriggerUpload}
                    onFixChecksum={handleOpenFixChecksum}
                    onOpenSafety={handleOpenSafetyGate}
                    onResetStock={handleResetStock}
                    onDeleteProject={handleDeleteActiveProject}
                  />
                )}

                {activeTab === 'workbench' && hasAnyFileOpen && (
                  <TuningPanel
                    ecu={ws.activeEcu}
                    plan={ws.profile.plan}
                    activeSolutions={ws.activeProject.activeSolutions}
                    customTunes={ws.activeProject.customTunes}
                    customTuneCapabilities={ws.activeCustomTuneCapabilities}
                    solutionCapabilities={ws.activeSolutionCapabilities}
                    onToggleSolution={ws.toggleSolution}
                    onLockedSolutionClick={handleLockedSolutionClick}
                    onEditCustomTune={handleEditCustomTune}
                  />
                )}

                {activeTab === 'dtc' && hasAnyFileOpen && (
                  <DtcPanel
                    project={ws.activeProject}
                    ecu={ws.activeEcu}
                    oemDtcScan={ws.activeOemDtcScan}
                    hasUploadedBinary={ws.hasUploadedBinary}
                    romBytes={ws.activeRomBytes}
                    manualBytePatches={ws.activeManualDtcBytePatches}
                    onToggleDtc={ws.toggleDtc}
                    onBatchDisableDtcs={ws.batchDisableDtcs}
                    onRestoreManualDtcs={ws.restoreManualDtcs}
                    onAddManualBytePatches={ws.addManualDtcBytePatches}
                    onRemoveManualBytePatch={ws.removeManualDtcBytePatch}
                  />
                )}

                {activeTab === 'checksum' && hasAnyFileOpen && (
                  <ChecksumPanel
                    project={ws.activeProject}
                    safetyReport={ws.safetyReport}
                    hasUploadedBinary={ws.hasUploadedBinary}
                    checksumValid={isChecksumValid}
                    checksumUnsupported={isChecksumUnsupported}
                    checksumProfessionalExt={isChecksumProExt}
                    onStartFix={handleOpenFixChecksum}
                    onOpenRomTool={handleOpenRomTool}
                    onOpenExport={handleQuickExport}
                  />
                )}

                {activeTab === 'activity' && (
                  <ActivityRail logs={ws.logs} orders={ws.orders} />
                )}
              </div>
            )}
          </main>
        </div>
      </div>
    );
  };

  return (
    <>
      {appView === 'website' ? (
        <MarketingWebsite
          onOpenWebApp={openWorkspaceFromWebsite}
          onDownloadPackage={() => void handleDownloadPackage()}
          downloadingPackage={downloadingPkg}
          onOpenWindowsGuide={() => setWindowsModalOpen(true)}
          onOpenUpdates={handleOpenUpdateDetails}
          latestUpdateTitle={
            liveCatalog.latestLiveRelease?.title ?? updater.currentRelease.title
          }
          latestUpdateVersion={
            liveCatalog.latestLiveRelease?.version ?? updater.currentRelease.version
          }
          isSignedIn={ws.isSignedIn}
          isAdmin={ws.isAdmin}
          pendingCount={ws.pendingCount}
          accessGranted={ws.accessGranted}
          embeddedSoftware={renderWorkspaceShell(true)}
          canInstallPwa={pwa.isInstallable}
          isPwaInstalled={pwa.isInstalled}
          isIOS={pwa.isIOS}
          onInstallPwa={() => void handleInstallPwa()}
        />
      ) : (
        renderWorkspaceShell(false)
      )}

      {/* Floating toast notification */}
      {ws.toast && (
        <button
          key={ws.toast.id}
          type="button"
          role="status"
          onClick={ws.dismissToast}
          aria-label={`Dismiss notification: ${ws.toast.title}`}
          className="fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-xl bg-slate-900 border border-white/10 text-white text-left pl-3.5 pr-5 py-3 shadow-xl cursor-pointer max-w-[360px]"
        >
          <span
            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
              ws.toast.tone === 'success'
                ? 'bg-emerald-600 text-white'
                : ws.toast.tone === 'error'
                  ? 'bg-red-600 text-white'
                  : 'bg-orange-600 text-white'
            }`}
          >
            {ws.toast.tone === 'success' ? (
              <Check className="w-4 h-4 stroke-[2.6]" />
            ) : ws.toast.tone === 'error' ? (
              <AlertTriangle className="w-4 h-4" />
            ) : (
              <Cloud className="w-4 h-4" />
            )}
          </span>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold leading-tight truncate">
              {ws.toast.title}
            </div>
            <div className="text-[11.5px] text-slate-400 mt-0.5 truncate">
              {ws.toast.subtitle}
            </div>
          </div>
        </button>
      )}

      {/* Modals (mounted strictly when open so closed dialogs never re-render or compute on clicks) */}
      {editingTuneKey !== null && (
        <CustomTuneModal
          tuneKey={editingTuneKey}
          ecu={ws.activeEcu}
          currentConfig={ws.activeProject.customTunes}
          capability={ws.activeCustomTuneCapabilities[editingTuneKey]}
          onClose={() => setEditingTuneKey(null)}
          onApply={(next, msg) => {
            void ws.applyCustomTune(next, msg);
            setEditingTuneKey(null);
          }}
        />
      )}

      {fixingChecksumOpen && (
        <ChecksumModal
          open={fixingChecksumOpen}
          ecuId={ws.activeEcu.displayName}
          blocks={ws.activeProject.checksumBlocks}
          soundEnabled={ws.profile.soundEnabled}
          onComplete={() => {
            setFixingChecksumOpen(false);
            void ws.completeChecksumFix();
          }}
        />
      )}

      {romChecksumModalOpen && (
        <RomChecksumModal
          open={romChecksumModalOpen}
          onClose={() => setRomChecksumModalOpen(false)}
          fileName={ws.activeProject.fileName}
          ecuTitle={ws.activeEcu.displayName}
          romBytes={ws.activeRomBytes}
          regions={ws.activeRomRegions}
          onSetRegions={ws.setActiveRomRegions}
          onApplyCorrection={ws.applyActiveRomChecksumFix}
          onUploadRom={async (name, bytes) => {
            await ws.uploadBinaryFile(name, bytes);
          }}
        />
      )}

      {filesModalOpen && (
        <OriginalFilesModal
          open={filesModalOpen}
          onClose={() => setFilesModalOpen(false)}
          activeProjectId={ws.activeProject.id}
          cloudProjects={ws.projects}
          livePresets={liveCatalog.livePresets}
          isAdmin={ws.isAdmin}
          onOpenAdminUploader={() => {
            setFilesModalOpen(false);
            openAdminEcuEditor(null);
          }}
          isSignedIn={ws.isSignedIn}
          onSignIn={() => void ws.handleSignIn()}
          onOpenPreset={(preset) => {
            void ws.openPresetFile(preset);
            setFilesModalOpen(false);
            setActiveTab('workbench');
          }}
          onSwitchProject={(proj) => {
            void ws.switchProject(proj);
            setFilesModalOpen(false);
            setActiveTab('workbench');
          }}
          onDeleteProject={(id) => void ws.deleteProject(id)}
          onUploadBinary={(name, bytes) => {
            void ws.uploadBinaryFile(name, bytes);
            setFilesModalOpen(false);
            setActiveTab('workbench');
          }}
        />
      )}

      {checkoutModalOpen && (
        <CheckoutSaveModal
          open={checkoutModalOpen}
          initialTab={checkoutInitialTab}
          onClose={() => setCheckoutModalOpen(false)}
          project={ws.activeProject}
          realDiffRows={ws.activeRealDiffRows}
          oemDtcScan={ws.activeOemDtcScan}
          manualBytePatches={ws.activeManualDtcBytePatches}
          safetyReport={ws.safetyReport}
          hasUploadedBinary={ws.hasUploadedBinary}
          canEnableProvisional={canEnableProExt}
          onToggleProvisional={handleToggleProfessionalExt}
          onOpenSafetyGate={() => {
            setCheckoutModalOpen(false);
            setSafetyModalTab('gate');
            setSafetyModalOpen(true);
          }}
          tokens={ws.profile.tokens}
          plan={ws.profile.plan}
          orders={ws.orders}
          onFixChecksum={() => {
            setCheckoutModalOpen(false);
            setFixingChecksumOpen(true);
          }}
          onExportAndSave={ws.exportAndSaveFile}
          onUpgradePro={ws.upgradeToPro}
        />
      )}

      {safetyModalOpen && (
        <SafetyComplianceModal
          open={safetyModalOpen}
          initialTab={safetyModalTab}
          onClose={() => setSafetyModalOpen(false)}
          safetyReport={ws.safetyReport}
          canEnableProvisional={canEnableProExt}
          onToggleProvisional={handleToggleProfessionalExt}
          repairCompliance={ws.repairCompliance}
          onUpdateCompliance={ws.setRepairCompliance}
          programmingAttestation={ws.programmingAttestation}
          onUpdateProgrammingAttestation={ws.setProgrammingAttestation}
          immutableBackups={ws.immutableBackups}
          onRestoreBackup={ws.restoreFromImmutableBackup}
        />
      )}

      {updateModalOpen && (
        <EcuUpdateModal
          open={updateModalOpen}
          initialTab={updateModalInitialTab}
          initialTarget={adminEditTarget}
          onClose={() => {
            setUpdateModalOpen(false);
            setAdminEditTarget(null);
          }}
          currentRelease={updater.currentRelease}
          remoteUpdate={updater.remoteUpdate}
          swNeedsRefresh={updater.swNeedsRefresh}
          checkingUpdate={updater.checkingUpdate}
          applyingUpdate={updater.applyingUpdate}
          onCheckUpdates={handleCheckUpdatesClick}
          onApplyUpdateNow={() => void updater.applyUpdateNow()}
          onSelectEcu={(ecu) => {
            void ws.selectEcu(ecu);
            setUpdateModalOpen(false);
            setActiveTab('workbench');
          }}
          onOpenPreset={(preset) => {
            void ws.openPresetFile(preset);
            setUpdateModalOpen(false);
            setActiveTab('workbench');
          }}
          onOpenFilesLibrary={() => {
            setUpdateModalOpen(false);
            setFilesModalOpen(true);
          }}
          liveReleases={liveCatalog.liveReleases}
          liveEcus={liveCatalog.liveEcus}
          liveEcuDocs={liveCatalog.liveEcuDocs}
          livePresets={liveCatalog.livePresets}
          isAdmin={ws.isAdmin}
          publishingLive={liveCatalog.publishing}
          onPublishLiveUpdate={liveCatalog.publishLiveUpdate}
          onDeleteLiveRelease={liveCatalog.deleteLiveRelease}
          onDeleteLiveEcu={liveCatalog.deleteLiveEcu}
        />
      )}

      {adminModalOpen && (
        <AdminCustomersModal
          open={adminModalOpen}
          onClose={() => setAdminModalOpen(false)}
          registrations={ws.allRegistrations}
          customerWallets={ws.customerWallets}
          busyUid={ws.adminBusyUid}
          onApprove={ws.approveCustomer}
          onReject={ws.rejectCustomer}
          onSuspend={ws.suspendCustomer}
          onUpdateWallet={ws.updateCustomerWallet}
          onDelete={ws.deleteRegistration}
          onOpenLiveUpdates={() => {
            setAdminModalOpen(false);
            openAdminEcuEditor(null);
          }}
        />
      )}

      {windowsModalOpen && (
        <WindowsLaptopModal
          open={windowsModalOpen}
          onClose={() => setWindowsModalOpen(false)}
          userEmail={ws.user?.email ?? null}
          onDownloadPackage={handleDownloadPackageClick}
          downloadingPackage={downloadingPkg}
          canInstallPwa={pwa.isInstallable}
          isPwaInstalled={pwa.isInstalled}
          onInstallPwa={handleInstallPwaClick}
        />
      )}
    </>
  );
}
