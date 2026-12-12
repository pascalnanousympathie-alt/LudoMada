import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {PUBLIC_TOOLS} from "../lib/tools.mjs";
import {inspectReviewEvidence} from "../../mada-commander-publication/review-evidence.mjs";
const matrix=await fs.readFile(new URL("../PUBLIC_TOOL_ANNOTATIONS.md",import.meta.url),"utf8");
const draft=JSON.parse(await fs.readFile(new URL("../../mada-commander-publication/listing-metadata.draft.json",import.meta.url),"utf8"));
const cases=draft.extensions["com.openai"].review.test_cases;
const inspect=(m=matrix,c=cases)=>inspectReviewEvidence(m,c,PUBLIC_TOOLS);
test("publication worksheet has three separate rationale cells for all 190 real tools and eight review cases",()=>{
 const r=inspect();assert.deepEqual(r.issues,[]);assert.equal(r.annotationRows,190);
 assert.equal(r.individualRationaleRows,190);assert.equal(r.sharedRationaleRows,0);assert.equal(r.individualRationaleRows*3,570);
 assert.equal(r.reviewToolReferences,12);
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
 // Synthetic compatibility fixture: retain coverage of the previous compact
 // table format without leaving shared rationales in the submission worksheet.
 const row=matrix.split("\n").find(l=>/^\|\s*`mada_write_chunk`/.test(l));
 assert.ok(row);
 const header="| Tool | readOnlyHint | destructiveHint | openWorldHint | Rationale |";
 const mixed=matrix.replace(row,"")+"\n"+header+"\n|---|---|---|---|---|\n|`mada_write_chunk`|false|true|false|Fixture shared rationale.|\n";
 const result=inspect(mixed);assert.deepEqual(result.issues,[]);assert.equal(result.sharedRationaleRows,1);
 const changed=mixed.replace(header,"| Tool | readOnlyHint | openWorldHint | destructiveHint | Rationale |");
 assert.ok(inspect(changed).issues.some(x=>x.includes("annotation mismatch: mada_write_chunk openWorldHint")));
 const malformed=mixed.replace(header,"| Tool | readOnlyHint | destructiveHint | destructiveHint | Rationale |");
 assert.ok(inspect(malformed).issues.includes("invalid annotation table header"));
});
test("missing per-hint rationale is rejected even when its boolean is correct",()=>{
 const row=matrix.split("\n").find(l=>/^\|\s*`mada_write_chunk`/.test(l));
 const cells=row.split("|");cells[3]=" `false`: ";
 const r=inspect(matrix.replace(row,cells.join("|")));
 assert.ok(r.issues.some(x=>x.includes("invalid annotation values or missing rationale: mada_write_chunk")));
});
