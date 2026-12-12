# Mada Commander - ChatGPT continuation handoff (2026-12-12)

## Scope and operating instructions
Mada Commander is a public OAuth-protected MCP plus optional paired local agent; do not confuse it with Desktop Commander, LudoMada gameplay, Nanou Browser Android or Nanou Browser Agent AI MCP. Source is within `pascalnanousympathie-alt/LudoMada` under `tools/mada-commander-public-mcp` and `tools/mada-commander-publication`. The Android/Termux device accessible via the Vanessa Desktop Commander link is a development machine; its main working checkout is DIRTY on `feat/gameplay-cosmetics-v1`, HEAD `78e6af247571ffc941eb357dd89b5527d2250a23`. Never reset, clean, stash, rebase, pull, overwrite or stage those changes. Isolated worktrees and GitHub read-only validation are preferred.

## Current product intent
- 190 distinct MCP tool names with test coverage for local development, safe workspace access, native builds, media, private browser QA, SQLite, Android, AI-provider bridges, diagnostics and authorized shell operations. Some adapters are fixture-tested only; commercial generation requires explicit private mapping and consent.
- Free allowance: 10,000 admitted requests per account per UTC month. Pro product target: USD 10/month, no monthly request cap; other security and resource limits still apply.
- Minimal public homepage using black/white/orange, compact menu, and two independent commands: install/update agent vs connect existing agent. Pair once; reconnect without reinstall.
- Reconnect with bounded backoff, independent heartbeat and safe completion reconciliation. Later candidate adds supervisor, crash-resilient metadata journal, managed startup opt-in and explicit verified update/rollback.
- Academy-like Papi sandbox exists but does not represent a live USD recurring subscription. Do not activate payment, deploy, merge, create paid usage or modify security-sensitive credentials without explicit user authorization.

## Exact GitHub candidate sequence observed
- PR #249: release integration / 190 tools.
- PR #250: minimalist UI.
- PR #251: Papi sandbox.
- PR #252: independent installer and connection commands.
- PR #253: agent v0.1.1 auto-reconnect, CI and security PASS.
- PR #254: v0.1.2 supervised runtime/recovery, CI and security PASS.
- PR #255: v0.1.3 opt-in managed startup/update/rollback. Security scan found 5 Semgrep findings; superseded by #256.
- PR #256: v0.1.4 candidate, HEAD `ec3c4229b81abbb3d70f6c2538827655d37cde91`. GitHub Actions run `48983761483` Mada Commander public MCP SUCCESS; run `48983761622` Security Audit SUCCESS.
- PR #257: publication preflight, HEAD `fd5be53358693c5482772552ab604cde3e70e971`. GitHub Actions run `48984084542` Mada Commander public MCP SUCCESS; run `48984084810` Security Audit SUCCESS. PR remains OPEN and DRAFT. **Stacked drafts are not merged and not deployed by these tests.**

## Public environment, confirmed on 2026-12-12
- `https://mada-commander-public-mcp.vercel.app/api/health` returned HTTP 200 in a direct read-only Termux curl.
- `https://mada-commander-public-mcp.vercel.app/.well-known/openai-apps-challenge` returned HTTP 503: exact portal-issued domain proof is missing. Do not synthesize a challenge.
- `PUBLICATION_READINESS.md` at PR #257 records production MCP 190 names, agent manifest v0.1.1, anonymous protected-call HTTP 401, valid OAuth discovery, read-only annotation parity, and fail-closed auto alias. This is not proof of a real two-account login or approval.
- A separate latest direct HTTP call against the auto alias had not finished when handoff was prepared; do not interpret absent result as PASS.
- Installed native Mada Commander CLI on the Termux PATH was not found during the limited preflight; do not infer startup is installed.

## Release gates still requiring evidence
1. Native Android/Termux install, independent connect/reconnect and explicit update/rollback on a scratch HOME/prefix and review of managed startup plan. Test only; no actual OS-service registration or reboot without approval.
2. Native Windows ACL/OS service and macOS startup behavior where not conclusively covered by CI.
3. Approved real-account Google OAuth/PKCE/refresh/revocation and A/B tenant separation; do not use game/wallet data, credentials or live accounts without explicit authorization.
4. Real provider mappings/paid generation only with explicit opt-in. Real Papi webhook/refund/renewal and provider security verification before recurring paid claims.
5. Production candidate roll-out only with authorization and deployment checksum/health parity.
6. Exact OpenAI developer-portal domain challenge, publisher identity, permission/access, full current scan, per-tool/hint rationale, review 5 positive + 3 negative cases, demo video, and legal page validation. No submission/publication until approved.

## Operating procedure
Read current `PROJECT_STATUS.md` and `PARALLEL_ORCHESTRATION_RUNBOOK.md` when present, PR changes, commit history and the first failing CI job/step before patching. Never reclassify historical GitHub Actions billing/spending limitations as a current root cause without new evidence. Preserve existing gates, local secrets, least-privilege OAuth and consent. After a change: save, reopen, verify; run targeted tests then regression/security gates; distinguish fixture PASS, live PASS, production state, and launch blockers.

## Evidence links
- https://github.com/pascalnanousympathie-alt/LudoMada/pull/257
- https://github.com/pascalnanousympathie-alt/LudoMada/pull/256
- https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48984084542
- https://github.com/pascalnanousympathie-alt/LudoMada/actions/runs/48984084810
- `tools/mada-commander-publication/PUBLICATION_READINESS.md` at PR #257

## Continuation evidence, additional read-only checks
- GitHub Actions PR #257 run 48984084542 verified step-level PASS: Linux offline installed-agent test, v0.1.3->v0.1.4->v0.1.3 real package lifecycle, public security boundary and unit tests, isolated PostgreSQL/OAuth/quota tests, media/Android/native/Chromium tests, and macOS/Windows native offline install/rollback and startup-definition validation. CI production endpoint smoke steps 20-22 were SKIPPED, not passed.
- PR #257 security run 48984084810 is SUCCESS for Gitleaks, Trivy, Semgrep and OSV PR scan; full OSV scan job skipped by its workflow condition.
- Vercel read-only inspection confirmed project prj_TERRTspe5MJdBXgrs5vLkK1wpQRz, canonical production deployment dpl_GWr35UwHuwMEE8XMGh87AFLdQAah READY, source 76873cb605fbc48fa12ae7b078075b11b8bfedfc. The production build is NOT the later v0.1.4 candidate. No deployment/promotion performed.
- Vercel aggregate runtime errors: no error clusters found for requested 24h; 15m level-group query returned no groups (not proof of zero request errors).
- A fresh isolated Nanou Browser session confirmed the live homepage shows agent 0.1.1, 190 tool definitions, OS-specific install command, independent connect command, accessible Menu, and Help & status READY. A Windows tab changed the installer to npm.cmd and the connection to the .cmd launcher. No account login, payment, destructive action or live plugin submission.
- On Vanessa's Termux an isolated detached worktree at fd5be53 was created with clean Git status and offline npm ci installed 29 packages. node --check passed for the agent and installer scripts; boundary audit showed 54 passed, 0 failed. npm run verify and npm run test:installer started but terminal session follow-up remained pending (no final exit code available). Do not claim those two Android-specific runs PASS/FAIL. Remote Desktop Commander reports Vanessa online but recent calls remain stuck pending; avoid repeatedly launching side-effecting commands or assuming commands failed. Preserve this worktree and main dirty checkout as-is until session recovery.
- The canonical challenge endpoint returned HTTP 503, and the auto-alias health HTTP 503; these remain intentional fail-closed publication gates.

## Continuation 2026-12-12 18:19 +03:00 — Vanessa online, installer verified
- Vanessa Remote Desktop Commander device `398a5e0a-445a-4e3d-bbb6-a0ced0b600ca` returned online and executed commands again. Original root checkout still dirty; isolated QA worktree remained clean.
- Actual Termux npm installer failure diagnosed: `scripts/test-agent-install.mjs` hard-coded 90,000 ms, causing an `execFile` SIGTERM mid-offline installation. Not evidence of bad credentials or npm package corruption.
- New isolated PR #258 https://github.com/pascalnanousympathie-alt/LudoMada/pull/258, commit `9a8cb5e2aa4f8abd52778502acce11b6e76aac2e`, raises **test-only** installer timeout to 300,000 ms on `process.platform==="android"`; Linux/macOS/Windows retain 90,000 ms. GitHub functional run `48988687689` and Security Audit `48988687950` SUCCESS; PR is draft/unmerged/undeployed.
- After save/reopen and switching **only** the clean detached QA worktree to commit `9a8cb5e`, `npm run test:installer` on real Android Termux finished **exit 0**. Actual offline install 1, pairing 1, independent reconnects 2; configuration preserved; agent 0.1.4, 190 tools; package size 9,315,382 bytes and SHA-256 `31227a26343573e2ebf0a428029c959c310669073d9ec81dac5f2655cf529c67`. Persistent evidence: `$HOME/.cache/mada-commander-qa-20261212-1748/installer-fixed.log` and `installer-fixed.exit`.
- The Android `npm run verify` public-boundary audit has no failures and many regressions passed, including real dropped TCP replies, watchdog, crash recovery, AI adapters (local fixtures only), SQLite, commands, OAuth queue and project protection. **However its TypeScript semantic subtests exhibit multiple `Semantic analysis deadline exceeded`-like failures at the exact 25-second worker limit, starting at `code_parse`, `code_outline`, `code_hover`; the full suite had not ended at 18:19.** Device resource observation: load average ~49, RAM available ~730 MiB, swap ~2.21 / 2.24 GiB used. The worker deadline is defined in `lib/semantic-tools.mjs`. Do not mark local full verify PASS. Differentiate Android resource contention from the successful CI (same commit).
- Next: collect final persistent `verify-fixed.exit` and failing test diagnostics. When resource availability permits, run an **isolated** semantic test with Node test concurrency restricted, then verify the full gate without skipping tests or disabling the 25s runtime safeguard. Do not interrupt unrelated processes or restart noVNC. Later test Android real update/rollback with fixture accounts and isolated HOME if resources permit; existing CI validates Linux/macOS/Windows package lifecycle.

## Final current-turn Termux QA update (2026-12-12 18:22 +03)
- Live Android v0.1.4 package installation and two reconnects unequivocally PASS, code/packaging patch PR #258 CI and Security PASS. Do not reverse this finding based on unrelated semantic tests.
- Local Termux `npm run verify` failed its **full** QA gate: several semantic operations exceeded the unchanged worker 25s deadline. After logging multiple failures, that run was deliberately terminated; `verify-fixed.exit=1`. Do not misreport the resulting cascade of pending test files as independently failing implementations.
- With the full suite stopped, isolated synthetic `code_outline` returned `Semantic analysis deadline exceeded` at 25,285ms; independent correctly shaped `code_parse` returned identical timeout at 25,258ms. Earlier synthetic `code_parse` test with an invalid extra `limit` input was a test-harness mistake, corrected before the independent timeout was confirmed.
- Device had very high load ~48-49 and nearly exhausted swap (about 2.22/2.24 GiB). CI on Linux/macOS/Windows passed; do not attribute the isolated Android slowdown to test concurrency alone or conclude a code defect without profiling. Don't alter the 25s worker execution safeguard, kill unrelated processes, or restart noVNC without evidence and user approval.
- Exact next technical step: reduce device load through authorized means or use a truly idle isolated test device, profile TypeScript worker startup/parse and memory, fix measured bottleneck, rerun targeted semantic tests then complete Android `npm run verify`, test Android update/rollback in scratch account, and keep production/ChatGPT submission gates separate. PR #258 remains draft, unmerged, undeployed.

## 2026-12-12 18:37 +03 — root-cause profiled, AST-only fix validated
- Vanessa Android 8 cores, load average 47-49, swap exhausted (2239/2239 MiB), RAM available ~594 MiB. Do not kill/modify unrelated user jobs or services.
- Direct, unbounded TypeScript 5.9.3 worker `code_parse` returns a **correct** result in 32.8s. A test-only stage profiler measured worker online at 1.946s, TS/service ready at 8.858s, `getProgram()` taking 20.5s (from 8.874 to 29.367s), and actual AST parse/diagnostic <0.1s. The 25s production deadline is still appropriate as a bounded safety gate; unnecessary type-program creation for purely syntactic work was a verifiable bottleneck.
- New **DRAFT** PR #259 `fix/mada-semantic-syntax-fastpath-20261212` stacked on #258: https://github.com/pascalnanousympathie-alt/LudoMada/pull/259. HEAD `abb786a96be3823874f359e3def4927bb3b4826e`. `code_parse` and `code_complexity` now use `ts.createSourceFile()` directly; parse diagnostics come from the actual TS AST with source locations and redacted messages. Type-dependent operations remain unchanged.
- A newly added regression initially supplied invalid schema args to `code_complexity` (missing required `limit`). Corrected the TEST harness (not production semantics) in `abb786a`; thereafter real Vanessa Android targeted QA **PASS 1/1 exit 0** (syntax error location, type-free complexity, unchanged source). `npm run audit`: **54/54 PASS, exit 0**. Worktree clean and detached at the above SHA; root LudoMada checkout remains dirty and untouched.
- Security Audit `48992119043` SUCCESS, native Windows/macOS lifecycle jobs SUCCESS. Complete functional Linux CI `48992118850` still running at last check (do not claim full PASS yet).
- Opt-in Node V8 compile-cache experiment showed mixed wall times: 10.7s, 31.6s, 5.7s (full swap). It reduced CPU time but was not reliable enough to ship a cache change. No weakening of timeout or TypeScript standard-library semantic fidelity.
- Android *full* TypeScript semantic QA is NOT fixed merely by the syntax-only optimization: type-dependent workers still require full type-program construction; their bottleneck under severe resource contention requires an idle device or a verified safe architecture optimization before the complete Android gate can be certified. Do not merge or deploy #259, #258, or #257 without authorization.
- Persistent Termux logs: `$HOME/.cache/mada-commander-qa-20261212-1748/semantic-fastpath-targeted-v2.log`, `semantic-fastpath-targeted-v2.exit`, `semantic-fastpath-audit.log`, `semantic-fastpath-audit.exit`, `worker-stage-profile.log`, and the earlier installer logs. Store no secrets in status.

## Continued release readiness, 2026-12-12 — PR #259 PASS, PR #260 under verification
- PR #259 `abb786a96be3823874f359e3def4927bb3b4826e`: GitHub Mada Commander public MCP run `48992118850` SUCCESS (Linux verify and macOS/Windows native lifecycle); Security Audit run `48992119043` SUCCESS. Real Android AST-only fast-path targeted regression PASS (1/1), security boundary audit 54/54 PASS. Type-dependent Android semantic tests still require performance QA on an idle machine; don't mislabel local full Android verify as PASS.
- Independent Android `npm run test:release` on isolated scratch HOME was launched at 18:37:16 +03 at SHA `abb786a`. Last evidence showed baseline 0.1.3 package builder consuming heavy resources, with no final exit code at the last successful read. Source test limits were 180s for baseline builder and 120s for offline install; native agent runtime similarly bounded npm install at 120s. Exact failure still unverified; no live service or user account touched.
- New DRAFT PR #260 https://github.com/pascalnanousympathie-alt/LudoMada/pull/260, HEAD `f5d1af90f26e32014d038926b6beb34c9b7d8d9f`, stacked on #259, changes only `lib/agent-release.mjs` and `scripts/test-agent-release-install.mjs`. Android offline install/update/rollback timeout is a bounded 300s (other platforms retain 120s); Android previous-package test build bound 360s (other platforms retain 180s). Existing `--confirm`, path/owner checks, hash verification, locks and restoration logic unchanged. Save/reopen and two-file diff verification PASS. GitHub functional CI `48993137960` and Security Audit `48993137862` were IN PROGRESS at first check, **not PASS yet**.
- Vanessa Desktop Commander device `398a5e0a-445a-4e3d-bbb6-a0ced0b600ca` showed `Online` but `last seen 6m ago`, with a read-only remote process command stuck `pending`. Do NOT retry or launch additional side-effecting commands while pending. Do not guess the fate of the original release test or claim native Android update/rollback PASS. Preserve main dirty checkout and QA detached worktree. When connection demonstrably resumes, inspect persistent `$HOME/.cache/mada-commander-qa-20261212-1748/android-release-lifecycle.log` / `.exit`, verify no old job remains before testing PR #260 in a clean QA tree.
- No merge, deployment, live payment, OpenAI publication, secret exposure, or unrelated-process termination was authorized or performed.
