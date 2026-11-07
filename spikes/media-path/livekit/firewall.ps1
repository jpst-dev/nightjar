# Adds inbound Windows Firewall rules for LiveKit media, scoped to the LiveKit
# executable and the Tailscale interface. Run elevated (Administrator).
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path (Join-Path $PSScriptRoot 'bin\livekit-server.exe')).Path
foreach ($r in @(
    @{ Name = 'LiveKit RTC TCP'; Protocol = 'TCP'; Port = 7881 },
    @{ Name = 'LiveKit RTC UDP'; Protocol = 'UDP'; Port = 7882 })) {
  Get-NetFirewallRule -DisplayName $r.Name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName $r.Name -Direction Inbound -Action Allow `
    -Protocol $r.Protocol -LocalPort $r.Port -Program $exe -InterfaceAlias 'Tailscale' | Out-Null
}
Get-NetFirewallRule -DisplayName 'LiveKit RTC*' | Select-Object DisplayName, Enabled, Direction, Action
