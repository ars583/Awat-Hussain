/**
 * Builds the direct standalone URL for the ATunerMasterProByAWAT workspace
 * (`/#app`) and keeps navigation inside the same published app window whenever
 * possible instead of spawning separate tabs or apps.
 */
function resolveRuntimeBase(): URL {
  if (typeof window === 'undefined') {
    return new URL('http://localhost:25340/');
  }
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  return url;
}

function getConfiguredPublicUrl(): URL | null {
  const configured = (
    import.meta.env.VITE_PUBLIC_APP_URL as string | undefined
  )?.trim();
  if (!configured) return null;
  try {
    const parsed = new URL(configured);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      parsed.search = '';
      parsed.hash = '';
      return parsed;
    }
  } catch {
    // Ignore malformed env value
  }
  return null;
}

export function isEmbeddedInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function getWorkspaceUrl(ecuCode?: string): string {
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  const isLocalLoopback =
    host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';

  const configured = getConfiguredPublicUrl();
  let base = resolveRuntimeBase();

  if (!isLocalLoopback && configured) {
    base = configured;
  }

  if (base.hostname === '127.0.0.1' || base.hostname === '[::1]' || base.hostname === '::1') {
    base.hostname = 'localhost';
  }

  const trimmedEcu = ecuCode?.trim();
  if (trimmedEcu) {
    base.searchParams.set('ecu', trimmedEcu);
  } else {
    base.searchParams.delete('ecu');
  }

  base.hash = '#app';
  return base.toString();
}

/**
 * Opens the workspace in a separate tab ONLY when running inside a constrained
 * parent iframe where cross-origin cookies/OAuth popups are restricted.
 */
export function launchWorkspaceInNewWindow(ecuCode?: string): void {
  if (typeof document === 'undefined') return;
  const anchor = document.createElement('a');
  anchor.href = getWorkspaceUrl(ecuCode);
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.className = 'sr-only';
  anchor.setAttribute('aria-hidden', 'true');
  anchor.tabIndex = -1;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

/**
 * Switches into the `#app` workspace directly inside the same published app
 * when running top-level, falling back to a new tab only when inside an iframe.
 */
export function navigateToWorkspaceInSameApp(
  ecuCode?: string,
  onSameAppSwitch?: (ecuCode?: string) => void
): void {
  if (!isEmbeddedInIframe() && typeof window !== 'undefined') {
    try {
      const next = new URL(window.location.href);
      const trimmedEcu = ecuCode?.trim();
      if (trimmedEcu) {
        next.searchParams.set('ecu', trimmedEcu);
      } else {
        next.searchParams.delete('ecu');
      }
      next.hash = '#app';
      window.history.replaceState(null, '', next.pathname + next.search + next.hash);
    } catch {
      window.location.hash = '#app';
    }
    if (onSameAppSwitch) {
      onSameAppSwitch(ecuCode);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
    return;
  }
  launchWorkspaceInNewWindow(ecuCode);
}
