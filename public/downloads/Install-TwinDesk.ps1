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
# Ask before enabling logon startup; the default is a one-time launch.
$startup = Read-Host 'Start TwinDesk automatically whenever you sign in to Windows? (y/N)'
if ($startup -match '^(y|yes)$') {
  $taskName = 'TwinDesk'
  $action = New-ScheduledTaskAction -Execute $file
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name)
  $principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Description 'Start the verified TwinDesk app when this Windows user signs in.' -Force | Out-Null
  Write-Host 'Automatic startup enabled for this Windows account.'
}
Start-Process -FilePath $file
Write-Host 'TwinDesk launched. Open TwinDesk Web on the computer, enable it, then use Safari on the same Wi-Fi and visit http://twindesk.local.'
