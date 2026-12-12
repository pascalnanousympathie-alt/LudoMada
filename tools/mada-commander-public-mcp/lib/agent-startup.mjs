import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {SaxesParser} from "saxes";
import {privateDirectory,acquireLock,readLock,RuntimeBlocked} from "./agent-runtime.mjs";

const exec=promisify(execFile);
const label="com.madacommander.agent",unit="mada-commander-agent.service";
// These values are XML text nodes, not markup or attributes. Encode every
// Unicode scalar as a decimal XML character reference, rejecting scalars
// forbidden by XML 1.0. This avoids chained string substitutions entirely.
function xml(value){
 let out="";
 for(const char of String(value)){
  const cp=char.codePointAt(0);
  if(!(cp===9||cp===10||cp===13||(cp>=32&&cp<=0xd7ff)||(cp>=0xe000&&cp<=0xfffd)||(cp>=0x10000&&cp<=0x10ffff)))
    throw new RuntimeBlocked("Startup path contains a character forbidden in XML 1.0.");
  out+="&#"+cp+";";
 }
 return out;
}
const sh=s=>"'"+s.replaceAll("'","'\\''")+"'";
const systemd=s=>'"'+s.replaceAll("\\","\\\\").replaceAll('"','\\"').replaceAll("%","%%").replaceAll("$","$$")+'"';
const sidPattern=/^S-1-\d+(?:-\d+){1,14}$/;
function safePath(s,win){
 if(typeof s!=="string"||s.length>2048||/[\x00-\x1f\x7f]/.test(s)||!(win?path.win32:path.posix).isAbsolute(s)||(win&&s.includes('"')))throw new RuntimeBlocked("Startup requires safe absolute local paths.");
 return s;
}
export function startupSpec({platform=process.platform,home=os.homedir(),node=process.execPath,script,stateDir,prefix=process.env.PREFIX,sid,uid=process.getuid?.()}){
 const win=platform==="win32",termux=platform==="android"||(platform==="linux"&&prefix==="/data/data/com.termux/files/usr");
 const p=win?path.win32:path.posix;
 for(const s of [home,node,script,stateDir])safePath(s,win);
 if(termux){
  if(prefix!=="/data/data/com.termux/files/usr")throw new RuntimeBlocked("Unsupported Android environment; Termux required.");
  return {kind:"termux",file:p.join(home,".termux","boot","20-mada-commander-managed"),legacy:[p.join(prefix,"var","service","mada-commander","run"),p.join(home,".termux","boot","10-mada-commander")],
   body:"#!"+prefix+"/bin/sh\n# Mada Commander: user-enabled Termux:Boot agent\nexec "+sh(node)+" "+sh(script)+" supervise\n",mode:0o700};
 }
 if(platform==="linux")return {kind:"systemd",name:unit,file:p.join(home,".config","systemd","user",unit),mode:0o600,
  body:"[Unit]\nDescription=Mada Commander paired local agent\n[Service]\nType=simple\nExecStart="+systemd(node)+" "+systemd(script)+" supervise\nRestart=on-abnormal\nRestartSec=5\nTimeoutStopSec=5min\n[Install]\nWantedBy=default.target\n"};
 if(platform==="darwin"){
  if(!Number.isSafeInteger(uid)||uid<1)throw new RuntimeBlocked("A non-root macOS user session is required.");
  return {kind:"launchd",name:label,domain:"gui/"+uid,file:p.join(home,"Library","LaunchAgents",label+".plist"),mode:0o600,node,script,
   body:'<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>Label</key><string>'+label+'</string><key>ProgramArguments</key><array><string>'+xml(node)+'</string><string>'+xml(script)+'</string><string>supervise</string></array><key>RunAtLoad</key><true/><key>KeepAlive</key><false/></dict></plist>\n'};
 }
 if(win){
  if(typeof sid!=="string"||!sidPattern.test(sid))throw new RuntimeBlocked("Current Windows user SID is unavailable.");
  const name="MadaCommanderAgent-"+sid,args='"'+script+'" supervise';
  return {kind:"task",name,file:p.join(stateDir,"startup-task.xml"),mode:0o600,node,args,sid,
   body:'<?xml version="1.0" encoding="UTF-8"?>\n<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><RegistrationInfo><Description>Mada Commander paired local agent</Description></RegistrationInfo><Triggers><LogonTrigger><Enabled>true</Enabled><UserId>'+sid+'</UserId></LogonTrigger></Triggers><Principals><Principal id="Author"><UserId>'+sid+'</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals><Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>true</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Hidden>false</Hidden></Settings><Actions Context="Author"><Exec><Command>'+xml(node)+'</Command><Arguments>'+xml(args)+'</Arguments></Exec></Actions></Task>\n'};
 }
 throw new RuntimeBlocked("No supported user startup manager on this OS.");
}
async function run(program,args){
 try{const {stdout}=await exec(program,args,{timeout:15000,maxBuffer:128*1024,windowsHide:false});return {ok:true,stdout};}
 catch{return {ok:false,stdout:""};}
}
function requireOK(result){if(!result.ok)throw new RuntimeBlocked("OS startup manager did not confirm the action. No other service was modified.");}
export function matchesTask(text,spec){
 try{
  if(typeof text!=="string"||text.length>131072)return false;
  const p=new SaxesParser({xmlns:true});let names=[],value="",bad=false;const fields=new Map();
  p.on("doctype",()=>{bad=true;});p.on("error",()=>{bad=true;});
  p.on("opentag",t=>{names.push(t.local);value="";});
  p.on("text",t=>{value+=t;});
  p.on("closetag",()=>{const n=names.join("/");if(!fields.has(n))fields.set(n,[]);fields.get(n).push(value.trim());names.pop();value="";});
  p.write(text).close();
  const same=(key,val)=>{const a=fields.get(key);return a?.length===1&&a[0]===val;};
  return !bad&&same("Task/Actions/Exec/Command",spec.node)&&same("Task/Actions/Exec/Arguments",spec.args)&&
   same("Task/Principals/Principal/UserId",spec.sid)&&same("Task/Principals/Principal/RunLevel","LeastPrivilege")&&
   same("Task/RegistrationInfo/Description","Mada Commander paired local agent");
 }catch{return false;}
}
async function existing(spec){
 const st=await fs.lstat(spec.file).catch(e=>{if(e.code==="ENOENT")return null;throw e;});
 if(!st)return false;
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>131072)throw new RuntimeBlocked("Existing startup definition is not a regular managed file.");
 if(await fs.readFile(spec.file,"utf8")!==spec.body)throw new RuntimeBlocked("Refusing to overwrite or remove a different startup definition.");
 return true;
}
export async function manageStartup({stateDir,script,action,confirm=false,platform=process.platform,home=os.homedir(),node=process.execPath,prefix=process.env.PREFIX,uid=process.getuid?.(),command=run}){
 if(!["plan","status","enable","disable"].includes(action))throw Error("Use autostart plan|status|enable --confirm|disable --confirm.");
 if(["enable","disable"].includes(action)&&!confirm)throw new RuntimeBlocked("Explicit local --confirm is required for startup changes.");
 if(["enable","disable"].includes(action)&&platform!=="win32"&&uid===0)throw new RuntimeBlocked("Do not install the agent as root.");
 await privateDirectory(stateDir);
 let sid;
 if(platform==="win32"){
  const r=await command("whoami.exe",["/user","/fo","csv","/nh"]);
  const matches=r.stdout.match(/S-1-\d+(?:-\d+){1,14}/g)||[];
  if(!r.ok||matches.length!==1)throw new RuntimeBlocked("Cannot identify the current Windows user.");
  sid=matches[0];
 }
 const spec=startupSpec({platform,home,node,script,stateDir,prefix,uid,sid});
 const report=async()=>{
  const present=await existing(spec);
  let registered=false,state=present?"prepared":"not_configured";
  if(spec.kind==="systemd"&&present){const r=await command("systemctl",["--user","is-enabled",spec.name]);registered=r.ok&&r.stdout.trim()==="enabled";}
  if(spec.kind==="launchd"&&present){const r=await command("launchctl",["print",spec.domain+"/"+spec.name]);registered=r.ok&&r.stdout.includes(spec.node)&&r.stdout.includes(spec.script);}
  if(spec.kind==="task"&&present){const r=await command("schtasks.exe",["/Query","/TN",spec.name,"/XML"]);registered=r.ok&&matchesTask(r.stdout,spec);}
  if(registered)state="registered";
  if(spec.kind==="termux"&&present)state="boot_script_prepared_unverified";
  return {manager:spec.kind,definitionPresent:present,registered,state,note:spec.kind==="termux"?"Requires Termux:Boot installed/opened and Android background permission. Script existence does not prove boot execution.":"Per-user login/startup only; no root, system-wide registration or hidden service."};
 };
 if(action==="plan")return {manager:spec.kind,file:spec.file,definition:spec.body,note:"Review only; no service registered."};
 if(action==="status")return report();
 const lock=await acquireLock(stateDir,"startup");
 try{
  if((await readLock(stateDir))?.alive||(await readLock(stateDir,"supervisor"))?.alive)throw new RuntimeBlocked("Disconnect the active agent before changing startup.");
  let present=await existing(spec);
  if(action==="enable"){
   for(const legacy of spec.legacy||[]){if(await fs.lstat(legacy).catch(e=>{if(e.code==="ENOENT")return null;throw e;}))throw new RuntimeBlocked("An older Termux service exists. Review it before enabling a second startup path.");}
   if(spec.kind==="task"){
    const r=await command("schtasks.exe",["/Query","/TN",spec.name,"/XML"]);
    if(r.ok&&!matchesTask(r.stdout,spec))throw new RuntimeBlocked("Another Windows task already uses this name.");
   }
   if(!present){await fs.mkdir(path.dirname(spec.file),{recursive:true,mode:0o700});await fs.writeFile(spec.file,spec.body,{flag:"wx",mode:spec.mode});}
   if(spec.kind==="systemd"){requireOK(await command("systemctl",["--user","daemon-reload"]));requireOK(await command("systemctl",["--user","enable",spec.name]));}
   if(spec.kind==="launchd"){const r=await command("launchctl",["print",spec.domain+"/"+spec.name]);if(r.ok&&(!r.stdout.includes(spec.node)||!r.stdout.includes(spec.script)))throw new RuntimeBlocked("Another launchd service uses this label.");if(!r.ok)requireOK(await command("launchctl",["bootstrap",spec.domain,spec.file]));}
   if(spec.kind==="task"){const r=await command("schtasks.exe",["/Query","/TN",spec.name,"/XML"]);if(!r.ok)requireOK(await command("schtasks.exe",["/Create","/TN",spec.name,"/XML",spec.file]));}
   const info=await report();
   if(spec.kind!=="termux"&&!info.registered)throw new RuntimeBlocked("Startup definition prepared, but native registration not verified.");
   return info;
  }
  if(!present)return report();
  // Only remove our own exact definition. No force-kill or arbitrary task deletion.
  const supervisor=await acquireLock(stateDir,"supervisor");
  try{
   const worker=await acquireLock(stateDir);
   try{
    if(spec.kind==="systemd")requireOK(await command("systemctl",["--user","disable",spec.name]));
    if(spec.kind==="launchd"){const r=await command("launchctl",["print",spec.domain+"/"+spec.name]);if(r.ok){if(!r.stdout.includes(spec.node)||!r.stdout.includes(spec.script))throw new RuntimeBlocked("Loaded launchd definition does not match.");requireOK(await command("launchctl",["bootout",spec.domain+"/"+spec.name]));}}
    if(spec.kind==="task"){const r=await command("schtasks.exe",["/Query","/TN",spec.name,"/XML"]);if(!r.ok||!matchesTask(r.stdout,spec))throw new RuntimeBlocked("Task ownership not verified; no deletion performed.");requireOK(await command("schtasks.exe",["/Delete","/TN",spec.name,"/F"]));}
    if(await existing(spec))await fs.unlink(spec.file);
    if(spec.kind==="systemd")requireOK(await command("systemctl",["--user","daemon-reload"]));
   }finally{await worker.release();}
  }finally{await supervisor.release();}
  return report();
 }finally{await lock.release();}
}
