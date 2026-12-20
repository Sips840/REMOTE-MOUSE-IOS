<#
  Install Ember on Windows (no administrator rights needed).
  Double-click "Install Ember.cmd", or run:
    powershell -ExecutionPolicy Bypass -File installers\install-windows.ps1 [-Voice] [-Autostart] [-NoDesktop] [-Yes]

  What it does:
    %LOCALAPPDATA%\Ember\         the app and its private Python environment
    Start menu > Ember            Ember, Quit Ember, System check, Uninstall Ember
    Desktop shortcut              (unless -NoDesktop)
    Startup shortcut              (with -Autostart: starts quietly when you sign in)
    "ember" command               for PowerShell / Command Prompt (ember stop, ember doctor)
    Settings > Apps entry         so it can be uninstalled like any app
    %APPDATA%\Ember\              your data (kept when upgrading or uninstalling)
#>
param(
  [switch]$Voice, [switch]$NoVoice,
  [switch]$Autostart, [switch]$NoAutostart,
  [switch]$NoDesktop, [switch]$NoStart, [switch]$Yes
)
$ErrorActionPreference = 'Stop'
$Src = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$App = Join-Path $env:LOCALAPPDATA 'Ember'
$Venv = Join-Path $App 'venv'
$PyW = Join-Path $Venv 'Scripts\pythonw.exe'
$PyC = Join-Path $Venv 'Scripts\python.exe'

function Step($m) { Write-Host "`n==> $m" -ForegroundColor DarkYellow }
function Ok($m)   { Write-Host "    ok $m" -ForegroundColor Green }
function Warn($m) { Write-Host "    !  $m" -ForegroundColor Yellow }
function Fail($m) {
  Write-Host "`nInstall stopped: $m" -ForegroundColor Red
  if (-not $Yes) { Read-Host 'Press Enter to close' | Out-Null }
  exit 1
}
function Ask($question, [bool]$default) {
  if ($Yes) { return $default }
  $hint = if ($default) { 'Y/n' } else { 'y/N' }
  $a = Read-Host "    $question [$hint]"
  if ([string]::IsNullOrWhiteSpace($a)) { return $default }
  return $a.Trim().ToLower().StartsWith('y')
}
function Run($exe, [string[]]$arguments, $what) {
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { Fail $what }
}

Write-Host 'Ember installer' -ForegroundColor White
Write-Host '    Your voice AI, running on your PC. No administrator rights needed.'

# ------------------------------------------------------------------ Python
Step 'Checking Python'
$Py = $null; $PyArgs = @()
foreach ($c in @(@{exe = 'py'; args = @('-3')}, @{exe = 'python'; args = @()})) {
  if (-not (Get-Command $c.exe -ErrorAction SilentlyContinue)) { continue }
  try {
    & $c.exe @($c.args + @('-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)')) 2>$null
    if ($LASTEXITCODE -eq 0) { $Py = $c.exe; $PyArgs = $c.args; break }
  } catch { }
}
if (-not $Py) {
  Fail ("Ember needs Python 3.10 or newer. Install it from https://www.python.org/downloads/ " +
        "(tick 'Add python.exe to PATH'), or run: winget install Python.Python.3.12  Then run this installer again.")
}
$ver = & $Py @($PyArgs + @('-c', 'import sys; print(sys.version.split()[0])'))
Ok "Python $ver"

# --------------------------------------------------------------- questions
if (-not $Voice -and -not $NoVoice) {
  Write-Host ''
  Write-Host '    Offline speech (Whisper) lets Ember hear you without the internet.'
  Write-Host '    Edge and Chrome already have speech built in, so this is optional (about 250 MB).'
  $Voice = Ask 'Install offline speech?' $false
}
if (-not $Autostart -and -not $NoAutostart) {
  $Autostart = Ask 'Start Ember quietly when you sign in to Windows?' $false
}

# ----------------------------------------------------------------- install
Step "Installing Ember into $App"
if (Test-Path $PyC) { & $PyC -m ember stop | Out-Null }
New-Item -ItemType Directory -Force -Path $App | Out-Null
if (-not (Test-Path $PyC)) { Run $Py ($PyArgs + @('-m', 'venv', $Venv)) "couldn't create the Python environment" }
Run $PyC @('-m', 'pip', 'install', '--disable-pip-version-check', '-q', '--upgrade', 'pip', 'setuptools', 'wheel') "couldn't update pip. Check your internet connection."
Run $PyC @('-m', 'pip', 'install', '--disable-pip-version-check', '-q', '-r', (Join-Path $Src 'requirements.txt')) "couldn't install Ember's components. Check your internet connection."
Run $PyC @('-m', 'pip', 'install', '--disable-pip-version-check', '-q', '--no-deps', '--force-reinstall', $Src) "couldn't install the Ember app itself."
Ok 'app installed'
if ($Voice) {
  Write-Host '    Installing offline speech (this is the slow part)...'
  & $PyC -m pip install --disable-pip-version-check -q -r (Join-Path $Src 'requirements-voice.txt')
  if ($LASTEXITCODE -eq 0) { Ok 'offline speech installed' } else { Warn 'offline speech failed to install; Ember still works with Edge/Chrome speech.' }
}
Copy-Item (Join-Path $Src 'ember\web\icon.ico') (Join-Path $App 'ember.ico') -Force
Copy-Item (Join-Path $Src 'installers\uninstall-windows.ps1') (Join-Path $App 'uninstall-windows.ps1') -Force

# "ember" command
$BinDir = Join-Path $App 'bin'
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
Set-Content -Path (Join-Path $BinDir 'ember.cmd') -Encoding ASCII -Value "@echo off`r`n`"$PyC`" -m ember %*"
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if (-not $userPath) { $userPath = '' }
if (($userPath -split ';') -notcontains $BinDir) {
  [Environment]::SetEnvironmentVariable('Path', ($userPath.TrimEnd(';') + ';' + $BinDir).TrimStart(';'), 'User')
  Ok "command 'ember' added (open a new terminal to use it)"
} else { Ok "command 'ember' ready" }

# --------------------------------------------------------------- shortcuts
Step 'Creating shortcuts'
$Shell = New-Object -ComObject WScript.Shell
function Shortcut($path, $target, $arguments, $description) {
  $s = $Shell.CreateShortcut($path)
  $s.TargetPath = $target
  $s.Arguments = $arguments
  $s.WorkingDirectory = $App
  $s.IconLocation = (Join-Path $App 'ember.ico')
  $s.Description = $description
  $s.Save()
}
$Menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Ember'
New-Item -ItemType Directory -Force -Path $Menu | Out-Null
Shortcut (Join-Path $Menu 'Ember.lnk') $PyW '-m ember' 'Your voice AI, running on your PC'
Shortcut (Join-Path $Menu 'Quit Ember.lnk') $PyW '-m ember stop' 'Stop the Ember background server'
Shortcut (Join-Path $Menu 'Ember system check.lnk') "$env:SystemRoot\System32\cmd.exe" "/k `"`"$PyC`" -m ember doctor`"" 'Check that Ember is set up correctly'
Shortcut (Join-Path $Menu 'Uninstall Ember.lnk') "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" "-NoProfile -ExecutionPolicy Bypass -File `"$App\uninstall-windows.ps1`"" 'Remove Ember'
Ok 'Start menu: Ember'
$DesktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Ember.lnk'
if (-not $NoDesktop) { Shortcut $DesktopLnk $PyW '-m ember' 'Your voice AI, running on your PC'; Ok 'Desktop shortcut' }
$StartupLnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'Ember.lnk'
if ($Autostart) { Shortcut $StartupLnk $PyW '-m ember --no-browser' 'Start Ember in the background'; Ok 'Starts when you sign in' }
elseif (Test-Path $StartupLnk) { Remove-Item $StartupLnk -Force }

# Settings > Apps > Installed apps
$Key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Ember'
New-Item -Path $Key -Force | Out-Null
$version = (& $PyC -c 'import ember; print(ember.__version__)').Trim()
$values = @{
  DisplayName = 'Ember voice assistant'; DisplayVersion = $version; Publisher = 'Ember'
  DisplayIcon = (Join-Path $App 'ember.ico'); InstallLocation = $App
  UninstallString = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$App\uninstall-windows.ps1`""
}
foreach ($k in $values.Keys) { Set-ItemProperty -Path $Key -Name $k -Value $values[$k] }
Set-ItemProperty -Path $Key -Name NoModify -Value 1 -Type DWord
Set-ItemProperty -Path $Key -Name NoRepair -Value 1 -Type DWord
Ok 'listed in Settings > Apps'

# ------------------------------------------------------------------- check
Step 'System check'
& $PyC -m ember doctor

Write-Host "`nEmber is installed." -ForegroundColor White
Write-Host '    Start it from the Start menu or desktop (search "Ember").'
Write-Host '    Next: in Ember, open Settings and paste a free NVIDIA key (build.nvidia.com) or choose Ollama.'
if (-not $NoStart -and (Ask 'Start Ember now?' $true)) { Start-Process -FilePath $PyW -ArgumentList '-m', 'ember' -WorkingDirectory $App }
