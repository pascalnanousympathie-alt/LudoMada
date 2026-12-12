const str=(maxLength,minLength=1)=>({type:"string",maxLength,minLength});
const num=(minimum,maximum)=>({type:"integer",minimum,maximum});
const file=str(240),id={transferId:str(36,36)},digest={...str(64,64),pattern:"^[a-f0-9]{64}$"};
const max=256*1024*1024;
export const artifactOperations={
 artifact_list:["List approved binary artifacts in a bounded registered project tree, excluding protected and linked paths.",{directory:file,limit:num(1,100)}],
 artifact_copy:["Copy an approved binary artifact locally, verify its SHA-256, and refuse overwrite.",{relativeFile:file,destination:file},"write"],
 binary_upload_start:["Reserve a private local transfer for an approved non-secret artifact with declared size and SHA-256; requires agent opt-in.",{destination:file,bytes:num(1,max),sha256:digest},"write"],
 binary_upload_append:["Append canonical base64 at the exact returned byte offset; requires agent binary-transfer opt-in.",{...id,offset:num(0,max),base64:str(43692)},"write"],
 binary_upload_status:["Inspect an owned upload transfer's size and next byte offset without returning its contents.",id],
 binary_upload_finish:["Verify the complete uploaded artifact's format, length and SHA-256, then publish without overwrite.",id,"write"],
 binary_upload_cancel:["Discard only the owned private temporary upload; existing project files are unchanged.",id,"write"],
 binary_download_start:["Snapshot an explicitly approved non-secret binary artifact for chunked export; requires local opt-in.",{relativeFile:file}],
 binary_download_chunk:["Read a bounded base64 chunk from an owned approved artifact snapshot; requires local opt-in.",{...id,offset:num(0,max),length:num(1,4096)}],
 binary_download_close:["Release an owned private download snapshot without modifying the source artifact.",id,"write"]
};
