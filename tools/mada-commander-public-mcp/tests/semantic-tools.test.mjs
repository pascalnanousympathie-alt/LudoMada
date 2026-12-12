import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {runExtra} from "../lib/workspace.mjs";
import {semanticOperations} from "../lib/semantic-catalog.mjs";
const math="export interface User { name: string }\nexport interface Greeter { greet(): string }\nexport class English implements Greeter { greet(){return 'hello';} }\nexport function add(a:number,b:number):number { if(a>0){return a+b;} return b; }\nexport function messy( x:number){return x+1;}\n";
const main="import {add, type User, type Greeter} from './math';\nexport function run(){const user:User={name:'Mada'};const total=add(1,2); const item={apple:1,banana:2}; const unused=9; return total+item.apple;}\nexport function bad(){const item={value:1};return item.valeu;}\nexport const greeter:Greeter|null=null;\nexport const builtInPromise=Promise.resolve(1).then(n=>n.toFixed());\nexport const builtInElement=document.createElement(\"div\");\n";
function at(text,needle,delta=0){
 const index=text.indexOf(needle)+delta;
 assert.ok(text.includes(needle));
 const prior=text.slice(0,index),lines=prior.split("\n");
 return {line:lines.length,column:lines.at(-1).length+1};
}
test("real TypeScript compiler language service implements all semantic operations",async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"mada-semantic-test-"));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.writeFile(path.join(root,"math.ts"),math);
 await fs.writeFile(path.join(root,"main.ts"),main);
 await fs.mkdir(path.join(root,"node_modules"));
 await fs.writeFile(path.join(root,"node_modules","private.ts"),"export const hidden=1;");
 const project={agentId:"test",projectId:"test",path:root};
 const seen=new Set();
 const call=async(op,relativeFile,args={})=>{const r=await runExtra(project,{op,args:{relativeFile,...args}});assert.equal(r.scope.languageService,"TypeScript 5.9.3");seen.add(op);return r;};
 const limited={limit:30};
 const scenarios=[
 ["code_parse","math.ts",{},r=>{assert.ok(r.nodes>20);assert.equal(r.syntax.length,0);}],
 ["code_outline","math.ts",limited,r=>assert.ok(r.items.some(x=>x.name==="add"))],
 ["code_imports","main.ts",limited,r=>assert.equal(r.items[0].resolvedLocal,"math.ts")],
 ["go_to_definition","main.ts",{...limited,...at(main,"add(1,2)")},r=>assert.ok(r.items.some(x=>x.relativeFile==="math.ts"&&x.name==="add"))],
 ["semantic_references","math.ts",{...limited,...at(math,"add(a:")},r=>assert.ok(r.items.some(x=>x.relativeFile==="main.ts"))],
 ["code_hover","main.ts",at(main,"add(1,2)"),r=>{assert.equal(r.found,true);assert.match(r.display,/number/);}],
 ["code_diagnostics","main.ts",limited,r=>{assert.ok(r.items.some(x=>x.code===2551||x.code===2339));assert.ok(!r.items.some(x=>x.location?.relativeFile==="main.ts"&&x.location.line>=at(main,"export const builtInPromise").line),"default ES and DOM library semantics must be retained");}],
 ["code_completions","main.ts",{...limited,...at(main,"item.apple",5)},r=>assert.ok(r.items.some(x=>x.name==="apple"))],
 ["code_signature_help","main.ts",{...limited,...at(main,"add(1,2)",6)},r=>{assert.equal(r.found,true);assert.ok(r.items.some(x=>x.parameters.length===2));}],
 ["code_rename_preview","math.ts",{...limited,...at(math,"add(a:"),newName:"sum"},r=>{assert.equal(r.canRename,true);assert.ok(r.items.some(x=>x.relativeFile==="main.ts"));}],
 ["code_format_preview","math.ts",limited,r=>assert.ok(r.items.length>0)],
 ["code_implementation","math.ts",{...limited,...at(math,"interface Greeter",10)},r=>assert.ok(r.items.some(x=>x.relativeFile==="math.ts"))],
 ["code_type_definition","main.ts",{...limited,...at(main,"user:User")},r=>assert.ok(r.items.some(x=>x.relativeFile==="math.ts"))],
 ["code_call_hierarchy","math.ts",{...limited,...at(math,"add(a:")},r=>assert.ok(r.incoming.items.some(x=>x.name==="run"))],
 ["code_unused_symbols","main.ts",limited,r=>assert.ok(r.items.some(x=>x.message.includes("unused")))],
 ["code_dependency_graph","main.ts",limited,r=>assert.ok(r.edges.some(x=>x.from==="main.ts"&&x.resolvedLocal==="math.ts"))],
 ["code_complexity","math.ts",limited,r=>assert.ok(r.items.some(x=>x.name==="add"&&x.approximateCyclomaticComplexity===2))],
 ["code_export_symbols","math.ts",limited,r=>assert.ok(r.items.some(x=>x.name==="add"&&x.type.includes("number")))],
 ["code_fix_preview","main.ts",{...limited,...at(main,"valeu",1)},r=>{assert.ok(r.diagnostics.length>0);assert.ok(r.items.some(x=>x.edits.length>0));}],
 ["code_document_highlights","main.ts",{...limited,...at(main,"add(1,2)")},r=>assert.ok(r.items.length>=2)]
 ];
 for(const [op,file,args,verify] of scenarios)await t.test(op,async()=>{const r=await call(op,file,args);verify(r);});
 assert.deepEqual([...seen].sort(),Object.keys(semanticOperations).sort());
 assert.equal(await fs.readFile(path.join(root,"math.ts"),"utf8"),math);
 assert.equal(await fs.readFile(path.join(root,"main.ts"),"utf8"),main);
 await assert.rejects(()=>call("code_parse","../outside.ts"));
 await assert.rejects(()=>call("code_parse","node_modules/private.ts"));
 await assert.rejects(()=>call("go_to_definition","math.ts",{...limited,line:999,column:1}));
 await fs.symlink(path.join(root,"math.ts"),path.join(root,"link.ts"));
 await assert.rejects(()=>call("code_parse","link.ts"));
 console.log("SEMANTIC_OPERATIONS_VERIFIED",seen.size);
});


test("syntax-only tools report parse errors without constructing a type program",async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"mada-semantic-fastpath-"));
 try{
  const bad="export const broken: = 1;\n";
  const branch="export function branch(n:number){if(n>0){return n;}return 0;}\n";
  await fs.writeFile(path.join(root,"bad.ts"),bad);
  await fs.writeFile(path.join(root,"branch.ts"),branch);
  const project={agentId:"test",projectId:"test",path:root};
  const parsed=await runExtra(project,{op:"code_parse",args:{relativeFile:"bad.ts"}});
  assert.ok(parsed.nodes>0);
  assert.ok(parsed.syntax.length>0,"invalid TypeScript syntax must be reported");
  assert.equal(parsed.syntax[0].location.relativeFile,"bad.ts");
  assert.ok(parsed.syntax[0].message.length>0);
  const complexity=await runExtra(project,{op:"code_complexity",args:{relativeFile:"branch.ts",limit:30}});
  assert.ok(complexity.items.some(x=>x.name==="branch"&&x.approximateCyclomaticComplexity===2));
  assert.equal(await fs.readFile(path.join(root,"bad.ts"),"utf8"),bad);
  assert.equal(await fs.readFile(path.join(root,"branch.ts"),"utf8"),branch);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test("syntactic navigation, formatting and dependency graph preserve exact source locations",async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"mada-syntactic-service-"));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.writeFile(path.join(root,"math.ts"),math);
 await fs.writeFile(path.join(root,"main.ts"),main);
 const project={agentId:"test",projectId:"test",path:root};
 const call=(op,relativeFile)=>runExtra(project,{op,args:{relativeFile,limit:30}});
 const outline=await call("code_outline","math.ts");
 const add=outline.items.find(x=>x.name==="add");
 assert.ok(add);assert.equal(add.relativeFile,"math.ts");
 assert.equal(add.start,math.indexOf("add(a:"));
 assert.deepEqual({line:add.line,column:add.column},at(math,"add(a:"));
 assert.equal(outline.scope.files,1);
 const formatted=await call("code_format_preview","math.ts");
 assert.ok(formatted.items.length>0);
 assert.ok(formatted.items.every(x=>x.relativeFile==="math.ts"&&Number.isInteger(x.start)&&x.start>=0&&x.start+x.length<=math.length));
 assert.equal(formatted.scope.files,1);
 const graph=await call("code_dependency_graph","main.ts");
 const edge=graph.edges.find(x=>x.from==="main.ts"&&x.resolvedLocal==="math.ts");
 assert.ok(edge);assert.equal(edge.line,1);assert.equal(edge.column,1);
 assert.equal(graph.scope.files,2);
 assert.equal(await fs.readFile(path.join(root,"math.ts"),"utf8"),math);
 assert.equal(await fs.readFile(path.join(root,"main.ts"),"utf8"),main);
});
