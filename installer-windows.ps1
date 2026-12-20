# ATunerMasterProByAWAT v2.1.129 - Windows 10/11 (64-bit) Per-User Installer
# Pure ASCII for full Windows PowerShell 5.1 / 7+ compatibility across all locales.
# No Administrator privileges, Node.js, or Python required.

$ErrorActionPreference = 'Stop'

$AppName = 'ATunerMasterProByAWAT'
$AppVersion = '2.1.129'
$Publisher = 'AWAT'
$PortsToCheck = @(25340, 25341, 25342, 25345, 25350, 28340, 35340)

$SourceDir = $PSScriptRoot
if ([string]::IsNullOrEmpty($SourceDir)) {
    $SourceDir = Split-Path -Parent $MyInvocation.MyCommand.Path
}
$SourceDir = [System.IO.Path]::GetFullPath($SourceDir).TrimEnd([char[]]@('\', '/'))

$SourceDist = Join-Path $SourceDir 'dist'
$SourceIndex = Join-Path $SourceDist 'index.html'
if (-not [System.IO.File]::Exists($SourceIndex)) {
    [Console]::Error.WriteLine('ERROR: dist\index.html was not found.')
    [Console]::Error.WriteLine('Please extract the ENTIRE ZIP archive first, then run Install-ATunerMasterProByAWAT.bat.')
    exit 1
}

$LocalApp = $env:LOCALAPPDATA
if ([string]::IsNullOrEmpty($LocalApp)) {
    $LocalApp = [Environment]::GetFolderPath('LocalApplicationData')
}
$InstallDir = [System.IO.Path]::GetFullPath((Join-Path $LocalApp $AppName)).TrimEnd([char[]]@('\', '/'))
$DesktopDir = [Environment]::GetFolderPath('Desktop')
if ([string]::IsNullOrEmpty($DesktopDir) -and -not [string]::IsNullOrEmpty($env:USERPROFILE)) {
    $DesktopDir = Join-Path $env:USERPROFILE 'Desktop'
}
$StartMenuRoot = [Environment]::GetFolderPath('Programs')
$StartMenuDir = Join-Path $StartMenuRoot $AppName
$UninstallRegPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppName"
$CmdExe = Join-Path $env:SystemRoot 'System32\cmd.exe'
if (-not [System.IO.File]::Exists($CmdExe)) { $CmdExe = 'cmd.exe' }

Write-Host ''
Write-Host '============================================================'
Write-Host "  $AppName v$AppVersion - Windows Setup (x64)"
Write-Host '============================================================'
Write-Host "  Source folder:  $SourceDir"
Write-Host "  Install folder: $InstallDir"
Write-Host ''

# 1) Stop any running ATunerMasterProByAWAT server listening on candidate ports
Write-Host '[1/5] Checking for running instance...'
try {
    $stoppedAny = $false
    if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {
        foreach ($p in $PortsToCheck) {
            $conns = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
            if ($null -ne $conns) {
                $pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique
                foreach ($procId in $pids) {
                    if ($procId -gt 4 -and $procId -ne $PID) {
                        try {
                            Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
                            $stoppedAny = $true
                        } catch {}
                    }
                }
            }
        }
    } else {
        $netstat = Join-Path $env:SystemRoot 'System32\netstat.exe'
        if ([System.IO.File]::Exists($netstat)) {
            $lines = & $netstat -ano 2>$null
            $portsPattern = ($PortsToCheck -join '|')
            foreach ($ln in $lines) {
                if ($ln -match "(127\.0\.0\.1|\[::1\]):($portsPattern)\s+.*LISTENING\s+(\d+)") {
                    $procId = [int]$Matches[3]
                    if ($procId -gt 4 -and $procId -ne $PID) {
                        try {
                            Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
                            $stoppedAny = $true
                        } catch {}
                    }
                }
            }
        }
    }
    if ($stoppedAny) {
        Start-Sleep -Milliseconds 600
    }
} catch {}

# 2) Copy application files into %LOCALAPPDATA%\ATunerMasterProByAWAT
Write-Host '[2/5] Copying application files...'
$isSameFolder = $SourceDir.Equals($InstallDir, [System.StringComparison]::OrdinalIgnoreCase)

if (-not [System.IO.Directory]::Exists($InstallDir)) {
    [System.IO.Directory]::CreateDirectory($InstallDir) | Out-Null
}

if (-not $isSameFolder) {
    $targetDist = Join-Path $InstallDir 'dist'
    if ([System.IO.Directory]::Exists($targetDist)) {
        Remove-Item -LiteralPath $targetDist -Recurse -Force
    }
    Copy-Item -LiteralPath $SourceDist -Destination $targetDist -Recurse -Force

    $filesToCopy = @(
        'ATunerMasterProByAWAT.bat',
        'ATunerMasterProByAWAT.ico',
        'server-local.ps1',
        'server-local.mjs',
        'server-local.py',
        'Install-ATunerMasterProByAWAT.bat',
        'installer-windows.ps1',
        'Uninstall-ATunerMasterProByAWAT.bat',
        'uninstall-windows.ps1',
        'README-LOCAL.md',
        'firebase-applet-config.json',
        'metadata.json'
    )
    foreach ($fn in $filesToCopy) {
        $src = Join-Path $SourceDir $fn
        if ([System.IO.File]::Exists($src)) {
            $dst = Join-Path $InstallDir $fn
            Copy-Item -LiteralPath $src -Destination $dst -Force
        }
    }
}

# Remove previous launch.log so diagnostics only reflect fresh run
$LaunchLog = Join-Path $InstallDir 'launch.log'
if ([System.IO.File]::Exists($LaunchLog)) {
    try { Remove-Item -LiteralPath $LaunchLog -Force } catch {}
}

# 3) Remove Windows Internet Mark-of-the-Web (Zone.Identifier) so scripts launch cleanly without silent blocks
Write-Host '[3/5] Unblocking installed files...'
try {
    $installedFiles = Get-ChildItem -LiteralPath $InstallDir -Recurse -File -ErrorAction SilentlyContinue
    if (Get-Command Unblock-File -ErrorAction SilentlyContinue) {
        foreach ($f in $installedFiles) {
            try { Unblock-File -LiteralPath $f.FullName -ErrorAction SilentlyContinue } catch {}
        }
    }
} catch {}

$LauncherBat = Join-Path $InstallDir 'ATunerMasterProByAWAT.bat'
$UninstallBat = Join-Path $InstallDir 'Uninstall-ATunerMasterProByAWAT.bat'
$InstalledIndex = Join-Path (Join-Path $InstallDir 'dist') 'index.html'
$InstalledPs = Join-Path $InstallDir 'server-local.ps1'

if (-not [System.IO.File]::Exists($InstalledIndex) -or -not [System.IO.File]::Exists($LauncherBat) -or -not [System.IO.File]::Exists($InstalledPs)) {
    [Console]::Error.WriteLine("ERROR: Installed files verification failed inside $InstallDir.")
    exit 1
}

$IconFile = Join-Path $InstallDir 'ATunerMasterProByAWAT.ico'
if (-not [System.IO.File]::Exists($IconFile)) {
    $fallbackFav = Join-Path (Join-Path $InstallDir 'dist') 'favicon.ico'
    if ([System.IO.File]::Exists($fallbackFav)) {
        Copy-Item -LiteralPath $fallbackFav -Destination $IconFile -Force
    }
}

# 4) Create Desktop and Start Menu shortcuts (visible console WindowStyle=1 so nothing fails silently)
Write-Host '[4/5] Creating Desktop and Start Menu shortcuts...'
$wsh = New-Object -ComObject WScript.Shell

function New-AppShortcut {
    param(
        [string]$ShortcutPath,
        [string]$TargetPath,
        [string]$Arguments,
        [string]$WorkingDir,
        [string]$IconPath,
        [string]$Description,
        [int]$WindowStyle
    )
    $sc = $wsh.CreateShortcut($ShortcutPath)
    $sc.TargetPath = $TargetPath
    if (-not [string]::IsNullOrEmpty($Arguments)) {
        $sc.Arguments = $Arguments
    }
    $sc.WorkingDirectory = $WorkingDir
    $sc.Description = $Description
    $sc.WindowStyle = $WindowStyle
    if (-not [string]::IsNullOrEmpty($IconPath) -and [System.IO.File]::Exists($IconPath)) {
        $sc.IconLocation = "$IconPath,0"
    }
    $sc.Save()
}

$cmdLaunchArgs = "/c `"`"$LauncherBat`"`""
$cmdUninstallArgs = "/c `"`"$UninstallBat`"`""

if (-not [string]::IsNullOrEmpty($DesktopDir) -and [System.IO.Directory]::Exists($DesktopDir)) {
    New-AppShortcut `
        -ShortcutPath (Join-Path $DesktopDir "$AppName.lnk") `
        -TargetPath $CmdExe `
        -Arguments $cmdLaunchArgs `
        -WorkingDir $InstallDir `
        -IconPath $IconFile `
        -Description 'ATunerMasterProByAWAT - ECU Tuning & Checksum Suite' `
        -WindowStyle 1
}

if (-not [string]::IsNullOrEmpty($StartMenuRoot)) {
    if (-not [System.IO.Directory]::Exists($StartMenuDir)) {
        [System.IO.Directory]::CreateDirectory($StartMenuDir) | Out-Null
    }
    New-AppShortcut `
        -ShortcutPath (Join-Path $StartMenuDir "$AppName.lnk") `
        -TargetPath $CmdExe `
        -Arguments $cmdLaunchArgs `
        -WorkingDir $InstallDir `
        -IconPath $IconFile `
        -Description 'Launch ATunerMasterProByAWAT ECU Tuning Suite' `
        -WindowStyle 1

    # Direct browser URL shortcut in Start Menu
    try {
        $urlShortcut = Join-Path $StartMenuDir "$AppName (Open in Browser).url"
        $urlBody = "[InternetShortcut]`r`nURL=http://localhost:25340/#app`r`n"
        [System.IO.File]::WriteAllText($urlShortcut, $urlBody, [System.Text.Encoding]::ASCII)
    } catch {}

    if ([System.IO.File]::Exists($UninstallBat)) {
        New-AppShortcut `
            -ShortcutPath (Join-Path $StartMenuDir "Uninstall $AppName.lnk") `
            -TargetPath $CmdExe `
            -Arguments $cmdUninstallArgs `
            -WorkingDir $InstallDir `
            -IconPath $IconFile `
            -Description "Uninstall $AppName from this PC" `
            -WindowStyle 1
    }
}

# 5) Register in Windows Settings -> Apps & Features (current user, no admin required)
Write-Host '[5/5] Registering in Windows Apps & Features...'
$totalBytes = 0
try {
    $allFiles = Get-ChildItem -LiteralPath $InstallDir -Recurse -File -ErrorAction SilentlyContinue
    foreach ($f in $allFiles) {
        $totalBytes += $f.Length
    }
} catch {}
$estimatedKb = [int][Math]::Max(1, [Math]::Ceiling($totalBytes / 1024.0))

if (-not (Test-Path -LiteralPath $UninstallRegPath)) {
    New-Item -Path $UninstallRegPath -Force | Out-Null
}
Set-ItemProperty -Path $UninstallRegPath -Name 'DisplayName' -Value $AppName
Set-ItemProperty -Path $UninstallRegPath -Name 'DisplayVersion' -Value $AppVersion
Set-ItemProperty -Path $UninstallRegPath -Name 'Publisher' -Value $Publisher
Set-ItemProperty -Path $UninstallRegPath -Name 'InstallLocation' -Value $InstallDir
if ([System.IO.File]::Exists($IconFile)) {
    Set-ItemProperty -Path $UninstallRegPath -Name 'DisplayIcon' -Value $IconFile
}
Set-ItemProperty -Path $UninstallRegPath -Name 'UninstallString' -Value "`"$CmdExe`" /c `"`"$UninstallBat`"`""
Set-ItemProperty -Path $UninstallRegPath -Name 'EstimatedSize' -Type DWord -Value $estimatedKb
Set-ItemProperty -Path $UninstallRegPath -Name 'NoModify' -Type DWord -Value 1
Set-ItemProperty -Path $UninstallRegPath -Name 'NoRepair' -Type DWord -Value 1
Set-ItemProperty -Path $UninstallRegPath -Name 'InstallDate' -Value (Get-Date -Format 'yyyyMMdd')

Write-Host ''
Write-Host 'Launching ATunerMasterProByAWAT and verifying local server...'
try {
    Start-Process -FilePath $CmdExe -ArgumentList $cmdLaunchArgs -WorkingDirectory $InstallDir -WindowStyle Normal
} catch {
    Write-Host "WARNING: Could not auto-launch: $($_.Exception.Message)"
}

function Test-LocalPortReady {
    param([int]$TestPort)
    $tc = $null
    try {
        $tc = New-Object System.Net.Sockets.TcpClient
        $iar = $tc.BeginConnect('127.0.0.1', $TestPort, $null, $null)
        if (-not $iar.AsyncWaitHandle.WaitOne(250, $false)) { return $false }
        $tc.EndConnect($iar)
        return $true
    } catch {
        return $false
    } finally {
        if ($null -ne $tc) { try { $tc.Close() } catch {} }
    }
}

$activePort = 0
for ($attempt = 0; $attempt -lt 24; $attempt++) {
    foreach ($p in $PortsToCheck) {
        if (Test-LocalPortReady -TestPort $p) {
            $activePort = $p
            break
        }
    }
    if ($activePort -gt 0) { break }
    Start-Sleep -Milliseconds 500
}

Write-Host ''
Write-Host '============================================================'
Write-Host '  INSTALLATION COMPLETE!'
Write-Host '============================================================'
Write-Host "  - Installed to:     $InstallDir"
Write-Host '  - Desktop shortcut: ATunerMasterProByAWAT'
Write-Host '  - Start Menu:       ATunerMasterProByAWAT'
if ($activePort -gt 0) {
    if (-not [string]::IsNullOrEmpty($StartMenuDir) -and [System.IO.Directory]::Exists($StartMenuDir)) {
        try {
            $urlShortcut = Join-Path $StartMenuDir "$AppName (Open in Browser).url"
            $urlBody = "[InternetShortcut]`r`nURL=http://localhost:${activePort}/#app`r`n"
            [System.IO.File]::WriteAllText($urlShortcut, $urlBody, [System.Text.Encoding]::ASCII)
        } catch {}
    }
    Write-Host "  - Server status:    ONLINE (http://localhost:${activePort}/#app)"
    Write-Host '  - Google Sign-In:   Click "Continue with Google" to register'
} else {
    Write-Host '  - Server status:    Check the newly opened ATunerMasterProByAWAT window'
    Write-Host '  - Manual URL:       http://localhost:25340/#app'
    if ([System.IO.File]::Exists($LaunchLog)) {
        Write-Host ''
        Write-Host '--- Recent launch.log ---'
        try { Get-Content -LiteralPath $LaunchLog -Tail 20 } catch {}
    }
}
Write-Host ''
exit 0
