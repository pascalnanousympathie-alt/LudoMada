import path from "node:path";
import {Worker} from "node:worker_threads";
import {scanTree,safeSource} from "./developer-tools.mjs";
import {semanticOperations} from "./semantic-catalog.mjs";
const EXT=new Set([".ts",".tsx",".js",".jsx",".mjs",".cjs",".mts",".cts"]);
const SINGLE=new Set(["code_parse","code_outline","code_complexity","code_format_preview"]);
const MAX_FILE=128000,MAX_TOTAL=2000000,MAX_FILES=60;
const PROGRESS_PHASES=new Set(["compiler-loaded","program-building","program-ready","operation-running"]);
let active=0;
export async function runSemantic(project,op,args){
 if(!Object.hasOwn(semanticOperations,op))throw Error("Unknown semantic tool");
 if(!EXT.has(path.extname(args.relativeFile).toLowerCase()))throw Error("Expected a JavaScript or TypeScript source file");
 if(active>=2)throw Error("Semantic analysis capacity reached");
 active++;
 try{
  const primary=await safeSource(project,args.relativeFile,MAX_FILE);
  const files=[{name:args.relativeFile,text:primary.text}];
  let bytes=primary.bytes,skipped=0,truncated=false;
  if(!SINGLE.has(op)){
   const scan=await scanTree(project,".");
   truncated=scan.truncated;
   const deadline=Date.now()+5000;
   for(const file of scan.files){
    if(file.relativeFile===args.relativeFile||!EXT.has(path.extname(file.relativeFile).toLowerCase()))continue;
    if(files.length>=MAX_FILES||bytes>=MAX_TOTAL||Date.now()>deadline){truncated=true;break;}
    try{const f=await safeSource(project,file.relativeFile,Math.min(MAX_FILE,MAX_TOTAL-bytes));files.push({name:file.relativeFile,text:f.text});bytes+=f.bytes;}
    catch{skipped++;truncated=true;}
   }
  }
  const result=await new Promise((resolve,reject)=>{
   const worker=new Worker(new URL("./semantic-worker.mjs",import.meta.url),{
    workerData:{op,args,files},env:{},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:192,maxYoungGenerationSizeMb:32,stackSizeMb:4}
   });
   let done=false,phase="worker-start";
   const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);worker.terminate().catch(()=>{});error?reject(error):resolve(value);};
   // Progress messages do not reset or extend the existing wall-clock deadline.
   const timer=setTimeout(()=>finish(Error("Semantic analysis deadline exceeded ("+phase+")")),25000);
   worker.on("message",message=>{
    if(done)return;
    if(PROGRESS_PHASES.has(message?.phase)){phase=message.phase;return;}
    if(message?.ok===true)finish(null,message.result);
    else finish(Error(message?.error||"Semantic analysis failed"));
   });
   worker.once("error",()=>finish(Error("Semantic analysis worker failed")));
   worker.once("exit",()=>finish(Error("Semantic analysis worker exited")));
  });
  return {...result,scope:{files:files.length,bytes,skipped,truncated,languageService:"TypeScript 5.9.3",config:"bounded in-memory source; no project plugins, external packages or execution"}};
 }finally{active--;}
}
