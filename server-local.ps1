# Zero-dependency multi-threaded Windows PowerShell static SPA server for ATunerMasterProByAWAT
# Pure ASCII for full Windows PowerShell 5.1 / 7+ compatibility across all Windows locales.
# - No Administrator rights, Node.js, or Python required.
# - Compiles a fast in-memory C# ThreadPool TcpListener server (with pure-PowerShell fallback).
# - Proper request-header drain + SocketShutdown.Send (prevents Windows Winsock ERR_CONNECTION_RESET).
# - Dual-stack loopback (127.0.0.1 + best-effort ::1) so http://localhost:<port>/#app loads instantly.
# - Automatic port fallback if 25340 is reserved by Windows Hyper-V / WSL2 or used by another app.
# - Verifies HTTP 200 OK before opening Chrome/Edge standalone app window (fallback to default browser).

$ErrorActionPreference = 'Stop'

$HostAddr = '127.0.0.1'
$CandidatePorts = @(25340, 25341, 25342, 25345, 25350, 28340, 35340)

$BaseDir = $PSScriptRoot
if ([string]::IsNullOrEmpty($BaseDir)) {
    $BaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
}
$BaseDir = [System.IO.Path]::GetFullPath($BaseDir).TrimEnd([char[]]@('\', '/'))
$DistDir = [System.IO.Path]::GetFullPath((Join-Path $BaseDir 'dist'))
$SepStr = [string][System.IO.Path]::DirectorySeparatorChar
$DistPrefix = $DistDir.TrimEnd([char[]]@('\', '/')) + $SepStr
$IndexFile = Join-Path $DistDir 'index.html'
$LogFile = Join-Path $BaseDir 'launch.log'

function Write-LaunchLog {
    param([string]$Message)
    try {
        $stamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
        $line = "[$stamp] $Message`r`n"
        [System.IO.File]::AppendAllText($LogFile, $line, [System.Text.Encoding]::ASCII)
    } catch {}
}

Write-LaunchLog "Starting server-local.ps1 from $BaseDir (PS $($PSVersionTable.PSVersion))"

if (-not [System.IO.File]::Exists($IndexFile)) {
    $errMsg = "ERROR: dist\index.html not found in $DistDir. Please extract the FULL ZIP archive first."
    Write-LaunchLog $errMsg
    [Console]::Error.WriteLine($errMsg)
    exit 1
}

function Test-OwnServerRunning {
    param([int]$TestPort)
    $client = $null
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $iar = $client.BeginConnect('127.0.0.1', $TestPort, $null, $null)
        $connected = $iar.AsyncWaitHandle.WaitOne(500, $false)
        if (-not $connected) { return $false }
        $client.EndConnect($iar)
        $client.ReceiveTimeout = 1000
        $client.SendTimeout = 1000
        $stream = $client.GetStream()
        $reqBytes = [System.Text.Encoding]::ASCII.GetBytes("GET / HTTP/1.1`r`nHost: localhost:$TestPort`r`nConnection: close`r`n`r`n")
        $stream.Write($reqBytes, 0, $reqBytes.Length)
        $stream.Flush()
        $buf = New-Object byte[] 4096
        $total = 0
        $sb = New-Object System.Text.StringBuilder
        while ($total -lt 8192) {
            $n = 0
            try { $n = $stream.Read($buf, 0, $buf.Length) } catch { break }
            if ($n -le 0) { break }
            $total += $n
            [void]$sb.Append([System.Text.Encoding]::ASCII.GetString($buf, 0, $n))
            if ($sb.ToString().IndexOf('ATunerMasterProByAWAT', [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
                return $true
            }
        }
        return $false
    } catch {
        return $false
    } finally {
        if ($null -ne $client) {
            try { $client.Close() } catch {}
        }
    }
}

function Find-ChromiumBrowser {
    $candidates = @()
    if (-not [string]::IsNullOrEmpty($env:ProgramFiles)) {
        $candidates += (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe')
        $candidates += (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
        $candidates += (Join-Path $env:ProgramFiles 'BraveSoftware\Brave-Browser\Application\brave.exe')
    }
    $pf86 = [System.Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
    if (-not [string]::IsNullOrEmpty($pf86)) {
        $candidates += (Join-Path $pf86 'Microsoft\Edge\Application\msedge.exe')
        $candidates += (Join-Path $pf86 'Google\Chrome\Application\chrome.exe')
        $candidates += (Join-Path $pf86 'BraveSoftware\Brave-Browser\Application\brave.exe')
    }
    if (-not [string]::IsNullOrEmpty($env:LOCALAPPDATA)) {
        $candidates += (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
        $candidates += (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\Application\msedge.exe')
        $candidates += (Join-Path $env:LOCALAPPDATA 'BraveSoftware\Brave-Browser\Application\brave.exe')
    }
    foreach ($exe in $candidates) {
        if (-not [string]::IsNullOrEmpty($exe) -and [System.IO.File]::Exists($exe)) {
            try {
                $fi = New-Object System.IO.FileInfo($exe)
                if ($fi.Length -gt 100000) {
                    return $exe
                }
            } catch {}
        }
    }
    return $null
}

function Open-AppBrowser {
    param([string]$TargetUrl)
    if ($env:NO_OPEN -eq '1') { return }
    Write-LaunchLog "Opening browser: $TargetUrl"
    $browserExe = Find-ChromiumBrowser
    if (-not [string]::IsNullOrEmpty($browserExe)) {
        try {
            $proc = Start-Process -FilePath $browserExe -ArgumentList @('--new-window', "--app=$TargetUrl", '--window-size=1400,900') -PassThru
            Start-Sleep -Milliseconds 200
            if ($null -eq $proc -or -not $proc.HasExited -or $proc.ExitCode -eq 0) {
                Write-LaunchLog "Launched Chromium app window via $browserExe"
                return
            }
        } catch {
            Write-LaunchLog "Chromium launch failed: $($_.Exception.Message)"
        }
    }
    try {
        Start-Process -FilePath $TargetUrl | Out-Null
        Write-LaunchLog 'Launched default URL handler via Start-Process'
        return
    } catch {}
    try {
        $cmdExe = Join-Path $env:SystemRoot 'System32\cmd.exe'
        if (-not [System.IO.File]::Exists($cmdExe)) { $cmdExe = 'cmd.exe' }
        & $cmdExe /c start "" "$TargetUrl" | Out-Null
        Write-LaunchLog 'Launched default URL handler via cmd start'
        return
    } catch {}
    try {
        Start-Process -FilePath 'explorer.exe' -ArgumentList $TargetUrl | Out-Null
        Write-LaunchLog 'Launched default URL handler via explorer.exe'
        return
    } catch {
        Write-LaunchLog "All browser launch attempts failed: $($_.Exception.Message)"
        Write-Host "Open this link manually in Chrome or Edge: $TargetUrl"
    }
}

# Check first if our own server is already running on any candidate port
foreach ($p in $CandidatePorts) {
    if (Test-OwnServerRunning -TestPort $p) {
        $runningUrl = "http://localhost:${p}/#app"
        Write-Host "READY: Listening on ${HostAddr}:${p} (already running)"
        Write-Host "Google Sign-In URL: $runningUrl"
        Write-Host "Opening $runningUrl ..."
        Write-LaunchLog "Reusing already-running server on port $p"
        Open-AppBrowser -TargetUrl $runningUrl
        Start-Sleep -Milliseconds 800
        exit 0
    }
}

# Try fast native multi-threaded C# server (in-memory, zero unsigned .exe written to disk)
$csharpCode = @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

public class ATunerHttpServer : IDisposable
{
    private readonly string _distDir;
    private readonly string _distPrefix;
    private readonly string _indexFile;
    private TcpListener _v4;
    private TcpListener _v6;
    private volatile bool _running;
    private Thread _t4;
    private Thread _t6;
    public int Port { get; private set; }
    public bool HasIPv6 { get; private set; }

    private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        { ".html", "text/html; charset=utf-8" },
        { ".htm", "text/html; charset=utf-8" },
        { ".js", "text/javascript; charset=utf-8" },
        { ".mjs", "text/javascript; charset=utf-8" },
        { ".css", "text/css; charset=utf-8" },
        { ".json", "application/json; charset=utf-8" },
        { ".webmanifest", "application/manifest+json; charset=utf-8" },
        { ".map", "application/json; charset=utf-8" },
        { ".svg", "image/svg+xml" },
        { ".png", "image/png" },
        { ".jpg", "image/jpeg" },
        { ".jpeg", "image/jpeg" },
        { ".webp", "image/webp" },
        { ".gif", "image/gif" },
        { ".ico", "image/x-icon" },
        { ".woff", "font/woff" },
        { ".woff2", "font/woff2" },
        { ".ttf", "font/ttf" },
        { ".wasm", "application/wasm" },
        { ".bin", "application/octet-stream" },
        { ".ori", "application/octet-stream" },
        { ".mod", "application/octet-stream" },
        { ".zip", "application/zip" },
        { ".txt", "text/plain; charset=utf-8" }
    };

    public ATunerHttpServer(string distDir)
    {
        _distDir = Path.GetFullPath(distDir).TrimEnd('\\', '/');
        _distPrefix = _distDir + Path.DirectorySeparatorChar;
        _indexFile = Path.Combine(_distDir, "index.html");
    }

    public bool TryStart(int port, out string error)
    {
        error = null;
        try
        {
            var l4 = new TcpListener(IPAddress.Loopback, port);
            l4.Start(128);
            _v4 = l4;
            Port = ((IPEndPoint)l4.LocalEndpoint).Port;
        }
        catch (Exception ex)
        {
            error = ex.Message;
            return false;
        }

        try
        {
            var l6 = new TcpListener(IPAddress.IPv6Loopback, Port);
            l6.Start(128);
            _v6 = l6;
            HasIPv6 = true;
        }
        catch
        {
            _v6 = null;
            HasIPv6 = false;
        }

        _running = true;
        _t4 = new Thread(() => AcceptLoop(_v4)) { IsBackground = true };
        _t4.Start();
        if (_v6 != null)
        {
            _t6 = new Thread(() => AcceptLoop(_v6)) { IsBackground = true };
            _t6.Start();
        }
        return true;
    }

    private void AcceptLoop(TcpListener listener)
    {
        while (_running)
        {
            try
            {
                TcpClient client = listener.AcceptTcpClient();
                ThreadPool.QueueUserWorkItem(state => HandleClient((TcpClient)state), client);
            }
            catch
            {
                if (!_running) break;
                Thread.Sleep(25);
            }
        }
    }

    private void HandleClient(TcpClient client)
    {
        try
        {
            client.NoDelay = true;
            client.ReceiveTimeout = 5000;
            client.SendTimeout = 30000;
            using (NetworkStream stream = client.GetStream())
            {
                string requestLine = ReadRequestHeaders(stream);
                if (string.IsNullOrEmpty(requestLine)) return;

                string[] parts = requestLine.Split(' ');
                if (parts.Length < 2)
                {
                    SendText(stream, 400, "Bad Request", "Bad Request", false, null);
                    return;
                }

                string method = parts[0].ToUpperInvariant();
                string rawTarget = parts[1];
                bool isHead = (method == "HEAD");

                if (method == "OPTIONS")
                {
                    SendText(stream, 204, "No Content", "", true, "Allow: GET, HEAD, OPTIONS");
                    return;
                }
                if (method != "GET" && method != "HEAD")
                {
                    SendText(stream, 405, "Method Not Allowed", "Method Not Allowed", false, "Allow: GET, HEAD, OPTIONS");
                    return;
                }

                int qIdx = rawTarget.IndexOf('?');
                if (qIdx >= 0) rawTarget = rawTarget.Substring(0, qIdx);
                int hIdx = rawTarget.IndexOf('#');
                if (hIdx >= 0) rawTarget = rawTarget.Substring(0, hIdx);

                string decodedPath;
                try
                {
                    decodedPath = Uri.UnescapeDataString(rawTarget);
                }
                catch
                {
                    SendText(stream, 400, "Bad Request", "Bad Request", isHead, null);
                    return;
                }

                if (decodedPath.IndexOf('\0') >= 0)
                {
                    SendText(stream, 400, "Bad Request", "Bad Request", isHead, null);
                    return;
                }

                if (string.IsNullOrEmpty(decodedPath) || decodedPath == "/" || decodedPath.EndsWith("/"))
                {
                    SendFile(stream, _indexFile, isHead);
                }
                else
                {
                    string rel = decodedPath.TrimStart('/', '\\')
                        .Replace('/', Path.DirectorySeparatorChar)
                        .Replace('\\', Path.DirectorySeparatorChar);
                    if (rel.IndexOf(':') >= 0)
                    {
                        SendText(stream, 403, "Forbidden", "Forbidden", isHead, null);
                    }
                    else
                    {
                        string resolved;
                        try
                        {
                            resolved = Path.GetFullPath(Path.Combine(_distDir, rel));
                        }
                        catch
                        {
                            SendText(stream, 400, "Bad Request", "Bad Request", isHead, null);
                            resolved = null;
                        }
                        if (resolved != null)
                        {
                            bool inside = resolved.Equals(_distDir, StringComparison.OrdinalIgnoreCase) ||
                                          resolved.StartsWith(_distPrefix, StringComparison.OrdinalIgnoreCase);
                            if (!inside)
                            {
                                SendText(stream, 403, "Forbidden", "Forbidden", isHead, null);
                            }
                            else if (File.Exists(resolved))
                            {
                                SendFile(stream, resolved, isHead);
                            }
                            else if (string.IsNullOrEmpty(Path.GetExtension(Path.GetFileName(resolved))))
                            {
                                SendFile(stream, _indexFile, isHead);
                            }
                            else
                            {
                                SendText(stream, 404, "Not Found", "Not Found", isHead, null);
                            }
                        }
                    }
                }

                // Drain any remaining unread bytes & half-close cleanly so Winsock never sends TCP RST
                try
                {
                    client.Client.Shutdown(SocketShutdown.Send);
                    byte[] drain = new byte[512];
                    client.ReceiveTimeout = 200;
                    while (stream.DataAvailable)
                    {
                        if (stream.Read(drain, 0, drain.Length) <= 0) break;
                    }
                }
                catch { }
            }
        }
        catch { }
        finally
        {
            try { client.Close(); } catch { }
        }
    }

    private static string ReadRequestHeaders(NetworkStream stream)
    {
        byte[] buf = new byte[4096];
        using (var ms = new MemoryStream())
        {
            while (ms.Length < 65536)
            {
                int n;
                try
                {
                    n = stream.Read(buf, 0, buf.Length);
                }
                catch
                {
                    break;
                }
                if (n <= 0) break;
                ms.Write(buf, 0, n);
                byte[] arr = ms.GetBuffer();
                int len = (int)ms.Length;
                if (FindHeaderEnd(arr, len) >= 0)
                {
                    string text = Encoding.ASCII.GetString(arr, 0, len);
                    int nl = text.IndexOf('\n');
                    return (nl >= 0 ? text.Substring(0, nl) : text).TrimEnd('\r');
                }
            }
        }
        return null;
    }

    private static int FindHeaderEnd(byte[] arr, int len)
    {
        for (int i = 0; i <= len - 4; i++)
        {
            if (arr[i] == 13 && arr[i + 1] == 10 && arr[i + 2] == 13 && arr[i + 3] == 10)
                return i + 4;
        }
        for (int i = 0; i <= len - 2; i++)
        {
            if (arr[i] == 10 && arr[i + 1] == 10)
                return i + 2;
        }
        return -1;
    }

    private static void SendText(NetworkStream stream, int code, string reason, string body, bool isHead, string extraHeader)
    {
        byte[] bodyBytes = Encoding.UTF8.GetBytes(body ?? "");
        var sb = new StringBuilder();
        sb.Append("HTTP/1.1 ").Append(code).Append(' ').Append(reason).Append("\r\n");
        if (code != 204)
        {
            sb.Append("Content-Type: text/plain; charset=utf-8\r\n");
            sb.Append("Content-Length: ").Append(bodyBytes.Length).Append("\r\n");
        }
        sb.Append("Cache-Control: no-store\r\n");
        sb.Append("X-Content-Type-Options: nosniff\r\n");
        sb.Append("Referrer-Policy: strict-origin-when-cross-origin\r\n");
        sb.Append("Cross-Origin-Opener-Policy: same-origin-allow-popups\r\n");
        if (!string.IsNullOrEmpty(extraHeader))
        {
            sb.Append(extraHeader).Append("\r\n");
        }
        sb.Append("Connection: close\r\n\r\n");
        byte[] headerBytes = Encoding.ASCII.GetBytes(sb.ToString());
        stream.Write(headerBytes, 0, headerBytes.Length);
        if (!isHead && bodyBytes.Length > 0 && code != 204)
        {
            stream.Write(bodyBytes, 0, bodyBytes.Length);
        }
        stream.Flush();
    }

    private static void SendFile(NetworkStream stream, string filePath, bool isHead)
    {
        if (!File.Exists(filePath))
        {
            SendText(stream, 404, "Not Found", "Not Found", isHead, null);
            return;
        }
        string ext = Path.GetExtension(filePath) ?? "";
        string leaf = (Path.GetFileName(filePath) ?? "").ToLowerInvariant();
        string ct;
        if (!MimeTypes.TryGetValue(ext, out ct)) ct = "application/octet-stream";

        string cache = "public, max-age=3600";
        if (leaf == "version.json")
        {
            cache = "no-cache, no-store, must-revalidate";
        }
        else if (ext.Equals(".html", StringComparison.OrdinalIgnoreCase) ||
            ext.Equals(".htm", StringComparison.OrdinalIgnoreCase) ||
            ext.Equals(".webmanifest", StringComparison.OrdinalIgnoreCase) ||
            leaf == "sw.js" || leaf == "registersw.js")
        {
            cache = "no-cache";
        }

        var fi = new FileInfo(filePath);
        var sb = new StringBuilder();
        sb.Append("HTTP/1.1 200 OK\r\n");
        sb.Append("Content-Type: ").Append(ct).Append("\r\n");
        sb.Append("Content-Length: ").Append(fi.Length).Append("\r\n");
        sb.Append("Cache-Control: ").Append(cache).Append("\r\n");
        sb.Append("X-Content-Type-Options: nosniff\r\n");
        sb.Append("Referrer-Policy: strict-origin-when-cross-origin\r\n");
        sb.Append("Cross-Origin-Opener-Policy: same-origin-allow-popups\r\n");
        sb.Append("Connection: close\r\n\r\n");
        byte[] headerBytes = Encoding.ASCII.GetBytes(sb.ToString());
        stream.Write(headerBytes, 0, headerBytes.Length);

        if (!isHead && fi.Length > 0)
        {
            using (var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 65536))
            {
                byte[] buf = new byte[65536];
                int read;
                while ((read = fs.Read(buf, 0, buf.Length)) > 0)
                {
                    stream.Write(buf, 0, read);
                }
            }
        }
        stream.Flush();
    }

    public void Dispose()
    {
        _running = false;
        try { if (_v4 != null) _v4.Stop(); } catch { }
        try { if (_v6 != null) _v6.Stop(); } catch { }
    }
}
'@

$useCSharp = $false
try {
    if (-not ('ATunerHttpServer' -as [type])) {
        Add-Type -TypeDefinition $csharpCode -Language CSharp -ErrorAction Stop | Out-Null
    }
    $useCSharp = $true
    Write-LaunchLog 'Loaded multi-threaded C# HTTP server engine'
} catch {
    Write-LaunchLog "C# Add-Type unavailable ($($_.Exception.Message)); falling back to pure PowerShell"
    $useCSharp = $false
}

if ($useCSharp) {
    $srv = New-Object ATunerHttpServer($DistDir)
    $started = $false
    $lastErr = ''
    foreach ($p in $CandidatePorts) {
        [string]$errOut = ''
        if ($srv.TryStart($p, [ref]$errOut)) {
            $started = $true
            break
        }
        $lastErr = $errOut
        Write-LaunchLog "Port $p unavailable: $errOut"
    }
    if (-not $started) {
        [string]$errOut = ''
        if ($srv.TryStart(0, [ref]$errOut)) {
            $started = $true
        } else {
            $lastErr = $errOut
        }
    }
    if (-not $started) {
        $failMsg = "ERROR: Could not bind any local loopback port: $lastErr"
        Write-LaunchLog $failMsg
        [Console]::Error.WriteLine($failMsg)
        exit 1
    }

    $BoundPort = $srv.Port
    $AppUrl = "http://localhost:${BoundPort}/#app"
    Write-LaunchLog "Multi-threaded server listening on 127.0.0.1:$BoundPort (IPv6=$($srv.HasIPv6))"

    Write-Host ''
    Write-Host '====================================================='
    Write-Host '  ATunerMasterProByAWAT - Local ECU Tuning Server'
    Write-Host '====================================================='
    Write-Host "READY: Listening on ${HostAddr}:${BoundPort}"
    Write-Host "Google Sign-In URL: $AppUrl"
    Write-Host "Opening $AppUrl ..."
    Write-Host 'Keep this window open while using the software.'
    Write-Host 'Press Ctrl+C or close this window to stop.'
    Write-Host ''

    Open-AppBrowser -TargetUrl $AppUrl

    try {
        while ($true) {
            Start-Sleep -Milliseconds 250
        }
    } finally {
        try { $srv.Dispose() } catch {}
        Write-LaunchLog 'Server stopped'
        Write-Host ''
        Write-Host 'Stopping ATunerMasterProByAWAT server...'
    }
    exit 0
}

# --- Pure-PowerShell fallback (used only if Add-Type is blocked by Group Policy) ---
$MimeTypes = @{
    '.html'        = 'text/html; charset=utf-8'
    '.htm'         = 'text/html; charset=utf-8'
    '.js'          = 'text/javascript; charset=utf-8'
    '.mjs'         = 'text/javascript; charset=utf-8'
    '.css'         = 'text/css; charset=utf-8'
    '.json'        = 'application/json; charset=utf-8'
    '.webmanifest' = 'application/manifest+json; charset=utf-8'
    '.map'         = 'application/json; charset=utf-8'
    '.svg'         = 'image/svg+xml'
    '.png'         = 'image/png'
    '.jpg'         = 'image/jpeg'
    '.jpeg'        = 'image/jpeg'
    '.webp'        = 'image/webp'
    '.gif'         = 'image/gif'
    '.ico'         = 'image/x-icon'
    '.woff'        = 'font/woff'
    '.woff2'       = 'font/woff2'
    '.ttf'         = 'font/ttf'
    '.wasm'        = 'application/wasm'
    '.bin'         = 'application/octet-stream'
    '.zip'         = 'application/zip'
    '.txt'         = 'text/plain; charset=utf-8'
}
$Ascii = [System.Text.Encoding]::ASCII
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$CrLf = "`r`n"

function Send-PsText {
    param([System.IO.Stream]$Stream, [int]$Code, [string]$Reason, [string]$Body, [bool]$IsHead)
    $b = $Utf8NoBom.GetBytes($Body)
    $h = "HTTP/1.1 $Code $Reason${CrLf}Content-Type: text/plain; charset=utf-8${CrLf}Content-Length: $($b.Length)${CrLf}Cache-Control: no-store${CrLf}X-Content-Type-Options: nosniff${CrLf}Cross-Origin-Opener-Policy: same-origin-allow-popups${CrLf}Connection: close${CrLf}${CrLf}"
    $hb = $Ascii.GetBytes($h)
    $Stream.Write($hb, 0, $hb.Length)
    if (-not $IsHead -and $b.Length -gt 0) { $Stream.Write($b, 0, $b.Length) }
    $Stream.Flush()
}

function Send-PsFile {
    param([System.IO.Stream]$Stream, [string]$FilePath, [bool]$IsHead)
    if (-not [System.IO.File]::Exists($FilePath)) {
        Send-PsText -Stream $Stream -Code 404 -Reason 'Not Found' -Body 'Not Found' -IsHead $IsHead
        return
    }
    $ext = [System.IO.Path]::GetExtension($FilePath).ToLowerInvariant()
    $ct = $MimeTypes[$ext]
    if ([string]::IsNullOrEmpty($ct)) { $ct = 'application/octet-stream' }
    $leaf = [System.IO.Path]::GetFileName($FilePath).ToLowerInvariant()
    $cc = 'public, max-age=3600'
    if ($leaf -eq 'version.json') { $cc = 'no-cache, no-store' }
    elseif ($ext -eq '.html' -or $ext -eq '.webmanifest') { $cc = 'no-cache' }
    $fi = New-Object System.IO.FileInfo($FilePath)
    $h = "HTTP/1.1 200 OK${CrLf}Content-Type: $ct${CrLf}Content-Length: $($fi.Length)${CrLf}Cache-Control: $cc${CrLf}X-Content-Type-Options: nosniff${CrLf}Referrer-Policy: strict-origin-when-cross-origin${CrLf}Cross-Origin-Opener-Policy: same-origin-allow-popups${CrLf}Connection: close${CrLf}${CrLf}"
    $hb = $Ascii.GetBytes($h)
    $Stream.Write($hb, 0, $hb.Length)
    if (-not $IsHead -and $fi.Length -gt 0) {
        $bytes = [System.IO.File]::ReadAllBytes($FilePath)
        $Stream.Write($bytes, 0, $bytes.Length)
    }
    $Stream.Flush()
}

$Listener = $null
$BoundPort = 25340
foreach ($p in ($CandidatePorts + @(0))) {
    try {
        $tmp = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
        $tmp.Start(64)
        $Listener = $tmp
        $BoundPort = $tmp.LocalEndpoint.Port
        break
    } catch {}
}
if ($null -eq $Listener) {
    [Console]::Error.WriteLine('ERROR: Unable to bind any local port.')
    exit 1
}

$ListenerV6 = $null
try {
    $tmp6 = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::IPv6Loopback, $BoundPort)
    $tmp6.Start(64)
    $ListenerV6 = $tmp6
} catch {}

$AppUrl = "http://localhost:${BoundPort}/#app"
Write-Host "READY: Listening on ${HostAddr}:${BoundPort}"
Write-Host "Google Sign-In URL: $AppUrl"
Write-Host "Opening $AppUrl ..."
Write-Host 'Keep this window open while using the software.'
Open-AppBrowser -TargetUrl $AppUrl

$queue = New-Object System.Collections.ArrayList
try {
    while ($true) {
        $did = $false
        while ($Listener.Pending()) { [void]$queue.Add($Listener.AcceptTcpClient()); $did = $true }
        while ($null -ne $ListenerV6 -and $ListenerV6.Pending()) { [void]$queue.Add($ListenerV6.AcceptTcpClient()); $did = $true }
        for ($i = $queue.Count - 1; $i -ge 0; $i--) {
            $c = $queue[$i]
            try {
                if (-not $c.Connected) { $queue.RemoveAt($i); try { $c.Close() } catch {}; continue }
                if ($c.Available -le 0) { continue }
                $queue.RemoveAt($i)
                $did = $true
                $c.NoDelay = $true
                $c.ReceiveTimeout = 2000
                $c.SendTimeout = 15000
                $s = $c.GetStream()
                $buf = New-Object byte[] 16384
                $n = $s.Read($buf, 0, $buf.Length)
                if ($n -gt 0) {
                    $txt = $Ascii.GetString($buf, 0, $n)
                    $nl = $txt.IndexOf("`n")
                    $line = if ($nl -ge 0) { $txt.Substring(0, $nl).TrimEnd("`r") } else { $txt }
                    $parts = $line.Split([char]' ')
                    if ($parts.Length -ge 2) {
                        $m = $parts[0].ToUpperInvariant()
                        $t = $parts[1]
                        $isH = ($m -eq 'HEAD')
                        $qi = $t.IndexOf('?'); if ($qi -ge 0) { $t = $t.Substring(0, $qi) }
                        $dp = [System.Uri]::UnescapeDataString($t)
                        if ([string]::IsNullOrEmpty($dp) -or $dp -eq '/' -or $dp.EndsWith('/')) {
                            Send-PsFile -Stream $s -FilePath $IndexFile -IsHead $isH
                        } else {
                            $rel = $dp.TrimStart([char[]]@('/', '\')).Replace('/', $SepStr).Replace('\', $SepStr)
                            $res = [System.IO.Path]::GetFullPath((Join-Path $DistDir $rel))
                            if (-not ($res.Equals($DistDir, [System.StringComparison]::OrdinalIgnoreCase) -or $res.StartsWith($DistPrefix, [System.StringComparison]::OrdinalIgnoreCase))) {
                                Send-PsText -Stream $s -Code 403 -Reason 'Forbidden' -Body 'Forbidden' -IsHead $isH
                            } elseif ([System.IO.File]::Exists($res)) {
                                Send-PsFile -Stream $s -FilePath $res -IsHead $isH
                            } elseif ([string]::IsNullOrEmpty([System.IO.Path]::GetExtension([System.IO.Path]::GetFileName($res)))) {
                                Send-PsFile -Stream $s -FilePath $IndexFile -IsHead $isH
                            } else {
                                Send-PsText -Stream $s -Code 404 -Reason 'Not Found' -Body 'Not Found' -IsHead $isH
                            }
                        }
                    }
                }
                try { $c.Client.Shutdown([System.Net.Sockets.SocketShutdown]::Send) } catch {}
                try { $s.Close() } catch {}
                try { $c.Close() } catch {}
            } catch {
                try { $queue.RemoveAt($i) } catch {}
                try { $c.Close() } catch {}
            }
        }
        if (-not $did) { Start-Sleep -Milliseconds 10 }
    }
} finally {
    try { $Listener.Stop() } catch {}
    if ($null -ne $ListenerV6) { try { $ListenerV6.Stop() } catch {} }
}
