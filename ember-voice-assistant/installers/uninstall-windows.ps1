<#
  Remove Ember from Windows. Your data (%APPDATA%\Ember) is kept unless you pass -Purge.
#>
param([switch]$Purge)
$ErrorActionPreference = 'Continue'
$App = Join-Path $env:LOCALAPPDATA 'Ember'
$Data = Join-Path $env:APPDATA 'Ember'
Set-Location $env:TEMP

$answer = Read-Host 'Remove Ember from this PC? Your conversations and notes are kept. [Y/n]'
if ($answer -and -not $answer.Trim().ToLower().StartsWith('y')) { Write-Host 'Nothing was removed.'; exit 0 }

$py = Join-Path $App 'venv\Scripts\python.exe'
if (Test-Path $py) { & $py -m ember stop 2>$null | Out-Null; Start-Sleep -Seconds 1 }

Remove-Item (Join-Path ([Environment]::GetFolderPath('Programs')) 'Ember') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Ember.lnk') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath('Startup')) 'Ember.lnk') -Force -ErrorAction SilentlyContinue
Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Ember' -Recurse -Force -ErrorAction SilentlyContinue

$bin = Join-Path $App 'bin'
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($userPath) {
  $kept = ($userPath -split ';' | Where-Object { $_ -and $_ -ne $bin }) -join ';'
  [Environment]::SetEnvironmentVariable('Path', $kept, 'User')
}
Remove-Item $App -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'Ember was removed.' -ForegroundColor Green

if ($Purge -and (Test-Path $Data)) {
  $really = Read-Host "Also delete all conversations, notes and exports in $Data? This can't be undone. [y/N]"
  if ($really.Trim().ToLower().StartsWith('y')) { Remove-Item $Data -Recurse -Force; Write-Host 'Your data was deleted.' }
} elseif (Test-Path $Data) {
  Write-Host "Your data is still in $Data (reinstall to pick it up again, or delete that folder)."
}
Read-Host 'Press Enter to close' | Out-Null
