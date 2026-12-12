import test from "node:test";
import assert from "node:assert/strict";
import {resourcePolicy} from "../lib/agent-runtime.mjs";
test("resource admission uses memory/disk floors and opt-in load/battery policy",()=>{
 const metrics={memoryFreeBytes:64*1024*1024,diskFreeBytes:32*1024*1024,loadAverage:[8,0,0],logicalParallelism:2,battery:{percent:10,discharging:true}};
 assert.equal(resourcePolicy(metrics,{}).canClaim,true);
 assert.deepEqual(resourcePolicy(metrics,{MADA_MAX_LOAD_PER_CPU:"2",MADA_PAUSE_LOW_BATTERY:"1"}).reasons,["high_load","low_battery"]);
 assert.deepEqual(resourcePolicy({...metrics,memoryFreeBytes:1,diskFreeBytes:1},{}).reasons,["low_memory","low_disk"]);
 assert.equal(resourcePolicy({...metrics,battery:null,loadAverage:null},{MADA_MAX_LOAD_PER_CPU:"2",MADA_PAUSE_LOW_BATTERY:"1"}).canClaim,true);
});
