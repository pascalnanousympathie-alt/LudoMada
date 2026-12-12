# Mada Commander - publication readiness

**Status: NOT READY TO SUBMIT.** Development candidate: 190 OAuth-scoped tools. Live observation on 2026-12-12: 18 tools. Runtime health and publication readiness are different gates.

## Verified development evidence

- Candidate code: [2436055](https://github.com/pascalnanousympathie-alt/LudoMada/commit/24360551e4054d0da342d54c2bf4b275f7edb354), stacked draft [PR #247](https://github.com/pascalnanousympathie-alt/LudoMada/pull/247).
- [MCP CI 48969264598](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48969264598): success. Earlier CI on 510de78 recorded 81 unit, 28 media, 1 Android, 10 native and 1 browser tests passing.
- [Security Audit 48969264808](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48969264808): Semgrep, Gitleaks and OSV passed; Trivy failed on the root dependency. Separate LudoMada draft PR #248 is not merged.
- AI adapter tests use a deterministic local MCP fixture, not actual commercial generation. Browser QA uses an isolated Chromium preview, not the existing desktop.
- Explicit shell runs on the paired device with its OS permissions; a project-relative directory is not an OS sandbox. See PUBLIC_TOOL_BOUNDARY.md and ../mada-commander-public-mcp/PUBLIC_TOOL_ANNOTATIONS.md.

## Observed live state, 2026-12-12

| Endpoint | Health | MCP tools/list | Domain challenge |
| --- | --- | --- | --- |
| mada-commander-public-mcp.vercel.app | HTTP 200, ready=true | HTTP 200, 18 tools | HTTP 503 |
| mada-commander-public-mcp-auto.vercel.app | HTTP 503, ready=false | HTTP 200, 18 tools | HTTP 503 |

The primary home, privacy.html, terms.html and support.html routes returned HTTP 200. Primary health reported database, schema and Google OAuth configured. The auto deployment remained fail-closed with missing database/schema and Google OAuth prerequisites. Neither endpoint has a configured domain challenge. This does not establish real-account OAuth or tenant-isolation success. The production watch remains failing because the candidate catalogue is not live. Reverify these dated observations before release.

## Remaining release gates

1. Complete repository-wide security validation; keep LudoMada root dependency changes separate.
2. Review the candidate stack and authorize the exact commit and intended rollout. Do not deploy automatically.
3. Verify health, MCP initialization and the exact 190-tool catalogue on the approved target; preserve the auto environment's fail-closed behavior.
4. Test OAuth/PKCE/redirects, refresh/revocation and two-account tenant isolation using approved test resources; never use the game/wallet database.
5. Verify actual AI provider mappings and authorized live generation before making vendor capability claims. No paid calls by default.
6. The development plan models 10,000 Free requests per UTC month and USD 10/month Pro in test billing only. Live payment activation and provider charges are separate.
7. Verify the exact portal-issued domain challenge without recording or inventing the token; complete publisher identity, support contact and legal/privacy review.
8. Match the live tool scan and annotation rationales, run all five positive and three negative review cases, record a real demo, and submit only after explicit authorization.

The synchronized listing and draft package are unsubmitted. Structural validation is not publication approval. Never commit credentials, pairing codes, OAuth tokens or private device paths.
