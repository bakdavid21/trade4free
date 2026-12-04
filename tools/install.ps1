# One-time setup: puts the bridge add-on into NinjaTrader and a shortcut on the desktop.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Write-Host ''
Write-Host 'trade4free setup' -ForegroundColor Yellow
Write-Host '----------------'

# 1. bridge add-on
$docs = [Environment]::GetFolderPath('MyDocuments')
$custom = Join-Path $docs 'NinjaTrader 8\bin\Custom'
$bridgeOk = $false
if (Test-Path $custom) {
  $addons = Join-Path $custom 'AddOns'
  if (-not (Test-Path $addons)) { New-Item -ItemType Directory -Path $addons | Out-Null }
  Copy-Item (Join-Path $root 'bridge\Trade4FreeBridge.cs') $addons -Force
  $bridgeOk = $true
  Write-Host "[OK] Bridge add-on copied to: $addons" -ForegroundColor Green
} else {
  Write-Host '[!!] NinjaTrader 8 was not found in your Documents folder.' -ForegroundColor Red
  Write-Host '     Install NinjaTrader 8, start it once, then run this setup again.'
  Write-Host '     (trade4free still works without it, on simulated demo prices.)'
}

# 2. desktop shortcut
try {
  $desktop = [Environment]::GetFolderPath('Desktop')
  $shell = New-Object -ComObject WScript.Shell
  $lnk = $shell.CreateShortcut((Join-Path $desktop 'trade4free.lnk'))
  $lnk.TargetPath = Join-Path $root 'Start trade4free.cmd'
  $lnk.WorkingDirectory = $root
  $lnk.WindowStyle = 7
  $lnk.Description = 'Start NinjaTrader and the trade4free charts'
  $lnk.Save()
  Write-Host '[OK] Shortcut "trade4free" created on your desktop.' -ForegroundColor Green
} catch { Write-Host "[!!] Could not create the desktop shortcut: $($_.Exception.Message)" -ForegroundColor Red }

Write-Host ''
if ($bridgeOk) {
  Write-Host 'One step is left, inside NinjaTrader (only needed once, and again after an update):' -ForegroundColor Yellow
  Write-Host '  1. Start NinjaTrader and log in.'
  Write-Host '  2. In the Control Center choose  New  >  NinjaScript Editor.'
  Write-Host '  3. Click inside the editor window and press F5. Wait for the sound.'
  Write-Host ''
}
Write-Host 'After that, start trade4free with the desktop shortcut.'
Write-Host ''
