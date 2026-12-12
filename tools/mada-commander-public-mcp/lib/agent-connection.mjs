import {setTimeout as delay} from "node:timers/promises";

export class AgentRequestError extends Error {
  constructor(message,status=0,retryAfterMs=0){
    super(message);this.name="AgentRequestError";this.status=status;this.retryAfterMs=retryAfterMs;
  }
}
export function retryable(error){
  return error instanceof AgentRequestError &&
    (error.status===0||error.status===408||error.status===425||error.status===429||
      (error.status>=500&&error.status<=599));
}
export function retryAfter(value,now=Date.now()){
  if(typeof value!=="string"||value.length>100)return 0;
  const ms=/^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-now;
  return Number.isFinite(ms)&&ms>0?Math.min(ms,86400000):0;
}
export function reconnectDelay(attempt,error,random=Math.random){
  const base=Math.min(60000,3000*2**Math.min(5,Math.max(0,attempt-1)));
  const jitter=Math.min(60000,Math.max(2500,Math.round(base*(0.85+0.3*random()))));
  return Math.max(jitter,error?.retryAfterMs||0);
}

export async function runAgentConnection({
  heartbeat,poll,once=false,log=console.log,warn=console.error,
  sleep=(ms,signal)=>delay(ms,undefined,{signal}),random=Math.random,
  now=Date.now,startInterval=setInterval,stopInterval=clearInterval,
  signal,onState=async()=>{}
}){
  // --once is deliberately bounded. Failures are nonzero exit status,
  // not an apparently successful execution or an unbounded background retry.
  if(once){if(signal?.aborted)return;await heartbeat();await onState("connected");if(!signal?.aborted)await poll();log("One polling cycle finished.");return;}
  let connected=false,heartbeatHealthy=false,failures=0,lastHeartbeat=-Infinity;
  let pendingHeartbeat=null,backgroundError=null,sleepController=null,stopping=false;
  function sendHeartbeat(){
    if(!pendingHeartbeat){
      pendingHeartbeat=Promise.resolve().then(heartbeat).then(()=>{lastHeartbeat=now();})
        .finally(()=>{pendingHeartbeat=null;});
    }
    return pendingHeartbeat;
  }
  async function wait(ms){
    const controller=new AbortController();
    sleepController=controller;
    try{await sleep(ms,controller.signal);}
    catch(error){if(!controller.signal.aborted)throw error;}
    finally{if(sleepController===controller)sleepController=null;}
  }
  const onAbort=()=>{stopping=true;sleepController?.abort();};
  signal?.addEventListener("abort",onAbort,{once:true});
  if(signal?.aborted)onAbort();
  const takeBackgroundError=()=>{const e=backgroundError;backgroundError=null;return e;};
  // An independent heartbeat keeps long-running jobs visible, but does not
  // create a second network retry loop while the service is unreachable.
  const timer=startInterval(()=>{
    if(stopping||!heartbeatHealthy||pendingHeartbeat||backgroundError)return;
    void sendHeartbeat().catch(error=>{
      if(stopping||(!heartbeatHealthy&&retryable(error)))return;
      backgroundError=error;heartbeatHealthy=false;connected=false;
      sleepController?.abort();
    });
  },30000);
  try{
    while(!stopping){
      try{
        if(backgroundError)throw takeBackgroundError();
        if(!connected||now()-lastHeartbeat>=30000){await sendHeartbeat();heartbeatHealthy=true;await onState("connected");}
        if(backgroundError)throw takeBackgroundError();
        if(stopping)break;
        await poll();
        if(backgroundError)throw takeBackgroundError();
        if(!connected){
          log(failures?"Connection restored. Resuming with saved pairing.":"Connected. Saved pairing verified.");
          connected=true;
        }
        failures=0;
        if(!stopping)await wait(15000);
      }catch(error){
        const concurrent=takeBackgroundError();
        // An authenticated permanent rejection must never be hidden by a
        // simultaneous transport failure.
        const issue=!retryable(error)?error:concurrent||error;
        if(!retryable(issue))throw issue;
        if(stopping)break;
        await onState("reconnecting");
        connected=false;heartbeatHealthy=false;failures=Math.min(failures+1,6);
        const ms=reconnectDelay(failures,issue,random);
        warn("Connection interrupted. Retrying automatically in "+Math.ceil(ms/1000)+"s. "+issue.message);
        await wait(ms);
      }
    }
  }finally{
    stopping=true;
    stopInterval(timer);
    signal?.removeEventListener("abort",onAbort);
    sleepController?.abort();
    // No new jobs or heartbeat are started after shutdown. Let an already
    // submitted heartbeat settle; the transport has a bounded timeout.
    if(pendingHeartbeat)await pendingHeartbeat.catch(()=>{});
  }
}
