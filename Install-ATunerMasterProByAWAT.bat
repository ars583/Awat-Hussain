@echo off
setlocal
title Install ATunerMasterProByAWAT (Windows 10/11 64-bit)
set "APP_DIR=%~dp0"
set "PS_EXE=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"

pushd "%APP_DIR%" >nul 2>nul

if not exist "%APP_DIR%dist\index.html" goto :missing_files
if not exist "%APP_DIR%installer-windows.ps1" goto :missing_files

echo Starting ATunerMasterProByAWAT Setup for Windows 10/11 64-bit...
echo.

if exist "%PS_EXE%" goto :run_sys_ps
goto :run_path_ps

:run_sys_ps
set "INST_PS=%APP_DIR%installer-windows.ps1"
"%PS_EXE%" -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "try { Unblock-File -LiteralPath $env:INST_PS -ErrorAction SilentlyContinue } catch {}" >nul 2>nul
"%PS_EXE%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%APP_DIR%installer-windows.ps1"
set "EXIT_CODE=%errorlevel%"
goto :done

:run_path_ps
powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%APP_DIR%installer-windows.ps1"
set "EXIT_CODE=%errorlevel%"
goto :done

:missing_files
echo.
echo ERROR: Setup files are missing (dist\index.html or installer-windows.ps1).
echo Please right-click ATunerMasterProByAWAT-local.zip, choose "Extract Here"
echo or "Extract All...", open the extracted folder, and double-click this file again.
echo.
popd >nul 2>nul
pause
exit /b 1

:done
popd >nul 2>nul
echo.
if not "%EXIT_CODE%"=="0" goto :failed
echo Setup finished successfully.
echo To open the app anytime, double-click "ATunerMasterProByAWAT" on your Desktop.
echo.
pause
exit /b 0

:failed
echo Setup stopped with an error (code %EXIT_CODE%).
echo If Windows Defender or SmartScreen blocked PowerShell, click "More info" -^> "Run anyway".
echo.
pause
exit /b %EXIT_CODE%
