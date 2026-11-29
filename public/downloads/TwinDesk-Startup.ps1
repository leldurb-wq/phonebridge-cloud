param(
  [ValidateSet('Status','Enable','Disable')]
  [string]$Action = 'Status'
)
$ErrorActionPreference = 'Stop'
$taskName = 'TwinDesk'
$folder = Join-Path $env:LOCALAPPDATA 'TwinDesk'
$file = Join-Path $folder 'TwinDesk-Portable-3.2.1.exe'
$expected = '7073f3fe6062c4ce0f5fd24db75b5af4d76086d60ad548db74bbc19b61b3228b'
switch ($Action) {
  'Status' {
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if ($task) {
      $info = Get-ScheduledTaskInfo -TaskName $taskName
      Write-Host "TwinDesk startup task: $($task.State)"
      Write-Host "Last run: $($info.LastRunTime)"
      Write-Host "Executable: $($task.Actions.Execute)"
    } else { Write-Host 'TwinDesk automatic startup is not enabled.' }
  }
  'Enable' {
    if (-not (Test-Path $file)) { throw "TwinDesk is not installed at $file. Run Install-TwinDesk.cmd first." }
    $actual = (Get-FileHash -Path $file -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $expected) { throw 'TwinDesk SHA-256 verification failed; startup was not changed.' }
    $who = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $action = New-ScheduledTaskAction -Execute $file
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $who
    $principal = New-ScheduledTaskPrincipal -UserId $who -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Description 'Start verified TwinDesk Portable for this Windows user at sign-in.' -Force | Out-Null
    Write-Host 'TwinDesk will start automatically when this Windows account signs in.'
  }
  'Disable' {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host 'TwinDesk automatic startup is disabled. The app and your paired devices are unchanged.'
  }
}
