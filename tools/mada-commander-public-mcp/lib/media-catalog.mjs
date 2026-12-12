const text = (maxLength, minLength = 1) => ({type:"string",maxLength,minLength});
const integer = (minimum,maximum) => ({type:"integer",minimum,maximum});
const choose = (...values) => ({...text(32),enum:values});
const source={relativeFile:text(240)};
const output={...source,destination:text(240)};
const dimensions={width:integer(2,4096),height:integer(2,4096)};
const position={startMs:integer(0,600000),durationMs:integer(1,600000)};
const rotation={degrees:{...integer(90,270),enum:[90,180,270]}};
const fit={width:integer(2,2048),height:integer(2,2048)};
export const mediaOperations={
 image_info:["Inspect local image dimensions, codec and size without returning pixels.",source],
 image_convert:["Convert a local PNG, JPEG or WebP image to the destination format.",output,"write"],
 image_resize:["Resize a local image to exact bounded pixel dimensions.",{...output,...dimensions},"write"],
 image_crop:["Crop a local image to an in-bounds rectangle.",{...output,...dimensions,x:integer(0,4095),y:integer(0,4095)},"write"],
 image_rotate:["Rotate a local image clockwise by 90, 180 or 270 degrees.",{...output,...rotation},"write"],
 image_flip:["Flip a local image horizontally or vertically.",{...output,axis:choose("horizontal","vertical")},"write"],
 image_grayscale:["Convert a local image to grayscale and save a new artifact.",output,"write"],
 image_thumbnail:["Create a bounded aspect-preserving image thumbnail without enlarging it.",{...output,...fit},"write"],
 image_compress:["Encode a local image as JPEG or WebP with an explicit quality setting.",{...output,quality:integer(1,100)},"write"],
 image_ocr:["Recognize English text in a local image using Tesseract, with redacted bounded output.",source],
 audio_info:["Inspect audio codec, duration, sample rate and channels without returning raw audio.",source],
 audio_convert:["Convert local audio to WAV, MP3, FLAC, M4A or Ogg according to destination extension.",output,"write"],
 audio_cut:["Extract an audio time range into a new local artifact.",{...output,...position},"write"],
 audio_normalize:["Apply single-pass EBU loudness normalization to local audio.",output,"write"],
 audio_denoise:["Reduce stationary background noise using FFmpeg spectral denoising.",output,"write"],
 audio_volume:["Adjust local audio amplitude by a specified percentage.",{...output,percent:integer(0,200)},"write"],
 audio_fade:["Apply a timed audio fade-in or fade-out.",{...output,...position,direction:choose("in","out")},"write"],
 audio_mix:["Mix two local audio tracks with normalization, keeping the longer duration.",{...output,secondFile:text(240)},"write"],
 audio_resample:["Resample local audio to the requested sample rate in Hz.",{...output,hertz:integer(8000,48000)},"write"],
 audio_channels:["Convert local audio to mono or stereo.",{...output,channels:integer(1,2)},"write"],
 audio_speed:["Change local audio playback tempo without deliberately changing pitch.",{...output,percent:integer(50,200)},"write"],
 video_info:["Inspect video dimensions, duration and codecs without returning raw video.",source],
 video_convert:["Transcode local video to MP4, MOV, WebM or MKV using fixed local encoders.",output,"write"],
 video_cut:["Extract a bounded local video time range with its audio when present.",{...output,...position},"write"],
 video_resize:["Resize local video to exact even pixel dimensions.",{...output,...dimensions},"write"],
 video_thumbnail:["Extract a video frame at a selected timestamp to a local image.",{...output,startMs:integer(0,600000)},"write"],
 video_mute:["Save a copy of local video without an audio stream.",output,"write"],
 audio_extract:["Extract the first audio stream from local video into a supported audio format.",output,"write"],
 video_rotate:["Rotate local video clockwise while preserving audio when present.",{...output,...rotation},"write"],
 video_speed:["Adjust local video speed and audio tempo together.",{...output,percent:integer(50,200)},"write"],
 video_merge:["Concatenate two local videos with matching audio presence, scaling to the first video dimensions.",{...output,secondFile:text(240)},"write"],
};
