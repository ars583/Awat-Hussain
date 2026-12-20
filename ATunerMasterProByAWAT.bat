@echo off
setlocal
title ATunerMasterProByAWAT - http://localhost:25340/#app
set "APP_DIR=%~dp0"
set "PS_EXE=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
set "FINDSTR_EXE=%SystemRoot%\System32\findstr.exe"
if not exist "%FINDSTR_EXE%" set "FINDSTR_EXE=findstr"

pushd "%APP_DIR%" >nul 2>nul

echo =====================================================
echo   Starting ATunerMasterProByAWAT (Windows x64)
echo =====================================================
echo   Folder: %APP_DIR%
echo.

if exist "%APP_DIR%dist\index.html" goto :detect_runtime

echo ERROR: dist\index.html is missing.
echo Please extract the ENTIRE ZIP archive before launching.
echo.
popd >nul 2>nul
pause
exit /b 1

:detect_runtime
rem 1) Try built-in Windows PowerShell first if server-local.ps1 exists?
rem    Prefer Node.js >= 14 if cleanly installed, else Python >= 3.7, else PowerShell (multi-threaded C#).
rem    If Node or Python fails with an error, automatically fall through to built-in PowerShell!

node -v 2>nul | "%FINDSTR_EXE%" /b /c:"v" >nul 2>nul
if errorlevel 1 goto :try_py
node -e "var v=parseInt(process.versions.node.split('.')[0],10);process.exit(v>=14?0:1)" >nul 2>nul
if errorlevel 1 goto :try_py
if not exist "%APP_DIR%server-local.mjs" goto :try_py
echo Using runtime: Node.js
node "%APP_DIR%server-local.mjs"
set "EXIT_CODE=%errorlevel%"
if "%EXIT_CODE%"=="0" goto :clean_exit
echo Node.js server returned code %EXIT_CODE%; trying fallback runtime...

:try_py
py -3 -V 2>nul | "%FINDSTR_EXE%" /b /c:"Python 3." >nul 2>nul
if errorlevel 1 goto :try_python
py -3 -c "import sys,http.server;sys.exit(0 if sys.version_info>=(3,7) else 1)" >nul 2>nul
if errorlevel 1 goto :try_python
if not exist "%APP_DIR%server-local.py" goto :try_python
echo Using runtime: Python 3 (py)
py -3 "%APP_DIR%server-local.py"
set "EXIT_CODE=%errorlevel%"
if "%EXIT_CODE%"=="0" goto :clean_exit
echo Python launcher returned code %EXIT_CODE%; trying fallback runtime...

:try_python
python -V 2>nul | "%FINDSTR_EXE%" /b /c:"Python 3." >nul 2>nul
if errorlevel 1 goto :try_powershell_sys
python -c "import sys,http.server;sys.exit(0 if sys.version_info>=(3,7) else 1)" >nul 2>nul
if errorlevel 1 goto :try_powershell_sys
if not exist "%APP_DIR%server-local.py" goto :try_powershell_sys
echo Using runtime: Python 3
python "%APP_DIR%server-local.py"
set "EXIT_CODE=%errorlevel%"
if "%EXIT_CODE%"=="0" goto :clean_exit
echo Python returned code %EXIT_CODE%; trying built-in Windows PowerShell...

:try_powershell_sys
if not exist "%APP_DIR%server-local.ps1" goto :no_runtime
if not exist "%PS_EXE%" goto :try_powershell_path
echo Using runtime: Windows PowerShell (built-in)
"%PS_EXE%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%APP_DIR%server-local.ps1"
set "EXIT_CODE=%errorlevel%"
if "%EXIT_CODE%"=="0" goto :clean_exit
goto :error_exit

:try_powershell_path
where powershell >nul 2>nul
if errorlevel 1 goto :try_pwsh
echo Using runtime: PowerShell
powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%APP_DIR%server-local.ps1"
set "EXIT_CODE=%errorlevel%"
if "%EXIT_CODE%"=="0" goto :clean_exit
goto :error_exit

:try_pwsh
where pwsh >nul 2>nul
if errorlevel 1 goto :no_runtime
echo Using runtime: PowerShell 7
pwsh -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%APP_DIR%server-local.ps1"
set "EXIT_CODE=%errorlevel%"
if "%EXIT_CODE%"=="0" goto :clean_exit
goto :error_exit

:no_runtime
echo.
echo ERROR: Could not find server-local.ps1 or a working Windows runtime.
echo Make sure you extracted the ENTIRE ZIP folder and re-run Install-ATunerMasterProByAWAT.bat.
echo.
popd >nul 2>nul
pause
exit /b 1

:error_exit
echo.
echo ERROR: ATunerMasterProByAWAT server stopped with code %EXIT_CODE%.
if exist "%APP_DIR%launch.log" echo Check log file: %APP_DIR%launch.log
echo.
popd >nul 2>nul
pause
exit /b %EXIT_CODE%

:clean_exit
popd >nul 2>nul
exit /b 0
