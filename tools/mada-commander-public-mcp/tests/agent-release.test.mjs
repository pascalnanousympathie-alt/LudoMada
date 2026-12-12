import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {gzipSync} from "node:zlib";
import {checkRelease,stageRelease,cachedRelease,verifyArchive,installRelease} from "../lib/agent-release.mjs";
import {acquireLock,writePrivate} from "../lib/agent-runtime.mjs";

const base="https://release.invalid",name="mada-commander-agent";
function fixture(version,scripts){
 const data=Buffer.from(JSON.stringify({name,version,bin:{"mada-commander":"agent.mjs"},...(scripts?{scripts}:{})}));
 const h=Buffer.alloc(512);h.write("package/package.json");h.write(data.length.toString(8).padStart(11,"0")+"\0",124);h[156]=48;
 const bytes=gzipSync(Buffer.concat([h,data,Buffer.alloc((512-data.length%512)%512),Buffer.alloc(1024)]));
 const manifest={name,version,filename:name+"-"+version+".tgz",sha256:createHash("sha256").update(bytes).digest("hex"),bytes:bytes.length,catalogueCount:190};
 return {bytes,manifest};
}
function serve(f){return async(url,opts)=>{
 assert.equal(opts.redirect,"error");assert.equal(opts.credentials,"omit");assert.equal(opts.headers,undefined);
 if(url===base+"/downloads/agent-release.json")return new Response(JSON.stringify(f.manifest));
 assert.equal(url,base+"/downloads/"+f.manifest.filename);return new Response(f.bytes);
};}
test("release validation rejects wrong origins, digest, identity and scripts",async()=>{
 const f=fixture("0.1.3");
 assert.deepEqual(await checkRelease(base,{fetchImpl:serve(f)}),f.manifest);
 await assert.rejects(checkRelease("http://release.invalid",{fetchImpl:serve(f)}),/HTTPS/);
 await assert.rejects(checkRelease(base+"/extra",{fetchImpl:serve(f)}),/HTTPS/);
 assert.throws(()=>verifyArchive(f.bytes,{...f.manifest,sha256:"0".repeat(64)}),/checksum/);
 assert.throws(()=>verifyArchive(f.bytes,{...f.manifest,version:"0.1.4",filename:name+"-0.1.4.tgz"}),/identity/);
 const bad=fixture("0.1.3",{postinstall:"test"});assert.throws(()=>verifyArchive(bad.bytes,bad.manifest),/scripts/);
});
test("cache verifies origin, digest, immutable version, and tampering",async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mada-release-test-"));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const f=fixture("0.1.3");
 await stageRelease(dir,base,{fetchImpl:serve(f)});
 const c=await cachedRelease(dir,base,"0.1.3");assert.deepEqual(c.manifest,f.manifest);
 await assert.rejects(cachedRelease(dir,"https://other.invalid","0.1.3"),/cached release/);
 const other=fixture("0.1.3",{postinstall:"test"});await assert.rejects(stageRelease(dir,base,{fetchImpl:serve(other)}),/digest changed/);
 await fs.writeFile(c.file,"changed");await assert.rejects(cachedRelease(dir,base,"0.1.3"),/checksum/);
});
test("confirmed update and rollback, restoration and worker exclusion",async t=>{
 const home=await fs.mkdtemp(path.join(os.tmpdir(),"mada-update-test-"));t.after(()=>fs.rm(home,{recursive:true,force:true}));
 const dir=path.join(home,"state"),platform=process.platform,localAppData=home;
 const installedDir=platform==="win32"?path.join(home,"MadaCommander","node_modules",name):path.join(home,".local","lib","node_modules",name);
 await fs.mkdir(installedDir,{recursive:true});
 const old=fixture("0.1.2"),next=fixture("0.1.3");
 await stageRelease(dir,base,{fetchImpl:serve(old)});await stageRelease(dir,base,{fetchImpl:serve(next)});
 async function set(v){await fs.writeFile(path.join(installedDir,"package.json"),JSON.stringify({name,version:v}));await fs.writeFile(path.join(installedDir,"tool-catalog.json"),JSON.stringify({version:v,tools:Array.from({length:190},(_,i)=>i)}));}
 await set("0.1.2");let installs=[];
 const options={dir,base,version:"0.1.3",action:"apply",confirmed:true,installedDir,current:"0.1.2",home,platform,localAppData,install:async file=>{installs.push(path.basename(file));await set(path.basename(file).includes("0.1.3")?"0.1.3":"0.1.2");}};
 await assert.rejects(installRelease({...options,confirmed:false}),/confirm/);
 if(process.getuid?.()===0){await assert.rejects(installRelease(options),/normal user/);return;}
 const l=await acquireLock(dir,"worker");try{await assert.rejects(installRelease(options),/active/);}finally{await l.release();}
 await writePrivate(path.join(dir,"job-journal.json"),{jobId:"pending"});
 await assert.rejects(installRelease(options),/Reconcile/);await fs.unlink(path.join(dir,"job-journal.json"));
 assert.equal((await installRelease(options)).installed,"0.1.3");
 assert.equal((await installRelease({...options,action:"rollback",current:"0.1.3",version:"0.1.2"})).installed,"0.1.2");
 await assert.rejects(installRelease({...options,install:async file=>{if(path.basename(file).includes("0.1.3"))throw Error("fixture failed");await set("0.1.2");}}),/restored and verified/);
 assert.equal(JSON.parse(await fs.readFile(path.join(installedDir,"package.json"),"utf8")).version,"0.1.2");
 assert.equal(installs.length,2);
});
