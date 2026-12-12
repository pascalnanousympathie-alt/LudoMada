import {randomUUID,createHash} from "node:crypto";
import {query,withTransaction} from "./db.mjs";
import {papiSandboxConfig,createPapiPaymentLink,readPapiPaymentLink,validatePapiSandboxStatus,verifyPapiSignature,approvedPapiCheckout,PAPI_PROVIDERS} from "./papi-client.mjs";
const hash=value=>createHash("sha256").update(value).digest("hex");
const refPattern=/^MC-[0-9a-f-]{36}$/i;
const txPattern=/^[A-Za-z0-9._:-]{8,128}$/;
const statusError=(statusCode,message)=>Object.assign(Error(message),{statusCode});
const expiry=row=>new Date(row.expires_at).getTime();
const owned=row=>({status:row.status,provider:row.provider,amountMGA:Number(row.amount_mga),currency:"MGA",test:true});
export function createPapiBilling({env=process.env,sql=query,transaction=withTransaction,fetchImpl=fetch}={}){
 function config(){const c=papiSandboxConfig(env);if(!c)throw statusError(503,"Papi sandbox disabled");return c;}
 async function read(row){
  const d=await readPapiPaymentLink(env,row.merchant_reference,fetchImpl);
  if(!validatePapiSandboxStatus(d,row))throw statusError(409,"Papi status mismatch");
  return d;
 }
 async function block(ref){await sql("UPDATE mada_papi_attempts SET status='blocked',updated_at=now() WHERE merchant_reference=$1 AND status='creating'",[ref]);}
 async function billing(user,action,provider){
  const c=config();
  if(!["checkout","refresh"].includes(action)||action==="checkout"&&!PAPI_PROVIDERS.includes(provider))throw statusError(400,"Invalid action");
  const selected=await transaction(async db=>{
   const u=await db.query("SELECT id FROM mada_public_users WHERE id=$1 FOR UPDATE",[user]);
   if(!u.rows.length)throw statusError(401,"Unknown account");
   const active=await db.query("SELECT * FROM mada_papi_attempts WHERE user_id=$1 AND status='paid' AND entitlement_until>now() ORDER BY entitlement_until DESC LIMIT 1",[user]);
   if(active.rows.length)return {row:active.rows[0],created:false};
   const existing=await db.query("SELECT * FROM mada_papi_attempts WHERE user_id=$1 AND status IN ('creating','pending','blocked') LIMIT 1",[user]);
   if(existing.rows.length)return {row:existing.rows[0],created:false};
   if(action==="refresh")return null;
   const reference="MC-"+randomUUID();
   const r=await db.query("INSERT INTO mada_papi_attempts(merchant_reference,user_id,provider,amount_mga,status) VALUES($1,$2,$3,$4,'creating') RETURNING *",[reference,user,provider,c.amountMGA]);
   return {row:r.rows[0],created:true};
  });
  if(!selected)return {status:"none",test:true};
  const {row,created}=selected;
  if(!created){
   if(row.status!=="pending")return owned(row);
   if(action==="checkout"&&row.provider!==provider)throw statusError(409,"Resume your existing payment method");
   const d=await read(row);
   if(d.linkStatus==="PAID"&&d.paymentStatus==="SUCCESS")return {...owned(row),status:"confirming"};
   if(["EXPIRED","DISABLED"].includes(d.linkStatus)&&[null,"FAILED"].includes(d.paymentStatus)){
    await sql("UPDATE mada_papi_attempts SET status='expired',updated_at=now() WHERE merchant_reference=$1 AND status='pending'",[row.merchant_reference]);
    return {...owned(row),status:"expired"};
   }
   if(d.linkStatus!=="ACTIVE"||expiry(row)<=Date.now()||d.paymentLink!==row.checkout_url||!approvedPapiCheckout(row.checkout_url))return {...owned(row),status:"confirming"};
   return {...owned(row),...(action==="checkout"?{url:row.checkout_url}:{})};
  }
  // Persist reference before POST. Ambiguous failures remain blocked, not retried
  // with a new payment reference. No provider calls occur while a DB lock is held.
  try{
   const createdLink=await createPapiPaymentLink(env,{amount:c.amountMGA,reference:row.merchant_reference,clientName:"Mada Commander customer",description:"Mada Commander one-month sandbox pass",provider,publicBaseUrl:c.origin},fetchImpl);
   const candidate={...row,notification_token_hash:hash(createdLink.notificationToken)};
   const data=await read(candidate);
   const expires=Number(data.linkExpirationDateTime);
   if(data.linkStatus!=="ACTIVE"||data.paymentLink!==createdLink.paymentLink||!approvedPapiCheckout(createdLink.paymentLink)||!Number.isSafeInteger(expires)||expires<=Date.now())throw statusError(409,"Unverified sandbox link");
   const saved=await sql("UPDATE mada_papi_attempts SET status='pending',notification_token_hash=$2,checkout_url=$3,expires_at=$4,updated_at=now() WHERE merchant_reference=$1 AND status='creating' RETURNING *",[row.merchant_reference,candidate.notification_token_hash,createdLink.paymentLink,new Date(expires)]);
   if(saved.rows.length!==1)throw Error("Payment state changed");
   return {...owned(saved.rows[0]),url:saved.rows[0].checkout_url};
  }catch{await block(row.merchant_reference);throw statusError(503,"Sandbox checkout could not be verified");}
 }
 async function webhook(raw,signature){
  config();
  if(!(raw instanceof Uint8Array)||raw.byteLength>8192||!await verifyPapiSignature(raw,signature,env.MADA_PAPI_SANDBOX_SIGNING_SECRET))throw statusError(401,"Invalid signature");
  let p;try{p=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));}catch{throw statusError(400,"Invalid JSON");}
  if(!p||typeof p!=="object"||Array.isArray(p)||typeof p.merchantPaymentReference!=="string"||!refPattern.test(p.merchantPaymentReference)||
    typeof p.notificationToken!=="string"||p.notificationToken.length<16||p.notificationToken.length>128||
    typeof p.paymentReference!=="string"||!txPattern.test(p.paymentReference)||!PAPI_PROVIDERS.includes(p.paymentMethod)||
    !["PENDING","FAILED","SUCCESS"].includes(p.paymentStatus)||p.currency!=="MGA"||!Number.isSafeInteger(p.amount)||p.amount<300||
    !Number.isSafeInteger(p.fee)||p.fee<0||p.fee>p.amount)throw statusError(422,"Invalid payment fields");
  const result=await sql("SELECT * FROM mada_papi_attempts WHERE merchant_reference=$1 AND notification_token_hash=$2",[p.merchantPaymentReference,hash(p.notificationToken)]);
  const row=result.rows[0];
  if(!row)throw statusError(404,"Unknown payment");
  if(Number(row.amount_mga)!==p.amount||row.provider!==p.paymentMethod)throw statusError(409,"Payment mismatch");
  if(row.status==="paid"){
   if(row.provider_reference!==p.paymentReference||p.paymentStatus!=="SUCCESS")throw statusError(409,"Payment already settled");
   return {received:true,status:"paid",test:true,duplicate:true};
  }
  if(row.status!=="pending")throw statusError(409,"Payment cannot be settled");
  const d=await read(row);
  if(d.papiPaymentReference!==p.paymentReference||d.paymentStatus!==p.paymentStatus||d.paymentMethod!==p.paymentMethod)throw statusError(409,"Signed event differs from provider read-back");
  if(p.paymentStatus!=="SUCCESS")return {received:true,status:"pending",test:true};
  // Sandbox only. Reject late/ambiguous settlements for operator reconciliation.
  if(d.linkStatus!=="PAID"||!Number.isFinite(expiry(row))||Date.now()>expiry(row))throw statusError(409,"Payment requires reconciliation");
  const settled=await transaction(async db=>{
   await db.query("SELECT id FROM mada_public_users WHERE id=$1 FOR UPDATE",[row.user_id]);
   const r=await db.query("SELECT status,provider_reference FROM mada_papi_attempts WHERE merchant_reference=$1 FOR UPDATE",[row.merchant_reference]);
   if(r.rows[0]?.status==="paid"&&r.rows[0].provider_reference===p.paymentReference)return {duplicate:true};
   const changed=await db.query("UPDATE mada_papi_attempts SET status='paid',provider_reference=$2,entitlement_until=now()+interval '1 month',updated_at=now() WHERE merchant_reference=$1 AND status='pending' RETURNING merchant_reference",[row.merchant_reference,p.paymentReference]);
   if(changed.rows.length!==1)throw statusError(409,"Payment state changed");
   return {duplicate:false};
  });
  return {received:true,status:"paid",test:true,...settled};
 }
 return {billing,webhook};
}
export async function readPapiRawBody(req){
 const declared=req.headers["content-length"];
 if(declared!==undefined&&(!/^\d+$/.test(String(declared))||Number(declared)>8192))throw statusError(413,"Payload too large");
 // Do not reserialize a parsed JSON object; its bytes are not signature evidence.
 const parts=[];let size=0;
 for await(const chunk of req){
  const b=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
  size+=b.length;if(size>8192)throw statusError(413,"Payload too large");
  parts.push(b);
 }
 return Buffer.concat(parts);
}
