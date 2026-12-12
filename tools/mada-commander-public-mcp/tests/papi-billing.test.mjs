import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {createHmac} from "node:crypto";
import {PGlite} from "@electric-sql/pglite";
import {papiSandboxConfig,approvedPapiCheckout} from "../lib/papi-client.mjs";
import {createPapiBilling} from "../lib/papi-billing.mjs";

const origin="https://mada-commander-public-mcp-auto.vercel.app";
const env={VERCEL_ENV:"preview",MADA_PUBLIC_BASE_URL:origin,MADA_PAPI_SANDBOX_ORIGIN:origin,MADA_PAPI_SANDBOX_ONLY:"true",MADA_PAPI_SANDBOX_DATABASE_CONFIRMED:"YES",MADA_PAPI_SANDBOX_PRICE_MGA:"1000",MADA_PAPI_SANDBOX_API_KEY:"fixture-only-not-a-real-key",MADA_PAPI_SANDBOX_SIGNING_SECRET:"pwhsec_"+"1".repeat(64)};
test("Papi cannot enable in production or without dedicated approved sandbox configuration",()=>{
 assert.equal(papiSandboxConfig(env).amountMGA,1000);
 for(const patch of [{VERCEL_ENV:"production"},{MADA_PAPI_SANDBOX_DATABASE_CONFIRMED:"NO"},{MADA_PAPI_SANDBOX_PRICE_MGA:"0"},{MADA_PUBLIC_BASE_URL:"https://mada-commander-public-mcp.vercel.app",MADA_PAPI_SANDBOX_ORIGIN:"https://mada-commander-public-mcp.vercel.app"},{MADA_PAPI_SANDBOX_API_KEY:""},{MADA_PAPI_SANDBOX_SIGNING_SECRET:"invalid"}])assert.equal(papiSandboxConfig({...env,...patch}),null);
 for(const url of ["http://pay.papi.mg/a","https://pay.papi.mg.evil.invalid/a","https://user@pay.papi.mg/a","https://pay.papi.mg:444/a","https://pay.papi.mg/a?token=x"])assert.equal(approvedPapiCheckout(url),false);
});
test("Papi sandbox persists owner-scoped checkout, validates read-back and signed callback, and never credits a replay or wrong payment",async()=>{
 const db=new PGlite();try{
  await db.exec(await fs.readFile(new URL("../schema.sql",import.meta.url),"utf8"));
  await db.exec(await fs.readFile(new URL("../schema.sql",import.meta.url),"utf8"));
  for(const id of ["one","two","three"])await db.query("INSERT INTO mada_public_users(id,google_sub,email) VALUES($1,$1,'fixture@example.invalid')",[id]);
  let calls=0,providerState=null,live=false,callbackRef=null;
  const fetchImpl=async(url,req)=>{
   assert.ok(url.startsWith("https://app.papi.mg/engine/api/payment-links"));
   assert.equal(req.redirect,"error");
   if(req.method==="POST"){
    calls++;const p=JSON.parse(req.body);assert.equal(p.amount,1000);assert.equal(p.currency,"MGA");assert.equal(p.notificationUrl,origin+"/api/webhooks/papi");assert.equal(p.isTestMode,undefined);
    providerState={merchantPaymentReference:p.reference,amount:1000,currency:"MGA",isTestMode:!live,linkStatus:"ACTIVE",paymentStatus:null,paymentMethod:p.provider,notificationToken:"fixture-notification-token",paymentLink:"https://pay.papi.mg/fixture",linkExpirationDateTime:Date.now()+3600000};
    return Response.json({data:{paymentReference:p.reference,amount:1000,currency:"MGA",notificationToken:providerState.notificationToken,paymentLink:providerState.paymentLink}});
   }
   assert.ok(url.endsWith(encodeURIComponent(providerState.merchantPaymentReference)));
   return Response.json({data:providerState});
  };
  const svc=createPapiBilling({env,sql:(s,a)=>db.query(s,a),transaction:f=>db.transaction(f),fetchImpl});
  const first=await svc.billing("one","checkout","MVOLA");assert.equal(first.status,"pending");assert.equal(first.url,"https://pay.papi.mg/fixture");
  assert.equal((await svc.billing("one","checkout","MVOLA")).url,first.url);assert.equal(calls,1);
  await assert.rejects(()=>svc.billing("one","checkout","ORANGE_MONEY"),/Resume/);
  assert.equal((await svc.billing("two","refresh")).status,"none");
  const stored=(await db.query("SELECT * FROM mada_papi_attempts WHERE user_id='one'")).rows[0];assert.notEqual(stored.notification_token_hash,providerState.notificationToken);
  providerState={...providerState,linkStatus:"PAID",paymentStatus:"SUCCESS",papiPaymentReference:"fixture-payment-1"};
  assert.equal((await svc.billing("one","refresh")).status,"confirming");
  const payload={merchantPaymentReference:stored.merchant_reference,notificationToken:providerState.notificationToken,paymentReference:providerState.papiPaymentReference,paymentMethod:"MVOLA",paymentStatus:"SUCCESS",currency:"MGA",amount:1000,fee:10};
  const encode=p=>Buffer.from(JSON.stringify(p));
  const sig=raw=>{const ts=Math.floor(Date.now()/1000);return "t="+ts+",v1="+createHmac("sha256",env.MADA_PAPI_SANDBOX_SIGNING_SECRET).update(String(ts)+".").update(raw).digest("hex");};
  const raw=encode(payload);
  await assert.rejects(()=>svc.webhook(raw,"bad"),/Invalid signature/);
  const wrong=encode({...payload,amount:1001});await assert.rejects(()=>svc.webhook(wrong,sig(wrong)),/Payment mismatch/);
  providerState.isTestMode=false;await assert.rejects(()=>svc.webhook(raw,sig(raw)),/Papi status mismatch/);
  providerState.isTestMode=true;
  const ok=await svc.webhook(raw,sig(raw));assert.equal(ok.status,"paid");assert.equal(ok.duplicate,false);
  const until=(await db.query("SELECT entitlement_until FROM mada_papi_attempts WHERE user_id='one'")).rows[0].entitlement_until;
  assert.ok(new Date(until).getTime()>Date.now());
  assert.equal((await svc.webhook(raw,sig(raw))).duplicate,true);
  assert.equal(String((await db.query("SELECT entitlement_until FROM mada_papi_attempts WHERE user_id='one'")).rows[0].entitlement_until),String(until));
  assert.equal((await svc.billing("one","checkout","MVOLA")).status,"paid");assert.equal(calls,1);
  assert.equal((await db.query("SELECT * FROM mada_subscriptions")).rows.length,0);
  live=true;await assert.rejects(()=>svc.billing("three","checkout","MVOLA"),/could not be verified/);
  assert.equal((await svc.billing("three","checkout","MVOLA")).status,"blocked");assert.equal(calls,2);
  assert.equal((await db.query("SELECT * FROM mada_papi_attempts WHERE status='paid'")).rows.length,1);
 }finally{await db.close();}
});
