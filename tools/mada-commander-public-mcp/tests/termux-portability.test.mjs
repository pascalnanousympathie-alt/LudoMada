import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateExtra } from "../lib/catalog.mjs";
import { runExtra } from "../lib/workspace.mjs";

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mada-portability-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const call = (op, args) => runExtra({ projectId: "test", path: root }, { op, args });
  return { root, call };
}

test("hard-link denial falls back to exclusive copy for source and PDF", async (t) => {
  const { root, call } = await setup(t);
  const denied = Object.assign(new Error("hard links unavailable"), { code: "EACCES" });
  t.mock.method(fs, "link", async () => { throw denied; });
  const create = { relativeFile: "main.txt", uploadId: "new", offset: 0,
    expected: "new", final: true, content: "original" };
  const saved = await call("write_chunk", create);
  assert.equal(await fs.readFile(path.join(root, "main.txt"), "utf8"), "original");
  await assert.rejects(call("write_chunk", { ...create, content: "replacement" }));
  assert.equal(await fs.readFile(path.join(root, "main.txt"), "utf8"), "original");
  await call("copy_file", { relativeFile: "main.txt", destination: "copy.txt" });
  await assert.rejects(call("move_file", { relativeFile: "main.txt", destination: "copy.txt", sha256: saved.sha256 }));
  assert.equal(await fs.readFile(path.join(root, "main.txt"), "utf8"), "original");
  await call("move_file", { relativeFile: "main.txt", destination: "moved.txt", sha256: saved.sha256 });
  assert.equal(await fs.readFile(path.join(root, "moved.txt"), "utf8"), "original");
  await assert.rejects(fs.stat(path.join(root, "main.txt")), { code: "ENOENT" });
  await call("pdf_create", { relativeFile: "report.pdf", text: "Fixture report" });
  assert.equal((await call("pdf_info", { relativeFile: "report.pdf" })).pages, 1);
  await assert.rejects(call("pdf_create", { relativeFile: "report.pdf", text: "Replacement" }));
});

test("copy fallback errors retain source and do not claim success", async (t) => {
  const { root, call } = await setup(t);
  await fs.writeFile(path.join(root, "source.txt"), "original", { flag: "wx" });
  const { sha256 } = await call("checksum", { relativeFile: "source.txt" });
  t.mock.method(fs, "link", async () => { throw Object.assign(new Error("denied"), { code: "EPERM" }); });
  t.mock.method(fs, "copyFile", async () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); });
  await assert.rejects(call("move_file", { relativeFile: "source.txt", destination: "dest.txt", sha256 }), { code: "ENOSPC" });
  assert.equal(await fs.readFile(path.join(root, "source.txt"), "utf8"), "original");
  await assert.rejects(fs.stat(path.join(root, "dest.txt")), { code: "ENOENT" });
});

test("digest validation only accepts the fixed 64-character lowercase hex schema", () => {
  const args = { relativeFile: "a.txt", before: "a", after: "b", sha256: "a".repeat(64) };
  assert.equal(validateExtra("mada_edit_block", args, true), true);
  for (const bad of ["a".repeat(63), "A".repeat(64), "g".repeat(64), "a".repeat(63) + "\n"]) {
    assert.equal(validateExtra("mada_edit_block", { ...args, sha256: bad }, true), false);
  }
});
