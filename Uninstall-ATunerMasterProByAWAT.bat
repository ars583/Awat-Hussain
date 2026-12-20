@echo off
setlocal
title Uninstall ATunerMasterProByAWAT
set "APP_DIR=%~dp0"
set "PS_EXE=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"

if exist "%PS_EXE%" goto :run_sys_ps
powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%APP_DIR%uninstall-windows.ps1"
goto :done

:run_sys_ps
"%PS_EXE%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%APP_DIR%uninstall-windows.ps1"

:done
echo.
pause
exit /b 0
