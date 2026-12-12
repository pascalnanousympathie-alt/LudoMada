import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { toolchainCapabilities } from "./developer-tools.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export async function readToolCatalogue() {
  let catalogue;
  try { catalogue = JSON.parse(await fs.readFile(path.join(root, "tool-catalog.json"), "utf8")); }
  catch (e) {
    if (e.code !== "ENOENT") throw Error("Invalid installed tool catalogue");
    const { PUBLIC_TOOLS } = await import("./tools.mjs");
    const { version } = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
    catalogue = { version, tools: PUBLIC_TOOLS.map(({name, description, inputSchema, annotations}) => ({name, description, inputSchema, annotations})) };
  }
  if (!Array.isArray(catalogue.tools) || catalogue.tools.length !== 190 || new Set(catalogue.tools.map(t=>t.name)).size!==190)
    throw Error("Tool catalogue is missing or incompatible");
  return catalogue;
}

export async function agentDoctor() {
  const catalogue = await readToolCatalogue();
  const runtime = await toolchainCapabilities();
  const exists = async name => {
    const file = path.join(os.homedir(), ".config", "mada-commander", name);
    try { const st = await fs.lstat(file); return st.isFile() && !st.isSymbolicLink(); }
    catch { return false; }
  };
  const available = new Set(runtime.tools.filter(t => t.available).map(t => t.name));
  const family = (name, required, note) => ({ name, missingExecutables: required.filter(t=>!available.has(t)), note });
  return {
    version: catalogue.version, catalogueCount: catalogue.tools.length,
    node: process.versions.node, platform: runtime.platform, architecture: runtime.architecture, termux: runtime.termux,
    supportedNode: Number(process.versions.node.split(".")[0]) >= 20,
    pairingConfigPresent: await exists("agent.json"),
    optionalConfig: { mcp: await exists("mcp-integrations.json"), ai: await exists("ai-providers.json") },
    optIns: { terminal: process.env.MADA_ENABLE_TERMINAL === "1", browserQA: process.env.MADA_ENABLE_BROWSER_QA === "1", aiProviders: process.env.MADA_ENABLE_AI_PROVIDER_CALLS === "1" },
    executables: runtime.tools,
    modules: [
      family("workspace and TypeScript", [], "Bundled JavaScript dependencies; a registered project is required for jobs."),
      family("Git and build tasks", ["git","npm"], "Actual project toolchains and build scripts vary."),
      family("media", ["ffmpeg","ffprobe","tesseract"], "Required only for relevant audio, video, conversion and OCR operations."),
      family("Android", ["java","javac","adb"], "Gradle wrapper, installed Android SDK and project compatibility must be checked separately."),
      family("native compilation", ["clang","rustc"], "Compiler choices vary by project and OS."),
      family("SQLite and Python", ["python"], "Python 3 sqlite3 module must also be available."),
      family("browser and external AI", [], "Chromium/Opera, local permissions, provider mappings and consent are checked when used.")
    ],
    note: "Local preflight only: executable presence is not a test of all 190 tools. No login, network request, provider call, installation or privileged operation was performed."
  };
}
