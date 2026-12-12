import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {fileURLToPath,pathToFileURL} from "node:url";
import {randomUUID} from "node:crypto";
import {buildAgentPackage} from "./build-agent-package.mjs";
import {stageRelease,cachedRelease} from "../lib/agent-release.mjs";
import {PUBLIC_TOOLS} from "../lib/tools.mjs";

// Build an actual prior candidate, not a fake package or a mocked npm install.
// The pinned commit must already be available locally (CI fetches only this SHA).
const BASELINE="6dc98b01ff227755bebc1bddc9155b3ac7ddcd37";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),run=promisify(execFile);
const scratch=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"mada-real-release-")));
const home=path.join(scratch,"home"),downloads=path.join(scratch,"downloads"),oldTree=path.join(scratch,"baseline");
const win=process.platform==="win32",prefix=win?path.join(home,"MadaCommander"):path.join(home,".local");
// The Android fixture performs the same real offline npm installs on slower storage.
// Keep the native CI bounds unchanged and never bypass digest/confirmation checks.
const baselineBuildTimeoutMs=process.platform==="android"?420000:180000;
const offlineInstallTimeoutMs=process.platform==="android"?300000:120000;
// The CLI wrapper must accommodate an install plus bounded automatic restoration.
const cliTimeoutMs=process.platform==="android"?660000:180000;
const checkpoint=stage=>console.log("RELEASE_FIXTURE_STAGE",stage);
const installed=path.join(prefix,...(win?["node_modules","mada-commander-agent"]:["lib","node_modules","mada-commander-agent"]));
const state=path.join(home,".config","mada-commander");
const base="https://release.invalid";
const npm=process.env.npm_execpath;
if(!npm)throw Error("Run through npm run test:release.");
try{
 await fs.mkdir(home,{mode:0o700});await fs.mkdir(oldTree);
 const env={HOME:home,USERPROFILE:home,LOCALAPPDATA:home,PATH:process.env.PATH,NODE_ENV:"test",
  npm_config_cache:path.join(scratch,"empty-cache"),npm_config_userconfig:path.join(scratch,"no-user-npmrc"),
  npm_config_globalconfig:path.join(scratch,"no-global-npmrc")};
 for(const k of ["PREFIX","LD_LIBRARY_PATH","ANDROID_ROOT","ANDROID_DATA","TMPDIR","SystemRoot","WINDIR","TEMP","TMP","ComSpec","PATHEXT","APPDATA"])if(process.env[k])env[k]=process.env[k];
 const archive=path.join(scratch,"baseline.tar");
 await run("git",["archive","--format=tar","--output="+archive,BASELINE,"tools/mada-commander-public-mcp"],{cwd:path.resolve(root,"../.."),timeout:60000});
 await run("tar",["-xf",archive,"-C",oldTree],{cwd:scratch,timeout:60000});
 const oldRoot=path.join(oldTree,"tools","mada-commander-public-mcp");
 // Both candidates have the same pinned worker dependency closure.
 const locks=await Promise.all([root,oldRoot].map(async d=>JSON.parse(await fs.readFile(path.join(d,"package-lock.json"),"utf8")).packages));
 for(const k of Object.keys(locks[1]).filter(k=>k))assert.deepEqual(locks[0][k],locks[1][k],k);
 await fs.symlink(path.join(root,"node_modules"),path.join(oldRoot,"node_modules"),win?"junction":"dir");
 const oldDownloads=path.join(scratch,"old-downloads");
 const oldBuilderPath=path.join(oldRoot,"scripts","build-agent-package.mjs");
 if(process.platform==="android"){
  // Only the scratch historical BUILD script changes; its packaged runtime,
  // dependency closure and all integrity assertions remain exactly historical.
  const oldSource=await fs.readFile(oldBuilderPath,"utf8");
  const marker="cwd: stage, timeout: 120000,";
  assert.equal(oldSource.split(marker).length,3,"Pinned baseline pack bounds changed");
  await fs.writeFile(oldBuilderPath,oldSource.replaceAll(marker,"cwd: stage, timeout: 300000,"));
 }
 const oldBuilder=pathToFileURL(oldBuilderPath).href;
 checkpoint("baseline_pack");
 const builderCode="import {buildAgentPackage} from "+JSON.stringify(oldBuilder)+";await buildAgentPackage(process.argv[1]);";
 await run(process.execPath,["--input-type=module","-e",builderCode,oldDownloads],{cwd:oldRoot,env:{...env,npm_execpath:npm},timeout:baselineBuildTimeoutMs,maxBuffer:4*1024*1024});
 const old=JSON.parse(await fs.readFile(path.join(oldDownloads,"agent-release.json"),"utf8"));
 assert.equal(old.version,"0.1.3");
 checkpoint("candidate_pack");
 const next=await buildAgentPackage(downloads);
 assert.notEqual(old.version,next.version);
 const serve=(m,dir)=>async(url,opts)=>{
  assert.equal(opts.redirect,"error");assert.equal(opts.credentials,"omit");assert.equal(opts.headers,undefined);
  if(url===base+"/downloads/agent-release.json")return new Response(JSON.stringify(m));
  assert.equal(url,base+"/downloads/"+m.filename);
  return new Response(await fs.readFile(path.join(dir,m.filename)));
 };
 checkpoint("verified_release_cache");
 await stageRelease(state,base,{fetchImpl:serve(old,oldDownloads)});
 await stageRelease(state,base,{fetchImpl:serve(next,downloads)});
 const oldCache=await cachedRelease(state,base,old.version);
 const nextCache=await cachedRelease(state,base,next.version);
 assert.equal(nextCache.manifest.sha256,next.sha256);
 // Actual offline per-user npm install, with an empty isolated cache.
 checkpoint("baseline_install");
 await run(process.execPath,[npm,"install","--global","--prefix",prefix,"--offline","--ignore-scripts","--no-audit","--no-fund",oldCache.file],{cwd:home,env,timeout:offlineInstallTimeoutMs,maxBuffer:1024*1024});
 const agent=path.join(installed,"agent.mjs"),cfg=path.join(state,"agent.json");
 const config=JSON.stringify({agentId:randomUUID(),agentToken:randomUUID(),serverBaseUrl:base,projects:[]})+"\n";
 await fs.writeFile(cfg,config,{mode:0o600,flag:"wx"});
 const cli=async(...args)=>run(process.execPath,[agent,...args],{cwd:home,env,timeout:cliTimeoutMs,maxBuffer:4*1024*1024});
 const verify=async version=>{
  assert.equal((await cli("version")).stdout.trim(),version);
  const doctor=JSON.parse((await cli("doctor")).stdout);
  assert.equal(doctor.catalogueCount,190);assert.equal(doctor.pairingConfigPresent,true);
  const cat=JSON.parse(await fs.readFile(path.join(installed,"tool-catalog.json"),"utf8"));
  assert.deepEqual(cat.tools,PUBLIC_TOOLS.map(({name,description,inputSchema,annotations})=>({name,description,inputSchema,annotations})));
  assert.equal(await fs.readFile(cfg,"utf8"),config);
  await assert.rejects(()=>fs.stat(path.join(installed,"agent.json")),{code:"ENOENT"});
 };
 checkpoint("baseline_verify");
 await verify(old.version);
 // CLI must refuse implicit release installation.
 await assert.rejects(()=>cli("update","apply",next.version),/--confirm/);
 checkpoint("update");
 let updated;
 if(process.platform==="android"){
  // The legacy runtime has its own 120s installer deadline. Install the
  // verified candidate in a separate scratch prefix and exercise its explicit
  // migration command without modifying the historical baseline runtime.
  checkpoint("legacy_helper_install");
  const helperPrefix=path.join(scratch,"migration-helper");
  await run(process.execPath,[npm,"install","--global","--prefix",helperPrefix,"--offline","--ignore-scripts","--no-audit","--no-fund",nextCache.file],{cwd:home,env,timeout:offlineInstallTimeoutMs,maxBuffer:1024*1024});
  const helperAgent=path.join(helperPrefix,"lib","node_modules","mada-commander-agent","agent.mjs");
  const helperCli=async(...args)=>run(process.execPath,[helperAgent,...args],{cwd:home,env,timeout:cliTimeoutMs,maxBuffer:4*1024*1024});
  assert.equal((await helperCli("version")).stdout.trim(),next.version);
  await assert.rejects(()=>helperCli("migrate-legacy"),/--confirm/);
  checkpoint("legacy_migrate");
  updated=JSON.parse((await helperCli("migrate-legacy","--confirm")).stdout);
 }else{
  updated=JSON.parse((await cli("update","apply",next.version,"--confirm")).stdout);
 }
 assert.equal(updated.installed,next.version);await verify(next.version);
 const plan=JSON.parse((await cli("autostart","plan")).stdout);
 const expected=win?"task":process.platform==="darwin"?"launchd":process.platform==="android"||env.PREFIX==="/data/data/com.termux/files/usr"?"termux":"systemd";
 assert.equal(plan.manager,expected);assert.match(plan.note,/Review only/);
 // Native parsing on macOS; no registration or launch. Windows plan is
 // generated using the actual current SID and verified by the XML unit tests.
 if(process.platform==="darwin"){
  const file=path.join(scratch,"fixture.plist");await fs.writeFile(file,plan.definition);
  await run("plutil",["-lint",file],{env,timeout:10000});
 }
 checkpoint("rollback");
 const rolled=JSON.parse((await cli("rollback",old.version,"--confirm")).stdout);
 assert.equal(rolled.installed,old.version);await verify(old.version);
 console.log("REAL_RELEASE_INSTALL_UPDATE_ROLLBACK_VERIFIED",JSON.stringify({platform:process.platform,from:old.version,to:next.version,rollback:old.version,tools:190,configurationPreserved:true,offline:true,legacyMigration:process.platform==="android",startupPlan:expected,nativeStartupRegistered:false}));
}finally{
 // Unlink the test junction/symlink explicitly before deleting the scratch tree.
 await fs.unlink(path.join(oldTree,"tools","mada-commander-public-mcp","node_modules")).catch(e=>{if(e.code!=="ENOENT")throw e;});
 await fs.rm(scratch,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
