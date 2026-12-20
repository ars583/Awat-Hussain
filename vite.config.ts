import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const rootDir = import.meta.dirname;
const releaseMetaPath = path.resolve(rootDir, 'src/data/ecuReleaseMeta.json');

function readReleaseMeta() {
  try {
    return JSON.parse(fs.readFileSync(releaseMetaPath, 'utf8'));
  } catch {
    return {
      version: '2.4.0',
      releasedAt: new Date().toISOString().slice(0, 10),
      title: 'ECU Database Update',
      summary: 'Updated ECU modules and Original Stock Files.',
      ecuCount: 0,
      originalFileCount: 0,
      highlights: [],
    };
  }
}

export default defineConfig(({command}) => {
  const releaseMeta = readReleaseMeta();
  const appVersion = String(releaseMeta.version || '2.4.0');
  const builtAt = new Date().toISOString();
  const buildId =
    process.env.VITE_BUILD_ID ||
    (command === 'build' ? `${appVersion}-${Date.now()}` : `${appVersion}-dev`);

  const createVersionPayload = () => {
    const latestMeta = readReleaseMeta();
    return JSON.stringify(
      {
        version: latestMeta.version || appVersion,
        buildId,
        builtAt,
        releasedAt: latestMeta.releasedAt || builtAt.slice(0, 10),
        title: latestMeta.title || '',
        summary: latestMeta.summary || '',
        ecuCount: latestMeta.ecuCount ?? 0,
        originalFileCount: latestMeta.originalFileCount ?? 0,
        highlights: Array.isArray(latestMeta.highlights) ? latestMeta.highlights : [],
      },
      null,
      2
    );
  };

  const pwaDevEnabled = command === 'serve' && process.env.DISABLE_HMR !== 'true';

  return {
    define: {
      __APP_BUILD_ID__: JSON.stringify(buildId),
      __APP_VERSION__: JSON.stringify(appVersion),
      __PWA_DEV_SW_ENABLED__: JSON.stringify(pwaDevEnabled),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        manifest: {
          id: '/',
          name: 'ATunerMasterProByAWAT',
          short_name: 'ATunerPro',
          description:
            'Professional ECU tuning, custom calibration, automatic map toggles, DTC removal, and multi-block checksum suite.',
          theme_color: '#0B0B0D',
          background_color: '#0B0B0D',
          display: 'standalone',
          start_url: '/#app',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          globIgnores: [
            '**/assets/aistudio/**',
            '**/version.json',
            '**/*.zip',
            '**/*.bin',
            '**/*.mp4',
          ],
          navigateFallbackDenylist: [
            /^\/version\.json/,
            /^\/ATunerMasterProByAWAT-local\.zip/,
            /^\/assets\/atuner-package\.bin/,
            /^\/__\//,
          ],
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          runtimeCaching: [
            {
              urlPattern: /\/version\.json(?:\?.*)?$/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: pwaDevEnabled,
          type: 'module',
        },
      }),
      {
        name: 'emit-ecu-version-manifest',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const rawUrl = (req.url || '').split('?')[0];
            if (rawUrl !== '/version.json') {
              next();
              return;
            }
            const payload = createVersionPayload();
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            if (req.method === 'HEAD') {
              res.end();
              return;
            }
            res.end(payload);
          });
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          if (fs.existsSync(distDir)) {
            fs.writeFileSync(path.join(distDir, 'version.json'), createVersionPayload(), 'utf8');
          }
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      {
        name: 'serve-verified-local-package',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const rawUrl = (req.url || '').split('?')[0];
            if (
              rawUrl !== '/ATunerMasterProByAWAT-local.zip' &&
              rawUrl !== '/assets/atuner-package.bin'
            ) {
              next();
              return;
            }
            const filePath = path.resolve(rootDir, 'public', rawUrl.replace(/^\/+/, ''));
            if (!fs.existsSync(filePath)) {
              next();
              return;
            }
            const stat = fs.statSync(filePath);
            const isZip = rawUrl.endsWith('.zip');
            res.statusCode = 200;
            res.setHeader(
              'Content-Type',
              isZip ? 'application/zip' : 'application/octet-stream'
            );
            res.setHeader('Content-Length', String(stat.size));
            res.setHeader(
              'Content-Disposition',
              'attachment; filename="ATunerMasterProByAWAT-local.zip"'
            );
            res.setHeader('Cache-Control', 'no-store, no-transform');
            res.setHeader('Content-Encoding', 'identity');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            if (req.method === 'HEAD') {
              res.end();
              return;
            }
            fs.createReadStream(filePath).pipe(res);
          });
        },
      },
    ],
    build: {
      chunkSizeWarningLimit: 1000,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'firebase',
                test: /node_modules[\\/](firebase|@firebase)[\\/]/,
                priority: 20,
              },
              {
                name: 'react-vendor',
                test: /node_modules[\\/](react|react-dom|lucide-react)[\\/]/,
                priority: 10,
              },
            ],
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    server: {
      allowedHosts: true,
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      },
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      allowedHosts: true,
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      },
    },
  };
});
