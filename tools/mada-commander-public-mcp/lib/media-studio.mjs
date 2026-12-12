import fs from "node:fs/promises";
import {constants} from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import {boundedFile,binaryChecksum} from "./developer-tools.mjs";
import {resolveWorkspacePath} from "./agent-operations.mjs";
import {redactSensitive} from "./security.mjs";
import {mediaOperations} from "./media-catalog.mjs";

const MAX_INPUT=128*1024*1024, MAX_OUTPUT=64*1024*1024;
const MAX_PIXELS=12_000_000, MAX_DURATION=600;
const DEMUX={
 ".png":["png_pipe"],".jpg":["jpeg_pipe"],".jpeg":["jpeg_pipe"],".webp":["webp_pipe"],
 ".wav":["wav"],".mp3":["mp3"],".flac":["flac"],".ogg":["ogg"],
 ".m4a":["mov","-enable_drefs","0","-use_absolute_path","0"],
 ".mp4":["mov","-enable_drefs","0","-use_absolute_path","0"],
 ".mov":["mov","-enable_drefs","0","-use_absolute_path","0"],
 ".webm":["matroska"],".mkv":["matroska"]
};
const IMG=new Set([".png",".jpg",".jpeg",".webp"]);
const AUD=new Set([".wav",".mp3",".flac",".ogg",".m4a"]);
const VID=new Set([".mp4",".mov",".webm",".mkv"]);
const ext=file=>path.extname(file).toLowerCase();
const sec=ms=>(ms/1000).toFixed(3);
function fail(message){throw Error(message);}
function requireExt(file,set){if(!set.has(ext(file))) fail("Unsupported media extension");}
function inputArgs(file){
 const [format,...opts]=DEMUX[ext(file)];
 return ["-protocol_whitelist","file,pipe","-f",format,...opts,"-i",file];
}
function run(program,args,cwd,timeoutMs=40000,outputFile=null){
 return new Promise((resolve,reject)=>{
  // A child process gets only its execution environment, not application credentials.
  const env={PATH:process.env.PATH,HOME:cwd,TMPDIR:cwd,TEMP:cwd,TMP:cwd,LANG:"C",LC_ALL:"C"};
  for(const name of ["SystemRoot","WINDIR","LD_LIBRARY_PATH","PREFIX","TESSDATA_PREFIX"]) if(process.env[name]) env[name]=process.env[name];
  const child=spawn(program,args,{cwd,env,shell:false,windowsHide:true,stdio:["ignore","pipe","pipe"]});
  let stdout=[],length=0,reason="",settled=false;
  const stop=message=>{if(!reason){reason=message;child.kill("SIGKILL");}};
  const deadline=setTimeout(()=>stop("Media execution deadline exceeded"),timeoutMs);
  const monitor=outputFile?setInterval(()=>{fs.stat(outputFile).then(s=>{if(s.size>MAX_OUTPUT)stop("Media output exceeds limit");}).catch(()=>{});},200):null;
  function finish(error,value){if(settled)return;settled=true;clearTimeout(deadline);if(monitor)clearInterval(monitor);error?reject(error):resolve(value);}
  child.stdout.on("data",chunk=>{
   length+=chunk.length;
   if(length>65536)stop("Media command output exceeds limit");else stdout.push(chunk);
  });
  // Consume stderr without propagating paths, metadata or credentials.
  child.stderr.resume();
  child.once("error",()=>finish(Error("Local media executable unavailable")));
  child.once("close",code=>finish(reason?Error(reason):code===0?null:Error("Local media command failed (exit "+code+")"),Buffer.concat(stdout).toString("utf8")));
 });
}
async function snapshot(project,file,dir,index){
 if(!Object.hasOwn(DEMUX,ext(file)))fail("Unsupported input format");
 const target=path.join(dir,"input"+index+ext(file));
 await boundedFile(project,file,MAX_INPUT,async(handle,st)=>{
  if(st.size===0)fail("Empty media input");
  const out=await fs.open(target,"wx",0o600),buffer=Buffer.alloc(128*1024);
  try {
   let offset=0;
   while(offset<st.size){
    const {bytesRead}=await handle.read(buffer,0,Math.min(buffer.length,st.size-offset),offset);
    if(!bytesRead)fail("Media input changed");
    let written=0;
    while(written<bytesRead){const r=await out.write(buffer,written,bytesRead-written,offset+written);if(!r.bytesWritten)fail("Snapshot write incomplete");written+=r.bytesWritten;}
    offset+=bytesRead;
   }
  } finally{await out.close();}
 });
 return target;
}
async function probe(file,cwd,kind){
 const [format,...opts]=DEMUX[ext(file)];
 const raw=await run("ffprobe",["-v","error","-max_alloc","134217728","-protocol_whitelist","file,pipe","-f",format,...opts,
   "-show_entries","stream=index,codec_type,codec_name,width,height,sample_rate,channels,duration:format=duration",
   "-of","json",file],cwd,10000);
 const parsed=JSON.parse(raw),streams=Array.isArray(parsed.streams)?parsed.streams:[];
 if(streams.length>16)fail("Too many media streams");
 const video=streams.find(s=>s.codec_type==="video"),audio=streams.find(s=>s.codec_type==="audio");
 const duration=Number(parsed.format?.duration??video?.duration??audio?.duration);
 if(kind==="image"&&!video)fail("Expected an image stream");
 if(kind==="video"&&!video)fail("Expected a video stream");
 if(kind==="audio"&&!audio)fail("Expected an audio stream");
 if(video&&(!Number.isSafeInteger(video.width)||!Number.isSafeInteger(video.height)||video.width<1||video.height<1||video.width>4096||video.height>4096||video.width*video.height>MAX_PIXELS))fail("Media dimensions exceed safe limits");
 if(audio&&(!Number.isSafeInteger(audio.channels)||audio.channels<1||audio.channels>8||!Number.isFinite(Number(audio.sample_rate))||Number(audio.sample_rate)>192000))fail("Unsupported audio channel or rate");
 if(kind!=="image"&&(!Number.isFinite(duration)||duration<=0||duration>MAX_DURATION))fail("Media duration must be between 0 and 600 seconds");
 return {durationMs:kind==="image"?null:Math.round(duration*1000),
   video:video?{width:video.width,height:video.height,codec:String(video.codec_name||"unknown").slice(0,40)}:null,
   audio:audio?{channels:audio.channels,sampleRate:Number(audio.sample_rate),codec:String(audio.codec_name||"unknown").slice(0,40)}:null,
   bytes:(await fs.stat(file)).size};
}
function imageCodec(extension,quality){
 if(extension===".png")return ["-c:v","png","-pix_fmt","rgba","-f","image2","-update","1"];
 if(extension===".jpg"||extension===".jpeg")return ["-c:v","mjpeg","-q:v",String(Math.round(31-quality*29/100)),"-pix_fmt","yuvj420p","-f","image2","-update","1"];
 if(extension===".webp")return ["-c:v","libwebp","-quality",String(quality),"-f","webp"];
 fail("Unsupported image output");
}
function audioCodec(extension){
 if(extension===".wav")return ["-c:a","pcm_s16le","-f","wav"];
 if(extension===".mp3")return ["-c:a","libmp3lame","-q:a","4","-f","mp3"];
 if(extension===".flac")return ["-c:a","flac","-f","flac"];
 if(extension===".ogg")return ["-c:a","libopus","-b:a","96k","-f","ogg"];
 if(extension===".m4a")return ["-c:a","aac","-b:a","128k","-f","ipod"];
 fail("Unsupported audio output");
}
function videoCodec(extension){
 const common=["-pix_fmt","yuv420p","-threads","2"];
 if(extension===".webm")return [...common,"-c:v","libvpx-vp9","-deadline","realtime","-cpu-used","6","-crf","32","-b:v","0","-c:a","libopus","-f","webm"];
 if(extension===".mp4"||extension===".mov"||extension===".mkv")return [...common,"-c:v","libx264","-preset","ultrafast","-crf","23","-c:a","aac","-b:a","128k","-f",extension===".mkv"?"matroska":extension===".mov"?"mov":"mp4"];
 fail("Unsupported video output");
}
function rotate(deg){if(deg===90)return "transpose=clock";if(deg===180)return "hflip,vflip";if(deg===270)return "transpose=cclock";fail("Unsupported rotation");}
function checkDims(w,h){if(w*h>MAX_PIXELS)fail("Output resolution exceeds pixel budget");}
function timeRange(a,p){if(a.startMs>=p.durationMs||a.startMs+a.durationMs>p.durationMs+30)fail("Time range exceeds media duration");}
function fit(w,h,p){return "scale="+Math.min(w,p.video.width)+":"+Math.min(h,p.video.height)+":force_original_aspect_ratio=decrease";}
async function render(dir,inputs,opts,dest,kind){
 const extension=ext(dest),out=path.join(dir,"render"+extension);
 const enc=kind==="image"?imageCodec(extension,opts.quality??85):kind==="audio"?audioCodec(extension):videoCodec(extension);
 const args=["-v","error","-nostdin","-n","-max_alloc","134217728","-filter_threads","1","-filter_complex_threads","1",
   ...inputs.flatMap(inputArgs),"-map_metadata","-1","-map_chapters","-1","-sn","-dn",...opts.args,...enc,out];
 await run("ffmpeg",args,dir,60000,out);
 const s=await fs.lstat(out);if(!s.isFile()||s.size===0||s.size>MAX_OUTPUT)fail("Invalid rendered artifact");
 const details=await probe(out,dir,kind);
 return {out,details};
}
let active=0;
export async function runMedia(project,op,a){
 if(!Object.hasOwn(mediaOperations,op))fail("Unknown media operation");
 if(active>=2)fail("Local media operation capacity reached");
 const category=op.startsWith("image_")?"image":op.startsWith("audio_")&&op!=="audio_extract"?"audio":"video";
 const inputSet=category==="image"?IMG:category==="audio"?AUD:VID;
 requireExt(a.relativeFile,inputSet);
 const outputKind=op==="video_thumbnail"?"image":op==="audio_extract"?"audio":category;
 if(a.destination){
  requireExt(a.destination,outputKind==="image"?IMG:outputKind==="audio"?AUD:VID);
  if(a.relativeFile===a.destination||a.secondFile===a.destination)fail("Destination must be a new artifact");
  const {target}=await resolveWorkspacePath(project,a.destination,{allowMissingLeaf:true});
  try{await fs.lstat(target);fail("Destination already exists");}catch(e){if(e.code!=="ENOENT")throw e;}
 }
 if(a.secondFile)requireExt(a.secondFile,inputSet);
 active++;
 let dir;
 try {
  dir=await fs.mkdtemp(path.join(os.tmpdir(),"mada-media-"));
  const input=await snapshot(project,a.relativeFile,dir,0);
  const p=await probe(input,dir,category);
  if(op.endsWith("_info"))return {relativeFile:a.relativeFile,...p};
  if(op==="image_ocr"){
   const raw=await run("tesseract",[input,"stdout","-l","eng","--psm","6"],dir,20000);
   return {relativeFile:a.relativeFile,text:redactSensitive(raw,4000),truncated:raw.length>4000,language:"eng"};
  }
  const inputs=[input];let p2=null;
  if(a.secondFile){const second=await snapshot(project,a.secondFile,dir,1);inputs.push(second);p2=await probe(second,dir,category);}
  let args=outputKind==="image"?["-map","0:v:0","-frames:v","1","-an"]:outputKind==="audio"?["-map","0:a:0","-vn"]:["-map","0:v:0","-map","0:a:0?"];
  let quality;
  if(outputKind==="video"&&p.video&&(p.video.width%2||p.video.height%2))fail("Video input dimensions must be even; use an even-sized source");
  switch(op){
   case "image_convert":case "audio_convert":case "video_convert":case "audio_extract":break;
   case "image_resize":case "video_resize":
    checkDims(a.width,a.height);
    if(op==="video_resize"&&(a.width%2||a.height%2))fail("Video dimensions must be even");
    args.push("-vf","scale="+a.width+":"+a.height);break;
   case "image_crop":
    checkDims(a.width,a.height);
    if(a.x+a.width>p.video.width||a.y+a.height>p.video.height)fail("Crop exceeds image bounds");
    args.push("-vf","crop="+a.width+":"+a.height+":"+a.x+":"+a.y+":exact=1");break;
   case "image_rotate":case "video_rotate":args.push("-vf",rotate(a.degrees));break;
   case "image_flip":args.push("-vf",a.axis==="horizontal"?"hflip":"vflip");break;
   case "image_grayscale":args.push("-vf","format=gray");break;
   case "image_thumbnail":args.push("-vf",fit(a.width,a.height,p));break;
   case "image_compress":
    if(![".jpg",".jpeg",".webp"].includes(ext(a.destination)))fail("Compression quality requires JPEG or WebP");
    quality=a.quality;break;
   case "audio_cut":case "video_cut":timeRange(a,p);args.push("-ss",sec(a.startMs),"-t",sec(a.durationMs));break;
   case "audio_normalize":args.push("-af","loudnorm=I=-16:TP=-1.5:LRA=11","-ar","48000");break;
   case "audio_denoise":args.push("-af","afftdn");break;
   case "audio_volume":args.push("-af","volume="+(a.percent/100));break;
   case "audio_fade":timeRange(a,p);args.push("-af","afade=t="+a.direction+":st="+sec(a.startMs)+":d="+sec(a.durationMs));break;
   case "audio_mix":args=["-filter_complex","[0:a:0][1:a:0]amix=inputs=2:duration=longest:normalize=1[a]","-map","[a]","-vn"];break;
   case "audio_resample":args.push("-ar",String(a.hertz));break;
   case "audio_channels":args.push("-ac",String(a.channels));break;
   case "audio_speed":args.push("-af","atempo="+(a.percent/100));break;
   case "video_thumbnail":
    if(a.startMs>=p.durationMs)fail("Thumbnail time exceeds video duration");
    args.push("-ss",sec(a.startMs));break;
   case "video_mute":args=["-map","0:v:0","-an"];break;
   case "video_speed":
    args.push("-vf","setpts="+(100/a.percent)+"*PTS");
    if(p.audio)args.push("-af","atempo="+(a.percent/100));
    break;
   case "video_merge":{
    if(Boolean(p.audio)!==Boolean(p2.audio))fail("Both videos must have audio or both must be silent");
    if(p.durationMs+p2.durationMs>MAX_DURATION*1000)fail("Merged duration exceeds 600 seconds");
    const scale="scale="+p.video.width+":"+p.video.height+",setsar=1,fps=25,format=yuv420p,setpts=PTS-STARTPTS";
    let filter="[0:v:0]"+scale+"[v0];[1:v:0]"+scale+"[v1];";
    if(p.audio){filter+="[0:a:0]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS[a0];[1:a:0]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS[a1];[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]";args=["-filter_complex",filter,"-map","[v]","-map","[a]"];}
    else{filter+="[v0][v1]concat=n=2:v=1:a=0[v]";args=["-filter_complex",filter,"-map","[v]","-an"];}
    break;
   }
   default:fail("Unimplemented media operation");
  }
  const {out,details}=await render(dir,inputs,{args,quality},a.destination,outputKind);
  const {target}=await resolveWorkspacePath(project,a.destination,{allowMissingLeaf:true});
  await fs.copyFile(out,target,constants.COPYFILE_EXCL);
  const check=await binaryChecksum(project,a.destination);
  if(check.bytes!==details.bytes)fail("Published media size mismatch");
  return {relativeFile:a.destination,...details,sha256:check.sha256};
 } finally{active--;if(dir)await fs.rm(dir,{recursive:true,force:true});}
}
