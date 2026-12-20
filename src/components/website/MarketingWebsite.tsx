import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  FileCode2,
  FolderOpen,
  Laptop,
  Loader2,
  Lock,
  Mail,
  Maximize2,
  Menu,
  MonitorDown,
  ShieldCheck,
  Sliders,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import {
  AUTO_OPTION_META,
  CUSTOM_OPTION_META,
  EUR_TO_USD_RATE,
  TOTAL_BRAND_COUNT,
  TOTAL_ECU_COUNT,
  TOTAL_TUNE_FUNCTIONS,
  WEBSITE_BRANDS,
  WEBSITE_ECU_CATALOG,
  WebsiteBrandId,
  eurToUsd,
  usdToEur,
} from '../../data/websiteEcuCatalog';
import { CURRENT_RELEASE_META } from '../../data/ecuUpdates';
import { getWorkspaceUrl, isEmbeddedInIframe } from '../../utils/workspaceUrl';
import { HeroShowcase } from './HeroShowcase';
import { SupportedEcusSection } from './SupportedEcusSection';

interface MarketingWebsiteProps {
  onOpenWebApp: (ecuCode?: string) => void;
  onDownloadPackage: () => void;
  downloadingPackage?: boolean;
  onOpenWindowsGuide?: () => void;
  onOpenUpdates?: () => void;
  latestUpdateTitle?: string;
  latestUpdateVersion?: string;
  isSignedIn: boolean;
  isAdmin: boolean;
  pendingCount: number;
  accessGranted: boolean;
  embeddedSoftware: React.ReactNode;
  canInstallPwa?: boolean;
  isPwaInstalled?: boolean;
  isIOS?: boolean;
  onInstallPwa?: () => void;
}

type GalleryKey = 'calibration' | 'solutions' | 'dtc' | 'checksum';

const GALLERY_VIEWS: {
  key: GalleryKey;
  label: string;
  title: string;
  summary: string;
  highlights: string[];
}[] = [
  {
    key: 'calibration',
    label: 'Custom Calibration',
    title: '7 dedicated calibration modules in one strip',
    summary:
      'Configure Stage 1/1+/2/3 power levels, overrun Pops & Crackle RPM windows, Hard Cut fuel/ignition limiters, VMAX speed limits, warm/cold Idle targets, and cooling fan activation temperatures without raw hex hunting.',
    highlights: [
      'Stage 1 through Stage 3 structured map presets',
      'Exact RPM, km/h, and °C bounded safety limits',
      'Instant per-block patch offsets tracked automatically',
    ],
  },
  {
    key: 'solutions',
    label: 'Solutions Matrix',
    title: '18 one-click Automatic Map toggles',
    summary:
      'Color-coded OFF / ON / Locked grid tailored per ECU family and fuel type. Petrol and Diesel unsupported toggles lock automatically so technicians never patch the wrong table.',
    highlights: [
      'IMMO, DPF/FAP, EGR, AdBlue/SCR, NOx, Lambda, CAT, EVAP',
      'Auto-links related DTC fault codes when toggled',
      'Standard & Pro tier access clearly indicated',
    ],
  },
  {
    key: 'dtc',
    label: 'DTC Trouble Codes',
    title: 'Full-screen fault code search and batch removal',
    summary:
      'Search every P-code in the loaded ECU dump, inspect active vs. disabled counts in real time, turn individual or filtered codes off with one click, and audit every edit in the Action Log.',
    highlights: [
      'Instant code and description search across full DTC table',
      'One-click restore for manually turned-off codes',
      'Timestamped action history synced per project',
    ],
  },
  {
    key: 'checksum',
    label: 'Checksum Verifier',
    title: 'Multi-block checksum guard before every export',
    summary:
      'Every calibration change flags modified flash blocks immediately and locks Save File until checksums are verified and corrected — protecting the ECU from rejected flashes.',
    highlights: [
      'Block-by-block original, current, and expected hex digests',
      'One-click guided checksum recalculation',
      'Blocks unsafe .bin downloads until status reads CORRECT',
    ],
  },
];

const FAQ_ITEMS = [
  {
    q: 'How do customer accounts and approvals work?',
    a: 'Sign in with Google inside the Web App and submit your workshop name, contact number, and country. Your account stays pending until the administrator approves it directly — once approved, your workspace unlocks automatically with your assigned token balance.',
  },
  {
    q: 'Do I need to download anything to use ATunerMasterProByAWAT?',
    a: 'No. You can use or install ATunerMasterProByAWAT directly from Chrome or Edge on this website, OR download the Windows 10/11 64-bit ZIP installer with Desktop & Start Menu shortcuts (no Node.js, Python, or admin password needed).',
  },
  {
    q: 'How do I install on Windows 10/11 64-bit and register with Google?',
    a: 'Download ATunerMasterProByAWAT-local.zip, extract the entire folder on your laptop, and double-click Install-ATunerMasterProByAWAT.bat. It installs a Desktop icon, Start Menu shortcut, and uninstaller automatically, then opens a dedicated app window on http://localhost:25340/#app where customers can click "Continue with Google" to self-register for administrator approval.',
  },
  {
    q: 'Are checksums corrected automatically before saving?',
    a: 'Yes. Whenever you modify a Custom Tune map, toggle an Automatic Map switch, or disable a DTC code, ATunerMasterProByAWAT flags the affected flash blocks and locks Save File until you run the one-click checksum correction.',
  },
  {
    q: 'Which flasher tools are compatible with the .bin files?',
    a: 'ATunerMasterProByAWAT works with standard binary ECU dumps (.bin) read via KESS3, Autotuner, Magicmotorsport Flex, PCMFlash, BitBox, KTAG, and similar OBD/bench/boot tools.',
  },
  {
    q: 'Do unused BASIC tokens ever expire?',
    a: `No. On the free BASIC pay-as-you-go plan, your tokens never expire and can be spent across all ${TOTAL_ECU_COUNT} supported ECUs and ${TOTAL_BRAND_COUNT} brands whenever you process a file.`,
  },
];

const STOCK_FILE_ROWS = [
  { ecu: 'MEDG17.9.8', brand: 'Kia / Hyundai', file: 'CARENSE_G081GG_1.6GDI.bin', size: '1.5 MB' },
  { ecu: 'EDC17CP14', brand: 'Kia / Hyundai', file: 'SORENTO_2.2CRDI_197HP.bin', size: '2.0 MB' },
  { ecu: 'MED17.5.2', brand: 'VAG', file: 'GOLF6_GTI_2.0TSI_ORI.bin', size: '2.0 MB' },
  { ecu: 'EDC17CP46', brand: 'Mercedes', file: 'E350_CDI_3.0V6_ORI.bin', size: '4.0 MB' },
];

const FEATURE_DTCS = [
  { code: 'P0420', label: 'Catalyst System Efficiency Below Threshold' },
  { code: 'P0136', label: 'O2 Sensor Circuit Bank 1 Sensor 2' },
  { code: 'P0401', label: 'Exhaust Gas Recirculation Flow Insufficient' },
  { code: 'P2002', label: 'Diesel Particulate Filter Efficiency' },
];

function BrandWordmark() {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <span className="w-8 h-8 rounded-lg bg-[#0B0B0D] border border-[#F97316]/35 flex items-center justify-center shrink-0">
        <svg viewBox="0 0 28 28" className="w-5 h-5" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="siteLogoGrad" x1="4" y1="2.5" x2="24" y2="23.5" gradientUnits="userSpaceOnUse">
              <stop stopColor="#FDBA74" />
              <stop offset="0.45" stopColor="#F97316" />
              <stop offset="1" stopColor="#DC2626" />
            </linearGradient>
          </defs>
          <path
            d="M14 2.5L4 23.5h4.8l1.9-4.3h6.6l1.9 4.3H24L14 2.5z"
            fill="url(#siteLogoGrad)"
          />
          <path d="M12.1 15.6L14 11.1l1.9 4.5h-3.8z" fill="#0B0B0D" />
        </svg>
      </span>
      <span className="text-[15px] sm:text-[16px] font-extrabold tracking-tight text-[#0B0D11]">
        ATunerMasterPro<span className="text-[#EA580C]">ByAWAT</span>
      </span>
    </span>
  );
}

export const MarketingWebsite: React.FC<MarketingWebsiteProps> = ({
  onOpenWebApp,
  onDownloadPackage,
  downloadingPackage = false,
  onOpenWindowsGuide,
  onOpenUpdates,
  latestUpdateTitle,
  latestUpdateVersion,
  isSignedIn,
  isAdmin,
  pendingCount,
  accessGranted,
  embeddedSoftware,
  canInstallPwa = false,
  isPwaInstalled = false,
  isIOS = false,
  onInstallPwa,
}) => {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [iosInstallOpen, setIosInstallOpen] = useState(false);

  // Interactive Feature Bento states
  const [selectedTuneKey, setSelectedTuneKey] = useState(CUSTOM_OPTION_META[0].key);
  const [demoAutoSwitches, setDemoAutoSwitches] = useState<Record<string, boolean>>({
    immo: true,
    dpf: false,
    egr: true,
    lambda: false,
    adblue: false,
    dtc: true,
  });
  const [demoDisabledDtcs, setDemoDisabledDtcs] = useState<string[]>(['P0420', 'P0401']);

  // Pricing states (defaults to Yearly + Kia/Hyundai matching video 02:17-02:21)
  const [billing, setBilling] = useState<'monthly' | 'yearly'>('yearly');
  const [selectedPlanBrandId, setSelectedPlanBrandId] =
    useState<WebsiteBrandId>('kia_hyundai');

  // Gallery & FAQ states
  const [activeGallery, setActiveGallery] = useState<GalleryKey>('calibration');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const brandCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of WEBSITE_ECU_CATALOG) {
      map[e.brandId] = (map[e.brandId] ?? 0) + 1;
    }
    return map;
  }, []);

  const selectedPlanBrand = useMemo(
    () =>
      WEBSITE_BRANDS.find((b) => b.id === selectedPlanBrandId) ?? WEBSITE_BRANDS[0],
    [selectedPlanBrandId]
  );

  const selectedBrandEcuCount = brandCounts[selectedPlanBrand.id] ?? 0;
  const selectedBrandPriceUsd =
    billing === 'yearly'
      ? selectedPlanBrand.selectedYearlyUsd
      : selectedPlanBrand.selectedMonthlyUsd;
  const selectedBrandPriceEur = usdToEur(selectedBrandPriceUsd);
  const selectedBrandYearlyEur = usdToEur(selectedPlanBrand.selectedYearlyUsd);
  const selectedBrandMonthlyEqEur = Math.max(1, Math.round(selectedBrandYearlyEur / 12));
  const selectedBrandMonthlyEqUsd = Math.max(1, Math.round(selectedPlanBrand.selectedYearlyUsd / 12));

  const advancedYearlyEur = 100;
  const advancedYearlyUsd = eurToUsd(advancedYearlyEur);
  const advancedMonthlyEur = 11;
  const advancedMonthlyUsd = eurToUsd(advancedMonthlyEur);
  const advancedRenewalEur = 75;
  const advancedRenewalUsd = eurToUsd(advancedRenewalEur);
  const advancedMonthlyEqEur = Math.round(advancedYearlyEur / 12);
  const advancedMonthlyEqUsd = eurToUsd(advancedMonthlyEqEur);
  const advancedSavePct = Math.round(
    ((advancedMonthlyEur * 12 - advancedYearlyEur) / (advancedMonthlyEur * 12)) * 100
  );
  const minOptionUsd = 3;
  const minOptionEur = usdToEur(minOptionUsd);

  const activeTuneMeta =
    CUSTOM_OPTION_META.find((t) => t.key === selectedTuneKey) ?? CUSTOM_OPTION_META[0];
  const currentGallery =
    GALLERY_VIEWS.find((g) => g.key === activeGallery) ?? GALLERY_VIEWS[0];

  const handleCheckYourEcu = () => {
    const el = document.getElementById('ecus');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    window.setTimeout(() => {
      const input = document.getElementById('ecu-search-input');
      if (input instanceof HTMLInputElement) input.focus({ preventScroll: true });
    }, 520);
  };

  const navLinks = [
    { href: '#software', label: 'Software' },
    { href: '#features', label: 'Features' },
    { href: '#ecus', label: 'Supported ECUs' },
    { href: '#pricing', label: 'Pricing' },
    { href: '#gallery', label: 'Gallery' },
    { href: '#about', label: 'About' },
    { href: '#support', label: 'Support' },
  ];

  const webAppCtaLabel = isAdmin
    ? pendingCount > 0
      ? `Open Software (${pendingCount})`
      : 'Open Software'
    : isSignedIn
      ? accessGranted
        ? 'Open Software'
        : 'Approval Status'
      : 'Open Software';

  const workspaceHref = getWorkspaceUrl();
  const inIframe = isEmbeddedInIframe();
  const workspaceLinkProps = (ecuCode?: string) => ({
    href: getWorkspaceUrl(ecuCode),
    target: inIframe ? '_blank' : undefined,
    rel: inIframe ? 'noopener noreferrer' : undefined,
    onClick: (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!inIframe) {
        e.preventDefault();
        onOpenWebApp(ecuCode);
      }
    },
  });

  return (
    <div id="top" className="min-h-screen w-full bg-[#FAFAFB] text-[#0B0D11] flex flex-col">
      {/* Sticky Top Navigation Bar — Exact 3-Zone Contract matching video */}
      <header className="sticky top-0 z-40 h-16 bg-white/95 backdrop-blur-md border-b border-[#E5E7EB]">
        <div className="max-w-[1280px] h-full mx-auto px-4 sm:px-6 flex items-center justify-between gap-6">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#top"
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F97316] rounded-lg"
          >
            <BrandWordmark />
          </a>

          {/* Zone 2: Clean single-line navigation links */}
          <nav
            aria-label="Primary navigation"
            className="hidden lg:flex items-center gap-5 xl:gap-6 text-[13.5px] font-medium text-[#4B5563]"
          >
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="hover:text-[#0B0D11] transition-colors whitespace-nowrap shrink-0"
              >
                {link.label}
              </a>
            ))}
          </nav>

          {/* Zone 3: Single Primary Action (+ mobile menu trigger on small screens) */}
          <div className="flex items-center gap-2 shrink-0">
            <a
              {...workspaceLinkProps()}
              className="inline-flex items-center gap-2 h-10 px-4 sm:px-5 rounded-xl bg-[#EA580C] hover:bg-[#DC2626] text-white text-[13px] font-bold transition-colors whitespace-nowrap shrink-0 shadow-xs cursor-pointer"
            >
              {isAdmin && <ShieldCheck className="w-3.5 h-3.5" />}
              <span>{webAppCtaLabel}</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>

            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileNavOpen}
              className="lg:hidden w-10 h-10 rounded-xl border border-[#E5E7EB] text-[#0B0D11] hover:bg-[#F3F4F6] flex items-center justify-center cursor-pointer"
            >
              {mobileNavOpen ? <X className="w-4.5 h-4.5" /> : <Menu className="w-4.5 h-4.5" />}
            </button>
          </div>
        </div>

        {/* Mobile Dropdown Navigation */}
        {mobileNavOpen && (
          <div className="lg:hidden bg-white border-b border-[#E5E7EB] px-4 py-3 shadow-lg">
            <nav className="flex flex-col space-y-1 text-[14px] font-semibold text-[#111827]">
              {navLinks.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileNavOpen(false)}
                  className="px-3 py-2.5 rounded-lg hover:bg-[#F3F4F6] transition-colors"
                >
                  {link.label}
                </a>
              ))}
              <a
                href={workspaceHref}
                target={inIframe ? '_blank' : undefined}
                rel={inIframe ? 'noopener noreferrer' : undefined}
                onClick={(e) => {
                  setMobileNavOpen(false);
                  if (!inIframe) {
                    e.preventDefault();
                    onOpenWebApp();
                  }
                }}
                className="mt-2 px-3 py-2.5 rounded-lg bg-[#0B0B0D] text-white text-left flex items-center justify-between cursor-pointer"
              >
                <span>{webAppCtaLabel}</span>
                <ArrowUpRight className="w-4 h-4 text-[#FB923C]" />
              </a>
            </nav>
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* HERO SECTION (Video 00:00 – 00:13) */}
        <section className="pt-8 sm:pt-12 pb-16 sm:pb-22 bg-[radial-gradient(ellipse_at_top,rgba(249,115,22,0.08),transparent_58%)]">
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
            {/* Animated Interactive Software Preview Frame */}
            <HeroShowcase onOpenWebApp={onOpenWebApp} />

            {/* Release Notice Line (Clean text, no bloated pill container) */}
            <div className="mt-10 sm:mt-12 text-center">
              <button
                type="button"
                onClick={onOpenUpdates}
                className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[12.5px] text-[#525866] hover:text-[#0B0D11] transition-colors cursor-pointer"
              >
                <span className="font-extrabold text-[#EA580C] tracking-wide">NEW</span>
                <span aria-hidden="true">·</span>
                <span>
                  {latestUpdateTitle || CURRENT_RELEASE_META.title} added in v
                  {latestUpdateVersion || CURRENT_RELEASE_META.version} — View All Updates
                </span>
              </button>

              {/* Main Display Headline */}
              <h1 className="mt-4 text-[clamp(2.3rem,5vw,4.1rem)] font-extrabold tracking-[-0.03em] leading-[1.07] text-[#0B0D11] text-balance max-w-3xl mx-auto">
                Unlock Your Engine&apos;s{' '}
                <span className="text-[#F97316] block sm:inline">True Potential</span>
              </h1>

              {/* Subtitle */}
              <p className="mt-5 text-[15.5px] sm:text-[17px] text-[#525866] leading-[1.6] max-w-[610px] mx-auto text-balance">
                Professional ECU tuning software running directly in your browser.
                Stage tunes, Pops &amp; Crackle, IMMO / DPF / EGR OFF, DTC removal, and
                checksum verification — zero download required.
              </p>

              {/* CTA Row */}
              <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                <a
                  {...workspaceLinkProps()}
                  className="inline-flex items-center justify-center gap-2.5 h-12 px-6 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[14px] font-bold transition-colors shadow-[0_12px_28px_-10px_rgba(249,115,22,0.55)] whitespace-nowrap cursor-pointer"
                >
                  {isAdmin && <ShieldCheck className="w-4 h-4" />}
                  <span>Open Online Software</span>
                  <ArrowUpRight className="w-4 h-4" />
                </a>

                <button
                  type="button"
                  onClick={handleCheckYourEcu}
                  className="inline-flex items-center justify-center gap-2 h-12 px-6 rounded-xl bg-white hover:bg-[#F3F4F6] text-[#0B0D11] border border-[#DCE0E5] text-[14px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>Check your ECU</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenWindowsGuide ?? onDownloadPackage}
                  disabled={!onOpenWindowsGuide && downloadingPackage}
                  className="inline-flex items-center justify-center gap-2 h-12 px-5 rounded-xl bg-[#0B0B0D] hover:bg-[#1F232B] text-white text-[14px] font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-70"
                >
                  <Laptop className="w-4 h-4 text-[#FB923C]" />
                  <span>Open on Windows Laptop</span>
                </button>

                {!isPwaInstalled && (canInstallPwa || isIOS) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (canInstallPwa && onInstallPwa) {
                        onInstallPwa();
                      } else if (isIOS) {
                        setIosInstallOpen(true);
                      }
                    }}
                    className="inline-flex items-center justify-center gap-2 h-12 px-5 rounded-xl bg-white hover:bg-[#FFF7ED] text-[#C2410C] border border-[#FED7AA] text-[14px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <MonitorDown className="w-4 h-4" />
                    <span>Install App</span>
                  </button>
                )}
              </div>

              <p className="mt-3.5 text-[12px] text-[#6B7280] font-mono tabular-nums">
                Version {CURRENT_RELEASE_META.version} · Extract ZIP &amp; run Install-ATunerMasterProByAWAT.bat · Google Sign-In ready on localhost:25340
              </p>
            </div>

            {/* 3-Column Metrics Strip (exact match to video 00:10-00:13) */}
            <div className="mt-12 grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-[780px] mx-auto">
              <div className="rounded-2xl bg-white border border-[#E5E7EB] py-6 px-5 text-center">
                <div className="text-[36px] sm:text-[40px] font-extrabold font-mono tabular-nums text-[#F97316] leading-none">
                  {TOTAL_ECU_COUNT}
                </div>
                <div className="text-[13px] font-medium text-[#525866] mt-2">
                  Supported ECUs
                </div>
              </div>
              <div className="rounded-2xl bg-white border border-[#E5E7EB] py-6 px-5 text-center">
                <div className="text-[36px] sm:text-[40px] font-extrabold font-mono tabular-nums text-[#F97316] leading-none">
                  {TOTAL_BRAND_COUNT}
                </div>
                <div className="text-[13px] font-medium text-[#525866] mt-2">
                  Car brands
                </div>
              </div>
              <div className="rounded-2xl bg-white border border-[#E5E7EB] py-6 px-5 text-center">
                <div className="text-[36px] sm:text-[40px] font-extrabold font-mono tabular-nums text-[#F97316] leading-none">
                  {TOTAL_TUNE_FUNCTIONS}
                </div>
                <div className="text-[13px] font-medium text-[#525866] mt-2">
                  Tune functions
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* LIVE EMBEDDED SOFTWARE SECTION (#software) */}
        <section
          id="software"
          className="py-16 sm:py-20 bg-[#F3F4F6] border-t border-[#E5E7EB] scroll-mt-16"
        >
          <div className="max-w-[1400px] mx-auto px-4 sm:px-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-7">
              <div className="max-w-2xl">
                <p className="text-[12px] font-bold text-[#EA580C] tracking-wide mb-1.5">
                  Online Software Workspace
                </p>
                <h2 className="text-[28px] sm:text-[36px] font-extrabold tracking-[-0.025em] text-[#0B0D11] leading-tight text-balance">
                  Use ATunerMasterProByAWAT directly on the website
                </h2>
                <p className="mt-2 text-[14.5px] text-[#525866]">
                  {accessGranted
                    ? 'Your workspace is unlocked. Upload a .bin file, toggle solutions, verify checksums, and export.'
                    : 'Sign in with Google below to unlock your approved workspace or register your workshop for admin approval.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <a
                  {...workspaceLinkProps()}
                  className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[#0B0B0D] hover:bg-[#1F232B] text-white text-[13px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-[#FB923C]" />
                  <span>Full screen</span>
                </a>
                {onOpenWindowsGuide && (
                  <button
                    type="button"
                    onClick={onOpenWindowsGuide}
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-white hover:bg-[#FFF7ED] text-[#C2410C] border border-[#FED7AA] text-[13px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Laptop className="w-3.5 h-3.5" />
                    <span>Windows Laptop Setup</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onDownloadPackage}
                  disabled={downloadingPackage}
                  className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-white hover:bg-[#FAFAFB] text-[#0B0D11] border border-[#DCE0E5] text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  {downloadingPackage ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#EA580C]" />
                  ) : (
                    <Download className="w-3.5 h-3.5 text-[#EA580C]" />
                  )}
                  <span>{downloadingPackage ? 'Verifying ZIP...' : 'Windows ZIP'}</span>
                </button>
              </div>
            </div>

            <div className="rounded-2xl overflow-hidden border border-[#1E2028] shadow-[0_28px_70px_-28px_rgba(11,13,17,0.45)] bg-[#08080A]">
              {embeddedSoftware}
            </div>
          </div>
        </section>

        {/* FEATURES SECTION — "Everything in one program" (Video 00:13 – 00:22) */}
        <section
          id="features"
          className="py-16 sm:py-22 bg-white border-t border-[#E5E7EB] scroll-mt-16"
        >
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
            <div className="text-center max-w-2xl mx-auto">
              <p className="text-[12px] font-bold text-[#EA580C] tracking-wide mb-2">
                What ATunerMasterProByAWAT does
              </p>
              <h2 className="text-[30px] sm:text-[40px] font-extrabold tracking-[-0.025em] text-[#0B0D11] leading-tight text-balance">
                Everything in one program
              </h2>
              <p className="mt-2.5 text-[15px] text-[#525866]">
                Open a BIN file, pick the functions you need, and save.
              </p>
            </div>

            {/* 2x2 Feature Bento Grid */}
            <div className="mt-11 grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Card 1: Custom Tune */}
              <div className="rounded-2xl bg-[#FAFAFB] border border-[#E5E7EB] p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-2.5">
                    <Sliders className="w-4.5 h-4.5 text-[#EA580C]" />
                    <h3 className="text-[18px] font-extrabold text-[#0B0D11] tracking-tight">
                      Custom Tune
                    </h3>
                  </div>

                  {/* 4 Visual Artwork Cards matching video 00:15 */}
                  <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {CUSTOM_OPTION_META.slice(0, 4).map((item) => {
                      const active = selectedTuneKey === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => setSelectedTuneKey(item.key)}
                          className={`group relative aspect-[16/12] rounded-xl overflow-hidden bg-[#0B0B0D] text-left cursor-pointer transition-all ${
                            active
                              ? 'ring-2 ring-[#F97316]'
                              : 'ring-1 ring-black/10 hover:ring-[#F97316]/70'
                          }`}
                        >
                          <img
                            src={item.imageUrl}
                            alt={item.label}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                          />
                          <div className="absolute inset-0 bg-linear-to-t from-black/80 via-black/20 to-transparent" />
                          <span className="absolute bottom-1.5 left-2 right-2 text-[10.5px] font-bold text-white truncate">
                            {item.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Interactive 7-Option Selector Bar */}
                  <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Custom tune options">
                    {CUSTOM_OPTION_META.map((item) => {
                      const active = selectedTuneKey === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => setSelectedTuneKey(item.key)}
                          className={`px-2.5 py-1 rounded-lg text-[11.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-[#F97316] text-white'
                              : 'bg-[#FFF0E5] text-[#C2410C] hover:bg-[#FFE1CC]'
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <p className="mt-4 text-[13px] text-[#4B5563] pt-3 border-t border-[#E5E7EB]">
                  <strong className="text-[#0B0D11]">{activeTuneMeta.label}:</strong>{' '}
                  {activeTuneMeta.description}
                </p>
              </div>

              {/* Card 2: Automatic Map (Live interactive dark switches!) */}
              <div className="rounded-2xl bg-[#FAFAFB] border border-[#E5E7EB] p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-2.5">
                    <Wrench className="w-4.5 h-4.5 text-[#EA580C]" />
                    <h3 className="text-[18px] font-extrabold text-[#0B0D11] tracking-tight">
                      Automatic Map
                    </h3>
                  </div>
                  <p className="text-[13.5px] text-[#525866] mt-1">
                    One switch per function. No manual map editing.
                  </p>

                  <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {AUTO_OPTION_META.map((opt) => {
                      const on = Boolean(demoAutoSwitches[opt.key]);
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          role="switch"
                          aria-checked={on}
                          onClick={() =>
                            setDemoAutoSwitches((prev) => ({
                              ...prev,
                              [opt.key]: !prev[opt.key],
                            }))
                          }
                          className="h-12 px-4 rounded-xl bg-[#111318] hover:bg-[#191D26] text-white flex items-center justify-between transition-colors cursor-pointer"
                        >
                          <span className="text-[12.5px] font-extrabold tracking-tight">
                            {opt.label}
                          </span>
                          <span
                            className={`w-10 h-5 rounded-full p-0.5 transition-colors flex items-center ${
                              on ? 'bg-[#F97316] justify-end' : 'bg-white/20 justify-start'
                            }`}
                          >
                            <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <p className="mt-4 text-[12px] text-[#6B7280] pt-3 border-t border-[#E5E7EB] tabular-nums">
                  {Object.values(demoAutoSwitches).filter(Boolean).length} of 6 switches
                  active — click any switch above to test
                </p>
              </div>

              {/* Card 3: DTC Table */}
              <div className="rounded-2xl bg-[#FAFAFB] border border-[#E5E7EB] p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-2.5">
                    <FileCode2 className="w-4.5 h-4.5 text-[#EA580C]" />
                    <h3 className="text-[18px] font-extrabold text-[#0B0D11] tracking-tight">
                      DTC Table
                    </h3>
                  </div>
                  <p className="text-[13.5px] text-[#525866] mt-1.5 leading-relaxed">
                    Search the DTC list of the loaded ECU, select codes, and turn them off
                    in one click. Every action goes to the action log.
                  </p>
                </div>

                <div className="mt-5 divide-y divide-[#E5E7EB] border-t border-[#E5E7EB]">
                  {FEATURE_DTCS.map((row) => {
                    const isOff = demoDisabledDtcs.includes(row.code);
                    return (
                      <button
                        key={row.code}
                        type="button"
                        onClick={() =>
                          setDemoDisabledDtcs((prev) =>
                            prev.includes(row.code)
                              ? prev.filter((c) => c !== row.code)
                              : [...prev, row.code]
                          )
                        }
                        className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:text-[#EA580C] transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="font-mono font-bold text-[12.5px] text-[#0B0D11] shrink-0">
                            {row.code}
                          </span>
                          <span
                            className={`text-[12.5px] truncate ${
                              isOff ? 'text-neutral-400 line-through' : 'text-[#4B5563]'
                            }`}
                          >
                            {row.label}
                          </span>
                        </div>
                        <span
                          className={`text-[11px] font-mono font-extrabold shrink-0 ${
                            isOff ? 'text-[#DC2626]' : 'text-[#15803D]'
                          }`}
                        >
                          {isOff ? 'OFF' : 'ACTIVE'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Card 4: Original Files */}
              <div className="rounded-2xl bg-[#FAFAFB] border border-[#E5E7EB] p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-2.5">
                    <FolderOpen className="w-4.5 h-4.5 text-[#EA580C]" />
                    <h3 className="text-[18px] font-extrabold text-[#0B0D11] tracking-tight">
                      Original Files
                    </h3>
                  </div>
                  <p className="text-[13.5px] text-[#525866] mt-1.5 leading-relaxed">
                    Download original (stock) files from inside the program, then tune
                    them straight away.
                  </p>
                </div>

                <div className="mt-5 divide-y divide-[#E5E7EB] border-t border-[#E5E7EB]">
                  {STOCK_FILE_ROWS.map((item) => (
                    <a
                      key={item.ecu}
                      {...workspaceLinkProps(item.ecu)}
                      className="w-full py-2.5 flex items-center justify-between gap-3 text-left group cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-mono font-bold text-[#0B0D11] group-hover:text-[#EA580C] transition-colors truncate">
                          {item.file}
                        </div>
                        <div className="text-[11px] text-[#6B7280]">
                          {item.brand} · {item.ecu} · {item.size}
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11.5px] font-bold text-[#0B0D11] group-hover:text-[#EA580C] shrink-0 whitespace-nowrap">
                        <span>Load</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SUPPORTED ECUs — Full 130-ECU Searchable Catalog (Video 00:22 – 02:14) */}
        <SupportedEcusSection
          onOpenWebApp={onOpenWebApp}
          onDownloadPackage={onDownloadPackage}
          downloadingPackage={downloadingPackage}
        />

        {/* PRICING SECTION — "Start free. Upgrade when it pays off." (Video 02:15 – 02:22) */}
        <section
          id="pricing"
          className="py-18 sm:py-24 bg-white border-t border-[#E5E7EB] scroll-mt-16"
        >
          <div className="max-w-[1140px] mx-auto px-4 sm:px-6">
            <div className="text-center max-w-2xl mx-auto">
              <p className="text-[12px] font-bold text-[#EA580C] tracking-wide mb-2">
                Pricing
              </p>
              <h2 className="text-[30px] sm:text-[42px] font-extrabold tracking-[-0.025em] text-[#0B0D11] leading-[1.1] text-balance">
                Start free. Upgrade when it pays off.
              </h2>
              <p className="mt-3 text-[15px] text-[#525866]">
                Three simple plans. Pick the one that matches how many files you do.
              </p>

              {/* Monthly / Yearly Toggle */}
              <div className="mt-7 inline-flex items-center p-1 rounded-xl bg-[#F3F4F6] border border-[#E5E7EB]">
                <button
                  type="button"
                  onClick={() => setBilling('monthly')}
                  className={`h-9.5 px-5 rounded-lg text-[13px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    billing === 'monthly'
                      ? 'bg-[#0B0B0D] text-white'
                      : 'text-[#4B5563] hover:text-[#0B0D11]'
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setBilling('yearly')}
                  className={`inline-flex items-center gap-2 h-9.5 px-5 rounded-lg text-[13px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    billing === 'yearly'
                      ? 'bg-[#0B0B0D] text-white'
                      : 'text-[#4B5563] hover:text-[#0B0D11]'
                  }`}
                >
                  <span>Yearly</span>
                  <span
                    className={`text-[11px] font-extrabold ${
                      billing === 'yearly' ? 'text-[#4ADE80]' : 'text-[#15803D]'
                    }`}
                  >
                    save up to 50%
                  </span>
                </button>
              </div>
              <p className="mt-2.5 text-[11.5px] text-[#6B7280] font-mono tabular-nums">
                All prices in EUR (€) with USD ($) equivalent · 1 EUR ≈ ${EUR_TO_USD_RATE.toFixed(2)} USD
              </p>
            </div>

            {/* 3 Pricing Tier Cards */}
            <div className="mt-11 grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
              {/* Tier 1: BASIC */}
              <div className="rounded-2xl bg-[#FAFAFB] border border-[#E5E7EB] p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="font-extrabold tracking-wide text-[#0B0D11]">
                      BASIC
                    </span>
                    <span className="text-[#6B7280] font-medium">Pay as you go</span>
                  </div>

                  <div className="mt-5">
                    <div className="text-[42px] font-extrabold tracking-tight text-[#0B0D11] leading-none">
                      FREE
                    </div>
                    <p className="mt-3 text-[13px] text-[#525866] leading-relaxed">
                      No subscription. Pay only for the files you edit, with tokens.
                    </p>
                  </div>

                  <ul className="mt-6 pt-6 border-t border-[#E5E7EB] space-y-3 text-[13.5px] text-[#374151]">
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                      <span>All {TOTAL_ECU_COUNT} ECUs &amp; {TOTAL_BRAND_COUNT} brands</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                      <span>
                        Every option from €{minOptionEur} (≈ ${minOptionUsd} USD) per file
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                      <span>Up to 35% off when you combine options</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                      <span>Tokens never expire</span>
                    </li>
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={onDownloadPackage}
                  disabled={downloadingPackage}
                  className="mt-8 w-full inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl bg-white hover:bg-[#0B0B0D] text-[#0B0D11] hover:text-white border border-[#D1D5DB] hover:border-[#0B0B0D] text-[13.5px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                >
                  {downloadingPackage && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{downloadingPackage ? 'Verifying ZIP...' : 'Download free'}</span>
                </button>
              </div>

              {/* Tier 2: ADVANCED (Most Popular — highlighted orange border matching video!) */}
              <div className="relative rounded-2xl bg-white border-2 border-[#F97316] p-7 flex flex-col justify-between shadow-[0_24px_54px_-24px_rgba(249,115,22,0.35)]">
                <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-3.5 py-1 rounded-md bg-[#F97316] text-white text-[10.5px] font-extrabold tracking-wider whitespace-nowrap">
                  MOST POPULAR
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="font-extrabold tracking-wide text-[#0B0D11]">
                      ADVANCED
                    </span>
                    <span className="text-[#EA580C] font-semibold">All brands</span>
                  </div>

                  <div className="mt-5">
                    <div className="flex items-baseline gap-1.5 flex-wrap">
                      <span className="text-[44px] font-extrabold font-mono tabular-nums tracking-tight text-[#0B0D11] leading-none">
                        €{billing === 'yearly' ? advancedYearlyEur : advancedMonthlyEur}
                      </span>
                      <span className="text-[13px] text-[#6B7280] font-medium">
                        {billing === 'yearly' ? 'first year' : '/ month'}
                      </span>
                      <span className="text-[12px] font-mono tabular-nums text-[#6B7280] font-semibold">
                        (≈ ${billing === 'yearly' ? advancedYearlyUsd : advancedMonthlyUsd} USD)
                      </span>
                    </div>
                    {billing === 'yearly' ? (
                      <div className="mt-2 space-y-0.5 text-[12px]">
                        <p className="text-[#15803D] font-bold">
                          ≈ only €{advancedMonthlyEqEur}/month (${advancedMonthlyEqUsd}) · save {advancedSavePct}%
                        </p>
                        <p className="text-[#6B7280]">
                          Renew every year for only{' '}
                          <strong className="font-mono text-[#0B0D11]">
                            €{advancedRenewalEur}
                          </strong>{' '}
                          <span className="font-mono text-[11px]">(≈ ${advancedRenewalUsd} USD)</span>
                        </p>
                      </div>
                    ) : (
                      <p className="mt-2 text-[12px] text-[#6B7280]">
                        Billed monthly · switch to yearly anytime to save {advancedSavePct}%
                      </p>
                    )}
                  </div>

                  <ul className="mt-6 pt-6 border-t border-[#E5E7EB] space-y-3 text-[13.5px] text-[#111827]">
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#F97316] shrink-0 mt-0.5" />
                      <span>
                        <strong>IMMO OFF</strong> — free, unlimited
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#F97316] shrink-0 mt-0.5" />
                      <span>
                        <strong>DTC OFF</strong> — free, unlimited
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#F97316] shrink-0 mt-0.5" />
                      <span>
                        <strong>40% off</strong> every other option
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#F97316] shrink-0 mt-0.5" />
                      <span>All ECUs &amp; all brands</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#F97316] shrink-0 mt-0.5" />
                      <span>+30 bonus tokens every year</span>
                    </li>
                  </ul>
                </div>

                <a
                  {...workspaceLinkProps()}
                  className="mt-8 w-full inline-flex items-center justify-center h-11 px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[13.5px] font-bold transition-colors cursor-pointer shadow-sm"
                >
                  Get ADVANCED
                </a>
              </div>

              {/* Tier 3: SELECTED CAR (Interactive Brand Selector Dropdown!) */}
              <div className="rounded-2xl bg-[#FAFAFB] border border-[#E5E7EB] p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="font-extrabold tracking-wide text-[#0B0D11]">
                      SELECTED CAR
                    </span>
                    <span className="text-[#6B7280] font-medium">
                      One brand, everything
                    </span>
                  </div>

                  <div className="mt-4">
                    <label
                      htmlFor="selected-car-brand"
                      className="sr-only"
                    >
                      Select car brand for unlimited plan
                    </label>
                    <select
                      id="selected-car-brand"
                      value={selectedPlanBrandId}
                      onChange={(e) =>
                        setSelectedPlanBrandId(e.target.value as WebsiteBrandId)
                      }
                      className="w-full h-10 px-3 rounded-xl bg-white border border-[#D1D5DB] text-[13px] font-semibold text-[#0B0D11] focus:outline-none focus:border-[#F97316] cursor-pointer"
                    >
                      {WEBSITE_BRANDS.map((brand) => (
                        <option key={brand.id} value={brand.id}>
                          {brand.name} — {brandCounts[brand.id] ?? 0}{' '}
                          {(brandCounts[brand.id] ?? 0) === 1 ? 'ECU' : 'ECUs'}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="mt-4">
                    <div className="flex items-baseline gap-1.5 flex-wrap">
                      <span className="text-[42px] font-extrabold font-mono tabular-nums tracking-tight text-[#0B0D11] leading-none">
                        €{selectedBrandPriceEur}
                      </span>
                      <span className="text-[13px] text-[#6B7280] font-medium">
                        / {billing === 'yearly' ? 'year' : 'month'}
                      </span>
                      <span className="text-[12px] font-mono tabular-nums text-[#6B7280] font-semibold">
                        (≈ ${selectedBrandPriceUsd} USD)
                      </span>
                    </div>
                    {billing === 'yearly' ? (
                      <p className="mt-2 text-[12px] text-[#15803D] font-bold">
                        ≈ only €{selectedBrandMonthlyEqEur}/month (${selectedBrandMonthlyEqUsd}) · save 50%
                      </p>
                    ) : (
                      <p className="mt-2 text-[12px] text-[#6B7280]">
                        Billed monthly · save 50% with yearly billing
                      </p>
                    )}
                  </div>

                  <ul className="mt-6 pt-6 border-t border-[#E5E7EB] space-y-3 text-[13.5px] text-[#374151]">
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                      <span>Unlimited DTC OFF</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                      <span>Unlimited Automatic Map</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                      <span>10 Custom Tune files / day</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                      <span>
                        All {selectedBrandEcuCount} {selectedPlanBrand.name}{' '}
                        {selectedBrandEcuCount === 1 ? 'ECU' : 'ECUs'}
                      </span>
                    </li>
                  </ul>
                </div>

                <a
                  {...workspaceLinkProps()}
                  className="mt-8 w-full inline-flex items-center justify-center h-11 px-4 rounded-xl bg-white hover:bg-[#0B0B0D] text-[#0B0D11] hover:text-white border border-[#D1D5DB] hover:border-[#0B0B0D] text-[13.5px] font-bold transition-colors cursor-pointer"
                >
                  Get SELECTED CAR
                </a>
              </div>
            </div>

            {/* 3-Column Quick Decision Guide Strip (exact match to bottom of video 02:21-02:22) */}
            <div className="mt-8 pt-6 border-t border-[#E5E7EB] grid grid-cols-1 md:grid-cols-3 gap-5 text-[13px]">
              <div>
                <div className="font-bold text-[#0B0D11]">Few files a month?</div>
                <div className="text-[#525866] mt-0.5">
                  <span className="font-semibold text-[#EA580C]">BASIC</span> · free, pay
                  per file
                </div>
              </div>
              <div>
                <div className="font-bold text-[#0B0D11]">
                  Lots of IMMO &amp; DTC jobs, many brands?
                </div>
                <div className="text-[#525866] mt-0.5">
                  <span className="font-semibold text-[#EA580C]">ADVANCED</span> ·
                  they&apos;re free
                </div>
              </div>
              <div>
                <div className="font-bold text-[#0B0D11]">
                  Mostly one brand, full tuning?
                </div>
                <div className="text-[#525866] mt-0.5">
                  <span className="font-semibold text-[#EA580C]">SELECTED CAR</span> ·
                  everything unlimited
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* GALLERY SECTION (#gallery) */}
        <section
          id="gallery"
          className="py-16 sm:py-22 bg-[#F7F8FA] border-t border-[#E5E7EB] scroll-mt-16"
        >
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <p className="text-[12px] font-bold text-[#EA580C] tracking-wide mb-1.5">
                  Interface Gallery
                </p>
                <h2 className="text-[28px] sm:text-[36px] font-extrabold tracking-[-0.025em] text-[#0B0D11] leading-tight">
                  Built for fast bench &amp; OBD work
                </h2>
              </div>

              <div
                className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-white border border-[#DCE0E5]"
                role="tablist"
                aria-label="Gallery views"
              >
                {GALLERY_VIEWS.map((view) => (
                  <button
                    key={view.key}
                    type="button"
                    role="tab"
                    aria-selected={activeGallery === view.key}
                    onClick={() => setActiveGallery(view.key)}
                    className={`h-8.5 px-3 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      activeGallery === view.key
                        ? 'bg-[#0B0B0D] text-white'
                        : 'text-[#4B5563] hover:text-[#0B0D11]'
                    }`}
                  >
                    {view.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-8 grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)] gap-6 items-stretch">
              {/* Visual Showcase Frame */}
              <div className="rounded-2xl bg-[#0B0B0D] border border-white/10 p-5 sm:p-6 text-white flex flex-col justify-between">
                {activeGallery === 'calibration' && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 my-auto">
                    {CUSTOM_OPTION_META.slice(0, 6).map((card) => (
                      <div
                        key={card.key}
                        className="relative aspect-[16/11] rounded-xl overflow-hidden border border-white/10 bg-[#14161C]"
                      >
                        <img
                          src={card.imageUrl}
                          alt={card.label}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-linear-to-t from-black/85 via-black/25 to-transparent flex flex-col justify-end p-2.5">
                          <span className="text-[12px] font-bold text-white leading-tight">
                            {card.label}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {activeGallery === 'solutions' && (
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 my-auto">
                    {[
                      { l: 'IMMO', s: 'on' },
                      { l: 'DPF', s: 'locked' },
                      { l: 'EGR', s: 'off' },
                      { l: 'AdBlue', s: 'locked' },
                      { l: 'NOx', s: 'off' },
                      { l: 'Lambda', s: 'on' },
                      { l: 'CAT', s: 'on' },
                      { l: 'EVAP', s: 'off' },
                      { l: 'Flaps', s: 'off' },
                      { l: 'TVA', s: 'off' },
                      { l: 'MAF', s: 'off' },
                      { l: 'Torque', s: 'locked' },
                      { l: 'Start/Stop', s: 'on' },
                      { l: 'Readiness', s: 'off' },
                      { l: 'Cold Start', s: 'off' },
                      { l: 'Hot Start', s: 'off' },
                      { l: 'Launch', s: 'off' },
                      { l: 'OBD Unlock', s: 'locked' },
                    ].map((tile) => (
                      <div
                        key={tile.l}
                        className={`aspect-square rounded-xl p-2 flex flex-col justify-between text-left ${
                          tile.s === 'on'
                            ? 'bg-[#1D9A53] text-white'
                            : tile.s === 'off'
                              ? 'bg-[#C82329] text-white'
                              : 'bg-white/10 text-neutral-400'
                        }`}
                      >
                        <span className="text-[8.5px] font-mono font-bold uppercase opacity-80">
                          {tile.s === 'locked' ? (
                            <Lock className="w-3 h-3" />
                          ) : (
                            tile.s
                          )}
                        </span>
                        <span className="text-[10.5px] font-extrabold leading-tight">
                          {tile.l}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {activeGallery === 'dtc' && (
                  <div className="rounded-xl bg-[#13151B] border border-white/10 divide-y divide-white/[0.07] my-auto overflow-hidden">
                    {[
                      { code: 'P0420', status: 'OFF', text: 'Catalyst System Efficiency Below Threshold Bank 1' },
                      { code: 'P0136', status: 'OFF', text: 'O2 Sensor Circuit Malfunction (Bank 1 Sensor 2)' },
                      { code: 'P0401', status: 'ON', text: 'Exhaust Gas Recirculation Flow Insufficient' },
                      { code: 'P2002', status: 'ON', text: 'Particulate Trap Efficiency Below Threshold' },
                      { code: 'P0014', status: 'ON', text: 'Camshaft Position B Timing Over-Advanced' },
                    ].map((row) => (
                      <div
                        key={row.code}
                        className="px-4 py-3 flex items-center justify-between gap-3 text-[12px]"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="font-mono font-bold text-white shrink-0">
                            {row.code}
                          </span>
                          <span className="text-neutral-400 truncate">{row.text}</span>
                        </div>
                        <span
                          className={`font-mono font-extrabold text-[11px] shrink-0 ${
                            row.status === 'OFF' ? 'text-[#F87171]' : 'text-[#4ADE80]'
                          }`}
                        >
                          {row.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {activeGallery === 'checksum' && (
                  <div className="rounded-xl bg-[#13151B] border border-white/10 p-4 space-y-2.5 my-auto font-mono text-[12px]">
                    <div className="flex items-center justify-between pb-2.5 border-b border-white/10">
                      <span className="text-neutral-300 font-bold">
                        EDC17CP14 · 4 Flash Blocks
                      </span>
                      <span className="inline-flex items-center gap-1 text-[#4ADE80] font-bold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        ALL VERIFIED
                      </span>
                    </div>
                    {[
                      { id: 'BLK 01', range: '0x000000–0x03FFFF', hex: '9F4A2C11', state: 'FIXED' },
                      { id: 'BLK 02', range: '0x040000–0x0BFFFF', hex: 'E7180B44', state: 'FIXED' },
                      { id: 'BLK 03', range: '0x0C0000–0x13FFFF', hex: '55B19D02', state: 'OK' },
                      { id: 'BLK 04', range: '0x140000–0x1FFFFF', hex: 'A044F7C8', state: 'OK' },
                    ].map((blk) => (
                      <div
                        key={blk.id}
                        className="flex items-center justify-between gap-2 py-1 text-[11.5px]"
                      >
                        <span className="text-white font-bold">{blk.id}</span>
                        <span className="text-neutral-400 hidden sm:inline">{blk.range}</span>
                        <span className="text-[#FB923C] tabular-nums">0x{blk.hex}</span>
                        <span className="text-[#4ADE80] font-bold">{blk.state}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Editorial Summary Card */}
              <div className="rounded-2xl bg-white border border-[#E5E7EB] p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="text-[12px] font-bold text-[#EA580C]">
                    {currentGallery.label}
                  </div>
                  <h3 className="mt-2 text-[22px] font-extrabold text-[#0B0D11] leading-snug tracking-tight">
                    {currentGallery.title}
                  </h3>
                  <p className="mt-3 text-[14px] text-[#525866] leading-relaxed">
                    {currentGallery.summary}
                  </p>
                  <ul className="mt-5 space-y-2.5 text-[13px] text-[#374151]">
                    {currentGallery.highlights.map((h) => (
                      <li key={h} className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-[#F97316] shrink-0 mt-0.5" />
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <a
                  {...workspaceLinkProps()}
                  className="mt-6 inline-flex items-center justify-center gap-2 h-11 px-5 rounded-xl bg-[#0B0B0D] hover:bg-[#1F232B] text-white text-[13px] font-bold transition-colors cursor-pointer"
                >
                  <span>Try inside Web App</span>
                  <ArrowUpRight className="w-4 h-4 text-[#FB923C]" />
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* ABOUT & FOUNDER SECTION (#about / #founder) */}
        <section
          id="about"
          className="py-16 sm:py-22 bg-white border-t border-[#E5E7EB] scroll-mt-16"
        >
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-2 gap-8 items-stretch">
            <div className="flex flex-col justify-between space-y-5">
              <div>
                <p className="text-[12px] font-bold text-[#EA580C] tracking-wide mb-2">
                  About ATunerMasterProByAWAT
                </p>
                <h2 className="text-[28px] sm:text-[36px] font-extrabold tracking-[-0.025em] text-[#0B0D11] leading-tight text-balance">
                  Direct ECU calibration for working workshops
                </h2>
                <p className="mt-4 text-[15px] text-[#525866] leading-relaxed">
                  ATunerMasterProByAWAT removes slow file-service queues and repetitive
                  manual map hunting. Technicians open a stock BIN dump, select the
                  verified solutions or Stage calibration needed, recalculate multi-block
                  checksums, and write the file back in minutes.
                </p>
                <p className="mt-3 text-[15px] text-[#525866] leading-relaxed">
                  Every customer account is reviewed and approved personally by the
                  administrator so token balances, project histories, and support stay
                  fast, secure, and dedicated to real tuning shops.
                </p>
              </div>

              <div className="pt-5 border-t border-[#E5E7EB] grid grid-cols-3 gap-4">
                <div>
                  <div className="text-[20px] font-extrabold font-mono tabular-nums text-[#0B0D11]">
                    100%
                  </div>
                  <div className="text-[12px] text-[#6B7280] mt-0.5">
                    Checksum guarded
                  </div>
                </div>
                <div>
                  <div className="text-[20px] font-extrabold font-mono tabular-nums text-[#0B0D11]">
                    v{CURRENT_RELEASE_META.version}
                  </div>
                  <div className="text-[12px] text-[#6B7280] mt-0.5">
                    Current release
                  </div>
                </div>
                <div>
                  <div className="text-[20px] font-extrabold font-mono tabular-nums text-[#0B0D11]">
                    Win 10/11
                  </div>
                  <div className="text-[12px] text-[#6B7280] mt-0.5">
                    64-bit · localhost:25340
                  </div>
                </div>
              </div>
            </div>

            {/* Founder Card */}
            <div
              id="founder"
              className="rounded-2xl bg-[#0B0B0D] text-white p-7 sm:p-8 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-linear-to-br from-[#F97316] to-[#B91C1C] flex items-center justify-center text-[20px] font-extrabold tracking-tight text-white shrink-0">
                    AW
                  </div>
                  <div>
                    <div className="text-[11.5px] font-semibold text-[#FB923C]">
                      Founder &amp; Lead Administrator
                    </div>
                    <h3 className="text-[22px] font-extrabold tracking-tight text-white leading-tight">
                      AWAT
                    </h3>
                  </div>
                </div>

                <p className="mt-5 text-[14.5px] text-neutral-300 leading-relaxed">
                  &ldquo;Workshops deserve clean, dependable ECU software where every
                  switch is tested, checksums are verified before export, and support
                  comes directly from the person who built it.&rdquo;
                </p>
              </div>

              <div className="mt-7 pt-5 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[12.5px] text-neutral-300">
                  <ShieldCheck className="w-4 h-4 text-[#F97316]" />
                  <span>Direct admin-approved workshop access</span>
                </div>
                <a
                  {...workspaceLinkProps()}
                  className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[#FB923C] hover:text-white transition-colors cursor-pointer"
                >
                  <span>Request workshop approval</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* SUPPORT & QUICK START SECTION (#support) */}
        <section
          id="support"
          className="py-16 sm:py-22 bg-[#F7F8FA] border-t border-[#E5E7EB] scroll-mt-16"
        >
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 space-y-12">
            {/* 3-Step Quick Start */}
            <div>
              <p className="text-[12px] font-bold text-[#EA580C] tracking-wide mb-1.5">
                Quick Start &amp; Support
              </p>
              <h2 className="text-[28px] sm:text-[36px] font-extrabold tracking-[-0.025em] text-[#0B0D11] leading-tight">
                Up and running in three steps
              </h2>

              <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="rounded-2xl bg-white border border-[#E5E7EB] p-6">
                  <div className="text-[12px] font-mono font-bold text-[#EA580C]">
                    01. Install or Open
                  </div>
                  <h3 className="mt-2 text-[16px] font-extrabold text-[#0B0D11]">
                    Register with Google on Web or PC
                  </h3>
                  <p className="mt-1.5 text-[13.5px] text-[#525866] leading-relaxed">
                    Use the online software directly or extract the Windows 10/11 64-bit ZIP
                    and double-click{' '}
                    <span className="font-mono text-[11.5px] text-[#0B0D11]">
                      Install-ATunerMasterProByAWAT.bat
                    </span>
                    . Click Continue with Google to register.
                  </p>
                </div>

                <div className="rounded-2xl bg-white border border-[#E5E7EB] p-6">
                  <div className="text-[12px] font-mono font-bold text-[#EA580C]">
                    02. Admin Approval
                  </div>
                  <h3 className="mt-2 text-[16px] font-extrabold text-[#0B0D11]">
                    Get approved &amp; receive tokens
                  </h3>
                  <p className="mt-1.5 text-[13.5px] text-[#525866] leading-relaxed">
                    The administrator reviews your request and assigns your starting token
                    balance. Your workspace unlocks automatically in real time.
                  </p>
                </div>

                <div className="rounded-2xl bg-white border border-[#E5E7EB] p-6">
                  <div className="text-[12px] font-mono font-bold text-[#EA580C]">
                    03. Tune &amp; Save .bin
                  </div>
                  <h3 className="mt-2 text-[16px] font-extrabold text-[#0B0D11]">
                    Upload, auto-detect &amp; fix checksum
                  </h3>
                  <p className="mt-1.5 text-[13.5px] text-[#525866] leading-relaxed">
                    Drop your original ECU dump (Toyota Denso, Bosch, Continental, Delphi,
                    Hitachi, ACDelco) on web or{' '}
                    <span className="font-mono text-[11.5px] text-[#0B0D11]">
                      localhost:25340
                    </span>
                    , verify checksums, and save.
                  </p>
                </div>
              </div>
            </div>

            {/* FAQ Accordion + Support Contact */}
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)] gap-6 items-start">
              <div className="rounded-2xl bg-white border border-[#E5E7EB] divide-y divide-[#E5E7EB] overflow-hidden">
                {FAQ_ITEMS.map((item, idx) => {
                  const isOpen = openFaqIdx === idx;
                  return (
                    <div key={item.q}>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                        className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-[#FAFAFB] transition-colors cursor-pointer"
                      >
                        <span className="text-[14.5px] font-bold text-[#0B0D11]">
                          {item.q}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-[#6B7280] shrink-0 transition-transform duration-200 ${
                            isOpen ? 'rotate-180 text-[#EA580C]' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <div className="px-6 pb-5 text-[13.5px] text-[#525866] leading-relaxed">
                          {item.a}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="rounded-2xl bg-white border border-[#E5E7EB] p-6 space-y-4">
                <div className="flex items-center gap-2.5">
                  <Terminal className="w-4.5 h-4.5 text-[#EA580C]" />
                  <h3 className="text-[16px] font-extrabold text-[#0B0D11]">
                    Need direct help?
                  </h3>
                </div>
                <p className="text-[13.5px] text-[#525866] leading-relaxed">
                  For custom ECU inquiries, account approval follow-ups, or token
                  top-ups, contact the administrator directly or open the Customer
                  Portal.
                </p>
                <a
                  href="mailto:Anasranyea@gmail.com?subject=ATunerMasterProByAWAT%20Support"
                  className="inline-flex items-center gap-2 text-[13px] font-mono font-semibold text-[#0B0D11] hover:text-[#EA580C] transition-colors break-all"
                >
                  <Mail className="w-4 h-4 text-[#EA580C] shrink-0" />
                  <span>Anasranyea@gmail.com</span>
                </a>
                <div className="pt-2 flex flex-col gap-2">
                  <a
                    {...workspaceLinkProps()}
                    className="w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[13px] font-bold transition-colors cursor-pointer"
                  >
                    <span>{webAppCtaLabel}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={onDownloadPackage}
                    disabled={downloadingPackage}
                    className="w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#0B0D11] text-[13px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {downloadingPackage ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {downloadingPackage
                        ? 'Verifying ZIP...'
                        : 'Download Windows package'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="bg-white border-t border-[#E5E7EB] py-10">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1.5">
            <BrandWordmark />
            <p className="text-[12px] text-[#6B7280]">
              Professional ECU Calibration, Automatic Maps, DTC &amp; Checksum Suite.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] font-medium text-[#4B5563]">
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="hover:text-[#0B0D11] transition-colors whitespace-nowrap"
              >
                {link.label}
              </a>
            ))}
            <a
              {...workspaceLinkProps()}
              className="text-[#EA580C] hover:text-[#C2410C] font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              Web App
            </a>
          </div>
        </div>
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 mt-6 pt-6 border-t border-[#F0F1F4] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[12px] text-[#6B7280]">
          <span>© 2026 ATunerMasterProByAWAT. All rights reserved.</span>
          <span className="font-mono">v{CURRENT_RELEASE_META.version} · http://localhost:25340/#app</span>
        </div>
      </footer>

      {iosInstallOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install ATunerMasterProByAWAT on iOS"
          onClick={() => setIosInstallOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-[#E5E7EB] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[16px] font-extrabold text-[#0B0D11]">
                Install on Home Screen
              </h3>
              <button
                type="button"
                onClick={() => setIosInstallOpen(false)}
                aria-label="Close instructions"
                className="p-1 rounded-lg text-neutral-500 hover:bg-neutral-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ol className="list-decimal list-inside space-y-2 text-[13.5px] text-[#374151] leading-relaxed">
              <li>Tap the <strong>Share</strong> button in Safari.</li>
              <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
              <li>Tap <strong>Add</strong> to install ATunerMasterProByAWAT.</li>
            </ol>
            <button
              type="button"
              onClick={() => setIosInstallOpen(false)}
              className="w-full h-10 rounded-xl bg-[#0B0B0D] text-white text-[13px] font-bold cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
