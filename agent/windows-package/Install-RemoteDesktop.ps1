param([string]$AgentUserSid, [string]$AgentDir)

# PhoneBridge Remote Desktop host bootstrap.
# Downloads the official UltraVNC installer at first run; PhoneBridge does not redistribute its binaries.
$ErrorActionPreference = 'Stop'
$Version = '1.8.3.2'
$DownloadUrl = 'https://uvnc.eu/download/1800/UltraVNC_1832_x64_Setup.exe'
$ExpectedSha256 = 'ae1bb545c59e082620997d98589e3aef871e71494cb100144c95608c8323b4f7'
$InstallDir = Join-Path $env:ProgramFiles 'uvnc bvba\UltraVNC'
$ConfigDir = Join-Path $env:ProgramData 'UltraVNC'
$ConfigPath = Join-Path $ConfigDir 'ultravnc.ini'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $AgentUserSid) { $AgentUserSid = $identity.User.Value }
if (-not $AgentDir) { $AgentDir = Join-Path $env:LOCALAPPDATA 'PhoneBridge\Agent' }
$PasswordPath = Join-Path $AgentDir 'remote-desktop-password.dpapi'
Add-Type -AssemblyName System.Security
$passwordFileValid = $false
if (Test-Path -LiteralPath $PasswordPath -PathType Leaf) {
  try {
    $protected = [Convert]::FromBase64String((Get-Content -Raw -LiteralPath $PasswordPath).Trim())
    $null = [Security.Cryptography.ProtectedData]::Unprotect($protected, $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
    $passwordFileValid = $true
  } catch {
    Remove-Item -LiteralPath $PasswordPath -Force -ErrorAction SilentlyContinue
  }
}

$existingServer = Join-Path $InstallDir 'winvnc.exe'
if ((Test-Path -LiteralPath $existingServer -PathType Leaf) -and
    $passwordFileValid -and
    (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
  $existingListeners = @(Get-NetTCPConnection -State Listen -LocalPort 5900 -ErrorAction SilentlyContinue)
  if (@($existingListeners | Where-Object { $_.LocalAddress -eq '127.0.0.1' }).Count -gt 0 -and @($existingListeners | Where-Object { $_.LocalAddress -notin @('127.0.0.1','::1') }).Count -eq 0) {
    Write-Output 'PhoneBridge remote desktop host is already ready.'
    exit 0
  }
}
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  $args = @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + $PSCommandPath + '"'),'-AgentUserSid',$AgentUserSid,'-AgentDir',('"' + $AgentDir + '"'))
  $p = Start-Process powershell.exe -Verb RunAs -ArgumentList $args -Wait -PassThru
  exit $p.ExitCode
}
try {
  New-Item -ItemType Directory -Force -Path $AgentDir,$ConfigDir | Out-Null
  $server = Join-Path $InstallDir 'winvnc.exe'
  $setpasswd = Join-Path $InstallDir 'setpasswd.exe'
  if (-not (Test-Path -LiteralPath $server -PathType Leaf)) {
    $installer = Join-Path $env:TEMP "PhoneBridge-UltraVNC-$Version-x64.exe"
    Invoke-WebRequest -Uri $DownloadUrl -OutFile $installer -UseBasicParsing
    $actual = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $ExpectedSha256) { throw "UltraVNC installer checksum mismatch. Expected $ExpectedSha256, got $actual." }
    $signature = Get-AuthenticodeSignature -FilePath $installer
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'uvnc') {
      throw 'The UltraVNC installer signature could not be verified as the publisher signature.'
    }
    $install = Start-Process -FilePath $installer -ArgumentList @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-','/COMPONENTS=UltraVNC_Server','/TASKS=installservice,startservice') -Wait -PassThru
    if ($install.ExitCode -ne 0) { throw "UltraVNC setup failed with exit code $($install.ExitCode)." }
    Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
  }
  if (-not (Test-Path -LiteralPath $server -PathType Leaf) -or -not (Test-Path -LiteralPath $setpasswd -PathType Leaf)) {
    throw "UltraVNC server tools were not found in $InstallDir."
  }
  if (-not $passwordFileValid) {
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = New-Object byte[] 8
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    $passwordChars = foreach ($b in $bytes) { $alphabet[[int]($b % $alphabet.Length)] }
    $password = -join $passwordChars
    $plainBytes = [Text.Encoding]::UTF8.GetBytes($password)
    $protectedBytes = [Security.Cryptography.ProtectedData]::Protect($plainBytes, $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
    [Convert]::ToBase64String($protectedBytes) | Set-Content -LiteralPath $PasswordPath -Encoding ASCII
    [Array]::Clear($plainBytes, 0, $plainBytes.Length)
    & icacls.exe $PasswordPath '/inheritance:r' '/grant:r' ('*' + $AgentUserSid + ':F') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not restrict access to the local remote-desktop credential.' }
    $set = Start-Process -FilePath $setpasswd -ArgumentList @($password) -Wait -PassThru -WindowStyle Hidden
    if ($set.ExitCode -ne 0) {
      Remove-Item -LiteralPath $PasswordPath -Force -ErrorAction SilentlyContinue
      throw 'UltraVNC could not configure the generated remote-desktop password.'
    }
    $password = $null
    $passwordChars = $null
  }
  if (-not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) { throw "UltraVNC configuration was not created at $ConfigPath." }
  $ini = Get-Content -LiteralPath $ConfigPath -Raw
  function Set-IniAdminValue([string]$Text,[string]$Key,[string]$Value) {
    $section = [regex]::Match($Text,'(?ims)^\[admin\]\s*(?<body>.*?)(?=^\[|\z)')
    if (-not $section.Success) { throw 'UltraVNC admin configuration section is missing.' }
    $body = $section.Groups['body'].Value
    $pattern = '(?im)^' + [regex]::Escape($Key) + '\s*=.*$'
    if ([regex]::IsMatch($body,$pattern)) { $body = [regex]::Replace($body,$pattern,("$Key=$Value")) }
    else { $body = $body.TrimEnd() + [Environment]::NewLine + "$Key=$Value" + [Environment]::NewLine }
    return $Text.Substring(0,$section.Groups['body'].Index) + $body + $Text.Substring($section.Groups['body'].Index + $section.Groups['body'].Length)
  }
  $settings = @{
    LoopbackOnly='1'; AllowLoopback='1'; SocketConnect='1'; HTTPConnect='0'; HTTPPortNumber='0';
    AuthRequired='1'; UseDSMPlugin='0'; FileTransferEnabled='0'; MaxViewers='1';
    AllowShutdown='0'; AllowProperties='0'; AllowEditClients='0'; PortNumber='5900'
  }
  foreach ($entry in $settings.GetEnumerator()) { $ini = Set-IniAdminValue $ini $entry.Key $entry.Value }
  Set-Content -LiteralPath $ConfigPath -Value $ini -Encoding ASCII
  Get-NetFirewallRule -DisplayName 'UltraVNC Server TCP','UltraVNC Server UDP' -ErrorAction SilentlyContinue |
    Remove-NetFirewallRule -ErrorAction SilentlyContinue
  $service = Get-Service -Name 'uvnc_service' -ErrorAction SilentlyContinue
  if (-not $service) { throw 'UltraVNC service was not installed.' }
  if ($service.Status -ne 'Stopped') { Stop-Service -Name 'uvnc_service' -Force }
  Start-Service -Name 'uvnc_service'
  Start-Sleep -Seconds 2
  $listeners = @(Get-NetTCPConnection -State Listen -LocalPort 5900 -ErrorAction SilentlyContinue)
  if (@($listeners | Where-Object { $_.LocalAddress -eq '127.0.0.1' }).Count -eq 0 -or @($listeners | Where-Object { $_.LocalAddress -notin @('127.0.0.1','::1') }).Count -gt 0) {
    Stop-Service -Name 'uvnc_service' -Force -ErrorAction SilentlyContinue
    throw 'Security check failed: UltraVNC is not listening exclusively on loopback. The service was stopped.'
  }
  Write-Output 'PhoneBridge remote desktop host is installed and restricted to localhost.'
  exit 0
} catch {
  Write-Error $_
  exit 1
}