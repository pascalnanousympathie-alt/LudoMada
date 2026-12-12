# Mada Commander - publication readiness

**Status: NOT READY TO SUBMIT.** Updated December 12, 2026. Public server availability, release candidate validation, and OpenAI plugin review are separate gates.

## Fresh public observation

| Endpoint | Health | MCP tools/list | Agent manifest | Domain challenge |
| --- | --- | --- | --- | --- |
| mada-commander-public-mcp.vercel.app | HTTP 200, ready=true | HTTP 200, 190 distinct names | HTTP 200, v0.1.4 | HTTP 503 |
| mada-commander-public-mcp-auto.vercel.app | HTTP 503, ready=false | HTTP 200, 18 names | HTTP 404 | HTTP 503 |

Canonical deployment [dpl_HsKJbTw9a3ccqo6KZJ2fbfKuwY8P](https://vercel.com/nanou3/mada-commander-public-mcp/HsKJbTw9a3ccqo6KZJ2fbfKuwY8P) is READY, deployed source fd5be53358693c5482772552ab604cde3e70e971. Post-deployment smoke exited 0: health/database/schema/Google OAuth readiness true, exactly 190 unique tools and matching input schemas and annotation objects, MCP initialization HTTP 200, anonymous protected tool HTTP 401, canonical OAuth discovery HTTP 200 with S256 and CIMD, all four public pages HTTP 200, secondary alias still fail-closed. The downloaded v0.1.4 archive is 9,330,338 bytes; verified SHA-256 d5e953b4d168daf6ce87bb0816324153f28baf47aff0b6998fd664d07b7a1613. Runtime error/fatal count query over the available recent 30-minute window returned no groups. This is not proof of absence of all incidents, a real Google sign-in, or portal Scan Tools. The challenge route remains HTTP 503 with domainChallengeConfigured=false. No payment or credential changes were made. The production smoke did not validate the legal accuracy of the page content; the policy alignment candidate corrects stale descriptions without claiming final publisher approval.

## Verified development evidence

- PR #253 v0.1.1: [functional CI](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48980901226) and [security](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48980901429) passed.
- PR #254 v0.1.2: [functional CI](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48981989991) and [security](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48981990539) passed; crash fixture proved one local write and no blind replay.
- PR #255 v0.1.3: [functional CI](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48982861721) passed; [security](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48982862002) failed with five findings in the startup XML escaping chain.
- PR #256 v0.1.4 candidate ec3c4229b81abbb3d70f6c2538827655d37cde91: [security](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48983761622) passed without disabling Semgrep. [Functional and native package lifecycle CI](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48983761483) verifies real npm archive installation, upgrade and rollback on three native OS runners; passed on Linux, Windows and macOS. A subsequent Android Termux execution also passed using the exact corrected release-test blob, with fixture pairing unchanged. The previous attempt failed before installation because the baseline archive path was evaluated relative to the package directory; corrected at ec3c422. No native startup service is registered by the tests.

Prior isolated PostgreSQL 18.2 and CI PostgreSQL 16 tenant/OAuth/quota tests passed using fixture users and dedicated test databases. The 10 AI adapters use a deterministic local MCP fixture, not commercial live generation. Browser QA uses isolated local Chromium, not an existing desktop session. Explicit shell commands run on the paired device with its OS permissions; a project-relative directory is not an OS sandbox. The Free 10,000/month and USD 10/month Pro model uses test billing only; no live payment is activated.

## Remaining release gates

1. Native installation/update/rollback passed on four OS platforms. Actual startup/login/reboot verification and Windows ACL behavior remain unverified; do not overwrite existing services.
2. v0.1.4 rollout and HTTP/package smoke passed. The separate policy-content correction must be reviewed and tested before deploying; it does not change runtime or billing. Maintain the production canary and fail-closed secondary alias.
3. Real-account OAuth/PKCE/refresh/revocation and two-account live test isolation require approved test resources; do not use game/wallet data.
4. Verify actual provider mappings and authorized generation before claiming vendor capability. No paid calls by default. Live payments and provider costs require separate authorization.
5. Current OpenAI remote MCP submission requires authorizationUrl/tokenUrl even with discovery; the draft manifest now includes the observed endpoints. Source: https://developers.openai.com/plugins/deploy/submission.
6. Complete publisher identity and portal permissions, exact portal-issued domain challenge, current production tool scan and all per-tool/per-hint rationales. Never invent or log tokens. Source: https://developers.openai.com/plugins/deploy/app-review and https://developers.openai.com/plugins/deploy/submission-errors.
7. Run five positive and three negative review cases using an approved reviewer-accessible demo account, provide a real demo recording and verified publisher assets, and finish privacy/terms/support review (identity, contact, jurisdiction and retention). Submit only with explicit authorization. Approval and public publishing are separate.
8. Public-directory eligibility may require product-specific review because shell and other tools act on a paired local device with its OS permissions. Contact the OpenAI partner/support channel as appropriate; do not treat a reachable remote endpoint as an eligibility waiver. Private custom MCP connection requires actual registration and OAuth consent. No registered Mada Commander workspace connection was returned by the available workspace-connection discovery; the portal/browser reached an access challenge, not a verified denial of account eligibility.

The synchronized listing and manifest remain an unsubmitted draft. Structural validation does not constitute publication approval. Never commit credentials, pairing codes, OAuth tokens or private device paths.
