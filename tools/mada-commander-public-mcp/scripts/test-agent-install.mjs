import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {fileURLToPath} from "node:url";
import {PUBLIC_TOOLS} from "../lib/tools.mjs";
import {buildAgentPackage} from "./build-agent-package.mjs";

const run=promisify(execFile), root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scratch=await fs.mkdtemp(path.join(os.tmpdir(),"mada-agent-install-test-"));
const downloads=path.join(scratch,"downloads"), prefix=path.join(scratch,"prefix"), home=path.join(scratch,"home");
const npm=process.env.npm_execpath;
try {
 await fs.mkdir(home,{mode:0o700});
 const manifest=await buildAgentPackage(downloads);
 const archive=path.join(downloads,manifest.filename);
 const bytes=await fs.readFile(archive);
 assert.equal(createHash("sha256").update(bytes).digest("hex"),manifest.sha256);
 const env={...process.env,HOME:home,USERPROFILE:home};
 // Offline install from the already-locked dependency cache. No global system
 // paths or user's existing configuration are modified.
 const args=["install","--global","--prefix",prefix,"--offline","--cache",path.join(scratch,"empty-cache"),"--ignore-scripts","--no-audit","--no-fund",archive];
 if(npm)await run(process.execPath,[npm,...args],{env,timeout:90000});
 else await run("npm",args,{env,timeout:90000});
 const installed=path.join(prefix,process.platform==="win32"?"node_modules":"lib/node_modules","mada-commander-agent");
 const bin=path.join(prefix,process.platform==="win32"?"mada-commander.cmd":"bin/mada-commander");
 assert.ok((await fs.stat(bin)).isFile());
 const agent=path.join(installed,"agent.mjs");
 const cli=async(...a)=>run(process.execPath,[agent,...a],{cwd:scratch,env,timeout:20000,maxBuffer:1024*1024});
 const doctor=JSON.parse((await cli("doctor")).stdout);
 assert.equal(doctor.catalogueCount,190);assert.equal(doctor.supportedNode,true);assert.equal(doctor.pairingConfigPresent,false);
 assert.equal(doctor.optionalConfig.mcp,false);assert.equal(doctor.optionalConfig.ai,false);
 const catalogue=JSON.parse(await fs.readFile(path.join(installed,"tool-catalog.json"),"utf8"));
 assert.deepEqual(catalogue.tools,PUBLIC_TOOLS.map(({name,description,inputSchema,annotations})=>({name,description,inputSchema,annotations})));
 const tools=JSON.parse((await cli("tools")).stdout);assert.equal(tools.tools.length,190);
 assert.equal(JSON.parse((await cli("tools","mada_workspace_write")).stdout).inputSchema.additionalProperties,false);
 for(const blocked of [".env","agent.json","lib/db.mjs","lib/tools.mjs","lib/plans.mjs","api/router.mjs","schema.sql"]){
  await assert.rejects(()=>fs.stat(path.join(installed,blocked)),{code:"ENOENT"});
 }
 await assert.rejects(()=>cli("status"),/not paired/);
 await assert.rejects(()=>cli("pair","http://example.invalid"),/HTTPS/);
 await assert.rejects(()=>cli("pair","https://example.invalid"),/interactive terminal/);
 const cfgDir=path.join(home,".config","mada-commander");await fs.mkdir(cfgDir,{recursive:true,mode:0o700});
 const cfg=path.join(cfgDir,"agent.json");await fs.writeFile(cfg,"{}",{mode:0o600});
 await assert.rejects(()=>cli("pair","https://example.invalid","fixture-code-not-secret"),/configuration already exists/);
 assert.equal(await fs.readFile(cfg,"utf8"),"{}");
 const packageJson=JSON.parse(await fs.readFile(path.join(installed,"package.json"),"utf8"));assert.equal(packageJson.scripts,undefined);
 const lock=JSON.parse(await fs.readFile(path.join(installed,"npm-shrinkwrap.json"),"utf8"));
 assert.equal(packageJson.dependencies.pg,undefined);
 for(const [key,entry] of Object.entries(lock.packages)){
  if(!key)continue;
  const dep=JSON.parse(await fs.readFile(path.join(installed,key,"package.json"),"utf8"));
  assert.equal(dep.version,entry.version);
 }
 assert.equal(lock.packages[""].name,"mada-commander-agent");
 // Reopen the exact deployed landing-page source and verify installation
 // commands contain no private checkout path and pairing commands omit code.
 const html=await fs.readFile(path.join(root,"index.html"),"utf8");
 assert.ok(html.includes("/downloads/agent-release.json")&&html.includes("npm install --global")&&html.includes("npm.cmd install --global"));
 assert.ok(!html.includes("~/LudoMada/tools/mada-commander-public-mcp/agent.mjs"));
 assert.match(html,/pairCommand"\)\.textContent='mada-commander pair "'\+location\.origin\+'"';/);
 console.log("AGENT_INSTALL_VERIFIED",JSON.stringify({version:manifest.version,tools:190,bytes:manifest.bytes,sha256:manifest.sha256,platform:process.platform,offlineInstall:true,privateConfigPreserved:true}));
}finally{
 await fs.rm(scratch,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
