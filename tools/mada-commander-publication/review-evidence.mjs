// Offline, read-only validation of the operator's draft review worksheet.
// Annotation parity is not evidence that a hint is semantically justified.
const HINTS=["readOnlyHint","openWorldHint","destructiveHint"];
const TOOL=/^mada_[a-z0-9_]+$/;
const text=value=>typeof value==="string"&&value.trim().length>0;
export function inspectReviewEvidence(matrix,cases,tools){
 const issues=[],rows=new Map(),catalogue=tools?new Map(tools.map(t=>[t.name,t])):null;
 let individual=0,shared=0,header=null;
 for(const line of matrix.split(/\r?\n/)){
  if(!line.trim().startsWith("|"))continue;
  const cells=line.trim().split("|").slice(1,-1).map(x=>x.trim());
  if(cells[0]==="Tool"){
   const labels=cells.slice(1,4).map(cell=>cell.replace(/`/g,"").replace(/ and rationale$/,""));
   const separate=cells.length===4&&cells.slice(1).every(cell=>cell.endsWith(" and rationale"));
   const common=cells.length===5&&cells[4]==="Rationale";
   header=(separate||common)&&labels.length===3&&new Set(labels).size===3&&labels.every(label=>HINTS.includes(label))?{labels,separate,columns:cells.length}:null;
   if(!header)issues.push("invalid annotation table header");
   continue;
  }
  if(!/^\s*\|\s*`mada_/.test(line))continue;
  const name=cells[0]?.match(/^`(mada_[a-z0-9_]+)`$/)?.[1];
  if(!name){issues.push("invalid annotation row name");continue;}
  if(rows.has(name)){issues.push("duplicate annotation row: "+name);continue;}
  const values=[];
  if(!header||cells.length!==header.columns)issues.push("invalid annotation columns or missing table header: "+name);
  else if(header.separate){
   for(const cell of cells.slice(1)){
    const m=cell.match(/^`(true|false)`:\s*(\S.*)$/);
    values.push(m?m[1]==="true":null);
   }
   individual++;
  }else{
   for(const cell of cells.slice(1,4))values.push(cell==="true"?true:cell==="false"?false:null);
   if(!text(cells[4]))issues.push("missing shared rationale: "+name);
   shared++;
  }
  const flags=HINTS.map(label=>values[header?.labels.indexOf(label)??-1]);
  if(flags.some(v=>typeof v!=="boolean"))issues.push("invalid annotation values or missing rationale: "+name);
  rows.set(name,flags);
  if(catalogue){
   const tool=catalogue.get(name);
   if(!tool)issues.push("unknown annotation tool: "+name);
   else for(let i=0;i<HINTS.length;i++)if(tool.annotations?.[HINTS[i]]!==flags[i])issues.push("annotation mismatch: "+name+" "+HINTS[i]);
  }
 }
 if(rows.size!==190)issues.push("expected 190 unique annotation rows; found "+rows.size);
 if(catalogue){
  if(catalogue.size!==tools.length||catalogue.size!==190)issues.push("expected 190 unique advertised tools");
  for(const name of catalogue.keys())if(!rows.has(name))issues.push("missing annotation row: "+name);
 }
 const known=catalogue??rows;
 let referenced=0;
 for(const [kind,count] of [["positive",5],["negative",3]]){
  const list=cases?.[kind];
  if(!Array.isArray(list)||list.length!==count){issues.push("expected "+count+" "+kind+" review cases");continue;}
  for(let i=0;i<list.length;i++){
   const c=list[i],label=kind+" case "+(i+1);
   for(const key of ["description","prompt","tools_triggered","expected_behavior"])if(!text(c?.[key]))issues.push(label+" missing "+key);
   if(!text(c?.tools_triggered))continue;
   const names=c.tools_triggered.split(",").map(s=>s.trim());
   const seen=new Set();
   for(const name of names){
    if(!TOOL.test(name)||!known.has(name))issues.push(label+" references unknown tool: "+name);
    else if(seen.has(name))issues.push(label+" repeats tool: "+name);
    else{seen.add(name);referenced++;}
   }
  }
 }
 return {issues,annotationRows:rows.size,individualRationaleRows:individual,sharedRationaleRows:shared,reviewToolReferences:referenced};
}
