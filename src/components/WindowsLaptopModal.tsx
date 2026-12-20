import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Laptop,
  Loader2,
  MonitorDown,
  ShieldCheck,
  X,
} from 'lucide-react';
import { getWorkspaceUrl, isEmbeddedInIframe } from '../utils/workspaceUrl';

interface WindowsLaptopModalProps {
  open: boolean;
  onClose: () => void;
  userEmail: string | null;
  onDownloadPackage: () => void;
  downloadingPackage?: boolean;
  canInstallPwa?: boolean;
  isPwaInstalled?: boolean;
  onInstallPwa?: () => void;
}

export const WindowsLaptopModal: React.FC<WindowsLaptopModalProps> = ({
  open,
  onClose,
  userEmail,
  onDownloadPackage,
  downloadingPackage = false,
  canInstallPwa = false,
  isPwaInstalled = false,
  onInstallPwa,
}) => {
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (!open) return null;

  const workspaceUrl = getWorkspaceUrl();
  const inIframe = isEmbeddedInIframe();

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(workspaceUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2200);
    } catch {
      // Ignore clipboard failures on locked-down frames
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Open ATunerMasterProByAWAT on Windows Laptop"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[660px] max-h-[92vh] overflow-y-auto rounded-2xl bg-[#0B0B0D] border border-white/12 text-white shadow-[0_30px_90px_-24px_rgba(0,0,0,0.95)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#F97316]/15 border border-[#F97316]/35 flex items-center justify-center shrink-0">
              <Laptop className="w-5 h-5 text-[#F97316]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[17px] font-extrabold tracking-tight text-white leading-tight">
                Open on Your Windows 10 / 11 Laptop
              </h2>
              <p className="text-[12px] text-neutral-400 mt-0.5 truncate">
                Use your approved Google account on any Windows 10/11 (64-bit) PC
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Windows laptop instructions"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Account Sync Notice */}
          <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] px-4 py-3 flex items-start gap-3">
            <ShieldCheck className="w-4.5 h-4.5 text-[#22C55E] shrink-0 mt-0.5" />
            <div className="text-[12.5px] text-neutral-300 leading-relaxed min-w-0">
              {userEmail ? (
                <>
                  Signed in as{' '}
                  <strong className="font-mono text-white break-all">{userEmail}</strong>. Sign
                  in with this same Google account on your Windows laptop — your Pro access, token
                  balance, and saved ECU projects sync automatically.
                </>
              ) : (
                <>
                  Every approved workshop account can run ATunerMasterProByAWAT on its own Windows
                  laptop. Sign in with the same approved Google email to sync your projects and
                  tokens automatically.
                </>
              )}
            </div>
          </div>

          {/* Two Methods Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Option 1: Standalone Windows App / Direct Chrome or Edge Window */}
            <div className="rounded-xl bg-[#111216] border border-white/[0.08] p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="text-[11px] font-mono font-bold uppercase tracking-[0.08em] text-[#FB923C]">
                  Option 1 · Fastest (Zero Setup)
                </div>
                <h3 className="mt-1.5 text-[15.5px] font-extrabold text-white">
                  Install Windows Desktop App (Chrome / Edge)
                </h3>
                <p className="mt-2 text-[12.5px] text-neutral-400 leading-relaxed">
                  Opens in its own dedicated Windows window with a Desktop &amp; Start Menu icon
                  and automatic updates.
                </p>

                <ol className="mt-3.5 space-y-1.5 text-[12px] text-neutral-300 list-decimal list-inside leading-relaxed">
                  <li>Open the direct workspace URL in Chrome or Microsoft Edge.</li>
                  <li>
                    Click <strong className="text-white">Install App</strong> (or Edge{' '}
                    <span className="font-mono text-neutral-200">Apps → Install this site</span>).
                  </li>
                  <li>Click <strong className="text-white">Continue with Google</strong>.</li>
                </ol>
              </div>

              <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                {canInstallPwa && !isPwaInstalled && onInstallPwa && (
                  <button
                    type="button"
                    onClick={() => {
                      onInstallPwa();
                      onClose();
                    }}
                    className="w-full h-10 px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[12.5px] font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <MonitorDown className="w-4 h-4" />
                    <span>Install Windows App Now</span>
                  </button>
                )}

                <a
                  href={workspaceUrl}
                  target={inIframe ? '_blank' : undefined}
                  rel={inIframe ? 'noopener noreferrer' : undefined}
                  onClick={() => {
                    if (!inIframe) onClose();
                  }}
                  className="w-full h-10 px-4 rounded-xl bg-white hover:bg-neutral-100 text-[#0B0D11] text-[12.5px] font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span>{inIframe ? 'Open in Own Browser Window' : 'Open Online Software'}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>

                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="w-full h-9 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-neutral-200 text-[12px] font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {copiedUrl ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                      <span className="text-[#4ADE80]">Direct link copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-neutral-400" />
                      <span>Copy direct link for Chrome / Edge</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Option 2: Offline-Ready Windows 10/11 64-bit Installer ZIP */}
            <div className="rounded-xl bg-[#111216] border border-[#F97316]/30 p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="text-[11px] font-mono font-bold uppercase tracking-[0.08em] text-[#F97316]">
                  Option 2 · Dedicated PC Installer
                </div>
                <h3 className="mt-1.5 text-[15.5px] font-extrabold text-white">
                  Windows 10 / 11 (64-bit) Local ZIP
                </h3>
                <p className="mt-2 text-[12.5px] text-neutral-400 leading-relaxed">
                  Full local desktop package with Desktop icon, Start Menu folder, and zero
                  external dependencies (no Node.js, Python, or Admin password needed).
                </p>

                <ol className="mt-3.5 space-y-1.5 text-[12px] text-neutral-300 list-decimal list-inside leading-relaxed">
                  <li>Download and <strong className="text-white">Extract All...</strong> the ZIP folder.</li>
                  <li>
                    Double-click{' '}
                    <span className="font-mono text-[#FDBA74] text-[11px]">
                      Install-ATunerMasterProByAWAT.bat
                    </span>
                    .
                  </li>
                  <li>
                    It opens{' '}
                    <span className="font-mono text-white text-[11px]">
                      http://localhost:25340/#app
                    </span>{' '}
                    — sign in with Google.
                  </li>
                </ol>
              </div>

              <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                <button
                  type="button"
                  onClick={onDownloadPackage}
                  disabled={downloadingPackage}
                  className="w-full h-10 px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-[12.5px] font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  {downloadingPackage ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying ZIP...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>Download Windows Installer ZIP</span>
                    </>
                  )}
                </button>

                <div className="flex items-start gap-2 text-[11px] text-neutral-400 pt-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] shrink-0 mt-0.5" />
                  <span>
                    Supports all 7 local fallback ports automatically and opens Google Sign-In
                    safely in Chrome / Edge.
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
