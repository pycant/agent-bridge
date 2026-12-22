param([switch]$PurgeData)
$ErrorActionPreference = 'SilentlyContinue'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$data = Join-Path $env:LOCALAPPDATA 'agent-bridge\data'
$key  = '%%UNINSTALL_KEY%%'
$name = '%%APP_NAME%%'

Write-Host ""
Write-Host "  Uninstalling $name"
Write-Host "  Location: $root"
Write-Host ""

# 1) Stop local service processes started from this install directory.
foreach ($procName in @('bridge.exe', 'agent-bridge-gui.exe')) {
  Get-CimInstance Win32_Process -Filter "Name='$procName'" | Where-Object {
    $_.ExecutablePath -and $_.ExecutablePath.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)
  } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

# 2) Remove shortcuts (desktop + Start Menu Programs).
$desktop  = [Environment]::GetFolderPath('Desktop')
$programs = [Environment]::GetFolderPath('Programs')
foreach ($dir in @($desktop, $programs)) {
  foreach ($n in @('Agent Bridge.lnk', 'Agent Bridge CLI.lnk')) {
    $p = Join-Path $dir $n
    if (Test-Path $p) { Remove-Item $p -Force }
  }
}

# 3) Remove this install's bin folder from the user PATH (CLI edition entry).
$bin = Join-Path $root 'bin'
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($userPath) {
  $parts = $userPath -split ';' | Where-Object {
    $_ -and ($_.TrimEnd('\') -ne $bin.TrimEnd('\'))
  }
  [Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')
}

# 4) Remove Windows "Apps & features" uninstall entry.
$reg = Join-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' $key
if (Test-Path $reg) { Remove-Item $reg -Recurse -Force }

Write-Host "  Removed program files, PATH entry and shortcuts."
Write-Host ""

# 5) Data folder (shared by CLI and GUI editions) is kept unless requested.
if (-not $PurgeData) {
  Write-Host "  Conversation data is kept at: $data"
  $ans = Read-Host "  Also delete the data folder? Type y to delete, Enter to keep"
  if ($ans -match '^[yY]') { $PurgeData = $true }
}

if ($PurgeData) {
  if (Test-Path $data) { Remove-Item $data -Recurse -Force }
  Write-Host "  Deleted data folder: $data"
  # Desktop app profile (Electron cache + UI settings stored in localStorage)
  $profileDir = Join-Path $env:APPDATA 'Agent Bridge'
  if (Test-Path $profileDir) { Remove-Item $profileDir -Recurse -Force -ErrorAction SilentlyContinue; Write-Host "  Deleted desktop profile: $profileDir" }
}

# 6) Remove the install folder after this process exits (cmd delayed delete).
Write-Host "  Finishing..."
$cmd = 'ping -n 2 127.0.0.1 >nul & rmdir /s /q "' + $root + '"'
Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', $cmd -WindowStyle Hidden
Write-Host "  Done. You can close this window."
Start-Sleep -Milliseconds 600
