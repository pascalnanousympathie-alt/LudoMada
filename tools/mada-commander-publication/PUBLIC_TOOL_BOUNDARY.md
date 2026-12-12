# Public vs private tool boundary

Scope: the unsubmitted 190-tool development candidate, not the 18-tool deployed catalogue observed on 2026-12-12. The personal Commander runtime and public MCP are distinct. Never publish the private tunnel, credentials, raw local paths or another account's workspace.

## Candidate execution and risk boundaries

- The public MCP authenticates the account and queues operations to its paired device and registered projects. Verify live two-account isolation before release.
- Structured file operations apply registered workspace paths, bounded inputs and protected-path checks.
- mada_run_command uses approved executables and bounded argv. mada_run_shell explicitly executes shell text on the paired device with OS permissions; its starting directory is not an OS sandbox. Commands can modify/delete data and reach the network.
- Interactive terminal requires MADA_ENABLE_TERMINAL. Private browser QA requires MADA_ENABLE_BROWSER_QA, uses a temporary Chromium profile, and does not capture the existing desktop.
- Third-party MCP calls require exact locally configured server/tool allowlists; writes require the bridge write gate. No arbitrary server endpoints or credentials as bridge inputs.
- AI adapters require local opt-in, explicit metered consent where applicable, and ownership checks for jobs/assets. Generation/cancellation require bridge write permission. Fixture tests are not live generation evidence.
- Scratch SQLite and workflows are development/testing features, not authorization to mutate production databases or cloud resources.
- Preserve authorization, validation, redaction, rate-limit, revocation and security gates. Do not perform merges, deployment, production payment, destructive or security configuration actions without authorization.

The authoritative candidate tool list is in ../mada-commander-public-mcp/lib/tools.mjs; the complete per-tool rationale is in ../mada-commander-public-mcp/PUBLIC_TOOL_ANNOTATIONS.md. Match the deployed scan before submission. See PUBLICATION_READINESS.md.
