// Adapted from Académie Numérique functions/_shared/papi.js at fbc4f4c636b1e325186c299e53b2c95fbe7c4567.
// Separate Commander preview-only configuration; never reuse merchant credentials.
import {createHash} from "node:crypto";
const tokenHash=value=>typeof value==="string"?createHash("sha256").update(value).digest("hex"):"";
const API_ORIGIN = "https://app.papi.mg";
const MAX_RESPONSE_BYTES = 16 * 1024;
const MAX_CALLBACK_BYTES = 8 * 1024;
const PROVIDERS = new Set(["MVOLA", "ORANGE_MONEY", "AIRTEL_MONEY", "BRED"]);
const encoder = new TextEncoder();

async function readBoundedBytes(stream, maxBytes, declaredLength = null) {
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength) || !Number.isSafeInteger(Number(declaredLength))) {
      try { await stream?.cancel(); } catch { /* Reject malformed lengths. */ }
      throw new Error("papi_response_length_invalid");
    }
    if (Number(declaredLength) > maxBytes) {
      try { await stream?.cancel(); } catch { /* Reject oversized input. */ }
      throw new Error("papi_response_too_large");
    }
  }
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > maxBytes - total) {
        try { await reader.cancel(); } catch { /* Reject oversized input. */ }
        throw new Error("papi_response_too_large");
      }
      total += value.byteLength;
      chunks.push(value);
    }
  } catch (error) {
    if (String(error?.message || "").includes("papi_response_too_large")) throw error;
    throw new Error("papi_response_read_failed");
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readPapiCallbackBody(request) {
  const declared = request.headers.get("content-length");
  return readBoundedBytes(request.body, MAX_CALLBACK_BYTES, declared);
}

async function readJsonResponse(response) {
  const bytes = await readBoundedBytes(
    response.body,
    MAX_RESPONSE_BYTES,
    response.headers.get("content-length")
  );
  let value;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new Error("papi_response_invalid_json"); }
  if (!response.ok) throw new Error("papi_upstream_http_" + response.status);
  return value;
}

export function papiSandboxConfig(env=process.env) {
  const amount=Number(env.MADA_PAPI_SANDBOX_PRICE_MGA);
  if(env.VERCEL_ENV!=="preview" ||
    env.MADA_PAPI_SANDBOX_ONLY!=="true" ||
    env.MADA_PAPI_SANDBOX_DATABASE_CONFIRMED!=="YES" ||
    !Number.isSafeInteger(amount)||amount<300||amount>1000000000||
    typeof env.MADA_PAPI_SANDBOX_API_KEY!=="string"||env.MADA_PAPI_SANDBOX_API_KEY.trim().length<16||
    !/^pwhsec_[a-f0-9]{64}$/.test(env.MADA_PAPI_SANDBOX_SIGNING_SECRET||""))return null;
  try{
    const u=new URL(env.MADA_PUBLIC_BASE_URL);
    if(u.protocol!=="https:"||u.origin!==env.MADA_PAPI_SANDBOX_ORIGIN||
      u.username||u.password||u.port||u.pathname!=="/"||u.search||u.hash||
      !/^mada-commander-public-mcp-auto(?:-[a-z0-9]+-nanou3)?\.vercel\.app$/.test(u.hostname))return null;
    return {amountMGA:amount,currency:"MGA",origin:u.origin,providers:[...PROVIDERS]};
  }catch{return null;}
}
export function papiSandboxEnabled(env){return papiSandboxConfig(env)!==null;}

async function papiRequest(env, method, path, body, fetchImpl = fetch) {
  if (!papiSandboxEnabled(env)) throw new Error("papi_sandbox_not_configured");
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("..")) {
    throw new Error("papi_path_invalid");
  }
  const response = await fetchImpl(API_ORIGIN + "/engine/api" + path, {
    method,
    redirect: "error",
    headers: {
      "Accept": "application/json",
      "Token": env.MADA_PAPI_SANDBOX_API_KEY,
      ...(body === undefined ? {} : { "Content-Type": "application/json" })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10000)
  });
  return readJsonResponse(response);
}

function normalizePapiPublicBaseUrl(value,env){
 const config=papiSandboxConfig(env);
 if(!config||value!==config.origin)throw Error("papi_public_base_url_invalid");
 return config.origin;
}
export function approvedPapiCheckout(value){
 try{
  const u=new URL(value);
  return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&
    ["payment-form.papi.mg","pay.papi.mg","link.papi.mg"].includes(u.hostname);
 }catch{return false;}
}
export async function createPapiPaymentLink(env, {
  amount,
  reference,
  clientName,
  description,
  provider,
  publicBaseUrl
}, fetchImpl = fetch) {
  if (!Number.isSafeInteger(amount) || amount < 300 ||
      typeof reference !== "string" || !/^MC-[0-9a-f-]{36}$/i.test(reference) ||
      typeof clientName !== "string" || !clientName.trim() ||
      typeof description !== "string" || !description.trim() || description.length > 255 ||
      !PROVIDERS.has(provider)) {
    throw new Error("papi_checkout_fields_invalid");
  }
  const baseUrl = normalizePapiPublicBaseUrl(publicBaseUrl,env);
  // Do not set isTestMode=true here: Papi documents that flag as a test label
  // which can still move real money. A dedicated sandbox shop/API key is required.
  const payload = await papiRequest(env, "POST", "/payment-links", {
    amount,
    currency: "MGA",
    displayCurrency: "MGA",
    reference,
    clientName: clientName.trim().slice(0, 100),
    description,
    notificationUrl: `${baseUrl}/api/webhooks/papi`,
    successUrl: `${baseUrl}/?payment=papi-success`,
    failureUrl: `${baseUrl}/?payment=papi-failure`,
    validDuration: 1,
    provider
  }, fetchImpl);
  const data = payload?.data;
  if (!data || data.paymentReference !== reference ||
      typeof data.paymentLink !== "string" ||
      typeof data.notificationToken !== "string" || data.notificationToken.length<16 || data.notificationToken.length>128 ||
      Number(data.amount) !== amount || data.currency !== "MGA") {
    throw new Error("papi_create_response_invalid");
  }
  let url;
  try { url = new URL(data.paymentLink); } catch { throw new Error("papi_payment_url_invalid"); }
  if (url.protocol !== "https:" || url.username || url.password ||
      url.port || !["payment-form.papi.mg", "pay.papi.mg", "link.papi.mg"].includes(url.hostname) ||
      url.search || url.hash) {
    throw new Error("papi_payment_url_invalid");
  }
  return data;
}

export async function readPapiPaymentLink(env, merchantReference, fetchImpl = fetch) {
  if (typeof merchantReference !== "string" || !/^MC-[0-9a-f-]{36}$/i.test(merchantReference)) {
    throw new Error("papi_reference_invalid");
  }
  const payload = await papiRequest(
    env,
    "GET",
    "/payment-links/" + encodeURIComponent(merchantReference),
    undefined,
    fetchImpl
  );
  const data = payload?.data;
  if (!data || data.merchantPaymentReference !== merchantReference ||
      !Number.isSafeInteger(Number(data.amount)) ||
      data.currency !== "MGA" ||
      typeof data.isTestMode !== "boolean") {
    throw new Error("papi_status_response_invalid");
  }
  return data;
}

export function verifyPapiSignature(rawBody, signatureHeader, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!(rawBody instanceof Uint8Array) ||
      typeof signatureHeader !== "string" ||
      typeof secret !== "string" ||
      !/^pwhsec_[a-f0-9]{64}$/.test(secret)) return false;
  const match = /^t=(\d{10}),v1=([a-f0-9]{64})$/.exec(signatureHeader.trim());
  if (!match) return false;
  const timestamp = Number(match[1]);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > 300) return false;
  const supplied = new Uint8Array(32);
  for (let index = 0; index < supplied.length; index++) {
    supplied[index] = Number.parseInt(match[2].slice(index * 2, index * 2 + 2), 16);
  }
  return crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  ).then(async key => {
    const timestampBytes = encoder.encode(match[1] + ".");
    const message = new Uint8Array(timestampBytes.length + rawBody.length);
    message.set(timestampBytes, 0);
    message.set(rawBody, timestampBytes.length);
    const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
    if (expected.length !== supplied.length) return false;
    let mismatch = 0;
    for (let index = 0; index < expected.length; index++) mismatch |= expected[index] ^ supplied[index];
    return mismatch === 0;
  }).catch(() => false);
}

export function validatePapiSandboxStatus(data, attempt) {
  if (!data || !attempt ||
      data.isTestMode !== true ||
      data.merchantPaymentReference !== attempt.merchant_reference ||
      tokenHash(data.notificationToken) !== attempt.notification_token_hash ||
      Number(data.amount) !== Number(attempt.amount_mga) ||
      data.currency !== "MGA" ||
      !["ACTIVE", "PAID", "EXPIRED", "DISABLED"].includes(data.linkStatus) ||
      ![null, "PENDING", "SUCCESS", "FAILED"].includes(data.paymentStatus)) {
    return false;
  }
  if (attempt.provider && data.paymentMethod && data.paymentMethod !== attempt.provider) return false;
  if (data.linkStatus === "PAID" && data.paymentStatus !== "SUCCESS") return false;
  if (data.paymentStatus === "SUCCESS" && data.linkStatus !== "PAID") return false;
  return true;
}

export const PAPI_PROVIDERS = Object.freeze([...PROVIDERS]);
