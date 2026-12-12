# Mada Commander - publication readiness

**Status: NOT READY TO SUBMIT.** Development candidate: 190 OAuth-scoped tools. Live observation on 2026-12-12: 18 tools. Runtime health and publication readiness are different gates.

## Verified development evidence

- Candidate code: [2436055](https://github.com/pascalnanousympathie-alt/LudoMada/commit/24360551e4054d0da342d54c2bf4b275f7edb354), stacked draft [PR #247](https://github.com/pascalnanousympathie-alt/LudoMada/pull/247).
- [MCP CI 48969264598](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48969264598): success. Earlier CI on 510de78 recorded 81 unit, 28 media, 1 Android, 10 native and 1 browser tests passing.
- [Security Audit 48969264808](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48969264808): Semgrep, Gitleaks and OSV passed; Trivy failed on the root dependency. Separate LudoMada draft PR #248 is not merged.
- AI adapter tests use a deterministic local MCP fixture, not actual commercial generation. Browser QA uses an isolated Chromium preview, not the existing desktop.
- Explicit shell runs on the paired device with its OS permissions; a project-relative directory is not an OS sandbox. See PUBLIC_TOOL_BOUNDARY.md and ../mada-commander-public-mcp/PUBLIC_TOOL_ANNOTATIONS.md.

## Integrated QA candidate, 2026-12-12

- Separate non-production branch qa/mada-release-integration-20261212, based on main 158d77d. Scoped Mada Commander files were copied from verified draft HEAD ff31e6d and the two root dependency fixes from PR #248 HEAD 625a3b1; the original two worktrees and main remain unchanged.
- PR #248 [Security Audit](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48969731690), [Backend CI](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48969731468) and [Release Gate](https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48969731402) all passed. The original Commander draft's Trivy report still refers to the pre-fix root lockfile; no security gate was disabled.
- Actual local PostgreSQL 18.2, private Unix socket, no network listener: both migrations passed; all 18 tenant/OAuth/quota checks passed. This covers two fixture accounts, cross-account job/agent isolation, single-use concurrent OAuth code exchange, PKCE/client/redirect/resource binding, refresh rotation/replay rejection, revocation, concurrent 10,000-request boundary, Pro fixture expiry and monthly reset. Test rows were removed and the scratch instance stopped.
- The public MCP CI now runs the same checks against an ephemeral PostgreSQL 16 service using fixture credentials, and validates the unsubmitted publication draft. Full combined CI must still pass. Real Google sign-in, real vendor calls and live payments have not been tested.

## Public local-agent distribution candidate

The website now generates per-user npm installation commands for Linux/macOS/Termux and Windows PowerShell from a versioned same-origin release manifest. The package includes the local worker, its six locked direct dependencies and their bundled transitive closure, all 190 public tool definitions, disabled integration templates and installation instructions. It excludes the production database modules and local credentials. No private Git repository clone, privileged installation or background service is required.

On Vanessa (Android/Termux, Node 26.4.0), a fresh offline install using a new empty npm cache passed; installed doctor and exact tool-schema comparison passed, and an existing local account configuration was not overwritten. Landing-page metadata and command-generation tests passed 2/2. Production distribution and other operating systems still require verification. The worker is not an independent model; it executes authenticated jobs from the service, with server-only tools, local opt-ins and optional runtime/provider prerequisites remaining distinct.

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
