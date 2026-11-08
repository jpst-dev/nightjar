# Task 3 checks from a friend's machine (no Node needed). Throwaway spike script.
# Usage: powershell -ExecutionPolicy Bypass -File friend-check.ps1 [-HostName host.tailnet.ts.net]
param([string] $HostName = 'host.tailnet.ts.net')

"health : " + (curl.exe -s --max-time 5 "https://$HostName/health")
"livekit: " + (curl.exe -s --max-time 5 "https://${HostName}:8443")

$ws = [System.Net.WebSockets.ClientWebSocket]::new()
$cts = [Threading.CancellationTokenSource]::new(3000)
try {
  $ws.ConnectAsync([uri]"wss://$HostName/ws", $cts.Token).Wait()
  $payload = "ping-$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())"
  $out = [ArraySegment[byte]]::new([Text.Encoding]::UTF8.GetBytes($payload))
  $ws.SendAsync($out, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $cts.Token).Wait()
  $buf = [byte[]]::new(1024)
  $res = $ws.ReceiveAsync([ArraySegment[byte]]::new($buf), $cts.Token).Result
  $echo = [Text.Encoding]::UTF8.GetString($buf, 0, $res.Count)
  if ($echo -eq $payload) { "ws     : echo ok ($payload)" } else { "ws     : unexpected echo '$echo'" }
} catch {
  "ws     : FAILED $($_.Exception.GetBaseException().Message)"
} finally { $ws.Dispose() }

"path   : " + ((tailscale ping -c 1 jpst 2>&1) -join ' ')
