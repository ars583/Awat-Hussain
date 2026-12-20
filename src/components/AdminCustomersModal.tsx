import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Check,
  Clock,
  Coins,
  Crown,
  Loader2,
  MapPin,
  Phone,
  Radio,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { MAX_SIGNIN_STARTING_TOKENS } from '../data/ecuCatalog';
import {
  CustomerRegistration,
  CustomerWalletSummary,
  PlanTier,
} from '../types/ztune';

type FilterTab = 'pending' | 'approved' | 'blocked' | 'all';

interface AdminCustomersModalProps {
  open: boolean;
  onClose: () => void;
  registrations: CustomerRegistration[];
  customerWallets: Record<string, CustomerWalletSummary>;
  busyUid: string | null;
  onApprove: (uid: string, startingTokens: number, adminNote?: string) => Promise<void>;
  onReject: (uid: string, adminNote?: string) => Promise<void>;
  onSuspend: (uid: string, adminNote?: string) => Promise<void>;
  onUpdateWallet: (uid: string, nextTokens: number, nextPlan: PlanTier) => Promise<void>;
  onDelete: (uid: string) => Promise<void>;
  onOpenLiveUpdates?: () => void;
}

function formatDate(ms: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export const AdminCustomersModal: React.FC<AdminCustomersModalProps> = ({
  open,
  onClose,
  registrations,
  customerWallets,
  busyUid,
  onApprove,
  onReject,
  onSuspend,
  onUpdateWallet,
  onDelete,
  onOpenLiveUpdates,
}) => {
  const [tab, setTab] = useState<FilterTab>('pending');
  const [queryText, setQueryText] = useState('');

  // Per-row draft inputs
  const [tokenDrafts, setTokenDrafts] = useState<Record<string, string>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  // Expanded inline panels
  const [editingWalletUid, setEditingWalletUid] = useState<string | null>(null);
  const [walletTokensInput, setWalletTokensInput] = useState<string>('0');
  const [walletPlanInput, setWalletPlanInput] = useState<PlanTier>('standard');

  const [suspendingUid, setSuspendingUid] = useState<string | null>(null);
  const [suspendNote, setSuspendNote] = useState<string>('');

  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let blocked = 0;
    for (const r of registrations) {
      if (r.status === 'pending') pending++;
      else if (r.status === 'approved') approved++;
      else blocked++;
    }
    return { pending, approved, blocked, all: registrations.length };
  }, [registrations]);

  // If modal opens with 0 pending but existing customers, switch to 'all' automatically once
  useEffect(() => {
    if (!open) return;
    setEditingWalletUid(null);
    setSuspendingUid(null);
    setConfirmDeleteUid(null);
    if (counts.pending > 0) {
      setTab('pending');
    } else if (counts.approved > 0) {
      setTab('approved');
    } else {
      setTab('all');
    }
    // Only reset on modal open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return registrations.filter((r) => {
      if (tab === 'pending' && r.status !== 'pending') return false;
      if (tab === 'approved' && r.status !== 'approved') return false;
      if (tab === 'blocked' && r.status !== 'rejected' && r.status !== 'suspended') {
        return false;
      }
      if (!q) return true;
      return (
        r.fullName.toLowerCase().includes(q) ||
        r.workshopName.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        r.country.toLowerCase().includes(q) ||
        r.phone.toLowerCase().includes(q)
      );
    });
  }, [registrations, tab, queryText]);

  if (!open) return null;

  const getDraftTokens = (r: CustomerRegistration): string => {
    if (tokenDrafts[r.uid] !== undefined) return tokenDrafts[r.uid];
    return String(
      r.startingTokens > 0
        ? Math.min(MAX_SIGNIN_STARTING_TOKENS, r.startingTokens)
        : MAX_SIGNIN_STARTING_TOKENS
    );
  };

  const parseTokenValue = (
    raw: string,
    fallback = MAX_SIGNIN_STARTING_TOKENS,
    maxLimit = 1000000
  ): number => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return Math.min(maxLimit, fallback);
    return Math.max(0, Math.min(maxLimit, Math.round(n)));
  };

  const getDraftNote = (r: CustomerRegistration): string => {
    if (noteDrafts[r.uid] !== undefined) return noteDrafts[r.uid];
    return r.adminNote;
  };

  const openWalletEditor = (r: CustomerRegistration) => {
    const wallet = customerWallets[r.uid];
    setSuspendingUid(null);
    setConfirmDeleteUid(null);
    setEditingWalletUid(r.uid);
    setWalletTokensInput(
      String(
        wallet
          ? wallet.tokens
          : Math.min(MAX_SIGNIN_STARTING_TOKENS, r.startingTokens || MAX_SIGNIN_STARTING_TOKENS)
      )
    );
    setWalletPlanInput(wallet ? wallet.plan : 'pro');
  };

  const tabs: { id: FilterTab; label: string; count: number }[] = [
    { id: 'pending', label: 'Pending', count: counts.pending },
    { id: 'approved', label: 'Approved', count: counts.approved },
    { id: 'blocked', label: 'Rejected / Suspended', count: counts.blocked },
    { id: 'all', label: 'All', count: counts.all },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/70 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-customers-title"
        className="w-full max-w-[920px] max-h-[88vh] rounded-2xl bg-[#F7F8FA] text-[#0F1115] border border-white/10 shadow-[0_32px_90px_-20px_rgba(0,0,0,0.8)] flex flex-col overflow-hidden"
      >
        {/* Dark Automotive Header */}
        <div className="bg-[#0B0B0D] text-white px-5 sm:px-6 py-4 flex items-center justify-between gap-4 shrink-0 border-b border-white/[0.08]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#F97316]/15 border border-[#F97316]/35 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4.5 h-4.5 text-[#F97316]" />
            </div>
            <div className="min-w-0">
              <h2
                id="admin-customers-title"
                className="text-[16px] font-extrabold tracking-tight leading-tight truncate"
              >
                Customer Approvals &amp; Wallets
              </h2>
              <p className="text-[11.5px] text-neutral-400 mt-0.5 truncate">
                New sign-ins are capped at {MAX_SIGNIN_STARTING_TOKENS} starting tokens — grant extra tokens anytime in Manage Wallet
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenLiveUpdates && (
              <button
                type="button"
                onClick={onOpenLiveUpdates}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-[11.5px] font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                <Radio className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Publish Live Update</span>
                <span className="sm:hidden">Live Update</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close customer approvals modal"
              className="w-8 h-8 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filter Bar + Search */}
        <div className="bg-white border-b border-[#E5E7EB] px-5 sm:px-6 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter registrations">
            {tabs.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 h-8.5 px-3 rounded-lg text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#0B0B0D] text-white'
                      : 'bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#374151]'
                  }`}
                >
                  <span>{item.label}</span>
                  <span
                    className={`font-mono tabular-nums text-[10.5px] font-bold px-1.5 py-0.5 rounded-md ${
                      active
                        ? item.id === 'pending' && item.count > 0
                          ? 'bg-[#F97316] text-white'
                          : 'bg-white/15 text-white'
                        : item.id === 'pending' && item.count > 0
                          ? 'bg-[#FFF0E5] text-[#C2410C]'
                          : 'bg-white text-[#4B5563]'
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full md:w-64 shrink-0">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              aria-label="Search customers by name, workshop, email, phone, or country"
              placeholder="Search name, workshop, email..."
              className="w-full h-8.5 pl-8.5 pr-3 rounded-lg bg-[#F7F8FA] border border-[#DCE0E5] text-[12px] text-[#0F1115] placeholder:text-neutral-400 focus:outline-none focus:border-[#F97316] focus:bg-white transition-colors"
            />
          </div>
        </div>

        {/* Scrollable Customer List */}
        <div className="flex-1 overflow-y-auto ztune-scroll-light p-4 sm:p-6 space-y-3">
          {filtered.length === 0 ? (
            <div className="rounded-2xl bg-white border border-[#E5E7EB] py-14 px-6 text-center">
              <div className="w-11 h-11 rounded-xl bg-[#F3F4F6] text-neutral-500 flex items-center justify-center mx-auto mb-3">
                <Users className="w-5 h-5" />
              </div>
              <div className="text-[14px] font-bold text-[#111827]">
                {queryText.trim()
                  ? 'No matching customers'
                  : tab === 'pending'
                    ? 'No pending registrations'
                    : tab === 'approved'
                      ? 'No approved customers yet'
                      : tab === 'blocked'
                        ? 'No rejected or suspended accounts'
                        : 'No customer registrations yet'}
              </div>
              <p className="text-[12px] text-[#6B7280] mt-1 max-w-sm mx-auto">
                {queryText.trim()
                  ? 'Try clearing your search filter.'
                  : 'When a customer signs in with Google and submits their workshop details, they will appear here automatically.'}
              </p>
            </div>
          ) : (
            filtered.map((r) => {
              const isBusy = busyUid === r.uid;
              const wallet = customerWallets[r.uid];
              const isWalletOpen = editingWalletUid === r.uid;
              const isSuspendOpen = suspendingUid === r.uid;
              const isConfirmDelete = confirmDeleteUid === r.uid;

              const statusBadge =
                r.status === 'pending'
                  ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#B45309]'
                  : r.status === 'approved'
                    ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#15803D]'
                    : r.status === 'rejected'
                      ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#B91C1C]'
                      : 'bg-neutral-900 border-neutral-800 text-red-300';

              return (
                <div
                  key={r.uid}
                  className="rounded-2xl bg-white border border-[#E5E7EB] p-4 sm:p-5 shadow-2xs space-y-4"
                >
                  {/* Row Header: Identity + Metadata */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[14.5px] font-extrabold text-[#0B0D11] leading-tight wrap-break-word">
                          {r.fullName}
                        </h3>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-[0.06em] ${statusBadge}`}
                        >
                          {r.status === 'pending' && <Clock className="w-2.5 h-2.5" />}
                          {r.status === 'approved' && <Check className="w-2.5 h-2.5" />}
                          {r.status === 'suspended' && <Ban className="w-2.5 h-2.5" />}
                          {r.status}
                        </span>
                      </div>

                      <div className="text-[12.5px] font-semibold text-[#374151] wrap-break-word">
                        {r.workshopName}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11.5px] text-[#6B7280] pt-0.5">
                        <span className="font-mono text-[#374151] break-all">{r.email}</span>
                        {r.phone && (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3 text-neutral-400" />
                            <span>{r.phone}</span>
                          </span>
                        )}
                        {r.country && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-neutral-400" />
                            <span>{r.country}</span>
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Right side timestamp / live balance */}
                    <div className="flex sm:flex-col items-start sm:items-end justify-between gap-1.5 shrink-0">
                      <span className="text-[11px] text-neutral-400 font-mono tabular-nums whitespace-nowrap">
                        {formatDate(r.updatedAtMs)}
                      </span>
                      {r.status === 'approved' && (
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-baseline gap-1 px-2.5 py-1 rounded-lg bg-[#FFF6EB] border border-[#FED7AA]">
                            <span className="text-[12.5px] font-extrabold font-mono tabular-nums text-[#C2410C]">
                              {(wallet ? wallet.tokens : r.startingTokens).toLocaleString()}
                            </span>
                            <span className="text-[10.5px] font-medium text-[#9A6E4E]">
                              tokens
                            </span>
                          </span>
                          {wallet ? (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-bold uppercase ${
                                wallet.plan === 'pro'
                                  ? 'bg-[#0B0B0D] text-[#FB923C]'
                                  : 'bg-[#F3F4F6] text-[#4B5563]'
                              }`}
                            >
                              {wallet.plan === 'pro' && <Crown className="w-3 h-3" />}
                              {wallet.plan}
                            </span>
                          ) : (
                            <span className="text-[10.5px] font-medium text-neutral-400">
                              Not signed in yet
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Customer note / prior admin note */}
                  {(r.note || (r.adminNote && r.status !== 'pending')) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
                      {r.note && (
                        <div className="rounded-xl bg-[#F7F8FA] border border-[#E5E7EB] px-3 py-2">
                          <div className="text-[10px] font-bold uppercase tracking-[0.07em] text-[#6B7280] mb-0.5">
                            Customer note
                          </div>
                          <p className="text-[#1F2937] wrap-break-word">{r.note}</p>
                        </div>
                      )}
                      {r.adminNote && r.status !== 'pending' && (
                        <div className="rounded-xl bg-[#FFF7ED] border border-[#FED7AA] px-3 py-2">
                          <div className="text-[10px] font-bold uppercase tracking-[0.07em] text-[#C2410C] mb-0.5">
                            Admin note{r.reviewedBy ? ` · ${r.reviewedBy}` : ''}
                          </div>
                          <p className="text-[#7C2D12] wrap-break-word">{r.adminNote}</p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* PENDING ACTIONS */}
                  {r.status === 'pending' && (
                    <div className="pt-3 border-t border-[#F0F1F4] flex flex-col lg:flex-row lg:items-end gap-3">
                      <div className="grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)] gap-2.5 flex-1">
                        <div>
                          <label
                            htmlFor={`tokens-${r.uid}`}
                            className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#6B7280] mb-1"
                          >
                            Starting tokens (max {MAX_SIGNIN_STARTING_TOKENS})
                          </label>
                          <input
                            id={`tokens-${r.uid}`}
                            type="number"
                            min={0}
                            max={MAX_SIGNIN_STARTING_TOKENS}
                            step={10}
                            value={getDraftTokens(r)}
                            onChange={(e) =>
                              setTokenDrafts((prev) => ({ ...prev, [r.uid]: e.target.value }))
                            }
                            className="w-full h-9 px-2.5 rounded-lg bg-[#F7F8FA] border border-[#DCE0E5] font-mono tabular-nums text-[12.5px] font-bold text-[#0F1115] focus:outline-none focus:border-[#F97316] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`note-${r.uid}`}
                            className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#6B7280] mb-1"
                          >
                            Admin note (optional)
                          </label>
                          <input
                            id={`note-${r.uid}`}
                            type="text"
                            maxLength={200}
                            value={getDraftNote(r)}
                            onChange={(e) =>
                              setNoteDrafts((prev) => ({ ...prev, [r.uid]: e.target.value }))
                            }
                            placeholder="Optional note or rejection reason"
                            className="w-full h-9 px-2.5 rounded-lg bg-[#F7F8FA] border border-[#DCE0E5] text-[12.5px] text-[#0F1115] placeholder:text-neutral-400 focus:outline-none focus:border-[#F97316] focus:bg-white"
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void onApprove(
                              r.uid,
                              parseTokenValue(
                                getDraftTokens(r),
                                MAX_SIGNIN_STARTING_TOKENS,
                                MAX_SIGNIN_STARTING_TOKENS
                              ),
                              getDraftNote(r)
                            )
                          }
                          className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-[12px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <UserCheck className="w-3.5 h-3.5" />
                          )}
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void onReject(r.uid, getDraftNote(r))}
                          className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FCA5A5] text-[#DC2626] text-[12px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                        >
                          <UserX className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* APPROVED ACTIONS */}
                  {r.status === 'approved' && (
                    <div className="pt-3 border-t border-[#F0F1F4] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[11px] text-[#6B7280]">
                          {r.reviewedBy
                            ? `Approved by ${r.reviewedBy}`
                            : 'Approved by administrator'}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              isWalletOpen ? setEditingWalletUid(null) : openWalletEditor(r)
                            }
                            className={`inline-flex items-center gap-1.5 h-8.5 px-3 rounded-lg border text-[12px] font-semibold transition-colors cursor-pointer ${
                              isWalletOpen
                                ? 'bg-[#0B0B0D] border-[#0B0B0D] text-white'
                                : 'bg-white hover:bg-[#F7F8FA] border-[#DCE0E5] text-[#111827]'
                            }`}
                          >
                            <Coins className="w-3.5 h-3.5 text-[#F97316]" />
                            <span>Manage wallet</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setEditingWalletUid(null);
                              if (isSuspendOpen) {
                                setSuspendingUid(null);
                              } else {
                                setSuspendingUid(r.uid);
                                setSuspendNote('');
                              }
                            }}
                            className="inline-flex items-center gap-1.5 h-8.5 px-3 rounded-lg bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FCA5A5] text-[#DC2626] text-[12px] font-semibold transition-colors cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Suspend access</span>
                          </button>
                        </div>
                      </div>

                      {isWalletOpen && (
                        <div className="rounded-xl bg-[#F7F8FA] border border-[#E5E7EB] p-3.5 flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                          <div className="flex flex-wrap items-end gap-2.5">
                            <div>
                              <label
                                htmlFor={`wallet-tokens-${r.uid}`}
                                className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#6B7280] mb-1"
                              >
                                {wallet ? 'Token balance' : `Starting tokens (max ${MAX_SIGNIN_STARTING_TOKENS} until first sign-in)`}
                              </label>
                              <input
                                id={`wallet-tokens-${r.uid}`}
                                type="number"
                                min={0}
                                max={wallet ? 1000000 : MAX_SIGNIN_STARTING_TOKENS}
                                value={walletTokensInput}
                                onChange={(e) => setWalletTokensInput(e.target.value)}
                                className="w-36 h-9 px-2.5 rounded-lg bg-white border border-[#DCE0E5] font-mono tabular-nums text-[12.5px] font-bold text-[#0F1115] focus:outline-none focus:border-[#F97316]"
                              />
                            </div>

                            {wallet && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {[50, 100, 250, 500].map((delta) => (
                                  <button
                                    key={delta}
                                    type="button"
                                    onClick={() =>
                                      setWalletTokensInput(
                                        String(
                                          Math.min(
                                            1000000,
                                            parseTokenValue(walletTokensInput, 0) + delta
                                          )
                                        )
                                      )
                                    }
                                    className="h-9 px-2.5 rounded-lg bg-white hover:bg-[#FFF6EB] border border-[#DCE0E5] hover:border-[#FED7AA] font-mono tabular-nums text-[11.5px] font-bold text-[#C2410C] transition-colors cursor-pointer"
                                  >
                                    +{delta.toLocaleString()}
                                  </button>
                                ))}
                              </div>
                            )}

                            {wallet && (
                              <div>
                                <span className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#6B7280] mb-1">
                                  Plan tier
                                </span>
                                <div className="inline-flex rounded-lg border border-[#DCE0E5] bg-white p-0.5 h-9">
                                  {(['standard', 'pro'] as const).map((tier) => (
                                    <button
                                      key={tier}
                                      type="button"
                                      onClick={() => setWalletPlanInput(tier)}
                                      className={`px-3 rounded-md text-[11.5px] font-bold uppercase transition-colors cursor-pointer ${
                                        walletPlanInput === tier
                                          ? 'bg-[#0B0B0D] text-white'
                                          : 'text-[#4B5563] hover:text-[#111827]'
                                      }`}
                                    >
                                      {tier}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setEditingWalletUid(null)}
                              className="h-9 px-3 rounded-lg text-[12px] font-semibold text-[#4B5563] hover:bg-[#E5E7EB] transition-colors cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                await onUpdateWallet(
                                  r.uid,
                                  parseTokenValue(
                                    walletTokensInput,
                                    0,
                                    wallet ? 1000000 : MAX_SIGNIN_STARTING_TOKENS
                                  ),
                                  walletPlanInput
                                );
                                setEditingWalletUid(null);
                              }}
                              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-[12px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )}
                              <span>Save wallet</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {isSuspendOpen && (
                        <div className="rounded-xl bg-[#FEF2F2] border border-[#FCA5A5] p-3.5 flex flex-col sm:flex-row sm:items-end gap-2.5">
                          <div className="flex-1">
                            <label
                              htmlFor={`suspend-note-${r.uid}`}
                              className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#991B1B] mb-1"
                            >
                              Suspension reason (optional)
                            </label>
                            <input
                              id={`suspend-note-${r.uid}`}
                              type="text"
                              maxLength={200}
                              value={suspendNote}
                              onChange={(e) => setSuspendNote(e.target.value)}
                              placeholder="Customer sees this message immediately upon lockout"
                              className="w-full h-9 px-2.5 rounded-lg bg-white border border-[#FCA5A5] text-[12.5px] text-[#0F1115] placeholder:text-neutral-400 focus:outline-none focus:border-[#DC2626]"
                            />
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setSuspendingUid(null)}
                              className="h-9 px-3 rounded-lg text-[12px] font-semibold text-[#7F1D1D] hover:bg-red-100 transition-colors cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                await onSuspend(r.uid, suspendNote);
                                setSuspendingUid(null);
                              }}
                              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[12px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Ban className="w-3.5 h-3.5" />
                              )}
                              <span>Confirm suspend</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* REJECTED / SUSPENDED ACTIONS */}
                  {(r.status === 'rejected' || r.status === 'suspended') && (
                    <div className="pt-3 border-t border-[#F0F1F4] flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                      <div className="grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)] gap-2.5 flex-1">
                        {!wallet ? (
                          <div>
                            <label
                              htmlFor={`reactivate-tokens-${r.uid}`}
                              className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#6B7280] mb-1"
                            >
                              Starting tokens (max {MAX_SIGNIN_STARTING_TOKENS})
                            </label>
                            <input
                              id={`reactivate-tokens-${r.uid}`}
                              type="number"
                              min={0}
                              max={MAX_SIGNIN_STARTING_TOKENS}
                              step={10}
                              value={getDraftTokens(r)}
                              onChange={(e) =>
                                setTokenDrafts((prev) => ({ ...prev, [r.uid]: e.target.value }))
                              }
                              className="w-full h-9 px-2.5 rounded-lg bg-[#F7F8FA] border border-[#DCE0E5] font-mono tabular-nums text-[12.5px] font-bold text-[#0F1115] focus:outline-none focus:border-[#F97316] focus:bg-white"
                            />
                          </div>
                        ) : (
                          <div className="flex flex-col justify-end">
                            <span className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#6B7280] mb-1">
                              Existing wallet
                            </span>
                            <div className="h-9 px-2.5 rounded-lg bg-[#FFF6EB] border border-[#FED7AA] flex items-center font-mono tabular-nums text-[12px] font-bold text-[#C2410C]">
                              {wallet.tokens.toLocaleString()} tokens
                            </div>
                          </div>
                        )}
                        <div>
                          <label
                            htmlFor={`reactivate-note-${r.uid}`}
                            className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#6B7280] mb-1"
                          >
                            Admin note (optional)
                          </label>
                          <input
                            id={`reactivate-note-${r.uid}`}
                            type="text"
                            maxLength={200}
                            value={getDraftNote(r)}
                            onChange={(e) =>
                              setNoteDrafts((prev) => ({ ...prev, [r.uid]: e.target.value }))
                            }
                            placeholder="Optional note on re-activation"
                            className="w-full h-9 px-2.5 rounded-lg bg-[#F7F8FA] border border-[#DCE0E5] text-[12.5px] text-[#0F1115] placeholder:text-neutral-400 focus:outline-none focus:border-[#F97316] focus:bg-white"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void onApprove(
                              r.uid,
                              wallet
                                ? Math.min(MAX_SIGNIN_STARTING_TOKENS, r.startingTokens)
                                : parseTokenValue(
                                    getDraftTokens(r),
                                    MAX_SIGNIN_STARTING_TOKENS,
                                    MAX_SIGNIN_STARTING_TOKENS
                                  ),
                              getDraftNote(r)
                            )
                          }
                          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-[12px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <UserCheck className="w-3.5 h-3.5" />
                          )}
                          <span>{r.status === 'suspended' ? 'Re-activate' : 'Approve'}</span>
                        </button>

                        {isConfirmDelete ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                await onDelete(r.uid);
                                setConfirmDeleteUid(null);
                              }}
                              className="inline-flex items-center gap-1 h-9 px-3 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[12px] font-bold transition-colors cursor-pointer disabled:opacity-60"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Confirm delete</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteUid(null)}
                              className="h-9 px-2.5 rounded-lg bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[12px] font-semibold text-[#374151] transition-colors cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteUid(r.uid)}
                            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white hover:bg-[#FEF2F2] border border-[#DCE0E5] hover:border-[#FCA5A5] text-[#6B7280] hover:text-[#DC2626] text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
