@echo off
setlocal EnableExtensions
rem Use the verified PhoneBridge custom domain for connector API calls.
set "PHONEBRIDGE_CLOUD_URL=https://phonebridge.msbundle.store"

where node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or later is required. Install Node.js from https://nodejs.org/
  start "" "https://nodejs.org/en/download"
  pause
  exit /b 1
)
where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo npm is missing. Repair your Node.js installation and try again.
  pause
  exit /b 1
)
for /f "delims=" %%N in ('where node.exe') do if not defined NODE_EXE set "NODE_EXE=%%N"
for /f "tokens=1 delims=." %%V in ('"%NODE_EXE%" -p "process.versions.node"') do set "NODE_MAJOR=%%V"

set "RUNTIME_DIR=%LOCALAPPDATA%\PhoneBridge\Agent\runtime"
if not exist "%RUNTIME_DIR%" mkdir "%RUNTIME_DIR%"
set "NODE_PATH=%RUNTIME_DIR%\node_modules"
set "PHONEBRIDGE_NAUDIO_DLL=%RUNTIME_DIR%\audio\NAudio.dll"
set "PHONEBRIDGE_AUDIO_LOOPBACK_SCRIPT=%~dp0audio-loopback.ps1"

rem npm 11 requires install scripts to be explicitly allowlisted in package.json.
> "%RUNTIME_DIR%\package.json" echo {"private":true,"allowScripts":["ffmpeg-static","@roamhq/wrtc"]}

echo.
echo PhoneBridge connector startup
echo Node.js version:
"%NODE_EXE%" --version
echo.

rem WebRTC is optional. It must never prevent pairing or file transfer from starting.
if not exist "%RUNTIME_DIR%\node_modules\ffmpeg-static\ffmpeg.exe" (
  if "%NODE_MAJOR%"=="20" (
    call npm.cmd install --prefix "%RUNTIME_DIR%" ffmpeg-static@5.3.0 @roamhq/wrtc@0.10.0 --no-save --no-audit --no-fund
  ) else if "%NODE_MAJOR%"=="22" (
    call npm.cmd install --prefix "%RUNTIME_DIR%" ffmpeg-static@5.3.0 @roamhq/wrtc@0.10.0 --no-save --no-audit --no-fund
  ) else (
    echo Installing the optional FFmpeg screen-capture runtime...
    call npm.cmd install --prefix "%RUNTIME_DIR%" ffmpeg-static@5.3.0 --no-save --no-audit --no-fund
  )
  if errorlevel 1 (
    echo WARNING: Optional media runtime installation failed. Pairing and file transfer will still start.
  )
)

if not exist "%RUNTIME_DIR%\node_modules\ffmpeg-static\ffmpeg.exe" (
  echo Retrying the optional FFmpeg installation without WebRTC...
  call npm.cmd install --prefix "%RUNTIME_DIR%" ffmpeg-static@5.3.0 --no-save --no-audit --no-fund
  if errorlevel 1 echo WARNING: FFmpeg could not be installed. Pairing and file transfer will still work.
)
if not exist "%RUNTIME_DIR%\node_modules\ffmpeg-static\ffmpeg.exe" (
  echo WARNING: FFmpeg is unavailable. Live screen capture will remain unavailable until it is installed.
)
if not exist "%RUNTIME_DIR%\node_modules\@roamhq\wrtc\lib\index.js" (
  echo NOTE: WebRTC runtime is unavailable. Pairing and file transfer do not depend on it.
  if not "%NODE_MAJOR%"=="20" if not "%NODE_MAJOR%"=="22" echo NOTE: This Node.js version is not in the verified WebRTC runtime set. Use Node.js 22 LTS for WebRTC.
)

rem Install the remote-desktop WebSocket client.
if not exist "%RUNTIME_DIR%\node_modules\ws\index.js" (
  if "%NODE_MAJOR%"=="20" (
    call npm.cmd install --prefix "%RUNTIME_DIR%" ffmpeg-static@5.3.0 ws@8.23.1 @roamhq/wrtc@0.10.0 --no-save --no-audit --no-fund
  ) else if "%NODE_MAJOR%"=="22" (
    call npm.cmd install --prefix "%RUNTIME_DIR%" ffmpeg-static@5.3.0 ws@8.23.1 @roamhq/wrtc@0.10.0 --no-save --no-audit --no-fund
  ) else (
    call npm.cmd install --prefix "%RUNTIME_DIR%" ffmpeg-static@5.3.0 ws@8.23.1 --no-save --no-audit --no-fund
  )
  if errorlevel 1 echo WARNING: Remote desktop tunnel runtime could not be installed. Pairing and file transfer will still work.
)

if not exist "%RUNTIME_DIR%\audio\NAudio.dll" (
  echo Installing optional Windows system-audio support...
  powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-AudioRuntime.ps1" -RuntimeDir "%RUNTIME_DIR%"
  if errorlevel 1 echo NOTE: System audio is unavailable. Pairing and screen video can still work.
)

echo Setting up the secure remote desktop host (first run only)...
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-RemoteDesktop.ps1"
if errorlevel 1 (
  echo WARNING: Remote desktop host setup did not complete. Pairing and file transfer will still start.
  echo You can retry by running Start-PhoneBridge.cmd again and approving the Windows permission prompt.
)

echo Starting the PhoneBridge connector...
wscript.exe //B //Nologo "%~dp0Start-PhoneBridge-Background.vbs" "%NODE_EXE%" "%~dp0cloud-worker.js"

echo Checking that the local pairing service is actually responding...
for /L %%I in (1,1,15) do (
  curl.exe --silent --fail --header "Origin: https://phonebridge.msbundle.store" http://127.0.0.1:32145/health >nul 2>nul
  if not errorlevel 1 goto :ready
  timeout /t 1 /nobreak >nul
)

echo.
echo ERROR: PhoneBridge did not start its local pairing service.
echo Check this log for the exact startup error:
echo "%LOCALAPPDATA%\PhoneBridge\Agent\connector.log"
if exist "%LOCALAPPDATA%\PhoneBridge\Agent\connector.log" type "%LOCALAPPDATA%\PhoneBridge\Agent\connector.log"
pause
exit /b 1

:ready
echo.
echo SUCCESS: PhoneBridge pairing service is running on this computer.
echo You can now return to PhoneBridge in your browser and refresh the page.
echo Keep this Windows account signed in while using PhoneBridge.
echo.
pause
exit /b 0
