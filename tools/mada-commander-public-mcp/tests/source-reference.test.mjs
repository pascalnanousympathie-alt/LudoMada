import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { redactSensitive, redactSensitiveStructured } from "../lib/security.mjs";
import { workspaceRead } from "../lib/agent-operations.mjs";
import { runExtra } from "../lib/workspace.mjs";

const source = [
  "const apiKey = process.env.OPENAI_API_KEY;",
  "const password = process.env.DB_PASSWORD;",
  "let token = null;",
  "const clientSecret = process.env.CLIENT_SECRET;",
  "let refreshToken = undefined;",
  "",
].join("\n");

test("simple nonsecret source declarations survive both redaction layers", () => {
  assert.equal(redactSensitive(source), source);
  assert.deepEqual(redactSensitiveStructured({ text: source }), { text: source });
  const crlf = "  const apiKey = process.env.PROVIDER_API_KEY;\r\n";
  assert.equal(redactSensitive(crlf), crlf);
});

test("quoted literals, compound expressions and credential-shaped identifiers are not exempt", () => {
  const fixture = ["synthetic", "fixture", "value"].join("-");
  const literals = [
    'const password = "' + fixture + '";',
    "const apiKey = '" + fixture + "';",
    "password=" + fixture,
    'const password = "' + fixture + '"; const token = null;',
    'const password =\n"' + fixture + '";',
    "const token = " + fixture + ";",
  ];
  for (const line of literals) {
    assert.notEqual(redactSensitive(line), line);
    assert.ok(!redactSensitive(line).includes(fixture));
  }
  for (const line of [
    'const password = "process.env.DB_PASSWORD";',
    'const password = process.env.DB_PASSWORD || "' + fixture + '";',
    'const token = process.env.NAME; // trailing comment',
  ]) assert.notEqual(redactSensitive(line), line);
  const shaped = "AK" + "IA" + "0".repeat(16);
  assert.ok(!redactSensitive("const apiKey = process.env." + shaped + ";").includes(shaped));
  assert.equal(redactSensitiveStructured({ password: fixture }).password, "[REDACTED]");
});

test("chunked source creation, read and compare-and-swap editing preserve references", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mada-source-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = { projectId: "demo", path: root };
  const call = (op, args) => runExtra(project, { op, args });
  const relativeFile = "config.mjs";
  const create = { relativeFile, uploadId: "new", offset: 0, expected: "new", final: true, content: source };
  const saved = await call("write_chunk", create);
  const read = await call("read_chunk", { relativeFile, offset: 0 });
  assert.equal(read.text, source);
  assert.equal(read.redacted, false);
  assert.equal(read.sha256, saved.sha256);
  const replacement = "const apiKey = process.env.PROVIDER_API_KEY;";
  const firstLine = source.split("\n")[0];
  await call("edit_block", { relativeFile, sha256: saved.sha256, before: firstLine, after: replacement });
  assert.equal(await fs.readFile(path.join(root, relativeFile), "utf8"), source.replace(firstLine, replacement));
  await assert.rejects(call("write_chunk", { ...create, relativeFile: "unsafe.mjs", content: 'const password = "fixture-value";' }));
  await assert.rejects(call("write_chunk", { ...create, relativeFile: ".env" }));
});

test("source preview reports truncation without cutting a surrogate pair", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mada-preview-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const relativeFile = "long.txt";
  const project = { path: root, projectId: "demo" };
  const text = "x".repeat(5999) + "\u{1F600}" + "y".repeat(100);
  await fs.writeFile(path.join(root, relativeFile), text);
  const preview = await workspaceRead(project, relativeFile);
  assert.equal(preview.truncated, true);
  assert.equal(preview.content, "x".repeat(5999));
  assert.equal(preview.bytes, Buffer.byteLength(text));
  let offset = 0, full = "";
  do {
    const result = await runExtra(project, { op: "read_chunk", args: { relativeFile, offset } });
    full += result.text;
    offset = result.nextOffset;
  } while (offset !== null);
  assert.equal(full, text);
});
