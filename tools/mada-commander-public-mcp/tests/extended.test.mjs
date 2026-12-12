import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { admit, usage, paidUntil, testBilling } from "../lib/plans.mjs";
import { runExtra } from "../lib/workspace.mjs";
import { extraTools } from "../lib/catalog.mjs";
import { executePublicTool, PUBLIC_TOOLS } from "../lib/tools.mjs";

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mada-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const call = (op, args = {}, projectId = "demo") => runExtra({ projectId, path: dir }, { op, args });
  return { dir, call };
}

test("180 distinct names, OAuth and closed inputs for all added tools", async () => {
  assert.equal(new Set(PUBLIC_TOOLS.map((t) => t.name)).size, 180);
  for (const tool of extraTools) {
    assert.ok((await executePublicTool(tool.name, {}, null)).isError);
    assert.ok(
      (await executePublicTool(tool.name, { extra: true }, { userId: "u", scope: ["mada:workspace"] }))
        .isError,
    );
  }
  const p = { userId: "u", scope: ["mada:workspace"] };
  assert.ok(
    (
      await executePublicTool(
        "mada_click",
        { projectId: "demo", agentId: "bad", tabId: "1", selector: " " },
        p,
      )
    ).isError,
  );
  assert.ok((await executePublicTool("mada_support", {}, p)).structuredContent.support);
});
test("complete chunk roundtrip, split Unicode, CAS edits, copy and move", async (t) => {
  const { call, dir } = await setup(t);
  const relativeFile = "lib/demo.txt",
    ref = { relativeFile };
  await call("mkdir", { directory: "lib" });
  const start = {
    ...ref,
    content: "a".repeat(4095) + "😀",
    uploadId: "new",
    offset: 0,
    expected: "new",
    final: false,
  };
  const part = await call("write_chunk", start);
  await assert.rejects(fs.stat(path.join(dir, relativeFile)));
  const last = {
    ...start,
    uploadId: part.uploadId,
    offset: part.nextOffset,
    content: "xyz".repeat(1400),
    final: true,
  };
  await assert.rejects(call("write_chunk", last, "other"));
  await assert.rejects(call("write_chunk", { ...last, offset: 1 }));
  const { sha256 } = await call("write_chunk", last);
  assert.equal((await call("checksum", ref)).sha256, sha256);
  assert.equal((await call("file_info", ref)).type, "file");
  let offset = 0,
    result = "";
  do {
    const r = await call("read_chunk", { ...ref, offset });
    result += r.text;
    offset = r.nextOffset;
  } while (offset !== null);
  assert.equal(result, start.content + last.content);
  const edited = await call("edit_block", { ...ref, sha256, before: "😀", after: "hello" });
  await assert.rejects(call("edit_block", { ...ref, sha256, before: "hello", after: "bad" }));
  await call("copy_file", { ...ref, destination: "copy.txt" });
  await assert.rejects(call("move_file", { ...ref, destination: "copy.txt", sha256: edited.sha256 }));
  await call("move_file", { ...ref, destination: "new.txt", sha256: edited.sha256 });
  const { files } = await call("read_many", { files: ["copy.txt", "new.txt"] });
  assert.ok(files.every((f) => f.sha256 === edited.sha256 && f.truncated));
});
test("traversal, blocked credentials, symlinks and stale writes refused", async (t) => {
  const { dir, call } = await setup(t);
  await fs.symlink(os.tmpdir(), path.join(dir, "link"));
  for (const relativeFile of ["../x.txt", ".env", "link/a.md", ".ssh/x.txt", "/x.txt", "test.pdf"]) {
    await assert.rejects(
      call("write_chunk", {
        relativeFile,
        uploadId: "new",
        offset: 0,
        expected: "new",
        final: true,
        content: "ok",
      }),
    );
  }
  await fs.writeFile(path.join(dir, "private.txt"), "password=placeholder");
  const privateRead = await call("read_chunk", { relativeFile: "private.txt", offset: 0 });
  assert.equal(privateRead.redacted, true);
  assert.ok(!privateRead.text.includes("placeholder"));
  await assert.rejects(call("copy_file", { relativeFile: "private.txt", destination: "out.txt" }));
  await assert.rejects(call("mkdir", { directory: "../escape" }));
});
test("recursive search, paging, isolation and stop", async (t) => {
  const { dir, call } = await setup(t);
  await fs.mkdir(path.join(dir, "src"));
  await fs.writeFile(path.join(dir, "src", "file.txt"), "match\n".repeat(15));
  await fs.writeFile(path.join(dir, ".env"), "match");
  const r = await call("search_start", { directory: ".", mode: "content", query: "MATCH" });
  assert.equal(r.hits.length, 10);
  const more = { searchId: r.searchId, offset: r.nextOffset };
  assert.equal((await call("search_more", more)).hits.length, 5);
  await assert.rejects(call("search_more", more, "other"));
  assert.equal((await call("search_list")).searches.length, 1);
  await call("search_stop", { searchId: r.searchId });
  await assert.rejects(call("search_more", more));
});
test("PDF output reopens and never overwrites", async (t) => {
  const { call } = await setup(t);
  const relativeFile = "report.pdf",
    input = { relativeFile, text: "Mada Commander\n".repeat(60) };
  await call("pdf_create", input);
  assert.equal((await call("pdf_info", { relativeFile })).pages, 2);
  await assert.rejects(call("pdf_create", input));
});
test("managed persistent terminal needs local opt-in and isolates project sessions", async (t) => {
  const { call } = await setup(t);
  delete process.env.MADA_ENABLE_TERMINAL;
  await assert.rejects(call("terminal_start", { directory: "." }));
  process.env.MADA_ENABLE_TERMINAL = "1";
  t.after(() => {
    delete process.env.MADA_ENABLE_TERMINAL;
  });
  const { sessionId } = await call("terminal_start", { directory: "." });

  assert.equal((await call("process_list")).processes.length, 1);
  await assert.rejects(call("process_status", { sessionId }, "other"));
  await call("terminal_input", { sessionId, line: "x=hello" });
  await call("terminal_input", { sessionId, line: 'echo "$x"' });
  await call("terminal_close", { sessionId });
  for (let i = 0; i < 100 && (await call("process_status", { sessionId })).running; i++) await delay(10);
  const r = await call("terminal_read", { sessionId, cursor: 0 });
  assert.equal(r.running, false);
  assert.match(r.output, /hello/);
  const second = await call("terminal_start", { directory: "." });
  await call("process_stop", { sessionId: second.sessionId });
  for (let i = 0; i < 100 && (await call("process_status", { sessionId: second.sessionId })).running; i++)
    await delay(10);
  assert.equal((await call("process_status", { sessionId: second.sessionId })).running, false);
});
test("Postgres schema migration twice, 10,000 cap, reset, owner isolation, Pro and expiry", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const schema = await fs.readFile("schema.sql", "utf8");
  await db.exec(schema);
  await db.exec(schema);
  const sql = db.query.bind(db);
  await db.exec("INSERT INTO mada_public_users(id,google_sub,email) VALUES('u','g1','a'),('v','g2','b')");
  assert.equal((await usage("u", sql)).usage.remaining, 10000);
  for (let i = 0; i < 53; i++) assert.ok(await admit("u", "mada_click", sql));
  assert.equal((await usage("u", sql)).history.length, 50);
  await db.exec("UPDATE mada_monthly_usage SET calls=9999");
  const attempts = await Promise.all([admit("u", "mada_click", sql), admit("u", "mada_click", sql)]);
  assert.equal(attempts.filter(Boolean).length, 1);
  assert.ok(await admit("u", "mada_job_status", sql));
  assert.equal((await usage("u", sql)).usage.used, 10000);
  assert.equal((await usage("v", sql)).usage.used, 0);
  await db.exec("INSERT INTO mada_subscriptions(user_id,pro_until) VALUES('u',now()+interval '1 day')");
  assert.ok(await admit("u", "mada_click", sql));
  assert.equal((await usage("u", sql)).usage.remaining, null);
  await db.exec("UPDATE mada_subscriptions SET pro_until=now()-interval '1 day'");
  assert.equal(await admit("u", "mada_click", sql), false);
  await db.exec("UPDATE mada_monthly_usage SET period=period-interval '1 month'");
  assert.ok(await admit("u", "mada_click", sql));
  assert.equal((await usage("u", sql)).usage.used, 1);
  await db.exec("DELETE FROM mada_public_users WHERE id='u'");
  assert.equal((await sql("SELECT * FROM mada_monthly_usage")).rows.length, 0);
});
test("Pro only from a matching paid, active $10 monthly sandbox subscription", () => {
  const price = {
    id: "price_demo",
    unit_amount: 1000,
    currency: "usd",
    recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  };
  const item = { price, quantity: 1, current_period_end: Math.floor(Date.now() / 1000) + 3600 };
  const session = {
    livemode: false,
    mode: "subscription",
    status: "complete",
    client_reference_id: "u",
    payment_status: "paid",
    subscription: { livemode: false, status: "active", items: { data: [item] } },
  };
  assert.ok(paidUntil(session, "u", price.id));
  assert.equal(paidUntil(session, "v", price.id), null);
  assert.equal(paidUntil({ ...session, livemode: true }, "u", price.id), null);
  assert.equal(paidUntil({ ...session, payment_status: "unpaid" }, "u", price.id), null);
  price.unit_amount = 1;
  assert.equal(paidUntil(session, "u", price.id), null);
  assert.equal(testBilling(), false);
});
