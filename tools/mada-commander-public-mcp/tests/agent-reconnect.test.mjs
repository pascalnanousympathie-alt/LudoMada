import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {randomUUID} from "node:crypto";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {AgentRequestError,retryable,retryAfter,reconnectDelay,runAgentConnection} from "../lib/agent-connection.mjs";

const net=()=>new AgentRequestError("fixture disconnected");
const rejected=()=>new AgentRequestError("fixture revoked",401);
const quiet={log(){},warn(){},startInterval(){return 1;},stopInterval(){},random:()=>0.5};
test("automatic retry after offline startup and permanent rejection without repeated pairing",async()=>{
 let heartbeats=0,polls=0;const waits=[],logs=[];
 await assert.rejects(()=>runAgentConnection({...quiet,log:s=>logs.push(s),sleep:async ms=>waits.push(ms),
  heartbeat:async()=>{if(++heartbeats<=2)throw net();},
  poll:async()=>{if(++polls===2)throw rejected();}
 }),/fixture revoked/);
 assert.equal(heartbeats,3);assert.equal(polls,2);
 assert.deepEqual(waits,[3000,6000,15000]);
 assert.ok(logs.some(l=>l.includes("Connection restored")));
});
test("retry delay is bounded, jittered and honors a server rate-limit delay",async()=>{
 assert.equal(reconnectDelay(1,net(),()=>0.5),3000);
 assert.equal(reconnectDelay(99,net(),()=>1),60000);
 assert.equal(retryAfter("90"),90000);
 assert.equal(retryAfter("invalid"),0);
 assert.equal(retryAfter(new Date(100000).toUTCString(),10000),90000);
 const sleeps=[];let calls=0;
 await assert.rejects(()=>runAgentConnection({...quiet,heartbeat:async()=>{},sleep:async n=>sleeps.push(n),poll:async()=>{
  if(++calls===1)throw new AgentRequestError("rate limited",429,90000);
  if(calls===2)return;
  throw rejected();
 }}),/fixture revoked/);
 assert.deepEqual(sleeps,[90000,15000]);
 for(const code of [400,401,403,404,409])assert.equal(retryable(new AgentRequestError("terminal",code)),false);
 for(const code of [0,408,425,429,500,503])assert.equal(retryable(new AgentRequestError("retry",code)),true);
});
test("--once fails instead of falsely reporting success or retrying forever",async()=>{
 let polls=0;
 await assert.rejects(()=>runAgentConnection({...quiet,once:true,heartbeat:async()=>{throw net();},poll:async()=>{polls++;},sleep:async()=>assert.fail("once must not retry")}),/disconnected/);
 assert.equal(polls,0);
});
test("real worker survives dropped TCP responses and retries only the completed result before revocation",{timeout:90000},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"mada-network-fixture-"));
 const home=path.join(root,"home"),project=path.join(root,"project"),state=path.join(home,".config","mada-commander"),cfg=path.join(state,"agent.json"),target=path.join(project,"result.txt");
 const token=randomUUID(),agentId=randomUUID(),jobId=randomUUID(),content="reconnect fixture\n";
 let heartbeatCalls=0,pollCalls=0,completeCalls=0,firstResult=null,firstStat=null,failure=null,child,watchdog;
 const server=createServer(async(req,res)=>{
  try{
   let raw="";for await(const part of req)raw+=part;
   const body=JSON.parse(raw||"{}");
   const reply=(status,value)=>{res.writeHead(status,{"content-type":"application/json"});res.end(JSON.stringify(value));};
   assert.equal(req.headers.authorization,"Bearer "+token);
   if(req.url==="/api/agent/heartbeat"){
    heartbeatCalls++;
    if(heartbeatCalls===1){res.destroy();return;} // Real socket drop, no 200 response.
    return reply(200,{ok:true,registeredProjects:1});
   }
   if(req.url==="/api/agent/poll"){
    pollCalls++;
    if(pollCalls===1)return reply(200,{job:{jobId,projectId:"fixture",profile:"workspace_write",request:{relativeFile:"result.txt",content}}});
    assert.equal(completeCalls,2,"must upload pending result before claiming another job");
    return reply(401,{error:"invalid_token"});
   }
   if(req.url==="/api/agent/complete"){
    completeCalls++;
    assert.equal(body.jobId,jobId);assert.equal(body.status,"succeeded");
    assert.equal(await fs.readFile(target,"utf8"),content);
    const stat=await fs.stat(target);
    if(completeCalls===1){firstResult=body;firstStat={mtime:stat.mtimeMs,ino:stat.ino};res.destroy();return;}
    assert.equal(completeCalls,2);
    assert.deepEqual(body,firstResult);
    assert.deepEqual({mtime:stat.mtimeMs,ino:stat.ino},firstStat);
    return reply(200,{ok:true});
   }
   assert.fail("Unexpected fixture route");
  }catch(e){failure=e;if(!res.headersSent)res.writeHead(400);res.end("{}");}
 });
 try{
  await fs.mkdir(state,{recursive:true,mode:0o700});await fs.mkdir(project,{mode:0o700});
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const initial=JSON.stringify({serverBaseUrl:"http://127.0.0.1:"+server.address().port,agentId,agentToken:token,projects:[{projectId:"fixture",label:"Fixture",path:project}]});
  await fs.writeFile(cfg,initial,{mode:0o600});
  const env={HOME:home,USERPROFILE:home,PATH:process.env.PATH,NODE_ENV:"test",LANG:"C"};
  for(const k of ["PREFIX","LD_LIBRARY_PATH","ANDROID_ROOT","ANDROID_DATA","TMPDIR","SystemRoot","WINDIR","TEMP","TMP"])if(process.env[k])env[k]=process.env[k];
  child=spawn(process.execPath,[fileURLToPath(new URL("../agent.mjs",import.meta.url)),"run"],{env,cwd:project,stdio:["ignore","pipe","pipe"]});
  let output="";
  for(const stream of [child.stdout,child.stderr])stream.on("data",chunk=>{output=(output+chunk.toString()).slice(-12000);});
  const done=new Promise((resolve,reject)=>{child.once("error",reject);child.once("close",(code,signal)=>resolve({code,signal}));});
  watchdog=setTimeout(()=>child.kill(),70000);
  const end=await done;
  if(failure)throw failure;
  assert.equal(end.code,1,output);assert.equal(end.signal,null);
  assert.ok(heartbeatCalls>=3);assert.equal(pollCalls,2);assert.equal(completeCalls,2);
  assert.match(output,/Connection interrupted/);assert.match(output,/Connection restored/);
  assert.match(output,/Agent token rejected or revoked/);assert.equal(await fs.readFile(cfg,"utf8"),initial);
  assert.ok(!output.includes(token));
  console.log("AUTO_RECONNECT_TCP_VERIFIED",{initialDrop:true,completionDrop:true,localWriteReplayed:false,configUnchanged:true,revocationExit:end.code});
 }finally{
  clearTimeout(watchdog);
  if(child&&child.exitCode===null&&child.signalCode===null){child.kill();await new Promise(r=>child.once("close",r));}
  server.closeAllConnections?.();
  if(server.listening)await new Promise(resolve=>server.close(resolve));
  await fs.rm(root,{recursive:true,force:true});
 }
});
