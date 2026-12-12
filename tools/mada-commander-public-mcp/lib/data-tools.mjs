import fs from "node:fs/promises";
import {constants} from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash,randomUUID} from "node:crypto";
import {safeSource,boundedFile} from "./developer-tools.mjs";
import {resolveWorkspacePath} from "./agent-operations.mjs";
import {redactSensitive} from "./security.mjs";
import {validateExtra} from "./catalog.mjs";

const fail=message=>{throw Error(message);};
const digest=b=>createHash("sha256").update(b).digest("hex");
const dbs=new Map(),workflows=new Map(),TTL=30*60*1000;
const worker=fileURLToPath(new URL("./local-db-worker.py",import.meta.url));
const safe=(value,max=300)=>redactSensitive(String(value??""),max);
const isPlain=v=>v&&typeof v==="object"&&!Array.isArray(v);
const sensitive=/password|secret|credential|token|cookie|authorization|api.?key|private.?key/i;
const clean=value=>{
 if(typeof value==="string")return safe(value,300);
 if(Array.isArray(value))return value.map(clean);
 if(isPlain(value))return Object.fromEntries(Object.entries(value).filter(([k])=>!sensitive.test(k)).map(([k,v])=>[k,clean(v)]));
 return value;
};
async function python(){
 const dirs=String(process.env.PATH||"").split(path.delimiter).filter(x=>x&&path.isAbsolute(x)).slice(0,80);
 for(const n of ["python3","python"])for(const dir of dirs){
  const p=path.join(dir,n+(process.platform==="win32"?".exe":""));
  try{if(!(await fs.stat(p)).isFile())continue;await fs.access(p,constants.X_OK);return p;}catch{}
 }
 fail("Python with sqlite3 is unavailable on the paired agent");
}
async function runDb(s,request){
 const command=await python();
 return new Promise((resolve,reject)=>{
  const env={PATH:process.env.PATH,HOME:s.dir,TMPDIR:s.dir,TMP:s.dir,TEMP:s.dir,LANG:"C",LC_ALL:"C"};
  for(const k of ["PREFIX","LD_LIBRARY_PATH","SystemRoot","WINDIR"])if(process.env[k])env[k]=process.env[k];
  const child=spawn(command,["-I","-S",worker,s.file],{cwd:s.dir,env,shell:false,windowsHide:true,stdio:["pipe","pipe","pipe"]});
  let buffers=[],bytes=0,reason=null,done=false;
  const stop=message=>{if(!reason){reason=message;child.kill("SIGKILL");}};
  const timer=setTimeout(()=>stop("Temporary SQLite operation deadline exceeded"),12000);
  const finish=(e,v)=>{if(done)return;done=true;clearTimeout(timer);e?reject(e):resolve(v);};
  child.stdout.on("data",b=>{bytes+=b.length;if(bytes>1024*1024)stop("SQLite result limit exceeded");else buffers.push(b);});
  child.stderr.resume();
  child.stdin.on("error",()=>{});
  child.stdin.end(JSON.stringify(request));
  child.once("error",()=>finish(Error("Local SQLite worker unavailable")));
  child.once("close",code=>{
   if(reason||code!==0){finish(Error(reason||"Local SQLite worker failed"));return;}
   try{const r=JSON.parse(Buffer.concat(buffers).toString("utf8"));if(!r.ok){const label=/^[A-Z_]{1,80}$/.test(r.error||"")?r.error:"SQLITE_ERROR";finish(Error("Temporary SQLite rejected operation: "+label));return;}if(Array.isArray(r.result?.columns)&&Array.isArray(r.result?.rows)){
    const masked=r.result.columns.map(name=>sensitive.test(String(name)));
    r.result.rows=r.result.rows.map(row=>row.map((value,index)=>masked[index]?"[REDACTED]":value));
   }finish(null,clean(r.result));}catch{finish(Error("Invalid SQLite worker result"));}
  });
 });
}
async function releaseDb(id,s){if(dbs.get(id)===s)dbs.delete(id);clearTimeout(s.timer);if(s.dir)await fs.rm(s.dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
function refresh(map,id,s,release){
 clearTimeout(s.timer);s.expiresAt=Date.now()+TTL;
 s.timer=setTimeout(()=>{if(s.busy)refresh(map,id,s,release);else release(id,s).catch(()=>{});},TTL);s.timer.unref();
}
function owned(map,id,owner){
 const s=map.get(id);if(!s||s.owner!==owner||s.busy||s.expiresAt<=Date.now())fail("Owned local session unavailable");return s;
}
async function sql(project,name){
 if(path.extname(name).toLowerCase()!==".sql")fail("Expected a workspace SQL file");
 return (await safeSource(project,name,128000)).text;
}
async function writeVerified(project,destination,extension,bytes){
 if(path.extname(destination).toLowerCase()!==extension)fail("Expected "+extension+" destination");
 const {target}=await resolveWorkspacePath(project,destination,{allowMissingLeaf:true});
 await fs.writeFile(target,bytes,{flag:"wx",mode:0o600});
 const reopened=await boundedFile(project,destination,1024*1024,async(h,s)=>{
  const b=Buffer.alloc(s.size);let offset=0;
  while(offset<b.length){const r=await h.read(b,offset,b.length-offset,offset);if(!r.bytesRead)fail("Artifact read incomplete");offset+=r.bytesRead;}
  return b;
 });
 if(!bytes.equals(reopened))fail("Published artifact verification failed");
 return {relativeFile:destination,bytes:reopened.length,sha256:digest(reopened)};
}
function csvCell(value){
 if(value===null||value===undefined)return '""';
 let text=typeof value==="object"?JSON.stringify(value):String(value);
 if(typeof value!=="number"&&/^[\s]*[=+\-@\t\r]/.test(text))text="'"+text;
 return '"'+text.replaceAll('"','""')+'"';
}
async function dbOperation(project,owner,op,a){
 if(op==="db_session_start"){
  if(dbs.size>=3)fail("Temporary database capacity reached");
  const id=randomUUID(),s={owner,busy:true,dir:null};
  dbs.set(id,s);
  try{s.dir=await fs.mkdtemp(path.join(os.tmpdir(),"mada-sqlite-"));s.file=path.join(s.dir,"development.sqlite");await fs.writeFile(s.file,Buffer.alloc(0),{flag:"wx",mode:0o600});const info=await runDb(s,{operation:"start"});s.busy=false;refresh(dbs,id,s,releaseDb);return {sessionId:id,...info,temporary:true,expiresAt:new Date(s.expiresAt).toISOString()};}
  catch(e){await releaseDb(id,s);throw e;}
 }
 const id=a.sessionId,s=owned(dbs,id,owner);s.busy=true;
 try{
  switch(op){
  case "db_migration_apply":return await runDb(s,{operation:"apply",sql:await sql(project,a.relativeFile)});
  case "db_query":return await runDb(s,{operation:"query",sql:await sql(project,a.relativeFile),limit:a.limit});
  case "db_query_plan":return await runDb(s,{operation:"plan",sql:await sql(project,a.relativeFile),limit:50});
  case "db_table_list":return await runDb(s,{operation:"tables"});
  case "db_table_info":return await runDb(s,{operation:"table_info",tableName:a.tableName});
  case "db_export_csv":{
   const data=await runDb(s,{operation:"query",sql:await sql(project,a.relativeFile),limit:a.limit});
   const text=[data.columns.map(csvCell).join(","),...data.rows.map(row=>row.map(csvCell).join(","))].join("\r\n")+"\r\n";
   const bytes=Buffer.from(text);if(bytes.length>1024*1024)fail("CSV output limit exceeded");
   return {...await writeVerified(project,a.destination,".csv",bytes),rows:data.rows.length,truncated:data.truncated,formulaSafe:true};
  }
  case "db_session_close":await releaseDb(id,s);return {sessionId:id,closed:true};
  default:fail("Unknown local database operation");
  }
 }finally{if(dbs.get(id)===s){s.busy=false;refresh(dbs,id,s,releaseDb);}}
}
const ALLOWED=new Set([
 "file_info","checksum","project_analyze","code_index","find_references","toolchain_capabilities",
 "web_html_validate","web_link_check","web_asset_check","web_seo_audit","web_accessibility_audit","web_bundle_inventory","web_route_inventory","web_manifest_info","web_headers_audit","cloud_config_inventory","cloud_config_validate",
 "android_project_analyze","android_manifest_info","android_manifest_security","android_resource_inventory","android_gradle_inventory","software_build_inventory","software_python_check","software_python_imports","software_binary_info","software_jar_info","system_cpu_info","system_memory_info","system_disk_usage","system_shell_inventory",
 "image_info","audio_info","video_info","pdf_info","artifact_list","binary_checksum","code_parse","code_diagnostics","code_outline","code_imports","code_complexity","code_export_symbols"
]);
function exactKeys(obj,required,optional=[]){return isPlain(obj)&&required.every(k=>Object.hasOwn(obj,k))&&Object.keys(obj).every(k=>required.includes(k)||optional.includes(k));}
function primitive(value){return value===null||["boolean","string","number"].includes(typeof value)&&!(typeof value==="number"&&!Number.isFinite(value));}
async function readPlan(project,name){
 if(path.extname(name).toLowerCase()!==".json")fail("Expected a JSON workflow plan");
 const {text}=await safeSource(project,name,64000);
 let p;try{p=JSON.parse(text);}catch{fail("Invalid workflow JSON");}
 if(!exactKeys(p,["name","steps"])||typeof p.name!=="string"||p.name.length<1||p.name.length>100||!Array.isArray(p.steps)||p.steps.length<1||p.steps.length>8)fail("Workflow must have 1 to 8 named local QA steps");
 const steps=[];
 for(const step of p.steps){
  if(!exactKeys(step,["name","op","args"],["expect"])||typeof step.name!=="string"||step.name.length<1||step.name.length>100||!ALLOWED.has(step.op)||!validateExtra("mada_"+step.op,step.args,true))fail("Workflow step is not an allowed local inspection operation");
  let expect=null;
  if(Object.hasOwn(step,"expect")){
   const e=step.expect;
   if(!exactKeys(e,["field","equals"])||typeof e.field!=="string"||!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(e.field)||sensitive.test(e.field)||!primitive(e.equals)||typeof e.equals==="string"&&e.equals.length>120)fail("Invalid workflow assertion");
   expect=e;
  }
  steps.push({name:safe(step.name,100),op:step.op,args:step.args,expect});
 }
 return {name:safe(p.name,100),steps,planSha256:digest(Buffer.from(text))};
}
async function releaseWorkflow(id,s){if(workflows.get(id)===s)workflows.delete(id);clearTimeout(s.timer);}
function state(id,s){return {sessionId:id,name:s.name,planSha256:s.planSha256,status:s.status,completed:s.results.length,total:s.steps.length,results:s.results,expiresAt:new Date(s.expiresAt).toISOString(),background:false};}
function evidence(result,expect){
 if(!isPlain(result))return {};
 const out={};
 // Evidence reports only bounded numeric/boolean metrics and the explicitly asserted primitive.
 for(const [k,v] of Object.entries(result)){
  if(Object.keys(out).length>=20)break;
  if(/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k)&&!sensitive.test(k)&&(typeof v==="boolean"||typeof v==="number"&&Number.isFinite(v)||v===null))out[k]=v;
 }
 if(expect&&Object.hasOwn(result,expect.field)&&primitive(result[expect.field]))out[expect.field]=typeof result[expect.field]==="string"?safe(result[expect.field],120):result[expect.field];
 return out;
}
async function step(project,s,dispatch){
 const item=s.steps[s.results.length];if(!item||s.status!=="ready")return;
 const started=Date.now();
 try{
  const result=await dispatch(project,{op:item.op,args:item.args});
  const matched=!item.expect||(isPlain(result)&&Object.hasOwn(result,item.expect.field)&&Object.is(result[item.expect.field],item.expect.equals));
  s.results.push({name:item.name,op:item.op,passed:matched,assertion:item.expect?{field:item.expect.field,equals:typeof item.expect.equals==="string"?safe(item.expect.equals,120):item.expect.equals,matched}:null,evidence:evidence(result,item.expect),durationMs:Date.now()-started});
  if(!matched)s.status="failed";else if(s.results.length===s.steps.length)s.status="completed";
 }catch{
  s.results.push({name:item.name,op:item.op,passed:false,reason:"handler_failed",durationMs:Date.now()-started});
  s.status="failed";
 }
}
async function workflowOperation(project,owner,op,a,dispatch){
 if(op==="workflow_start"){
  if(workflows.size>=4)fail("Workflow capacity reached");
  const plan=await readPlan(project,a.relativeFile),id=randomUUID(),s={owner,busy:false,status:"ready",results:[],...plan};
  workflows.set(id,s);refresh(workflows,id,s,releaseWorkflow);return state(id,s);
 }
 const id=a.sessionId,s=owned(workflows,id,owner);s.busy=true;
 try{
  if(op==="workflow_step"||op==="workflow_run"){
   if(s.status!=="ready")fail("Workflow has no runnable steps");
   const count=op==="workflow_step"?1:a.maxSteps;
   for(let i=0;i<count&&s.status==="ready";i++)await step(project,s,dispatch);
   return state(id,s);
  }
  if(op==="workflow_status")return state(id,s);
  if(op==="workflow_cancel"){if(s.status!=="ready")fail("Workflow is already terminal");s.status="cancelled";return state(id,s);}
  if(op==="workflow_report"){
   const report=state(id,s),b=Buffer.from(JSON.stringify(report,null,2)+"\n");
   return {...await writeVerified(project,a.destination,".json",b),status:s.status,completed:s.results.length,total:s.steps.length};
  }
  fail("Unknown local workflow operation");
 }finally{if(workflows.get(id)===s){s.busy=false;refresh(workflows,id,s,releaseWorkflow);}}
}
export function runData(project,owner,op,a,dispatch){return op.startsWith("db_")?dbOperation(project,owner,op,a):workflowOperation(project,owner,op,a,dispatch);}
