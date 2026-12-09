# Lets your phone reach trade4free through NinjaTrader (port 47800) when Windows Firewall blocks it.
#
# Run it when the Windows question "allow NinjaTrader on the network?" could not be answered with Allow
# (for example "this setting is managed by your organization"), or was answered with Cancel.
# Windows then keeps a rule that BLOCKS NinjaTrader; this script removes that rule and adds one that allows
# only what phone access needs: incoming connections to port 47800 from your own Tailscale network.
#
#   powershell -ExecutionPolicy Bypass -File tools\allow-phone.ps1          Tailscale only (recommended)
#   powershell -ExecutionPolicy Bypass -File tools\allow-phone.ps1 -Lan     also devices on your home network
#   powershell -ExecutionPolicy Bypass -File tools\allow-phone.ps1 -Remove  take the rule away again
param([switch]$Lan, [switch]$Remove)

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    # Changing the firewall needs administrator rights: start again with them (Windows asks for permission).
    $list = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'))
    if ($Lan) { $list += '-Lan' }
    if ($Remove) { $list += '-Remove' }
    Start-Process powershell -Verb RunAs -ArgumentList $list
    exit
}

$name = 'trade4free phone access'
$exe = 'C:\Program Files\NinjaTrader 8\bin\NinjaTrader.exe'
$running = Get-Process NinjaTrader -ErrorAction SilentlyContinue | Select-Object -First 1
if ($running -and $running.Path) { $exe = $running.Path }

try {
    Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    if ($Remove) {
        Write-Host 'The trade4free phone access rule was removed.' -ForegroundColor Green
    }
    elseif (-not (Test-Path $exe)) {
        Write-Host "NinjaTrader was not found at $exe. Start NinjaTrader, then run this again." -ForegroundColor Red
    }
    else {
        # The rules Windows made when its question was not answered with Allow. A block rule always wins over an allow rule.
        $blocks = @(Get-NetFirewallApplicationFilter -Program $exe -ErrorAction SilentlyContinue | Get-NetFirewallRule |
            Where-Object { $_.Action -eq 'Block' -and $_.Direction -eq 'Inbound' })
        if ($blocks.Count) { $blocks | Remove-NetFirewallRule; Write-Host "Removed $($blocks.Count) rule(s) that blocked NinjaTrader." }
        $from = @('100.64.0.0/10')
        if ($Lan) { $from += 'LocalSubnet' }
        New-NetFirewallRule -DisplayName $name -Description 'Lets phones open trade4free through NinjaTrader. Made by tools\allow-phone.ps1.' `
            -Direction Inbound -Action Allow -Program $exe -Protocol TCP -LocalPort 47800 -RemoteAddress $from | Out-Null
        Write-Host ('Done. NinjaTrader now accepts phones on port 47800 from ' + $(if ($Lan) { 'Tailscale and your home network.' } else { 'your Tailscale network only.' })) -ForegroundColor Green
        Write-Host 'Reload trade4free on the phone.'
    }
}
catch { Write-Host ('That did not work: ' + $_.Exception.Message) -ForegroundColor Red }
Write-Host ''
Read-Host 'Press Enter to close'
