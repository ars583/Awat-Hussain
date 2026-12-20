import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  OperationType,
  db,
  handleFirestoreError,
  isAdminEmail,
  isGmailEmail,
} from '../firebase';
import {
  AccessState,
  CustomerRegistration,
  CustomerWalletSummary,
  PlanTier,
  RegistrationFormInput,
  RegistrationStatus,
} from '../types/ztune';
import { MAX_SIGNIN_STARTING_TOKENS } from '../data/ecuCatalog';
import { playTone } from '../utils/sound';

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    const s = Number((val as { seconds: number }).seconds);
    return Number.isFinite(s) ? s * 1000 : Date.now();
  }
  return Date.now();
}

function parseRegistration(id: string, d: Record<string, unknown>): CustomerRegistration {
  const rawStatus = d.status;
  const status: RegistrationStatus =
    rawStatus === 'approved' ||
    rawStatus === 'rejected' ||
    rawStatus === 'suspended'
      ? rawStatus
      : 'pending';

  return {
    uid: String(d.uid ?? id),
    email: String(d.email ?? ''),
    fullName: String(d.fullName ?? ''),
    workshopName: String(d.workshopName ?? ''),
    phone: String(d.phone ?? ''),
    country: String(d.country ?? ''),
    note: String(d.note ?? ''),
    status,
    adminNote: String(d.adminNote ?? ''),
    startingTokens: Math.max(0, Math.min(1000000, Math.round(Number(d.startingTokens ?? 0)))),
    reviewedBy: String(d.reviewedBy ?? ''),
    createdAtMs: toMillis(d.createdAt),
    updatedAtMs: toMillis(d.updatedAt),
  };
}

interface UseCustomerAccessParams {
  user: User | null;
  authReady: boolean;
  soundEnabled: boolean;
  showToast: (title: string, subtitle: string, tone?: 'success' | 'info' | 'error') => void;
}

export function useCustomerAccess({
  user,
  authReady,
  soundEnabled,
  showToast,
}: UseCustomerAccessParams) {
  const uid = user?.uid ?? null;
  const email = user?.email ?? null;
  const emailVerified = Boolean(user?.emailVerified);

  const [registration, setRegistration] = useState<CustomerRegistration | null>(null);
  const [regLoadedUid, setRegLoadedUid] = useState<string | null>(null);
  const [submittingReg, setSubmittingReg] = useState(false);

  const [allRegistrations, setAllRegistrations] = useState<CustomerRegistration[]>([]);
  const [customerWallets, setCustomerWallets] = useState<Record<string, CustomerWalletSummary>>({});
  const [adminBusyUid, setAdminBusyUid] = useState<string | null>(null);

  const prevStatusRef = useRef<RegistrationStatus | null>(null);
  const knownPendingIdsRef = useRef<Set<string> | null>(null);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const isAdmin = Boolean(uid && emailVerified && isAdminEmail(email));
  const isAllowedGmail = Boolean(uid && emailVerified && isGmailEmail(email));

  // Real-time listener: customer's own registration record (verified Gmail accounts only)
  useEffect(() => {
    if (!authReady || !uid || isAdmin || !emailVerified || !isAllowedGmail) {
      setRegistration(null);
      setRegLoadedUid(uid && (isAdmin || !emailVerified || !isAllowedGmail) ? uid : null);
      prevStatusRef.current = null;
      return;
    }

    const path = `registrations/${uid}`;
    const regRef = doc(db, 'registrations', uid);
    const unsub = onSnapshot(
      regRef,
      (snap) => {
        if (!snap.exists()) {
          setRegistration(null);
          setRegLoadedUid(uid);
          prevStatusRef.current = null;
          return;
        }
        const parsed = parseRegistration(snap.id, snap.data() as Record<string, unknown>);
        const prev = prevStatusRef.current;
        if (prev === 'pending' && parsed.status === 'approved') {
          playTone(soundEnabledRef.current, 'success');
          showToast('Account approved', 'Welcome to ATunerMasterProByAWAT', 'success');
        } else if (prev && (prev === 'rejected' || prev === 'suspended') && parsed.status === 'approved') {
          playTone(soundEnabledRef.current, 'success');
          showToast('Account reactivated', 'Welcome back to ATunerMasterProByAWAT', 'success');
        } else if (prev === 'pending' && parsed.status === 'rejected') {
          playTone(soundEnabledRef.current, 'locked');
          showToast('Registration not approved', 'Review the administrator note below', 'error');
        } else if (prev !== 'suspended' && parsed.status === 'suspended') {
          playTone(soundEnabledRef.current, 'locked');
          showToast('Access suspended', 'Contact the administrator for details', 'error');
        }
        prevStatusRef.current = parsed.status;
        setRegistration(parsed);
        setRegLoadedUid(uid);
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, path);
      }
    );

    return unsub;
  }, [authReady, uid, isAdmin, emailVerified, isAllowedGmail, showToast]);

  // Real-time listener (Admin ONLY): all customer registrations
  useEffect(() => {
    if (!authReady || !isAdmin || !uid) {
      setAllRegistrations([]);
      knownPendingIdsRef.current = null;
      return;
    }

    const path = 'registrations';
    const q = query(collection(db, 'registrations'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => parseRegistration(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => {
            const rank = (s: RegistrationStatus) =>
              s === 'pending' ? 0 : s === 'approved' ? 1 : s === 'rejected' ? 2 : 3;
            const diff = rank(a.status) - rank(b.status);
            if (diff !== 0) return diff;
            return b.updatedAtMs - a.updatedAtMs;
          });

        const currentPending = new Set(list.filter((r) => r.status === 'pending').map((r) => r.uid));
        if (knownPendingIdsRef.current !== null) {
          for (const item of list) {
            if (item.status === 'pending' && !knownPendingIdsRef.current.has(item.uid)) {
              playTone(soundEnabledRef.current, 'tick');
              showToast(
                'New customer registration',
                `${item.fullName} · ${item.workshopName}`,
                'info'
              );
              break;
            }
          }
        }
        knownPendingIdsRef.current = currentPending;
        setAllRegistrations(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );

    return unsub;
  }, [authReady, isAdmin, uid, showToast]);

  // Real-time listener (Admin ONLY): live customer wallets from /users
  useEffect(() => {
    if (!authReady || !isAdmin || !uid) {
      setCustomerWallets({});
      return;
    }

    const path = 'users';
    const q = query(collection(db, 'users'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const map: Record<string, CustomerWalletSummary> = {};
        for (const d of snap.docs) {
          const data = d.data();
          map[d.id] = {
            uid: d.id,
            displayName: String(data.displayName ?? 'Customer'),
            tokens: Math.max(0, Math.round(Number(data.tokens ?? 0))),
            plan: data.plan === 'pro' ? 'pro' : 'standard',
          };
        }
        setCustomerWallets(map);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );

    return unsub;
  }, [authReady, isAdmin, uid]);

  // Customer self-registration or edit/resubmission (always forces status: 'pending')
  const submitRegistration = useCallback(
    async (input: RegistrationFormInput) => {
      if (!user || !user.email || !isGmailEmail(user.email)) return;
      const fullName = input.fullName.trim().slice(0, 80);
      const workshopName = input.workshopName.trim().slice(0, 100);
      const phone = input.phone.trim().slice(0, 32);
      const country = input.country.trim().slice(0, 64);
      const note = input.note.trim().slice(0, 300);
      if (!fullName || !workshopName) return;

      setSubmittingReg(true);
      const targetUid = user.uid;
      const path = `registrations/${targetUid}`;
      const ref = doc(db, 'registrations', targetUid);

      try {
        if (!registration) {
          await setDoc(ref, {
            uid: targetUid,
            email: user.email.trim().slice(0, 120),
            fullName,
            workshopName,
            phone,
            country,
            note,
            status: 'pending',
            adminNote: '',
            startingTokens: 0,
            reviewedBy: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          showToast(
            'Registration submitted',
            'Waiting for administrator approval before access is unlocked',
            'info'
          );
        } else if (registration.status === 'pending' || registration.status === 'rejected') {
          await updateDoc(ref, {
            fullName,
            workshopName,
            phone,
            country,
            note,
            status: 'pending',
            updatedAt: serverTimestamp(),
          });
          showToast(
            registration.status === 'rejected' ? 'Application resubmitted' : 'Details updated',
            registration.status === 'rejected'
              ? 'Sent back to the administrator approval queue'
              : 'Your pending registration has been updated',
            'success'
          );
        }
        playTone(soundEnabledRef.current, 'success');
      } catch (err) {
        handleFirestoreError(err, registration ? OperationType.UPDATE : OperationType.CREATE, path);
      } finally {
        setSubmittingReg(false);
      }
    },
    [user, registration, soundEnabled, showToast]
  );

  // Admin action: approve customer with customizable starting token balance (max 100 at sign-in)
  const approveCustomer = useCallback(
    async (targetUid: string, startingTokens: number, adminNote = '') => {
      if (!isAdmin || !user) return;
      setAdminBusyUid(targetUid);
      const safeTokens = Math.max(0, Math.min(MAX_SIGNIN_STARTING_TOKENS, Math.round(startingTokens)));
      const safeNote = adminNote.trim().slice(0, 200);
      const reviewer = (user.email || user.displayName || 'Admin').trim().slice(0, 120);
      const path = `registrations/${targetUid}`;
      try {
        await updateDoc(doc(db, 'registrations', targetUid), {
          status: 'approved',
          startingTokens: safeTokens,
          adminNote: safeNote,
          reviewedBy: reviewer,
          updatedAt: serverTimestamp(),
        });
        playTone(soundEnabled, 'success');
        showToast(
          'Customer approved',
          `Granted access with ${safeTokens.toLocaleString()} starting tokens`,
          'success'
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      } finally {
        setAdminBusyUid(null);
      }
    },
    [isAdmin, user, soundEnabled, showToast]
  );

  // Admin action: reject customer registration
  const rejectCustomer = useCallback(
    async (targetUid: string, adminNote = '') => {
      if (!isAdmin || !user) return;
      setAdminBusyUid(targetUid);
      const safeNote = adminNote.trim().slice(0, 200);
      const reviewer = (user.email || user.displayName || 'Admin').trim().slice(0, 120);
      const path = `registrations/${targetUid}`;
      try {
        await updateDoc(doc(db, 'registrations', targetUid), {
          status: 'rejected',
          adminNote: safeNote,
          reviewedBy: reviewer,
          updatedAt: serverTimestamp(),
        });
        playTone(soundEnabled, 'toggle_off');
        showToast('Registration rejected', 'Customer status updated in real time', 'info');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      } finally {
        setAdminBusyUid(null);
      }
    },
    [isAdmin, user, soundEnabled, showToast]
  );

  // Admin action: suspend an approved customer (immediately locks out in Firestore rules)
  const suspendCustomer = useCallback(
    async (targetUid: string, adminNote = '') => {
      if (!isAdmin || !user) return;
      setAdminBusyUid(targetUid);
      const safeNote = adminNote.trim().slice(0, 200);
      const reviewer = (user.email || user.displayName || 'Admin').trim().slice(0, 120);
      const path = `registrations/${targetUid}`;
      try {
        await updateDoc(doc(db, 'registrations', targetUid), {
          status: 'suspended',
          adminNote: safeNote,
          reviewedBy: reviewer,
          updatedAt: serverTimestamp(),
        });
        playTone(soundEnabled, 'toggle_off');
        showToast('Customer suspended', 'Workspace access revoked immediately', 'info');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      } finally {
        setAdminBusyUid(null);
      }
    },
    [isAdmin, user, soundEnabled, showToast]
  );

  // Admin action: adjust an approved customer's live token balance and plan
  const updateCustomerWallet = useCallback(
    async (targetUid: string, nextTokens: number, nextPlan: PlanTier) => {
      if (!isAdmin || !user) return;
      setAdminBusyUid(targetUid);
      const hasWallet = Boolean(customerWallets[targetUid]);
      const safeTokens = hasWallet
        ? Math.max(0, Math.min(1000000, Math.round(nextTokens)))
        : Math.max(0, Math.min(MAX_SIGNIN_STARTING_TOKENS, Math.round(nextTokens)));
      const path = hasWallet ? `users/${targetUid}` : `registrations/${targetUid}`;
      try {
        if (hasWallet) {
          await updateDoc(doc(db, 'users', targetUid), {
            tokens: safeTokens,
            plan: nextPlan,
            adminGranted: true,
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(doc(db, 'registrations', targetUid), {
            startingTokens: safeTokens,
            updatedAt: serverTimestamp(),
          });
        }
        playTone(soundEnabled, 'success');
        showToast(
          'Customer updated',
          `Balance set to ${safeTokens.toLocaleString()} tokens (${nextPlan.toUpperCase()})`,
          'success'
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      } finally {
        setAdminBusyUid(null);
      }
    },
    [isAdmin, user, customerWallets, soundEnabled, showToast]
  );

  // Admin action: remove a rejected/suspended registration entry
  const deleteRegistration = useCallback(
    async (targetUid: string) => {
      if (!isAdmin || !user) return;
      setAdminBusyUid(targetUid);
      const path = `registrations/${targetUid}`;
      try {
        await deleteDoc(doc(db, 'registrations', targetUid));
        playTone(soundEnabled, 'toggle_off');
        showToast('Registration removed', 'Record deleted from queue', 'info');
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      } finally {
        setAdminBusyUid(null);
      }
    },
    [isAdmin, user, soundEnabled, showToast]
  );

  const pendingCount = useMemo(
    () => allRegistrations.filter((r) => r.status === 'pending').length,
    [allRegistrations]
  );

  const accessState: AccessState = useMemo(() => {
    if (!authReady) return 'loading';
    if (!uid) return 'signed_out';
    if (!emailVerified) return 'unverified';
    if (isAdmin) return 'approved';
    if (!isAllowedGmail) return 'gmail_only';
    if (regLoadedUid !== uid) return 'loading';
    if (!registration) return 'unregistered';
    if (registration.status === 'approved') return 'approved';
    if (registration.status === 'rejected') return 'rejected';
    if (registration.status === 'suspended') return 'suspended';
    return 'pending';
  }, [
    authReady,
    uid,
    emailVerified,
    isAdmin,
    isAllowedGmail,
    regLoadedUid,
    registration,
  ]);

  return {
    isAdmin,
    accessState,
    accessGranted: accessState === 'approved',
    registration,
    submittingReg,
    allRegistrations,
    customerWallets,
    pendingCount,
    adminBusyUid,
    submitRegistration,
    approveCustomer,
    rejectCustomer,
    suspendCustomer,
    updateCustomerWallet,
    deleteRegistration,
  };
}
