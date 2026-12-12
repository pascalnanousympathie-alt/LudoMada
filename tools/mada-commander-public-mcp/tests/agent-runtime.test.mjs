import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {spawn} from "node:child_process";
import {runAgentConnection} from "../lib/agent-connection.mjs";
import {acquireLock,readLock,requestStop,stopRequested,jobJournal,createRuntime,runtimeInfo,writePrivate,readPrivate,resources,supervise} from "../lib/agent-runtime.mjs";
async function fixture(t){const d=await fs.mkdtemp(path.join(os.tmpdir(),"mada-runtime-"));t.after(()=>fs.rm(d,{recursive:true,force:true}));return d;}
test("exclusive worker lease, nonce-scoped graceful stop and bounded safe logs",async t=>{
 const d=await fixture(t),lock=await acquireLock(d);
 try{
  await assert.rejects(()=>acquireLock(d),/active/);
  assert.equal(await stopRequested(d,"worker",lock.owner),false);
  assert.equal(await requestStop(d),true);assert.equal(await stopRequested(d,"worker",lock.owner),true);
  const r=await createRuntime(d,lock.owner);await r.set("starting");await r.set("connected");await r.set("reconnecting");
  assert.equal((await runtimeInfo(d)).state,"reconnecting");
  for(let i=0;i<55;i++)await r.set(i%2?"connected":"reconnecting");
  assert.equal((await runtimeInfo(d)).events.length,50);
  assert.ok((await resources(d)).processRssBytes>0);
 }finally{await lock.release();}
 const second=await acquireLock(d);try{assert.equal(await stopRequested(d,"worker",second.owner),false);}finally{await second.release();}
});
test("dead subprocess lock is recovered without touching a live worker",async t=>{
 const d=await fixture(t);
 const moduleUrl=new URL("../lib/agent-runtime.mjs",import.meta.url).href;
 const child=spawn(process.execPath,["--input-type=module","-e","import {acquireLock} from "+JSON.stringify(moduleUrl)+";await acquireLock(process.argv[1]);",d],{stdio:"ignore"});
 const code=await new Promise((resolve,reject)=>{child.once("error",reject);child.once("close",resolve);});
 assert.equal(code,0);assert.equal((await readLock(d)).alive,false);
 const lock=await acquireLock(d);try{assert.equal((await readLock(d)).pid,process.pid);}finally{await lock.release();}
});
test("metadata-only journal survives restart and refuses a different pairing",async t=>{
 const d=await fixture(t),id={agentId:randomUUID(),serverBaseUrl:"https://example.invalid"},jobId=randomUUID();
 const j=jobJournal(d,id);await j.start(jobId);await assert.rejects(()=>j.start(randomUUID()),/reconciliation/);
 await j.finish(jobId);assert.equal((await j.read()).phase,"finished");
 assert.deepEqual(Object.keys(JSON.parse(await fs.readFile(path.join(d,"job-journal.json"),"utf8"))).sort(),["agentId","jobId","phase","server"]);
 const reopened=jobJournal(d,id);assert.equal((await reopened.read()).jobId,jobId);
 await assert.rejects(()=>jobJournal(d,{...id,agentId:randomUUID()}).read(),/another pairing/);
 await reopened.clear(jobId);assert.equal(await reopened.read(),null);
});
test("private state refuses invalid JSON, symlinks and broad permissions",async t=>{
 const d=await fixture(t),p=path.join(d,"config.json");
 await fs.writeFile(p,'{"secret":"fixture-only"',{mode:0o600});
 await assert.rejects(()=>readPrivate(p),e=>e.message==="Invalid local state JSON.");
 await fs.unlink(p);await writePrivate(p,{ok:true});
 if(process.platform!=="win32"){
  await fs.chmod(p,0o644);await assert.rejects(()=>readPrivate(p),/Unsafe local state/);await fs.chmod(p,0o600);
  const link=path.join(d,"linked.json");await fs.symlink(p,link);await assert.rejects(()=>readPrivate(link),/Unsafe local state/);
 }
 assert.deepEqual(await readPrivate(p),{ok:true});
});
test("abort during an active job stops new polling without interrupting that job",async()=>{
 const controller=new AbortController();let polls=0,entered,finish;
 const ready=new Promise(r=>{entered=r;}),gate=new Promise(r=>{finish=r;});
 const run=runAgentConnection({signal:controller.signal,heartbeat:async()=>{},poll:async()=>{polls++;entered();await gate;},log(){},warn(){},sleep:async()=>assert.fail("must not wait after stop")});
 await ready;controller.abort();finish();await run;assert.equal(polls,1);
});
test("watchdog restarts an unexpected exit and stops on clean exit or revocation",async t=>{
 const d=await fixture(t);let calls=0;
 assert.equal(await supervise(d,"unused",{wait:async()=>{},runChild:async()=>++calls===1?{code:null,signal:"SIGKILL"}:{code:0}}),0);
 assert.equal(calls,2);
 await writePrivate(path.join(d,"runtime.json"),{state:"revoked",events:[],updatedAt:new Date().toISOString()});
 calls=0;assert.equal(await supervise(d,"unused",{wait:async()=>assert.fail("revoked"),runChild:async()=>{calls++;return {code:1};}}),1);assert.equal(calls,1);
});

test("actual worker process interruption after settled write is recovered without replay", {timeout:90000}, async t=>{
 const {createServer}=await import("node:http");
 const {execFile}=await import("node:child_process");
 const {promisify}=await import("node:util");
 const {fileURLToPath}=await import("node:url");
 const d=await fixture(t),home=path.join(d,"home"),project=path.join(d,"project"),state=path.join(home,".config","mada-commander");
 await fs.mkdir(state,{recursive:true,mode:0o700});await fs.mkdir(project,{mode:0o700});
 const cfg=path.join(state,"agent.json"),target=path.join(project,"effect.txt"),script=fileURLToPath(new URL("../agent.mjs",import.meta.url));
 const agentId=randomUUID(),token=randomUUID(),jobId=randomUUID(),secondJob=randomUUID();
 const content="single execution fixture\n";
 let child=null,settled=false,completed=0,polls=0,probes=0,recovered=0,fail=null,firstStat;
 const reply=(res,status,value)=>{res.writeHead(status,{"content-type":"application/json"});res.end(JSON.stringify(value));};
 const server=createServer(async(req,res)=>{
  try{
   assert.equal(req.headers.authorization,"Bearer "+token);
   let raw="";for await(const c of req)raw+=c;const b=JSON.parse(raw||"{}");
   if(req.url==="/api/agent/heartbeat")return reply(res,200,{ok:true,registeredProjects:1});
   if(req.url==="/api/agent/poll"){
    polls++;assert.equal(polls,1);
    return reply(res,200,{job:{jobId,projectId:"fixture",profile:"workspace_write",request:{relativeFile:"effect.txt",content}}});
   }
   if(req.url==="/api/agent/complete"){
    if(b.recoveryProbe){probes++;return reply(res,200,{ok:true,status:b.jobId===jobId&&settled?"succeeded":"running",alreadySettled:b.jobId===jobId&&settled});}
    if(b.recovery){assert.equal(b.jobId,secondJob);assert.equal(b.status,"failed");recovered++;return reply(res,200,{ok:true});}
    assert.equal(b.jobId,jobId);assert.equal(b.status,"succeeded");assert.equal(++completed,1);
    assert.equal(await fs.readFile(target,"utf8"),content);
    const s=await fs.stat(target);firstStat={ino:s.ino,mtime:s.mtimeMs};
    settled=true;
    res.destroy(); // Server settled the job, but the worker never receives the acknowledgement.
    child.kill("SIGKILL");return;
   }
   assert.fail("Unexpected fixture route");
  }catch(e){fail=e;if(!res.headersSent)reply(res,400,{});else res.end();}
 });
 await new Promise((r,j)=>{server.once("error",j);server.listen(0,"127.0.0.1",r);});
 const base="http://127.0.0.1:"+server.address().port;
 const initial=JSON.stringify({serverBaseUrl:base,agentId,agentToken:token,projects:[{projectId:"fixture",label:"Fixture",path:project}]});
 await fs.writeFile(cfg,initial,{mode:0o600});
 const env={HOME:home,USERPROFILE:home,PATH:process.env.PATH,NODE_ENV:"test",LANG:"C"};
 for(const k of ["PREFIX","LD_LIBRARY_PATH","ANDROID_ROOT","ANDROID_DATA","TMPDIR","SystemRoot","WINDIR","TEMP","TMP"])if(process.env[k])env[k]=process.env[k];
 const cli=(...a)=>promisify(execFile)(process.execPath,[script,...a],{env,cwd:project,timeout:20000,maxBuffer:64000});
 try{
  child=spawn(process.execPath,[script,"run"],{env,cwd:project,stdio:"ignore"});
  const timer=setTimeout(()=>child.kill("SIGKILL"),30000);
  try{await new Promise((r,j)=>{child.once("error",j);child.once("close",r);});}finally{clearTimeout(timer);}
  if(fail)throw fail;
  assert.equal(completed,1);
  const journal=jobJournal(state,{agentId,serverBaseUrl:base});
  assert.equal((await journal.read()).phase,"finished");
  await cli("run","--once");
  assert.equal(await journal.read(),null);assert.equal(polls,1);assert.equal(probes,1);
  const s=await fs.stat(target);assert.deepEqual({ino:s.ino,mtime:s.mtimeMs},firstStat);
  assert.equal(await fs.readFile(target,"utf8"),content);
  // A different started job is deliberately blocked until explicitly inspected.
  await journal.start(secondJob);
  await assert.rejects(()=>cli("run","--once"),/requires inspection/);
  assert.equal((await journal.read()).phase,"started");assert.equal(polls,1);
  await cli("recover",secondJob,"--confirm-unknown");
  assert.equal(recovered,1);assert.equal(await journal.read(),null);
  assert.equal(await fs.readFile(cfg,"utf8"),initial);
  if(fail)throw fail;
  console.log("PROCESS_CRASH_RECOVERY_VERIFIED",{localExecutions:1,settledProbe:true,startedJobBlocked:true,manualReconciliation:true,configurationPreserved:true});
 }finally{
  if(child&&child.exitCode===null&&child.signalCode===null){child.kill("SIGKILL");await new Promise(r=>child.once("close",r));}
  server.closeAllConnections?.();await new Promise(r=>server.close(r));
 }
});
