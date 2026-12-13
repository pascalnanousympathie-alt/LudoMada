# Mada Commander public submission preflight — 2026-12-13

Status: DRAFT / NO-GO for public submission until remaining review requirements are met. This is a separate package, not a modification of the existing connected private Cloud app. Do not upload as a local replacement.

## Proven production and agent evidence

- Production deployment: dpl_AYXCXacCCC96mLV4Hmu6uMwvd7Pe, commit 70d7a45e8b4beff516f88b90c7b07b6f7ecb9ff3.
- Build regression 115/115, security audit 54/54, candidate HTTP smoke 11/11.
- Agent package 0.1.4 SHA-256: 1543f6287bb0236f42bb4545713f2f7e8ad265da894ee17f49c195b829a56fb5; verified download, isolated offline install, 190 distinct local tool names.
- Termux runit service migrated from 0.1.0 to 0.1.4; original service definition backed up; pairing configuration and existing boot script unchanged. New worker state connected; same four project registrations retained.
- Real post-migration jobs succeeded:
  - toolchain_capabilities: b83cda6b-ad48-44df-b624-ac3c21e3da94
  - git_status: c7dc56d1-b13d-4c12-951a-0bca627c4859
  - workspace_list: 9c30b702-ad19-482b-a552-f9e956126a3a
  - file_info: 0eada95d-3a10-48be-a535-d490dd17f3c6
  - checksum: 75248737-8774-40b4-8122-7e582ba0d401
- Connected account's quota read-back: Admin, limit=null, remaining=null. The monthly exemption does not remove security or rate limits.
- Installed catalogue vs PUBLIC_TOOL_ANNOTATIONS.md: 190/190 names and all three boolean flags match after accounting for the compact table's different column order. Only 18 rows have three separate justifications; 172 compact rows need per-annotation elaboration and review.
- Live OAuth discovery confirms CIMD support, /oauth/authorize, /oauth/token and mada:workspace. Public submission uses remote streamable-http with CIMD; no .app.json, lifecycle hooks, tokens or client secrets in package.

## Pending gates

- Verify publishing identity and replace developerName placeholder with the verified publisher name.
- Obtain actual domain challenge from the submission dashboard. Do not invent or replace another challenge.
- Provide a reviewer-accessible demo and independent test account with isolated sample data; keep credentials out of the package and repository.
- Complete per-annotation rationale review for 172 compact rows, run full functional test matrix on isolated fixtures (no destructive production tests, no metered generation without consent). Catalogue coverage is not equivalent to 190 successful live executions.
- Run official upload validation, MCP scan and resolve findings. Submit for review only after the gates are satisfied; publication requires approval and a subsequent publish action.
- Private app remains connected; no claim of public directory approval.

Official documentation: https://developers.openai.com/plugins/deploy/submission and https://developers.openai.com/plugins/deploy/submission-errors
