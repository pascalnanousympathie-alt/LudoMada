import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { PUBLIC_TOOLS } from "../lib/tools.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = promisify(execFile);
// Explicit release inputs: never copy state, Git metadata, server DB code,
// environment files, or a user's home directory into a public download.
const runtimeFiles = [
  "agent.mjs", "lib/agent-doctor.mjs", "lib/agent-connection.mjs", "lib/agent-runtime.mjs", "lib/agent-startup.mjs", "lib/agent-release.mjs",
  "lib/agent-operations.mjs", "lib/security.mjs", "lib/catalog.mjs",
  "lib/workspace.mjs", "lib/terminal.mjs", "lib/developer-tools.mjs",
  "lib/media-catalog.mjs", "lib/media-studio.mjs",
  "lib/artifact-catalog.mjs", "lib/artifact-transfer.mjs",
  "lib/semantic-catalog.mjs", "lib/semantic-tools.mjs", "lib/semantic-worker.mjs",
  "lib/android-catalog.mjs", "lib/android-tools.mjs",
  "lib/native-catalog.mjs", "lib/native-tools.mjs",
  "lib/browser-catalog.mjs", "lib/browser-qa.mjs",
  "lib/web-catalog.mjs", "lib/web-tools.mjs",
  "lib/data-catalog.mjs", "lib/data-tools.mjs", "lib/local-db-worker.py",
  "lib/ai-catalog.mjs", "lib/ai-providers.mjs", "lib/mcp-integrations.mjs",
  "mcp-integrations.example.json", "ai-providers.example.json", "AGENT_INSTALL.md"
];
export async function buildAgentPackage(output = path.join(root, "public", "downloads")) {
  const original = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
  const lock = JSON.parse(await fs.readFile(path.join(root, "package-lock.json"), "utf8"));
  const name = "mada-commander-agent", version = original.version;
  if (PUBLIC_TOOLS.length !== 190 || new Set(PUBLIC_TOOLS.map(t => t.name)).size !== 190) throw Error("Agent catalogue must match 190 distinct MCP tools");
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Invalid agent package version");
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), "mada-agent-package-"));
  try {
    for (const file of runtimeFiles) {
      const source = path.join(root, file);
      const st = await fs.lstat(source);
      if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1) throw Error("Nonregular release input");
      const target = path.join(stage, file);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(source, target);
    }
    await fs.chmod(path.join(stage, "agent.mjs"), 0o755);
    const catalogue = { version, tools: PUBLIC_TOOLS.map(({name, description, inputSchema, annotations}) => ({name, description, inputSchema, annotations})) };
    await fs.writeFile(path.join(stage, "tool-catalog.json"), JSON.stringify(catalogue) + "\n");
    // Use only the worker's six production dependencies. Bundle their exact
    // lockfile closure so the installer does not resolve newer registry versions.
    const direct = ["parse5", "pdf-lib", "saxes", "typescript", "yauzl", "yazl"];
    const dependencies = Object.fromEntries(direct.map(n=>[n,lock.packages["node_modules/"+n].version]));
    const closure = new Set();
    const visit = n => {
      if(closure.has(n))return;
      const key="node_modules/"+n, entry=lock.packages[key];
      if(!entry||entry.dev||!entry.integrity)throw Error("Missing locked worker dependency: "+n);
      if(Object.keys(lock.packages).some(k=>k.startsWith(key+"/node_modules/")))throw Error("Nested dependency layout requires explicit packaging review");
      closure.add(n);
      for(const child of Object.keys(entry.dependencies||{}))visit(child);
      if(Object.keys(entry.optionalDependencies||{}).length)throw Error("Optional dependency requires explicit packaging review");
    };
    for(const n of direct)visit(n);
    for(const n of closure){
      const from=path.join(root,"node_modules",n),to=path.join(stage,"node_modules",n);
      const st=await fs.lstat(from);
      if(!st.isDirectory()||st.isSymbolicLink())throw Error("Unexpected installed dependency");
      const installed=JSON.parse(await fs.readFile(path.join(from,"package.json"),"utf8"));
      if(installed.version!==lock.packages["node_modules/"+n].version)throw Error("Installed dependency differs from lockfile: "+n);
      await fs.mkdir(path.dirname(to),{recursive:true});
      await fs.cp(from,to,{recursive:true,errorOnExist:true,force:false,filter:async entry=>{
        const info=await fs.lstat(entry);
        if(info.isSymbolicLink()||(!info.isDirectory()&&!info.isFile()))throw Error("Unexpected linked dependency file");
        const base=path.basename(entry);
        return base!==".git"&&!/^\.env(?:\.|$)/.test(base)&&base!==".npmrc";
      }});
    }
    const pkg = {
      name, version, private: true, type: "module",
      description: "Mada Commander paired local agent; account and device authorization required",
      engines: { node: ">=20" }, bin: { "mada-commander": "agent.mjs" },
      files: [...runtimeFiles, "tool-catalog.json", "npm-shrinkwrap.json"],
      dependencies, bundleDependencies: direct
    };
    const packages = Object.fromEntries([...closure].map(n=>["node_modules/"+n,lock.packages["node_modules/"+n]]));
    const shrinkwrap = { name, version, lockfileVersion: 3, requires: true,
      packages: { "": { name, version, dependencies: pkg.dependencies, bin: pkg.bin, engines: pkg.engines }, ...packages } };
    await fs.writeFile(path.join(stage, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
    await fs.writeFile(path.join(stage, "npm-shrinkwrap.json"), JSON.stringify(shrinkwrap, null, 2) + "\n");
    await fs.mkdir(output, { recursive: true });
    const npmArgs = ["pack", "--offline", "--ignore-scripts", "--json", "--pack-destination", output];
    const cli = process.env.npm_execpath;
    // Bound offline packing separately from fixture installation on slower Termux.
    const packTimeoutMs = process.platform === "android" ? 300000 : 120000;
    const result = cli ? await run(process.execPath, [cli, ...npmArgs], { cwd: stage, timeout: packTimeoutMs, maxBuffer: 4*1024*1024 })
      : await run("npm", npmArgs, { cwd: stage, timeout: packTimeoutMs, maxBuffer: 4*1024*1024 });
    const [packed] = JSON.parse(result.stdout);
    const expected = new Set([...runtimeFiles, "tool-catalog.json", "package.json", "npm-shrinkwrap.json"]);
    const actual = new Set(packed.files.map(f => f.path).filter(f=>!f.startsWith("node_modules/")));
    if (actual.size !== expected.size || [...actual].some(f => !expected.has(f))) throw Error("Unexpected agent package content");
    const bundled = new Set(packed.bundled||[]);
    if([...closure].some(n=>!bundled.has(n))||[...bundled].some(n=>!closure.has(n)))throw Error("Unexpected bundled dependency set");
    const filename = name + "-" + version + ".tgz";
    if (packed.filename !== filename) throw Error("Unexpected package filename");
    const bytes = await fs.readFile(path.join(output, filename));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const manifest = { name, version, filename, sha256, bytes: bytes.length, catalogueCount: catalogue.tools.length, node: ">=20" };
    await fs.writeFile(path.join(output, "agent-release.json"), JSON.stringify(manifest, null, 2) + "\n");
    await fs.writeFile(path.join(output, filename + ".sha256"), sha256 + "  " + filename + "\n");
    return manifest;
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}
