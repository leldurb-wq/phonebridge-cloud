'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { execFileSync, spawn } = require('node:child_process');
const { normalizeCredentials, readCredentials, writeCredentials, uuidPattern, tokenPattern } = require('./credential-store');
const { runReconnectLoop } = require('./reconnect-loop');
const { createLocalPairingBridge } = require('./local-pairing-bridge');
const { receiveTransfer } = require('./file-transfer');
const { startRemoteDesktopClient } = require('./remote-desktop-client');
// Screen capture and WebRTC are optional. Load them only when their features are used.

const cloudUrl = process.env.PHONEBRIDGE_CLOUD_URL || '';
let parsedCloudUrl;
try { parsedCloudUrl=new URL(cloudUrl); } catch (_) {}
if (!parsedCloudUrl || parsedCloudUrl.protocol!=='https:' || !parsedCloudUrl.hostname ||
    parsedCloudUrl.username || parsedCloudUrl.password || parsedCloudUrl.pathname!=='/' ||
    parsedCloudUrl.search || parsedCloudUrl.hash || parsedCloudUrl.origin!==cloudUrl.replace(/\/$/,'')) {
  console.error('PHONEBRIDGE_CLOUD_URL must be an HTTPS origin, for example https://phone-bridge.onrender.com');
  process.exit(1);
}
const credentialDir = process.env.PHONEBRIDGE_AGENT_CONFIG_DIR ||
  path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.phonebridge'), 'PhoneBridge', 'Agent');
const credentialPath = path.join(credentialDir, 'cloud-device.json');
const logPath = path.join(credentialDir, 'connector.log');
const remoteDesktopPasswordPath = path.join(credentialDir, 'remote-desktop-password.dpapi');
function getRemoteDesktopPassword() {
  if (process.platform !== 'win32' || !fs.existsSync(remoteDesktopPasswordPath)) return '';
  const script = 'Add-Type -AssemblyName System.Security; $protected=[Convert]::FromBase64String((Get-Content -Raw -LiteralPath $args[0]).Trim()); $plain=[Security.Cryptography.ProtectedData]::Unprotect($protected,$null,[Security.Cryptography.DataProtectionScope]::LocalMachine); [Text.Encoding]::UTF8.GetString($plain)';
  const value = execFileSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command',script,remoteDesktopPasswordPath], { encoding:'utf8', windowsHide:true, stdio:'pipe', timeout:8000 }).trim();
  return /^[A-Za-z0-9]{8}$/.test(value) ? value : '';
}
fs.mkdirSync(credentialDir,{recursive:true});
if (fs.lstatSync(credentialDir).isSymbolicLink()) throw new Error('Agent credential directory must not be a symbolic link.');
function reportAgentEvent(event,error){
  try{
    if(fs.existsSync(logPath)&&fs.statSync(logPath).size>512*1024){
      try{fs.renameSync(logPath,logPath+'.1')}catch{}
    }
    const detail=String(error?.message||error||'').slice(0,300);
    fs.appendFileSync(logPath,new Date().toISOString()+' '+String(event).slice(0,40)+(detail?': '+detail:'')+String.fromCharCode(10),{mode:0o600});
  }catch{}
}
function resolveDocumentsDirectory(){
  try{
    const value=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','[Environment]::GetFolderPath([Environment+SpecialFolder]::MyDocuments)'],{encoding:'utf8',windowsHide:true,stdio:'pipe'}).trim();
    if(value&&path.isAbsolute(value))return path.resolve(value);
  }catch(_){}
  return path.join(os.homedir(),'Documents');
}

const MAX_CLOUD_RESPONSE_BYTES = 1024 * 1024;
const cloudHttpsAgent = new https.Agent({keepAlive:true,maxSockets:6,maxFreeSockets:3,timeout:60000});

function secureCredentialPath(target, isDirectory) {
  if (process.platform === 'win32') {
    const identity = execFileSync('whoami.exe',['/user','/fo','csv','/nh'],{encoding:'utf8',windowsHide:true});
    const sid = identity.match(/"[^"]+","(S-\d+(?:-\d+)+)"/)?.[1];
    if (!sid) throw new Error('Could not determine the current Windows user SID to secure agent credentials.');
    const grant = '*'+sid+':'+(isDirectory?'(OI)(CI)F':'F');
    execFileSync('icacls.exe',[target,'/inheritance:r','/grant:r',grant],{encoding:'utf8',windowsHide:true,stdio:'pipe'});
  } else {
    fs.chmodSync(target,isDirectory?0o700:0o600);
  }
}

secureCredentialPath(credentialDir,true);

function getComputerInfo(){
  // Query each hardware source independently: one missing WMI class must not erase every other specification.
  const script = String.raw`$ErrorActionPreference='Continue'
function Get-SafeCim($className,$namespace='root/cimv2') { try { Get-CimInstance -Namespace $namespace -ClassName $className -ErrorAction Stop | Select-Object -First 1 } catch { $null } }
$cs=Get-SafeCim 'Win32_ComputerSystem'
$cpu=Get-SafeCim 'Win32_Processor'
$osInfo=Get-SafeCim 'Win32_OperatingSystem'
$gpu=Get-SafeCim 'Win32_VideoController'
$bat=Get-SafeCim 'Win32_Battery'
$brightness=Get-SafeCim 'WmiMonitorBrightness' 'root/WMI'
$wifi=Get-NetAdapter -Name 'Wi-Fi' -ErrorAction SilentlyContinue
$bt=Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue|Where-Object {$_.InstanceId -like 'USB\VID_0A5C&PID_21E6*'}|Select-Object -First 1
[pscustomobject]@{
 model=if($cs){([string]$cs.Manufacturer+' '+[string]$cs.Model).Trim()}else{$null}
 os=if($osInfo){[string]$osInfo.Caption}else{'Windows'}
 osVersion=if($osInfo){[string]$osInfo.Version}else{$null}
 processor=if($cpu){[string]$cpu.Name}else{$null}
 ramGb=if($cs){[math]::Round([double]$cs.TotalPhysicalMemory/1GB,1)}else{$null}
 graphics=if($gpu){[string]$gpu.Name}else{$null}
 batteryPercent=if($bat -and $null -ne $bat.EstimatedChargeRemaining){[int]$bat.EstimatedChargeRemaining}else{$null}
 batteryStatus=if($bat -and $null -ne $bat.BatteryStatus){[int]$bat.BatteryStatus}else{$null}
 brightness=if($brightness -and $null -ne $brightness.CurrentBrightness){[int]$brightness.CurrentBrightness}else{$null}
 wifiStatus=if($wifi){[string]$wifi.Status}else{'Unavailable'}
 wifiEnabled=if($wifi){[bool]($wifi.AdminStatus -eq 'Up')}else{$false}
 bluetoothAdapter=if($bt){[string]$bt.Status}else{'Unavailable'}
}|ConvertTo-Json -Compress`;
  try {
    const raw=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:20000});
    const info=JSON.parse(raw);
    return {
      model:String(info.model||'').slice(0,120),
      os:String(info.os||'Windows').slice(0,100),
      osVersion:String(info.osVersion||'').slice(0,40),
      processor:String(info.processor||'').slice(0,140),
      ramGb:info.ramGb!==null&&info.ramGb!==undefined&&Number.isFinite(Number(info.ramGb))?Number(info.ramGb):null,
      graphics:String(info.graphics||'').slice(0,140),
      batteryPercent:info.batteryPercent!==null&&info.batteryPercent!==undefined&&Number.isFinite(Number(info.batteryPercent))?Number(info.batteryPercent):null,
      batteryStatus:info.batteryStatus!==null&&info.batteryStatus!==undefined&&Number.isFinite(Number(info.batteryStatus))?Number(info.batteryStatus):null,
      brightness:info.brightness!==null&&info.brightness!==undefined&&Number.isFinite(Number(info.brightness))?Number(info.brightness):null,
      volume:(()=>{try{return getWindowsVolume()}catch{return null}})(),
      wifiStatus:String(info.wifiStatus||'Unavailable'),
      wifiEnabled:info.wifiEnabled===true,
      bluetoothAdapter:String(info.bluetoothAdapter||'Unavailable')
    };
  } catch(error) {
    reportAgentEvent('device-info-error',error);
    return {os:'Windows'};
  }
}

const AUDIO_VOLUME_PS = String.raw`$ErrorActionPreference='Stop'
$src=@'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class PBMMDeviceEnumerator {}
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface PBIMMDeviceEnumerator {
 [PreserveSig] int EnumAudioEndpoints(int dataFlow,int stateMask,IntPtr devices);
 [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow,int role,out PBIMMDevice device);
 [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id,out PBIMMDevice device);
 [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr client);
 [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr client);
}
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface PBIMMDevice {
 [PreserveSig] int Activate(ref Guid iid,int clsCtx,IntPtr activationParams,[MarshalAs(UnmanagedType.Interface)] out PBIAudioEndpointVolume endpoint);
 [PreserveSig] int OpenPropertyStore(int access,IntPtr properties);
 [PreserveSig] int GetId(out IntPtr id);
 [PreserveSig] int GetState(out int state);
}
[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface PBIAudioEndpointVolume {
 [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
 [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
 [PreserveSig] int GetChannelCount(out uint count);
 [PreserveSig] int SetMasterVolumeLevel(float level,Guid context);
 [PreserveSig] int SetMasterVolumeLevelScalar(float level,Guid context);
 [PreserveSig] int GetMasterVolumeLevel(out float level);
 [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
 [PreserveSig] int SetChannelVolumeLevel(uint channel,float level,Guid context);
 [PreserveSig] int SetChannelVolumeLevelScalar(uint channel,float level,Guid context);
 [PreserveSig] int GetChannelVolumeLevel(uint channel,out float level);
 [PreserveSig] int GetChannelVolumeLevelScalar(uint channel,out float level);
 [PreserveSig] int SetMute(bool mute,Guid context);
 [PreserveSig] int GetMute(out bool mute);
 [PreserveSig] int GetVolumeStepInfo(out uint step,out uint stepCount);
 [PreserveSig] int VolumeStepUp(Guid context);
 [PreserveSig] int VolumeStepDown(Guid context);
 [PreserveSig] int QueryHardwareSupport(out uint mask);
 [PreserveSig] int GetVolumeRange(out float min,out float max,out float increment);
}
public static class PBSystemVolume {
 static PBIAudioEndpointVolume Endpoint() {
  var enumerator=(PBIMMDeviceEnumerator)(new PBMMDeviceEnumerator());
  PBIMMDevice device; Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0,1,out device));
  Guid iid=typeof(PBIAudioEndpointVolume).GUID; PBIAudioEndpointVolume endpoint;
  Marshal.ThrowExceptionForHR(device.Activate(ref iid,23,IntPtr.Zero,out endpoint));
  return endpoint;
 }
 public static int Get() { var e=Endpoint(); float v; Marshal.ThrowExceptionForHR(e.GetMasterVolumeLevelScalar(out v)); return (int)Math.Round(v*100); }
 public static int Set(int value) { var e=Endpoint(); Marshal.ThrowExceptionForHR(e.SetMasterVolumeLevelScalar(Math.Max(0,Math.Min(100,value))/100f,Guid.Empty)); return Get(); }
}
'@
if (-not ('PBSystemVolume' -as [type])) { Add-Type -TypeDefinition $src }
`
function getWindowsVolume(){
  const script=AUDIO_VOLUME_PS+";[PBSystemVolume]::Get()";
  const raw=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:10000});
  const value=Number(String(raw).trim());if(!Number.isFinite(value))throw new Error('Windows did not return the current volume.');return Math.max(0,Math.min(100,Math.round(value)));
}
function setWindowsVolume(value){
  const target=Math.max(0,Math.min(100,Math.round(Number(value))));
  if(!Number.isFinite(target))throw new Error('Choose a volume between 0 and 100.');
  const script=AUDIO_VOLUME_PS+";[PBSystemVolume]::Set("+target+")";
  const raw=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:10000});
  const actual=Number(String(raw).trim());if(!Number.isFinite(actual))throw new Error('Windows did not confirm the volume change.');return Math.max(0,Math.min(100,Math.round(actual)));
}

function runDeviceCommand(command){
  const action=command?.action,payload=command?.payload||{};
  if(action==='set_brightness'){
    const value=Math.max(0,Math.min(100,Math.round(Number(payload.value))));
    if(!Number.isFinite(value))throw new Error('Choose a brightness between 0 and 100.');
    const script="$ErrorActionPreference='Stop';$methods=Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop|Select-Object -First 1;if(-not $methods){throw 'This display does not expose software brightness controls.'};Invoke-CimMethod -InputObject $methods -MethodName WmiSetBrightness -Arguments @{Timeout=1;Brightness="+value+"}|Out-Null;[pscustomobject]@{brightness="+value+"}|ConvertTo-Json -Compress";
    const raw=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:12000});
    return JSON.parse(raw);
  }
  if(action==='volume_adjust'){
    const actual=setWindowsVolume(payload.value);
    return{action,volume:actual};
  }
  if(['volume_up','volume_down','volume_mute'].includes(action)){
    const keys={volume_up:0xAF,volume_down:0xAE,volume_mute:0xAD},key=keys[action];
    const script="Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class PBVolumeKeys{[DllImport(\"user32.dll\")]public static extern void keybd_event(byte bVk,byte bScan,uint dwFlags,UIntPtr dwExtraInfo);}' -ErrorAction SilentlyContinue;[PBVolumeKeys]::keybd_event("+key+",0,0,[UIntPtr]::Zero);[PBVolumeKeys]::keybd_event("+key+",0,2,[UIntPtr]::Zero)";
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:8000});
    return{action};
  }
  if(action==='open_settings'){
    const pages={display:'ms-settings:display',sound:'ms-settings:sound',network:'ms-settings:network-status',bluetooth:'ms-settings:bluetooth',battery:'ms-settings:batterysaver',windows_update:'ms-settings:windowsupdate'};
    const target=pages[String(payload.page||'')];if(!target)throw new Error('That Windows settings page is not available.');
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"Start-Process '"+target+"'"],{encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:8000});
    return{opened:payload.page};
  }
  if(action==='wake_display'){
    const script='Add-Type -TypeDefinition \'using System; using System.Runtime.InteropServices; public static class PhoneBridgeWake { [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo); }\'; [PhoneBridgeWake]::keybd_event(0x10,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 80; [PhoneBridgeWake]::keybd_event(0x10,0,2,[UIntPtr]::Zero)';
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:8000});
    return{action,displayWakeRequested:true};
  }
  if(action==='lock'){
    const script='Add-Type -TypeDefinition \'using System; using System.Runtime.InteropServices; public static class PhoneBridgeLock { [DllImport("user32.dll", SetLastError=true)] public static extern bool LockWorkStation(); }\'; if(-not [PhoneBridgeLock]::LockWorkStation()){throw "Windows rejected the lock request."}';
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:8000});
    return{action,locked:true};
  }
  if(['sleep','restart','shutdown'].includes(action)){
    if(action==='sleep'){
      // Launch sleep detached so the connector can report success before Windows suspends.
      const child=spawn('rundll32.exe',['powrprof.dll,SetSuspendState','0,0,0'],{detached:true,stdio:'ignore',windowsHide:true});
      child.once('error',error=>reportAgentEvent('power-command-error',error));
      child.unref();
    }else{
      // Do not pass a /c comment: Windows cmd quoting caused the previous failure.
      const args=action==='restart'?['/r','/t','5']:['/s','/t','5'];
      execFileSync('shutdown.exe',args,{encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:8000});
    }
    return{action,scheduled:true};
  }
  if(action==='refresh_info')return getComputerInfo();
  throw new Error('This PhoneBridge control is not supported by the computer agent.');
}
function postJson(urlPath, body, token) {
  return new Promise((resolve,reject)=>{
    const url = new URL(urlPath, cloudUrl);
    if (url.protocol !== 'https:') return reject(new Error('Only HTTPS cloud endpoints are allowed.'));
    const payload = JSON.stringify(body);
    const req = https.request(url,{method:'POST',agent:cloudHttpsAgent,headers:{
      'content-type':'application/json',
      'content-length':Buffer.byteLength(payload),
      ...(token ? {authorization:'Bearer '+token} : {})
    }},res=>{
      const length = Number(res.headers['content-length']);
      if (Number.isFinite(length) && length > MAX_CLOUD_RESPONSE_BYTES) {
        res.destroy();
        req.destroy(new Error('Cloud response exceeds the 1 MB limit.'));
        return;
      }
      const chunks=[];
      let bytes=0;
      res.on('data',chunk=>{
        bytes+=chunk.length;
        if (bytes>MAX_CLOUD_RESPONSE_BYTES) {
          chunks.length=0;
          res.destroy();
          req.destroy(new Error('Cloud response exceeds the 1 MB limit.'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end',()=>{
        const data=Buffer.concat(chunks).toString('utf8');
        let parsed;
        try { parsed=JSON.parse(data); } catch (_) { parsed={ok:false,error:'Invalid response from cloud server.'}; }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const error=new Error(parsed.error||'Cloud request failed.');
          error.statusCode=res.statusCode;
          return reject(error);
        }
        resolve(parsed);
      });
    });
    req.setTimeout(30000,()=>req.destroy(new Error('Cloud request timed out.')));
    req.on('error',reject);
    req.end(payload);
  });
}

function getBinary(urlPath,token){
  return new Promise((resolve,reject)=>{
    const url=new URL(urlPath,cloudUrl);
    if(url.protocol!=='https:')return reject(new Error('Only HTTPS cloud endpoints are allowed.'));
    const req=https.get(url,{agent:cloudHttpsAgent,headers:{authorization:'Bearer '+token}},res=>{
      if(res.statusCode<200||res.statusCode>=300){
        const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{let data={};try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{}const error=new Error(data.error||'Could not download a transfer chunk.');error.statusCode=res.statusCode;reject(error)});return;
      }
      const length=Number(res.headers['content-length']);
      if(Number.isFinite(length)&&length>8*1024*1024){res.destroy();return reject(new Error('Transfer chunk exceeds the 8 MB limit.'));}
      const chunks=[];let bytes=0;
      res.on('data',chunk=>{bytes+=chunk.length;if(bytes>8*1024*1024){chunks.length=0;res.destroy();req.destroy(new Error('Transfer chunk exceeds the 8 MB limit.'));return;}chunks.push(chunk);});
      res.on('end',()=>resolve(Buffer.concat(chunks,bytes)));
    });
    req.setTimeout(60000,()=>req.destroy(new Error('Transfer chunk request timed out.')));
    req.on('error',reject);
  });
}

let nextPairingCredentials=null;
let pairingWaiter=null;
let activeCredentials=null;
function publishPairingCredentials(value){
  if(pairingWaiter){const resolve=pairingWaiter;pairingWaiter=null;resolve(value);}
  else nextPairingCredentials=value;
}
function waitForPairingCredentials(){
  if(nextPairingCredentials){const value=nextPairingCredentials;nextPairingCredentials=null;return Promise.resolve(value);}
  return new Promise(resolve=>{pairingWaiter=resolve;});
}
async function redeemApprovedCode(code,previous){
  const installationId=previous?.installationId||crypto.randomUUID();
  const result=await postJson('/api/agent/enroll',{enrollmentCode:code,previousDeviceId:previous?.deviceId||null,previousAgentToken:previous?.agentToken||null,deviceName:os.hostname().trim().slice(0,80)||'Windows computer',deviceInfo:getComputerInfo()});
  const nextToken=result?.reusedCredential===true&&previous?.deviceId===result.deviceId&&tokenPattern.test(previous?.agentToken||'')?previous.agentToken:result?.agentToken;
  if(!result?.ok||!uuidPattern.test(result.deviceId||'')||!tokenPattern.test(nextToken||'')||typeof result.deviceName!=='string'||!result.deviceName.trim()||result.deviceName.length>80)throw new Error('PhoneBridge returned invalid device credentials.');
  const value=normalizeCredentials({deviceId:result.deviceId,deviceName:result.deviceName,agentToken:nextToken,installationId,cloudUrl:parsedCloudUrl.origin,enrolledAt:new Date().toISOString()});
  writeCredentials(credentialPath,value,target=>secureCredentialPath(target,false));
  activeCredentials=value;
  publishPairingCredentials(value);
  return value;
}

async function main() {
  if(process.platform!=='win32')throw new Error('The local PhoneBridge connector runs on Windows.');
  let credentials=null;
  if(fs.existsSync(credentialPath)){
    secureCredentialPath(credentialPath,false);
    credentials=readCredentials(credentialPath);
    activeCredentials=credentials;
    if(credentials.cloudUrl&&credentials.cloudUrl!==parsedCloudUrl.origin)throw new Error('Saved cloud URL does not match PHONEBRIDGE_CLOUD_URL.');
  }
  const bridge=await createLocalPairingBridge({
    origin:parsedCloudUrl.origin,
    origins:[parsedCloudUrl.origin,'https://phonebridge-cloud.onrender.com','https://phonebridge.msbundle.store'],
    port:Number(process.env.PHONEBRIDGE_LOCAL_PORT||32145),
    createTicket:accessToken=>postJson('/api/enrollments',{deviceName:os.hostname().trim().slice(0,80)||'Windows computer'},accessToken),
    checkStatus:code=>postJson('/api/agent/enrollment-status',{code}),
    onApproved:code=>redeemApprovedCode(code,activeCredentials)
  });
  if(!credentials)credentials=await waitForPairingCredentials();
  const remoteDesktopClient=startRemoteDesktopClient({cloudUrl:parsedCloudUrl.origin,getCredentials:()=>activeCredentials,getPassword:getRemoteDesktopPassword,report:reportAgentEvent});
  process.once('exit',()=>remoteDesktopClient.close());
  let screenUploadBusy=false,latestScreenFrame=null,screenRetryTimer=null;
  async function publishScreenFrame(frame){
    latestScreenFrame=frame;
    if(screenUploadBusy||screenRetryTimer)return;
    screenUploadBusy=true;
    let inFlightFrame=null;
    try{
      while(latestScreenFrame){
        const nextFrame=latestScreenFrame;latestScreenFrame=null;inFlightFrame=nextFrame;
        const current=activeCredentials;
        if(current?.deviceId&&current?.agentToken){
          await postJson('/api/agent/screen/frame',{deviceId:current.deviceId,imageBase64:nextFrame.toString('base64')},current.agentToken);
        }
        inFlightFrame=null;
      }
    }catch(error){
      if(!latestScreenFrame)latestScreenFrame=inFlightFrame;
      reportAgentEvent('screen-relay',error);
      if(!screenRetryTimer)screenRetryTimer=setTimeout(()=>{screenRetryTimer=null;if(latestScreenFrame)void publishScreenFrame(latestScreenFrame)},1200);
    }finally{
      screenUploadBusy=false;
      if(latestScreenFrame&&!screenRetryTimer)void publishScreenFrame(latestScreenFrame);
    }
  }
  let screenCapturePublisher=null;
  try {
    const { startScreenCaptureStream } = require('./screen-capture');
    screenCapturePublisher=startScreenCaptureStream({
      frameRate:15,
      onFrame:frame=>{void publishScreenFrame(frame)},
      onError:error=>reportAgentEvent('screen-capture',error)
    });
    reportAgentEvent('screen-capture-ready');
  } catch(error) {
    reportAgentEvent('screen-capture-unavailable',error);
  }
  process.once('exit',()=>{try{screenCapturePublisher?.stop()}catch{}});
  let answerScreenOffer=null,webrtcLoadErrorReported=false;
  let activeRtcScreen=null,activeRtcSessionId=null,rtcPollBusy=false,rtcPollTimer=null;
  async function pollWebRtcScreen(){
    if(rtcPollBusy)return;
    const current=activeCredentials;
    if(!current?.deviceId||!current?.agentToken){rtcPollTimer=setTimeout(pollWebRtcScreen,1500);return;}
    rtcPollBusy=true;
    try{
      const pending=await postJson('/api/agent/screen/webrtc/poll',{deviceId:current.deviceId},current.agentToken);
      if(activeRtcScreen&&Array.isArray(pending?.activeSessionIds)&&!pending.activeSessionIds.includes(activeRtcSessionId)){activeRtcScreen.close();activeRtcScreen=null;activeRtcSessionId=null;}
      if(pending?.offer&&pending?.sessionId){
        // The poll endpoint can return the same unanswered offer on every poll.
        // Never tear down a healthy peer just because that same offer was repeated.
        if(activeRtcScreen&&activeRtcSessionId===pending.sessionId){
          const state=activeRtcScreen.pc?.connectionState;
          if(!['failed','closed'].includes(state))return;
          activeRtcScreen.close();activeRtcScreen=null;activeRtcSessionId=null;
        }
        if(activeRtcScreen){activeRtcScreen.close();activeRtcScreen=null;activeRtcSessionId=null;}
        if(!answerScreenOffer){
          try { ({answerScreenOffer}=require('./webrtc-screen')); }
          catch(error){
            if(!webrtcLoadErrorReported){reportAgentEvent('webrtc-runtime-unavailable',error);webrtcLoadErrorReported=true;}
            return;
          }
        }
        const rtc=await answerScreenOffer({offer:pending.offer,ffmpegPath:require('ffmpeg-static'),iceServers:pending.iceServers,frameRate:Number(process.env.PHONEBRIDGE_SCREEN_FPS)||20,width:pending.width||1280,height:pending.height||720,onError:error=>reportAgentEvent('webrtc-screen',error)});
        activeRtcScreen=rtc;activeRtcSessionId=pending.sessionId;
        await postJson('/api/agent/screen/webrtc/answer',{deviceId:current.deviceId,sessionId:pending.sessionId,answer:rtc.answer},current.agentToken);
      }
    }catch(error){if(error.statusCode!==404&&error.statusCode!==401)reportAgentEvent('webrtc-screen-signaling',error);}
    finally{rtcPollBusy=false;rtcPollTimer=setTimeout(pollWebRtcScreen,900);}
  }
  process.once('exit',()=>{if(rtcPollTimer)clearTimeout(rtcPollTimer);if(activeRtcScreen)activeRtcScreen.close();});
  void pollWebRtcScreen();
  await runReconnectLoop({
    credentials,
    claim:async current=>{
      if(nextPairingCredentials){const replacement=nextPairingCredentials;nextPairingCredentials=null;return{credentials:replacement};}
      const liveInfo=getComputerInfo();
      await postJson('/api/agent/heartbeat',{deviceId:current.deviceId,deviceInfo:liveInfo},current.agentToken);
      const queued=await postJson('/api/agent/commands/claim',{deviceId:current.deviceId},current.agentToken);
      if(queued?.command){
        const command=queued.command;
        try{
          const result=runDeviceCommand(command);
          await postJson('/api/agent/commands/'+encodeURIComponent(command.id)+'/result',{deviceId:current.deviceId,success:true,result},current.agentToken);
          reportAgentEvent('device-command',new Error(command.action+' completed'));
        }catch(commandError){
          await postJson('/api/agent/commands/'+encodeURIComponent(command.id)+'/result',{deviceId:current.deviceId,success:false,error:String(commandError.message||commandError).slice(0,300)},current.agentToken);
          reportAgentEvent('device-command-error',commandError);
        }
      }
      const pending=await postJson('/api/agent/transfers/claim',{deviceId:current.deviceId},current.agentToken);
      if(pending?.transfer){
        const transfer=pending.transfer;
        let chunksSinceHeartbeat=0;
        const received=await receiveTransfer({
          transfer,
          baseDir:path.join(resolveDocumentsDirectory(),'PhoneBridge','Incoming'),
          downloadChunk:async(id,index)=>{
            if(chunksSinceHeartbeat++%3===0)await postJson('/api/agent/heartbeat',{deviceId:current.deviceId,deviceInfo:getComputerInfo()},current.agentToken);
            return getBinary('/api/agent/transfers/'+encodeURIComponent(id)+'/chunks/'+index+'?deviceId='+encodeURIComponent(current.deviceId),current.agentToken);
          },
          complete:result=>postJson('/api/agent/transfers/'+encodeURIComponent(transfer.id)+'/complete',{deviceId:current.deviceId,...result},current.agentToken)
        });
        reportAgentEvent(received.retrying?'transfer-retry':'transfer-saved',new Error(transfer.fileName+(received.retrying?' is queued to resume':' saved in the PhoneBridge Incoming folder')));
      }
      return {ok:true};
    },
    reEnroll:async()=>waitForPairingCredentials(),
    sleep:ms=>new Promise(resolve=>setTimeout(resolve,ms)),
    report:reportAgentEvent
  });
  bridge.close();
}

main().catch(error=>{reportAgentEvent('fatal',error);process.exit(1)});
