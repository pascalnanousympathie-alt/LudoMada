const str=(maxLength,minLength=1)=>({type:"string",maxLength,minLength});
const num=(minimum,maximum)=>({type:"integer",minimum,maximum});
const session={sessionId:str(36,36)},viewport={width:num(240,1920),height:num(240,1200)};
const target={...session,selector:str(240)};
export const browserOperations={
 browser_preview_start:["Start a private Chromium QA session from a bounded local website snapshot. No existing browser profile or public URL; local opt-in required.",{directory:str(240),entryFile:str(240),...viewport,enableLocalJs:{type:"boolean"}},"write"],
 browser_preview_status:["Inspect an owned private browser QA session and its current viewport.",session],
 browser_preview_close:["Close an owned private QA browser and release its temporary profile.",session,"write"],
 browser_snapshot:["Read bounded rendered text, visible controls and title from an owned private local preview.",session],
 browser_click:["Click an unambiguous visible nonsensitive button or local link using real browser mouse input in an owned preview.",target,"write"],
 browser_fill:["Fill a nonsensitive text input in an owned local QA preview and dispatch input/change events.",{...target,value:str(500,0)},"write"],
 browser_select:["Select an existing nonsensitive option in an owned local QA preview.",{...target,value:str(120)},"write"],
 browser_scroll:["Scroll an owned local QA viewport by bounded pixel offsets.",{...session,dx:num(-3000,3000),dy:num(-3000,3000)},"write"],
 browser_viewport:["Change the owned local QA browser viewport.",{...session,...viewport},"write"],
 browser_screenshot:["Capture only the owned local QA preview into a new workspace PNG; never capture the existing desktop or browser.",{...session,destination:str(240)},"write"],
 browser_console:["Inspect bounded browser warning/error counts without returning raw console values.",session],
 browser_network:["Inspect local snapshot resource outcomes and blocked external request counts without headers or credential values.",session],
 browser_accessibility:["Inspect bounded computed browser accessibility roles and names, excluding field values.",session],
 browser_responsive_test:["Measure layout overflow and image loading at phone, tablet and desktop viewports, then restore the original viewport.",session,"write"]
};
