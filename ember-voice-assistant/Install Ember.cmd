@echo off
rem Installs Ember for this Windows user (Start menu, desktop shortcut, optional start at sign-in).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installers\install-windows.ps1" %*
if errorlevel 1 pause
