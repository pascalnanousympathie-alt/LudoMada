#!/usr/bin/env node
import assert from "node:assert/strict";

const BASE = new URL(process.env.MADA_PUBLIC_BASE_URL || "https://mada-commander-public-mcp.vercel.app");
const expectReady = process.argv.includes("--expect-ready");
const expectDomainChallenge = process.argv.includes("--expect-domain-challenge");
assert.equal(BASE.protocol, "https:", "production smoke requires HTTPS");
assert.equal(BASE.pathname, "/", "base URL must be an origin, not a path");
const failures = [];
const passes = [];
async function check(label, fn) {
  try { await fn(); passes.push(label); console.log("PASS " + label); }
  catch (error) { failures.push(label + ": " + String(error?.message || error)); console.error("FAIL " + label + ": " + String(error?.message || error)); }
}
async function get(path) {
  return fetch(new URL(path, BASE), { redirect: "manual", cache: "no-store" });
}
async function checkHeaders(response, route) {
  for (const key of ["content-security-policy","x-content-type-options","referrer-policy","x-frame-options","permissions-policy","cache-control","strict-transport-security"]) {
    assert.ok(response.headers.get(key), route + " missing header " + key);
  }
}

await check("homepage returns HTTP 200 with fail-closed startup defaults", async () => {
  const response = await get("/");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /id="readinessBadge">NOT READY<\/span>/);
  assert.match(html, /Sign-in is disabled until setup is complete/);
  assert.match(html, /aria-disabled="true"/);
  assert.match(html, /login\.tabIndex=ready\?0:-1/);
  await checkHeaders(response, "/");
});
for (const path of ["/privacy.html","/terms.html","/support.html"]) {
  await check(path + " returns HTTP 200 with baseline security headers", async () => {
    const response = await get(path);
    assert.equal(response.status, 200);
    await checkHeaders(response, path);
  });
}
for (const path of ["/.well-known/oauth-protected-resource","/.well-known/oauth-authorization-server"]) {
  await check(path + " returns valid JSON and baseline security headers", async () => {
    const response = await get(path);
    assert.equal(response.status, 200);
    await checkHeaders(response, path);
    const data = await response.json();
    assert.ok(data.issuer || data.resource);
    assert.equal((data.issuer || data.resource), BASE.origin);
  });
}
await check("health matches expected setup state", async () => {
  const response = await get("/api/health");
  await checkHeaders(response, "/api/health");
  const health = await response.json();
  if (expectReady) {
    assert.equal(response.status, 200);
    assert.equal(health.ready, true);
    assert.ok(Object.entries(health.checks || {}).filter(([key]) => key !== "domainChallengeConfigured").every(([, value]) => value));
    assert.equal(health.checks?.domainChallengeConfigured, expectDomainChallenge);
  } else {
    assert.equal(response.status, 503);
    assert.equal(health.ready, false);
    assert.ok(Object.values(health.checks || {}).some(value => value === false), "not-ready health must name at least one missing prerequisite");
  }
});
await check("domain challenge matches expected configuration state", async () => {
  const response = await get("/.well-known/openai-apps-challenge");
  await checkHeaders(response, "domain challenge");
  const body = (await response.text()).trim();
  if (expectDomainChallenge) {
    assert.equal(response.status, 200);
    assert.ok(body.length > 0);
    assert.ok(!body.startsWith("{"), "challenge should be served as plain text");
  } else {
    assert.equal(response.status, 503);
    assert.match(body, /domain_challenge_not_configured/);
  }
});
const rpc = async (message) => fetch(new URL("/mcp", BASE), {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify(message), cache: "no-store"
});
await check("MCP initialize succeeds", async () => {
  const response = await rpc({jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"mada-production-smoke",version:"1.0"}}});
  assert.equal(response.status, 200);
  await checkHeaders(response, "/mcp");
  const body = await response.json();
  assert.equal(body.result?.serverInfo?.name, "mada-commander-public");
});
await check("MCP lists all 190 scoped tools with output schemas", async () => {
  const response = await rpc({jsonrpc:"2.0",id:2,method:"tools/list",params:{}});
  assert.equal(response.status, 200);
  const body = await response.json();
  const want = ["mada_agent_status","mada_list_projects","mada_run_diagnostics","mada_job_status","mada_connection_help","mada_workspace_list","mada_workspace_read","mada_workspace_write","mada_run_task","mada_run_command","mada_run_shell","mada_opera_status","mada_opera_tabs","mada_opera_navigate","mada_opera_action","mada_mcp_integrations","mada_mcp_tools","mada_mcp_call",
            "mada_file_info", "mada_read_many", "mada_read_chunk", "mada_write_chunk", "mada_edit_block", "mada_mkdir", "mada_move_file", "mada_copy_file", "mada_checksum", "mada_search_start", "mada_search_more", "mada_search_list", "mada_search_stop", "mada_terminal_start", "mada_terminal_input", "mada_terminal_read", "mada_terminal_close", "mada_process_list", "mada_process_status", "mada_process_stop", "mada_pdf_create", "mada_pdf_info", "mada_click", "mada_usage", "mada_history", "mada_project_analyze", "mada_code_index", "mada_find_references", "mada_binary_checksum", "mada_toolchain_capabilities", "mada_image_info", "mada_image_convert", "mada_image_resize", "mada_image_crop", "mada_image_rotate", "mada_image_flip", "mada_image_grayscale", "mada_image_thumbnail", "mada_image_compress", "mada_image_ocr", "mada_audio_info", "mada_audio_convert", "mada_audio_cut", "mada_audio_normalize", "mada_audio_denoise", "mada_audio_volume", "mada_audio_fade", "mada_audio_mix", "mada_audio_resample", "mada_audio_channels", "mada_audio_speed", "mada_video_info", "mada_video_convert", "mada_video_cut", "mada_video_resize", "mada_video_thumbnail", "mada_video_mute", "mada_audio_extract", "mada_video_rotate", "mada_video_speed", "mada_video_merge", "mada_artifact_list", "mada_artifact_copy", "mada_binary_upload_start", "mada_binary_upload_append", "mada_binary_upload_status", "mada_binary_upload_finish", "mada_binary_upload_cancel", "mada_binary_download_start", "mada_binary_download_chunk", "mada_binary_download_close", "mada_code_parse", "mada_code_outline", "mada_code_imports", "mada_go_to_definition", "mada_semantic_references", "mada_code_hover", "mada_code_diagnostics", "mada_code_completions", "mada_code_signature_help", "mada_code_rename_preview", "mada_code_format_preview", "mada_code_implementation", "mada_code_type_definition", "mada_code_call_hierarchy", "mada_code_unused_symbols", "mada_code_dependency_graph", "mada_code_complexity", "mada_code_export_symbols", "mada_code_fix_preview", "mada_code_document_highlights", "mada_android_sdk_status", "mada_android_project_create", "mada_android_project_analyze", "mada_android_manifest_info", "mada_android_manifest_security", "mada_android_resource_inventory", "mada_android_gradle_inventory", "mada_android_apk_info", "mada_android_apk_contents", "mada_android_apk_verify", "mada_android_aab_info", "mada_android_build_apk", "mada_software_build_inventory", "mada_software_c_check", "mada_software_cpp_check", "mada_software_c_build", "mada_software_cpp_build", "mada_software_rust_check", "mada_software_rust_build", "mada_software_java_check", "mada_software_java_build", "mada_software_wasm_build", "mada_software_python_check", "mada_software_python_imports", "mada_software_binary_info", "mada_software_jar_info", "mada_system_memory_info", "mada_system_cpu_info", "mada_system_disk_usage", "mada_system_shell_inventory", "mada_browser_preview_start", "mada_browser_preview_status", "mada_browser_preview_close", "mada_browser_snapshot", "mada_browser_click", "mada_browser_fill", "mada_browser_select", "mada_browser_scroll", "mada_browser_viewport", "mada_browser_screenshot", "mada_browser_console", "mada_browser_network", "mada_browser_accessibility", "mada_browser_responsive_test", "mada_web_html_validate", "mada_web_link_check", "mada_web_asset_check", "mada_web_seo_audit", "mada_web_accessibility_audit", "mada_web_bundle_inventory", "mada_web_route_inventory", "mada_web_manifest_info", "mada_web_headers_audit", "mada_cloud_config_inventory", "mada_cloud_config_validate", "mada_web_site_package", "mada_db_session_start", "mada_db_migration_apply", "mada_db_query", "mada_db_table_list", "mada_db_table_info", "mada_db_query_plan", "mada_db_export_csv", "mada_db_session_close", "mada_workflow_start", "mada_workflow_step", "mada_workflow_run", "mada_workflow_status", "mada_workflow_cancel", "mada_workflow_report", "mada_ai_provider_status", "mada_ai_image_generate", "mada_ai_image_edit", "mada_ai_music_generate", "mada_ai_voice_generate", "mada_ai_video_generate", "mada_ai_audio_transcribe", "mada_ai_text_generate", "mada_ai_job_status", "mada_ai_job_cancel", "mada_support"];
  assert.deepEqual(body.result?.tools?.map(t=>t.name), want);
  assert.ok(body.result.tools.every(t=>t.outputSchema?.type === "object"));
  assert.ok(body.result.tools.every(t=>["readOnlyHint","openWorldHint","destructiveHint"].every(k=>typeof t.annotations?.[k] === "boolean")));
});
await check("unauthenticated MCP tool calls are denied with HTTP 401", async () => {
  const response = await rpc({jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"mada_list_projects",arguments:{}}});
  assert.equal(response.status, 401);
  const body = await response.json();
  assert.equal(body.error?.code, -32001);
});
await check("Google sign-in state matches service readiness", async () => {
  const response = await get("/oauth/google/start?purpose=dashboard");
  if (expectReady) {
    assert.ok([302,303,307,308].includes(response.status), "expected Google OAuth redirect, got " + response.status);
    const location = response.headers.get("location") || "";
    assert.match(location, /^https:\/\/accounts\.google\.com\//);
  } else {
    assert.equal(response.status, 503);
    assert.match(await response.text(), /service_not_configured/);
  }
});
console.log("\nPRODUCTION SMOKE SUMMARY: " + passes.length + " passed, " + failures.length + " failed; mode=" + (expectReady ? "ready" : "fail-closed") + "; domainChallenge=" + (expectDomainChallenge ? "configured" : "not-configured"));
if (failures.length) process.exitCode = 1;
