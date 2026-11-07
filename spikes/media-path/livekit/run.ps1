# Starts the spike LiveKit server advertising the host's Tailscale IPv4 address.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\secrets.local.ps1')
$nodeIp = (tailscale ip -4 | Select-Object -First 1).Trim()
if ($nodeIp -notmatch '^100\.') { throw "Tailscale IPv4 not found (got '$nodeIp'). Is Tailscale signed in?" }
Write-Output "advertising node IP $nodeIp"
& (Join-Path $PSScriptRoot 'bin\livekit-server.exe') --config (Join-Path $PSScriptRoot 'livekit.yaml') --node-ip $nodeIp
