const str=(maxLength,minLength=1)=>({type:"string",maxLength,minLength});
const num=(minimum,maximum)=>({type:"integer",minimum,maximum});
const common={provider:str(40),confirmMetered:{type:"boolean"}};
const prompt=str(3000),assetId=str(160);
export const aiOperations={
 ai_provider_status:["Inspect locally configured AI provider mappings and bridge readiness without calling any external provider.",{}],
 ai_image_generate:["Submit a bounded image generation request to an explicitly configured local or metered MCP provider. Metered requests require explicit consent.",{...common,prompt,width:num(256,2048),height:num(256,2048),count:num(1,2)},"external"],
 ai_image_edit:["Submit an image edit for a project-owned or locally approved provider asset ID. No arbitrary file upload or URL.",{...common,assetId,instruction:str(2000)},"external"],
 ai_music_generate:["Submit a bounded music or instrumental generation request to an explicitly configured MCP provider.",{...common,prompt,durationSeconds:num(5,180),instrumental:{type:"boolean"}},"external"],
 ai_voice_generate:["Submit text-to-speech using a provider voice ID and explicit local configuration.",{...common,text:str(4000),voiceId:str(160)},"external"],
 ai_video_generate:["Submit a bounded video generation request to an explicitly configured MCP provider.",{...common,prompt,durationSeconds:num(1,30),aspect:{...str(4),enum:["16:9","9:16","1:1"]}},"external"],
 ai_audio_transcribe:["Transcribe an owned or locally approved audio/video provider asset through an explicit MCP mapping.",{...common,assetId,language:str(16)},"external"],
 ai_text_generate:["Generate bounded text through an explicitly configured local or metered AI provider with an output budget in model tokens.",{...common,prompt,outputLimit:num(32,4096)},"external"],
 ai_job_status:["Inspect the actual provider status of a generation job previously admitted for this paired project.",{...common,jobId:str(160)},"external"],
 ai_job_cancel:["Request provider cancellation of a generation job previously admitted for this paired project. Never cancel another project's job.",{...common,jobId:str(160)},"external"]
};
