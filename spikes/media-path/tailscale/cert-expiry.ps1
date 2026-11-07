# Prints subject, issuer and expiry of the TLS certificate served at host:port.
# Usage: .\cert-expiry.ps1 -HostName <name>.<tailnet>.ts.net [-Port 443]
param(
  [Parameter(Mandatory)] [string] $HostName,
  [int] $Port = 443
)
$ErrorActionPreference = 'Stop'
$tcp = [System.Net.Sockets.TcpClient]::new($HostName, $Port)
try {
  $ssl = [System.Net.Security.SslStream]::new($tcp.GetStream(), $false)
  $ssl.AuthenticateAsClient($HostName)
  $cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($ssl.RemoteCertificate)
  [pscustomobject]@{
    Host      = "${HostName}:$Port"
    Subject   = $cert.Subject
    Issuer    = $cert.Issuer
    NotBefore = $cert.NotBefore
    NotAfter  = $cert.NotAfter
    DaysLeft  = [int]($cert.NotAfter - (Get-Date)).TotalDays
  }
} finally {
  $tcp.Dispose()
}
