import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { resolveWorkspacePath, partsFor } from "./agent-operations.mjs";
import { redactSensitive } from "./security.mjs";

const LANG = new Map([
  [".js","JavaScript"], [".mjs","JavaScript"], [".cjs","JavaScript"], [".jsx","JavaScript"],
  [".ts","TypeScript"], [".tsx","TypeScript"], [".py","Python"], [".kt","Kotlin"], [".kts","Kotlin"],
  [".java","Java"], [".go","Go"], [".rs","Rust"], [".dart","Dart"], [".swift","Swift"],
  [".cs","CSharp"], [".c","C"], [".cpp","Cpp"], [".h","C"], [".hpp","Cpp"],
  [".rb","Ruby"], [".php","PHP"], [".sql","SQL"], [".html","HTML"], [".css","CSS"],
  [".json","JSON"], [".yaml","YAML"], [".yml","YAML"], [".md","Markdown"]
]);
const SOURCE_LANGUAGES = new Set(["JavaScript","TypeScript","Python","Kotlin","Java","Go","Rust","Dart","Swift","CSharp"]);
const MANIFESTS = new Map([
  ["package.json","Node.js"], ["pyproject.toml","Python"], ["requirements.txt","Python"],
  ["build.gradle","Gradle"], ["build.gradle.kts","Gradle"], ["settings.gradle","Gradle"],
  ["settings.gradle.kts","Gradle"], ["pom.xml","Maven"], ["Cargo.toml","Rust"],
  ["go.mod","Go"], ["pubspec.yaml","Flutter/Dart"], ["Package.swift","Swift"],
  ["Dockerfile","Docker"], ["compose.yaml","Docker Compose"], ["docker-compose.yml","Docker Compose"],
  ["wrangler.toml","Cloudflare"], ["wrangler.jsonc","Cloudflare"], ["vercel.json","Vercel"]
]);
const ARTIFACT_EXTENSIONS = new Set([
  ".png",".jpg",".jpeg",".webp",".gif",".ico",".bmp",".wav",".mp3",".flac",".ogg",".aac",".m4a",
  ".mp4",".webm",".mov",".mkv",".pdf",".zip",".tar",".gz",".apk",".aab",".exe",".msi",
  ".deb",".appimage",".dmg",".wasm",".glb"
]);
const MAX_ENTRIES = 1500;
const MAX_SOURCE = 256_000;
const MAX_SCAN_BYTES = 4_000_000;
const MAX_ARTIFACT_BYTES = 256 * 1024 * 1024;
const MAX_SOURCE_FILES = 120;

export async function scanTree(project, directory) {
  // Validate the requested starting directory, even if it is empty.
  const initial = await resolveWorkspacePath(project, directory, { allowRoot: true });
  if (!(await fs.lstat(initial.target)).isDirectory()) throw Error("Expected a workspace directory");
  const queue = [directory === "." ? "" : directory];
  const files = [];
  const end = Date.now() + 5000;
  let visited = 0, directories = 0, skipped = 0, truncated = false;
  outer: while (queue.length) {
    if (Date.now() > end) { truncated = true; break; }
    const dir = queue.shift();
    try {
      const { target } = await resolveWorkspacePath(project, dir, { allowRoot: true });
      for await (const entry of await fs.opendir(target)) {
        if (++visited > MAX_ENTRIES || Date.now() > end) { truncated = true; break outer; }
        const name = dir ? dir + "/" + entry.name : entry.name;
        try { partsFor(name); } catch { skipped++; continue; }
        if (entry.isSymbolicLink() || redactSensitive(name, 1000) !== name) { skipped++; continue; }
        if (entry.isDirectory()) {
          directories++;
          if (name.split("/").length >= 12) { truncated = true; continue; }
          queue.push(name);
        } else if (entry.isFile()) {
          files.push({ relativeFile: name, language: LANG.get(path.extname(name).toLowerCase()) || "Other" });
        } else skipped++;
      }
    } catch { skipped++; truncated = true; }
  }
  files.sort((a,b) => a.relativeFile.localeCompare(b.relativeFile));
  return { files, directories, scannedEntries: Math.min(visited, MAX_ENTRIES), skipped, truncated };
}

function sameFile(a,b) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && b.nlink === 1 && b.isFile();
}

export async function boundedFile(project, relativeFile, maxBytes, consume) {
  const { target } = await resolveWorkspacePath(project, relativeFile);
  const before = await fs.lstat(target);
  if (!before.isFile() || before.nlink !== 1 || before.size > maxBytes)
    throw Error("Unsupported, linked or oversized file");
  const flags = constants.O_RDONLY | (process.platform === "win32" ? 0 : (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  const handle = await fs.open(target, flags);
  try {
    const opened = await handle.stat();
    if (!sameFile(before, opened)) throw Error("File changed before read");
    const result = await consume(handle, opened);
    const final = await handle.stat();
    const current = await fs.lstat(target);
    if (!sameFile(opened, final) || !sameFile(final, current)) throw Error("File changed during read");
    return result;
  } finally { await handle.close(); }
}

export async function safeSource(project, relativeFile, maxBytes) {
  return boundedFile(project, relativeFile, maxBytes, async (handle, stat) => {
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw Error("Source changed during read");
      offset += bytesRead;
    }
    const text = new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    if (text.includes("\0")) throw Error("Binary source");
    // Do not return snippets or values. Skip files whose text cannot be
    // safely retained, so a redaction cannot introduce false source symbols.
    if (redactSensitive(text, MAX_SOURCE * 2) !== text) throw Error("Sensitive source excluded");
    return { text, bytes: stat.size };
  });
}

export async function projectAnalyze(project, directory) {
  const scan = await scanTree(project, directory);
  const languages = new Map(), frameworks = new Set(), manifests = [];
  for (const file of scan.files) {
    languages.set(file.language, (languages.get(file.language) || 0) + 1);
    const marker = MANIFESTS.get(path.basename(file.relativeFile));
    if (marker) {
      frameworks.add(marker);
      if (manifests.length < 30) manifests.push({ relativeFile: file.relativeFile, toolchain: marker });
    }
  }
  return { scannedEntries: scan.scannedEntries, files: scan.files.length, directories: scan.directories,
    languages: [...languages].map(([language, files])=>({language,files})).sort((a,b)=>b.files-a.files||a.language.localeCompare(b.language)),
    detectedToolchains: [...frameworks].sort(), manifests, skipped: scan.skipped, truncated: scan.truncated,
    note: "Bounded filesystem inventory; toolchains are inferred from filenames, not executable project code." };
}

export async function sourceScan(project, op, args) {
  if (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 100) throw Error("Limit must be 1 through 100");
  if (op === "find_references" && !/^[A-Za-z_$][A-Za-z0-9_$]{0,79}$/.test(args.identifier))
    throw Error("Expected a source identifier");
  const scan = await scanTree(project, args.directory);
  let bytes = 0, examined = 0, skippedSources = 0, truncated = scan.truncated;
  const hits = [], deadline = Date.now()+8000;
  outer: for (const file of scan.files) {
    if (!SOURCE_LANGUAGES.has(file.language)) continue;
    if (examined >= MAX_SOURCE_FILES || bytes >= MAX_SCAN_BYTES || Date.now()>deadline) { truncated=true; break; }
    examined++;
    let data;
    try { data = await safeSource(project, file.relativeFile, Math.min(MAX_SOURCE,MAX_SCAN_BYTES-bytes)); }
    catch { skippedSources++; truncated=true; continue; }
    bytes += data.bytes;
    let lineNumber = 0;
    for (const line of data.text.split(/\r?\n/)) {
      ++lineNumber;
      if (Date.now()>deadline) { truncated=true; break outer; }
      if (op === "code_index") {
        const match = /^\s*(?:(?:export|default|async|public|private|protected|internal|static|final|abstract|override|open|pub|declare)\s+)*(function|class|interface|type|enum|const|let|var|def|fun|fn|struct|trait|func)\s+([A-Za-z_$][A-Za-z0-9_$]{0,79})(?![A-Za-z0-9_$])/.exec(line);
        if (match) hits.push({ relativeFile:file.relativeFile, line:lineNumber, kind:match[1], name:match[2] });
      } else {
        let occurrences = 0;
        for (const match of line.matchAll(/[A-Za-z_$][A-Za-z0-9_$]*/g)) if (match[0] === args.identifier) occurrences++;
        if (occurrences) hits.push({ relativeFile:file.relativeFile, line:lineNumber, occurrences });
      }
      if (hits.length >= args.limit) { truncated=true; break outer; }
    }
  }
  return { mode: "lexical", hits, examined, bytes, skippedSources, truncated,
    note: "Lexical source scan, not LSP/AST resolution; comments, strings and unsupported syntax may affect results." };
}

export async function binaryChecksum(project, relativeFile) {
  const extension = path.extname(relativeFile).toLowerCase();
  if (!ARTIFACT_EXTENSIONS.has(extension)) throw Error("Expected a supported artifact extension");
  return boundedFile(project, relativeFile, MAX_ARTIFACT_BYTES, async (handle, stat) => {
    const hash = createHash("sha256"), buffer = Buffer.alloc(64*1024);
    let bytes = 0;
    const deadline = Date.now()+20000;
    while (bytes < stat.size) {
      if (Date.now()>deadline) throw Error("Artifact hashing deadline exceeded");
      const { bytesRead } = await handle.read(buffer,0,Math.min(buffer.length,stat.size-bytes),bytes);
      if (!bytesRead) throw Error("Artifact changed during read");
      hash.update(buffer.subarray(0,bytesRead));
      bytes += bytesRead;
    }
    return { relativeFile, extension, bytes, sha256:hash.digest("hex") };
  });
}

const BINARIES = [
  ["node",["node"]],["npm",["npm"]],["git",["git"]],["python",["python3","python"]],
  ["bash",["bash"]],["zsh",["zsh"]],["powershell",["pwsh","powershell"]],["cmd",["cmd"]],
  ["java",["java"]],["javac",["javac"]],["gradle",["gradle"]],["adb",["adb"]],
  ["bundletool",["bundletool"]],["flutter",["flutter"]],["dart",["dart"]],["ffmpeg",["ffmpeg"]],
  ["ffprobe",["ffprobe"]],["imagemagick",["magick"]],["tesseract",["tesseract"]],
  ["blender",["blender"]],["docker",["docker"]],["ollama",["ollama"]],
  ["dotnet",["dotnet"]],["xcodebuild",["xcodebuild"]],["swift",["swift"]],
  ["gcc",["gcc"]],["clang",["clang"]],["rustc",["rustc"]],["go",["go"]]
];
export async function toolchainCapabilities() {
  const all = String(process.env.PATH || "").split(path.delimiter).filter(p=>p && path.isAbsolute(p));
  const dirs = [...new Set(all)].slice(0,80);
  const suffixes = process.platform === "win32" ? [".exe",".cmd",".bat"] : [""];
  const tools = [];
  for (const [name, candidates] of BINARIES) {
    let available = false;
    search: for (const dir of dirs) for (const candidate of candidates) for (const suffix of suffixes) {
      try {
        const file = path.join(dir,candidate+suffix);
        if (!(await fs.stat(file)).isFile()) continue;
        await fs.access(file, constants.X_OK);
        available=true; break search;
      } catch { /* Not available in this directory. */ }
    }
    tools.push({ name, available });
  }
  return { platform:process.platform, architecture:process.arch,
    termux:process.platform==="android" || /\/com\.termux\//.test(process.env.PREFIX || ""),
    pathTruncated:new Set(all).size>dirs.length, tools,
    note:"Executable availability only; no executable was invoked and no environment values or absolute paths are returned." };
}
