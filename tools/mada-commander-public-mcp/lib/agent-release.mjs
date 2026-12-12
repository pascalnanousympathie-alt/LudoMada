import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {gunzipSync} from "node:zlib";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {privateDirectory,readPrivate,writePrivate,acquireLock,RuntimeBlocked} from "./agent-runtime.mjs";

const NAME="mada-commander-agent",MAX=20*1024*1024;
const semver=v=>typeof v==="string"&&/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(v);
export function releaseManifest(m){
 if(!m||m.name!==NAME||!semver(m.version)||m.filename!==NAME+"-"+m.version+".tgz"||
 !/^[a-f0-9]{64}$/.test(m.sha256)||!Number.isSafeInteger(m.bytes)||m.bytes<=0||m.bytes>MAX||m.catalogueCount!==190)
  throw new RuntimeBlocked("Invalid release manifest.");
 return {name:NAME,version:m.version,filename:m.filename,sha256:m.sha256,bytes:m.bytes,catalogueCount:190};
}
function origin(base){
 const u=new URL(base);
 if(u.protocol!=="https:"||u.origin!==base||u.username||u.password)throw new RuntimeBlocked("Updates require the paired HTTPS origin.");
 return u.origin;
}
async function bounded(url,max,fetchImpl){
 const response=await fetchImpl(url,{redirect:"error",credentials:"omit",signal:AbortSignal.timeout(20000)});
 if(!response.ok||!response.body){await response.body?.cancel().catch(()=>{});throw new RuntimeBlocked("Release download unavailable.");}
 let size=0;const chunks=[];
 for await(const c of response.body){size+=c.length;if(size>max)throw new RuntimeBlocked("Release download exceeds its limit.");chunks.push(Buffer.from(c));}
 return Buffer.concat(chunks,size);
}
export async function checkRelease(base,{fetchImpl=fetch}={}){
 const data=await bounded(origin(base)+"/downloads/agent-release.json",16384,fetchImpl);
 let m;try{m=JSON.parse(data.toString("utf8"));}catch{throw new RuntimeBlocked("Invalid release manifest JSON.");}
 return releaseManifest(m);
}
export function verifyArchive(bytes,manifest){
 const m=releaseManifest(manifest);
 if(bytes.length!==m.bytes||createHash("sha256").update(bytes).digest("hex")!==m.sha256)throw new RuntimeBlocked("Release checksum or size mismatch.");
 const tar=gunzipSync(bytes,{maxOutputLength:128*1024*1024});
 let found=null;
 for(let i=0;i+512<=tar.length;){
  const h=tar.subarray(i,i+512);if(h.every(v=>v===0))break;
  const name=h.subarray(0,100).toString().split("\0")[0];
  const raw=h.subarray(124,136).toString().replace(/\0/g,"").trim();
  if(!/^[0-7]+$/.test(raw))throw new RuntimeBlocked("Unsupported release archive header.");
  const size=parseInt(raw,8),start=i+512;
  if(!Number.isSafeInteger(size)||size<0||start+size>tar.length)throw new RuntimeBlocked("Invalid release archive size.");
  if(name==="package/package.json"){
   if(found||size>65536||![0,48].includes(h[156]))throw new RuntimeBlocked("Invalid package metadata entry.");
   found=JSON.parse(tar.subarray(start,start+size).toString());
  }
  i=start+Math.ceil(size/512)*512;
 }
 if(!found||found.name!==NAME||found.version!==m.version||found.bin?.["mada-commander"]!=="agent.mjs"||
 Object.keys(found.scripts||{}).length)throw new RuntimeBlocked("Release package identity or scripts rejected.");
 return m;
}
async function cache(dir){
 await privateDirectory(dir);const d=path.join(dir,"releases");await privateDirectory(d);return d;
}
async function readArchive(file,max){
 const s=await fs.lstat(file);
 if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>max||
 (process.platform!=="win32"&&(s.uid!==process.getuid()||(s.mode&0o077)!==0)))throw new RuntimeBlocked("Unsafe cached release.");
 const h=await fs.open(file,"r");try{
  const a=await h.stat();if(a.ino!==s.ino||a.dev!==s.dev||a.size!==s.size)throw new RuntimeBlocked("Cached release changed.");
  return await h.readFile();
 }finally{await h.close();}
}
export async function cachedRelease(dir,base,version){
 if(!semver(version))throw new RuntimeBlocked("Invalid release version.");
 const d=await cache(dir),record=await readPrivate(path.join(d,version+".json"));
 if(!record||record.origin!==origin(base))throw new RuntimeBlocked("Verified cached release required.");
 const manifest=releaseManifest(record.manifest);
 if(manifest.version!==version)throw new RuntimeBlocked("Cached release version mismatch.");
 const file=path.join(d,manifest.filename);
 verifyArchive(await readArchive(file,MAX),manifest);
 return {manifest,file};
}
export async function stageRelease(dir,base,{fetchImpl=fetch}={}){
 const m=await checkRelease(base,{fetchImpl}),d=await cache(dir),lock=await acquireLock(dir,"release");
 try{
  const meta=path.join(d,m.version+".json"),old=await readPrivate(meta);
  if(old){
   const c=await cachedRelease(dir,base,m.version);
   if(c.manifest.sha256!==m.sha256)throw new RuntimeBlocked("Published version digest changed; refusing replacement.");
   return c.manifest;
  }
  const bytes=await bounded(origin(base)+"/downloads/"+m.filename,m.bytes,fetchImpl);
  verifyArchive(bytes,m);
  const file=path.join(d,m.filename);
  try{await fs.writeFile(file,bytes,{flag:"wx",mode:0o600});}
  catch(e){if(e.code!=="EEXIST")throw e;verifyArchive(await readArchive(file,MAX),m);}
  await writePrivate(meta,{origin:origin(base),manifest:m});
  return m;
 }finally{await lock.release();}
}
export async function autoCheckRelease(dir,base,current){
 if(!base.startsWith("https://"))return;
 try{
  const file=path.join(dir,"release-check.json"),old=await readPrivate(file);
  if(old?.origin===base&&old?.installed===current&&Date.now()-old.checkedAt<86400000)return;
  const m=await checkRelease(base);
  await writePrivate(file,{origin:base,installed:current,available:m.version,checkedAt:Date.now()});
  if(m.version!==current)console.log("Release "+m.version+" advertised. Use update check/stage; installation requires confirmation.");
 }catch{console.log("Release check unavailable; continuing with the installed version.");}
}
function compare(a,b){
 const x=a.split(".").map(Number),y=b.split(".").map(Number);
 for(let i=0;i<3;i++)if(x[i]!==y[i])return Math.sign(x[i]-y[i]);return 0;
}
// Do not propagate child output, command lines, error messages, paths or
// environment data. A termination signal does not by itself prove a timeout.
function releaseFailure(stage,error){
 const signal=error?.signal,code=error?.code;
 if(["SIGTERM","SIGKILL","SIGINT","SIGABRT"].includes(signal))return stage+": signal="+signal;
 if(Number.isSafeInteger(code)&&code>=0&&code<=255)return stage+": exit="+code;
 if(["EACCES","EPERM","ENOENT","ENOSPC","ENOMEM","EMFILE","ENFILE","EIO","ETIMEDOUT","ERR_CHILD_PROCESS_STDIO_MAXBUFFER"].includes(code))return stage+": code="+code;
 return stage+": failed";
}
export async function installRelease({dir,base,version,action,confirmed=false,installedDir,current,home=os.homedir(),platform=process.platform,localAppData=process.env.LOCALAPPDATA,install}){
 if(!confirmed||!["apply","rollback"].includes(action))throw new RuntimeBlocked("Explicit --confirm required.");
 if(!semver(current)||!semver(version)||(action==="apply"?compare(version,current)<=0:compare(version,current)>=0))throw new RuntimeBlocked("Release direction or version invalid.");
 if(platform!=="win32"&&process.getuid?.()===0)throw new RuntimeBlocked("Run as a normal user.");
 if(platform==="win32"&&!localAppData)throw new RuntimeBlocked("LOCALAPPDATA required.");
 const prefix=platform==="win32"?path.join(localAppData,"MadaCommander"):path.join(home,".local");
 const expected=path.join(prefix,...(platform==="win32"?["node_modules",NAME]:["lib","node_modules",NAME]));
 if(path.resolve(installedDir)!==path.resolve(expected)||await fs.realpath(expected)!==path.resolve(expected))throw new RuntimeBlocked("Use the standard installed per-user package, not a source checkout or linked package.");
 const supervisor=await acquireLock(dir,"supervisor");
 try{
  const worker=await acquireLock(dir,"worker");
  try{
   const lease=await acquireLock(dir,"release");
   try{
    if(await readPrivate(path.join(dir,"job-journal.json")))throw new RuntimeBlocked("Reconcile the pending job before changing releases.");
    const before=await cachedRelease(dir,base,current),target=await cachedRelease(dir,base,version);
    const runner=install|| (async(file)=>{
     const args=["install","--global","--prefix",prefix,"--offline","--ignore-scripts","--no-audit","--no-fund",file];
     // Android/Termux can require more time for real offline bundled installs.
     // Keep a finite bound; Linux/macOS/Windows retain the original limit.
     const installTimeoutMs=platform==="android"?300000:120000;
     const run=promisify(execFile);
     if(platform==="win32"){
      const cli=path.join(path.dirname(process.execPath),"node_modules","npm","bin","npm-cli.js");
      await fs.access(cli);await run(process.execPath,[cli,...args],{cwd:home,timeout:installTimeoutMs,windowsHide:true});
     }else await run("npm",args,{cwd:home,timeout:installTimeoutMs});
    });
    const verify=async(v)=>{
     const p=JSON.parse(await fs.readFile(path.join(expected,"package.json"),"utf8"));
     const catalogue=JSON.parse(await fs.readFile(path.join(expected,"tool-catalog.json"),"utf8"));
     if(p.name!==NAME||p.version!==v||catalogue.version!==v||catalogue.tools?.length!==190)throw new RuntimeBlocked("Installed release verification failed.");
    };
    await verify(current);
    let stage="install";
    try{await runner(target.file);stage="verify";await verify(version);}
    catch(error){
     const targetFailure=releaseFailure(stage,error);
     let restoreStage="cache";
     try{await cachedRelease(dir,base,current);restoreStage="install";await runner(before.file);restoreStage="verify";await verify(current);}
     catch(restoreError){
      throw new RuntimeBlocked("Installation and automatic restoration failed. Leave worker stopped and inspect the cached archives. (target "+targetFailure+"; restoration "+releaseFailure(restoreStage,restoreError)+").");
     }
     throw new RuntimeBlocked("Installation failed; previous release restored and verified. (target "+targetFailure+").");
    }
    return {installed:version,previous:current,action,restartRequired:true};
   }finally{await lease.release();}
  }finally{await worker.release();}
 }finally{await supervisor.release();}
}

/** Upgrade the exact legacy Termux release using a separately installed,
 * trusted candidate. Reuse the normal verified cache and release transaction. */
export async function migrateLegacyRelease({dir,base,helperDir,confirmed=false,home=os.homedir(),platform=process.platform,install}){
 if(!confirmed||platform!=="android")throw new RuntimeBlocked("Legacy migration is Android-only and requires explicit --confirm.");
 const prefix=path.join(home,".local");
 const installedDir=path.join(prefix,"lib","node_modules",NAME);
 const helperReal=await fs.realpath(helperDir),prefixReal=await fs.realpath(prefix);
 if(helperReal===prefixReal||helperReal.startsWith(prefixReal+path.sep))
  throw new RuntimeBlocked("Use a separate verified candidate installation outside the standard prefix.");
 const pkg=JSON.parse(await fs.readFile(path.join(helperReal,"package.json"),"utf8"));
 const catalogue=JSON.parse(await fs.readFile(path.join(helperReal,"tool-catalog.json"),"utf8"));
 if(pkg.name!==NAME||pkg.version!=="0.1.4"||catalogue.version!==pkg.version||
  !Array.isArray(catalogue.tools)||catalogue.tools.length!==190||
  new Set(catalogue.tools.map(t=>t.name)).size!==190)
  throw new RuntimeBlocked("Use the verified v0.1.4 migration candidate.");
 return installRelease({dir,base,version:pkg.version,action:"apply",confirmed:true,installedDir,
  current:"0.1.3",home,platform,install});
}
