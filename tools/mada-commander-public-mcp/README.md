# Mada Commander — Public MCP (separate service)

**State: deployed at https://mada-commander-public-mcp.vercel.app.** The live health endpoint reports `ready: true` and `schemaReady: true` after the dedicated database/schema and Google OAuth setup. OpenAI review is still **not ready** until the exact portal-issued `OPENAI_APPS_CHALLENGE_TOKEN` is configured and the public MCP tool scan, OAuth flow, and owner/device pairing are verified end to end.

This is a new, least-privilege service separate from `tools/personal-mcp-commander`. Never point it at the private Commander's database, tunnel key, local HTTP token, Google session, browser state, or the LudoMada game database.

## Public feature boundary

This branch defines 190 OAuth-scoped tools. The deployed baseline has 18. Apply the updated schema to a dedicated test database, update the local agent and test the server together before rollout. Old agents cannot execute the extended jobs. The full list is in PUBLIC_TOOL_ANNOTATIONS.md.

### Workspace extensions

- Android/Termux can reject hard links with EACCES. Creation falls back to exclusive copy only when hard links are unsupported or denied; it never overwrites an existing destination. Exclusive copy does not guarantee atomic visibility to concurrent external readers. Move publishes the validated snapshot, checks both revisions, then removes the original; a failed verification retains the original and may leave a destination copy. Existing project and credential checks remain in force.

- Source references such as `const apiKey = process.env.OPENAI_API_KEY;` and unquoted null/undefined initializers are preserved when the whole declaration is a simple reference. Literal credential assignments still follow the redaction rules. Use local environment/provider configuration for real values; do not send keys, passwords, OTPs or private files through the public MCP. Compound expressions and incomplete snippets remain conservatively filtered.
- The original `mada_workspace_read` returns a preview of up to 6,000 UTF-16 units with an accurate truncation flag. For larger source files, use `mada_read_chunk`. No change is made to the secret-file boundary, OAuth, browser permissions, or device ownership.

- Use mada_file_info and mada_checksum before editing. For UTF-8 text up to 1,000,000 bytes, call mada_read_chunk from offset 0 until nextOffset is null. Check redaction before editing. For mada_write_chunk send up to 5,000 UTF-16 units per chunk, starting with uploadId=new, offset=0 and expected set to the original SHA-256 or new. Reuse the returned uploadId and nextOffset with the same expected revision. Only final=true publishes the file. Keep the same agent running throughout.
- Additional tools provide multi-file previews, unique block replacement, directory creation, copy, move, recursive literal searches with paginated snapshots, Latin text PDF creation and PDF metadata. Uploads and searches expire after ten minutes.
- Inspect the Opera tab before and after mada_click. A scheduled click does not guarantee the page completed the action.
- Interactive shells require MADA_ENABLE_TERMINAL=1 on the local agent. These use pipes without a PTY and run with the device user's privileges. Process controls cover managed sessions only. The existing mada_run_shell is separate and retains its existing privileges.

### Core engineering tools

- mada_project_analyze inventories at most 1,500 entries and infers toolchains from manifest filenames. It does not execute source code.
- mada_code_index and mada_find_references scan bounded UTF-8 source files and report lexical symbols or exact identifier occurrences. These are not LSP or AST-based semantic results. Sensitive/linked/oversized files are skipped; no source snippets are returned.
- mada_binary_checksum hashes supported project artifacts up to 256 MiB in bounded chunks, without returning bytes. Protected paths and linked files remain excluded; this is integrity verification, not a binary upload/download service.
- mada_toolchain_capabilities reports fixed local executable availability without invoking programs, exposing PATH or installing dependencies. Platform-native builds and desktop controls require separate actual verification.

### Local media studio

The 31 local media tools process PNG/JPEG/WebP images, WAV/MP3/FLAC/M4A/Ogg audio and MP4/MOV/WebM/MKV video. FFmpeg/FFprobe and English Tesseract must be available on the paired device. Output extension selects a fixed encoder. Inputs are snapshotted from bounded registered workspace files, metadata is omitted from probe results, external track references are disabled, and output publication refuses existing files. Inputs are limited to 128 MiB each, outputs to 64 MiB, dimensions to 4096 pixels per axis and 12 million pixels total, and timed media to 600 seconds. Processing has a deadline; large jobs may be rejected. OCR output is redacted and bounded. This is local processing, not text-to-image, music or video generation. Install tools on the local agent; run npm run test:media for actual encoder/OCR tests. Public MCP server installation does not require those local executables.

### Binary artifacts and transfer

Artifact listing and verified exclusive local copy support approved media, PDF, APK/AAB, Wasm and GLB types. Copy and transfer require matching file signatures, not just extensions. Explicit local agent opt-in (MADA_ENABLE_BINARY_TRANSFER=1) is required for upload/download tools because opaque binary bytes may contain private metadata and cannot reliably be redacted; only transfer non-secret artifacts. The opt-in is off by default. Transfers are bound to agent/project owner, use private temporary snapshots, expire after 30 minutes of inactivity and allow at most two active transfers (256 MiB each). Upload chunks carry at most 32 KiB, must be canonical base64 with exact offsets, and final publication checks the full SHA-256 and refuses overwrite. Downloads return up to 4 KiB and per-chunk SHA-256 to fit the existing MCP result boundary. This is a chunked MCP transport, not a high-bandwidth direct-download endpoint; large transfers may consume many metered calls. Prefer local copy for large files. Signature checks do not prove that an artifact is safe to execute or contains no private metadata. No secret-file or linked-path policy is changed.

### Semantic engineering

The 20 TypeScript 5.9.3 language-service and AST tools analyze JavaScript and TypeScript without executing project code. They provide definitions, semantic references, hover, diagnostics, completions, signatures, rename/format/fix previews, implementation/type definitions, call hierarchy, document highlights, imports, export types, local dependency graph and approximate AST complexity. The agent uses a bounded in-memory source snapshot (60 files, 2 MB total, 128 KB each), pinned compiler standard libraries, a separate memory-limited worker and 25-second execution deadline. Protected, linked, binary and sensitive files remain excluded. Project plugins, external dependency types, tsconfig execution and language servers for other languages are not enabled; diagnostics may be incomplete when dependencies or files are excluded. Previews never write files. All locations are project-relative and results are bounded.

### Android software factory

Twelve Android tools discover the paired agent's SDK, scaffold a new dependency-free Java app, inspect project/resource/Gradle inventories, parse source manifests, review explicit manifest settings, inspect APK/AAB archive directories without extraction, read APK metadata and verify signatures, and build a new Java-only APK. The builder snapshots bounded source and resources, uses fixed AAPT2, javac (annotation processors disabled), D8, ZIP and Zipalign operations, and never executes project Gradle scripts. It requires a literal package, explicit min/target SDK, an installed compatible platform, and local build executables. SDK discovery checks ANDROID_HOME/ANDROID_SDK_ROOT and common local locations, preferring installed native PATH tools on Android/Termux because desktop SDK archives can contain incompatible x86 executables; no SDK install, device installation or release is performed. Optional ephemeral debug signing creates a disposable key in private temporary storage, verifies the APK and removes the key; this cannot provide stable release/update signing. Output must be a new project-relative APK. Android source and archive inspection are bounded; manifest security checks are static, and AAB inspection is structural only, not a bundle build. Use npm run test:android for local native SDK integration tests.

### Native software factory and system diagnostics

The 18 native tools provide project build inventory, bounded C/C++/Rust/Java checks and single-file builds, freestanding C-to-Wasm compilation, Python AST/import inspection, native executable headers and JAR directory inspection, and memory/CPU/disk/shell diagnostics. The compiler operations require explicit local opt-in MADA_ENABLE_NATIVE_BUILD=1. Native compilers are not an OS sandbox: enable them only for reviewed, trusted source. Builds snapshot source, use fixed executable options without a shell, omit application credentials from child environments, disable Java annotation processing, limit output and time, and never execute compiled artifacts. Published artifacts must have a new destination and a verified SHA-256. The native compiler must already exist on the device; the factory does not install tools, execute project build scripts, cross-compile to arbitrary platforms or create MSI/DMG packages. Linux/Android/macOS use .bin native output; Windows compiler availability is detected but not established by Termux tests. JARs and native binaries are inspected without execution. Python parsing uses a fixed isolated AST parser. System shell availability does not imply native PTY or ConPTY support. Use npm run test:native for actual compiler integration tests.

### Private browser QA

Fourteen browser tools run Chromium with a new temporary profile and a private CDP pipe, never attaching to the user's existing browser or desktop. Local opt-in MADA_ENABLE_BROWSER_QA=1 is required; the agent owner may set an absolute MADA_CHROMIUM_EXECUTABLE to an installed browser. A bounded static project snapshot (160 files, 12 MiB) serves requests at a reserved preview origin through CDP interception; protected paths, linked files and source rejected by the credential filter are excluded. No actual public URL, login session, clipboard, file input or production form submission is exposed. The enableLocalJs boolean controls whether local JavaScript is allowed; enable it only for reviewed trusted projects. CSP, a private profile, request interception and DNS restrictions limit network activity but are not an OS-level sandbox. The tools inspect rendered text and accessibility, click visible local controls, fill ordinary fields, select options, scroll, resize, test responsive overflow, capture a new PNG and report resource outcomes and console counts. The session is owned by one paired project, expires after ten minutes of inactivity, and is closed independently of the user's existing browser. External links and sensitive controls are refused; screenshot is of the private preview only. Use npm run test:browser for actual Chromium integration tests. Native desktop mouse/keyboard and arbitrary public-browser workflows are not established by these tests.

### Local web and cloud preflight

Twelve tools parse HTML5, check static local links and assets, inspect metadata and accessibility heuristics, inventory site size and static routes, read web manifest and hosting security-header declarations, discover hosting configuration markers and validate selected Vercel/Wrangler/Railway JSON shapes. They do not execute site code, fetch external URLs, return environment values, claim provider-schema compliance or deploy anything. The static site packager snapshots eligible bounded workspace files, excludes protected/linked paths and refuses credential-filtered text, packages at most 20 MiB using a ZIP library, verifies archive directory entries and publishes a new SHA-256-checked artifact without overwrite. Use the existing explicitly configured MCP bridge for authorized real cloud operations, separately from these local preflight checks.

### Temporary development databases and QA workflows

Eight SQLite tools create an owned temporary development database (Python 3 with sqlite3 required), apply bounded transactional SQL migrations from registered workspace SQL files, run read-only queries and query plans, inspect tables/columns/indexes, export bounded formula-safe CSV, and close the private database. The fixed worker disables external database attachment, extension loading, virtual tables, user triggers and arbitrary pragmas, applies SQLite execution/size limits, and never connects to a production database. Results are bounded and filtered. This is SQLite development/testing, not a PostgreSQL/Supabase/Neon production migration service.

Six workflow tools validate a bounded JSON plan (1 to 8 steps, explicit local inspection allowlist), create an owned in-memory workflow, execute one step or up to three steps per call, stop on a failed handler/assertion, report status, cancel between calls, and write a new SHA-256-verified JSON evidence report. Plan shape: {"name":"QA","steps":[{"name":"HTML","op":"web_html_validate","args":{"relativeFile":"index.html"},"expect":{"field":"errorCount","equals":0}}]}. No background scheduler, arbitrary code execution, external calls, recursive workflows or production mutations. Database/workflow sessions expire after 30 minutes of inactivity and are isolated by paired project.

### AI provider adapters (catalogue reaches 190 tools)

Ten AI tools inspect local provider readiness and route bounded image generation/editing, music, voice, video, transcription, text, and owned-job status/cancellation through the existing explicitly allowlisted MCP bridge. The agent owner installs a private mode-0600 ai-providers.json under ~/.config/mada-commander/ (see ai-providers.example.json, disabled illustrative mapping), and maps every canonical input to the exact provider's actual MCP tool schema plus selected result fields. Configure the real MCP server separately in mcp-integrations.json using environment-variable names for credentials. The example tool name is illustrative, not a verified vendor endpoint. Optional absolute MADA_AI_PROVIDER_CONFIG and MADA_AI_MCP_CONFIG are local agent settings, never remote tool inputs.

The provider must be enabled and MADA_ENABLE_AI_PROVIDER_CALLS=1 set locally. Metered calls additionally require allowMetered=true in local configuration and confirmMetered=true on each invocation; no automatic retries. Provider credentials remain in the existing bridge. Only opaque asset/job IDs are accepted; editing/transcription require a project-owned or locally approved provider asset. Jobs/assets returned by providers are tracked in memory by agent/project and mapping fingerprint for 24 hours. The bridge must explicitly allow the mapped upstream tool, and its write gate is unchanged. The adapter returns mapped IDs, actual provider status and bounded redacted text, not arbitrary URLs, binary uploads, or a guarantee of generated output. Local MCP protocol fixture tests exercise every adapter; real OpenArt/Higgsfield/ElevenLabs/OpenAI/Ollama or other vendor generation requires independently configured credentials, compatible mappings and authorized live testing. No provider credits are consumed by the fixture suite.

### Plans and testing

Free allows 10,000 admitted calls per account per UTC calendar month across devices. Failed operations count. Usage, history, support, connection help, job polling and stop/close calls are exempt. Pro at USD 10/month removes the monthly cap. Rate, resource and permission checks remain. History shows up to 50 recent metered calls for the month without arguments.

Billing is a test-only preview. Use an isolated non-production database. Enable MADA_BILLING_SANDBOX=YES only with MADA_STRIPE_TEST_KEY and MADA_STRIPE_TEST_PRICE for a monthly USD 10 test subscription. The dashboard checks the stored checkout on return and manual refresh. Live billing, automatic renewal synchronization and self-service cancellation are outside this preview.

### Original tools

- `mada_agent_status`: inspect the signed-in user's own paired agents
- `mada_list_projects`: list that account's registered project aliases and short Git summaries
- `mada_run_diagnostics`: queue fixed Git/toolchain/inventory diagnostics
- `mada_job_status`: view a job owned by the authenticated account
- `mada_connection_help`: explain local pairing/revocation
- `mada_workspace_list` and `mada_workspace_read`: inspect a registered workspace's non-secret source tree and text files
- `mada_workspace_write`: create or replace a recognised source/text file using a project-relative path
- `mada_run_task`: run one fixed Git, npm test/lint/build, or Android Gradle test/build task
- `mada_run_command`: run approved local executables with separately passed arguments, bounded runtime/output, and best-effort secret redaction
- `mada_run_shell`: run full shell commands including pipes, redirects, and chaining, with bounded runtime/output and best-effort redaction. This grants maximum-privilege access as the paired OS user; the project path is not an OS sandbox.
- `mada_opera_status` and `mada_opera_tabs`: inspect the paired Termux/noVNC Opera instance without returning cookies or debugging sockets
- `mada_opera_navigate`: navigate a selected tab to HTTP(S) or approved Opera settings/about pages
- `mada_opera_action`: inspect visible controls and make bounded non-secret setting changes through a fixed action allowlist
- `mada_mcp_integrations`: inspect the paired device's owner-managed local MCP registry without returning secrets
- `mada_mcp_tools`: discover only the exact MCP tool names in the local read-only allowlist
- `mada_mcp_call`: invoke one locally allowlisted tool; write-capable tools remain hidden unless the owner deliberately enables them


The public MCP includes `mada_run_command` for approved executables and `mada_run_shell` for explicit full-shell operations on the paired local device. Full-shell mode supports pipelines, redirects and chaining, executes as the paired OS user, and can read, create, modify or delete any files that user can access or use the network. The registered project is only the starting directory, not an OS sandbox. Output redaction is best-effort and cannot guarantee every unknown secret is removed, so never include or deliberately print credentials. Treat both terminal tools as high privilege, keep OAuth and agent tokens private, and revoke the paired agent when it is no longer trusted. The fixed `mada_run_task` tool remains available for routine tests/builds, and Opera control still targets only the paired agent's loopback CDP port.

## Run local structural/protocol tests

Use Node.js 20 or newer. The verification command runs a public-boundary audit and the tests; neither needs live database or Google OAuth credentials:
```sh
npm run verify
node --check api/router.mjs
node --check agent.mjs

Run a live production smoke check (no secrets are printed):

    npm run smoke:production

This verifies the current fail-closed deployment. After a dedicated database, schema, Google OAuth credentials, and the exact OpenAI domain challenge are configured, run npm run smoke:production -- --expect-ready to check the ready state.
```

The boundary audit checks the fixed tool allowlist and output schemas, local agent shell boundary, database tenant constraint, OAuth PKCE/resource checks, Vercel routing and global security headers (including static HTML), listing review-case counts, annotation-rationale coverage, and absence of the private Commander runtime/real secret files.

After creating and migrating a **separate isolated test database**, the optional end-to-end tenant test creates two uniquely tagged test accounts and verifies cross-account agent/project/job isolation, agent token revocation, job completion ownership, and account-deletion cascades:
```sh
MADA_COMMANDER_CONFIRM_TENANT_TEST=YES npm run test:tenant-isolation
```
It refuses to run without the explicit confirmation and database configuration. Never run it against the LudoMada game/wallet database or a production account database; use an isolated Mada Commander QA database. It creates and deletes its own uniquely tagged test rows only.

For a local protocol smoke server (initialize/tools/list and static pages), set a local-only origin and run:
```sh
MADA_PUBLIC_BASE_URL=http://127.0.0.1:8789 NODE_ENV=development npm start
```
The protected tools remain unavailable until a dedicated database and OAuth configuration are provisioned. This local development mode is not a public deployment.

## Dedicated production resources required

1. Create a **new, dedicated Postgres database** for Mada Commander; do not reuse the game/wallet database or the private Commander config database. Configure `MADA_COMMANDER_DATABASE_URL` in the deployment's secret manager.
2. Create a Google OAuth Web application. Register the exact callback `https://YOUR_PUBLIC_ORIGIN/oauth/google/callback` and configure `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` as server secrets.
3. The package is now deployed in the **new Vercel project** `mada-commander-public-mcp` at `https://mada-commander-public-mcp.vercel.app`; it does not overwrite `ludomada-commander-control`. The project remains fail-closed; retain the current production alias and redeploy after changing code or production environment variables.
4. Set `MADA_PUBLIC_BASE_URL` to the exact production HTTPS origin (no path). Set `MADA_OAUTH_CIMD_ENABLED=true` to support only the fixed OpenAI client metadata URL shapes implemented here, or use an explicit `MADA_OAUTH_CLIENT_IDS` plus `MADA_OAUTH_REDIRECT_URIS` allowlist. Static OAuth mode must list only exact redirect URIs from the OpenAI management portal.
5. After creating a **dedicated QA database**, run the schema once from a trusted shell after reviewing it. Run the identical schema against production only after the QA isolation test passes:
```sh
MADA_COMMANDER_DATABASE_URL='(set privately)' MADA_COMMANDER_CONFIRM_SCHEMA=YES npm run migrate
```
The example above is a placeholder only; never paste secrets in chat or commit them. Run migrations only against the dedicated database.
6. In the OpenAI submission portal, copy the exact generated domain-challenge token into `OPENAI_APPS_CHALLENGE_TOKEN`. The endpoint `/.well-known/openai-apps-challenge` returns that token as plain text. Do not invent a token.
7. Complete the Google OAuth test, MCP initialize/list/call tests, per-user isolation checks, rate-limit and token-revocation checks on the public HTTPS URL. Confirm `/api/health` returns ready before the OpenAI tool scan.
8. Publish the real HTTPS product, support, privacy and terms pages. The current pages are drafts for operator/legal review; confirm the publisher identity and contact method first.

## Required environment variables

- `MADA_PUBLIC_BASE_URL`: exact public HTTPS origin
- `MADA_COMMANDER_DATABASE_URL`: dedicated Postgres connection string
- `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET`: server-side Google OAuth credentials
- `MADA_OAUTH_CIMD_ENABLED=true` **or** `MADA_OAUTH_CLIENT_IDS` and `MADA_OAUTH_REDIRECT_URIS`
- `OPENAI_APPS_CHALLENGE_TOKEN`: exact portal-generated token
- `NODE_ENV=production`
- optional `MADA_CORS_ORIGINS`: comma-separated explicit origins

Never define values for the private runtime tunnel key in this project's environment. The public service has its own authentication and database.

## Persistent authorization and account management

The account dashboard at https://mada-commander-public-mcp.vercel.app manages both paired local agents and connected OAuth applications. Under **Connected applications**, the owner can revoke a client's authorization; revocation deletes both that client's refresh tokens and current access tokens immediately.

OAuth access tokens remain short-lived (15 minutes). Refresh grants do not expire automatically: they rotate during refresh and remain valid until the owner revokes the application, signs out only from the website (which does not revoke the MCP connection), or deletes the Mada Commander account. They are stored as hashes, never as plaintext. Existing refresh grants are migrated to this persistent policy.

Dashboard sessions remain active until explicit sign-out/account deletion; the browser cookie is renewed as the dashboard is used. The browser itself can still clear stored cookies.

Only the saved authorization is persistent. The initial OAuth handshake remains time-bounded (the authorization request is valid for 60 minutes, and the Google sign-in state is separately bounded) and the consent nonce is one-time/session-bound. Those temporary values must not be made permanent: they protect against replay and account takeover.

## Local agent pairing

After the public origin and Google sign-in/database work:
```sh
node tools/mada-commander-public-mcp/agent.mjs pair "https://YOUR_PUBLIC_ORIGIN" "ONE_TIME_CODE_FROM_THE_SITE"
node tools/mada-commander-public-mcp/agent.mjs project-add ludomada LudoMada "$HOME/LudoMada"
node tools/mada-commander-public-mcp/agent.mjs run
```
The agent token and registered absolute project paths stay on the local device in `~/.config/mada-commander/agent.json`, permissions 0600. The service receives only project alias/label and short Git metadata during heartbeat; job payloads contain bounded, project-relative file requests, fixed task names, or structured Opera actions. Local source contents are returned only for explicit read requests, redacted and size-limited; write operations are recorded as queued jobs and produce a SHA-256 result. Opera control connects only to loopback CDP port 9223, never uploads cookies or debugging socket URLs, and excludes password/account identity fields from UI interaction. The agent polls every 15 seconds and can be stopped with Ctrl+C. Revoke the agent from the website to block further requests.


## Keep the Termux bridge online

The local agent now sends its heartbeat independently every 30 seconds, including while a build or approved command is still running. Temporary poll failures use bounded exponential backoff; the agent token is reused from the existing owner-only configuration, so normal network recovery does not require a new pairing.

On Termux, install the service supervisor once and restart the Termux shell:
```sh
pkg install termux-services
```

From the LudoMada repository root, install the persistent service:
```sh
bash tools/mada-commander-public-mcp/scripts/install-termux-service.sh
bash tools/mada-commander-public-mcp/scripts/check-termux-service.sh
```

The installer checks that the device is already paired and refuses to overwrite a different existing service. It enables a runit service, captures logs, and prepares `~/.termux/boot/10-mada-commander`. Automatic start after an Android reboot requires the Termux:Boot app from the same trusted Termux distribution. On Android, also allow Termux background activity and disable battery optimization for Termux if the device is killing its background process.

Useful recovery commands:
```sh
sv status mada-commander
sv restart mada-commander
tail -n 80 "$PREFIX/var/log/sv/mada-commander/current"
```

A current heartbeat is considered connected for 90 seconds. Server-side runtime monitoring runs every 15 minutes and checks both production aliases for health, MCP initialization, the expected 190-tool catalog after rollout, and that the Google OAuth configuration/database path fails closed for a deliberately invalid authorization transaction. The canary does not create persistent OAuth state rows and does not pretend to complete an actual user consent or token exchange; those require a dedicated end-to-end test account/approval path.

OAuth server failures now include a generated `x-request-id` and a redacted route-stage event. Use that ID to correlate a failure in Vercel logs. Never add OAuth codes, tokens, cookies, client secrets, or full callback URLs to logs or issue reports.

## Optional MCP server integrations (local agent)

The public server does not download or run third-party MCP server packages inside Vercel. Instead, the paired local agent can bridge owner-configured MCP servers over **STDIO** or **HTTPS Streamable HTTP**. Third-party credentials stay in the local agent process, sourced from named environment variables; the cloud service receives a server alias, an allowlisted tool name, bounded arguments and the resulting sanitized output.

Initialize the local integration registry once:
```sh
node tools/mada-commander-public-mcp/agent.mjs integration-init
node tools/mada-commander-public-mcp/agent.mjs integration-list
```
This creates `~/.config/mada-commander/mcp-integrations.json` with owner-only file permissions. All template integrations start disabled and all write-capable tools are off. Review the upstream server, install it locally, replace only placeholders, set the required credentials in the agent's local environment, and explicitly enable an integration after verifying its tool names. Keep the config at mode `0600`; the agent refuses a group/world-readable file.

The template includes:
- **GitHub MCP:** the official hosted HTTPS endpoint `https://api.githubcopilot.com/mcp/`, with a token sourced from a local environment variable. The local bridge exposes only six exact read-only tools (`get_file_contents`, `search_code`, `search_repositories`, `list_commits`, `list_pull_requests`, `issue_read`); every other remote tool is blocked by the local allowlist. No separate binary or Docker installation is required. This HTTP configuration was verified from Termux using the current GitHub CLI token; the token itself is never written into the config.
- **Playwright MCP:** pinned to `@playwright/mcp@0.0.83` with a separate isolated/headless browser. It does **not** attach to the existing Opera noVNC profile and may need a supported browser runtime; leave disabled on Android/Termux unless it passes a local smoke test.
- **Supabase MCP and Vercel MCP:** remote HTTPS placeholders, disabled by default. This bridge supports bearer credentials from a local environment variable, not an interactive OAuth consent flow. Do not enable these entries unless the provider explicitly supports the configured bearer-token method, the project is correctly scoped, and a non-mutating tool list has been verified.

Only names present in the local `readOnlyTools` list are exposed by default. Adding a name to `allowedTools` alone does not enable it while `writeEnabled` is false. Setting `writeEnabled: true` permits the full local `allowedTools` list, including any mutations, and should be a deliberate operator decision. External tool descriptions and results are untrusted data; the bridge limits message sizes, sanitizes returned text, hides image/binary content, rejects arbitrary remote commands, and never accepts a server URL or executable path from a remote tool call. The remote MCP server may still act on external accounts using the local token's permissions, so use least-privilege credentials.

The bridge and its configuration are source changes on a separate branch until reviewed and merged. The deployed production endpoint does not gain these tools merely because a branch exists.

## OpenAI public submission

Review current official instructions before submission:
- https://developers.openai.com/plugins/build/mcp-server
- https://developers.openai.com/plugins/build/auth
- https://developers.openai.com/plugins/deploy/app-review
- https://developers.openai.com/plugins/deploy/submission
- https://developers.openai.com/plugins/deploy/submission-errors

Submission remains blocked until the service is actually deployed with real credentials, domain verification succeeds, the production MCP tool scan passes, the identity is verified, and the required five positive/three negative review cases and demo video are completed. This repository being ready to deploy is not the same as being published or approved.
## Public agent installation

The Vercel output now includes a versioned public npm tarball, release manifest and SHA-256 checksum under /downloads/. The landing page generates Linux/macOS/Termux and Windows PowerShell install commands from that manifest. No private repository clone is required. Install as the user, use doctor for local prerequisite diagnostics and tools for the exact 190-tool catalogue, then pair interactively and run the foreground worker. See AGENT_INSTALL.md. Re-pairing refuses to overwrite an existing account configuration. Provider and OS-specific prerequisites remain independent. Test the actual packaged CLI with npm run test:installer.

### Install once, connect separately
The home page presents two independent commands. Install the package once per device or update. The connection command uses the existing per-user launcher, not npm, and works in a fresh terminal without a session-only PATH export or PowerShell alias. First use requires the signed-in user's one-time pairing code; future runs reuse the local pairing configuration. Project registration is independent. Installation tests execute the actual installed CLI against an isolated loopback fixture and verify one enrollment, two reconnects, and unchanged package/configuration. No new worker version is required to use this split.

### Reconnect and recover (agent v0.1.1)
Automatic recovery is built into the existing run command. Bounded jittered
retry, separate healthy heartbeat, Retry-After support, nonzero permanent
failures, and in-memory completion retries avoid replaying work on network loss.
See AGENT_INSTALL.md for the process-lifetime and ambiguous receipt limitations.
The production-build regression test keeps PGlite and mock billing fixtures
isolated from Vercel production identity, without loosening runtime billing gates.


### Managed connection lifecycle
The v0.1.2 candidate provides connect/supervise, disconnect, restart,
connection-status, logs, resources, version and explicit uncertain-job recover.
Exclusive local leases, a metadata-only journal, owner-scoped idempotent
completion, and unresolved running-job checks prevent blind replay. The
dashboard refreshes recent heartbeat status for the signed-in user's visible
devices page; it cannot know an offline device's exact state. See
AGENT_INSTALL.md. No additional public tools, startup activation or payments.
