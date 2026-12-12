import {createInterface} from "node:readline";
import assert from "node:assert/strict";
const specs={
 fixture_image:["prompt","size","count","model"],
 fixture_edit:["asset","instruction"],
 fixture_music:["prompt","seconds","instrumental"],
 fixture_voice:["text","voice"],
 fixture_video:["prompt","seconds","aspect"],
 fixture_transcribe:["asset","language"],
 fixture_text:["prompt","max_tokens"],
 fixture_status:["id"],
 fixture_cancel:["id"]
};
function execute(name,a){
 assert.ok(Object.hasOwn(specs,name));
 assert.deepEqual(Object.keys(a).sort(),[...specs[name]].sort());
 switch(name){
 case "fixture_image":
  assert.equal(a.prompt,"Mada test image");assert.deepEqual(a.size,{width:512,height:768});assert.equal(a.count,1);assert.equal(a.model,"fixture-model");
  return {result:{job:"fixture-image-job",state:"queued"}};
 case "fixture_edit":
  assert.equal(a.asset,"fixture-image-asset");assert.equal(a.instruction,"Make the sample blue");
  return {result:{asset:"fixture-edited-image",state:"complete"}};
 case "fixture_music":
  assert.equal(a.prompt,"Mada instrumental");assert.equal(a.seconds,15);assert.equal(a.instrumental,true);
  return {result:{asset:"fixture-music-asset",state:"complete"}};
 case "fixture_voice":
  assert.equal(a.text,"Mada speech sample");assert.equal(a.voice,"standard-voice");
  return {result:{asset:"fixture-voice-asset",state:"complete"}};
 case "fixture_video":
  assert.equal(a.prompt,"Mada video sample");assert.equal(a.seconds,5);assert.equal(a.aspect,"16:9");
  return {result:{job:"fixture-video-job",state:"queued"}};
 case "fixture_transcribe":
  assert.equal(a.asset,"fixture-voice-asset");assert.equal(a.language,"en");
  return {result:{text:"Fixture transcription",state:"complete"}};
 case "fixture_text":
  assert.equal(a.prompt,"Write a sample title");assert.equal(a.max_tokens,128);
  return {result:{text:"Fixture text title",state:"complete"}};
 case "fixture_status":
  assert.equal(a.id,"fixture-image-job");
  return {result:{job:a.id,asset:"fixture-image-asset",state:"complete"}};
 case "fixture_cancel":
  assert.equal(a.id,"fixture-video-job");
  return {result:{job:a.id,state:"cancelled"}};
 default:throw Error("Unknown fixture operation");
 }
}
const rl=createInterface({input:process.stdin});
rl.on("line",line=>{
 let message;try{message=JSON.parse(line);}catch{return;}
 if(message.id===undefined)return;
 const send=result=>process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:message.id,result})+"\n");
 if(message.method==="initialize"){
  send({protocolVersion:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"mada-ai-local-fixture",version:"1.0"}});return;
 }
 if(message.method==="tools/list"){
  send({tools:Object.entries(specs).map(([name,fields])=>({name,description:"Local deterministic protocol fixture, no AI generation or billing",inputSchema:{type:"object",properties:Object.fromEntries(fields.map(k=>[k,{}])),required:fields,additionalProperties:false}}))});return;
 }
 if(message.method==="tools/call"){
  try{const result=execute(message.params.name,message.params.arguments);send({content:[{type:"text",text:"Local fixture response"}],structuredContent:result});}
  catch{send({isError:true,content:[{type:"text",text:"Fixture argument validation failed"}]});}
  return;
 }
 send({});
});
