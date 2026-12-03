@echo off
setlocal
echo =======================================================
echo Building Jefecito Standalone Production Binary
echo =======================================================

echo [1/3] Closing any running Jefecito processes...
taskkill /F /IM jefecito.exe >nul 2>&1

echo [2/3] Compiling frontend and bundling offline assets...
cd /d "%~dp0"
call npm.cmd run build:app

if %ERRORLEVEL% EQU 0 (
    echo.
    echo =======================================================
    echo [3/3] SUCCESS: Jefecito standalone binary is ready!
    echo Binary: %~dp0src-tauri\target\release\jefecito.exe
    echo =======================================================
) else (
    echo.
    echo =======================================================
    echo [ERROR] Build failed with exit code %ERRORLEVEL%.
    echo =======================================================
    exit /b %ERRORLEVEL%
)
