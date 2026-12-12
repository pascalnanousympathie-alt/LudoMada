#!/usr/bin/env node
import { runExtra } from "./lib/workspace.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { agentDoctor, readToolCatalogue } from "./lib/agent-doctor.mjs";
import { AgentRequestError, retryAfter, retryable, runAgentConnection } from "./lib/agent-connection.mjs";
import {RuntimeBlocked,privateDirectory,readPrivate,writePrivate,acquireLock,readLock,requestStop,stopRequested,runtimeInfo,createRuntime,jobJournal,resources,supervise} from "./lib/agent-runtime.mjs";
import {manageStartup} from "./lib/agent-startup.mjs";
import {checkRelease,stageRelease,autoCheckRelease,installRelease,migrateLegacyRelease} from "./lib/agent-release.mjs";
import { workspaceList, workspaceRead, workspaceWrite, runApprovedTask, runCommand, runShellCommand, operaStatus, operaTabs, operaNavigate, operaAction, mcpIntegrationCatalog, mcpIntegrationTools, mcpIntegrationCall } from "./lib/agent-operations.mjs";

const HOME = os.homedir();
const STATE_DIR = path.join(HOME, ".config", "mada-commander");
const CONFIG_FILE = path.join(STATE_DIR, "agent.json");
const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const MCP_CONFIG_FILE = path.join(STATE_DIR, "mcp-integrations.json");
const MCP_CONFIG_TEMPLATE = path.join(THIS_DIR, "mcp-integrations.example.json");
const ALLOWED_PROFILES = new Set(["git_status", "toolchain", "inventory"]);
const ALLOWED_OPERATIONS = new Set(["workspace_list", "workspace_read", "workspace_write", "run_task", "run_command", "opera_status", "opera_tabs", "opera_navigate", "opera_action", "mcp_integrations", "mcp_tools", "mcp_call", "extended"]);

function usage() {
  console.log(
    "Mada Commander local agent (paired workspace and Opera bridge)\n" +
    "  mada-commander pair <https-origin>  (paste code into hidden prompt)\n" +
    "  mada-commander doctor | tools [tool-name]\n" +
    "  mada-commander project-add <id> <label> <absolute-project-path>\n" +
    "  mada-commander project-list\n" +
    "  mada-commander connect | run [--once] | supervise\n" +
    "  mada-commander disconnect | restart | connection-status | logs | version | resources\n" +
    "  mada-commander recover <job-id> --confirm-unknown\n" +
    "  mada-commander autostart plan|status|enable --confirm|disable --confirm\n" +
    "  mada-commander update check|stage | update apply <version> --confirm | rollback <version> --confirm\n" +
    "  mada-commander migrate-legacy --confirm (Android v0.1.3; separate verified v0.1.4 helper)\n" +
    "  mada-commander status\n" +
    "  mada-commander integration-init | integration-list | integration-tools <server-id>\n\n" +
    "Mada Commander provides both an approved direct-argv executable tool and a full-shell tool for explicit pipes/chaining. Full-shell commands run with the paired local agent user's OS permissions and can modify/delete files or access the network; the workspace is only the starting directory, not a sandbox. Never send secrets in commands and use only with a device and projects you own or are authorized to administer."
  );
}

async function readConfig() {
  await privateDirectory(STATE_DIR);
  const config=await readPrivate(CONFIG_FILE);
  if(!config)throw Error("Agent is not paired. Run the pair command first.");
  if(typeof config.agentToken!=="string"||config.agentToken.length<12||config.agentToken.length>4096||typeof config.agentId!=="string"||!/^[0-9a-f-]{36}$/i.test(config.agentId)||
    validateBase(config.serverBaseUrl)!==config.serverBaseUrl||!Array.isArray(config.projects)||config.projects.length>40)throw new RuntimeBlocked("Invalid local pairing configuration.");
  for(const p of config.projects){
    if(!p||typeof p!=="object"||typeof p.path!=="string"||!path.isAbsolute(p.path))throw new RuntimeBlocked("Invalid local project configuration.");
    validateProjectId(p.projectId);validateLabel(p.label);
  }
  return config;
}

async function writeConfig(config) {
  await privateDirectory(STATE_DIR);
  await writePrivate(CONFIG_FILE,config);
}

function validateBase(input) {
  const u = new URL(input);
  if (u.pathname !== "/" || u.search || u.hash || u.username || u.password) throw new Error("Server URL must be an origin without path/query.");
  if (u.protocol !== "https:" && !(u.protocol==="http:"&&["localhost", "127.0.0.1"].includes(u.hostname))) throw new Error("The public service must use HTTPS.");
  return u.origin;
}

async function api(base, route, token, payload) {
  const headers = { accept: "application/json" };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = "Bearer " + token;
  let response;
  try{
    response=await fetch(base + route,{
      method:payload===undefined?"GET":"POST",headers,
      body:payload===undefined?undefined:JSON.stringify(payload),
      redirect:"error",signal:AbortSignal.timeout(12000)
    });
  }catch{throw new AgentRequestError("Service unreachable or connection timed out.");}
  if(!response.ok){
    const message=response.status===401||response.status===403
      ?"Agent token rejected or revoked. Reconnect stopped; check your authorization."
      :response.status===429?"Server rate limit reached."
      :"Mada Commander public request failed (HTTP "+response.status+").";
    // Do not log or parse an arbitrary error body containing remote data.
    if(response.body)await response.body.cancel().catch(()=>{});
    throw new AgentRequestError(message,response.status,retryAfter(response.headers.get("retry-after")));
  }
  let body;
  try{
    const chunks=[];let size=0;
    for await(const chunk of response.body||[]){
      size+=chunk.byteLength;
      if(size>1024*1024)throw Error("oversized response");
      chunks.push(chunk);
    }
    body=JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }catch{throw new AgentRequestError("Incomplete or invalid service response.");}
  if(!body||typeof body!=="object"||Array.isArray(body))throw new AgentRequestError("Invalid service response.");
  return body;
}

function validateProjectId(id) {
  if (typeof id !== "string" || !/^[a-z][a-z0-9_-]{0,39}$/.test(id)) throw new Error("Project ID must match [a-z][a-z0-9_-]{0,39}.");
}

function validateLabel(label) {
  if (typeof label !== "string" || !label.trim() || label.trim().length > 80 || /[\u0000-\u001f\u007f]/.test(label)) throw new Error("Project label must be 1-80 printable characters.");
}

async function addProject(id, label, inputPath) {
  validateProjectId(id);
  validateLabel(label);
  if (!path.isAbsolute(inputPath || "")) throw new Error("Use an absolute local path.");
  const resolved = path.resolve(inputPath);
  const st = await fs.stat(resolved).catch(() => null);
  if (!st?.isDirectory()) throw new Error("The project path must be an existing directory.");
  const config = await readConfig();
  const existing = config.projects.find(p => p.projectId === id);
  const project = { projectId: id, label: label.trim(), path: resolved };
  if (existing) Object.assign(existing, project); else config.projects.push(project);
  await writeConfig(config);
  console.log("Registered local project alias: " + id + " (" + label.trim() + "). Absolute path remains on this device.");
}

async function runFile(program, args, cwd, timeoutMs = 5000) {
  return await new Promise(resolve => {
    const child = spawn(program, args, { cwd, shell: false, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", done = false;
    const finish = value => { if (done) return; done = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => {
      try { child.kill("SIGTERM"); } catch {}
      finish({ ok: false, code: -1, stdout: stdout.slice(-3000), stderr: "timeout" });
    }, timeoutMs);
    child.stdout.on("data", d => { stdout += d.toString(); if (stdout.length > 8000) stdout = stdout.slice(-8000); });
    child.stderr.on("data", d => { stderr += d.toString(); if (stderr.length > 2000) stderr = stderr.slice(-2000); });
    child.on("error", () => finish({ ok: false, code: -1, stdout: "", stderr: "command_unavailable" }));
    child.on("close", code => finish({ ok: code === 0, code: code ?? -1, stdout: stdout.trim(), stderr: stderr.trim() }));
  });
}

async function collectProjectSummary(project) {
  const isGit = Boolean(await fs.stat(path.join(project.path, ".git")).catch(() => null));
  let branch = "", head = "";
  if (isGit) {
    const b = await runFile("git", ["branch", "--show-current"], project.path, 2500);
    const h = await runFile("git", ["rev-parse", "--short", "HEAD"], project.path, 2500);
    if (b.ok) branch = b.stdout.slice(0, 100);
    if (h.ok) head = h.stdout.replace(/[^a-fA-F0-9]/g, "").slice(0, 40);
  }
  return { projectId: project.projectId, label: project.label, branch, head };
}

async function runDiagnostic(profile, project) {
  if (!ALLOWED_PROFILES.has(profile)) throw new Error("The requested diagnostic profile is not allowed.");
  const pathValue = project.path;
  if (profile === "git_status") {
    const status = await runFile("git", ["status", "--short", "--branch"], pathValue, 7000);
    const head = await runFile("git", ["rev-parse", "--short", "HEAD"], pathValue, 3000);
    const branch = await runFile("git", ["branch", "--show-current"], pathValue, 3000);
    if (!status.ok) throw new Error("git status failed or this project is not a Git worktree.");
    // Count changed paths locally. Do not upload file names, which may expose private project structure.
    const lines = status.stdout.split("\n").filter(Boolean);
    return {
      branch: branch.ok ? branch.stdout.slice(0, 100) : "",
      head: head.ok ? head.stdout.replace(/[^a-fA-F0-9]/g, "").slice(0, 40) : "",
      dirtyCount: lines.filter(line => !line.startsWith("## ")).length
    };
  }
  if (profile === "toolchain") {
    const node = await runFile(process.execPath, ["--version"], pathValue, 3000);
    const npm = await runFile("npm", ["--version"], pathValue, 3000);
    const git = await runFile("git", ["--version"], pathValue, 3000);
    const java = await runFile("java", ["-version"], pathValue, 3000);
    return {
      node: node.ok ? node.stdout : "unavailable",
      npm: npm.ok ? npm.stdout : "unavailable",
      git: git.ok ? git.stdout : "unavailable",
      javaAvailable: Boolean(java.ok || /version/i.test(java.stderr || "")),
      gradleWrapperPresent: Boolean(await fs.stat(path.join(pathValue, "gradlew")).catch(() => null))
    };
  }
  const entries = await fs.readdir(pathValue, { withFileTypes: true });
  const names = new Set(entries.map(e => e.name.toLowerCase()));
  return {
    hasGit: Boolean(names.has(".git")),
    hasPackageJson: Boolean(names.has("package.json")),
    hasGradleWrapper: Boolean(names.has("gradlew")),
    hasReadme: Boolean([...names].some(n => n === "readme" || n.startsWith("readme."))),
    topLevelFileCount: entries.length
  };
}

async function heartbeat(config) {
  const projects = [];
  for (const p of (config.projects || []).slice(0, 40)) {
    projects.push(await collectProjectSummary(p).catch(() => ({ projectId: p.projectId, label: p.label, branch: "", head: "" })));
  }
  await api(config.serverBaseUrl, "/api/agent/heartbeat", config.agentToken, { projects });
}

async function claimAndExecute(config,journal) {
  const answer = await api(config.serverBaseUrl, "/api/agent/poll", config.agentToken, {recoveryProtocol:1});
  if(answer.recoveryRequired===true)throw new RuntimeBlocked("Unresolved server job: "+String(answer.jobId||"").replace(/[^a-f0-9-]/gi,"").slice(0,36)+". Inspect before using recover.");
  if (!Object.hasOwn(answer,"job")) throw new AgentRequestError("Invalid polling response.");
  if (answer.job===null) return null;
  const job = answer.job;
  if(!job||typeof job!=="object")throw new RuntimeBlocked("Invalid job response.");
  await journal.start(job.jobId);
  // Resolve project aliases locally. The public server cannot pass arbitrary paths or commands.
  const project = (config.projects || []).find(p => p.projectId === job.projectId);
  let status = "failed", result = null;
  if (project && (ALLOWED_PROFILES.has(job.profile) || ALLOWED_OPERATIONS.has(job.profile))) {
    try {
      const request = job.request && typeof job.request === "object" && !Array.isArray(job.request) ? job.request : {};
      if (ALLOWED_PROFILES.has(job.profile)) result = await runDiagnostic(job.profile, project);
      else if (job.profile === "extended") result = {operation:request.op,data:await runExtra({...project,agentId:config.agentId},request)};
      else if (job.profile === "workspace_list") result = await workspaceList(project, request.relativeDirectory || "");
      else if (job.profile === "workspace_read") result = await workspaceRead(project, request.relativeFile);
      else if (job.profile === "workspace_write") result = await workspaceWrite(project, request.relativeFile, request.content);
      else if (job.profile === "run_task" && request.kind === "shell") result = await runShellCommand(project, request.command, request.cwd || ".", request.timeoutMs);
      else if (job.profile === "run_task" && request.kind === "command") result = await runCommand(project, request.program, request.args || [], request.cwd || ".", request.timeoutMs);
      else if (job.profile === "run_task") result = await runApprovedTask(project, request.task);
      else if (job.profile === "run_command") result = await runCommand(project, request.program, request.args || [], request.cwd || ".", request.timeoutMs);
      else if (job.profile === "run_shell") result = await runShellCommand(project, request.command, request.cwd || ".", request.timeoutMs);
      else if (job.profile === "opera_status") result = await operaStatus();
      else if (job.profile === "opera_tabs") result = await operaTabs();
      else if (job.profile === "opera_navigate") result = await operaNavigate(request.tabId, request.address);
      else if (job.profile === "opera_action") result = await operaAction(request);
      else if (job.profile === "mcp_integrations") result = await mcpIntegrationCatalog();
      else if (job.profile === "mcp_tools") result = await mcpIntegrationTools(request.serverId);
      else if (job.profile === "mcp_call") result = await mcpIntegrationCall(request.serverId, request.toolName, request.arguments);
      status = "succeeded";
    } catch (error) {
      result = { error: String(error?.message || "The approved operation failed.").slice(0, 500) };
      status = "failed";
    }
  }
  await journal.finish(job.jobId);
  return {jobId:job.jobId,status,result};
}

async function pair(baseArg, code, nameArg) {
  const base = validateBase(baseArg);
  if (!code || code.length < 12) throw new Error("Provide the one-time pairing code from the signed-in Mada Commander website.");
  await fs.mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
  const paired = await fs.lstat(CONFIG_FILE).catch(error => error.code === "ENOENT" ? null : Promise.reject(error));
  if (paired) throw Error("An agent configuration already exists. Revoke the old agent and archive its local configuration yourself before pairing a new account.");
  const pairResponse = await api(base, "/api/agent/enroll", null, { pairCode: code, name: String(nameArg || "Mada Commander agent").slice(0, 80) });
  if(typeof pairResponse.agentId!=="string"||!/^[0-9a-f-]{36}$/i.test(pairResponse.agentId)||typeof pairResponse.agentToken!=="string"||pairResponse.agentToken.length<12||pairResponse.agentToken.length>4096)throw new RuntimeBlocked("Invalid enrollment response.");
  const config = {
    serverBaseUrl: base,
    agentId: pairResponse.agentId,
    agentToken: pairResponse.agentToken,
    projects: []
  };
  await writeConfig(config);
  console.log("Paired successfully. Agent ID: " + config.agentId);
  console.log("Token saved locally with owner-only permissions; it was not printed.");
  console.log("Add project aliases, then run: mada-commander run (or node agent.mjs run in a source checkout).");
}

async function initMcpIntegrationConfig() {
  await fs.mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
  await fs.chmod(STATE_DIR, 0o700);
  const existing = await fs.lstat(MCP_CONFIG_FILE).catch(error => error?.code === "ENOENT" ? null : Promise.reject(error));
  if (existing) throw new Error("MCP integration config already exists; refusing to overwrite it.");
  const template = await fs.readFile(MCP_CONFIG_TEMPLATE, "utf8");
  await fs.writeFile(MCP_CONFIG_FILE, template, { encoding: "utf8", mode: 0o600, flag: "wx" });
  await fs.chmod(MCP_CONFIG_FILE, 0o600);
  console.log("Created local MCP integration config with all optional servers disabled.");
  console.log("Edit only this local file, set credentials in the agent environment, and keep permissions at 600.");
  console.log("Config location: ~/.config/mada-commander/mcp-integrations.json");
}

async function promptPairCode() {
  if (!process.stdin.isTTY) throw Error("Run pairing in your own interactive terminal.");
  const sink = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const rl = createInterface({ input: process.stdin, output: sink, terminal: true, historySize: 0 });
  const abort = new AbortController();
  rl.on("SIGINT", () => abort.abort());
  process.stderr.write("Paste your one-time pairing code (hidden): ");
  try { return (await rl.question("", { signal: abort.signal })).trim(); }
  finally { rl.close(); process.stderr.write("\n"); }
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "help" || command === "--help") return usage();
  if (command === "pair") {
    const base = validateBase(args[0]);
    const code=args[1]||await promptPairCode(),lock=await acquireLock(STATE_DIR,"config");
    try{return await pair(base,code,args[2]);}finally{await lock.release();}
  }
  if (command === "doctor") {
    console.log(JSON.stringify({...await agentDoctor(),runtime:await runtimeInfo(STATE_DIR),resources:await resources(STATE_DIR)}, null, 2));
    return;
  }
  if (command === "tools") {
    const c = await readToolCatalogue();
    if (args[0]) {
      const tool = c.tools.find(t=>t.name===args[0]);
      if (!tool) throw Error("Unknown tool name; run mada-commander tools");
      console.log(JSON.stringify(tool, null, 2));
    } else {
      console.log(JSON.stringify({ version:c.version, catalogueCount:c.tools.length, tools:c.tools.map(t=>({name:t.name,description:t.description})) }, null, 2));
    }
    return;
  }
  if (command === "project-add"){
    const lock=await acquireLock(STATE_DIR,"config");
    try{return await addProject(args[0],args[1],args.slice(2).join(" "));}finally{await lock.release();}
  }
  if (command === "integration-init") return initMcpIntegrationConfig();
  if (command === "integration-list") {
    console.log(JSON.stringify(await mcpIntegrationCatalog(), null, 2));
    return;
  }
  if (command === "integration-tools") {
    if (!args[0]) throw new Error("Provide a server ID shown by integration-list.");
    console.log(JSON.stringify(await mcpIntegrationTools(args[0]), null, 2));
    return;
  }
  if (command === "project-list") {
    const config = await readConfig();
    console.log(JSON.stringify((config.projects || []).map(p => ({ projectId: p.projectId, label: p.label, configured: Boolean(p.path) })), null, 2));
    return;
  }
  if(command==="autostart"){
    const action=args[0]||"status";
    if(args.length>2||args[1]&&args[1]!=="--confirm")throw Error("Unsupported autostart option.");
    if(action==="enable"||action==="disable"){
      await readConfig();
      const installed=JSON.parse(await fs.readFile(path.join(THIS_DIR,"package.json"),"utf8"));
      if(installed.name!=="mada-commander-agent")throw new RuntimeBlocked("Use the installed per-user package for startup registration, not a source checkout.");
    }
    console.log(JSON.stringify(await manageStartup({stateDir:STATE_DIR,script:fileURLToPath(import.meta.url),action,confirm:args[1]==="--confirm"}),null,2));return;
  }
  if(command==="migrate-legacy"){
    if(process.platform!=="android"||args.length!==1||args[0]!=="--confirm")
      throw new RuntimeBlocked("Legacy migration is Android-only and requires explicit --confirm.");
    const config=await readConfig();
    console.log(JSON.stringify(await migrateLegacyRelease({dir:STATE_DIR,base:config.serverBaseUrl,
      helperDir:THIS_DIR,confirmed:true}),null,2));return;
  }
  if(command==="update"||command==="rollback"){
    const config=await readConfig(),current=(await readToolCatalogue()).version;
    if(command==="update"&&args[0]==="check"&&args.length===1){
      console.log(JSON.stringify({installed:current,release:await checkRelease(config.serverBaseUrl)},null,2));return;
    }
    if(command==="update"&&args[0]==="stage"&&args.length===1){
      console.log(JSON.stringify(await stageRelease(STATE_DIR,config.serverBaseUrl),null,2));return;
    }
    const rollback=command==="rollback";
    const version=rollback?args[0]:args[1];
    if(rollback?(args.length!==2||args[1]!=="--confirm"):(args.length!==3||args[0]!=="apply"||args[2]!=="--confirm"))throw Error("Use update check, update stage, update apply <version> --confirm or rollback <version> --confirm.");
    console.log(JSON.stringify(await installRelease({dir:STATE_DIR,base:config.serverBaseUrl,version,action:rollback?"rollback":"apply",confirmed:true,installedDir:THIS_DIR,current}),null,2));return;
  }
  if(command==="version"){console.log((await readToolCatalogue()).version);return;}
  if(["connection-status","logs","resources"].includes(command)){
    await privateDirectory(STATE_DIR);
    console.log(JSON.stringify(command==="resources"?await resources(STATE_DIR):await runtimeInfo(STATE_DIR),null,2));return;
  }
  if(command==="disconnect"||command==="restart"){
    const supervisor=await requestStop(STATE_DIR,"supervisor"),worker=await requestStop(STATE_DIR);
    console.log(supervisor||worker?"Graceful stop requested; the active job is not killed.":"No active local worker.");
    if(command==="disconnect")return;
    for(let n=0;n<30;n++){
      if(!(await readLock(STATE_DIR))?.alive&&!(await readLock(STATE_DIR,"supervisor"))?.alive)break;
      await new Promise(r=>setTimeout(r,1000));
    }
    if((await readLock(STATE_DIR))?.alive||(await readLock(STATE_DIR,"supervisor"))?.alive)throw new RuntimeBlocked("Worker still finishing a job; restart not forced.");
    const config=await readConfig();await autoCheckRelease(STATE_DIR,config.serverBaseUrl,(await readToolCatalogue()).version);process.exitCode=await supervise(STATE_DIR,fileURLToPath(import.meta.url));return;
  }
  if(command==="connect"||command==="supervise"){
    if(args.length)throw Error("Unsupported supervisor option.");
    const config=await readConfig();await autoCheckRelease(STATE_DIR,config.serverBaseUrl,(await readToolCatalogue()).version);process.exitCode=await supervise(STATE_DIR,fileURLToPath(import.meta.url));return;
  }
  if(command==="recover"){
    if(args.length!==2||args[1]!=="--confirm-unknown"||!/^[0-9a-f-]{36}$/i.test(args[0]))throw Error("Inspect the job and local effects first; use recover <job-id> --confirm-unknown.");
    const config=await readConfig(),lease=await acquireLock(STATE_DIR);
    try{
      if((await readLock(STATE_DIR,"supervisor"))?.alive)throw new RuntimeBlocked("Stop the supervisor before resolving an uncertain job.");
      const journal=jobJournal(STATE_DIR,config),existing=await journal.read();
      if(existing&&existing.jobId!==args[0])throw new RuntimeBlocked("Resolve the journaled job first.");
      const ack=await api(config.serverBaseUrl,"/api/agent/complete",config.agentToken,{jobId:args[0],status:"failed",recovery:true});
      if(ack.ok!==true)throw new RuntimeBlocked("Recovery was not acknowledged.");
      if(existing)await journal.clear(args[0]);
      console.log("Recovery acknowledged. Existing completed results are unchanged. No local operation was replayed.");
    }finally{await lease.release();}
    return;
  }
  if (command === "status") {
    const config = await readConfig();
    const r = await api(config.serverBaseUrl, "/api/agent/heartbeat", config.agentToken, {
      projects: await Promise.all((config.projects || []).map(collectProjectSummary))
    });
    console.log(JSON.stringify({ paired: true, agentId: config.agentId, server: config.serverBaseUrl, registeredProjects: r.registeredProjects, runtime:await runtimeInfo(STATE_DIR) }, null, 2));
    return;
  }
  if (command === "run") {
    const config=await readConfig(),once=args.includes("--once");
    if(args.some(x=>x!=="--once"))throw Error("Unsupported connection option.");
    const lease=await acquireLock(STATE_DIR),journal=jobJournal(STATE_DIR,config);
    const stop=new AbortController();
    const requestShutdown=()=>stop.abort();
    let timer,rt,pending=null,terminalState="offline";
    process.on("SIGINT",requestShutdown);process.on("SIGTERM",requestShutdown);
    try{
      rt=await createRuntime(STATE_DIR,lease.owner);
      await rt.set("starting");
      timer=setInterval(()=>{void stopRequested(STATE_DIR,"worker",lease.owner).then(v=>{if(v)stop.abort();}).catch(()=>stop.abort());},1000);
      console.log("Mada Commander agent started. Automatic reconnect is enabled while this process runs.");
      await runAgentConnection({
        once,signal:stop.signal,onState:s=>rt.set(s),
        heartbeat:async()=>{
          const fresh=await readConfig();
          if(fresh.agentId!==config.agentId||fresh.agentToken!==config.agentToken||fresh.serverBaseUrl!==config.serverBaseUrl)
            throw new RuntimeBlocked("Local pairing changed. Stop and inspect configuration.");
          config.projects=fresh.projects;
          await heartbeat(config);
        },
        poll:async()=>{
          if(!pending){
            const old=await journal.read();
            if(old){
              const probe=await api(config.serverBaseUrl,"/api/agent/complete",config.agentToken,{jobId:old.jobId,status:"failed",recoveryProbe:true});
              if(probe.alreadySettled===true){await journal.clear(old.jobId);return;}
              if(probe.status!=="running"||old.phase==="started")throw new RuntimeBlocked("Interrupted job "+old.jobId+" requires inspection; use recover only after checking its effects.");
              const ack=await api(config.serverBaseUrl,"/api/agent/complete",config.agentToken,{jobId:old.jobId,status:"failed",recovery:true});
              if(ack.ok!==true)throw new RuntimeBlocked("Interrupted job recovery not acknowledged.");
              await journal.clear(old.jobId);
              console.log("Interrupted job reconciled without replay: "+old.jobId);return;
            }
            if(stop.signal.aborted)return;
            if(!(await resources(STATE_DIR)).canClaim){await rt.set("resource_wait");return;}
            await rt.set("connected");
            pending=await claimAndExecute(config,journal);
          }
          if(!pending)return;
          const ack=await api(config.serverBaseUrl,"/api/agent/complete",config.agentToken,pending);
          if(ack.ok!==true)throw new AgentRequestError("Job result acknowledgement incomplete.");
          await journal.clear(pending.jobId);
          console.log("Finished approved diagnostic job "+pending.jobId+" ("+pending.status+").");
          pending=null;
        }
      });
      if(stop.signal.aborted){await rt.set("stopping");console.log("Local agent stopped; any uncertain job is preserved for recovery.");}
    }catch(error){
      terminalState=error instanceof AgentRequestError&&[401,403].includes(error.status)?"revoked":error instanceof RuntimeBlocked||error instanceof AgentRequestError&&!retryable(error)?"blocked":"crashed";
      throw error;
    }finally{
      if(timer)clearInterval(timer);
      process.removeListener("SIGINT",requestShutdown);process.removeListener("SIGTERM",requestShutdown);
      try{if(rt)await rt.set(terminalState);}finally{await lease.release();}
    }
    return;
  }
  usage();
  process.exitCode = 2;
}

main().catch(error => {
  console.error("Mada Commander agent:", error.message || "failed");
  process.exitCode = 1;
});
