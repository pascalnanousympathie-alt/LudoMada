import fs from "node:fs/promises";
import {constants} from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {boundedFile,binaryChecksum} from "./developer-tools.mjs";
import {resolveWorkspacePath,partsFor} from "./agent-operations.mjs";
import {redactSensitive} from "./security.mjs";

const MAX=256*1024*1024, MAX_CHUNK=32768, TTL=30*60*1000;
const APPROVED=new Set([".png",".jpg",".jpeg",".webp",".gif",".bmp",".ico",".wav",".mp3",".flac",".ogg",".m4a",".mp4",".mov",".webm",".mkv",".pdf",".apk",".aab",".wasm",".glb"]);
const sessions=new Map();
const ext=name=>path.extname(name).toLowerCase();
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
function fail(message){throw Error(message);}
function allowed(file){if(!APPROVED.has(ext(file)))fail("Unsupported binary artifact type");}
function optIn(){if(process.env.MADA_ENABLE_BINARY_TRANSFER!=="1")fail("Binary MCP transfer is disabled on the local agent");}
function prefix(buf,hex){return buf.subarray(0,hex.length/2).toString("hex")===hex;}
function magic(file,b){
 const e=ext(file);
 if(e===".png")return prefix(b,"89504e470d0a1a0a");
 if(e===".jpg"||e===".jpeg")return prefix(b,"ffd8ff");
 if(e===".webp")return b.toString("ascii",0,4)==="RIFF"&&b.toString("ascii",8,12)==="WEBP";
 if(e===".wav")return b.toString("ascii",0,4)==="RIFF"&&b.toString("ascii",8,12)==="WAVE";
 if(e===".gif")return ["GIF87a","GIF89a"].includes(b.toString("ascii",0,6));
 if(e===".bmp")return b.toString("ascii",0,2)==="BM";
 if(e===".ico")return prefix(b,"00000100");
 if(e===".flac")return b.toString("ascii",0,4)==="fLaC";
 if(e===".ogg")return b.toString("ascii",0,4)==="OggS";
 if(e===".mp3")return b.toString("ascii",0,3)==="ID3"||(b.length>=2&&b[0]===255&&(b[1]&224)===224);
 if(e===".mp4"||e===".m4a"||e===".mov")return b.toString("ascii",4,8)==="ftyp";
 if(e===".webm"||e===".mkv")return prefix(b,"1a45dfa3");
 if(e===".pdf")return b.toString("ascii",0,5)==="%PDF-";
 if(e===".apk"||e===".aab")return prefix(b,"504b0304");
 if(e===".wasm")return prefix(b,"0061736d01000000");
 if(e===".glb")return b.toString("ascii",0,4)==="glTF";
 return false;
}
async function checkFormat(file,localFile){
 const h=await fs.open(localFile,"r");
 try{const b=Buffer.alloc(16);const {bytesRead}=await h.read(b,0,b.length,0);if(!magic(file,b.subarray(0,bytesRead)))fail("Artifact signature does not match its extension");}
 finally{await h.close();}
}
async function emptyDestination(project,name){
 allowed(name);
 const {target}=await resolveWorkspacePath(project,name,{allowMissingLeaf:true});
 try{await fs.lstat(target);fail("Destination already exists");}catch(e){if(e.code!=="ENOENT")throw e;}
 return target;
}
async function snapshot(project,name,localFile){
 allowed(name);
 return boundedFile(project,name,MAX,async(handle,st)=>{
  if(st.size===0)fail("Empty binary artifact");
  const out=await fs.open(localFile,"wx",0o600);
  const digest=createHash("sha256"),buf=Buffer.alloc(128*1024);
  let pos=0;
  const deadline=Date.now()+30000;
  try{
   while(pos<st.size){
    if(Date.now()>deadline)fail("Artifact snapshot deadline exceeded");
    const {bytesRead}=await handle.read(buf,0,Math.min(buf.length,st.size-pos),pos);
    if(!bytesRead)fail("Source changed during snapshot");
    if(pos===0&&!magic(name,buf.subarray(0,bytesRead)))fail("Artifact signature does not match its extension");
    digest.update(buf.subarray(0,bytesRead));
    let wrote=0;
    while(wrote<bytesRead){const r=await out.write(buf,wrote,bytesRead-wrote,pos+wrote);if(!r.bytesWritten)fail("Snapshot write incomplete");wrote+=r.bytesWritten;}
    pos+=bytesRead;
   }
  }finally{await out.close();}
  return {bytes:pos,sha256:digest.digest("hex")};
 });
}
async function fileHash(file){
 const h=await fs.open(file,"r"),digest=createHash("sha256"),buf=Buffer.alloc(128*1024);
 let pos=0;const deadline=Date.now()+30000;
 try{
  const st=await h.stat();if(!st.isFile()||st.size>MAX)fail("Invalid temporary artifact");
  while(pos<st.size){
   if(Date.now()>deadline)fail("Artifact digest deadline exceeded");
   const {bytesRead}=await h.read(buf,0,Math.min(buf.length,st.size-pos),pos);
   if(!bytesRead)fail("Temporary artifact changed");
   digest.update(buf.subarray(0,bytesRead));pos+=bytesRead;
  }
 }finally{await h.close();}
 return {bytes:pos,sha256:digest.digest("hex")};
}
async function publish(project,name,localFile,expected){
 const target=await emptyDestination(project,name);
 await fs.copyFile(localFile,target,constants.COPYFILE_EXCL);
 const check=await binaryChecksum(project,name);
 if(check.bytes!==expected.bytes||check.sha256!==expected.sha256)fail("Published artifact verification failed");
 return {relativeFile:name,bytes:check.bytes,sha256:check.sha256};
}
async function listArtifacts(project,a){
 const initial=await resolveWorkspacePath(project,a.directory,{allowRoot:true});
 if(!(await fs.lstat(initial.target)).isDirectory())fail("Expected directory");
 const todo=[a.directory==="."?"":a.directory],items=[];let visited=0,truncated=false;
 const deadline=Date.now()+5000;
 outer:while(todo.length){
  if(Date.now()>deadline){truncated=true;break;}
  const rel=todo.shift();
  const resolved=await resolveWorkspacePath(project,rel,{allowRoot:true});
  for await(const ent of await fs.opendir(resolved.target)){
   if(++visited>1500||Date.now()>deadline){truncated=true;break outer;}
   const name=rel?rel+"/"+ent.name:ent.name;
   try{partsFor(name);}catch{continue;}
   if(ent.isSymbolicLink()||redactSensitive(name,1000)!==name)continue;
   if(ent.isDirectory()){if(name.split("/").length<12)todo.push(name);else truncated=true;continue;}
   if(!ent.isFile()||!APPROVED.has(ext(name)))continue;
   try{
    const {target}=await resolveWorkspacePath(project,name);
    const st=await fs.lstat(target);
    if(st.isFile()&&st.nlink===1&&st.size>0&&st.size<=MAX)items.push({relativeFile:name,extension:ext(name),bytes:st.size});
   }catch{truncated=true;}
   if(items.length>=a.limit){truncated=true;break outer;}
  }
 }
 items.sort((a,b)=>a.relativeFile.localeCompare(b.relativeFile));
 return {artifacts:items,visited:Math.min(visited,1500),truncated};
}
async function release(id,s){
 if(sessions.get(id)===s)sessions.delete(id);
 clearTimeout(s.timer);
 if(s.dir)await fs.rm(s.dir,{recursive:true,force:true});
}
function touch(id,s){
 clearTimeout(s.timer);
 s.expiresAt=Date.now()+TTL;
 s.timer=setTimeout(()=>{if(!s.busy)release(id,s).catch(()=>{});else touch(id,s);},TTL);
 s.timer.unref();
}
async function reserve(owner,kind,name){
 if(sessions.size>=2)fail("Local binary transfer capacity reached");
 const id=randomUUID(),s={owner,kind,name,busy:true,offset:0,dir:null};
 sessions.set(id,s);
 try{s.dir=await fs.mkdtemp(path.join(os.tmpdir(),"mada-transfer-"));s.file=path.join(s.dir,"payload");touch(id,s);return {id,s};}
 catch(e){await release(id,s);throw e;}
}
function owned(id,owner,kind){
 const s=sessions.get(id);
 if(!s||s.owner!==owner||s.kind!==kind||s.busy||s.expiresAt<=Date.now())fail("Transfer unavailable");
 return s;
}
function status(id,s){return {transferId:id,relativeFile:s.name,bytes:s.bytes,sha256:s.sha256,nextOffset:s.offset,expiresAt:new Date(s.expiresAt).toISOString()};}
function decode(data){
 if(data.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))fail("Invalid canonical base64");
 const b=Buffer.from(data,"base64");
 if(b.length<1||b.length>MAX_CHUNK||b.toString("base64")!==data)fail("Invalid binary chunk length or encoding");
 return b;
}
async function writeChunk(s,b){
 const h=await fs.open(s.file,"r+");let wrote=0;
 try{
  if((await h.stat()).size!==s.offset)fail("Temporary artifact size mismatch");
  while(wrote<b.length){const r=await h.write(b,wrote,b.length-wrote,s.offset+wrote);if(!r.bytesWritten)fail("Chunk write incomplete");wrote+=r.bytesWritten;}
  if((await h.stat()).size!==s.offset+b.length)fail("Chunk size verification failed");
 }finally{await h.close();}
 s.offset+=wrote;
}
export async function runArtifact(project,owner,op,a){
 if(op==="artifact_list")return listArtifacts(project,a);
 if(op==="artifact_copy"){
  await emptyDestination(project,a.destination);allowed(a.relativeFile);
  if(ext(a.relativeFile)!==ext(a.destination))fail("Copy must preserve artifact extension");
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mada-copy-"));
  try{const file=path.join(dir,"payload"),meta=await snapshot(project,a.relativeFile,file);return await publish(project,a.destination,file,meta);}
  finally{await fs.rm(dir,{recursive:true,force:true});}
 }
 // Opaque binary content cannot be reliably redacted. The paired device
 // owner must explicitly enable transport; no credentials or private archives.
 optIn();
 if(op==="binary_upload_start"){
  await emptyDestination(project,a.destination);
  const {id,s}=await reserve(owner,"upload",a.destination);
  try{await fs.writeFile(s.file,Buffer.alloc(0),{mode:0o600,flag:"wx"});s.bytes=a.bytes;s.sha256=a.sha256;s.busy=false;return status(id,s);}
  catch(e){await release(id,s);throw e;}
 }
 if(op==="binary_download_start"){
  const {id,s}=await reserve(owner,"download",a.relativeFile);
  try{const meta=await snapshot(project,a.relativeFile,s.file);Object.assign(s,meta);s.busy=false;touch(id,s);return {...status(id,s),chunkBytes:4096};}
  catch(e){await release(id,s);throw e;}
 }
 const id=a.transferId,kind=op.startsWith("binary_upload_")?"upload":"download",s=owned(id,owner,kind);
 s.busy=true;
 try{
  switch(op){
   case "binary_upload_status":touch(id,s);return status(id,s);
   case "binary_upload_append":{
    const b=decode(a.base64);
    if(a.offset!==s.offset||s.offset+b.length>s.bytes)fail("Unexpected upload offset or size");
    try{await writeChunk(s,b);}catch(e){await release(id,s);throw e;}
    touch(id,s);return status(id,s);
   }
   case "binary_upload_finish":{
    if(s.offset!==s.bytes)fail("Upload incomplete");
    const actual=await fileHash(s.file);
    if(actual.bytes!==s.bytes||actual.sha256!==s.sha256){await release(id,s);fail("Artifact digest mismatch");}
    try{await checkFormat(s.name,s.file);}catch(e){await release(id,s);throw e;}
    const result=await publish(project,s.name,s.file,actual);
    await release(id,s);return result;
   }
   case "binary_upload_cancel":case "binary_download_close":
    await release(id,s);return {transferId:id,released:true};
   case "binary_download_chunk":{
    if(a.offset>=s.bytes)fail("Download offset out of range");
    const buf=Buffer.alloc(Math.min(a.length,s.bytes-a.offset)),h=await fs.open(s.file,"r");let pos=0;
    try{while(pos<buf.length){const r=await h.read(buf,pos,buf.length-pos,a.offset+pos);if(!r.bytesRead)fail("Snapshot changed");pos+=r.bytesRead;}}finally{await h.close();}
    touch(id,s);
    return {transferId:id,offset:a.offset,base64:buf.toString("base64"),chunkSha256:hash(buf),nextOffset:a.offset+pos<s.bytes?a.offset+pos:null};
   }
   default:fail("Unknown artifact operation");
  }
 }finally{s.busy=false;}
}
