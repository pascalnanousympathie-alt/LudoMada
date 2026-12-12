import fs from "node:fs/promises";
import {constants} from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawn} from "node:child_process";
import {randomBytes} from "node:crypto";
import {SaxesParser} from "saxes";
import yauzl from "yauzl";
import {resolveWorkspacePath,partsFor} from "./agent-operations.mjs";
import {safeSource,scanTree,boundedFile,binaryChecksum} from "./developer-tools.mjs";
import {redactSensitive} from "./security.mjs";

const ANDROID_NS="http://schemas.android.com/apk/res/android";
const MAX_ARCHIVE=128*1024*1024,MAX_BUILD_BYTES=16*1024*1024;
const COMMANDS=["aapt2","d8","zipalign","apksigner","javac","keytool","zip"];
const rel=(base,name)=>base==="."||base===""?name:base+"/"+name;
const safe=(v,n=240)=>redactSensitive(String(v??""),n);
const fail=message=>{throw Error(message);};
const fileExists=async p=>{try{return (await fs.stat(p)).isFile();}catch{return false;}};
async function executable(p){try{if(!(await fs.stat(p)).isFile())return false;await fs.access(p,constants.X_OK);return true;}catch{return false;}}
async function sdk(){
 const candidates=[process.env.ANDROID_HOME,process.env.ANDROID_SDK_ROOT,path.join(os.homedir(),"android-sdk"),path.join(os.homedir(),"Android","Sdk")].filter(x=>x&&path.isAbsolute(x));
 let root=null,platforms=[],buildTools=[];
 for(const dir of new Set(candidates)){
  try{
   const installed=(await fs.readdir(path.join(dir,"platforms"))).filter(x=>/^android-\d{1,3}$/.test(x));
   const valid=[];
   for(const x of installed)if(await fileExists(path.join(dir,"platforms",x,"android.jar")))valid.push(Number(x.slice(8)));
   if(!valid.length)continue;
   root=dir;platforms=valid.sort((a,b)=>b-a);
   buildTools=(await fs.readdir(path.join(root,"build-tools")).catch(()=>[])).filter(x=>/^\d+\.\d+\.\d+$/.test(x)).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}));break;
  }catch{/* no usable local SDK at this location */}
 }
 const programs={};
 for(const name of COMMANDS){
  const nativeAndroid=process.platform==="android"||/\/com\.termux\//.test(process.env.PREFIX||"");
  const nativeDirs=String(process.env.PATH||"").split(path.delimiter).filter(x=>x&&path.isAbsolute(x)).slice(0,80);
  const javaDirs=process.env.JAVA_HOME?[path.join(process.env.JAVA_HOME,"bin")]:[];
  const sdkDirs=root?buildTools.map(v=>path.join(root,"build-tools",v)):[];
  // Desktop SDK archives may contain x86 executables on Android ARM64.
  // Use only the locally installed native toolchain on Android/Termux.
  const dirs=nativeAndroid?[...nativeDirs,...javaDirs]:[...sdkDirs,...javaDirs,...nativeDirs];
  const suffix=process.platform==="win32"?[".exe"]:[""];
  for(const dir of dirs){for(const s of suffix){const p=path.join(dir,name+s);if(await executable(p)){programs[name]=p;break;}}if(programs[name])break;}
 }
 return {root,platforms,buildTools,programs};
}
function status(s){
 return {platform:process.platform,configured:Boolean(s.root),platforms:s.platforms,buildTools:s.buildTools,
  tools:COMMANDS.map(name=>({name,available:Boolean(s.programs[name])})),
  buildReady:Boolean(s.root&&["aapt2","d8","zipalign","javac","zip"].every(n=>s.programs[n])),
  debugSigningReady:Boolean(s.programs.keytool&&s.programs.apksigner),
  note:"SDK discovery uses local configuration and common SDK locations; no SDK installation or device access."};
}
function run(s,name,args,cwd,{timeout=30000,envExtra={},allowFailure=false}={}){
 const command=s.programs[name];if(!COMMANDS.includes(name)||!command)fail("Required local Android executable unavailable: "+name);
 return new Promise((resolve,reject)=>{
  const env={PATH:process.env.PATH,HOME:cwd,TMPDIR:cwd,TMP:cwd,TEMP:cwd,LANG:"C",LC_ALL:"C",...envExtra};
  for(const k of ["JAVA_HOME","SystemRoot","WINDIR","PREFIX","LD_LIBRARY_PATH"])if(process.env[k])env[k]=process.env[k];
  const p=spawn(command,args,{cwd,shell:false,windowsHide:true,env,stdio:["ignore","pipe","pipe"]});
  let bytes=0,stdout=[],stopped=false,done=false;
  const stop=()=>{if(!stopped){stopped=true;p.kill("SIGKILL");}};
  const timer=setTimeout(stop,timeout);
  const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value);};
  p.stdout.on("data",chunk=>{bytes+=chunk.length;if(bytes>131072)stop();else stdout.push(chunk);});
  p.stderr.on("data",chunk=>{bytes+=chunk.length;if(bytes>131072)stop();});
  p.once("error",()=>finish(Error("Android executable failed to start: "+name)));
  p.once("close",code=>{if(stopped)finish(Error("Android command exceeded limits: "+name));
   else if(code!==0&&!allowFailure)finish(Error("Android command failed: "+name+" (exit "+code+")"));
   else finish(null,{ok:code===0,exitCode:code,stdout:Buffer.concat(stdout).toString("utf8")});});
 });
}
function parseManifest(text){
 let depth=0,rootSeen=false,app=null,manifest=null,sdkInfo=null,permissions=[],components=[];
 const attr=(node,name,android=true)=>{for(const a of Object.values(node.attributes))if(a.local===name&&a.uri===(android?ANDROID_NS:""))return a.value;return null;};
 const bool=v=>v==="true"?true:v==="false"?false:null;
 const numeric=v=>/^\d{1,6}$/.test(v??"")?Number(v):null;
 const parser=new SaxesParser({xmlns:true});
 parser.on("doctype",()=>fail("DOCTYPE is not allowed in Android XML"));
 parser.on("error",()=>fail("Invalid Android manifest XML"));
 parser.on("opentag",node=>{
  depth++;if(depth>64)fail("Manifest nesting limit exceeded");
  if(depth===1){if(node.local!=="manifest"||node.uri)fail("Expected Android manifest root");rootSeen=true;manifest={packageName:safe(attr(node,"package",false)),versionCode:numeric(attr(node,"versionCode")),versionName:safe(attr(node,"versionName"),80)};}
  if(depth===2&&node.local==="uses-sdk")sdkInfo={minSdk:numeric(attr(node,"minSdkVersion")),targetSdk:numeric(attr(node,"targetSdkVersion")),maxSdk:numeric(attr(node,"maxSdkVersion"))};
  if(depth===2&&["uses-permission","uses-permission-sdk-23"].includes(node.local)){if(permissions.length>=300)fail("Manifest permission limit exceeded");permissions.push({name:safe(attr(node,"name"),200),maxSdk:numeric(attr(node,"maxSdkVersion"))});}
  if(depth===2&&node.local==="application")app={debuggable:bool(attr(node,"debuggable")),allowBackup:bool(attr(node,"allowBackup")),usesCleartextTraffic:bool(attr(node,"usesCleartextTraffic")),networkSecurityConfig:Boolean(attr(node,"networkSecurityConfig"))};
  if(depth===3&&app&&["activity","activity-alias","service","receiver","provider"].includes(node.local)){
   if(components.length>=300)fail("Manifest component limit exceeded");
   components.push({kind:node.local,name:safe(attr(node,"name"),200),exported:bool(attr(node,"exported")),permission:safe(attr(node,"permission"),200)||null});
  }
 });
 parser.on("closetag",()=>{depth--;});
 parser.write(text).close();
 if(!rootSeen||!manifest)fail("Missing Android manifest");
 return {...manifest,sdk:sdkInfo||{minSdk:null,targetSdk:null,maxSdk:null},application:app,permissions,components};
}
async function manifestInfo(project,name){
 if(path.posix.basename(name)!=="AndroidManifest.xml")fail("Expected AndroidManifest.xml");
 const {text}=await safeSource(project,name,128000);return parseManifest(text);
}
async function createProject(project,a){
 if(!/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){1,7}$/.test(a.packageName))fail("Expected a valid lowercase Android package name");
 const reserved=new Set(["abstract","assert","boolean","break","byte","case","catch","char","class","const","continue","default","do","double","else","enum","extends","final","finally","float","for","goto","if","implements","import","instanceof","int","interface","long","native","new","package","private","protected","public","return","short","static","strictfp","super","switch","synchronized","this","throw","throws","transient","try","void","volatile","while","true","false","null","_"]);
 if(a.packageName.split(".").some(x=>reserved.has(x)))fail("Reserved Java package segment");
 if(!/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/.test(a.appName))fail("Use a short alphanumeric Android application label");
 const {target}=await resolveWorkspacePath(project,a.directory,{allowMissingLeaf:true});
 await fs.mkdir(target,{mode:0o700});
 const javaPath="app/src/main/java/"+a.packageName.replaceAll(".","/")+"/MainActivity.java";
 const files={
  "app/src/main/AndroidManifest.xml":'<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="'+ANDROID_NS+'" package="'+a.packageName+'" android:versionCode="1" android:versionName="1.0">\n  <uses-sdk android:minSdkVersion="23" android:targetSdkVersion="35"/>\n  <application android:label="@string/app_name" android:allowBackup="false" android:usesCleartextTraffic="false">\n    <activity android:name=".MainActivity" android:exported="true">\n      <intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter>\n    </activity>\n  </application>\n</manifest>\n',
  [javaPath]:'package '+a.packageName+';\n\nimport android.app.Activity;\nimport android.os.Bundle;\nimport android.widget.TextView;\n\npublic class MainActivity extends Activity {\n    @Override public void onCreate(Bundle state) {\n        super.onCreate(state);\n        TextView view = new TextView(this);\n        view.setText(R.string.app_name);\n        view.setTextSize(24);\n        setContentView(view);\n    }\n}\n',
  "app/src/main/res/values/strings.xml":'<?xml version="1.0" encoding="utf-8"?>\n<resources><string name="app_name">'+a.appName+'</string></resources>\n',
  "README.md":"# "+a.appName+"\n\nMinimal Java Android application. Use mada_android_build_apk with this directory and a new APK destination. Compile SDK 35, min SDK 23. No Gradle wrapper, third-party dependencies, production signing or device installation is included.\n"
 };
 for(const [name,body] of Object.entries(files)){
  const p=path.join(target,...name.split("/"));await fs.mkdir(path.dirname(p),{recursive:true,mode:0o700});await fs.writeFile(p,body,{flag:"wx",mode:0o600});
 }
 return {directory:a.directory,packageName:a.packageName,files:Object.keys(files).map(x=>rel(a.directory,x)),compileSdk:35,minSdk:23};
}
async function inventory(project,directory,kind,limit=100){
 const scan=await scanTree(project,directory);
 const names=scan.files.map(x=>x.relativeFile);
 if(kind==="project")return {directory,manifests:names.filter(x=>x.endsWith("/AndroidManifest.xml")||x==="AndroidManifest.xml").slice(0,40),
  javaFiles:names.filter(x=>x.endsWith(".java")).length,kotlinFiles:names.filter(x=>x.endsWith(".kt")).length,resourceFiles:names.filter(x=>/(^|\/)res\//.test(x)).length,
  gradleFiles:names.filter(x=>/(^|\/)(?:build|settings)\.gradle(?:\.kts)?$/.test(x)).slice(0,30),truncated:scan.truncated,skipped:scan.skipped};
 if(kind==="resources"){
  const items=[];const counts={};
  for(const name of names){const match=/(?:^|\/)res\/([a-z][a-z0-9_-]{0,60})\/(.+)$/.exec(name);if(!match)continue;
   const type=match[1].split("-")[0];counts[type]=(counts[type]||0)+1;
   if(items.length<limit)items.push({relativeFile:name,type,qualifiers:match[1].slice(type.length).replace(/^-/,"")});
  }
  return {directory,counts,items,truncated:scan.truncated||Object.values(counts).reduce((a,b)=>a+b,0)>items.length,skipped:scan.skipped};
 }
 const markers=names.filter(x=>/(^|\/)(?:gradlew(?:\.bat)?|gradle-wrapper\.properties|gradle\.properties|(?:build|settings)\.gradle(?:\.kts)?|libs\.versions\.toml)$/.test(x));
 const wrappers=[];
 for(const name of markers.filter(x=>x.endsWith("/gradle-wrapper.properties")).slice(0,20)){
  try{const f=await safeSource(project,name,32000);const m=/gradle-(\d+(?:\.\d+){1,3})-(bin|all)\.zip\b/.exec(f.text);wrappers.push({relativeFile:name,version:m?.[1]||null,distribution:m?.[2]||null});}catch{wrappers.push({relativeFile:name,version:null,distribution:null});}
 }
 return {directory,markers:markers.slice(0,100),wrappers,truncated:scan.truncated||markers.length>100,executed:false};
}
async function snapshot(project,source,target,maximum=MAX_ARCHIVE){
 return boundedFile(project,source,maximum,async(handle,st)=>{
  if(st.size===0)fail("Empty Android input");
  const h=await fs.open(target,"wx",0o600),buffer=Buffer.alloc(128*1024);let offset=0;
  const deadline=Date.now()+20000;
  try{while(offset<st.size){if(Date.now()>deadline)fail("Android snapshot deadline exceeded");
   const {bytesRead}=await handle.read(buffer,0,Math.min(buffer.length,st.size-offset),offset);if(!bytesRead)fail("Android source changed");
   let n=0;while(n<bytesRead){const r=await h.write(buffer,n,bytesRead-n,offset+n);if(!r.bytesWritten)fail("Snapshot write incomplete");n+=r.bytesWritten;}offset+=bytesRead;
  }}finally{await h.close();}return st.size;
 });
}
function inspectZip(file,limit){
 return new Promise((resolve,reject)=>{
  yauzl.open(file,{lazyEntries:true,autoClose:true,decodeStrings:true,validateEntrySizes:true,strictFileNames:true},(err,zip)=>{
   if(err){reject(Error("Invalid Android ZIP directory"));return;}
   let entries=0,dexFiles=0,resourceFiles=0,nativeLibraries=0,manifest=false,bundleConfig=false,encrypted=0,totalUncompressedBytes=0;
   const items=[],modules=new Set();let done=false;
   const finish=(error,result)=>{if(done)return;done=true;clearTimeout(timer);if(error){zip.close();reject(error);}else resolve(result);};
   const timer=setTimeout(()=>finish(Error("Android ZIP inspection deadline exceeded")),8000);
   if(zip.entryCount>15000){finish(Error("Android archive entry limit exceeded"));return;}
   zip.on("error",()=>finish(Error("Invalid Android ZIP directory")));
   zip.on("entry",e=>{
    try{
     const name=e.fileName;if(++entries>15000)fail("Android archive entry limit exceeded");
     totalUncompressedBytes+=e.uncompressedSize;if(!Number.isSafeInteger(totalUncompressedBytes))fail("Invalid Android archive sizes");
     if(e.generalPurposeBitFlag&1)encrypted++;
     if(name==="AndroidManifest.xml")manifest=true;
     if(name==="BundleConfig.pb")bundleConfig=true;
     if(/(?:^|\/)classes\d*\.dex$/.test(name))dexFiles++;
     if(/(?:^|\/)res\//.test(name)&&!name.endsWith("/"))resourceFiles++;
     if(/(?:^|\/)lib\/[^/]+\/[^/]+\.so$/.test(name))nativeLibraries++;
     const m=/^([A-Za-z0-9_.-]{1,80})\/manifest\/AndroidManifest\.xml$/.exec(name);if(m)modules.add(m[1]);
     // Archive names are untrusted metadata, never extracted or interpreted as paths.
     if(items.length<limit&&name.length<=240&&!/[\u0000-\u001f\u007f]/.test(name)&&redactSensitive(name,500)===name){try{partsFor(name.replace(/\/$/,""));items.push({name,bytes:e.uncompressedSize,compressedBytes:e.compressedSize});}catch{}}
     zip.readEntry();
    }catch(e){finish(Error(String(e.message||"Android ZIP inspection failed")));}
   });
   zip.on("end",()=>finish(null,{entries,dexFiles,resourceFiles,nativeLibraries,manifest,bundleConfig,encrypted,totalUncompressedBytes,modules:[...modules].sort().slice(0,50),items,truncated:entries>items.length}));
   zip.readEntry();
  });
 });
}
function requireExt(name,extension){if(path.extname(name).toLowerCase()!==extension)fail("Expected "+extension+" artifact");}
async function apkInfo(s,file,dir){
 const raw=(await run(s,"aapt2",["dump","badging",file],dir)).stdout;
 const packageLine=raw.split(/\r?\n/).find(x=>x.startsWith("package: "))||"";
 const value=(line,key)=>{const m=line.matchAll(/([A-Za-z][A-Za-z0-9]*)='([^'\r\n]*)'/g);for(const item of m)if(item[1]===key)return safe(item[2],160);return null;};
 const lineValue=key=>{const row=raw.split(/\r?\n/).find(x=>x.startsWith(key+":'"));return row?safe(row.slice(key.length+2).split("'")[0],80):null;};
 const packageName=value(packageLine,"name");if(!packageName)fail("APK package metadata unavailable");
 return {packageName,versionCode:value(packageLine,"versionCode"),versionName:value(packageLine,"versionName"),compileSdk:value(packageLine,"compileSdkVersion"),minSdk:lineValue("minSdkVersion")||lineValue("sdkVersion"),targetSdk:lineValue("targetSdkVersion"),launchableActivity:value(raw.split(/\r?\n/).find(x=>x.startsWith("launchable-activity:"))||"","name")};
}
async function apkVerify(s,file,dir){
 const r=await run(s,"apksigner",["verify","--verbose",file],dir,{allowFailure:true});
 const schemes=[];for(const line of r.stdout.split(/\r?\n/)){const m=/^Verified using (v[1-4](?:\.\d+)?) scheme.*:\s*(true|false)\s*$/.exec(line);if(m)schemes.push({scheme:m[1],verified:m[2]==="true"});}
 return {verified:r.ok,schemes,exitCode:r.exitCode};
}
async function withArchive(project,a,op){
 const extension=op==="android_aab_info"?".aab":".apk";requireExt(a.relativeFile,extension);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mada-android-read-"));
 try{
  const file=path.join(dir,"input"+extension),bytes=await snapshot(project,a.relativeFile,file);
  const zip=await inspectZip(file,a.limit||1);
  if(extension===".apk"&&!zip.manifest)fail("Archive has no APK manifest");
  if(op==="android_apk_contents")return {relativeFile:a.relativeFile,bytes,...zip};
  if(op==="android_aab_info"){
   if(!zip.bundleConfig||!zip.modules.includes("base"))fail("Archive does not have the expected App Bundle layout");
   return {relativeFile:a.relativeFile,bytes,...zip,note:"Structural ZIP inspection, not a bundletool validation or release approval."};
  }
  const s=await sdk();
  if(op==="android_apk_info")return {relativeFile:a.relativeFile,bytes,...await apkInfo(s,file,dir)};
  if(op==="android_apk_verify")return {relativeFile:a.relativeFile,bytes,...await apkVerify(s,file,dir)};
  fail("Unknown Android archive operation");
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
async function destination(project,name){
 requireExt(name,".apk");const {target}=await resolveWorkspacePath(project,name,{allowMissingLeaf:true});
 try{await fs.lstat(target);fail("Destination already exists");}catch(e){if(e.code!=="ENOENT")throw e;}
 return target;
}
const RESOURCE_EXT=new Set([".xml",".png",".jpg",".jpeg",".webp",".gif",".ttf",".otf",".wav",".mp3",".ogg"]);
let builds=0;
async function buildApk(project,a){
 if(builds>=1)fail("Local Android build capacity reached");
 await destination(project,a.destination);
 const s=await sdk();
 if(!status(s).buildReady)fail("Android SDK build toolchain is incomplete");
 if(a.signing==="ephemeral_debug"&&!status(s).debugSigningReady)fail("Local debug signing toolchain is incomplete");
 builds++;
 let dir;
 try{
  const manifestName=rel(a.directory,"app/src/main/AndroidManifest.xml");
  const source=await safeSource(project,manifestName,128000);
  const meta=parseManifest(source.text);
  if(!/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){1,7}$/.test(meta.packageName))fail("Build requires a literal Java package in the manifest");
  const minSdk=meta.sdk.minSdk,targetSdk=meta.sdk.targetSdk;
  if(!Number.isInteger(minSdk)||minSdk<21||minSdk>35||!Number.isInteger(targetSdk)||targetSdk<minSdk||targetSdk>99)fail("Build requires explicit supported minSdk and targetSdk");
  const api=s.platforms.find(x=>x>=targetSdk);if(!api)fail("No installed compile SDK satisfies targetSdk");
  const jar=path.join(s.root,"platforms","android-"+api,"android.jar");
  const base=rel(a.directory,"app/src/main");
  const tree=await scanTree(project,base);
  if(tree.truncated||tree.skipped>0)fail("Source inventory incomplete or contains unsupported linked/protected entries");
  const files=tree.files.map(x=>x.relativeFile);
  const javaFiles=files.filter(x=>x.startsWith(base+"/java/")&&x.endsWith(".java"));
  const resFiles=files.filter(x=>x.startsWith(base+"/res/"));
  if(files.some(x=>x!==manifestName&&!javaFiles.includes(x)&&!resFiles.includes(x)))fail("Only Java, manifest and supported Android resources are accepted by this bounded builder");
  if(!javaFiles.length||javaFiles.length>80||resFiles.length>120)fail("Android source count outside supported build limits");
  dir=await fs.mkdtemp(path.join(os.tmpdir(),"mada-android-build-"));
  for(const x of ["src","res","classes","dex","generated"])await fs.mkdir(path.join(dir,x));
  await fs.writeFile(path.join(dir,"AndroidManifest.xml"),source.text,{flag:"wx",mode:0o600});
  let total=source.bytes;
  const safeName=name=>/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(name)&&!name.split("/").some(x=>x.startsWith(".")||x.startsWith("-"));
  const inputs=[];
  for(const file of javaFiles){
   const name=file.slice((base+"/java/").length);if(!safeName(name))fail("Unsupported Java filename");
   const {text,bytes}=await safeSource(project,file,256000);total+=bytes;if(total>MAX_BUILD_BYTES)fail("Build source byte limit exceeded");
   const out=path.join(dir,"src",...name.split("/"));await fs.mkdir(path.dirname(out),{recursive:true});await fs.writeFile(out,text,{flag:"wx",mode:0o600});inputs.push(out);
  }
  for(const file of resFiles){
   const name=file.slice((base+"/res/").length);if(!safeName(name)||!RESOURCE_EXT.has(path.extname(name).toLowerCase()))fail("Unsupported Android resource");
   const out=path.join(dir,"res",...name.split("/"));await fs.mkdir(path.dirname(out),{recursive:true});
   if(name.endsWith(".xml")){
    const data=await safeSource(project,file,128000);
    if(/<!DOCTYPE/i.test(data.text))fail("DOCTYPE is not allowed in Android resources");
    total+=data.bytes;if(total>MAX_BUILD_BYTES)fail("Build source byte limit exceeded");
    await fs.writeFile(out,data.text,{flag:"wx",mode:0o600});
   }else{total+=await snapshot(project,file,out,Math.min(4*1024*1024,MAX_BUILD_BYTES-total));}
   if(total>MAX_BUILD_BYTES)fail("Build source byte limit exceeded");
  }
  const args=["link","-o","unsigned.apk","-I",jar,"--manifest","AndroidManifest.xml","--java","generated"];
  if(resFiles.length){await run(s,"aapt2",["compile","--dir","res","-o","compiled.zip"],dir);args.push("compiled.zip");}
  await run(s,"aapt2",args,dir);
  const generated=path.join(dir,"generated",...meta.packageName.split("."),"R.java");if(await fileExists(generated))inputs.push(generated);
  await run(s,"javac",["--release","8","-proc:none","-classpath",jar,"-d","classes",...inputs],dir,{timeout:45000});
  const classes=[];const pending=[path.join(dir,"classes")];
  while(pending.length){const current=pending.pop();for(const e of await fs.readdir(current,{withFileTypes:true})){const name=path.join(current,e.name);if(e.isDirectory())pending.push(name);else if(e.isFile()&&e.name.endsWith(".class")){classes.push(name);if(classes.length>500)fail("Class output count exceeds build limit");}}}
  if(!classes.length)fail("Java compiler produced no classes");
  await run(s,"d8",["--min-api",String(minSdk),"--lib",jar,"--output","dex",...classes],dir,{timeout:60000});
  const dex=(await fs.readdir(path.join(dir,"dex"))).filter(x=>/^classes\d*\.dex$/.test(x)).map(x=>path.join(dir,"dex",x));
  if(!dex.length||dex.length>10)fail("Invalid DEX output");
  await run(s,"zip",["-q","-j","unsigned.apk",...dex],dir);
  await run(s,"zipalign",["-f","4","unsigned.apk","aligned.apk"],dir);
  let output=path.join(dir,"aligned.apk"),signature={verified:false,schemes:[]};
  if(a.signing==="ephemeral_debug"){
   const password=randomBytes(24).toString("hex"),envExtra={MADA_EPHEMERAL_SIGN_PASS:password};
   await run(s,"keytool",["-genkeypair","-keystore","debug.p12","-storetype","PKCS12","-storepass:env","MADA_EPHEMERAL_SIGN_PASS","-keypass:env","MADA_EPHEMERAL_SIGN_PASS","-alias","mada-debug","-keyalg","RSA","-keysize","2048","-validity","30","-dname","CN=Mada Commander Debug","-noprompt"],dir,{timeout:45000,envExtra});
   await run(s,"apksigner",["sign","--ks","debug.p12","--ks-pass","env:MADA_EPHEMERAL_SIGN_PASS","--key-pass","env:MADA_EPHEMERAL_SIGN_PASS","--min-sdk-version",String(minSdk),"--out","signed.apk","aligned.apk"],dir,{timeout:45000,envExtra});
   output=path.join(dir,"signed.apk");signature=await apkVerify(s,output,dir);if(!signature.verified)fail("Debug APK signature verification failed");
  }
  const details=await apkInfo(s,output,dir),zip=await inspectZip(output,1);
  if(details.packageName!==meta.packageName||!zip.manifest||!zip.dexFiles)fail("Built APK metadata does not match project");
  const size=(await fs.stat(output)).size;if(size>64*1024*1024)fail("APK output exceeds size limit");
  const target=await destination(project,a.destination);await fs.copyFile(output,target,constants.COPYFILE_EXCL);
  const check=await binaryChecksum(project,a.destination);if(check.bytes!==size)fail("Published APK size mismatch");
  return {relativeFile:a.destination,bytes:check.bytes,sha256:check.sha256,...details,signature,signing:a.signing,javaFiles:javaFiles.length,resourceFiles:resFiles.length,
   note:a.signing==="ephemeral_debug"?"Ephemeral test signature only. Signing material is removed; this is not a stable release/update key.":"Unsigned APK; not installable until signed. No device install or release."};
 }finally{builds--;if(dir)await fs.rm(dir,{recursive:true,force:true});}
}
export async function runAndroid(project,op,a){
 switch(op){
 case "android_sdk_status":return status(await sdk());
 case "android_project_create":return createProject(project,a);
 case "android_project_analyze":return inventory(project,a.directory,"project");
 case "android_resource_inventory":return inventory(project,a.directory,"resources",a.limit);
 case "android_gradle_inventory":return inventory(project,a.directory,"gradle");
 case "android_manifest_info":return manifestInfo(project,a.relativeFile);
 case "android_manifest_security":{
  const m=await manifestInfo(project,a.relativeFile);
  const explicit=m.components.filter(x=>x.exported===true);
  return {packageName:m.packageName,application:m.application,permissions:m.permissions,explicitlyExported:explicit,exportedUnspecified:m.components.filter(x=>x.exported===null),
   note:"Static manifest declarations only; merged manifests, platform defaults and runtime checks are not evaluated."};
 }
 case "android_apk_info":case "android_apk_contents":case "android_apk_verify":case "android_aab_info":return withArchive(project,a,op);
 case "android_build_apk":return buildApk(project,a);
 default:fail("Unknown Android operation");
 }
}
