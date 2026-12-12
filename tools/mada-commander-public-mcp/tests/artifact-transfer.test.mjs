import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {runExtra} from "../lib/workspace.mjs";
const sha=b=>createHash("sha256").update(b).digest("hex");
function wav(size){
 const length=44+size,b=Buffer.alloc(length);
 b.write("RIFF",0);b.writeUInt32LE(length-8,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(size,40);
 return b;
}
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"mada-artifact-test-"));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const p={agentId:"fixture-agent",projectId:"fixture",path:root};
 return {root,p,call:(op,args,project=p)=>runExtra(project,{op,args})};
}
test("artifact listing and large exclusive local copy are real and fail closed",async t=>{
 const {root,call}=await fixture(t),b=wav(2*1024*1024);
 await fs.mkdir(path.join(root,"media"));await fs.writeFile(path.join(root,"media","record.wav"),b);
 await fs.writeFile(path.join(root,"bad.png"),"not an image");
 await fs.writeFile(path.join(root,".env"),"private fixture");
 await fs.mkdir(path.join(root,"node_modules"));await fs.writeFile(path.join(root,"node_modules","private.wav"),b);
 await fs.symlink(path.join(root,"media","record.wav"),path.join(root,"link.wav"));
 const listed=await call("artifact_list",{directory:".",limit:100});
 assert.ok(listed.artifacts.some(x=>x.relativeFile==="media/record.wav"));
 assert.ok(!listed.artifacts.some(x=>x.relativeFile==="link.wav"||x.relativeFile.includes("node_modules")||x.relativeFile===".env"));
 const copied=await call("artifact_copy",{relativeFile:"media/record.wav",destination:"copy.wav"});
 assert.equal(copied.bytes,b.length);assert.equal(copied.sha256,sha(b));
 assert.deepEqual(await fs.readFile(path.join(root,"copy.wav")),b);
 await assert.rejects(()=>call("artifact_copy",{relativeFile:"media/record.wav",destination:"copy.wav"}));
 await assert.rejects(()=>call("artifact_copy",{relativeFile:"link.wav",destination:"another.wav"}));
 await assert.rejects(()=>call("artifact_copy",{relativeFile:"bad.png",destination:"another.png"}));
 await assert.rejects(()=>call("artifact_list",{directory:"../",limit:10}));
});
test("binary upload and download require opt-in, exact offsets and owner isolation",async t=>{
 const {root,p,call}=await fixture(t),b=wav(76800),previous=process.env.MADA_ENABLE_BINARY_TRANSFER;
 t.after(()=>{if(previous===undefined)delete process.env.MADA_ENABLE_BINARY_TRANSFER;else process.env.MADA_ENABLE_BINARY_TRANSFER=previous;});
 delete process.env.MADA_ENABLE_BINARY_TRANSFER;
 const start={destination:"upload.wav",bytes:b.length,sha256:sha(b)};
 await assert.rejects(()=>call("binary_upload_start",start),/disabled/);
 process.env.MADA_ENABLE_BINARY_TRANSFER="1";
 const s=await call("binary_upload_start",start);
 const other={...p,projectId:"other"};
 await assert.rejects(()=>call("binary_upload_status",{transferId:s.transferId},other),/unavailable/);
 await assert.rejects(()=>call("binary_upload_append",{transferId:s.transferId,offset:1,base64:"AAAA"}));
 await assert.rejects(()=>call("binary_upload_append",{transferId:s.transferId,offset:0,base64:"abd="}));
 await assert.rejects(()=>call("binary_upload_finish",{transferId:s.transferId}),/incomplete/);
 let offset=0;
 while(offset<b.length){
  const chunk=b.subarray(offset,offset+32768);
  const r=await call("binary_upload_append",{transferId:s.transferId,offset,base64:chunk.toString("base64")});
  offset+=chunk.length;assert.equal(r.nextOffset,offset);
 }
 assert.equal((await call("binary_upload_status",{transferId:s.transferId})).nextOffset,b.length);
 const saved=await call("binary_upload_finish",{transferId:s.transferId});
 assert.equal(saved.sha256,sha(b));assert.deepEqual(await fs.readFile(path.join(root,"upload.wav")),b);
 await assert.rejects(()=>call("binary_upload_status",{transferId:s.transferId}));
 await assert.rejects(()=>call("binary_upload_start",start));
 const dl=await call("binary_download_start",{relativeFile:"upload.wav"});
 assert.equal(dl.bytes,b.length);assert.equal(dl.sha256,sha(b));
 await assert.rejects(()=>call("binary_download_chunk",{transferId:dl.transferId,offset:0,length:4096},other));
 // Change the original after snapshot; returned bytes must still match the approved snapshot.
 await fs.writeFile(path.join(root,"upload.wav"),wav(2048));
 const chunks=[];offset=0;
 while(offset!==null){
  const r=await call("binary_download_chunk",{transferId:dl.transferId,offset,length:4096});
  const chunk=Buffer.from(r.base64,"base64");assert.equal(r.chunkSha256,sha(chunk));chunks.push(chunk);offset=r.nextOffset;
 }
 assert.deepEqual(Buffer.concat(chunks),b);
 assert.equal((await call("binary_download_close",{transferId:dl.transferId})).released,true);
 await assert.rejects(()=>call("binary_download_chunk",{transferId:dl.transferId,offset:0,length:1}));
 const cancel=await call("binary_upload_start",{...start,destination:"cancel.wav"});
 assert.equal((await call("binary_upload_cancel",{transferId:cancel.transferId})).released,true);
 await assert.rejects(()=>fs.stat(path.join(root,"cancel.wav")));
 const wrong=await call("binary_upload_start",{destination:"bad.wav",bytes:4,sha256:"0".repeat(64)});
 await call("binary_upload_append",{transferId:wrong.transferId,offset:0,base64:"AAAAAA=="});
 await assert.rejects(()=>call("binary_upload_finish",{transferId:wrong.transferId}),/digest/);
 await assert.rejects(()=>fs.stat(path.join(root,"bad.wav")));
 const wrongFormat=Buffer.from("not a WAV");
 const invalid=await call("binary_upload_start",{destination:"bad-format.wav",bytes:wrongFormat.length,sha256:sha(wrongFormat)});
 await call("binary_upload_append",{transferId:invalid.transferId,offset:0,base64:wrongFormat.toString("base64")});
 await assert.rejects(()=>call("binary_upload_finish",{transferId:invalid.transferId}),/signature/);
 await assert.rejects(()=>fs.stat(path.join(root,"bad-format.wav")));
 await assert.rejects(()=>call("binary_upload_start",{...start,destination:".env"}));
});
