import fs from "node:fs/promises";
import {createWriteStream,constants} from "node:fs";
import path from "node:path";
import os from "node:os";
import {pipeline} from "node:stream/promises";
import {parse} from "parse5";
import yazl from "yazl";
import yauzl from "yauzl";
import {scanTree,safeSource,boundedFile,binaryChecksum} from "./developer-tools.mjs";
import {resolveWorkspacePath} from "./agent-operations.mjs";
import {redactSensitive} from "./security.mjs";
const ORIGIN="https://mada-site.invalid";
const HTML=new Set([".html",".htm"]);
const TEXT=new Set([".html",".htm",".css",".js",".mjs",".json",".webmanifest",".txt",".xml",".svg"]);
const STATIC=new Set([...TEXT,".png",".jpg",".jpeg",".webp",".gif",".ico",".woff",".woff2",".ttf",".mp3",".ogg",".wav",".mp4",".webm",".pdf"]);
const LIMIT=20*1024*1024;
const fail=message=>{throw Error(message);};
const safe=(value,max=180)=>redactSensitive(String(value??""),max);
const extension=name=>path.extname(name).toLowerCase();
const attr=(n,k)=>n.attrs?.find(a=>a.name===k)?.value??null;
function walk(root){
 const result=[],stack=[root];
 while(stack.length){const n=stack.pop();if(n.tagName)result.push(n);if(result.length>12000)fail("HTML node limit exceeded");const children=n.childNodes||[];for(let i=children.length-1;i>=0;i--)stack.push(children[i]);}
 return result;
}
function content(n,max=500){let text="",queue=[n];while(queue.length&&text.length<max){const x=queue.shift();if(x.nodeName==="#text")text+=x.value;else if(!["script","style","template"].includes(x.tagName))queue.unshift(...(x.childNodes||[]));}return text.replace(/\s+/g," ").trim().slice(0,max);}
const line=n=>n.sourceCodeLocation?.startLine??null;
function parseHtml(text){const errors=[];let errorCount=0;const tree=parse(text,{sourceCodeLocationInfo:true,onParseError:e=>{errorCount++;if(errors.length<60)errors.push({code:e.code,line:e.startLine,column:e.startCol});}});const nodes=walk(tree);return {nodes,errors,errorCount};}
async function html(project,name){if(!HTML.has(extension(name)))fail("Expected HTML source");return parseHtml((await safeSource(project,name,256000)).text);}
function duplicateIds(nodes){const count=new Map();for(const n of nodes){const id=attr(n,"id");if(id)count.set(id,(count.get(id)||0)+1);}return [...count].filter(([,n])=>n>1).slice(0,50).map(([id,n])=>({id:safe(id,100),count:n}));}
function localName(directory,full){const base=directory==="."?"":directory+"/";return full.startsWith(base)?full.slice(base.length):null;}
async function siteInventory(project,directory){
 const tree=await scanTree(project,directory);
 const items=[],sizes=new Map();let bytes=0,excluded=tree.skipped,clipped=tree.truncated;
 for(const f of tree.files){
  const rel=localName(directory,f.relativeFile),ext=extension(f.relativeFile);
  if(rel===null||!STATIC.has(ext)||rel.split("/").some(x=>x.startsWith("."))){excluded++;continue;}
  if(items.length>=300){clipped=true;break;}
  try{const {target}=await resolveWorkspacePath(project,f.relativeFile);const st=await fs.lstat(target);if(!st.isFile()||st.nlink!==1||st.size>8*1024*1024){excluded++;continue;}items.push({relativeFile:f.relativeFile,name:rel,extension:ext,bytes:st.size});bytes+=st.size;sizes.set(ext,(sizes.get(ext)||0)+st.size);}catch{excluded++;clipped=true;}
 }
 return {items,bytes,excluded,truncated:clipped,extensions:[...sizes].map(([extension,bytes])=>({extension,bytes})).sort((a,b)=>b.bytes-a.bytes)};
}
function urlFor(name){return ORIGIN+"/"+name.split("/").map(encodeURIComponent).join("/");}
function reference(value,base){
 if(typeof value!=="string"||value.length>2048||/[\u0000-\u0020\u007f]/.test(value.trim()))return {kind:"unsupported"};
 if(!value.trim())return {kind:"empty"};
 let u;try{u=new URL(value,base);}catch{return {kind:"unsupported"};}
 if(u.username||u.password)return {kind:"unsupported"};
 if(!["http:","https:"].includes(u.protocol))return {kind:["mailto:","tel:","data:"].includes(u.protocol)?"other":"unsupported"};
 if(u.origin!==ORIGIN)return {kind:"external"};
 let name,anchor;try{name=decodeURIComponent(u.pathname).replace(/^\//,"");anchor=decodeURIComponent(u.hash.slice(1));}catch{return {kind:"unsupported"};}
 if(name.includes("\\")||name.split("/").some(x=>x===".."||x==="."||x.startsWith(".")))return {kind:"unsupported"};
 return {kind:"local",name,anchor};
}
function resolveRef(map,name){const candidates=name.endsWith("/")||name===""?[name+"index.html",name+"index.htm"]:[name,name+"/index.html",name+"/index.htm"];return candidates.find(x=>map.has(x))||null;}
async function checkRefs(project,a,kind){
 const inventory=await siteInventory(project,a.directory),map=new Map(inventory.items.map(x=>[x.name,x]));
 const name=localName(a.directory,a.relativeFile);if(name===null||!map.has(name))fail("HTML file is outside or excluded from site inventory");
 const doc=await html(project,a.relativeFile),base=doc.nodes.find(n=>n.tagName==="base"&&attr(n,"href")!==null);
 if(base)fail("Static link checker does not resolve documents with a base href");
 const list=[],counts={local:0,external:0,other:0,unsupported:0,empty:0,missing:0,missingAnchor:0},anchors=new Map();
 let scanned=0,truncated=inventory.truncated;
 for(const n of doc.nodes){
  let value=null,field=null;
  if(kind==="link"&&["a","area"].includes(n.tagName)){value=attr(n,"href");field="href";}
  if(kind==="asset"){
   if(["img","script","source","audio","video","track","embed","iframe"].includes(n.tagName)){value=attr(n,"src");field="src";}
   if(n.tagName==="link"){value=attr(n,"href");field="href";}
   if(n.tagName==="video"&&value===null){value=attr(n,"poster");field="poster";}
  }
  if(value===null)continue;
  if(++scanned>250){truncated=true;break;}
  const r=reference(value,urlFor(name));counts[r.kind]++;
  if(r.kind!=="local"){if(r.kind==="unsupported"&&list.length<80)list.push({line:line(n),tag:n.tagName,field,status:"unsupported"});continue;}
  const matched=resolveRef(map,r.name);let status=matched?"ok":"missing";
  if(!matched)counts.missing++;
  if(matched&&kind==="link"&&r.anchor&&HTML.has(extension(matched))){
   let ids=anchors.get(matched);
   if(!ids&&anchors.size<30){try{const target=matched===name?doc:await html(project,map.get(matched).relativeFile);ids=new Set(target.nodes.flatMap(x=>[attr(x,"id"),x.tagName==="a"?attr(x,"name"):null]).filter(Boolean));anchors.set(matched,ids);}catch{truncated=true;}}
   if(ids&&!ids.has(r.anchor)){status="missing-anchor";counts.missingAnchor++;}else if(!ids){status="anchor-unchecked";truncated=true;}
  }
  if(list.length<80)list.push({line:line(n),tag:n.tagName,field,target:safe(matched||r.name,200),status});else truncated=true;
 }
 return {relativeFile:a.relativeFile,scanned:Math.min(scanned,250),counts,items:list,truncated,note:kind==="asset"?"Static src/href/poster references only; no CSS, srcset or runtime fetch evaluation.":"Static anchors only; external URLs and dynamic routes are not fetched."};
}
function seo(doc){
 const nodes=doc.nodes,title=nodes.find(n=>n.tagName==="title"),meta=nodes.filter(n=>n.tagName==="meta"),links=nodes.filter(n=>n.tagName==="link"),findMeta=k=>meta.find(n=>String(attr(n,"name")||"").toLowerCase()===k);
 const desc=findMeta("description"),headingCounts={};for(let i=1;i<=6;i++)headingCounts["h"+i]=nodes.filter(n=>n.tagName==="h"+i).length;
 return {title:safe(title?content(title,200):"",200),titleLength:title?content(title,500).length:0,descriptionPresent:Boolean(desc&&attr(desc,"content")?.trim()),descriptionLength:attr(desc||{},"content")?.length||0,viewportPresent:Boolean(findMeta("viewport")),robotsPresent:Boolean(findMeta("robots")),canonicalPresent:links.some(n=>String(attr(n,"rel")).toLowerCase().split(/\s+/).includes("canonical")),openGraphCount:meta.filter(n=>String(attr(n,"property")||"").startsWith("og:")).length,headingCounts,note:"Static HTML metadata; not a search-ranking or live indexing check."};
}
function accessibility(doc){
 const nodes=doc.nodes,ids=new Map(nodes.map(n=>[attr(n,"id"),n]).filter(([id])=>id)),labels=new Set(nodes.filter(n=>n.tagName==="label").map(n=>attr(n,"for")).filter(Boolean)),findings=[];let total=0;
 const add=(n,code)=>{total++;if(findings.length<80)findings.push({code,tag:n.tagName,line:line(n)});};
 const name=n=>Boolean(content(n,150)||attr(n,"aria-label")?.trim()||attr(n,"aria-labelledby")?.split(/\s+/).some(x=>ids.has(x)&&content(ids.get(x),150)));
 const namedField=n=>Boolean(attr(n,"aria-label")?.trim()||attr(n,"aria-labelledby")?.split(/\s+/).some(x=>ids.has(x)&&content(ids.get(x),150))||labels.has(attr(n,"id"))||(()=>{let p=n.parentNode;while(p){if(p.tagName==="label"&&content(p,150))return true;p=p.parentNode;}return false;})());
 const h=nodes.find(n=>n.tagName==="html");if(h&&!attr(h,"lang")?.trim())add(h,"missing-document-language");
 for(const n of nodes){if(n.tagName==="img"&&attr(n,"alt")===null)add(n,"missing-image-alt");
  if(["input","textarea","select"].includes(n.tagName)&&!["hidden","button","submit","reset","image"].includes(String(attr(n,"type")||"").toLowerCase())&&!namedField(n))add(n,"missing-field-label");
  if((n.tagName==="button"||n.tagName==="a"&&attr(n,"href")!==null)&&!name(n)&&!n.childNodes?.some(x=>x.tagName==="img"&&attr(x,"alt")?.trim()))add(n,"missing-control-name");
 }
 return {findings,total,truncated:total>findings.length,landmarks:{main:nodes.filter(n=>n.tagName==="main"||attr(n,"role")==="main").length,nav:nodes.filter(n=>n.tagName==="nav").length},note:"Static heuristic checks only; use browser accessibility and manual review for full QA."};
}
async function jsonFile(project,name){const {text}=await safeSource(project,name,256000);let value;try{value=JSON.parse(text);}catch{fail("Invalid JSON configuration");}if(!value||typeof value!=="object"||Array.isArray(value))fail("Expected a JSON object");return value;}
async function manifest(project,name){
 if(![".json",".webmanifest"].includes(extension(name)))fail("Expected web manifest JSON");
 const j=await jsonFile(project,name),icons=Array.isArray(j.icons)?j.icons:[],allowed=["fullscreen","standalone","minimal-ui","browser","window-controls-overlay"];
 return {relativeFile:name,name:typeof j.name==="string"?safe(j.name,100):null,shortName:typeof j.short_name==="string"?safe(j.short_name,60):null,startUrlPresent:typeof j.start_url==="string",scopePresent:typeof j.scope==="string",display:allowed.includes(j.display)?j.display:null,icons:icons.slice(0,30).map(i=>({srcPresent:typeof i?.src==="string",sizes:typeof i?.sizes==="string"?safe(i.sizes,100):null,type:typeof i?.type==="string"?safe(i.type,100):null})),truncated:icons.length>30};
}
const HEADER_NAMES=["content-security-policy","x-content-type-options","x-frame-options","referrer-policy","permissions-policy","strict-transport-security"];
async function headers(project,name){
 const base=path.posix.basename(name),set=new Set();let groups=0;
 if(base==="vercel.json"){
  const j=await jsonFile(project,name);for(const rule of Array.isArray(j.headers)?j.headers.slice(0,100):[]){groups++;for(const h of Array.isArray(rule?.headers)?rule.headers.slice(0,100):[])if(typeof h?.key==="string")set.add(h.key.toLowerCase());}
 }else if(base==="_headers"){
  const {text}=await safeSource(project,name,128000);
  for(const row of text.split(/\r?\n/).slice(0,3000)){if(/^\S/.test(row)&&!row.startsWith("#"))groups++;const m=/^\s+([A-Za-z0-9-]+):\s*\S/.exec(row);if(m)set.add(m[1].toLowerCase());}
 }else fail("Expected vercel.json or _headers");
 return {relativeFile:name,groups,headers:HEADER_NAMES.map(name=>({name,declared:set.has(name)})),note:"Declaration presence only; values, route coverage and live response headers are not verified."};
}
const CLOUD=new Map([["vercel.json","vercel"],["wrangler.toml","cloudflare"],["wrangler.json","cloudflare"],["wrangler.jsonc","cloudflare"],["_headers","cloudflare-pages"],["_redirects","cloudflare-pages"],["railway.json","railway"],["railway.toml","railway"],["render.yaml","render"],["render.yml","render"],["Dockerfile","container"],["compose.yaml","container"],["docker-compose.yml","container"],["fly.toml","fly"],["netlify.toml","netlify"]]);
async function configInventory(project,directory){const scan=await scanTree(project,directory),found=scan.files.filter(f=>CLOUD.has(path.posix.basename(f.relativeFile))).map(f=>({relativeFile:f.relativeFile,provider:CLOUD.get(path.posix.basename(f.relativeFile))}));return {directory,configs:found.slice(0,80),truncated:scan.truncated||found.length>80,excluded:scan.skipped,note:"File-name inventory only; no remote account or deployment access."};}
async function validateConfig(project,a){
 const expected={vercel:"vercel.json",cloudflare:"wrangler.json",railway:"railway.json"}[a.provider];if(path.posix.basename(a.relativeFile)!==expected)fail("Expected the provider's JSON configuration");
 const j=await jsonFile(project,a.relativeFile),checks=[];
 const check=(field,test)=>checks.push({field,present:Object.hasOwn(j,field),valid:!Object.hasOwn(j,field)||test(j[field])});
 const string=v=>typeof v==="string"&&v.length>0&&v.length<=4000,object=v=>Boolean(v&&typeof v==="object"&&!Array.isArray(v)),array=Array.isArray;
 if(a.provider==="vercel"){check("framework",v=>v===null||string(v));check("buildCommand",v=>v===null||string(v));check("outputDirectory",v=>v===null||string(v));check("headers",array);check("rewrites",array);check("redirects",array);check("functions",object);}
 if(a.provider==="cloudflare"){check("name",v=>string(v)&&/^[a-z0-9][a-z0-9-]{0,62}$/.test(v));check("main",string);check("compatibility_date",v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v));check("assets",object);check("kv_namespaces",array);check("r2_buckets",array);check("d1_databases",array);}
 if(a.provider==="railway"){check("build",object);check("deploy",object);check("environments",object);}
 return {relativeFile:a.relativeFile,provider:a.provider,syntaxValid:true,selectedChecksPass:checks.every(x=>x.valid),checks,note:"Selected static JSON shape checks only; provider schemas, credentials, account readiness and deployment are not validated."};
}
async function readAsset(project,item){
 if(TEXT.has(item.extension)){return Buffer.from((await safeSource(project,item.relativeFile,256000)).text);}
 return boundedFile(project,item.relativeFile,8*1024*1024,async(h,st)=>{const b=Buffer.alloc(st.size);let pos=0;while(pos<b.length){const r=await h.read(b,pos,b.length-pos,pos);if(!r.bytesRead)fail("Asset changed during snapshot");pos+=r.bytesRead;}return b;});
}
async function verifyZip(file,expected){
 return new Promise((resolve,reject)=>yauzl.open(file,{lazyEntries:true,strictFileNames:true},(err,z)=>{if(err){reject(Error("ZIP verification failed"));return;}const seen=new Set();let done=false;
  const finish=(e)=>{if(done)return;done=true;clearTimeout(timer);z.close();e?reject(e):resolve(seen.size);};const timer=setTimeout(()=>finish(Error("ZIP verification deadline exceeded")),8000);
  z.on("error",()=>finish(Error("ZIP verification failed")));z.on("entry",e=>{if(!expected.has(e.fileName)||seen.has(e.fileName)||expected.get(e.fileName)!==e.uncompressedSize){finish(Error("ZIP directory verification mismatch"));return;}seen.add(e.fileName);z.readEntry();});z.on("end",()=>finish(seen.size===expected.size?null:Error("ZIP entry count mismatch")));z.readEntry();}));
}
let packaging=false;
async function packageSite(project,a){
 if(packaging)fail("Static packaging capacity reached");
 if(extension(a.destination)!==".zip")fail("Expected ZIP destination");
 const {target}=await resolveWorkspacePath(project,a.destination,{allowMissingLeaf:true});try{await fs.lstat(target);fail("Destination already exists");}catch(e){if(e.code!=="ENOENT")throw e;}
 packaging=true;let dir;
 try{
  const inventory=await siteInventory(project,a.directory);if(inventory.truncated||inventory.bytes>LIMIT||inventory.items.length===0||!inventory.items.some(x=>HTML.has(x.extension)))fail("Site inventory is incomplete, oversized or has no HTML pages");
  dir=await fs.mkdtemp(path.join(os.tmpdir(),"mada-web-zip-"));const output=path.join(dir,"site.zip"),zip=new yazl.ZipFile(),expected=new Map();let total=0;
  // Complete the bounded source snapshot before starting ZIP output.
  for(const item of inventory.items){const b=await readAsset(project,item);total+=b.length;if(total>LIMIT)fail("Static package byte limit exceeded");expected.set(item.name,b.length);zip.addBuffer(b,item.name,{mtime:new Date("2026-01-01T00:00:00Z"),mode:0o100644});}
  const out=pipeline(zip.outputStream,createWriteStream(output,{flags:"wx",mode:0o600}));zip.end();await out;
  const entries=await verifyZip(output,expected);const st=await fs.stat(output);if(st.size>LIMIT+1024*1024)fail("ZIP size limit exceeded");
  await fs.copyFile(output,target,constants.COPYFILE_EXCL);const result=await binaryChecksum(project,a.destination);if(result.bytes!==st.size)fail("Published ZIP size mismatch");
  return {...result,entries,sourceBytes:total,excluded:inventory.excluded,deployed:false};
 }finally{packaging=false;if(dir)await fs.rm(dir,{recursive:true,force:true});}
}
export async function runWeb(project,op,a){
 switch(op){
 case "web_html_validate":{const d=await html(project,a.relativeFile);return {relativeFile:a.relativeFile,elements:d.nodes.length,errors:d.errors,errorCount:d.errorCount,duplicateIds:duplicateIds(d.nodes),truncated:d.errorCount>d.errors.length};}
 case "web_link_check":return checkRefs(project,a,"link");
 case "web_asset_check":return checkRefs(project,a,"asset");
 case "web_seo_audit":return {relativeFile:a.relativeFile,...seo(await html(project,a.relativeFile))};
 case "web_accessibility_audit":return {relativeFile:a.relativeFile,...accessibility(await html(project,a.relativeFile))};
 case "web_bundle_inventory":{const i=await siteInventory(project,a.directory);return {directory:a.directory,files:i.items.length,bytes:i.bytes,excluded:i.excluded,truncated:i.truncated,extensions:i.extensions,largest:[...i.items].sort((a,b)=>b.bytes-a.bytes).slice(0,20).map(x=>({relativeFile:x.relativeFile,bytes:x.bytes}))};}
 case "web_route_inventory":{const i=await siteInventory(project,a.directory),routes=i.items.filter(x=>HTML.has(x.extension)).map(x=>({relativeFile:x.relativeFile,route:"/"+x.name.replace(/(^|\/)index\.html?$/i,"$1")}));return {routes:routes.slice(0,100),truncated:i.truncated||routes.length>100};}
 case "web_manifest_info":return manifest(project,a.relativeFile);
 case "web_headers_audit":return headers(project,a.relativeFile);
 case "cloud_config_inventory":return configInventory(project,a.directory);
 case "cloud_config_validate":return validateConfig(project,a);
 case "web_site_package":return packageSite(project,a);
 default:fail("Unknown web or cloud operation");
 }
}
