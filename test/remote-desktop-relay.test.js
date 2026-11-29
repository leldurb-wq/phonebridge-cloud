'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const http=require('node:http');
const express=require('express');
const {WebSocket}=require('ws');
const {installRemoteDesktopRelay}=require('../agent/remote-desktop-relay');

test('remote desktop relay authenticates the agent, scopes viewer tickets, forwards binary frames and closes on revoke',{timeout:7000},async t=>{
 let stage='starting';const agentMessages=[];
 t.after(()=>t.diagnostic('last stage: '+stage+'; agent messages: '+JSON.stringify(agentMessages)));
 const app=express();app.use(express.json());const server=http.createServer(app);
 const token='A'.repeat(43),deviceId='123e4567-e89b-42d3-a456-426614174000';
 const supabaseAdmin={from(){const filters={};const q={select(){return this},eq(k,v){filters[k]=v;return this},maybeSingle:async()=>({data:filters.device_id===deviceId&&filters.token_hash===crypto.createHash('sha256').update(token).digest('hex')&&filters.enabled===true?{device_id:deviceId}:null,error:null})};return q}};
 const relay=installRemoteDesktopRelay({app,httpServer:server,crypto,supabaseAdmin,requireOwner:async req=>({id:req.headers['x-test-user']||'owner-1'}),hasDeviceAccess:async(userId,id)=>userId==='owner-1'&&id===deviceId,rateLimit:()=> (req,res,next)=>next()});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{relay.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve))});

 stage='rejecting invalid agent';
 const badAgent=new WebSocket(origin.replace('http:','ws:')+'/api/remote-desktop/agent?deviceId='+deviceId,{headers:{Authorization:'Bearer '+'B'.repeat(43)}});
 const badStatus=await new Promise(resolve=>badAgent.once('unexpected-response',(req,res)=>resolve(res.statusCode)));
 assert.equal(badStatus,401);

 stage='agent connecting';
 const agent=new WebSocket(origin.replace('http:','ws:')+'/api/remote-desktop/agent?deviceId='+deviceId,{headers:{Authorization:'Bearer '+token}});
 agent.on('message',(data,binary)=>{
   const text=data.toString();
   agentMessages.push({binary,text:binary?'<binary>':text});
   if(!binary){let control;try{control=JSON.parse(text)}catch(_){}
     if(control?.type==='get-password')agent.send(JSON.stringify({type:'password-response',requestId:control.requestId,password:'Abc123xy'}));
   }
 });
 await new Promise((resolve,reject)=>{agent.once('open',resolve);agent.once('error',reject)});
 stage='agent connected';

 const denied=await fetch(origin+'/api/remote-desktop/tickets',{method:'POST',headers:{'content-type':'application/json','x-test-user':'intruder'},body:JSON.stringify({deviceId})});
 assert.equal(denied.status,404);
 const response=await fetch(origin+'/api/remote-desktop/tickets',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({deviceId})});
 assert.equal(response.status,201);const {ticket,password}=await response.json();assert.equal(password,'Abc123xy');stage='owner ticket and password created';

 const connectPromise=new Promise(resolve=>agent.once('message',(data,binary)=>resolve({data:data.toString(),binary})));
 const viewer=new WebSocket(origin.replace('http:','ws:')+'/api/remote-desktop/viewer?ticket='+encodeURIComponent(ticket));
 await new Promise((resolve,reject)=>{viewer.once('open',resolve);viewer.once('error',reject)});
 const connectMessage=await connectPromise;
 assert.equal(connectMessage.binary,false);assert.deepEqual(JSON.parse(connectMessage.data),{type:'connect'});stage='connect command received';

 const fromViewer=new Promise(resolve=>agent.once('message',data=>resolve(Buffer.from(data))));
 viewer.send(Buffer.from([1,2,3,4]),{binary:true});agent.send(JSON.stringify({type:'ready'}),{binary:false});
 assert.deepEqual(await fromViewer,Buffer.from([1,2,3,4]));stage='viewer bytes forwarded';

 const fromAgent=new Promise(resolve=>viewer.once('message',data=>resolve(Buffer.from(data))));
 agent.send(Buffer.from([9,8,7]),{binary:true});assert.deepEqual(await fromAgent,Buffer.from([9,8,7]));stage='agent bytes forwarded';

 const viewerClosed=new Promise(resolve=>viewer.once('close',resolve));
 relay.closeViewer(deviceId,'intruder');
 assert.equal(viewer.readyState,WebSocket.OPEN);
 relay.closeViewer(deviceId,'owner-1');
 await viewerClosed;stage='viewer revoked';
 const agentClosed=new Promise(resolve=>agent.once('close',resolve));
 agent.close();await agentClosed;stage='sockets closed';
});
