import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {runExtra} from "../lib/workspace.mjs";
test("real C C++ Rust Java Wasm builds and Python AST operations",async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"mada-native-local-"));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const previous=process.env.MADA_ENABLE_NATIVE_BUILD;
 t.after(()=>{if(previous===undefined)delete process.env.MADA_ENABLE_NATIVE_BUILD;else process.env.MADA_ENABLE_NATIVE_BUILD=previous;});
 const project={agentId:"test",projectId:"native-local",path:root},call=(op,args)=>runExtra(project,{op,args});
 const sources={
  "main.c":"#include <stdio.h>\nint main(void){puts(\"Mada C\");return 0;}\n",
  "main.cpp":"#include <iostream>\nint main(){std::cout << \"Mada C++\";return 0;}\n",
  "main.rs":"fn main(){println!(\"Mada Rust\");}\n",
  "Mada.java":"public class Mada { public static void main(String[] args) { System.out.println(\"Mada Java\"); } }\n",
  "wasm.c":"int mada_add(int a, int b) { return a+b; }\n",
  "source.py":"import math\nfrom pathlib import Path\nfrom .helper import value\nraise RuntimeError('not executed by parser')\n",
  "bad.c":"int main( {",
  "bad.py":"def missing(:\n"
 };
 for(const [name,text] of Object.entries(sources))await fs.writeFile(path.join(root,name),text);
 delete process.env.MADA_ENABLE_NATIVE_BUILD;
 await assert.rejects(()=>call("software_c_check",{relativeFile:"main.c"}),/opt-in/);
 process.env.MADA_ENABLE_NATIVE_BUILD="1";
 for(const [lang,file] of [["c","main.c"],["cpp","main.cpp"],["rust","main.rs"],["java","Mada.java"]]){
  await t.test("software_"+lang+"_check",async()=>{const r=await call("software_"+lang+"_check",{relativeFile:file});assert.equal(r.ok,true);assert.equal(r.built,false);});
 }
 assert.equal((await call("software_c_check",{relativeFile:"bad.c"})).ok,false);
 const ext=process.platform==="win32"?".exe":".bin";
 for(const [lang,file,destination,extra] of [
  ["c","main.c","compiled-c"+ext,{}],["cpp","main.cpp","compiled-cpp"+ext,{}],["rust","main.rs","compiled-rust"+ext,{}],
  ["java","Mada.java","compiled.jar",{mainClass:"Mada"}],["wasm","wasm.c","compiled.wasm",{}]
 ]){
  await t.test("software_"+lang+"_build",async()=>{
   const r=await call("software_"+lang+"_build",{relativeFile:file,destination,...extra});assert.equal(r.ok,true);assert.equal(r.built,true);assert.equal(r.executed,false);
   const b=await fs.readFile(path.join(root,destination));assert.equal(r.bytes,b.length);assert.equal(r.sha256,createHash("sha256").update(b).digest("hex"));
   if(lang==="java"){const info=await call("software_jar_info",{relativeFile:destination});assert.equal(info.classes,1);assert.equal(info.manifest,true);}
   else {const info=await call("software_binary_info",{relativeFile:destination});assert.ok(["ELF","PE","Mach-O","WebAssembly"].includes(info.format));}
   if(lang==="wasm"){const {instance}=await WebAssembly.instantiate(b);assert.equal(instance.exports.mada_add(2,3),5);}
  });
 }
 const py=await call("software_python_check",{relativeFile:"source.py"});assert.equal(py.valid,true);
 const imports=await call("software_python_imports",{relativeFile:"source.py"});assert.ok(imports.imports.some(x=>x.module==="pathlib"));assert.ok(imports.imports.some(x=>x.module===".helper"));
 assert.equal((await call("software_python_check",{relativeFile:"bad.py"})).valid,false);
 await assert.rejects(()=>call("software_c_build",{relativeFile:"main.c",destination:"compiled-c"+ext}));
 await assert.rejects(()=>call("software_c_build",{relativeFile:"main.c",destination:"../escape"+ext}));
 console.log("NATIVE_FACTORY_OPERATIONS_VERIFIED");
});
