# Mada Commander - publication readiness

**Status: NOT READY TO SUBMIT.** Updated December 12, 2026. Public server availability, release candidate validation, and OpenAI plugin review are separate gates.

## Fresh public observation

| Endpoint | Health | MCP tools/list | Agent manifest | Domain challenge |
| --- | --- | --- | --- | --- |
| mada-commander-public-mcp.vercel.app | HTTP 200, ready=true | HTTP 200, 190 distinct names | HTTP 200, v0.1.1 | HTTP 503 |
| mada-commander-public-mcp-auto.vercel.app | HTTP 503, ready=false | HTTP 200, 18 names | HTTP 404 | HTTP 503 |

Canonical deployment dpl_GWr35UwHuwMEE8XMGh87AFLdQAah is READY, source 76873cb605fbc48fa12ae7b078075b11b8bfedfc. Comparison against the v0.1.4 candidate source found exactly 190 unique names, zero missing names and zero differences in readOnlyHint/openWorldHint/destructiveHint. This is not a full portal review scan. Anonymous mada_agent_status returned HTTP 401. OAuth discovery returned HTTP 200 with canonical issuer, /oauth/authorize, /oauth/token, S256 PKCE and CIMD support. Primary health reported database/schema/Google OAuth configured; no real sign-in was performed. The auto alias remains intentionally fail-closed. No production or secret settings changed during these read-only observations.

## Verified development evidence

- PR #253 v0.1.1: [functional CI](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48980901226) and [security](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48980901429) passed.
- PR #254 v0.1.2: [functional CI](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48981989991) and [security](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48981990539) passed; crash fixture proved one local write and no blind replay.
- PR #255 v0.1.3: [functional CI](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48982861721) passed; [security](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48982862002) failed with five findings in the startup XML escaping chain.
- PR #256 v0.1.4 candidate ec3c4229b81abbb3d70f6c2538827655d37cde91: [security](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48983761622) passed without disabling Semgrep. [Functional and native package lifecycle CI](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48983761483) verifies real npm archive installation, upgrade and rollback on three native OS runners; consult the exact run for its final result. The previous attempt failed before installation because the baseline archive path was evaluated relative to the package directory; corrected at ec3c422. No native startup service is registered by the tests.

Prior isolated PostgreSQL 18.2 and CI PostgreSQL 16 tenant/OAuth/quota tests passed using fixture users and dedicated test databases. The 10 AI adapters use a deterministic local MCP fixture, not commercial live generation. Browser QA uses isolated local Chromium, not an existing desktop session. Explicit shell commands run on the paired device with its OS permissions; a project-relative directory is not an OS sandbox. The Free 10,000/month and USD 10/month Pro model uses test billing only; no live payment is activated.

## Remaining release gates

1. Complete the latest exact candidate's CI, native package regression and startup/login/reboot verification. Confirm Windows ACLs and OS manager behavior on authorized test accounts, without replacing existing services.
2. Review the stacked candidate and obtain explicit authorization for the exact production rollout; verify live health, catalogue and release checksum. Maintain separate production canary and fail-closed auto alias.
3. Real-account OAuth/PKCE/refresh/revocation and two-account live test isolation require approved test resources; do not use game/wallet data.
4. Verify actual provider mappings and authorized generation before claiming vendor capability. No paid calls by default. Live payments and provider costs require separate authorization.
5. Current OpenAI remote MCP submission requires authorizationUrl/tokenUrl even with discovery; the draft manifest now includes the observed endpoints. Source: https://developers.openai.com/plugins/deploy/submission.
6. Complete publisher identity and portal permissions, exact portal-issued domain challenge, current production tool scan and all per-tool/per-hint rationales. Never invent or log tokens. Source: https://developers.openai.com/plugins/deploy/app-review and https://developers.openai.com/plugins/deploy/submission-errors.
7. Run five positive and three negative review cases using an approved reviewer-accessible demo account, provide a real demo recording and verified publisher assets, and finish privacy/terms/support review. Submit only with explicit authorization. Approval and public publishing are separate.

The synchronized listing and manifest remain an unsubmitted draft. Structural validation does not constitute publication approval. Never commit credentials, pairing codes, OAuth tokens or private device paths.
