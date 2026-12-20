#!/usr/bin/env python3
"""Zero-dependency fallback static SPA server for ATunerMasterProByAWAT (dual-stack localhost)."""

import http.server
import os
import socket
import socketserver
import subprocess
import sys
import threading
from typing import Optional
import urllib.parse
import urllib.request
import webbrowser

HOST = "127.0.0.1"
CANDIDATE_PORTS = [25340, 25341, 25342, 25345, 25350, 28340, 35340, 0]
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DIST_DIR = os.path.abspath(os.path.join(BASE_DIR, "dist"))
INDEX_FILE = os.path.join(DIST_DIR, "index.html")


class SpaHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".htm": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".webmanifest": "application/manifest+json; charset=utf-8",
        ".map": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".webp": "image/webp",
        ".woff": "font/woff",
        ".woff2": "font/woff2",
        ".wasm": "application/wasm",
        ".zip": "application/zip",
    }

    def translate_path(self, path: str) -> str:
        parsed = urllib.parse.urlsplit(path)
        clean = urllib.parse.unquote(parsed.path).lstrip("/")
        if not clean:
            return INDEX_FILE
        candidate = os.path.abspath(os.path.join(DIST_DIR, clean))
        if candidate != DIST_DIR and not candidate.startswith(DIST_DIR + os.sep):
            return os.path.join(DIST_DIR, "__forbidden__")
        if os.path.isfile(candidate):
            return candidate
        if "." not in os.path.basename(clean):
            return INDEX_FILE
        return candidate

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin-allow-popups")
        parsed = urllib.parse.urlsplit(self.path).path.lower()
        if (
            parsed in ("", "/")
            or parsed.endswith((".html", ".htm", ".webmanifest"))
            or parsed.endswith("/sw.js")
            or parsed.endswith("/registersw.js")
            or parsed.endswith("/version.json")
        ):
            self.send_header("Cache-Control", "no-cache, no-store")
        else:
            self.send_header("Cache-Control", "public, max-age=3600")
        super().end_headers()

    def log_message(self, format: str, *args: object) -> None:
        return


class ThreadingTCPServerV6(socketserver.ThreadingTCPServer):
    address_family = socket.AF_INET6
    allow_reuse_address = True


def _probe_own_server(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://{HOST}:{port}/", timeout=0.6) as resp:
            if resp.status == 200:
                body = resp.read(4096).decode("utf-8", "ignore")
                return "ATunerMasterProByAWAT" in body
    except Exception:
        pass
    return False


def _find_windows_chromium() -> Optional[str]:
    pf = os.environ.get("ProgramFiles", "")
    pf86 = os.environ.get("ProgramFiles(x86)", "")
    local_app = os.environ.get("LOCALAPPDATA", "")
    candidates = [
        os.path.join(pf, "Google", "Chrome", "Application", "chrome.exe") if pf else "",
        os.path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe") if pf else "",
        os.path.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe") if pf else "",
        os.path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe") if pf86 else "",
        os.path.join(pf86, "Google", "Chrome", "Application", "chrome.exe") if pf86 else "",
        os.path.join(pf86, "BraveSoftware", "Brave-Browser", "Application", "brave.exe") if pf86 else "",
        os.path.join(local_app, "Google", "Chrome", "Application", "chrome.exe") if local_app else "",
        os.path.join(local_app, "Microsoft", "Edge", "Application", "msedge.exe") if local_app else "",
    ]
    for exe in candidates:
        if exe and os.path.isfile(exe):
            try:
                if os.path.getsize(exe) > 100000:
                    return exe
            except OSError:
                pass
    return None


def open_browser(target_url: str) -> None:
    if os.environ.get("NO_OPEN") == "1":
        return
    if sys.platform == "win32":
        browser_exe = _find_windows_chromium()
        if browser_exe:
            try:
                subprocess.Popen(
                    [browser_exe, "--new-window", f"--app={target_url}", "--window-size=1400,900"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                return
            except Exception:
                pass
    try:
        webbrowser.open(target_url)
    except Exception:
        print(f"Open this link manually in your browser: {target_url}", flush=True)


def main() -> int:
    if not os.path.isfile(INDEX_FILE):
        print('ERROR: dist/index.html not found. Please extract the FULL ZIP package.', file=sys.stderr)
        return 1

    for p in CANDIDATE_PORTS:
        if p > 0 and _probe_own_server(p):
            app_url = f"http://localhost:{p}/#app"
            print(f"READY: Listening on {HOST}:{p} (already running)", flush=True)
            print(f"Google Sign-In URL: {app_url}", flush=True)
            print(f"Opening {app_url} ...", flush=True)
            open_browser(app_url)
            return 0

    socketserver.ThreadingTCPServer.allow_reuse_address = True
    httpd = None
    bound_port = 25340
    last_exc = None
    for p in CANDIDATE_PORTS:
        try:
            httpd = socketserver.ThreadingTCPServer((HOST, p), SpaHandler)
            bound_port = httpd.server_address[1]
            break
        except OSError as exc:
            last_exc = exc

    if httpd is None:
        print(f"Failed to start server on {HOST}: {last_exc}", file=sys.stderr)
        return 1

    httpd_v6 = None
    try:
        httpd_v6 = ThreadingTCPServerV6(("::1", bound_port), SpaHandler)
        t = threading.Thread(target=httpd_v6.serve_forever, daemon=True)
        t.start()
    except OSError:
        httpd_v6 = None

    app_url = f"http://localhost:{bound_port}/#app"
    print("", flush=True)
    print("=====================================================", flush=True)
    print("  ATunerMasterProByAWAT - Local ECU Tuning Server", flush=True)
    print("=====================================================", flush=True)
    print(f"READY: Listening on {HOST}:{bound_port}", flush=True)
    print(f"Google Sign-In URL: {app_url}", flush=True)
    print(f"Opening {app_url} ...", flush=True)
    print("Keep this window open while using the software.", flush=True)
    print("Press Ctrl+C or close this window to stop.", flush=True)
    print("", flush=True)
    open_browser(app_url)

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping ATunerMasterProByAWAT server...", flush=True)
    finally:
        if httpd_v6 is not None:
            try:
                httpd_v6.shutdown()
                httpd_v6.server_close()
            except Exception:
                pass
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
