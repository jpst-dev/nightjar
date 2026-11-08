# Adds inbound Windows Firewall rules for LiveKit media, scoped to the LiveKit
# executable and the Tailscale interface, and removes any other rule for the same
# executable (e.g. the broad "allow any port, any interface" rules Windows creates
# from its "allow access" prompt on first run). Run elevated (Administrator).
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path (Join-Path $PSScriptRoot 'bin\livekit-server.exe')).Path
$ours = @('LiveKit RTC TCP', 'LiveKit RTC UDP')

Get-NetFirewallApplicationFilter |
  Where-Object { $_.Program -and ([IO.Path]::GetFullPath($_.Program) -ieq $exe) } |
  Get-NetFirewallRule |
  Where-Object { $ours -notcontains $_.DisplayName } |
  ForEach-Object { "removing: $($_.DisplayName) ($($_.Name))"; $_ | Remove-NetFirewallRule }

foreach ($r in @(
    @{ Name = 'LiveKit RTC TCP'; Protocol = 'TCP'; Port = 7881 },
    @{ Name = 'LiveKit RTC UDP'; Protocol = 'UDP'; Port = 7882 })) {
  Get-NetFirewallRule -DisplayName $r.Name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName $r.Name -Direction Inbound -Action Allow `
    -Protocol $r.Protocol -LocalPort $r.Port -Program $exe -InterfaceAlias 'Tailscale' | Out-Null
}

Get-NetFirewallApplicationFilter |
  Where-Object { $_.Program -and ([IO.Path]::GetFullPath($_.Program) -ieq $exe) } |
  Get-NetFirewallRule |
  ForEach-Object {
    [pscustomobject]@{
      Name = $_.DisplayName; Enabled = $_.Enabled; Action = $_.Action; Profile = $_.Profile
      Protocol = ($_ | Get-NetFirewallPortFilter).Protocol; Port = ($_ | Get-NetFirewallPortFilter).LocalPort
      Interface = ($_ | Get-NetFirewallInterfaceFilter).InterfaceAlias
    }
  } | Format-Table -AutoSize
