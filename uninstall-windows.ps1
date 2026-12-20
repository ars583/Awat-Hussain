# ATunerMasterProByAWAT - Clean Per-User Windows Uninstaller (pure ASCII)

$ErrorActionPreference = 'SilentlyContinue'

$AppName = 'ATunerMasterProByAWAT'
$PortsToCheck = @(25340, 25341, 25342, 25345, 25350, 28340, 35340)
$InstallDir = [System.IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA $AppName)).TrimEnd([char[]]@('\', '/'))
$DesktopDir = [Environment]::GetFolderPath('Desktop')
if ([string]::IsNullOrEmpty($DesktopDir) -and -not [string]::IsNullOrEmpty($env:USERPROFILE)) {
    $DesktopDir = Join-Path $env:USERPROFILE 'Desktop'
}
$DesktopShortcut = Join-Path $DesktopDir "$AppName.lnk"
$StartMenuDir = Join-Path ([Environment]::GetFolderPath('Programs')) $AppName
$UninstallRegPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$AppName"

Write-Host ''
Write-Host "Uninstalling $AppName..."

# Stop running server on any candidate port
if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {
    $stoppedAny = $false
    foreach ($p in $PortsToCheck) {
        $conns = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
        if ($null -ne $conns) {
            $pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique
            foreach ($procId in $pids) {
                if ($procId -gt 4 -and $procId -ne $PID) {
                    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
                    $stoppedAny = $true
                }
            }
        }
    }
    if ($stoppedAny) {
        Start-Sleep -Milliseconds 400
    }
}

if ([System.IO.File]::Exists($DesktopShortcut)) {
    Remove-Item -LiteralPath $DesktopShortcut -Force
    Write-Host '  - Removed Desktop shortcut'
}

if ([System.IO.Directory]::Exists($StartMenuDir)) {
    Remove-Item -LiteralPath $StartMenuDir -Recurse -Force
    Write-Host '  - Removed Start Menu folder'
}

if (Test-Path -LiteralPath $UninstallRegPath) {
    Remove-Item -LiteralPath $UninstallRegPath -Recurse -Force
    Write-Host '  - Removed Windows Apps & Features entry'
}

if ([System.IO.Directory]::Exists($InstallDir)) {
    Write-Host "  - Scheduling removal of $InstallDir"
    Start-Process -FilePath 'cmd.exe' -ArgumentList "/c ping 127.0.0.1 -n 3 >nul & rmdir /s /q `"$InstallDir`"" -WindowStyle Hidden
}

Write-Host ''
Write-Host "$AppName has been uninstalled."
exit 0
