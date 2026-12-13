import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import { hashToken } from "../lib/security.mjs";
import { runExtra } from "../lib/workspace.mjs";

test("OAuth MCP → tenant queue → agent → result, quota and isolation", async (t) => {
  const db = new PGlite();
  await db.exec(await fs.readFile("schema.sql", "utf8"));
  const query = async (sql, args) => {
    const r = await db.query(sql, args);
    return { ...r, rowCount: r.rows.length || r.affectedRows };
  };
  t.mock.method(Pool.prototype, "query", query);
  t.mock.method(Pool.prototype, "connect", async () => ({ query, release() {} }));
  // This PGlite + mocked provider fixture must not inherit production build
  // identity or billing gates. Keep real runtime guards unchanged.
  const overrides={NODE_ENV:"test",VERCEL_ENV:"preview",MADA_COMMANDER_DATABASE_URL:"postgres://unused.invalid/test",MADA_PAPI_SANDBOX_ONLY:"false",MADA_QUOTA_ADMIN_EMAILS:""};
  const keys=[...Object.keys(overrides),"MADA_PUBLIC_BASE_URL","MADA_BILLING_SANDBOX","MADA_STRIPE_TEST_PRICE","MADA_STRIPE_TEST_KEY"];
  const previous=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  Object.assign(process.env,overrides);
  t.after(()=>{
    for(const k of keys){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}
  });
  const { handleRequest } = await import("../api/router.mjs");
  const server = createServer(handleRequest);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(async () => {
    server.close();
    await db.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  process.env.MADA_PUBLIC_BASE_URL = base;
  const agentId = randomUUID(),
    agent = randomUUID(),
    one = randomUUID(),
    two = randomUUID();
  for (const user of [one, two]) {
    await query("INSERT INTO mada_public_users(id,google_sub,email) VALUES ($1,$1,'test')", [user]);
    await query(
      "INSERT INTO mada_oauth_access_tokens(token_hash,user_id,client_id,scope,resource,expires_at) VALUES($1,$2,'client',ARRAY['mada:workspace'],$3,now()+interval '1 hour')",
      [hashToken(user), user, base],
    );
  }
  await query("INSERT INTO mada_public_agents(id,user_id,name,token_hash) VALUES($1,$2,'agent',$3)", [
    agentId,
    one,
    hashToken(agent),
  ]);
  await query("INSERT INTO mada_public_projects(agent_id,project_id,label) VALUES($1,'demo','Test')", [
    agentId,
  ]);
  const send = async (route, body, auth = agent) => {
    const r = await fetch(base + route, {
      method: "POST",
      headers: { Authorization: "Bearer " + auth, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return r.json();
  };
  const tool = async (name, args = {}, auth = one) =>
    (
      await send(
        "/mcp",
        { method: "tools/call", jsonrpc: "2.0", id: 1, params: { name, arguments: args } },
        auth,
      )
    ).result;
  const input = { projectId: "demo", agentId, relativeFile: "README.md", offset: 0 };
  assert.equal((await tool("mada_read_chunk", input, two)).isError, true);
  const queued = await tool("mada_read_chunk", input);
  assert.equal(queued.isError, false, JSON.stringify(queued));
  const { job } = await send("/api/agent/poll", {});
  assert.equal(job.jobId, queued.structuredContent.jobId);
  const data = await runExtra({ projectId: "demo", path: process.cwd() }, job.request);
  assert.equal(data.nextOffset, 4096);
  const payload = { jobId: job.jobId, status: "succeeded", result: { operation: "read_chunk", data } };
  const waiting=await send("/api/agent/poll",{recoveryProtocol:1});
  assert.equal(waiting.recoveryRequired,true);assert.equal(waiting.jobId,job.jobId);assert.equal(waiting.job,null);
  assert.equal((await send("/api/agent/complete",{jobId:job.jobId,status:"failed",recoveryProbe:true})).status,"running");
  assert.equal((await send("/api/agent/complete", payload)).ok, true);
  const replay=await send("/api/agent/complete",payload);
  assert.equal(replay.ok,true);assert.equal(replay.alreadySettled,true);
  const recovery=await send("/api/agent/complete",{jobId:job.jobId,status:"failed",recovery:true});
  assert.equal(recovery.status,"succeeded");assert.equal(recovery.alreadySettled,true);
  assert.notEqual((await send("/api/agent/complete",{jobId:job.jobId,status:"failed"})).ok,true);
  const selector = { jobId: job.jobId };
  assert.equal((await tool("mada_job_status", selector, two)).isError, true);
  const result = await tool("mada_job_status", selector);
  assert.equal(result.structuredContent.result.data.text, data.text);
  assert.equal((await tool("mada_usage")).structuredContent.usage.used, 1);
  const otherAgent=randomUUID(),otherToken=randomUUID();
  await query("INSERT INTO mada_public_agents(id,user_id,name,token_hash) VALUES($1,$2,'other',$3)",[otherAgent,two,hashToken(otherToken)]);
  assert.notEqual((await send("/api/agent/complete",{jobId:job.jobId,status:"failed",recovery:true},otherToken)).ok,true);
  const second=await tool("mada_read_chunk",input);
  assert.equal(second.isError,false);
  const orphan=(await send("/api/agent/poll",{recoveryProtocol:1})).job;
  assert.equal(orphan.jobId,second.structuredContent.jobId);
  assert.equal((await send("/api/agent/poll",{recoveryProtocol:1})).recoveryRequired,true);
  assert.equal((await send("/api/agent/complete",{jobId:orphan.jobId,status:"failed",recovery:true})).ok,true);
  const uncertain=(await query("SELECT status,error_summary FROM mada_public_jobs WHERE id=$1",[orphan.jobId])).rows[0];
  assert.equal(uncertain.status,"failed");assert.match(uncertain.error_summary,/Outcome uncertain/);
  assert.equal((await send("/api/agent/poll",{recoveryProtocol:1})).job,null);
  await query("UPDATE mada_monthly_usage SET calls=10000 WHERE user_id=$1", [one]);
  assert.match((await tool("mada_read_chunk", input)).content[0].text, /quota/);
  assert.equal((await tool("mada_history")).structuredContent.history[0].tool, "mada_read_chunk");
  assert.equal((await send("/api/agent/poll", {})).job, null);
  assert.equal((await fetch(base + "/api/plan")).status, 401);
  const { billing, testBilling } = await import("../lib/plans.mjs");
  const price = {
    id: "price_test",
    unit_amount: 1000,
    active: true,
    currency: "usd",
    livemode: false,
    recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  };
  const session = {
    id: "cs_test_fake",
    livemode: false,
    client_reference_id: one,
    status: "open",
    url: "https://checkout.stripe.com/test",
    mode: "subscription",
  };
  const oldFetch = globalThis.fetch;
  let created = 0;
  t.mock.method(globalThis, "fetch", async (url, request) => {
    if (url.startsWith(base)) return oldFetch(url, request);
    assert.ok(url.startsWith("https://api.stripe.com/v1/"));
    if (request.method === "POST") {
      assert.equal(request.body.get("client_reference_id"), one);
      assert.equal(request.body.get("line_items[0][price]"), price.id);
      created++;
    }
    return Response.json(url.includes("/prices/") ? price : session);
  });
  process.env.MADA_BILLING_SANDBOX = "YES";
  process.env.MADA_STRIPE_TEST_PRICE = price.id;
  process.env.MADA_STRIPE_TEST_KEY = ["sk", "test", "fixture"].join("_");
  process.env.VERCEL_ENV="production";
  assert.equal(testBilling(),false);
  assert.deepEqual(await billing(one,base,true),{});
  assert.equal(created,0);
  process.env.VERCEL_ENV="preview";
  assert.equal((await billing(one, base, true)).url, session.url);
  assert.equal((await billing(one, base, true)).url, session.url);
  assert.equal(created, 1);
  session.status = "complete";
  session.payment_status = "paid";
  session.subscription = {
    status: "active",
    livemode: false,
    items: { data: [{ price, quantity: 1, current_period_end: Math.floor(Date.now() / 1000) + 3600 }] },
  };
  await billing(one, base);
  assert.equal((await tool("mada_usage")).structuredContent.usage.plan, "Pro");
  assert.equal((await tool("mada_usage", {}, two)).structuredContent.usage.plan, "Free");
  session.subscription.status = "canceled";
  await billing(one, base);
  assert.equal((await tool("mada_usage")).structuredContent.usage.plan, "Free");
  const { admit, usage } = await import("../lib/plans.mjs");
  process.env.MADA_QUOTA_ADMIN_EMAILS = " Admin@Example.COM , second@example.com,third@example.com ";
  await query("UPDATE mada_public_users SET email='admin@example.com',email_verified=true WHERE id=$1",[one]);
  await query("UPDATE mada_public_users SET email='second@example.com',email_verified=false WHERE id=$1",[two]);
  await query("UPDATE mada_monthly_usage SET calls=10000 WHERE user_id=$1",[one]);
  await query("INSERT INTO mada_monthly_usage(user_id,period,calls) VALUES($1,date_trunc('month',now() AT TIME ZONE 'UTC')::date,10000) ON CONFLICT(user_id,period) DO UPDATE SET calls=10000",[two]);
  const a = (await tool("mada_usage")).structuredContent.usage;
  assert.equal(a.plan,"Admin");
  assert.equal(a.limit,null);
  assert.equal(a.remaining,null);
  assert.equal(await admit(one,"mada_read_chunk"),true);
  assert.equal((await usage(one)).usage.used,10001);
  assert.equal((await usage(two)).usage.plan,"Free");
  assert.equal(await admit(two,"mada_read_chunk"),false);
  await query("UPDATE mada_public_users SET email_verified=true WHERE id=$1",[two]);
  assert.equal((await usage(two)).usage.plan,"Admin");
  assert.equal(await admit(two,"mada_read_chunk"),true);
  await query("UPDATE mada_public_users SET email='third@example.com' WHERE id=$1",[two]);
  assert.equal((await usage(two)).usage.plan,"Admin");
  await query("UPDATE mada_public_users SET email='third@example.com.evil.invalid' WHERE id=$1",[two]);
  assert.equal((await usage(two)).usage.plan,"Free");
  assert.equal(await admit(two,"mada_read_chunk"),false);
  process.env.MADA_QUOTA_ADMIN_EMAILS="";
  assert.equal((await usage(one)).usage.plan,"Free");
  assert.equal(await admit(one,"mada_read_chunk"),false);
});
