import fs from "node:fs/promises";
import {constants} from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import yauzl from "yauzl";
import {resolveWorkspacePath} from "./agent-operations.mjs";
import {safeSource,scanTree,boundedFile} from "./developer-tools.mjs";
import {redactSensitive} from "./security.mjs";
const fail=message=>{throw Error(message);};
const maxArtifact=64*1024*1024;
const safe=(value,max=240)=>redactSensitive(String(value??""),max);
const EXTENSIONS=new Set([".bin",".exe",".elf",".so",".dylib",".dll",".wasm",".o",".obj"]);
const COMPILERS=new Set(["cc","gcc","clang","c++","g++","clang++","rustc","javac","jar","python3","python"]);
const SHELLS=["bash","sh","zsh","fish","pwsh","powershell","cmd"];
async function findProgram(names){
 const dirs=[...(process.env.JAVA_HOME?[path.join(process.env.JAVA_HOME,"bin")]:[]),...String(process.env.PATH||"").split(path.delimiter).filter(p=>p&&path.isAbsolute(p)).slice(0,80)];
 if(process.platform==="win32"&&process.env.SystemRoot)dirs.push(path.join(process.env.SystemRoot,"System32"),path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0"));
 for(const name of names){for(const dir of dirs){for(const suffix of process.platform==="win32"?[".exe"]:[""]){
  const p=path.join(dir,name+suffix);
  try{if(!(await fs.stat(p)).isFile())continue;await fs.access(p,constants.X_OK);return p;}catch{}
 }}}
 return null;
}
async function invoke(names,args,cwd,{input=null,timeout=45000,outputFile=null}={}){
 if(names.some(n=>!COMPILERS.has(n)))fail("Unapproved native compiler");
 const program=await findProgram(names);if(!program)fail("Required local compiler unavailable: "+names[0]);
 return new Promise((resolve,reject)=>{
  const env={PATH:process.env.PATH,HOME:cwd,TMPDIR:cwd,TMP:cwd,TEMP:cwd,LANG:"C",LC_ALL:"C"};
  for(const k of ["JAVA_HOME","SystemRoot","WINDIR","PREFIX","LD_LIBRARY_PATH","RUSTUP_HOME"])if(process.env[k])env[k]=process.env[k];
  const p=spawn(program,args,{cwd,env,shell:false,windowsHide:true,stdio:[input===null?"ignore":"pipe","pipe","pipe"]});
  let length=0,stdout=[],stderr=[],stopped=false,finished=false;
  const stop=()=>{if(!stopped){stopped=true;p.kill("SIGKILL");}};
  const timer=setTimeout(stop,timeout);
  const monitor=outputFile?setInterval(()=>fs.stat(outputFile).then(s=>{if(s.size>maxArtifact)stop();}).catch(()=>{}),200):null;
  const finish=(e,r)=>{if(finished)return;finished=true;clearTimeout(timer);if(monitor)clearInterval(monitor);e?reject(e):resolve(r);};
  for(const [stream,items] of [[p.stdout,stdout],[p.stderr,stderr]])stream.on("data",b=>{length+=b.length;if(length>65536)stop();else items.push(b);});
  if(input!==null){p.stdin.on("error",()=>{});p.stdin.end(input);}
  p.once("error",()=>finish(Error("Local compiler could not start")));
  p.once("close",code=>stopped?finish(Error("Native command exceeded execution limits")):finish(null,{ok:code===0,exitCode:code,stdout:Buffer.concat(stdout).toString("utf8"),stderr:Buffer.concat(stderr).toString("utf8")}));
 });
}
function diagnostics(result){
 const lines=result.stderr.split(/\r?\n/);
 // Never forward arbitrary compiler output, file contents, absolute paths or
 // preprocessor snippets. The caller gets counts and generic diagnostic kinds.
 return {ok:result.ok,exitCode:result.exitCode,
  errors:lines.filter(l=>/(?:^|\s)(?:fatal error|error)(?:\[[A-Z0-9]+\])?:/i.test(l)).length,
  warnings:lines.filter(l=>/(?:^|\s)warning(?:\[[A-Z0-9]+\])?:/i.test(l)).length,
  note:"Compiler output is not forwarded because diagnostics can contain private source or paths."};
}
async function readBytes(handle,length,offset){
 const b=Buffer.alloc(length);let pos=0;
 while(pos<length){const r=await handle.read(b,pos,length-pos,offset+pos);if(!r.bytesRead)break;pos+=r.bytesRead;}
 return b.subarray(0,pos);
}
const ELF={3:"x86",40:"ARM",62:"x86-64",183:"ARM64",243:"RISC-V"};
const PE={332:"x86",34404:"x86-64",448:"ARM",43620:"ARM64"};
const MACH={7:"x86",16777223:"x86-64",12:"ARM",16777228:"ARM64"};
async function binaryInfo(project,name){
 if(!EXTENSIONS.has(path.extname(name).toLowerCase()))fail("Expected a native binary or Wasm artifact");
 return boundedFile(project,name,maxArtifact,async(h,s)=>{
  const b=await readBytes(h,64,0);let info;
  if(b.length>=20&&b.subarray(0,4).toString("hex")==="7f454c46"){
   if(![1,2].includes(b[4])||![1,2].includes(b[5]))fail("Invalid ELF identification");
   const read=b[5]===1?b.readUInt16LE.bind(b):b.readUInt16BE.bind(b),machine=read(18),type=read(16);
   info={format:"ELF",architecture:ELF[machine]||"unknown",machine,bits:b[4]===2?64:32,byteOrder:b[5]===1?"little":"big",kind:({1:"relocatable",2:"executable",3:"shared-or-PIE",4:"core"})[type]||"unknown"};
  }else if(b.length>=8&&b.subarray(0,4).toString("hex")==="0061736d"){
   info={format:"WebAssembly",version:b.readUInt32LE(4),architecture:"wasm",kind:"module"};
  }else if(b.length>=64&&b.toString("ascii",0,2)==="MZ"){
   const offset=b.readUInt32LE(60);if(offset>1048576||offset+24>s.size)fail("Invalid PE header offset");
   const pe=await readBytes(h,24,offset);if(pe.length!==24||pe.subarray(0,4).toString("hex")!=="50450000")fail("Invalid PE header");
   const machine=pe.readUInt16LE(4),flags=pe.readUInt16LE(22);info={format:"PE",architecture:PE[machine]||"unknown",machine,sections:pe.readUInt16LE(6),kind:flags&0x2000?"DLL":"executable"};
  }else if(b.length>=28&&["feedface","feedfacf","cefaedfe","cffaedfe"].includes(b.subarray(0,4).toString("hex"))){
   const magic=b.subarray(0,4).toString("hex"),little=magic==="cefaedfe"||magic==="cffaedfe",read=little?b.readUInt32LE.bind(b):b.readUInt32BE.bind(b);
   const machine=read(4);info={format:"Mach-O",architecture:MACH[machine]||"unknown",machine,bits:["feedfacf","cffaedfe"].includes(magic)?64:32,byteOrder:little?"little":"big",fileType:read(12)};
  }else if(b.length>=8&&["cafebabe","cafebabf","bebafeca","bfbafeca"].includes(b.subarray(0,4).toString("hex"))){
   const little=["bebafeca","bfbafeca"].includes(b.subarray(0,4).toString("hex"));info={format:"Mach-O universal",architectures:little?b.readUInt32LE(4):b.readUInt32BE(4),kind:"universal"};
  }else fail("Unsupported binary header");
  return {relativeFile:name,bytes:s.size,...info,note:"Header inspection only; not a malware scan or execution test."};
 });
}
async function jarInfo(project,name){
 if(path.extname(name).toLowerCase()!==".jar")fail("Expected JAR artifact");
 return boundedFile(project,name,32*1024*1024,async(h,s)=>{
  const b=await readBytes(h,s.size,0);if(b.length!==s.size)fail("JAR read incomplete");
  return new Promise((resolve,reject)=>{
   yauzl.fromBuffer(b,{lazyEntries:true,strictFileNames:true,decodeStrings:true},(err,z)=>{
    if(err){reject(Error("Invalid JAR archive"));return;}
    let entries=0,classes=0,manifest=false,signedMetadata=false,done=false;const packages=new Set();
    const finish=(e,r)=>{if(done)return;done=true;clearTimeout(timer);z.close();e?reject(e):resolve(r);};
    const timer=setTimeout(()=>finish(Error("JAR inspection deadline exceeded")),6000);
    if(z.entryCount>15000){finish(Error("JAR entry limit exceeded"));return;}
    z.on("error",()=>finish(Error("Invalid JAR directory")));
    z.on("entry",entry=>{
     entries++;const n=entry.fileName;
     if(n==="META-INF/MANIFEST.MF")manifest=true;
     if(/^META-INF\/[^/]+\.(?:SF|RSA|DSA|EC)$/i.test(n))signedMetadata=true;
     if(n.endsWith(".class")){classes++;const d=path.posix.dirname(n);if(/^[A-Za-z0-9_$./-]{1,160}$/.test(d)&&redactSensitive(d,300)===d&&packages.size<50)packages.add(d.replaceAll("/","."));}
     z.readEntry();
    });
    z.on("end",()=>finish(null,{relativeFile:name,bytes:s.size,entries,classes,manifest,signedMetadata,packages:[...packages].sort(),note:"Directory inspection only; signature metadata is not cryptographic verification."}));
    z.readEntry();
   });
  });
 });
}
async function destination(project,name,extension){
 if(path.extname(name).toLowerCase()!==extension)fail("Expected destination extension "+extension);
 const {target}=await resolveWorkspacePath(project,name,{allowMissingLeaf:true});
 try{await fs.lstat(target);fail("Destination already exists");}catch(e){if(e.code!=="ENOENT")throw e;}
 return target;
}
async function hashArtifact(project,name){
 return boundedFile(project,name,maxArtifact,async(h,s)=>{
  const hash=createHash("sha256");let offset=0;const deadline=Date.now()+20000;
  while(offset<s.size){if(Date.now()>deadline)fail("Artifact verification deadline exceeded");const b=await readBytes(h,Math.min(128*1024,s.size-offset),offset);if(!b.length)fail("Artifact read incomplete");hash.update(b);offset+=b.length;}
  return {relativeFile:name,bytes:s.size,sha256:hash.digest("hex")};
 });
}
const PYTHON="import ast, json, sys\nsource = sys.stdin.read(256001)\nif len(source) > 256000:\n    raise SystemExit(2)\ntry:\n    tree = ast.parse(source, filename=\"source.py\")\nexcept SyntaxError as e:\n    print(json.dumps({\"valid\": False, \"line\": e.lineno, \"column\": e.offset, \"message\": e.msg[:180]}))\nelse:\n    imports = []\n    truncated = False\n    nodes = 0\n    for node in ast.walk(tree):\n        nodes += 1\n        if isinstance(node, (ast.Import, ast.ImportFrom)):\n            for alias in node.names:\n                if len(imports) >= 100:\n                    truncated = True\n                    break\n                imports.append({\"module\": (\".\" * node.level + (node.module or \"\")) if isinstance(node, ast.ImportFrom) else alias.name, \"name\": alias.name, \"line\": node.lineno})\n    print(json.dumps({\"valid\": True, \"nodes\": nodes, \"imports\": imports, \"truncated\": truncated}))\n";
let active=0;
async function pythonInspect(project,op,a){
 if(path.extname(a.relativeFile)!==".py")fail("Expected Python source");
 const src=await safeSource(project,a.relativeFile,256000);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mada-python-ast-"));
 try{
  const result=await invoke(["python3","python"],["-I","-S","-c",PYTHON],dir,{input:src.text,timeout:12000});
  if(!result.ok)fail("Python AST parser failed");
  const data=JSON.parse(result.stdout);
  if(!data.valid)return {valid:false,line:data.line,column:data.column,message:safe(data.message,180)};
  if(op==="software_python_check")return {valid:true,nodes:data.nodes};
  return {valid:true,imports:data.imports.map(x=>({module:safe(x.module,160),name:safe(x.name,160),line:x.line})),truncated:data.truncated};
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
async function compile(project,op,a){
 // Native compilers are not an OS sandbox. Building source must be
 // explicitly enabled by the paired device owner; never run the result.
 if(process.env.MADA_ENABLE_NATIVE_BUILD!=="1")fail("Native compiler operations require local agent opt-in");
 const lang=op.includes("_cpp_")?"cpp":op.includes("_rust_")?"rust":op.includes("_java_")?"java":op.includes("_wasm_")?"wasm":"c";
 const ext=lang==="cpp"?".cpp":lang==="rust"?".rs":lang==="java"?".java":".c";
 const check=op.endsWith("_check");
 const file=path.posix.basename(a.relativeFile);
 if(path.posix.extname(file)!==ext||!(/^[A-Za-z_][A-Za-z0-9_.-]{0,100}$/.test(file)))fail("Unsupported source filename");
 const outExt=lang==="java"?".jar":lang==="wasm"?".wasm":process.platform==="win32"?".exe":".bin";
 if(!check)await destination(project,a.destination,outExt);
 if(lang==="java"&&!check&&!/^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/.test(a.mainClass))fail("Invalid Java main class");
 if(active>=2)fail("Native compilation capacity reached");
 active++;let dir;
 try{
  const src=await safeSource(project,a.relativeFile,256000);
  dir=await fs.mkdtemp(path.join(os.tmpdir(),"mada-native-build-"));
  await fs.writeFile(path.join(dir,file),src.text,{flag:"wx",mode:0o600});
  const source=path.join(dir,file),out=path.join(dir,"result"+outExt);
  let r;
  if(lang==="java"){
   await fs.mkdir(path.join(dir,"classes"));
   r=await invoke(["javac"],["-proc:none","-d","classes",source],dir);
   if(r.ok&&!check){
    const expected=path.join(dir,"classes",...a.mainClass.split("."))+".class";
    if(!(await fs.stat(expected).catch(()=>null))?.isFile())fail("Main class not produced by compiler");
    r=await invoke(["jar"],["cfe",out,a.mainClass,"-C","classes","."],dir,{outputFile:out});
   }
  }else if(lang==="rust"){
   const args=["--edition=2021","--crate-name","mada_build",source,"-o",check?"check.rmeta":out];
   if(check)args.push("--emit=metadata");
   r=await invoke(["rustc"],args,dir,{timeout:60000,outputFile:check?path.join(dir,"check.rmeta"):out});
  }else if(lang==="wasm"){
   r=await invoke(["clang"],["--target=wasm32","-nostdlib","-Wl,--no-entry","-Wl,--export-all",source,"-o",out],dir,{outputFile:out});
  }else{
   const names=lang==="cpp"?["c++","g++","clang++"]:["cc","gcc","clang"];
   const args=[lang==="cpp"?"-std=c++17":"-std=c11","-Wall","-Wextra",source,...(check?["-fsyntax-only"]:["-o",out])];
   r=await invoke(names,args,dir,{outputFile:check?null:out});
  }
  const detail=diagnostics(r);
  if(check||!r.ok)return {...detail,language:lang,built:false};
  const st=await fs.lstat(out);if(!st.isFile()||st.size<1||st.size>maxArtifact)fail("Invalid compiled artifact size");
  const target=await destination(project,a.destination,outExt);
  await fs.copyFile(out,target,constants.COPYFILE_EXCL);
  const verified=await hashArtifact(project,a.destination);
  if(verified.bytes!==st.size)fail("Published build size mismatch");
  return {...detail,...verified,built:true,language:lang,platform:process.platform,architecture:lang==="wasm"?"wasm32":process.arch,executed:false};
 }finally{active--;if(dir)await fs.rm(dir,{recursive:true,force:true});}
}
async function buildInventory(project,a){
 const scan=await scanTree(project,a.directory);
 const exact={"CMakeLists.txt":"CMake","Makefile":"Make","makefile":"Make","Cargo.toml":"Cargo","go.mod":"Go","Package.swift":"SwiftPM","pyproject.toml":"Python","setup.py":"Python","package.json":"Node.js","meson.build":"Meson","build.gradle":"Gradle","build.gradle.kts":"Gradle","pom.xml":"Maven","pubspec.yaml":"Flutter"};
 const markers=[],counts=new Map();
 for(const f of scan.files){
  const base=path.posix.basename(f.relativeFile);
  const kind=Object.hasOwn(exact,base)?exact[base]:base.endsWith(".csproj")||base.endsWith(".sln")?".NET":base.endsWith(".xcodeproj")?"Xcode":null;
  if(kind&&markers.length<100)markers.push({relativeFile:f.relativeFile,toolchain:kind});
  counts.set(f.language,(counts.get(f.language)||0)+1);
 }
 return {directory:a.directory,markers,languages:[...counts].map(([language,files])=>({language,files})),truncated:scan.truncated||markers.length===100,executed:false};
}
export async function runNative(project,op,a){
 switch(op){
 case "software_build_inventory":return buildInventory(project,a);
 case "software_python_check":case "software_python_imports":return pythonInspect(project,op,a);
 case "software_binary_info":return binaryInfo(project,a.relativeFile);
 case "software_jar_info":return jarInfo(project,a.relativeFile);
 case "system_memory_info":return {totalBytes:os.totalmem(),freeBytes:os.freemem(),agentRssBytes:process.memoryUsage.rss(),agentHeapUsedBytes:process.memoryUsage().heapUsed};
 case "system_cpu_info":{
  const count=os.cpus().length;
  return {architecture:os.arch(),platform:os.platform(),logicalProcessors:count||null,availableParallelism:os.availableParallelism(),loadAverage:os.loadavg(),note:count?"Load average may be unavailable on some platforms.":"CPU topology is not exposed by this OS; availableParallelism is the agent scheduling estimate, not the host core count."};
 }
 case "system_disk_usage":{
  const {target}=await resolveWorkspacePath(project,a.directory,{allowRoot:true});if(!(await fs.lstat(target)).isDirectory())fail("Expected a project directory");
  const s=await fs.statfs(target,{bigint:true});
  return {directory:a.directory,totalBytes:(s.blocks*s.bsize).toString(),freeBytes:(s.bfree*s.bsize).toString(),availableBytes:(s.bavail*s.bsize).toString(),unit:"bytes",note:"Filesystem capacity, not recursive project size."};
 }
 case "system_shell_inventory":{
  const shells=[];for(const name of SHELLS)shells.push({name,available:Boolean(await findProgram([name]))});
  return {platform:process.platform,architecture:process.arch,shells,nativeBuildEnabled:process.env.MADA_ENABLE_NATIVE_BUILD==="1",note:"Executable presence only; native PTY and ConPTY support are not established by this check."};
 }
 case "software_c_check":case "software_cpp_check":case "software_c_build":case "software_cpp_build":case "software_rust_check":case "software_rust_build":case "software_java_check":case "software_java_build":case "software_wasm_build":return compile(project,op,a);
 default:fail("Unknown native factory operation");
 }
}
