import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import {
  resolveWorkspacePath,
  isTextPath,
  looksLikeSecret,
  partsFor,
  operaAction,
} from "./agent-operations.mjs";
import { redactSensitive } from "./security.mjs";
import { validateExtra } from "./catalog.mjs";
import { terminal } from "./terminal.mjs";
import { runMedia } from "./media-studio.mjs";
import { mediaOperations } from "./media-catalog.mjs";
import { artifactOperations } from "./artifact-catalog.mjs";
import { runArtifact } from "./artifact-transfer.mjs";
import { semanticOperations } from "./semantic-catalog.mjs";
import { runSemantic } from "./semantic-tools.mjs";
import { androidOperations } from "./android-catalog.mjs";
import { runAndroid } from "./android-tools.mjs";
import { nativeOperations } from "./native-catalog.mjs";
import { runNative } from "./native-tools.mjs";
import { browserOperations } from "./browser-catalog.mjs";
import { runBrowser } from "./browser-qa.mjs";
import { webOperations } from "./web-catalog.mjs";
import { runWeb } from "./web-tools.mjs";
import { dataOperations } from "./data-catalog.mjs";
import { runData } from "./data-tools.mjs";
import { aiOperations } from "./ai-catalog.mjs";
import { runAi } from "./ai-providers.mjs";
import { projectAnalyze, sourceScan, binaryChecksum, toolchainCapabilities } from "./developer-tools.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const searches = new Map(),
  uploads = new Map();
function cache(map, owner, data) {
  if (map.size >= 12) throw Error("Too many active operations");
  const id = randomUUID();
  map.set(id, { owner, ...data });
  setTimeout(() => map.delete(id), 600000).unref();
  return id;
}
function owned(map, owner, id) {
  const item = map.get(id);
  if (!item || item.owner !== owner) throw Error("Unknown or expired operation");
  return item;
}
function checkText(text) {
  if (text.includes("\0") || looksLikeSecret(text) || redactSensitive(text, 2000000) !== text)
    throw Error("Sensitive or binary content");
}
async function loadFile(project, file, pdf = false, preview = false) {
  const { target } = await resolveWorkspacePath(project, file);
  const stat = await fs.lstat(target);
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.size > 1000000 ||
    (pdf ? !/\.pdf$/i.test(file) : !isTextPath(target))
  )
    throw Error("Unsupported file");
  const bytes = await fs.readFile(target);
  if (pdf) return bytes;
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  if (text.includes("\0")) throw Error("Binary content");
  const safe = redactSensitive(text, 2000000);
  if (!preview) checkText(text);
  return {
    target,
    text: safe,
    redacted: safe !== text,
    sha256: sha(bytes),
    bytes: bytes.length,
    mode: stat.mode & 0o777,
  };
}
// Termux/Android and some filesystems prohibit hard links. Keep the
// exclusive destination requirement even on the copy fallback.
async function publishNewFile(tmp, target) {
  try {
    await fs.link(tmp, target);
  } catch (error) {
    if (!["EACCES", "EPERM", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "ENOSYS"].includes(error?.code)) throw error;
    await fs.copyFile(tmp, target, constants.COPYFILE_EXCL);
  }
}
async function save(project, file, content, expected = "new", pdf = false, mode = 0o600) {
  const { target } = await resolveWorkspacePath(project, file, { allowMissingLeaf: true });
  if (pdf ? !/\.pdf$/i.test(file) : !isTextPath(target)) throw Error("Invalid extension");
  if (!pdf) checkText(content);
  const bytes = Buffer.byteLength(content);
  if (bytes > 1000000) throw Error("File exceeds 1 MB");
  const tmp = path.join(path.dirname(target), ".mada-" + randomUUID());
  await fs.writeFile(tmp, content, { mode, flag: "wx" });
  let renamed = false;
  try {
    if (expected === "new") await publishNewFile(tmp, target);
    else {
      const current = await loadFile(project, file);
      if (current.sha256 !== expected) throw Error("File changed");
      await fs.chmod(tmp, current.mode);
      await fs.rename(tmp, target);
      renamed = true;
    }
  } finally {
    if (!renamed) await fs.unlink(tmp);
  }
  return { relativeFile: file, bytes, sha256: sha(content) };
}
function page(item, id, offset) {
  const hits = item.hits.slice(offset, offset + 10);
  return {
    searchId: id,
    hits,
    truncated: item.truncated,
    nextOffset: offset + hits.length < item.hits.length ? offset + hits.length : null,
  };
}
async function search(project, a, owner) {
  const dirs = [a.directory === "." ? "" : a.directory],
    hits = [];
  const needle = a.query.toLowerCase();
  let files = 0,
    bytes = 0,
    truncated = false;
  const deadline = Date.now() + 5000;
  outer: while (dirs.length) {
    const dir = dirs.shift();
    const { target } = await resolveWorkspacePath(project, dir, { allowRoot: true });
    for await (const entry of await fs.opendir(target)) {
      if (++files > 2000 || bytes > 10000000 || hits.length >= 500 || Date.now() > deadline) {
        truncated = true;
        break outer;
      }
      const name = dir ? dir + "/" + entry.name : entry.name;
      try {
        partsFor(name);
      } catch {
        continue;
      }
      if (entry.isDirectory()) {
        dirs.push(name);
        continue;
      }
      if (!entry.isFile() || !isTextPath(name)) continue;
      if (a.mode === "name") {
        if (name.toLowerCase().includes(needle)) hits.push({ file: name });
      } else {
        try {
          const data = await loadFile(project, name, false, true);
          bytes += data.bytes;
          let line = 0;
          for (const text of data.text.split("\n")) {
            ++line;
            if (text.toLowerCase().includes(needle))
              hits.push({ file: name, line, preview: text.slice(0, 160) });
            if (hits.length >= 500) {
              truncated = true;
              break outer;
            }
          }
        } catch {
          truncated = true;
        }
      }
    }
  }
  const item = { hits, truncated };
  return page(item, cache(searches, owner, item), 0);
}
async function documentTool(project, op, a) {
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  if (op === "pdf_info") {
    const doc = await PDFDocument.load(await loadFile(project, a.relativeFile, true), {
      updateMetadata: false,
    });
    return { pages: doc.getPageCount(), ...doc.getPage(0).getSize() };
  }
  checkText(a.text);
  const doc = await PDFDocument.create(),
    font = await doc.embedFont(StandardFonts.Courier);
  let p,
    y = 0;
  for (const line of a.text.replaceAll("\t", "    ").split(/\r?\n/)) {
    for (let i = 0; i < Math.max(1, line.length); i += 80) {
      if (y < 48) {
        if (doc.getPageCount() >= 40) throw Error("Too many pages");
        p = doc.addPage([595, 842]);
        y = 790;
      }
      p.drawText(line.slice(i, i + 80), { x: 45, y, font, size: 10 });
      y -= 14;
    }
  }
  return save(project, a.relativeFile, await doc.save(), "new", true);
}
export async function runExtra(project, { op, args: a }) {
  if (!validateExtra("mada_" + op, a, true)) throw Error("Invalid workspace request");
  const owner = JSON.stringify([project.agentId, project.projectId, await fs.realpath(project.path)]);
  const f = a.relativeFile;
  if (Object.hasOwn(mediaOperations, op)) return runMedia(project, op, a);
  if (Object.hasOwn(artifactOperations, op)) return runArtifact(project, owner, op, a);
  if (Object.hasOwn(semanticOperations, op)) return runSemantic(project, op, a);
  if (Object.hasOwn(androidOperations, op)) return runAndroid(project, op, a);
  if (Object.hasOwn(nativeOperations, op)) return runNative(project, op, a);
  if (Object.hasOwn(browserOperations, op)) return runBrowser(project, owner, op, a);
  if (Object.hasOwn(webOperations, op)) return runWeb(project, op, a);
  if (Object.hasOwn(dataOperations, op)) return runData(project, owner, op, a, runExtra);
  if (Object.hasOwn(aiOperations, op)) return runAi(project, owner, op, a);
  switch (op) {
    case "project_analyze": return projectAnalyze(project, a.directory);
    case "code_index":
    case "find_references": return sourceScan(project, op, a);
    case "binary_checksum": return binaryChecksum(project, a.relativeFile);
    case "toolchain_capabilities": return toolchainCapabilities();
    case "file_info": {
      const { target } = await resolveWorkspacePath(project, f, { allowRoot: true });
      const st = await fs.lstat(target);
      return {
        type: st.isDirectory() ? "directory" : "file",
        bytes: st.size,
        modified: st.mtime.toISOString(),
      };
    }
    case "mkdir": {
      const { target } = await resolveWorkspacePath(project, a.directory, { allowMissingLeaf: true });
      await fs.mkdir(target, { mode: 0o700 });
      return { created: true };
    }
    case "read_many":
      return {
        files: await Promise.all(
          a.files.map(async (file) => {
            const { text, sha256, redacted } = await loadFile(project, file, false, true);
            return { file, sha256, redacted, text: text.slice(0, 800), truncated: text.length > 800 };
          }),
        ),
      };
    case "read_chunk": {
      const { text, sha256, bytes, redacted } = await loadFile(project, f, false, true);
      let end = Math.min(a.offset + 4096, text.length);
      if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) --end;
      return {
        redacted,
        text: text.slice(a.offset, end),
        nextOffset: end < text.length ? end : null,
        sha256,
        bytes,
      };
    }
    case "checksum": {
      const { sha256, bytes } = await loadFile(project, f);
      return { sha256, bytes };
    }
    case "edit_block": {
      const { text } = await loadFile(project, f);
      if (!text.includes(a.before) || text.indexOf(a.before) !== text.lastIndexOf(a.before))
        throw Error("Expected one match");
      return save(
        project,
        f,
        text.replace(a.before, () => a.after),
        a.sha256,
      );
    }
    case "write_chunk": {
      if (!/^(?:new|[a-f0-9]{64})$/.test(a.expected)) throw Error("Invalid revision");
      if (a.uploadId === "new" && a.offset !== 0) throw Error("Start at offset zero");
      const id =
        a.uploadId === "new" ? cache(uploads, owner, { f, expected: a.expected, text: "" }) : a.uploadId;
      const u = owned(uploads, owner, id);
      if (u.f !== f || u.expected !== a.expected || u.text.length !== a.offset)
        throw Error("Wrong file, revision or offset");
      const next = u.text + a.content;
      if (Buffer.byteLength(next) > 1000000) throw Error("Upload too large");
      if (!a.final) {
        u.text = next;
        return { uploadId: id, nextOffset: next.length };
      }
      uploads.delete(id);
      return save(project, f, next, u.expected);
    }
    case "copy_file":
    case "move_file": {
      const data = await loadFile(project, f);
      if (op === "copy_file") return save(project, a.destination, data.text);
      if (a.sha256 !== data.sha256 || !isTextPath(a.destination)) throw Error("Revision or target mismatch");
      // Publish the already validated snapshot, not a potentially changed
      // source path. Refuse existing destinations and retain the source
      // whenever verification fails.
      const saved = await save(project, a.destination, data.text, "new", false, data.mode);
      const destination = await loadFile(project, a.destination);
      const current = await loadFile(project, f);
      if (saved.sha256 !== data.sha256 || destination.sha256 !== data.sha256 ||
          current.sha256 !== data.sha256)
        throw Error("File changed during move; source retained");
      await fs.unlink(current.target);
      return { moved: true, sha256: data.sha256 };
    }
    case "search_start":
      return search(project, a, owner);
    case "search_more":
      return page(owned(searches, owner, a.searchId), a.searchId, a.offset);
    case "search_stop":
      owned(searches, owner, a.searchId);
      return { removed: searches.delete(a.searchId) };
    case "search_list":
      return {
        searches: [...searches]
          .filter(([, v]) => v.owner === owner)
          .map(([searchId, v]) => ({ searchId, count: v.hits.length })),
      };
    case "click":
      if (!a.selector.trim()) throw Error("Empty selector");
      return operaAction({ ...a, action: "click_selector" });
    case "pdf_create":
    case "pdf_info":
      return documentTool(project, op, a);
    default:
      return terminal(project, owner, op, a);
  }
}
