import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {randomUUID} from "node:crypto";
import {spawn} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const states=new Set(["starting","connected","reconnecting","stopping","offline","revoked","blocked","crashed","resource_wait"]);
export class RuntimeBlocked extends Error {}
export async function privateDirectory(dir){
 await fs.mkdir(dir,{recursive:true,mode:0o700});
 const s=await fs.lstat(dir);
 if(!s.isDirectory()||s.isSymbolicLink()||(process.platform!=="win32"&&(s.uid!==process.getuid()||(s.mode&0o077)!==0)))throw new RuntimeBlocked("Unsafe local state directory. Inspect its owner and permissions.");
}
export async function readPrivate(file){
 const st=await fs.lstat(file).catch(e=>{if(e.code==="ENOENT")return null;throw e;});
 if(!st)return null;
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>131072||
   (process.platform!=="win32"&&(st.uid!==process.getuid()||(st.mode&0o077)!==0)))throw new RuntimeBlocked("Unsafe local state file.");
 const h=await fs.open(file,"r");
 try{
  const actual=await h.stat();
  if(actual.ino!==st.ino||actual.dev!==st.dev||actual.size!==st.size)throw new RuntimeBlocked("Local state changed during read.");
  try{return JSON.parse(await h.readFile("utf8"));}catch{throw new RuntimeBlocked("Invalid local state JSON.");}
 }finally{await h.close();}
}
export async function writePrivate(file,value){
 const temp=file+"."+randomUUID()+".tmp";
 const h=await fs.open(temp,"wx",0o600);
 try{
  await h.writeFile(JSON.stringify(value)+"\n");await h.sync();await h.close();
  await fs.rename(temp,file);
 }catch(e){await h.close().catch(()=>{});await fs.unlink(temp).catch(()=>{});throw e;}
}
function alive(pid){
 if(!Number.isSafeInteger(pid)||pid<=0)return true;
 try{process.kill(pid,0);return true;}catch(e){return e.code!=="ESRCH";}
}
const validLock=x=>x&&uuid.test(x.nonce)&&Number.isSafeInteger(x.pid)&&x.pid>0;
export async function readLock(dir,name="worker"){
 const lock=await readPrivate(path.join(dir,name+".lock"));
 if(lock&&!validLock(lock))throw new RuntimeBlocked("Invalid local lock. Inspect before starting another worker.");
 return lock?{...lock,alive:alive(lock.pid)}:null;
}
export async function acquireLock(dir,name="worker"){
 await privateDirectory(dir);
 const file=path.join(dir,name+".lock"),guard=path.join(dir,name+".recovery");
 const owner={pid:process.pid,nonce:randomUUID()};
 async function create(){
  const h=await fs.open(file,"wx",0o600);
  try{await h.writeFile(JSON.stringify(owner));await h.sync();}finally{await h.close();}
 }
 try{await create();}
 catch(e){
  if(e.code!=="EEXIST")throw e;
  const existing=await readLock(dir,name);
  if(!existing||existing.alive)throw new RuntimeBlocked("Another local "+name+" is active.");
  const recover=await fs.open(guard,"wx",0o600).catch(()=>{throw new RuntimeBlocked("Lock recovery already in progress; inspect local state.");});
  try{
   const current=await readLock(dir,name);
   if(!current||current.alive||current.nonce!==existing.nonce)throw new RuntimeBlocked("Local lock changed during recovery.");
   await fs.unlink(file);
   await create().catch(e=>{if(e.code==="EEXIST")throw new RuntimeBlocked("Another local worker started.");throw e;});
  }finally{await recover.close();await fs.unlink(guard);}
 }
 return {owner,async release(){
  const current=await readLock(dir,name);
  if(current?.nonce===owner.nonce)await fs.unlink(file);
 }};
}
export async function requestStop(dir,name="worker"){
 await privateDirectory(dir);
 const l=await readLock(dir,name);
 if(!l?.alive)return false;
 await writePrivate(path.join(dir,name+".stop"),{nonce:l.nonce});
 return true;
}
export async function stopRequested(dir,name,owner){
 return (await readPrivate(path.join(dir,name+".stop")))?.nonce===owner.nonce;
}
export async function runtimeInfo(dir){
 await privateDirectory(dir);
 const l=await readLock(dir),sup=await readLock(dir,"supervisor");
 const state=await readPrivate(path.join(dir,"runtime.json"));
 const recovery=await readPrivate(path.join(dir,"job-journal.json"));
 return {running:Boolean(l?.alive),supervised:Boolean(sup?.alive),state:l?.alive&&state?.nonce!==l.nonce?"starting":l?.alive&&states.has(state?.state)?state.state:state?.state==="revoked"||state?.state==="blocked"?state.state:"offline",
  updatedAt:typeof state?.updatedAt==="string"?state.updatedAt:null,
  events:Array.isArray(state?.events)?state.events.filter(e=>states.has(e?.state)&&typeof e.at==="string").map(({state,at})=>({state,at})).slice(-50):[],
  recoveryPending:Boolean(recovery),pendingJobId:recovery&&uuid.test(recovery.jobId)?recovery.jobId:null};
}
export async function createRuntime(dir,owner){
 const file=path.join(dir,"runtime.json"),old=await readPrivate(file);
 let events=Array.isArray(old?.events)?old.events.filter(e=>states.has(e?.state)&&typeof e.at==="string").map(({state,at})=>({state,at})).slice(-49):[];
 let state=null,tail=Promise.resolve();
 return {set(next){
  if(!states.has(next))throw Error("Invalid runtime state");
  if(state===next)return tail;
  state=next;const at=new Date().toISOString();
  events=[...events,{state:next,at}].slice(-50);
  const snapshot={nonce:owner.nonce,state,updatedAt:at,events:[...events]};
  tail=tail.then(()=>writePrivate(file,snapshot));return tail;
 }};
}
export function jobJournal(dir,identity){
 const file=path.join(dir,"job-journal.json");
 const match=r=>r&&uuid.test(r.jobId)&&r.agentId===identity.agentId&&r.server===identity.serverBaseUrl&&["started","finished"].includes(r.phase);
 const read=async()=>{const r=await readPrivate(file);if(r&&!match(r))throw new RuntimeBlocked("Unresolved job belongs to another pairing or invalid journal. Do not replay.");return r;};
 return {read,
  async start(jobId){if(!uuid.test(jobId))throw new RuntimeBlocked("Invalid claimed job ID.");if(await read())throw new RuntimeBlocked("Previous job requires reconciliation.");await writePrivate(file,{jobId,agentId:identity.agentId,server:identity.serverBaseUrl,phase:"started"});},
  async finish(jobId){const r=await read();if(r?.jobId!==jobId)throw new RuntimeBlocked("Job journal mismatch.");await writePrivate(file,{...r,phase:"finished"});},
  async clear(jobId){const r=await read();if(r?.jobId!==jobId)throw new RuntimeBlocked("Job journal mismatch.");await fs.unlink(file);}
 };
}
export function resourcePolicy({memoryFreeBytes,diskFreeBytes,loadAverage,logicalParallelism,battery},env=process.env){
 const reasons=[];
 if(memoryFreeBytes>0&&memoryFreeBytes<32*1024*1024)reasons.push("low_memory");
 if(diskFreeBytes!==null&&diskFreeBytes<16*1024*1024)reasons.push("low_disk");
 const max=Number(env.MADA_MAX_LOAD_PER_CPU);
 if(Number.isFinite(max)&&max>0&&Array.isArray(loadAverage)&&loadAverage[0]/Math.max(1,logicalParallelism)>max)reasons.push("high_load");
 if(env.MADA_PAUSE_LOW_BATTERY==="1"&&battery?.discharging===true&&battery.percent<15)reasons.push("low_battery");
 return {canClaim:reasons.length===0,reasons};
}
async function batteryStatus(){
 if(!["linux","android"].includes(process.platform))return null;
 try{
  const root="/sys/class/power_supply";
  for(const name of (await fs.readdir(root)).slice(0,32)){
   const p=path.join(root,name),read=async key=>(await fs.readFile(path.join(p,key),"utf8")).trim();
   if(await read("type")!=="Battery")continue;
   const percent=Number(await read("capacity")),status=await read("status");
   if(Number.isFinite(percent)&&percent>=0&&percent<=100)return {percent,discharging:status==="Discharging"};
  }
 }catch{}
 return null;
}
export async function resources(dir){
 const mem=os.freemem(),total=os.totalmem();let disk=null;
 try{const s=await fs.statfs(dir);disk=Number(s.bavail)*Number(s.bsize);}catch{}
 const metrics={memoryFreeBytes:mem,memoryTotalBytes:total,diskFreeBytes:disk,processRssBytes:process.memoryUsage().rss,
  loadAverage:process.platform==="win32"?null:os.loadavg(),logicalParallelism:os.availableParallelism(),battery:await batteryStatus()};
 return {...metrics,...resourcePolicy(metrics),
  note:"Advisory admission only; no OS sandbox or CPU quota. Optional load and battery limits pause new jobs, not running jobs. Unavailable battery data is null."};
}
export async function supervise(dir,script,{runChild,wait=delay}={}){
 const lease=await acquireLock(dir,"supervisor");
 const run=runChild||(()=>new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[script,"run"],{stdio:"inherit",shell:false});
  child.once("error",reject);child.once("close",(code,signal)=>resolve({code,signal}));
 }));
 const abort=new AbortController();
 const stop=()=>{abort.abort();void requestStop(dir).catch(()=>{});};
 process.on("SIGINT",stop);process.on("SIGTERM",stop);
 const timer=setInterval(()=>{void stopRequested(dir,"supervisor",lease.owner).then(v=>{if(v)stop();}).catch(stop);},1000);
 let failures=0;
 try{
  if((await readLock(dir))?.alive)throw new RuntimeBlocked("An existing worker is active; stop it before starting supervision.");
  while(!abort.signal.aborted){
   const start=Date.now(),exit=await run();
   if(exit.code===0||abort.signal.aborted)return 0;
   if((await readLock(dir))?.alive)throw new RuntimeBlocked("Worker lock still active; watchdog will not start a duplicate.");
   const info=await runtimeInfo(dir);
   if(info.state==="revoked"||info.state==="blocked")return 1;
   if(Date.now()-start>=300000)failures=0;
   if(++failures>5)throw new RuntimeBlocked("Watchdog stopped after repeated worker failures; inspect logs.");
   console.log("Worker exited unexpectedly; watchdog retry "+failures+"/5.");
   try{await wait(Math.min(30000,1000*2**failures),undefined,{signal:abort.signal});}catch(e){if(!abort.signal.aborted)throw e;}
  }
  return 0;
 }finally{clearInterval(timer);process.removeListener("SIGINT",stop);process.removeListener("SIGTERM",stop);await lease.release();}
}
