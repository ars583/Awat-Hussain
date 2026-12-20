import { spawn } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const HOST = '127.0.0.1';
const CANDIDATE_PORTS = [25340, 25341, 25342, 25345, 25350, 28340, 35340, 0];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, 'dist');
const INDEX_FILE = path.join(DIST_DIR, 'index.html');
const LOG_FILE = path.join(__dirname, 'launch.log');

function writeLog(msg) {
  try {
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
  } catch {
    // ignore
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
  '.ori': 'application/octet-stream',
  '.mod': 'application/octet-stream',
  '.zip': 'application/zip',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function probeOwnServer(port) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: HOST, port, path: '/', timeout: 700 },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          data += chunk;
          if (data.length > 4096) res.destroy();
        });
        res.on('end', () => {
          resolve(res.statusCode === 200 && data.includes('ATunerMasterProByAWAT'));
        });
        res.on('close', () => {
          resolve(res.statusCode === 200 && data.includes('ATunerMasterProByAWAT'));
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}

function findWindowsChromium() {
  const pf = process.env.ProgramFiles || '';
  const pf86 = process.env['ProgramFiles(x86)'] || '';
  const localApp = process.env.LOCALAPPDATA || '';
  const candidates = [
    pf && path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    pf && path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    pf && path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    pf86 && path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    pf86 && path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    pf86 && path.join(pf86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    localApp && path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    localApp && path.join(localApp, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ].filter(Boolean);

  for (const exe of candidates) {
    try {
      const st = fs.statSync(exe);
      if (st.isFile() && st.size > 100000) return exe;
    } catch {
      // ignore
    }
  }
  return null;
}

function openBrowser(targetUrl) {
  if (process.env.NO_OPEN === '1') return;
  writeLog(`Opening browser: ${targetUrl}`);
  try {
    let child;
    if (process.platform === 'win32') {
      const browserExe = findWindowsChromium();
      if (browserExe) {
        child = spawn(
          browserExe,
          ['--new-window', `--app=${targetUrl}`, '--window-size=1400,900'],
          { detached: true, stdio: 'ignore' }
        );
      } else {
        const cmdExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
        child = spawn(fs.existsSync(cmdExe) ? cmdExe : 'cmd', ['/c', 'start', '', targetUrl], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
      }
    } else if (process.platform === 'darwin') {
      child = spawn('open', [targetUrl], { detached: true, stdio: 'ignore' });
    } else {
      child = spawn('xdg-open', [targetUrl], { detached: true, stdio: 'ignore' });
    }
    child.on('error', () => {
      console.log(`Open this link manually in your browser: ${targetUrl}`);
    });
    child.unref();
  } catch {
    console.log(`Open this link manually in your browser: ${targetUrl}`);
  }
}

function sendFile(res, filePath, isHead) {
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl =
    ext === '.html' ||
    ext === '.htm' ||
    ext === '.webmanifest' ||
    base === 'sw.js' ||
    base === 'registersw.js' ||
    base === 'version.json'
      ? 'no-cache, no-store'
      : 'public, max-age=3600';

  fs.stat(filePath, (statErr, stat) => {
    if (statErr || !stat.isFile()) {
      res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end('Not Found');
      return;
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    });

    if (isHead) {
      res.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    });
    stream.pipe(res);
  });
}

function handleRequest(req, res) {
  const method = req.method || 'GET';
  if (method === 'OPTIONS') {
    res.writeHead(204, { Allow: 'GET, HEAD, OPTIONS' });
    res.end();
    return;
  }
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, {
      'Content-Type': 'text/plain; charset=utf-8',
      Allow: 'GET, HEAD, OPTIONS',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end('Method Not Allowed');
    return;
  }

  let pathname = '/';
  try {
    const parsed = new globalThis.URL(req.url || '/', `http://${HOST}/`);
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const relativePath = pathname.replace(/^\/+/, '');
  const resolved = path.resolve(DIST_DIR, relativePath);

  if (resolved !== DIST_DIR && !resolved.startsWith(DIST_DIR + path.sep)) {
    res.writeHead(403, {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end('Forbidden');
    return;
  }

  const isHead = method === 'HEAD';
  if (pathname === '/' || pathname.endsWith('/')) {
    sendFile(res, INDEX_FILE, isHead);
    return;
  }

  fs.stat(resolved, (err, stat) => {
    if (!err && stat.isFile()) {
      sendFile(res, resolved, isHead);
      return;
    }
    if (!path.extname(pathname)) {
      sendFile(res, INDEX_FILE, isHead);
      return;
    }
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end('Not Found');
  });
}

function tryListen(port) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handleRequest);
    srv.once('error', reject);
    srv.listen(port, HOST, () => {
      srv.removeListener('error', reject);
      const addr = srv.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({ srv, boundPort });
    });
  });
}

async function main() {
  writeLog(`Starting server-local.mjs (Node ${process.version})`);
  if (!fs.existsSync(INDEX_FILE)) {
    const msg = 'ERROR: dist/index.html not found. Please extract the FULL ZIP package.';
    writeLog(msg);
    console.error(msg);
    process.exit(1);
  }

  for (const p of CANDIDATE_PORTS) {
    if (p > 0 && (await probeOwnServer(p))) {
      const runningUrl = `http://localhost:${p}/#app`;
      console.log(`READY: Listening on ${HOST}:${p} (already running)`);
      console.log(`Google Sign-In URL: ${runningUrl}`);
      console.log(`Opening ${runningUrl} ...`);
      openBrowser(runningUrl);
      setTimeout(() => process.exit(0), 600);
      return;
    }
  }

  let server = null;
  let boundPort = 25340;
  let lastErr = '';
  for (const p of CANDIDATE_PORTS) {
    try {
      const res = await tryListen(p);
      server = res.srv;
      boundPort = res.boundPort;
      break;
    } catch (err) {
      lastErr = err && err.message ? err.message : String(err);
      writeLog(`Port ${p} unavailable: ${lastErr}`);
    }
  }

  if (!server) {
    console.error(`Failed to start server on ${HOST}: ${lastErr}`);
    process.exit(1);
  }

  let serverV6 = null;
  try {
    const v6 = http.createServer(handleRequest);
    v6.on('error', () => {
      serverV6 = null;
    });
    v6.listen(boundPort, '::1', () => {
      serverV6 = v6;
    });
  } catch {
    serverV6 = null;
  }

  const appUrl = `http://localhost:${boundPort}/#app`;
  writeLog(`Listening on ${HOST}:${boundPort}`);
  console.log('');
  console.log('=====================================================');
  console.log('  ATunerMasterProByAWAT - Local ECU Tuning Server');
  console.log('=====================================================');
  console.log(`READY: Listening on ${HOST}:${boundPort}`);
  console.log(`Google Sign-In URL: ${appUrl}`);
  console.log(`Opening ${appUrl} ...`);
  console.log('Keep this window open while using the software.');
  console.log('Press Ctrl+C or close this window to stop.');
  console.log('');
  openBrowser(appUrl);

  const shutdown = () => {
    console.log('\nStopping ATunerMasterProByAWAT server...');
    if (serverV6) {
      try {
        serverV6.close();
      } catch {
        // ignore
      }
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
