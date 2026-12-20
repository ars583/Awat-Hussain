const ZIP_FILENAME = 'ATunerMasterProByAWAT-local.zip';

// Try primary .zip plus .bin mirror (bypasses proxies that intercept or rewrite .zip URLs)
const CANDIDATE_URLS = [
  '/ATunerMasterProByAWAT-local.zip',
  '/assets/atuner-package.bin',
  './ATunerMasterProByAWAT-local.zip',
  './assets/atuner-package.bin',
];

let activeDownloadPromise: Promise<boolean> | null = null;

/**
 * Verifies a byte buffer is a complete, non-truncated PKZIP archive:
 *  - Starts with local file header signature PK\x03\x04 (0x50 0x4B 0x03 0x04)
 *  - Ends with a valid End of Central Directory record PK\x05\x06 whose comment length matches EOF
 */
export function isValidZipBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 1024) return false;
  if (
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    bytes[2] !== 0x03 ||
    bytes[3] !== 0x04
  ) {
    return false;
  }

  // Locate EOCD signature (PK\x05\x06) within the final 65,557 bytes
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      const commentLen = bytes[i + 20] | (bytes[i + 21] << 8);
      if (i + 22 + commentLen === bytes.byteLength) {
        return true;
      }
    }
  }
  return false;
}

async function fetchVerifiedZip(): Promise<Uint8Array | null> {
  const cacheBust = `v=${Date.now()}`;
  for (const baseUrl of CANDIDATE_URLS) {
    const url = `${baseUrl}?${cacheBust}`;
    try {
      const res = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/zip, application/octet-stream, */*',
        },
      });
      if (!res.ok) continue;

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) continue;

      const declaredLenHeader = res.headers.get('content-length');
      const declaredLen = declaredLenHeader ? Number(declaredLenHeader) : NaN;

      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);

      if (Number.isFinite(declaredLen) && declaredLen > 0 && bytes.byteLength !== declaredLen) {
        continue;
      }

      if (isValidZipBytes(bytes)) {
        return bytes;
      }
    } catch {
      // Try next candidate URL
    }
  }
  return null;
}

export type NotifyFn = (
  title: string,
  subtitle: string,
  tone?: 'success' | 'info' | 'error'
) => void;

export function formatPackageSizeMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Downloads ATunerMasterProByAWAT-local.zip through an authenticated same-origin fetch,
 * validates the PKZIP header & EOCD trailer in memory, and saves a verified Blob URL so
 * Chrome/iframe proxies can never silently write an HTML login/error page as a corrupted .zip.
 */
const LOCAL_LAUNCHER_PORTS = new Set([
  '25340',
  '25341',
  '25342',
  '25345',
  '25350',
  '28340',
  '35340',
]);

export async function downloadLocalPackage(notify?: NotifyFn): Promise<boolean> {
  if (activeDownloadPromise) return activeDownloadPromise;

  activeDownloadPromise = (async () => {
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    const isRunningLocalLauncher =
      typeof window !== 'undefined' &&
      (host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1') &&
      LOCAL_LAUNCHER_PORTS.has(window.location.port);

    notify?.('Preparing package...', 'Verifying ZIP archive integrity', 'info');

    const bytes = await fetchVerifiedZip();
    if (!bytes) {
      if (isRunningLocalLauncher) {
        notify?.(
          'Already running locally',
          `You are already using the extracted package on localhost:${window.location.port}`,
          'info'
        );
      } else {
        notify?.(
          'Download blocked by preview',
          'Open the app in its own browser tab and click Download again',
          'error'
        );
      }
      return false;
    }

    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
    const objectUrl = URL.createObjectURL(blob);

    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = ZIP_FILENAME;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);

    // Keep Blob URL alive long enough for browser download handoff & Windows AV check
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);

    notify?.(
      'Package downloaded',
      `${ZIP_FILENAME} (${formatPackageSizeMb(bytes.byteLength)}) · verified OK`,
      'success'
    );
    return true;
  })().finally(() => {
    activeDownloadPromise = null;
  });

  return activeDownloadPromise;
}
