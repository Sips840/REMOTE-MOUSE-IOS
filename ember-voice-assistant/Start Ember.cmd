@echo off
setlocal
cd /d "%~dp0"
title Ember voice assistant

rem ---- find Python 3.10+
set "PY="
where py >nul 2>nul
if %errorlevel%==0 (set "PY=py -3") else (set "PY=python")
%PY% -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Ember needs Python 3.10 or newer.
  echo  Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH",
  echo  then double-click Start Ember again.
  echo.
  pause
  exit /b 1
)

rem ---- first run (or updated requirements): create the private environment
if not exist ".venv\Scripts\python.exe" (
  echo  First run: setting up Ember. This takes a minute or two...
  %PY% -m venv .venv || goto :fail
)
fc /b requirements.txt ".venv\requirements.installed" >nul 2>nul
if errorlevel 1 (
  echo  Installing Ember's components...
  ".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r requirements.txt || goto :fail
  copy /y requirements.txt ".venv\requirements.installed" >nul
)

rem ---- run (any arguments are passed through, e.g. "Start Ember.cmd" doctor)
".venv\Scripts\python.exe" -m ember %*
if errorlevel 1 pause
exit /b 0

:fail
echo.
echo  Setup failed. Check your internet connection, then run this file again.
echo  If it keeps failing, delete the .venv folder and retry.
pause
exit /b 1
