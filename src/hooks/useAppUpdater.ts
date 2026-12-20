import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import {
  APP_BUILD_ID,
  CURRENT_RELEASE_META,
  CURRENT_RELEASE_STORAGE_KEY,
  PublishedVersionManifest,
} from '../data/ecuUpdates';

const SEEN_RELEASE_KEY = 'atuner_seen_ecu_release_key';
const JUST_UPDATED_FLAG = 'atuner_just_updated_release';
const POLL_INTERVAL_MS = 2 * 60 * 1000;

function safeGetStorage(storage: Storage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeSetStorage(storage: Storage | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // ignore storage errors in private mode
  }
}

function safeRemoveStorage(storage: Storage | undefined, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // ignore
  }
}

export interface AppUpdaterState {
  currentRelease: PublishedVersionManifest;
  remoteUpdate: PublishedVersionManifest | null;
  updateAvailable: boolean;
  swNeedsRefresh: boolean;
  applyingUpdate: boolean;
  checkingUpdate: boolean;
  lastCheckedAt: number | null;
  hasUnreadNewFiles: boolean;
  justUpdatedBannerVisible: boolean;
  checkForUpdates: (manual?: boolean) => Promise<'updated' | 'up-to-date' | 'offline'>;
  applyUpdateNow: () => Promise<void>;
  dismissRemoteBanner: () => void;
  markNewFilesSeen: () => void;
}

export function useAppUpdater(): AppUpdaterState {
  const [remoteUpdate, setRemoteUpdate] = useState<PublishedVersionManifest | null>(null);
  const [bannerDismissedForBuild, setBannerDismissedForBuild] = useState<string | null>(null);
  const [swNeedsRefresh, setSwNeedsRefresh] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);

  const [hasUnreadNewFiles, setHasUnreadNewFiles] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return safeGetStorage(window.localStorage, SEEN_RELEASE_KEY) !== CURRENT_RELEASE_STORAGE_KEY;
  });

  const [justUpdatedBannerVisible, setJustUpdatedBannerVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const justUpdated = safeGetStorage(window.sessionStorage, JUST_UPDATED_FLAG);
    if (justUpdated === CURRENT_RELEASE_STORAGE_KEY) {
      safeRemoveStorage(window.sessionStorage, JUST_UPDATED_FLAG);
      return true;
    }
    const prevSeen = safeGetStorage(window.localStorage, SEEN_RELEASE_KEY);
    return prevSeen !== CURRENT_RELEASE_STORAGE_KEY;
  });

  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const reloadingRef = useRef(false);

  const fetchPublishedManifest = useCallback(async (): Promise<PublishedVersionManifest | null> => {
    if (typeof window === 'undefined') return null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
    try {
      const url = `/version.json?t=${Date.now()}`;
      const res = await fetch(url, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json') && !contentType.includes('text/json')) {
        return null;
      }
      const data = (await res.json()) as Partial<PublishedVersionManifest>;
      if (!data || typeof data.buildId !== 'string' || typeof data.version !== 'string') {
        return null;
      }
      return {
        version: data.version,
        buildId: data.buildId,
        builtAt: data.builtAt || CURRENT_RELEASE_META.builtAt,
        releasedAt: data.releasedAt || CURRENT_RELEASE_META.releasedAt,
        title: data.title || CURRENT_RELEASE_META.title,
        summary: data.summary || CURRENT_RELEASE_META.summary,
        ecuCount:
          typeof data.ecuCount === 'number' ? data.ecuCount : CURRENT_RELEASE_META.ecuCount,
        originalFileCount:
          typeof data.originalFileCount === 'number'
            ? data.originalFileCount
            : CURRENT_RELEASE_META.originalFileCount,
        highlights: Array.isArray(data.highlights)
          ? data.highlights
          : CURRENT_RELEASE_META.highlights,
      };
    } catch {
      return null;
    }
  }, []);

  const checkForUpdates = useCallback(
    async (manual = false): Promise<'updated' | 'up-to-date' | 'offline'> => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return 'offline';
      }
      if (manual) setCheckingUpdate(true);
      try {
        try {
          await registrationRef.current?.update();
        } catch {
          // ignore SW update check error
        }
        const remote = await fetchPublishedManifest();
        setLastCheckedAt(Date.now());
        if (!remote) {
          return typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'offline'
            : 'up-to-date';
        }
        const buildChanged =
          remote.buildId !== APP_BUILD_ID ||
          remote.version !== CURRENT_RELEASE_META.version ||
          remote.ecuCount !== CURRENT_RELEASE_META.ecuCount ||
          remote.originalFileCount !== CURRENT_RELEASE_META.originalFileCount;

        if (buildChanged) {
          setRemoteUpdate(remote);
          setBannerDismissedForBuild(null);
          return 'updated';
        }
        return 'up-to-date';
      } finally {
        if (manual) setCheckingUpdate(false);
      }
    },
    [fetchPublishedManifest]
  );

  // Register Vite PWA Service Worker with live update hooks
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    const devSwEnabled =
      typeof __PWA_DEV_SW_ENABLED__ !== 'undefined' ? __PWA_DEV_SW_ENABLED__ : false;

    if (import.meta.env.DEV && !devSwEnabled) {
      void navigator.serviceWorker
        .getRegistrations()
        .then((registrations) =>
          Promise.all(
            registrations
              .filter(
                (reg) =>
                  reg.active?.scriptURL.includes('dev-sw') ||
                  reg.installing?.scriptURL.includes('dev-sw') ||
                  reg.waiting?.scriptURL.includes('dev-sw')
              )
              .map((reg) => reg.unregister())
          )
        )
        .catch(() => undefined);
      return;
    }

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        setSwNeedsRefresh(true);
        void checkForUpdates(false);
      },
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        registrationRef.current = registration;
        void registration.update().catch(() => undefined);
      },
    });
    updateSwRef.current = updateSW;

    const hadController = Boolean(navigator.serviceWorker.controller);
    const onControllerChange = () => {
      // Only check when an existing SW controller is replaced by a newly published SW
      if (hadController && !reloadingRef.current) {
        setSwNeedsRefresh(true);
        void checkForUpdates(false);
      }
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    };
  }, [checkForUpdates]);

  // Poll /version.json on boot, focus, tab visibility, reconnect, and interval
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const initialTimer = window.setTimeout(() => {
      void checkForUpdates(false);
    }, 1500);

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates(false);
      }
    }, POLL_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates(false);
      }
    };
    const onFocusOrOnline = () => {
      void checkForUpdates(false);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocusOrOnline);
    window.addEventListener('online', onFocusOrOnline);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocusOrOnline);
      window.removeEventListener('online', onFocusOrOnline);
    };
  }, [checkForUpdates]);

  const applyUpdateNow = useCallback(async () => {
    if (applyingUpdate) return;
    setApplyingUpdate(true);
    reloadingRef.current = true;
    const targetKey = remoteUpdate
      ? `${remoteUpdate.version}:${remoteUpdate.releasedAt}:${remoteUpdate.originalFileCount}:${remoteUpdate.ecuCount}`
      : CURRENT_RELEASE_STORAGE_KEY;
    safeSetStorage(window.sessionStorage, JUST_UPDATED_FLAG, targetKey);
    try {
      if (updateSwRef.current) {
        await updateSwRef.current(true).catch(() => undefined);
      }
      if (registrationRef.current) {
        await registrationRef.current.update().catch(() => undefined);
        if (registrationRef.current.waiting) {
          registrationRef.current.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }
      if ('caches' in window) {
        const names = await window.caches.keys();
        await Promise.all(
          names
            .filter((name) => name.includes('workbox') || name.includes('precache'))
            .map((name) => window.caches.delete(name))
        );
      }
    } catch {
      // ignore cleanup failures and proceed to reload
    } finally {
      window.location.reload();
    }
  }, [applyingUpdate, remoteUpdate]);

  const dismissRemoteBanner = useCallback(() => {
    setBannerDismissedForBuild(remoteUpdate?.buildId ?? 'sw-refresh');
  }, [remoteUpdate]);

  const markNewFilesSeen = useCallback(() => {
    safeSetStorage(window.localStorage, SEEN_RELEASE_KEY, CURRENT_RELEASE_STORAGE_KEY);
    setHasUnreadNewFiles(false);
    setJustUpdatedBannerVisible(false);
  }, []);

  const activeUpdateId = remoteUpdate?.buildId ?? (swNeedsRefresh ? 'sw-refresh' : null);
  const updateAvailable =
    Boolean(remoteUpdate || swNeedsRefresh) &&
    bannerDismissedForBuild !== activeUpdateId;

  return {
    currentRelease: CURRENT_RELEASE_META,
    remoteUpdate,
    updateAvailable,
    swNeedsRefresh,
    applyingUpdate,
    checkingUpdate,
    lastCheckedAt,
    hasUnreadNewFiles,
    justUpdatedBannerVisible,
    checkForUpdates,
    applyUpdateNow,
    dismissRemoteBanner,
    markNewFilesSeen,
  };
}
