import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import {parse} from "parse5";

const html=await fs.readFile(new URL("../index.html",import.meta.url),"utf8");
const tree=parse(html),nodes=[];
function walk(n){nodes.push(n);for(const c of n.childNodes||[])walk(c);}
walk(tree);
const source=nodes.find(n=>n.tagName==="script").childNodes.map(n=>n.value||"").join("");
new vm.Script(source); // Parse the complete actual inline browser JavaScript.
const start=source.indexOf("async function loadAgentRelease(){"),end=source.indexOf("for(const [button,field]",start);
assert.ok(start>=0&&end>start);
const fn=source.slice(start,end);
const fixture={name:"mada-commander-agent",version:"0.1.0",filename:"mada-commander-agent-0.1.0.tgz",catalogueCount:190,sha256:"a".repeat(64),bytes:9299669};
async function render(metadata,headOK=true){
 const elements=new Map(),requests=[];
 const $=id=>{
  if(!elements.has(id))elements.set(id,{textContent:"",href:"",hidden:true,className:"",classList:{remove(){elements.get(id).hidden=false;}}});
  return elements.get(id);
 };
 const fetch=async(url,opts)=>{requests.push({url,opts});return {ok:url.endsWith(".tgz")?headOK:true,json:async()=>metadata};};
 await vm.runInNewContext(fn+"\nloadAgentRelease()",{$,fetch,location:{origin:"https://example.invalid"}});
 return {elements,requests};
}
test("installation commands are generated only from a valid same-origin release manifest",async()=>{
 const {elements,requests}=await render(fixture);
 const u=elements.get("installUnix").textContent,w=elements.get("installWindows").textContent;
 assert.match(u,/npm install --global --prefix "\$HOME\/\.local" --ignore-scripts "https:\/\/example\.invalid\/downloads\/mada-commander-agent-0\.1\.0\.tgz"/);
 assert.ok(u.includes('export PATH="$HOME/.local/bin:$PATH"'));
 assert.ok(w.includes('npm.cmd install --global --prefix "$env:LOCALAPPDATA\\MadaCommander"'));
 assert.ok(w.includes('Set-Alias mada-commander "$env:LOCALAPPDATA\\MadaCommander\\mada-commander.cmd"'));
 assert.ok(u.endsWith("mada-commander doctor")&&w.endsWith("mada-commander doctor"));
 for(const command of [u,w])assert.doesNotMatch(command,/mada-commander (?:pair|run)|\/api\/agent\/enroll/);
 assert.equal(elements.get("releaseCommands").hidden,false);
 assert.equal(elements.get("agentHash").href,"https://example.invalid/downloads/"+fixture.filename+".sha256");
 assert.equal(requests.length,2);assert.equal(requests[1].opts.method,"HEAD");
});
test("malformed or missing installer metadata leaves the commands hidden",async()=>{
 for(const m of [{...fixture,filename:"../../evil.tgz"},{...fixture,version:"0.1.0;bad"},{...fixture,catalogueCount:18},{...fixture,sha256:"invalid"}]){
  const {elements,requests}=await render(m);assert.equal(elements.has("releaseCommands"),false);assert.equal(requests.length,1);assert.match(elements.get("releaseStatus").textContent,/not available/);
 }
 const {elements}=await render(fixture,false);assert.equal(elements.has("releaseCommands"),false);
});
