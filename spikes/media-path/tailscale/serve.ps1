# Exposes the spike services over HTTPS on this machine's MagicDNS name.
#   443  -> token/WS server  http://127.0.0.1:3000
#   8443 -> LiveKit          http://127.0.0.1:7880
# --bg keeps the configuration across reboots and `tailscale up/down`.
$ErrorActionPreference = 'Stop'
tailscale serve --bg --https=443 http://127.0.0.1:3000
tailscale serve --bg --https=8443 http://127.0.0.1:7880
tailscale serve status
