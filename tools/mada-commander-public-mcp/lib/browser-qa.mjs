import fs from "node:fs/promises";
import {constants} from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import {randomUUID} from "node:crypto";
import {scanTree,safeSource,boundedFile,binaryChecksum} from "./developer-tools.mjs";
import {resolveWorkspacePath} from "./agent-operations.mjs";
import {redactSensitive} from "./security.mjs";

const ORIGIN="https://mada-preview.invalid";
const MIME=new Map([[".html","text/html; charset=utf-8"],[".htm","text/html; charset=utf-8"],[".css","text/css; charset=utf-8"],[".js","application/javascript; charset=utf-8"],[".mjs","application/javascript; charset=utf-8"],[".json","application/json; charset=utf-8"],[".png","image/png"],[".jpg","image/jpeg"],[".jpeg","image/jpeg"],[".webp","image/webp"],[".gif","image/gif"],[".woff","font/woff"],[".woff2","font/woff2"]]);
const TEXT=new Set([".html",".htm",".css",".js",".mjs",".json"]);
const sessions=new Map(),TTL=10*60*1000;
const fail=message=>{throw Error(message);};
const safe=(v,max=240)=>redactSensitive(String(v??""),max);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const protectedIdentity=/password|credential|secret|token|one.time.code|otp|email|username|authorization|payment|credit.card|card.number/i;
function enabled(){if(process.env.MADA_ENABLE_BROWSER_QA!=="1")fail("Private browser QA requires local agent opt-in");}
async function executable(){
 const configured=process.env.MADA_CHROMIUM_EXECUTABLE;
 const candidates=configured&&path.isAbsolute(configured)?[configured]:String(process.env.PATH||"").split(path.delimiter).filter(p=>p&&path.isAbsolute(p)).slice(0,80).flatMap(dir=>["chromium-browser","chromium","google-chrome","google-chrome-stable","chrome"].map(n=>path.join(dir,n+(process.platform==="win32"?".exe":""))));
 for(const p of candidates){try{if(!(await fs.stat(p)).isFile())continue;await fs.access(p,constants.X_OK);return p;}catch{}}
 fail("Local Chromium executable unavailable");
}
async function snapshot(project,a){
 const tree=await scanTree(project,a.directory);
 if(tree.truncated)fail("Preview directory inventory incomplete; select a smaller directory");
 const base=a.directory==="."?"":a.directory+"/";
 if(!a.entryFile.startsWith(base)||![".html",".htm"].includes(path.extname(a.entryFile).toLowerCase()))fail("Preview entry must be HTML inside the selected directory");
 const files=new Map();let bytes=0,excluded=tree.skipped;
 for(const item of tree.files){
  const name=item.relativeFile,extension=path.extname(name).toLowerCase();
  if(!MIME.has(extension)||!name.startsWith(base))continue;
  const relative=name.slice(base.length);
  if(!/^[A-Za-z0-9_][A-Za-z0-9_./ -]{0,220}$/.test(relative)||relative.split("/").some(p=>p.startsWith("."))){excluded++;continue;}
  if(files.size>=160)fail("Preview has more than 160 eligible files");
  let b;
  try{
   if(TEXT.has(extension)){const source=await safeSource(project,name,256000);b=Buffer.from(source.text);}
   else b=await boundedFile(project,name,2*1024*1024,async(h,st)=>{const out=Buffer.alloc(st.size);let i=0;while(i<out.length){const r=await h.read(out,i,out.length-i,i);if(!r.bytesRead)fail("Preview snapshot read incomplete");i+=r.bytesRead;}return out;});
  }catch{excluded++;continue;}
  bytes+=b.length;if(bytes>12*1024*1024)fail("Preview snapshot exceeds 12 MiB");
  files.set("/"+relative,{mime:MIME.get(extension),body:b});
 }
 const entry="/"+a.entryFile.slice(base.length);
 if(!files.has(entry))fail("Preview entry excluded or unreadable");
 return {files,entry,bytes,excluded};
}
function csp(scripts){
 return "default-src 'none'; script-src "+(scripts?"'self' 'unsafe-inline'":"'none'")+"; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; media-src 'self'; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-same-origin"+(scripts?" allow-scripts":"");
}
class Pipe {
 constructor(child){
  this.child=child;this.seq=0;this.pending=new Map();this.buffer=Buffer.alloc(0);this.dead=false;this.onEvent=()=>{};this.startupDiagnostics=new Set();let diagnosticTail="";
  // Retain only recognized startup error categories, never browser stderr.
  child.stderr.on("data",chunk=>{
   diagnosticTail=(diagnosticTail+chunk.toString("utf8")).slice(-4096);
   for(const [label,pattern] of [
    ["socket-path-length",/Socket path too long/i],
    ["sandbox-unavailable",/No usable sandbox|SUID sandbox|Failed to move to new namespace|unprivileged user namespace/i],
    ["missing-runtime-library",/error while loading shared libraries/i],
    ["display-unavailable",/Missing X server|Missing DISPLAY/i],
    ["snap-wrapper",/snap.*chromium|chromium.*snap/i],
    ["debugging-pipe-unavailable",/Remote debugging pipe file descriptors are not open/i],
    ["browser-fatal-error",/FATAL:/]
   ])if(pattern.test(diagnosticTail))this.startupDiagnostics.add(label);
  });
  child.stdio[3].on("error",()=>this.abort());
  child.stdio[4].on("error",()=>this.abort());
  child.stdio[4].on("data",chunk=>{
   if(this.dead)return;
   this.buffer=Buffer.concat([this.buffer,chunk]);
   if(this.buffer.length>16*1024*1024){this.abort();return;}
   let end;
   while((end=this.buffer.indexOf(0))>=0){
    const data=this.buffer.subarray(0,end);this.buffer=this.buffer.subarray(end+1);
    let message;try{message=JSON.parse(data.toString("utf8"));}catch{this.abort();return;}
    const request=this.pending.get(message.id);
    if(request){this.pending.delete(message.id);clearTimeout(request.timer);message.error?request.reject(Error("Chromium rejected "+request.method)):request.resolve(message.result||{});}
    else if(typeof message.method==="string")Promise.resolve(this.onEvent(message)).catch(()=>this.abort());
   }
  });
  child.on("error",()=>this.abort());
  child.on("exit",()=>this.abort());
 }
 send(method,params={},sessionId){
  if(this.dead||this.pending.size>=64)return Promise.reject(Error("Private browser session unavailable"));
  const id=++this.seq;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{this.pending.delete(id);reject(Error("Browser command timed out: "+method+"; diagnostics: "+([...this.startupDiagnostics].join(",")||"none")));},12000);
   this.pending.set(id,{timer,method,resolve,reject});
   const data=JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+"\0";
   this.child.stdio[3].write(data,error=>{if(error){const item=this.pending.get(id);if(item){clearTimeout(item.timer);this.pending.delete(id);item.reject(Error("Browser pipe write failed"));}}});
  });
 }
 abort(){if(this.dead)return;this.dead=true;for(const q of this.pending.values()){clearTimeout(q.timer);q.reject(Error("Private browser process closed; diagnostics: "+([...this.startupDiagnostics].join(",")||"none")));}this.pending.clear();try{this.child.kill("SIGTERM");}catch{}}
}
async function destroy(id,s){
 if(sessions.get(id)===s)sessions.delete(id);
 clearTimeout(s.timer);
 if(s.pipe&&!s.pipe.dead){try{await Promise.race([s.pipe.send("Browser.close"),pause(1200)]);}catch{}s.pipe.abort();}
 if(s.child&&s.child.exitCode===null&&s.child.signalCode===null){
  try{s.child.kill("SIGTERM");}catch{}
  await Promise.race([new Promise(r=>s.child.once("exit",r)),pause(1500)]);
  if(s.child.exitCode===null&&s.child.signalCode===null){try{s.child.kill("SIGKILL");}catch{}await Promise.race([new Promise(r=>s.child.once("exit",r)),pause(1000)]);}
 }
 if(s.dir&&(!s.child||s.child.exitCode!==null||s.child.signalCode!==null))await fs.rm(s.dir,{recursive:true,force:true,maxRetries:6,retryDelay:150});
}
function touch(id,s){clearTimeout(s.timer);s.expiresAt=Date.now()+TTL;s.timer=setTimeout(()=>{if(s.busy)touch(id,s);else destroy(id,s).catch(()=>{});},TTL);s.timer.unref();}
function own(id,owner){const s=sessions.get(id);if(!s||s.owner!==owner||s.busy||s.pipe?.dead||s.expiresAt<=Date.now())fail("Browser session unavailable");return s;}
const record=(s,item)=>{s.network.push(item);if(s.network.length>80){s.network.shift();s.networkTruncated=true;}};
async function event(s,m){
 if(m.sessionId!==s.tab)return;
 if(m.method==="Runtime.consoleAPICalled"){const type=m.params?.type;if(["error","warning","assert"].includes(type))s.console[type]=(s.console[type]||0)+1;return;}
 if(m.method==="Runtime.exceptionThrown"){s.exceptions++;return;}
 if(m.method!=="Fetch.requestPaused")return;
 const p=m.params,request=p.request;let url;
 try{url=new URL(request.url);}catch{}
 let route=null;
 if(url?.origin===ORIGIN){try{route=decodeURIComponent(url.pathname);}catch{}}
 const item=route&&s.snapshot.files.get(route);
 if(!item||request.method!=="GET"){
  if(!url||url.origin!==ORIGIN)s.externalBlocked++;
  const status=url?.origin===ORIGIN?404:403;
  record(s,{resourceType:safe(p.resourceType,40),path:url?.origin===ORIGIN?safe(route,200):"(external blocked)",status});
  await s.pipe.send("Fetch.fulfillRequest",{requestId:p.requestId,responseCode:status,responseHeaders:[{name:"Content-Type",value:"text/plain"},{name:"Content-Security-Policy",value:csp(false)}],body:Buffer.from("Unavailable in private preview").toString("base64")},s.tab);
  return;
 }
 record(s,{resourceType:safe(p.resourceType,40),path:safe(route,200),status:200});
 await s.pipe.send("Fetch.fulfillRequest",{requestId:p.requestId,responseCode:200,responseHeaders:[{name:"Content-Type",value:item.mime},{name:"Content-Security-Policy",value:csp(s.scripts)},{name:"X-Content-Type-Options",value:"nosniff"},{name:"Referrer-Policy",value:"no-referrer"},{name:"Cache-Control",value:"no-store"}],body:item.body.toString("base64")},s.tab);
}
async function evaluate(s,expression,{checkOrigin=true}={}){
 if(checkOrigin){
  const state=await s.pipe.send("Runtime.evaluate",{expression:"location.origin",returnByValue:true},s.tab);
  if(state.result?.value!==ORIGIN)fail("Preview left its approved origin");
 }
 const r=await s.pipe.send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,userGesture:false},s.tab);
 if(r.exceptionDetails)fail("Private preview DOM operation failed");
 return r.result?.value;
}
async function ready(s){
 const deadline=Date.now()+10000;
 while(Date.now()<deadline){
  try{const v=await evaluate(s,"({origin:location.origin,state:document.readyState})",{checkOrigin:false});if(v?.origin===ORIGIN&&v.state==="complete")return;}
  catch{}
  await pause(150);
 }
 fail("Private preview did not load its approved HTML");
}
async function metrics(s,width,height){
 await s.pipe.send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false},s.tab);
 s.width=width;s.height=height;
}
function sessionStatus(id,s){return {sessionId:id,browser:safe(s.product,80),viewport:{width:s.width,height:s.height},files:s.snapshot.files.size,bytes:s.snapshot.bytes,excluded:s.snapshot.excluded,scripts:s.scripts,expiresAt:new Date(s.expiresAt).toISOString(),privateProfile:true};}
async function start(project,owner,a){
 enabled();if(sessions.size>=1)fail("Private browser QA capacity reached");
 const id=randomUUID(),s={owner,busy:true,dir:null,network:[],networkTruncated:false,console:{},exceptions:0,externalBlocked:0,scripts:a.enableLocalJs};
 sessions.set(id,s);
 try{
  s.snapshot=await snapshot(project,a);s.dir=await fs.mkdtemp(path.join(os.tmpdir(),"mada-browser-qa-"));
  // Chromium creates its own private singleton socket directory. A deeply
  // nested TMPDIR can exceed the Unix socket address limit on Android.
  const temporaryBase=os.tmpdir();
  const command=await executable(),env={PATH:process.env.PATH,HOME:s.dir,TMPDIR:temporaryBase,TMP:temporaryBase,TEMP:temporaryBase,XDG_CONFIG_HOME:s.dir,LANG:"C",LC_ALL:"C"};
  for(const k of ["PREFIX","LD_LIBRARY_PATH","ANDROID_ROOT","ANDROID_DATA","SystemRoot","WINDIR"])if(process.env[k])env[k]=process.env[k];
  // A private pipe avoids exposing a debugging port or attaching to the user's existing browser.
  s.child=spawn(command,["--headless=new","--remote-debugging-pipe","--user-data-dir="+path.join(s.dir,"profile"),"--no-first-run","--no-default-browser-check","--disable-background-networking","--disable-component-update","--disable-sync","--disable-extensions","--disable-default-apps","--disable-gpu","--disable-dev-shm-usage","--host-resolver-rules=MAP * ~NOTFOUND","about:blank"],{cwd:s.dir,env,shell:false,windowsHide:true,stdio:["ignore","ignore","pipe","pipe","pipe"]});
  s.pipe=new Pipe(s.child);
  const version=await s.pipe.send("Browser.getVersion");s.product=version.product;
  const target=await s.pipe.send("Target.createTarget",{url:"about:blank"});
  const attach=await s.pipe.send("Target.attachToTarget",{targetId:target.targetId,flatten:true});s.tab=attach.sessionId;
  s.pipe.onEvent=m=>event(s,m);
  await s.pipe.send("Page.enable",{},s.tab);
  await s.pipe.send("Runtime.enable",{},s.tab);
  await s.pipe.send("Fetch.enable",{patterns:[{urlPattern:"*",requestStage:"Request"}]},s.tab);
  await metrics(s,a.width,a.height);
  const url=ORIGIN+s.snapshot.entry.split("/").map(encodeURIComponent).join("/");
  const nav=await s.pipe.send("Page.navigate",{url},s.tab);
  if(nav.errorText)fail("Private preview navigation failed");
  await ready(s);s.busy=false;touch(id,s);
  return sessionStatus(id,s);
 }catch(e){await destroy(id,s);throw e;}
}
function domFunction(p){
 const visible=el=>{if(!el)return false;const c=getComputedStyle(el),r=el.getBoundingClientRect();return c.visibility!=="hidden"&&c.display!=="none"&&r.width>0&&r.height>0;};
 const label=el=>String(el.getAttribute("aria-label")||el.innerText||el.getAttribute("title")||el.getAttribute("placeholder")||"").trim().slice(0,160);
 const identity=el=>[el.getAttribute("type"),el.getAttribute("name"),el.id,el.getAttribute("autocomplete"),el.getAttribute("aria-label"),el.getAttribute("placeholder"),label(el)].join(" ");
 const sensitive=el=>/password|credential|secret|token|one.time.code|otp|email|username|authorization|payment|credit.card|card.number/i.test(identity(el));
 const blocked=el=>/delete|remove|purchase|buy now|pay now|send|authorize|grant access|approve|sign out|log out|submit/i.test(label(el));
 if(p.action==="snapshot"){
  const controls=[...document.querySelectorAll("button,a[href],input,select,textarea,[role=button]")].filter(el=>visible(el)&&!sensitive(el)).slice(0,35).map(el=>({tag:el.tagName.toLowerCase(),kind:String(el.type||el.getAttribute("role")||"").slice(0,40),label:label(el),disabled:Boolean(el.disabled)}));
  return {title:document.title.slice(0,160),text:String(document.body?.innerText||"").slice(0,3000),controls};
 }
 if(p.action==="layout"){return {width:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,documentHeight:document.documentElement.scrollHeight,overflowX:document.documentElement.scrollWidth>innerWidth,images:document.images.length,brokenImages:[...document.images].filter(x=>x.complete&&x.naturalWidth===0).length,scrollX:window.scrollX,scrollY:window.scrollY};}
 if(p.action==="scroll"){window.scrollBy({left:p.dx,top:p.dy,behavior:"instant"});return {scrollX:window.scrollX,scrollY:window.scrollY};}
 let matches;
 try{matches=[...document.querySelectorAll(p.selector)].filter(visible);}catch{return {ok:false,reason:"invalid_selector"};}
 if(matches.length!==1)return {ok:false,reason:matches.length?"ambiguous_selector":"no_visible_control"};
 const el=matches[0];
 if(sensitive(el)||el.disabled||blocked(el))return {ok:false,reason:"sensitive_or_disabled_control"};
 if(p.action==="click"){
  const anchor=el.closest("a[href]");
  if(anchor){const href=new URL(anchor.href,location.href);if(href.origin!==location.origin||anchor.hasAttribute("download")||anchor.target&&anchor.target!=="_self")return {ok:false,reason:"external_or_download_link"};}
  else if(!(el.matches('button[type="button"],input[type="checkbox"],input[type="radio"],[role="button"]')||el.tagName==="BUTTON"&&!el.form))return {ok:false,reason:"control_type_not_allowed"};
  if(el.closest("form")&&!el.matches('button[type="button"],input[type="checkbox"],input[type="radio"]'))return {ok:false,reason:"form_submission_not_allowed"};
  el.scrollIntoView({block:"center",inline:"center",behavior:"instant"});
  const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);
  if(!hit||!(hit===el||el.contains(hit)))return {ok:false,reason:"control_occluded"};
  return {ok:true,x,y,label:label(el)};
 }
 if(p.action==="fill"){
  if(!(el instanceof HTMLTextAreaElement||el instanceof HTMLInputElement&&["text","search","number","url","tel"].includes(el.type))||el.readOnly)return {ok:false,reason:"field_type_not_allowed"};
  el.focus();const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto,"value").set.call(el,p.value);
  el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}));
  return {ok:el.value===p.value,updated:el.value===p.value};
 }
 if(p.action==="select"){
  if(!(el instanceof HTMLSelectElement)||![...el.options].some(o=>o.value===p.value&&!o.disabled))return {ok:false,reason:"option_not_allowed"};
  el.value=p.value;el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}));
  return {ok:el.value===p.value,updated:el.value===p.value};
 }
 return {ok:false,reason:"unknown_operation"};
}
const dom=(s,params)=>evaluate(s,"("+domFunction.toString()+")("+JSON.stringify(params)+")");
async function screenshot(project,s,name){
 if(path.extname(name).toLowerCase()!==".png")fail("Expected PNG screenshot destination");
 const {target}=await resolveWorkspacePath(project,name,{allowMissingLeaf:true});
 await evaluate(s,"true");
 const r=await s.pipe.send("Page.captureScreenshot",{format:"png",captureBeyondViewport:false,fromSurface:true},s.tab);
 const b=Buffer.from(r.data||"","base64");
 if(b.length<8||b.length>8*1024*1024||b.subarray(0,8).toString("hex")!=="89504e470d0a1a0a")fail("Invalid bounded screenshot");
 await fs.writeFile(target,b,{flag:"wx",mode:0o600});
 return {...await binaryChecksum(project,name),width:s.width,height:s.height,privatePreview:true};
}
export async function runBrowser(project,owner,op,a){
 enabled();
 if(op==="browser_preview_start")return start(project,owner,a);
 const id=a.sessionId,s=own(id,owner);s.busy=true;
 try{
  switch(op){
  case "browser_preview_status":return sessionStatus(id,s);
  case "browser_preview_close":await destroy(id,s);return {sessionId:id,closed:true};
  case "browser_snapshot":{
   const r=await dom(s,{action:"snapshot"});
   return {title:safe(r.title,160),text:safe(r.text,3000),controls:r.controls.map(c=>({...c,label:safe(c.label,160)})),privatePreview:true};
  }
  case "browser_click":{
   if(protectedIdentity.test(a.selector))fail("Sensitive selector not allowed");
   const r=await dom(s,{action:"click",selector:a.selector});if(!r.ok)return r;
   await s.pipe.send("Input.dispatchMouseEvent",{type:"mousePressed",x:r.x,y:r.y,button:"left",clickCount:1},s.tab);
   await s.pipe.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:r.x,y:r.y,button:"left",clickCount:1},s.tab);
   await pause(100);await ready(s);
   return {ok:true,clicked:safe(r.label,160),privatePreview:true};
  }
  case "browser_fill":case "browser_select":{
   if(protectedIdentity.test(a.selector)||redactSensitive(a.value,600)!==a.value)fail("Sensitive field or credential-like value not allowed");
   return dom(s,{action:op==="browser_fill"?"fill":"select",selector:a.selector,value:a.value});
  }
  case "browser_scroll":return dom(s,{action:"scroll",dx:a.dx,dy:a.dy});
  case "browser_viewport":await metrics(s,a.width,a.height);return {width:s.width,height:s.height,...await dom(s,{action:"layout"})};
  case "browser_screenshot":return screenshot(project,s,a.destination);
  case "browser_console":return {levels:{...s.console},uncaughtExceptions:s.exceptions,note:"Counts only; console arguments and raw exception messages are excluded."};
  case "browser_network":return {requests:[...s.network],externalBlocked:s.externalBlocked,truncated:s.networkTruncated,note:"Captured private snapshot resource outcomes; not an OS-level network audit."};
  case "browser_accessibility":{
   await evaluate(s,"true");const result=await s.pipe.send("Accessibility.getFullAXTree",{depth:8},s.tab);
   const nodes=(result.nodes||[]).filter(n=>!n.ignored&&!protectedIdentity.test(String(n.name?.value||""))&&!["textbox","searchbox","combobox","password"].includes(String(n.role?.value||"")));
   return {nodes:nodes.slice(0,40).map(n=>({role:safe(n.role?.value,50),name:safe(n.name?.value,120)})),truncated:nodes.length>40,note:"Computed accessibility tree subset; field values omitted."};
  }
  case "browser_responsive_test":{
   const before={width:s.width,height:s.height},results=[];
   try{for(const [width,height] of [[360,800],[768,1024],[1280,800]]){await metrics(s,width,height);await pause(100);results.push(await dom(s,{action:"layout"}));}}
   finally{await metrics(s,before.width,before.height);}
   return {results,restored:before};
  }
  default:fail("Unknown private browser operation");
  }
 }finally{if(sessions.get(id)===s){s.busy=false;touch(id,s);}}
}
