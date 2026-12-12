import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {PUBLIC_TOOLS} from "../lib/tools.mjs";
import {inspectReviewEvidence} from "../../mada-commander-publication/review-evidence.mjs";
const matrix=await fs.readFile(new URL("../PUBLIC_TOOL_ANNOTATIONS.md",import.meta.url),"utf8");
const draft=JSON.parse(await fs.readFile(new URL("../../mada-commander-publication/listing-metadata.draft.json",import.meta.url),"utf8"));
const cases=draft.extensions["com.openai"].review.test_cases;
const inspect=(m=matrix,c=cases)=>inspectReviewEvidence(m,c,PUBLIC_TOOLS);
test("publication evidence matches all 190 real tools and all eight review cases without claiming complete per-hint rationales",()=>{
 const r=inspect();assert.deepEqual(r.issues,[]);assert.equal(r.annotationRows,190);
 assert.equal(r.individualRationaleRows+r.sharedRationaleRows,190);assert.ok(r.reviewToolReferences>=8);
});
test("publication validation rejects duplicate and absent rows and altered hints",()=>{
 const row=matrix.split("\n").find(l=>/^\|\s*`mada_agent_status`/.test(l));
 assert.ok(row);
 assert.ok(inspect(matrix+"\n"+row).issues.some(x=>x.includes("duplicate annotation row: mada_agent_status")));
 assert.ok(inspect(matrix.replace(row,"")).issues.some(x=>x.includes("missing annotation row: mada_agent_status")));
 assert.ok(inspect(matrix.replace(row,row.replace("`true`","`false`"))).issues.some(x=>x.includes("annotation mismatch: mada_agent_status readOnlyHint")));
});
test("positive and negative review cases must be complete and reference advertised tools",()=>{
 const c=structuredClone(cases);delete c.negative[0].expected_behavior;c.positive[0].tools_triggered="mada_unknown";
 const r=inspect(matrix,c);
 assert.ok(r.issues.some(x=>x.includes("negative case 1 missing expected_behavior")));
 assert.ok(r.issues.some(x=>x.includes("positive case 1 references unknown tool: mada_unknown")));
 const repeated=structuredClone(cases);repeated.negative[0].tools_triggered="mada_list_projects, mada_list_projects";
 assert.ok(inspect(matrix,repeated).issues.some(x=>x.includes("negative case 1 repeats tool")));
});

test("annotation tables are interpreted by header rather than column position",()=>{
 const compact="| Tool | readOnlyHint | destructiveHint | openWorldHint | Rationale |";
 assert.ok(matrix.includes(compact));
 const changed=matrix.replace(compact,"| Tool | readOnlyHint | openWorldHint | destructiveHint | Rationale |");
 assert.ok(inspect(changed).issues.some(x=>x.includes("annotation mismatch: mada_write_chunk openWorldHint")));
 const malformed=matrix.replace(compact,"| Tool | readOnlyHint | destructiveHint | destructiveHint | Rationale |");
 assert.ok(inspect(malformed).issues.includes("invalid annotation table header"));
});
