# TwinDesk official portable installer/launcher for Windows x64.
$ErrorActionPreference = 'Stop'
$version = '3.2.1'
$url = 'https://github.com/InukaAsith/TwinDesk/releases/download/v3.2.1/TwinDesk-Portable-3.2.1.exe'
$expected = '7073f3fe6062c4ce0f5fd24db75b5af4d76086d60ad548db74bbc19b61b3228b'
$folder = Join-Path $env:LOCALAPPDATA 'TwinDesk'
$file = Join-Path $folder "TwinDesk-Portable-$version.exe"
New-Item -ItemType Directory -Force -Path $folder | Out-Null
if (-not (Test-Path $file)) { Invoke-WebRequest -Uri $url -OutFile $file -UseBasicParsing }
$actual = (Get-FileHash -Path $file -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne $expected) { Remove-Item -Force $file; throw 'TwinDesk download failed SHA-256 verification. The file was removed.' }
Start-Process -FilePath $file
Write-Host 'TwinDesk launched. On the computer, open TwinDesk Web and enable it; on your phone, visit http://twindesk.local.'