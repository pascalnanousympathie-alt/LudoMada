import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {runExtra} from "../lib/workspace.mjs";
import {mediaOperations} from "../lib/media-catalog.mjs";
const fixture=(cwd,args)=>execFileSync("ffmpeg",["-v","error","-nostdin","-n","-filter_threads","1",...args],{cwd,timeout:30000,stdio:"pipe"});
test("all media operations perform real local work and preserve workspace boundaries",async(t)=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"mada-media-tests-"));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 fixture(root,["-f","lavfi","-i","color=c=red:s=160x120","-frames:v","1","-c:v","png","-threads","1","-update","1","source.png"]);
 fixture(root,["-f","lavfi","-i","sine=frequency=440:sample_rate=24000:duration=2","-c:a","pcm_s16le","sound.wav"]);
 fixture(root,["-f","lavfi","-i","sine=frequency=660:sample_rate=24000:duration=1","-c:a","pcm_s16le","second.wav"]);
 fixture(root,["-f","lavfi","-i","testsrc2=size=160x120:rate=25:duration=2","-f","lavfi","-i","sine=frequency=440:sample_rate=24000:duration=2","-c:v","libx264","-threads","1","-pix_fmt","yuv420p","-c:a","aac","-shortest","clip.mp4"]);
 const fontCandidates=[
  path.join(process.env.PREFIX||"/usr","share/fonts/TTF/DejaVuSans.ttf"),
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  "/system/fonts/Roboto-Regular.ttf"
 ];
 let font;
 for(const candidate of fontCandidates) {try{await fs.access(candidate);font=candidate;break;}catch{}}
 assert.ok(font,"A readable test font is required");
 // Use a real font rather than an ambiguous handmade bitmap.
 await fs.copyFile(font,path.join(root,"fixture.ttf"));
 fixture(root,["-f","lavfi","-i","color=c=white:s=640x180","-vf","drawtext=fontfile=fixture.ttf:text=HELLO WORLD:fontsize=64:fontcolor=black:x=30:y=50","-frames:v","1","-c:v","png","-threads","1","-update","1","ocr.png"]);
 const seen=new Set();
 const call=async(op,args)=>{const r=await runExtra({projectId:"media-test",path:root},{op,args});seen.add(op);return r;};
 const image=await call("image_info",{relativeFile:"source.png"});
 assert.equal(image.video.width,160);assert.equal(image.video.height,120);
 const audio=await call("audio_info",{relativeFile:"sound.wav"});assert.equal(audio.audio.sampleRate,24000);assert.equal(audio.durationMs,2000);
 const video=await call("video_info",{relativeFile:"clip.mp4"});assert.equal(video.video.width,160);assert.ok(video.audio);
 const ocr=await call("image_ocr",{relativeFile:"ocr.png"});assert.match(ocr.text,/HELLO WORLD/i);
 const checks=[
 ["image_convert","source.png","converted.jpg",{},r=>assert.equal(r.video.codec,"mjpeg")],
 ["image_resize","source.png","resized.png",{width:80,height:60},r=>assert.deepEqual([r.video.width,r.video.height],[80,60])],
 ["image_crop","source.png","cropped.png",{width:50,height:40,x:10,y:10},r=>assert.deepEqual([r.video.width,r.video.height],[50,40])],
 ["image_rotate","source.png","rotated.png",{degrees:90},r=>assert.deepEqual([r.video.width,r.video.height],[120,160])],
 ["image_flip","source.png","flipped.png",{axis:"horizontal"},r=>assert.equal(r.video.width,160)],
 ["image_grayscale","source.png","gray.png",{},r=>assert.equal(r.video.width,160)],
 ["image_thumbnail","source.png","thumb.png",{width:60,height:60},r=>assert.deepEqual([r.video.width,r.video.height],[60,45])],
 ["image_compress","source.png","compressed.webp",{quality:60},r=>assert.equal(r.video.codec,"webp")],
 ["audio_convert","sound.wav","converted.mp3",{},r=>assert.equal(r.audio.codec,"mp3")],
 ["audio_cut","sound.wav","cut.wav",{startMs:500,durationMs:750},r=>assert.ok(Math.abs(r.durationMs-750)<=40)],
 ["audio_normalize","sound.wav","normalized.wav",{},r=>assert.equal(r.audio.sampleRate,48000)],
 ["audio_denoise","sound.wav","denoised.wav",{},r=>assert.ok(r.durationMs>1500)],
 ["audio_volume","sound.wav","volume.wav",{percent:50},r=>assert.equal(r.durationMs,2000)],
 ["audio_fade","sound.wav","fade.wav",{startMs:0,durationMs:500,direction:"in"},r=>assert.equal(r.durationMs,2000)],
 ["audio_mix","sound.wav","mix.wav",{secondFile:"second.wav"},r=>assert.ok(r.durationMs>=1950)],
 ["audio_resample","sound.wav","resampled.wav",{hertz:16000},r=>assert.equal(r.audio.sampleRate,16000)],
 ["audio_channels","sound.wav","stereo.wav",{channels:2},r=>assert.equal(r.audio.channels,2)],
 ["audio_speed","sound.wav","fast.wav",{percent:200},r=>assert.ok(r.durationMs>850&&r.durationMs<1150)],
 ["video_convert","clip.mp4","converted.webm",{},r=>assert.equal(r.video.codec,"vp9")],
 ["video_cut","clip.mp4","cut.mp4",{startMs:500,durationMs:750},r=>assert.ok(r.durationMs>=680&&r.durationMs<900)],
 ["video_resize","clip.mp4","resized.mp4",{width:80,height:60},r=>assert.deepEqual([r.video.width,r.video.height],[80,60])],
 ["video_thumbnail","clip.mp4","frame.jpg",{startMs:500},r=>assert.equal(r.video.width,160)],
 ["video_mute","clip.mp4","muted.mp4",{},r=>assert.equal(r.audio,null)],
 ["audio_extract","clip.mp4","extracted.m4a",{},r=>assert.equal(r.video,null)],
 ["video_rotate","clip.mp4","rotated.mp4",{degrees:90},r=>assert.deepEqual([r.video.width,r.video.height],[120,160])],
 ["video_speed","clip.mp4","fast.mp4",{percent:200},r=>assert.ok(r.durationMs>=850&&r.durationMs<1200)],
 ["video_merge","clip.mp4","merged.mp4",{secondFile:"clip.mp4"},r=>{assert.ok(r.audio);assert.ok(r.durationMs>=3900&&r.durationMs<4300);}]
 ];
 for(const [op,relativeFile,destination,args,check] of checks){
  await t.test(op,async()=>{
   const r=await call(op,{relativeFile,destination,...args});
   assert.equal(r.relativeFile,destination);assert.match(r.sha256,/^[a-f0-9]{64}$/);
   assert.ok(r.bytes>0);assert.equal((await fs.stat(path.join(root,destination))).size,r.bytes);check(r);
  });
 }
 assert.deepEqual([...seen].sort(),Object.keys(mediaOperations).sort());
 const previous=await fs.readFile(path.join(root,"resized.png"));
 await assert.rejects(()=>call("image_resize",{relativeFile:"source.png",destination:"resized.png",width:40,height:40}));
 assert.deepEqual(await fs.readFile(path.join(root,"resized.png")),previous);
 await assert.rejects(()=>call("image_convert",{relativeFile:"../source.png",destination:"outside.png"}));
 await assert.rejects(()=>call("image_crop",{relativeFile:"source.png",destination:"outside.png",width:100,height:100,x:100,y:100}));
 await assert.rejects(()=>call("image_rotate",{relativeFile:"source.png",destination:"invalid.png",degrees:100}));
 await fs.symlink(path.join(root,"source.png"),path.join(root,"linked.png"));
 await assert.rejects(()=>call("image_info",{relativeFile:"linked.png"}));
 console.log("MEDIA_OPERATIONS_VERIFIED",seen.size);
});
