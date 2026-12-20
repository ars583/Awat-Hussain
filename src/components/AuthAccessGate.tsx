import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Clock,
  Download,
  Laptop,
  Loader2,
  LogOut,
  Mail,
  Maximize2,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { ALL_ECUS, CAR_BRANDS } from '../data/ecuCatalog';
import {
  AccessState,
  CustomerRegistration,
  RegistrationFormInput,
} from '../types/ztune';
import { getWorkspaceUrl } from '../utils/workspaceUrl';

interface AuthAccessGateProps {
  accessState: AccessState;
  userEmail: string | null;
  userDisplayName: string | null;
  authBusy: boolean;
  syncError: string | null;
  registration: CustomerRegistration | null;
  submittingReg: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onRetrySync?: () => void;
  onSubmitRegistration: (input: RegistrationFormInput) => Promise<void>;
  onDownloadPackage: () => void;
  downloadingPackage?: boolean;
  onOpenWindowsGuide?: () => void;
  onBackToWebsite?: () => void;
  embedded?: boolean;
  onExpandFullScreen?: () => void;
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

export const AuthAccessGate: React.FC<AuthAccessGateProps> = ({
  accessState,
  userEmail,
  userDisplayName,
  authBusy,
  syncError,
  registration,
  submittingReg,
  onSignIn,
  onSignOut,
  onRetrySync,
  onSubmitRegistration,
  onDownloadPackage,
  downloadingPackage = false,
  onOpenWindowsGuide,
  onBackToWebsite,
  embedded = false,
  onExpandFullScreen,
}) => {
  const [fullName, setFullName] = useState(registration?.fullName || userDisplayName || '');
  const [workshopName, setWorkshopName] = useState(registration?.workshopName || '');
  const [phone, setPhone] = useState(registration?.phone || '');
  const [country, setCountry] = useState(registration?.country || '');
  const [note, setNote] = useState(registration?.note || '');
  const [editingRejected, setEditingRejected] = useState(false);

  const ecuCount = ALL_ECUS.length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !workshopName.trim()) return;
    await onSubmitRegistration({
      fullName: fullName.trim(),
      workshopName: workshopName.trim(),
      phone: phone.trim(),
      country: country.trim(),
      note: note.trim(),
    });
    setEditingRejected(false);
  };

  const containerCls = embedded
    ? 'min-h-[640px] bg-[#F6F7F9] flex flex-col'
    : 'min-h-screen bg-[#F6F7F9] flex flex-col';

  const showForm =
    accessState === 'unregistered' ||
    (accessState === 'rejected' && editingRejected);

  return (
    <div className={containerCls}>
      {/* Slim header */}
      <header className="h-14 bg-white border-b border-slate-200 px-5 sm:px-8 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-4">
          <span className="text-[15px] font-bold tracking-tight text-slate-900 whitespace-nowrap">
            ATunerMasterProByAWAT
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {onBackToWebsite && (
            <button
              type="button"
              onClick={onBackToWebsite}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Overview</span>
            </button>
          )}
          {onExpandFullScreen && (
            <button
              type="button"
              onClick={onExpandFullScreen}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Full screen</span>
            </button>
          )}
        </div>
      </header>

      {/* Main split content */}
      <main className="flex-1 flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-[920px] grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          {/* Left engineering summary column */}
          <div className="lg:col-span-5 bg-[#0F1216] text-white p-8 flex flex-col justify-between">
            <div>
              <div className="text-[12px] font-mono text-orange-400">
                ECU Calibration Suite
              </div>
              <h1 className="text-[24px] font-bold tracking-tight leading-[1.2] mt-3 text-balance">
                Professional recognition and checksum correction.
              </h1>
              <p className="text-[13.5px] text-slate-400 leading-relaxed mt-3">
                Clean zero-file workspace supporting binary auto-detection, all 18 solution toggles, 7 custom calibration modules, DTC management, and cloud backup sync.
              </p>
            </div>

            <div className="mt-10 pt-6 border-t border-white/10 space-y-3 text-[12.5px]">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Brands Supported</span>
                <span className="font-mono tabular-nums text-white">{CAR_BRANDS.length}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">ECU Definitions</span>
                <span className="font-mono tabular-nums text-white">{ecuCount}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Pre-loaded Files</span>
                <span className="font-mono tabular-nums text-white">0</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Default Disabled DTCs</span>
                <span className="font-mono tabular-nums text-white">0</span>
              </div>
            </div>
          </div>

          {/* Right auth / status panel */}
          <div className="lg:col-span-7 p-8 sm:p-10 flex flex-col justify-center">
            {accessState === 'loading' && (
              <div className="py-10 text-center">
                <Loader2 className="w-7 h-7 animate-spin text-orange-600 mx-auto" />
                <div className="text-[15px] font-semibold text-slate-900 mt-4">
                  Connecting to workspace…
                </div>
                <p className="text-[13px] text-slate-500 mt-1">
                  Verifying account access and cloud sync.
                </p>
                {syncError && (
                  <div className="mt-5 p-3.5 rounded-lg border border-red-200 bg-red-50 text-left text-[12.5px] text-red-800">
                    <div className="font-semibold">Connection error</div>
                    <div className="mt-1">{syncError}</div>
                    {onRetrySync && (
                      <button
                        type="button"
                        onClick={onRetrySync}
                        className="mt-3 h-8 px-3 rounded-md bg-red-700 hover:bg-red-800 text-white text-[12px] font-medium cursor-pointer"
                      >
                        Retry Sync
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {accessState === 'signed_out' && (
              <div>
                <h2 className="text-[20px] font-bold text-slate-900">
                  Sign in with Gmail
                </h2>
                <p className="text-[13.5px] text-slate-600 mt-1.5 leading-relaxed">
                  Sign in with your Gmail account to request access. New accounts remain locked until approved by the owner.
                </p>

                {syncError && (
                  <div className="mt-4 p-3 rounded-lg border border-red-200 bg-red-50 flex items-start gap-2.5 text-[12.5px] text-red-800">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{syncError}</span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={authBusy}
                  onClick={onSignIn}
                  className="mt-6 w-full h-11 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[13.5px] font-semibold inline-flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
                >
                  {authBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <GoogleIcon />
                  )}
                  <span>{authBusy ? 'Signing in…' : 'Continue with Gmail'}</span>
                </button>

                <div className="mt-6 pt-5 border-t border-slate-100 flex flex-wrap items-center gap-4 text-[12.5px] text-slate-600">
                  <button
                    type="button"
                    disabled={downloadingPackage}
                    onClick={onDownloadPackage}
                    className="inline-flex items-center gap-1.5 hover:text-slate-900 cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{downloadingPackage ? 'Preparing…' : 'Windows ZIP Package'}</span>
                  </button>
                  {onOpenWindowsGuide && (
                    <button
                      type="button"
                      onClick={onOpenWindowsGuide}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 cursor-pointer"
                    >
                      <Laptop className="w-3.5 h-3.5" />
                      <span>Desktop Setup Guide</span>
                    </button>
                  )}
                  <a
                    href={getWorkspaceUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 hover:text-slate-900"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Open in New Window</span>
                  </a>
                </div>
              </div>
            )}

            {accessState === 'unverified' && (
              <div>
                <Mail className="w-7 h-7 text-amber-600" />
                <h2 className="text-[20px] font-bold text-slate-900 mt-3">
                  Email verification required
                </h2>
                <p className="text-[13.5px] text-slate-600 mt-1.5">
                  Please verify <span className="font-mono text-slate-900">{userEmail}</span> and sign in again to request access.
                </p>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="mt-6 inline-flex items-center gap-2 h-9 px-4 rounded-lg border border-slate-200 hover:bg-slate-50 text-[13px] font-medium text-slate-800 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}

            {accessState === 'gmail_only' && (
              <div>
                <Mail className="w-7 h-7 text-red-600" />
                <h2 className="text-[20px] font-bold text-slate-900 mt-3">
                  Gmail account required
                </h2>
                <p className="text-[13.5px] text-slate-600 mt-1.5 leading-relaxed">
                  You signed in with <span className="font-mono text-slate-900">{userEmail}</span>. Only verified <span className="font-mono text-slate-900">@gmail.com</span> accounts are accepted, and every account requires owner approval before entering.
                </p>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="mt-6 inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-[13px] font-medium text-white cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Switch to Gmail Account</span>
                </button>
              </div>
            )}

            {showForm && (
              <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
                <div>
                  <h2 className="text-[20px] font-bold text-slate-900">
                    Request workshop access
                  </h2>
                  <p className="text-[13px] text-slate-600 mt-1">
                    Signed in as <span className="font-mono text-slate-800">{userEmail}</span>. Submit your workshop details for approval.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-[12px] font-medium text-slate-700">Full Name *</span>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="mt-1 w-full h-9 px-3 rounded-lg border border-slate-200 text-[13px] focus:outline-none focus:border-orange-500"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[12px] font-medium text-slate-700">Workshop Name *</span>
                    <input
                      type="text"
                      required
                      value={workshopName}
                      onChange={(e) => setWorkshopName(e.target.value)}
                      className="mt-1 w-full h-9 px-3 rounded-lg border border-slate-200 text-[13px] focus:outline-none focus:border-orange-500"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[12px] font-medium text-slate-700">Phone</span>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="mt-1 w-full h-9 px-3 rounded-lg border border-slate-200 text-[13px] focus:outline-none focus:border-orange-500"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[12px] font-medium text-slate-700">Country</span>
                    <input
                      type="text"
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      className="mt-1 w-full h-9 px-3 rounded-lg border border-slate-200 text-[13px] focus:outline-none focus:border-orange-500"
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="text-[12px] font-medium text-slate-700">Notes (optional)</span>
                  <textarea
                    rows={2}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Flasher tools or vehicle brands you service"
                    className="mt-1 w-full p-3 rounded-lg border border-slate-200 text-[13px] focus:outline-none focus:border-orange-500 resize-none"
                  />
                </label>

                {syncError && (
                  <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-[12.5px] text-red-800">
                    {syncError}
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 text-[12.5px] text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                  <button
                    type="submit"
                    disabled={submittingReg || !fullName.trim() || !workshopName.trim()}
                    className="inline-flex items-center gap-2 h-9 px-5 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-[13px] font-semibold cursor-pointer"
                  >
                    {submittingReg ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>{submittingReg ? 'Submitting…' : 'Submit Request'}</span>
                  </button>
                </div>
              </form>
            )}

            {accessState === 'pending' && (
              <div>
                <Clock className="w-7 h-7 text-amber-600" />
                <h2 className="text-[20px] font-bold text-slate-900 mt-3">
                  Waiting for owner approval
                </h2>
                <p className="text-[13.5px] text-slate-600 mt-1.5 leading-relaxed">
                  Your Gmail request for <span className="font-semibold text-slate-900">{registration?.workshopName || userEmail}</span> is pending approval. Access unlocks automatically once the owner approves your account.
                </p>
                <div className="mt-6 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg border border-slate-200 hover:bg-slate-50 text-[13px] font-medium text-slate-800 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            )}

            {accessState === 'rejected' && !editingRejected && (
              <div>
                <AlertCircle className="w-7 h-7 text-red-600" />
                <h2 className="text-[20px] font-bold text-slate-900 mt-3">
                  Access request declined
                </h2>
                <p className="text-[13.5px] text-slate-600 mt-1.5">
                  {registration?.adminNote || 'Please update your workshop details and resubmit.'}
                </p>
                <div className="mt-6 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setEditingRejected(true)}
                    className="h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-medium cursor-pointer"
                  >
                    Edit &amp; Resubmit
                  </button>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="h-9 px-4 rounded-lg border border-slate-200 hover:bg-slate-50 text-[13px] font-medium text-slate-700 cursor-pointer"
                  >
                    Sign Out
                  </button>
                </div>
              </div>
            )}

            {accessState === 'suspended' && (
              <div>
                <Ban className="w-7 h-7 text-red-700" />
                <h2 className="text-[20px] font-bold text-slate-900 mt-3">
                  Account suspended
                </h2>
                <p className="text-[13.5px] text-slate-600 mt-1.5">
                  {registration?.adminNote || 'Contact your administrator to restore access.'}
                </p>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="mt-6 inline-flex items-center gap-1.5 h-9 px-4 rounded-lg border border-slate-200 hover:bg-slate-50 text-[13px] font-medium text-slate-800 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}

            {accessState === 'approved' && (
              <div className="py-6 text-center">
                <ShieldCheck className="w-7 h-7 text-emerald-600 mx-auto" />
                <div className="text-[15px] font-semibold text-slate-900 mt-3">
                  Opening workbench…
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
