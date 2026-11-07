# Generates secrets.local.ps1 (git-ignored) with a random LiveKit API secret.
# Dot-source secrets.local.ps1 before starting LiveKit or the token server.
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
$secret = [Convert]::ToBase64String($bytes)
$out = Join-Path $PSScriptRoot 'secrets.local.ps1'
@"
`$env:LK_API_KEY = 'devkey'
`$env:LK_API_SECRET = '$secret'
`$env:LIVEKIT_KEYS = "devkey: $secret"
"@ | Set-Content $out -Encoding utf8
Write-Output "wrote $out"
