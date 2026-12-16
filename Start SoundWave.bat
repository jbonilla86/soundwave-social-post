@echo off
REM Double-click to start SoundWave Social Post on Windows.
cd /d "%~dp0"
title SoundWave Social Post
REM A ready-to-run copy carries its own Node.js in runtime\, so nothing needs installing.
set "NODE=node"
if exist "%~dp0runtime\node.exe" (
  set "NODE=%~dp0runtime\node.exe"
  goto run
)
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo SoundWave Social Post needs Node.js, which is not installed on this computer.
  echo Opening nodejs.org: download the LTS installer, run it, then double-click this file again.
  start "" "https://nodejs.org/en/download"
  echo.
  pause
  exit /b 1
)
:run
"%NODE%" --disable-warning=ExperimentalWarning launch.js
if errorlevel 1 pause
