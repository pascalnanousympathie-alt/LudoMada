import {parentPort,workerData} from "node:worker_threads";
import {createRequire} from "node:module";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import {redactSensitive} from "./security.mjs";
// Fixed progress labels only: no project paths, contents, or error text.
parentPort.postMessage({phase:"compiler-loaded"});
const ROOT="/__mada_workspace__/",LIB="/__mada_ts_lib__/";
const libDir=path.dirname(createRequire(import.meta.url).resolve("typescript"));
const libNames=new Set(fs.readdirSync(libDir).filter(x=>/^lib\.[a-z0-9.-]+\.d\.ts$/.test(x)));
const {op,args,files}=workerData;
// These six operations use syntax/navigation/formatting or bounded module
// resolution only. Keep a full semantic service for the other operations.
const syntaxOnly=new Set(["code_imports","code_parse","code_complexity","code_outline","code_format_preview","code_dependency_graph"]).has(op);
const memory=new Map(files.map(f=>[ROOT+f.name,f.text]));
const directorySet=new Set([ROOT.slice(0,-1),LIB.slice(0,-1)]);
for(const key of memory.keys()){let d=path.posix.dirname(key);while(d!=="/"){directorySet.add(d);d=path.posix.dirname(d);}}
const libs=new Map();
const options={target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,jsx:ts.JsxEmit.ReactJSX,allowJs:true,checkJs:true,noEmit:true,strict:true,skipLibCheck:true,types:[],noUnusedLocals:true,noUnusedParameters:true};
const readFile=name=>{
 if(memory.has(name))return memory.get(name);
 if(name.startsWith(LIB)){const base=name.slice(LIB.length);if(libNames.has(base)){if(!libs.has(base))libs.set(base,fs.readFileSync(path.join(libDir,base),"utf8"));return libs.get(base);}}
 return undefined;
};
const host={
 // The worker handles exactly one immutable source snapshot. No files or
 // options can change during its lifetime, including during edit previews.
 getProjectVersion:()=>"1",
 getCompilationSettings:()=>options,getScriptFileNames:()=>[...memory.keys()],getScriptVersion:()=>"0",
 getScriptSnapshot:name=>{const text=readFile(name);return text===undefined?undefined:ts.ScriptSnapshot.fromString(text);},
 getCurrentDirectory:()=>ROOT.slice(0,-1),getDefaultLibFileName:()=>LIB+ts.getDefaultLibFileName(options),
 fileExists:name=>memory.has(name)||(name.startsWith(LIB)&&libNames.has(name.slice(LIB.length))),
 readFile,directoryExists:name=>directorySet.has(name),getDirectories:name=>[...directorySet].filter(d=>path.posix.dirname(d)===name),
 readDirectory:()=>[...memory.keys()],useCaseSensitiveFileNames:()=>true,getNewLine:()=>"\n",realpath:name=>name
};
const ls=ts.createLanguageService(host,ts.createDocumentRegistry(),syntaxOnly?ts.LanguageServiceMode.Syntactic:ts.LanguageServiceMode.Semantic);
const file=ROOT+args.relativeFile,limit=args.limit||50;
const safe=(s,n=300)=>redactSensitive(String(s??""),n);
const display=parts=>safe(ts.displayPartsToString(parts||[]),1000);
let programValue;
const program=()=>{
 if(!programValue){
  parentPort.postMessage({phase:"program-building"});
  programValue=ls.getProgram();
  parentPort.postMessage({phase:"program-ready"});
 }
 return programValue;
};
const astSources=new Map();
function sourceFor(name){
 if(!syntaxOnly)return program()?.getSourceFile(name);
 if(!memory.has(name))return undefined;
 if(!astSources.has(name))astSources.set(name,ts.createSourceFile(name,memory.get(name),options.target,true));
 return astSources.get(name);
}
const source=()=>{const f=sourceFor(file);if(!f)throw Error("Source unavailable");return f;};
function coords(sf,start){const p=sf.getLineAndCharacterOfPosition(Math.max(0,Math.min(sf.text.length,start)));return {line:p.line+1,column:p.character+1};}
function loc(name,span){
 if(!name.startsWith(ROOT)||!memory.has(name))return null;
 const sf=sourceFor(name);if(!sf||!span)return null;
 return {relativeFile:name.slice(ROOT.length),...coords(sf,span.start),end:coords(sf,span.start+span.length),start:span.start,length:span.length};
}
function select(items,mapper=x=>x){const result=[];for(const item of items||[]){const value=mapper(item);if(value)result.push(value);if(result.length>=limit)break;}return {items:result,truncated:(items||[]).length>result.length};}
function position(){const sf=source(),starts=sf.getLineStarts();if(args.line>starts.length)throw Error("Line outside source");const start=starts[args.line-1],end=args.line<starts.length?starts[args.line]:sf.text.length;const pos=start+args.column-1;if(pos>end||(args.line<starts.length&&pos===end))throw Error("Column outside source");return pos;}
const diag=d=>({code:d.code,category:ts.DiagnosticCategory[d.category],message:safe(ts.flattenDiagnosticMessageText(d.messageText,"\n"),700),location:d.file&&d.start!==undefined?loc(d.file.fileName,{start:d.start,length:d.length||0}):null});
// Parse diagnostics can be read directly from the AST; creating a full
// TypeScript program just to validate syntax loads large standard libraries.
const astDiag=(sf,d)=>({code:d.code,category:ts.DiagnosticCategory[d.category],message:safe(ts.flattenDiagnosticMessageText(d.messageText,"\n"),700),location:d.start===undefined?null:{relativeFile:args.relativeFile,...coords(sf,d.start),end:coords(sf,d.start+(d.length||0)),start:d.start,length:d.length||0}});
function diagnostics(){return [...ls.getSyntacticDiagnostics(file),...ls.getSemanticDiagnostics(file),...ls.getSuggestionDiagnostics(file)];}
function walk(root,visit){const stack=[root];while(stack.length){const n=stack.pop();visit(n);ts.forEachChild(n,c=>{stack.push(c);});}}
function imports(sf){
 const rows=[];
 walk(sf,n=>{
  let spec,kind;
  if(ts.isImportDeclaration(n)&&ts.isStringLiteralLike(n.moduleSpecifier)){spec=n.moduleSpecifier.text;kind="import";}
  else if(ts.isExportDeclaration(n)&&n.moduleSpecifier&&ts.isStringLiteralLike(n.moduleSpecifier)){spec=n.moduleSpecifier.text;kind="reexport";}
  else if(ts.isImportEqualsDeclaration(n)&&ts.isExternalModuleReference(n.moduleReference)&&n.moduleReference.expression&&ts.isStringLiteralLike(n.moduleReference.expression)){spec=n.moduleReference.expression.text;kind="import-equals";}
  else if(ts.isCallExpression(n)&&n.arguments.length===1&&ts.isStringLiteralLike(n.arguments[0])&&(n.expression.kind===ts.SyntaxKind.ImportKeyword||(ts.isIdentifier(n.expression)&&n.expression.text==="require"))){spec=n.arguments[0].text;kind=n.expression.kind===ts.SyntaxKind.ImportKeyword?"dynamic-import":"require-literal";}
  if(spec!==undefined){
   const resolved=ts.resolveModuleName(spec,sf.fileName,options,host).resolvedModule?.resolvedFileName;
   rows.push({module:safe(spec,240),kind,...coords(sf,n.getStart(sf)),resolvedLocal:resolved&&memory.has(resolved)?resolved.slice(ROOT.length):null});
  }
 });
 return rows.sort((a,b)=>a.line-b.line||a.column-b.column);
}
const locationItems=items=>select(items,x=>{const l=loc(x.fileName,x.textSpan);return l?{...l,kind:safe(x.kind,40),name:safe(x.name,160)}:null;});
const formatting={indentSize:2,tabSize:2,convertTabsToSpaces:true,newLineCharacter:"\n",insertSpaceAfterCommaDelimiter:true,insertSpaceAfterSemicolonInForStatements:true,insertSpaceBeforeAndAfterBinaryOperators:true,insertSpaceAfterKeywordsInControlFlowStatements:true,insertSpaceAfterFunctionKeywordForAnonymousFunctions:true,insertSpaceAfterOpeningAndBeforeClosingNonemptyBraces:true,placeOpenBraceOnNewLineForFunctions:false,placeOpenBraceOnNewLineForControlBlocks:false};
function editPreview(name,e){const l=loc(name,e.span);return l?{...l,newText:safe(e.newText,500),textTruncated:e.newText.length>500}:null;}
function callItem(item){if(!item)return null;const l=loc(item.file,item.selectionSpan||item.span);return l?{...l,name:safe(item.name,160),kind:safe(item.kind,40)}:null;}
function branch(n){return ts.isIfStatement(n)||ts.isForStatement(n)||ts.isForInStatement(n)||ts.isForOfStatement(n)||ts.isWhileStatement(n)||ts.isDoStatement(n)||ts.isCaseClause(n)||ts.isCatchClause(n)||ts.isConditionalExpression(n)||(ts.isBinaryExpression(n)&&[ts.SyntaxKind.AmpersandAmpersandToken,ts.SyntaxKind.BarBarToken,ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind));}
function countBranches(n){let count=0;const pending=[n];while(pending.length){const x=pending.pop();if(x!==n&&ts.isFunctionLike(x))continue;if(branch(x))count++;ts.forEachChild(x,c=>{pending.push(c);});}return count;}
function execute(){
 const sf=source();
 parentPort.postMessage({phase:"operation-running"});
 switch(op){
 case "code_parse":{let nodes=0;const counts=new Map();walk(sf,n=>{nodes++;const k=ts.SyntaxKind[n.kind];counts.set(k,(counts.get(k)||0)+1);});return {nodes,statements:sf.statements.length,nodeKinds:[...counts].sort((a,b)=>b[1]-a[1]).slice(0,30).map(([kind,count])=>({kind,count})),syntax:(sf.parseDiagnostics||[]).slice(0,20).map(d=>astDiag(sf,d))};}
 case "code_outline":{const tree=ls.getNavigationTree(file),rows=[];const pending=(tree.childItems||[]).map(x=>[x,0]).reverse();while(pending.length&&rows.length<limit){const [n,depth]=pending.pop(),l=loc(file,n.nameSpan||n.spans?.[0]);if(l)rows.push({...l,name:safe(n.text,160),kind:safe(n.kind,40),depth});for(const child of [...(n.childItems||[])].reverse())pending.push([child,depth+1]);}return {items:rows,truncated:pending.length>0};}
 case "code_imports":return select(imports(sf));
 case "go_to_definition":return locationItems(ls.getDefinitionAtPosition(file,position()));
 case "semantic_references":return select(ls.getReferencesAtPosition(file,position()),r=>{const l=loc(r.fileName,r.textSpan);return l?{...l,write:Boolean(r.isWriteAccess)}:null;});
 case "code_hover":{const h=ls.getQuickInfoAtPosition(file,position());return {found:Boolean(h),kind:safe(h?.kind,50),display:display(h?.displayParts),documentation:display(h?.documentation),location:h?loc(file,h.textSpan):null};}
 case "code_diagnostics":return select(diagnostics(),diag);
 case "code_completions":{const c=ls.getCompletionsAtPosition(file,position(),{includeCompletionsForModuleExports:false,includeCompletionsWithInsertText:false});return {...select(c?.entries,e=>({name:safe(e.name,160),kind:safe(e.kind,40),sortText:safe(e.sortText,40)})),memberCompletion:Boolean(c?.isMemberCompletion)};}
 case "code_signature_help":{const h=ls.getSignatureHelpItems(file,position(),{});return {found:Boolean(h),argumentIndex:h?.argumentIndex??null,argumentCount:h?.argumentCount??null,selectedItemIndex:h?.selectedItemIndex??null,...select(h?.items,e=>({prefix:display(e.prefixDisplayParts),suffix:display(e.suffixDisplayParts),parameters:e.parameters.slice(0,30).map(p=>({name:safe(p.name,100),display:display(p.displayParts)}))}))};}
 case "code_rename_preview":{if(!/^[A-Za-z_$][A-Za-z0-9_$]{0,79}$/.test(args.newName))throw Error("Invalid identifier");const p=position(),info=ls.getRenameInfo(file,p,{allowRenameOfImportPath:false});if(!info.canRename)return {canRename:false,reason:safe(info.localizedErrorMessage)};return {canRename:true,newName:args.newName,...select(ls.findRenameLocations(file,p,false,false,true),r=>{const l=loc(r.fileName,r.textSpan);return l?{...l,newText:safe((r.prefixText||"")+args.newName+(r.suffixText||""),240)}:null;})};}
 case "code_format_preview":return select(ls.getFormattingEditsForDocument(file,formatting),e=>editPreview(file,e));
 case "code_implementation":return locationItems(ls.getImplementationAtPosition(file,position()));
 case "code_type_definition":return locationItems(ls.getTypeDefinitionAtPosition(file,position()));
 case "code_call_hierarchy":{const p=position(),prepared=ls.prepareCallHierarchy(file,p);const nodes=Array.isArray(prepared)?prepared:prepared?[prepared]:[];return {symbols:select(nodes,callItem),incoming:select(ls.provideCallHierarchyIncomingCalls(file,p),r=>callItem(r.from)),outgoing:select(ls.provideCallHierarchyOutgoingCalls(file,p),r=>callItem(r.to))};}
 case "code_unused_symbols":return select(diagnostics().filter(x=>[6133,6192,6196,6138,6198,6199,7027,7028].includes(x.code)),diag);
 case "code_dependency_graph":{const edges=[];let clipped=false;for(const name of memory.keys()){const f=sourceFor(name);if(!f)continue;for(const edge of imports(f)){if(edges.length>=limit){clipped=true;break;}edges.push({from:name.slice(ROOT.length),...edge});}if(clipped)break;}return {edges,truncated:clipped};}
 case "code_complexity":{const rows=[];let functions=0,classes=0,totalBranches=0;walk(sf,n=>{if(branch(n))totalBranches++;if(ts.isClassDeclaration(n)||ts.isClassExpression(n))classes++;if(ts.isFunctionLike(n)&&n.body){functions++;if(rows.length<limit)rows.push({name:safe(n.name?.getText(sf)||"(anonymous)",160),...coords(sf,n.getStart(sf)),approximateCyclomaticComplexity:1+countBranches(n.body)});}});return {functions,classes,branches:totalBranches,lines:sf.getLineStarts().length,items:rows,truncated:functions>rows.length,note:"AST-based approximation; not runtime profiling."};}
 case "code_export_symbols":{const checker=program().getTypeChecker(),symbol=checker.getSymbolAtLocation(sf);return select(symbol?checker.getExportsOfModule(symbol):[],s=>({name:safe(s.getName(),160),type:safe(checker.typeToString(checker.getTypeOfSymbolAtLocation(s,s.valueDeclaration||s.declarations?.[0]||sf)),300)}));}
 case "code_fix_preview":{const p=position(),ds=diagnostics().filter(d=>d.start!==undefined&&p>=d.start&&p<=d.start+(d.length||0));const fixes=[];for(const d of ds.slice(0,5)){for(const f of ls.getCodeFixesAtPosition(file,d.start,d.start+(d.length||0),[d.code],formatting,{})){if(fixes.length>=limit)break;const edits=[];let clipped=false;for(const c of f.changes){for(const e of c.textChanges){const v=editPreview(c.fileName,e);if(!v||edits.length>=20){clipped=true;continue;}edits.push(v);}}fixes.push({description:safe(f.description,300),fixName:safe(f.fixName,100),edits,truncated:clipped});}}return {diagnostics:ds.slice(0,5).map(diag),items:fixes,truncated:fixes.length>=limit};}
 case "code_document_highlights":{const rows=[];for(const group of ls.getDocumentHighlights(file,position(),[file])||[]){for(const h of group.highlightSpans){const l=loc(group.fileName,h.textSpan);if(l)rows.push({...l,kind:safe(h.kind,40)});}}return select(rows);}
 default:throw Error("Unknown semantic operation");
 }
}
try{const result=execute();parentPort.postMessage({ok:true,result});}
catch(e){const msg=String(e?.message||"");parentPort.postMessage({ok:false,error:["Line outside source","Column outside source","Invalid identifier","Source unavailable"].includes(msg)?msg:"TypeScript semantic operation failed"});}
finally{ls.dispose();}
