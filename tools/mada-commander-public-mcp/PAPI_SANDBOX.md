# Mada Commander payment integration (sandbox only)
Reference: Académie Numérique PR #114, merged; provider contract at commit fbc4f4c636b1e325186c299e53b2c95fbe7c4567.
The Commander integration uses Papi hosted links, fixed server-side MGA amount,
persistent unique merchant reference, exact provider read-back and timestamped HMAC
verification on raw webhook bytes. It stores only a hash of the notification token.
A successful signed and independently read-back sandbox payment grants a separate
one-month sandbox entitlement; production ignores this table. Papi is a prepaid
test pass, not an automatically recurring USD subscription. The commercial USD 10
price remains a design; no MGA conversion or recurring contract was invented.

The following are separate, operator-owned preview configuration requirements:
- VERCEL_ENV=preview (provided by platform)
- MADA_PUBLIC_BASE_URL and MADA_PAPI_SANDBOX_ORIGIN: the exact dedicated Commander preview HTTPS origin
- MADA_PAPI_SANDBOX_ONLY=true
- MADA_PAPI_SANDBOX_DATABASE_CONFIRMED=YES (only after checking a dedicated isolated test database)
- MADA_PAPI_SANDBOX_PRICE_MGA: approved fixed integer amount for the test pass
- MADA_PAPI_SANDBOX_API_KEY and MADA_PAPI_SANDBOX_SIGNING_SECRET: dedicated Papi sandbox merchant credentials; never copy Academy credentials or put values in Git/chat

Apply schema only to an approved sandbox database. The production environment never
enables this provider. The adapter deliberately does not send isTestMode=true as a
substitute for a dedicated sandbox merchant. Payment links are exposed only after
provider read-back confirms isTestMode=true, matching amount, reference and token.
Ambiguous link creation is blocked for reconciliation rather than blindly retried.
A parsed JSON webhook cannot substitute for the signed raw bytes. Verify actual raw
request delivery and provider callback behavior on the deployed preview, including
delayed callbacks and failure/refund/chargeback behavior, before extending to live
billing. No live charging, wallet transfer, recurring charge, refund or payout is
implemented or authorized. No automatic renewal is promised.
