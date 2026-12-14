# Stuurt een TPCL-bestand naar de Toshiba B-472 over COM, met de .NET-seriële poort
# van Windows (geen extra installatie). Zelfde aanpak als de oude Python-versie:
# blokken van 512 bytes, pauzeren bij XOFF (0x13) tot XON (0x11).
param(
  [Parameter(Mandatory = $true)][string]$Com,
  [Parameter(Mandatory = $true)][string]$Bestand,
  [int]$Baud = 19200
)
$ErrorActionPreference = 'Stop'

$data = [System.IO.File]::ReadAllBytes($Bestand)
$p = New-Object System.IO.Ports.SerialPort $Com, $Baud, ([System.IO.Ports.Parity]::None), 8, ([System.IO.Ports.StopBits]::One)
$p.Handshake = [System.IO.Ports.Handshake]::None
$p.DtrEnable = $true
$p.RtsEnable = $true
$p.WriteTimeout = 120000
$p.ReadTimeout = 50
$p.WriteBufferSize = 65536

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$p.Open()
try {
  Start-Sleep -Milliseconds 150
  $p.DiscardInBuffer()
  $i = 0
  $gepauzeerd = $false
  $pauzeSinds = $null
  while ($i -lt $data.Length) {
    while ($p.BytesToRead -gt 0) {
      $c = $p.ReadByte()
      if ($c -eq 0x13) { $gepauzeerd = $true; $pauzeSinds = [DateTime]::Now }
      elseif ($c -eq 0x11) { $gepauzeerd = $false }
    }
    if ($gepauzeerd) {
      if (([DateTime]::Now - $pauzeSinds).TotalSeconds -gt 60) {
        throw "Printer gaf 60 s geen XON (staat de printer in fout?)"
      }
      Start-Sleep -Milliseconds 20
      continue
    }
    $n = [Math]::Min(512, $data.Length - $i)
    $p.Write($data, $i, $n)
    $i += $n
  }
  while ($p.BytesToWrite -gt 0) { Start-Sleep -Milliseconds 20 }
  Start-Sleep -Milliseconds 300
} finally {
  $p.Close()
}
Write-Output ("ok bytes={0} ms={1}" -f $data.Length, $sw.ElapsedMilliseconds)
