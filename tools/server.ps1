# Serves the ready-built trade4free app (the "app" folder) on http://127.0.0.1:5173.
# Only this computer can reach it. Close the window to stop it.
param([int]$Port = 5173, [string]$Root = (Join-Path (Split-Path $PSScriptRoot -Parent) 'app'))

$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'
  '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.ico' = 'image/x-icon'; '.json' = 'application/json'; '.woff2' = 'font/woff2'
}
$rootFull = [IO.Path]::GetFullPath($Root).TrimEnd('\')
if (-not (Test-Path (Join-Path $rootFull 'index.html'))) { Write-Host "The app folder is missing: $rootFull"; Start-Sleep 8; exit 1 }

$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
try { $listener.Start() } catch { Write-Host "Port $Port is already in use. trade4free is probably running already."; Start-Sleep 4; exit 1 }
$Host.UI.RawUI.WindowTitle = 'trade4free server'
Write-Host "trade4free is running at http://127.0.0.1:$Port"
Write-Host 'Keep this window open (it can stay minimised). Close it to stop trade4free.'

while ($true) {
  $client = $listener.AcceptTcpClient()
  try {
    $client.ReceiveTimeout = 3000; $client.SendTimeout = 5000
    $stream = $client.GetStream()
    $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::ASCII, $false, 8192, $true)
    $line = $reader.ReadLine()
    while ($true) { $h = $reader.ReadLine(); if ($null -eq $h -or $h -eq '') { break } }
    $status = '200 OK'; $type = 'text/plain; charset=utf-8'; $body = [Text.Encoding]::UTF8.GetBytes('Not found'); $head = $false
    if ($line -match '^(GET|HEAD) (\S+)') {
      $head = $Matches[1] -eq 'HEAD'
      $path = [Uri]::UnescapeDataString(($Matches[2] -split '\?')[0])
      if ($path -eq '/') { $path = '/index.html' }
      $file = [IO.Path]::GetFullPath((Join-Path $rootFull $path.TrimStart('/')))
      if ($file.StartsWith($rootFull + '\') -and (Test-Path -LiteralPath $file -PathType Leaf)) {
        $body = [IO.File]::ReadAllBytes($file)
        $ext = [IO.Path]::GetExtension($file).ToLowerInvariant()
        if ($mime.ContainsKey($ext)) { $type = $mime[$ext] } else { $type = 'application/octet-stream' }
      } else { $status = '404 Not Found' }
    } else { $status = '400 Bad Request' }
    $header = "HTTP/1.1 $status`r`nContent-Type: $type`r`nContent-Length: $($body.Length)`r`nCache-Control: no-cache`r`nX-Content-Type-Options: nosniff`r`nConnection: close`r`n`r`n"
    $hb = [Text.Encoding]::ASCII.GetBytes($header)
    $stream.Write($hb, 0, $hb.Length)
    if (-not $head) { $stream.Write($body, 0, $body.Length) }
    $stream.Flush()
  } catch { } finally { $client.Close() }
}
