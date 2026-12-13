import { query, withTransaction } from "./db.mjs";
import {papiSandboxConfig} from "./papi-client.mjs";

export const FREE = 10000;
const period = "date_trunc('month',now() AT TIME ZONE 'UTC')::date";
const active = () => papiSandboxConfig()
  ? "(EXISTS(SELECT 1 FROM mada_subscriptions WHERE user_id=$1 AND pro_until>now()) OR EXISTS(SELECT 1 FROM mada_papi_attempts WHERE user_id=$1 AND status='paid' AND entitlement_until>now()))"
  : "EXISTS(SELECT 1 FROM mada_subscriptions WHERE user_id=$1 AND pro_until>now())";
// This server-only allowlist grants monthly quota exemption, not tenant access or permissions.
const adminEmails = () => [...new Set((process.env.MADA_QUOTA_ADMIN_EMAILS || "")
  .split(",").map(email => email.trim().toLowerCase())
  .filter(email => /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)))];
const admin = param => `EXISTS(SELECT 1 FROM mada_public_users p
  WHERE p.id=$1 AND p.email_verified IS TRUE AND lower(p.email)=ANY(${param}::text[]))`;
const freeTools = new Set([
  "mada_usage",
  "mada_history",
  "mada_support",
  "mada_connection_help",
  "mada_job_status",
  "mada_process_stop",
  "mada_terminal_close",
  "mada_search_stop",
]);
export async function admit(user, name, sql = query) {
  if (freeTools.has(name)) return true;
  // The unique monthly row serializes concurrent calls across serverless instances.
  const r = await sql(
    `INSERT INTO mada_monthly_usage AS u(user_id,period,calls,recent)
    VALUES($1,${period},1,jsonb_build_array(jsonb_build_object('tool',$2::text,'at',now())))
    ON CONFLICT(user_id,period) DO UPDATE SET calls=u.calls+1,
      recent=(excluded.recent || u.recent) - 50
    WHERE u.calls<$3 OR ${active()} OR ${admin("$4")} RETURNING calls`,
    [user, name, FREE, adminEmails()],
  );
  return r.rows.length === 1;
}
export async function usage(user, sql = query) {
  const {
    rows: [r],
  } = await sql(
    `SELECT ${active()} AS pro, ${admin("$2")} AS admin, coalesce(u.calls,0) AS used,
    to_char(${period},'YYYY-MM') AS month,coalesce(u.recent,'[]'::jsonb) AS recent,
    (${period}+interval '1 month') AT TIME ZONE 'UTC' AS reset_at
    FROM (SELECT 1) singleton LEFT JOIN mada_monthly_usage u ON u.user_id=$1 AND u.period=${period}`,
    [user, adminEmails()],
  );
  const used = Number(r.used);
  const unlimited = r.admin || r.pro;
  return {
    usage: {
      plan: r.admin ? "Admin" : r.pro ? "Pro" : "Free",
      month: r.month,
      resetAt: new Date(r.reset_at).toISOString(),
      used,
      limit: unlimited ? null : FREE,
      remaining: unlimited ? null : Math.max(0, FREE - used),
      proMonthlyUsd: 10,
    },
    history: r.recent,
  };
}

// Test mode only. No live payment may be created by this preview.
export function testBilling() {
  return (
    process.env.VERCEL_ENV !== "production" &&
    process.env.MADA_BILLING_SANDBOX === "YES" &&
    /^sk_test_[a-zA-Z0-9]+$/.test(process.env.MADA_STRIPE_TEST_KEY || "") &&
    /^price_[a-zA-Z0-9]+$/.test(process.env.MADA_STRIPE_TEST_PRICE || "")
  );
}
async function stripe(route, body, idempotency) {
  if (!testBilling()) throw Error("Billing disabled");
  const response = await fetch("https://api.stripe.com/v1/" + route, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(6000),
    headers: {
      Authorization: "Bearer " + process.env.MADA_STRIPE_TEST_KEY,
      ...(idempotency ? { "Idempotency-Key": idempotency } : {}),
    },
    body: body ? new URLSearchParams(body) : undefined,
  });
  if (!response.ok) throw Error("Billing unavailable");
  const value = await response.json();
  if (value.livemode !== false) throw Error("Expected test mode");
  return value;
}
export function monthly(price, id) {
  return (
    price?.id === id &&
    price.currency === "usd" &&
    price.unit_amount === 1000 &&
    price.recurring?.interval === "month" &&
    price.recurring.interval_count === 1 &&
    price.recurring.usage_type === "licensed"
  );
}
export function paidUntil(checkout, user, priceId) {
  const sub = checkout.subscription,
    item = sub?.items?.data?.[0];
  if (
    checkout.livemode !== false ||
    checkout.client_reference_id !== user ||
    checkout.mode !== "subscription" ||
    checkout.status !== "complete" ||
    checkout.payment_status !== "paid" ||
    sub?.status !== "active" ||
    sub.livemode !== false ||
    sub.items?.data?.length !== 1 ||
    !item ||
    item.quantity !== 1 ||
    !monthly(item.price, priceId)
  )
    return null;
  const end = item.current_period_end ?? sub.current_period_end;
  return Number.isSafeInteger(end) && end * 1000 > Date.now() ? new Date(end * 1000) : null;
}
export async function billing(user, base, create = false) {
  if (!testBilling()) return {};
  const priceId = process.env.MADA_STRIPE_TEST_PRICE;
  return withTransaction(async (db) => {
    await db.query("INSERT INTO mada_subscriptions(user_id) VALUES($1) ON CONFLICT DO NOTHING", [user]);
    const {
      rows: [row],
    } = await db.query("SELECT * FROM mada_subscriptions WHERE user_id=$1 FOR UPDATE", [user]);
    if (row.checkout_id) {
      const session = await stripe(
        "checkout/sessions/" + encodeURIComponent(row.checkout_id) + "?expand[]=subscription",
      );
      if (session.client_reference_id !== user || session.id !== row.checkout_id)
        throw Error("Wrong checkout");
      const until = paidUntil(session, user, priceId);
      await db.query("UPDATE mada_subscriptions SET pro_until=$2,checked_at=now() WHERE user_id=$1", [
        user,
        until,
      ]);
      if (session.status === "open") return create ? { url: session.url } : {};
      if (session.status !== "expired" && session.subscription?.status !== "canceled") return {};
    }
    if (!create) return {};
    const price = await stripe("prices/" + priceId);
    if (!price.active || !monthly(price, priceId)) throw Error("Invalid price");
    const checkout = await stripe(
      "checkout/sessions",
      {
        mode: "subscription",
        client_reference_id: user,
        "line_items[0][price]": priceId,
        "line_items[0][quantity]": "1",
        success_url: base + "/?billing=return",
        cancel_url: base + "/?billing=cancel",
      },
      "mada-" + user + "-" + (row.checkout_id || "first"),
    );
    await db.query("UPDATE mada_subscriptions SET checkout_id=$2,checked_at=now() WHERE user_id=$1", [
      user,
      checkout.id,
    ]);
    return { url: checkout.url };
  });
}
