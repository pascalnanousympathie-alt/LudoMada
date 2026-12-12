import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { runExtra } from "../lib/workspace.mjs";
import { validateExtra } from "../lib/catalog.mjs";

async function setup(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mada-engineering-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.mkdir(path.join(root,"src"));
  await fs.mkdir(path.join(root,"node_modules"));
  await fs.writeFile(path.join(root,"package.json"),"{}");
  await fs.writeFile(path.join(root,"src","module.ts"),"export function renderScene() {}\nconst other = renderScene();\nconst renderSceneExtra = 1;\n");
  await fs.writeFile(path.join(root,"src","helper.py"),"def helper():\n    return None\n");
  await fs.writeFile(path.join(root,"node_modules","ignored.js"),"function ignored() {}");
  await fs.writeFile(path.join(root,".env"),"FIXTURE=not-for-read");
  const call=(op,args={})=>runExtra({projectId:"demo",path:root},{op,args});
  return {root,call};
}

test("bounded project inventory and lexical index exclude protected directories",async(t)=>{
  const {root,call}=await setup(t);
  await fs.symlink(path.join(root,"src"),path.join(root,"linked"));
  const info=await call("project_analyze",{directory:"."});
  assert.ok(info.detectedToolchains.includes("Node.js"));
  assert.equal(info.files,3);
  assert.equal(info.truncated,false);
  const index=await call("code_index",{directory:".",limit:50});
  assert.equal(index.mode,"lexical");
  assert.ok(index.hits.some(hit=>hit.name==="renderScene" && hit.line===1));
  assert.ok(index.hits.some(hit=>hit.name==="helper" && hit.line===1));
  assert.ok(!index.hits.some(hit=>hit.name==="ignored"));
  const refs=await call("find_references",{directory:".",identifier:"renderScene",limit:50});
  assert.deepEqual(refs.hits.map(hit=>hit.line),[1,2]);
  assert.equal((await call("code_index",{directory:".",limit:1})).truncated,true);
  await assert.rejects(call("find_references",{directory:".",identifier:".*",limit:10}));
  await assert.rejects(call("project_analyze",{directory:"../"}));
  await assert.rejects(call("project_analyze",{directory:"node_modules"}));
  assert.equal(validateExtra("mada_code_index",{directory:".",limit:0},true),false);
});

test("binary digest streams a 2 MiB artifact, rejects links and protected paths",async(t)=>{
  const {root,call}=await setup(t);
  const bytes=Buffer.alloc(2*1024*1024,0x4d);
  await fs.writeFile(path.join(root,"asset.png"),bytes);
  const result=await call("binary_checksum",{relativeFile:"asset.png"});
  assert.equal(result.bytes,bytes.length);
  assert.equal(result.sha256,createHash("sha256").update(bytes).digest("hex"));
  assert.equal(Object.hasOwn(result,"content"),false);
  await fs.symlink(path.join(root,"asset.png"),path.join(root,"linked.png"));
  await assert.rejects(call("binary_checksum",{relativeFile:"linked.png"}));
  await assert.rejects(call("binary_checksum",{relativeFile:".env"}));
  await assert.rejects(call("binary_checksum",{relativeFile:"../asset.png"}));
  await assert.rejects(call("binary_checksum",{relativeFile:"package.json"}));
});

test("toolchain inventory is bounded and reports only availability",async(t)=>{
  const {call}=await setup(t);
  const inventory=await call("toolchain_capabilities");
  assert.equal(inventory.platform,process.platform);
  assert.equal(inventory.architecture,process.arch);
  assert.ok(inventory.tools.length>=20);
  assert.ok(inventory.tools.every(x=>Object.keys(x).length===2 && typeof x.available==="boolean"));
  assert.ok(inventory.tools.some(x=>x.name==="node" && x.available));
});
