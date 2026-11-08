# Manual E2E helper (plan 2, Task 10). Against a running backend:
#   - registers the first user (admin) if the database is empty, otherwise logs in;
#   - creates (or reuses) a voice channel;
#   - creates an invite and registers a second user (or logs in if it exists);
#   - prints the LiveKit URL and one voice token per user, ready to paste into a
#     LiveKit client (custom connection), plus the admin session token for ws-watch.
# Use it only against a throwaway database: the passwords are parameters.
param(
    [string]$BaseUrl = 'http://127.0.0.1:3100',
    [string]$AdminName = 'e2e-admin',
    [string]$MemberName = 'e2e-member',
    [Parameter(Mandatory = $true)][string]$Password,
    [string]$ChannelName = 'E2E voice'
)
$ErrorActionPreference = 'Stop'

function Invoke-Api([string]$Method, [string]$Path, $Body = $null, [string]$Token = $null) {
    $headers = @{}
    if ($Token) { $headers['Authorization'] = "Bearer $Token" }
    $params = @{ Method = $Method; Uri = "$BaseUrl$Path"; Headers = $headers }
    if ($null -ne $Body) {
        $params['ContentType'] = 'application/json'
        $params['Body'] = ($Body | ConvertTo-Json -Compress)
    }
    Invoke-RestMethod @params
}

function Get-Session([string]$Name, [string]$InviteCode = $null) {
    try {
        return Invoke-Api POST '/api/auth/login' @{ username = $Name; password = $Password }
    } catch {
        $status = $_.Exception.Response.StatusCode.value__
        if ($status -ne 401) { throw }
    }
    Invoke-Api POST '/api/auth/register' @{ username = $Name; password = $Password; invite_code = $InviteCode }
}

$setup = Invoke-Api GET '/api/setup'
if ($setup.needs_first_user) {
    $admin = Invoke-Api POST '/api/auth/register' @{ username = $AdminName; password = $Password; invite_code = $null }
} else {
    $admin = Get-Session $AdminName
}

$channel = @(Invoke-Api GET '/api/channels' -Token $admin.token) |
    Where-Object { $_.kind -eq 'voice' -and $_.name -eq $ChannelName } |
    Select-Object -First 1
if (-not $channel) {
    $channel = Invoke-Api POST '/api/channels' @{ kind = 'voice'; name = $ChannelName } $admin.token
}

$invite = Invoke-Api POST '/api/invites' @{ max_uses = 1 } $admin.token
$member = Get-Session $MemberName $invite.code

$adminVoice = Invoke-Api POST "/api/channels/$($channel.id)/voice-token" $null $admin.token
$memberVoice = Invoke-Api POST "/api/channels/$($channel.id)/voice-token" $null $member.token

Write-Output "channel: $($channel.id) ($($channel.name)), room: $($adminVoice.room)"
Write-Output "LiveKit URL: $($adminVoice.url)"
Write-Output ''
Write-Output "token for $AdminName (user $($admin.user.id)):"
Write-Output $adminVoice.token
Write-Output ''
Write-Output "token for $MemberName (user $($member.user.id)):"
Write-Output $memberVoice.token
Write-Output ''
Write-Output "ws-watch: cargo run --manifest-path backend/Cargo.toml --example ws-watch -- $($BaseUrl -replace '^http', 'ws')/ws $($admin.token)"
