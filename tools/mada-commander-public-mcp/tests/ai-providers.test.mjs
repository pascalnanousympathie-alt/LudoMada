import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runExtra} from "../lib/workspace.mjs";
import {aiOperations} from "../lib/ai-catalog.mjs";
const mapping=(tool,inputs,outputs,defaults)=>({tool,inputs,outputs,...(defaults?{defaults}:{})});
const operations={
 image_generate:mapping("fixture_image",{prompt:"prompt",width:"size.width",height:"size.height",count:"count"},{jobId:"result.job",status:"result.state"},{model:"fixture-model"}),
 image_edit:mapping("fixture_edit",{assetId:"asset",instruction:"instruction"},{assetId:"result.asset",status:"result.state"}),
 music_generate:mapping("fixture_music",{prompt:"prompt",durationSeconds:"seconds",instrumental:"instrumental"},{assetId:"result.asset",status:"result.state"}),
 voice_generate:mapping("fixture_voice",{text:"text",voiceId:"voice"},{assetId:"result.asset",status:"result.state"}),
 video_generate:mapping("fixture_video",{prompt:"prompt",durationSeconds:"seconds",aspect:"aspect"},{jobId:"result.job",status:"result.state"}),
 audio_transcribe:mapping("fixture_transcribe",{assetId:"asset",language:"language"},{text:"result.text",status:"result.state"}),
 text_generate:mapping("fixture_text",{prompt:"prompt",outputLimit:"max_tokens"},{text:"result.text",status:"result.state"}),
 job_status:mapping("fixture_status",{jobId:"id"},{jobId:"result.job",assetId:"result.asset",status:"result.state"}),
 job_cancel:mapping("fixture_cancel",{jobId:"id"},{jobId:"result.job",status:"result.state"})
};
test("all ten AI adapters use real local MCP protocol, ownership and explicit metered consent; no live generation",async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"mada-ai-test-"));
 const envNames=["MADA_AI_PROVIDER_CONFIG","MADA_AI_MCP_CONFIG","MADA_ENABLE_AI_PROVIDER_CALLS"],previous=Object.fromEntries(envNames.map(k=>[k,process.env[k]]));
 t.after(async()=>{for(const k of envNames){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}await fs.rm(root,{recursive:true,force:true});});
 const providerFile=path.join(root,"providers.json"),bridgeFile=path.join(root,"bridge.json");
 process.env.MADA_AI_PROVIDER_CONFIG=providerFile;process.env.MADA_AI_MCP_CONFIG=bridgeFile;
 const fixtureServer={id:"fixture",label:"Local AI protocol fixture",transport:"stdio",enabled:true,command:"node",args:[fileURLToPath(new URL("./fixtures/mock-ai-provider.mjs",import.meta.url))],env:{},allowedTools:Object.values(operations).map(m=>m.tool),readOnlyTools:["fixture_status"],writeEnabled:true};
 const provider={id:"fixture",serverId:"fixture",enabled:true,costMode:"local",allowMetered:false,operations,approvedAssets:[]};
 const configured={version:1,providers:[provider,{...provider,id:"metered-fixture",costMode:"metered",allowMetered:true}]};
 const put=async(file,value)=>{await fs.writeFile(file,JSON.stringify(value),{mode:0o600});await fs.chmod(file,0o600);};
 await put(bridgeFile,{version:1,servers:[fixtureServer]});await put(providerFile,configured);
 const project={agentId:"fixture-agent",projectId:"fixture-project",path:root},other={...project,projectId:"other-project"},seen=new Set();
 const call=async(op,args,p=project)=>{const result=await runExtra(p,{op,args});seen.add(op);return result;};
 const common={provider:"fixture",confirmMetered:false};
 const image={...common,prompt:"Mada test image",width:512,height:768,count:1};
 delete process.env.MADA_ENABLE_AI_PROVIDER_CALLS;
 const disabled=await call("ai_provider_status",{});assert.equal(disabled.enabled,false);assert.equal(disabled.providers[0].bridgeReady,true);assert.equal(disabled.providers[0].liveVerified,false);
 await assert.rejects(()=>call("ai_image_generate",image),/opt-in/);
 process.env.MADA_ENABLE_AI_PROVIDER_CALLS="1";
 const status=await call("ai_provider_status",{});assert.equal(status.configured,true);assert.equal(status.providers[0].operations.length,9);assert.equal(status.providers[0].bridgeWriteEnabled,true);
 const imageJob=await call("ai_image_generate",image);assert.equal(imageJob.jobId,"fixture-image-job");assert.equal(imageJob.status,"queued");assert.equal(imageJob.providerResponded,true);
 await assert.rejects(()=>call("ai_job_status",{...common,jobId:imageJob.jobId},other),/not owned/);
 await assert.rejects(()=>call("ai_job_cancel",{...common,jobId:imageJob.jobId},other),/not owned/);
 const imageReady=await call("ai_job_status",{...common,jobId:imageJob.jobId});assert.equal(imageReady.assetId,"fixture-image-asset");assert.equal(imageReady.status,"complete");
 await assert.rejects(()=>call("ai_image_edit",{...common,assetId:imageReady.assetId,instruction:"Make the sample blue"},other),/not approved/);
 await assert.rejects(()=>call("ai_image_edit",{...common,assetId:"https://example.invalid/image.png",instruction:"Make the sample blue"}),/not approved/);
 const edited=await call("ai_image_edit",{...common,assetId:imageReady.assetId,instruction:"Make the sample blue"});assert.equal(edited.assetId,"fixture-edited-image");
 const music=await call("ai_music_generate",{...common,prompt:"Mada instrumental",durationSeconds:15,instrumental:true});assert.equal(music.assetId,"fixture-music-asset");
 const voice=await call("ai_voice_generate",{...common,text:"Mada speech sample",voiceId:"standard-voice"});assert.equal(voice.assetId,"fixture-voice-asset");
 const transcript=await call("ai_audio_transcribe",{...common,assetId:voice.assetId,language:"en"});assert.equal(transcript.text,"Fixture transcription");
 await assert.rejects(()=>call("ai_audio_transcribe",{...common,assetId:edited.assetId,language:"en"}),/not approved/);
 const video=await call("ai_video_generate",{...common,prompt:"Mada video sample",durationSeconds:5,aspect:"16:9"});assert.equal(video.jobId,"fixture-video-job");
 const cancelled=await call("ai_job_cancel",{...common,jobId:video.jobId});assert.equal(cancelled.status,"cancelled");
 const textArgs={...common,prompt:"Write a sample title",outputLimit:128};
 const text=await call("ai_text_generate",textArgs);assert.equal(text.text,"Fixture text title");
 await assert.rejects(()=>call("ai_text_generate",{...textArgs,provider:"metered-fixture"}),/consent/);
 // This is still the same local nonbillable protocol fixture; it only exercises the consent branch.
 const consent=await call("ai_text_generate",{...textArgs,provider:"metered-fixture",confirmMetered:true});assert.equal(consent.text,"Fixture text title");
 await put(bridgeFile,{version:1,servers:[{...fixtureServer,writeEnabled:false,readOnlyTools:["fixture_status","fixture_text","fixture_cancel"]}]});
 await assert.rejects(()=>call("ai_text_generate",textArgs),/bridge rejected/);
 await assert.rejects(()=>call("ai_job_cancel",{...common,jobId:video.jobId}),/bridge rejected/);
 assert.equal((await call("ai_job_status",{...common,jobId:imageJob.jobId})).status,"complete");
 await put(bridgeFile,{version:1,servers:[fixtureServer]});
 const modified=structuredClone(configured);modified.providers[0].operations.job_status.outputs.status="result.otherState";
 await put(providerFile,modified);
 await assert.rejects(()=>call("ai_job_status",{...common,jobId:imageJob.jobId}),/mapping changed/);
 const invalid=structuredClone(configured);invalid.providers[0].operations.text_generate.inputs.prompt="api_key";
 await put(providerFile,invalid);await assert.rejects(()=>call("ai_provider_status",{}),/canonical operation input/);
 // Reject prototype paths, nested default keys, duplicate fields and scalar
 // collisions before any provider can be invoked.
 for(const field of ["__proto__.polluted","constructor.prototype.polluted","safe.prototype.polluted"]){
  const bad=structuredClone(configured);bad.providers[0].operations.text_generate.inputs.prompt=field;
  await put(providerFile,bad);await assert.rejects(()=>call("ai_provider_status",{}),/canonical operation input/);
 }
 const badOutput=structuredClone(configured);badOutput.providers[0].operations.text_generate.outputs.text="result.constructor.prototype";
 await put(providerFile,badOutput);await assert.rejects(()=>call("ai_provider_status",{}),/Invalid AI provider result mapping/);
 const badDefault=structuredClone(configured);badDefault.providers[0].operations.text_generate.defaults=JSON.parse('{"nested":{"__proto__":{"polluted":true}}}');
 await put(providerFile,badDefault);await assert.rejects(()=>call("ai_provider_status",{}),/noncredential AI provider defaults/);
 const duplicate=structuredClone(configured);duplicate.providers[0].operations.image_generate.inputs.height="size.width";
 await put(providerFile,duplicate);await assert.rejects(()=>call("ai_provider_status",{}),/duplicate field/);
 const collision=structuredClone(configured);collision.providers[0].operations.image_generate.defaults.size="invalid";
 await put(providerFile,collision);await assert.rejects(()=>call("ai_provider_status",{}),/field collision/);
 assert.equal(Object.prototype.polluted,undefined);

 await put(providerFile,configured);await fs.chmod(providerFile,0o644);
 await assert.rejects(()=>call("ai_provider_status",{}),/private regular file/);
 await fs.chmod(providerFile,0o600);
 assert.deepEqual([...seen].sort(),Object.keys(aiOperations).sort());
 console.log("AI_ADAPTER_OPERATIONS_VERIFIED",seen.size,"LOCAL_PROTOCOL_ONLY");
});
