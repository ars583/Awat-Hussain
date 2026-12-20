# ATunerMasterProByAWAT — Windows 10/11 64-bit Installer & Local Package

## Option 1: Install on Windows 10 / 11 64-bit (Recommended)
1. Extract the **entire** ZIP archive to a folder (e.g., `Desktop\ATunerMasterProByAWAT`).
2. Double-click **`Install-ATunerMasterProByAWAT.bat`**.
   - Installs to `%LOCALAPPDATA%\ATunerMasterProByAWAT\` (**no Administrator password**, **no Node.js**, and **no Python** required).
   - Creates a **Desktop shortcut**, **Start Menu folder**, and **Windows Apps & Features** entry with the custom `ATunerMasterProByAWAT` icon.
   - Launches the software automatically in a dedicated Chrome/Edge desktop window at **`http://localhost:25340/#app`**.
3. **Customer Google Self-Registration**:
   - Click **Continue with Google** inside the app window.
   - Fill in your workshop details and submit your registration request.
   - Once the administrator approves your account, your workspace unlocks automatically in real time.

## Option 2: Portable Mode (Run Without Installing)
- Extract the entire ZIP and double-click **`ATunerMasterProByAWAT.bat`**.
- Keep the minimized console window open while using the software; close it or press `Ctrl+C` to stop.

## Uninstall (Windows)
- Double-click **`Uninstall-ATunerMasterProByAWAT.bat`**, use **Start Menu -> ATunerMasterProByAWAT -> Uninstall**, or uninstall from **Windows Settings -> Apps**.

## Quick Start (macOS / Linux)
```bash
chmod +x start-mac-linux.sh
./start-mac-linux.sh
```
Once **`READY: Listening on 127.0.0.1:25340`** prints, **`http://localhost:25340/#app`** opens automatically.

## Notes
- **Always use `http://localhost:25340/#app`** (not `127.0.0.1`) for **Google Sign-In**, because Firebase Authentication authorizes `localhost` automatically.
- The server binds both `127.0.0.1:25340` and `[::1]:25340` (IPv6 loopback) for instant loading on Windows 10/11 64-bit.
- Automatically picks **Node.js**, **Python 3**, or built-in **Windows PowerShell** (`server-local.ps1`).
- An active internet connection is required for Google Sign-In, customer registration, and cloud project sync.
