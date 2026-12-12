import fs from "node:fs/promises";
import {constants} from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {listMcpIntegrations,callAllowedMcpTool} from "./mcp-integrations.mjs";
import {redactSensitive} from "./security.mjs";
import {aiOperations} from "./ai-catalog.mjs";

const DEFAULT=path.join(os.homedir(),".config","mada-commander","ai-providers.json");
const ID=/^[a-z][a-z0-9_-]{0,39}$/;
const TOOL=/^[A-Za-z0-9_.-]{1,120}$/;
const OPAQUE=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;
const BAD_KEYS=new Set(["__proto__","prototype","constructor"]);
const SECRET_KEY=/^(?:api[_-]?key|password|passwd|secret|client[_-]?secret|credential[s]?|authorization|bearer|access[_-]?token|refresh[_-]?token|cookie|private[_-]?key)$/i;
const RESULT_KEYS=["jobId","assetId","status","text"];
const GENERATION=new Set(["image_generate","image_edit","music_generate","voice_generate","video_generate","audio_transcribe","text_generate"]);
const ALL=new Set([...GENERATION,"job_status","job_cancel"]);
const kinds={image_generate:"image",image_edit:"image",music_generate:"audio",voice_generate:"audio",video_generate:"video",audio_transcribe:"text",text_generate:"text"};
const jobs=new Map(),assets=new Map(),TTL=24*60*60*1000;
let active=0;
const fail=message=>{throw Error(message);};
const plain=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const exact=(o,required,optional=[])=>plain(o)&&required.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>required.includes(k)||optional.includes(k));
const safe=(value,max)=>redactSensitive(String(value??""),max);
const cleanString=(s,max=4000)=>typeof s==="string"&&s.length<=max&&redactSensitive(s,max+1)===s;
const field=k=>typeof k==="string"&&/^[A-Za-z_][A-Za-z0-9_-]{0,79}$/.test(k)&&!BAD_KEYS.has(k)&&!SECRET_KEY.test(k);
const fieldPath=value=>typeof value==="string"&&value.length<=240&&value.split(".").length<=4&&value.split(".").every(field);
const opaque=v=>typeof v==="string"&&OPAQUE.test(v)&&redactSensitive(v,200)===v;
const configFingerprint=p=>createHash("sha256").update(JSON.stringify({serverId:p.serverId,operations:p.operations})).digest("hex");
function defaultsValid(value,depth=0){
 if(depth>4)return false;
 if(value===null||typeof value==="boolean"||typeof value==="number"&&Number.isFinite(value))return true;
 if(typeof value==="string")return cleanString(value,500);
 if(Array.isArray(value))return value.length<=20&&value.every(v=>defaultsValid(v,depth+1));
 return plain(value)&&Object.keys(value).length<=30&&Object.entries(value).every(([k,v])=>field(k)&&defaultsValid(v,depth+1));
}
// A Map trie keeps provider-selected property names out of object mutation.
// Materialize plain JSON objects only after all field and collision checks.
function argumentTree(value){
 return plain(value)?new Map(Object.entries(value).map(([k,v])=>[k,argumentTree(v)])):structuredClone(value);
}
function put(target,name,value){
 const parts=name.split(".");
 if(!fieldPath(name))fail("Invalid AI provider argument field");
 let current=target;
 for(const part of parts.slice(0,-1)){
  if(!current.has(part))current.set(part,new Map());
  const next=current.get(part);
  if(!(next instanceof Map))fail("AI provider argument mapping has a field collision");
  current=next;
 }
 const last=parts.at(-1);
 if(current.has(last))fail("AI provider argument mapping has a duplicate field");
 current.set(last,argumentTree(value));
}
function materialize(value){
 return value instanceof Map?Object.fromEntries([...value].map(([k,v])=>[k,materialize(v)])):value;
}
function get(source,name){
 if(!fieldPath(name))return undefined;
 let v=source;
 for(const k of name.split(".")){
  if(!plain(v))return undefined;
  const descriptor=Object.getOwnPropertyDescriptor(v,k);
  if(!descriptor||!Object.hasOwn(descriptor,"value"))return undefined;
  v=descriptor.value;
 }
 return v;
}
function validateMapping(op,m){
 if(!exact(m,["tool","inputs","outputs"],["defaults"])||typeof m.tool!=="string"||!TOOL.test(m.tool)||!plain(m.inputs)||!plain(m.outputs))fail("Invalid AI provider operation mapping");
 const canonical=Object.keys(aiOperations["ai_"+op][1]).filter(k=>!["provider","confirmMetered"].includes(k));
 if(!exact(m.inputs,canonical)||Object.values(m.inputs).some(v=>!fieldPath(v)))fail("AI provider must map every canonical operation input");
 const outputs=Object.keys(m.outputs);
 if(!outputs.length||outputs.some(k=>!RESULT_KEYS.includes(k)||!fieldPath(m.outputs[k])))fail("Invalid AI provider result mapping");
 if(op.startsWith("job_")&&!Object.hasOwn(m.outputs,"status"))fail("AI job mappings require a status result field");
 if(GENERATION.has(op)&&!["jobId","assetId","text"].some(k=>Object.hasOwn(m.outputs,k)))fail("Generation mapping requires a job, asset or text result");
 const defaults=m.defaults??{};
 if(!plain(defaults)||!defaultsValid(defaults)||Buffer.byteLength(JSON.stringify(defaults),"utf8")>4096)fail("Invalid noncredential AI provider defaults");
 const probe=argumentTree(defaults);for(const name of Object.values(m.inputs))put(probe,name,null);
}
function validateProvider(p){
 if(!exact(p,["id","serverId","enabled","costMode","allowMetered","operations"],["approvedAssets"])||typeof p.id!=="string"||typeof p.serverId!=="string"||!ID.test(p.id)||!ID.test(p.serverId)||typeof p.enabled!=="boolean"||!["local","metered"].includes(p.costMode)||typeof p.allowMetered!=="boolean"||!plain(p.operations)||Object.keys(p.operations).length>ALL.size)fail("Invalid AI provider configuration");
 if(p.costMode==="local"&&p.allowMetered)fail("Local AI providers cannot enable metered consent");
 for(const [op,m] of Object.entries(p.operations)){if(!ALL.has(op))fail("Unknown AI provider operation");validateMapping(op,m);}
 const approved=p.approvedAssets??[];
 if(!Array.isArray(approved)||approved.length>100||approved.some(a=>!exact(a,["agentId","projectId","assetId","kind"])||typeof a.agentId!=="string"||a.agentId.length<1||a.agentId.length>80||typeof a.projectId!=="string"||a.projectId.length<1||a.projectId.length>80||!opaque(a.assetId)||!["image","audio","video"].includes(a.kind)))fail("Invalid locally approved provider assets");
}
async function config(){
 const name=process.env.MADA_AI_PROVIDER_CONFIG||DEFAULT;
 if(!path.isAbsolute(name))fail("Local AI provider config must use an absolute local filename");
 let h;
 try{
  const before=await fs.lstat(name);
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>96000||(before.mode&0o077)!==0)fail("AI provider config must be a private regular file with mode 0600");
  h=await fs.open(name,constants.O_RDONLY|(process.platform==="win32"?0:constants.O_NOFOLLOW||0));
  const st=await h.stat();if(st.dev!==before.dev||st.ino!==before.ino||st.size!==before.size||st.nlink!==1)fail("AI provider configuration changed");
  const raw=await h.readFile("utf8");if(Buffer.byteLength(raw,"utf8")>96000)fail("AI provider configuration exceeds limit");
  const after=await h.stat();if(after.size!==st.size||after.mtimeMs!==st.mtimeMs||after.ctimeMs!==st.ctimeMs)fail("AI provider configuration changed");
  let c;try{c=JSON.parse(raw);}catch{fail("Invalid AI provider JSON");}
  if(!exact(c,["version","providers"])||c.version!==1||!Array.isArray(c.providers)||c.providers.length>12)fail("AI provider config must use version 1 and at most 12 entries");
  const ids=new Set();for(const p of c.providers){validateProvider(p);if(ids.has(p.id))fail("Duplicate AI provider alias");ids.add(p.id);}
  return {configured:true,providers:c.providers};
 }catch(e){if(e.code==="ENOENT")return {configured:false,providers:[]};throw e;}
 finally{if(h)await h.close();}
}
function bridgeConfig(){const value=process.env.MADA_AI_MCP_CONFIG;if(value&&!path.isAbsolute(value))fail("Local AI MCP config filename must be absolute");return value||undefined;}
function prune(){const now=Date.now();for(const map of [jobs,assets])for(const [k,v] of map)if(v.expiresAt<=now)map.delete(k);}
const key=(owner,provider,id)=>JSON.stringify([owner,provider,id]);
function register(map,owner,p,id,kind){
 if(!opaque(id))return;
 const k=key(owner,p.id,id),previous=map.get(k);
 // A provider returning the same opaque identifier to a different paired
 // project must not silently create a second ownership grant.
 for(const [otherKey,item] of map){
  if(otherKey===k||item.serverId!==p.serverId)continue;
  const [otherOwner,,otherId]=JSON.parse(otherKey);
  if(otherOwner!==owner&&otherId===id)fail("Provider identifier is already associated with a different paired project");
 }
 if(!previous&&map.size>=256)fail("AI provider ownership registry capacity reached");
 map.set(k,{serverId:p.serverId,fingerprint:configFingerprint(p),kind,expiresAt:Date.now()+TTL});
}
function record(map,owner,p,id){
 const item=map.get(key(owner,p.id,id));
 if(!item||item.serverId!==p.serverId||item.fingerprint!==configFingerprint(p)||item.expiresAt<=Date.now())return null;
 return item;
}
function permittedAsset(project,owner,p,id,wanted){
 const owned=record(assets,owner,p,id);
 if(owned&&wanted.includes(owned.kind))return true;
 return (p.approvedAssets||[]).some(a=>a.agentId===project.agentId&&a.projectId===project.projectId&&a.assetId===id&&wanted.includes(a.kind));
}
function payload(op,m,a){
 const tree=argumentTree(m.defaults||{});
 for(const [name,mapped] of Object.entries(m.inputs)){
  const v=a[name];
  if(typeof v==="string"&&!cleanString(v,4000))fail("Credential-like values are not allowed in AI provider requests");
  if(["assetId","jobId","voiceId"].includes(name)&&!opaque(v))fail("Expected an opaque provider identifier, not a URL or file");
  if(name==="language"&&!/^(?:auto|[a-z]{2,3}(?:-[A-Z]{2})?)$/.test(v))fail("Expected an ISO language code or auto");
  put(tree,mapped,v);
 }
 const args=materialize(tree);
 if(Buffer.byteLength(JSON.stringify(args),"utf8")>16000)fail("Mapped AI provider arguments exceed limits");
 return args;
}
function responseSource(response){
 if(plain(response.structuredContent))return response.structuredContent;
 const text=response.content?.find(c=>c.type==="text")?.text;
 if(typeof text==="string"){
  try{const parsed=JSON.parse(text);if(plain(parsed))return parsed;}catch{}
  return {text};
 }
 return {};
}
async function providerStatus(c){
 const bridge=await listMcpIntegrations(bridgeConfig());
 return {configured:c.configured,enabled:process.env.MADA_ENABLE_AI_PROVIDER_CALLS==="1",providers:c.providers.map(p=>{
  const b=bridge.servers.find(s=>s.serverId===p.serverId);
  return {provider:p.id,costMode:p.costMode,enabled:p.enabled,allowMetered:p.allowMetered,bridgeReady:Boolean(b?.ready),bridgeWriteEnabled:Boolean(b?.writeEnabled),missingEnvironmentCount:b?.missingEnvironmentVariables?.length??null,operations:Object.keys(p.operations).map(op=>"ai_"+op),liveVerified:false};
 }),note:"Local configuration only; no provider API or generation was called. Actual mapped tool availability is checked when invoked."};
}
export async function runAi(project,owner,op,a){
 const c=await config();
 if(op==="ai_provider_status")return providerStatus(c);
 if(process.env.MADA_ENABLE_AI_PROVIDER_CALLS!=="1")fail("AI provider calls require explicit local agent opt-in");
 if(!ID.test(a.provider))fail("Expected a locally configured provider alias");
 const p=c.providers.find(x=>x.id===a.provider);
 if(!p?.enabled)fail("AI provider is not configured or enabled");
 const short=op.slice(3),m=p.operations[short];
 if(!m)fail("AI provider operation is not configured");
 if(p.costMode==="metered"&&(!p.allowMetered||a.confirmMetered!==true))fail("Metered AI provider requires explicit local and per-request consent");
 prune();
 let kind=kinds[short]||"text";
 if(short.startsWith("job_")){
  const own=opaque(a.jobId)&&record(jobs,owner,p,a.jobId);if(!own)fail("AI provider job is not owned by this project or its mapping changed");
  kind=own.kind;
 }
 if(short==="image_edit"&&!permittedAsset(project,owner,p,a.assetId,["image"]))fail("Image provider asset is not approved for this project");
 if(short==="audio_transcribe"&&!permittedAsset(project,owner,p,a.assetId,["audio","video"]))fail("Audio provider asset is not approved for this project");
 if(GENERATION.has(short)&&(jobs.size>=256||assets.size>=256))fail("AI provider ownership registry capacity reached");
 const args=payload(short,m,a);
 if(active>=2)fail("AI provider execution capacity reached");
 active++;
 try{
  // The existing MCP bridge applies the local server/tool allowlist and
  // credential configuration. Never retry a potentially metered call.
  let r;
  try{r=await callAllowedMcpTool(p.serverId,m.tool,args,bridgeConfig(),{requireWrite:GENERATION.has(short)||short==="job_cancel"});}
  catch{fail("AI provider bridge rejected the call or its outcome is unknown; no automatic retry");}
  if(r.isError)fail("AI provider reported an error; no automatic retry");
  const source=responseSource(r),out={provider:p.id,operation:op,costMode:p.costMode,providerResponded:true};
  for(const [name,fieldName] of Object.entries(m.outputs)){
   const v=get(source,fieldName);if(v===undefined||v===null)continue;
   if(name==="jobId"||name==="assetId"){if(opaque(v))out[name]=v;}
   else if(typeof v==="string")out[name]=safe(v,name==="text"?4000:120);
  }
  if(short.startsWith("job_")&&out.jobId&&out.jobId!==a.jobId)fail("Provider returned a different job identifier");
  if(short.startsWith("job_")&&!out.status)fail("Provider response did not contain the mapped job status");
  if(GENERATION.has(short)&&!out.jobId&&!out.assetId&&!out.text)fail("Provider response did not contain a mapped generation result");
  if(out.jobId)register(jobs,owner,p,out.jobId,kind);
  if(out.assetId&&kind!=="text")register(assets,owner,p,out.assetId,kind);
  if(short.startsWith("job_")&&!out.jobId)out.jobId=a.jobId;
  return out;
 }finally{active--;}
}
