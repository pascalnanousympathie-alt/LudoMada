# Mada Commander agent

The public MCP uses a paired local worker, not a second cloud agent. Install the
versioned npm tarball from the Mada Commander website. Node.js 20+ and npm are
required (Node.js 22/24 recommended for browser capabilities).

Linux, macOS and Termux: use the website's per-user prefix command, then add
$HOME/.local/bin to PATH in the current terminal. On Windows PowerShell the
website uses a per-user npm prefix under LOCALAPPDATA. No sudo, Git clone,
private repository credentials, or automatic startup is required.

Run mada-commander doctor to inspect runtime capabilities, mada-commander
tools for the 190-tool catalogue, mada-commander tools mada_workspace_read
for one tool schema, and mada-commander help for all CLI commands.

Sign in on the official service, generate your own one-time pairing code, then
run the pairing command displayed there. Paste the code only into the local
hidden terminal prompt. Register only a project you own or administer with
mada-commander project-add <alias> <label> <absolute-path>. Start the agent
in the foreground using mada-commander run; stop it with Ctrl+C. Keep this
process running during a multi-step browser, terminal, database or workflow
session. The website allows you to revoke the agent and connected apps.

The agent dispatches the authenticated MCP job catalogue; server-only tools
(such as usage and account status) execute on the service. It is not an
independent model or a guarantee that all optional runtimes work on every OS.
Install missing project-specific dependencies from their official sources.
Native Windows/macOS builds and interactive terminals vary by tool. Browser,
terminal and AI opt-ins remain off unless explicitly configured; external AI
requires your own compatible provider mapping and authorized costs.

Shell tasks use your OS permissions, not a sandbox. Do not run as administrator
or root. Never paste credentials into chat, command arguments or project files.
The package bundles the locked JavaScript worker dependencies; no registry
access is required after download. It has no agent lifecycle scripts, private environment files or production
database code. Download integrity can be checked against the published SHA-256
manifest; this is a checksum, not an independent signature. Never install from
an untrusted mirror. No dependencies, billing, provider accounts, or
background services are activated by doctor.

## Automatic reconnection (v0.1.1)

Start the installed agent with the separate connection command. Keep it running:
it automatically retries transient transport errors with jittered exponential
backoff (about 3 to 60 seconds; request timeouts and server Retry-After may add
waiting time). On recovery it verifies the saved pairing and resumes polling.
A completed local job's result remains in memory until the server acknowledges
it; a connection failure does not cause the operation to run a second time.
A permanent rejection, including revocation, stops the agent with a nonzero
exit status. Ambiguous completion responses such as HTTP 404/409 stop for
reconciliation rather than replaying a local operation. This does not guarantee
crash-proof or exactly-once execution: results are not stored across process
termination and a lost poll response still requires job reconciliation.

If the terminal is closed, the OS kills the worker, or the device is rebooted,
restart the command. An explicitly enabled operating-system service is a
separate optional feature, not part of package installation or pairing.
Existing users update to v0.1.1 once; their local pairing and project aliases
remain unchanged. No per-reconnection installation or login is needed.


## Managed runtime (v0.1.2 candidate)

The website connection command now starts the foreground supervisor: use
mada-commander connect (or supervise). The worker retains the saved pairing and
automatically reconnects. The watchdog retries unexpected crashes at most five
times in a failure window, and stops after a clean shutdown, revoked token or
blocked recovery. It does not install an OS startup service.

Use disconnect to request a graceful stop, restart to wait for the old process
(up to 30 seconds, without forcing it), connection-status for local runtime
state, logs for the last 50 state transitions, version for the installed release
and resources for local memory/disk diagnostics. status remains an explicit
server heartbeat probe; it is not proof of a continuously running worker.
The memory/disk floor is advisory; there is no OS sandbox or battery quota.
Project aliases can be refreshed by heartbeat without re-pairing. Local config
and runtime metadata use owner-only POSIX modes, atomic writes, and rejection
of symlinks, invalid files and concurrent local workers. Windows ACLs must be
verified separately.

The metadata-only job journal records identity and phase, never job input or
result. A result stays in memory until an idempotent server acknowledgement.
If a process crashes, an already-settled server job is recognized without
replay. A finished but unacknowledged job is marked uncertain, not successful.
An interrupted started job or a lost poll response requires inspection before
the operator explicitly runs recover <job-id> --confirm-unknown. Never assume
a failed or uncertain job had no side effects. This protocol requires the
matching server update. It is not a guarantee of exactly-once execution or
power-loss durability. Local test fixtures do not prove all OS services work.

## Managed startup and releases (v0.1.3)

Use autostart plan/status to inspect the per-user startup mechanism. Explicit
enable --confirm and disable --confirm operate only on owned definitions. Stop
the worker before changing startup. Linux uses systemd user services, Windows
uses a least-privilege logon task, macOS uses a LaunchAgent and Android uses
Termux:Boot. Existing legacy services are not overwritten. Termux:Boot must
already be installed and opened; Android background permission remains an OS
setting. A generated definition does not prove execution after login/reboot.

Connect checks the paired HTTPS release manifest at most once per 24 hours
after a successful check. No credentials are sent to the download endpoint.
Use update check and update stage to inspect and cache the advertised release.
Stage the currently installed version before a newer one is published, so a
verified rollback archive exists. Use update apply <version> --confirm to
install a cached newer release or rollback <version> --confirm to restore a
cached older one. Installation is per-user and offline, with lifecycle
scripts disabled, and requires the worker to be stopped and no unresolved
job. The current archive must be cached before either operation. Failed
installation attempts restore the prior verified archive when possible.
The pairing remains outside the package directory. Release checksums verify
integrity, not an independent publisher signature. No silent update or
automatic restart is performed. Only trust your authorized paired service.

Optional MADA_MAX_LOAD_PER_CPU (positive load threshold) and
MADA_PAUSE_LOW_BATTERY=1 pause new claims when load is high or a readable
Linux/Android battery is discharging below 15 percent. Unknown battery
information is reported as null. No running job is forcibly killed; this is
not system-wide resource enforcement.

## v0.1.4 prelaunch verification
The startup XML text serializer emits valid XML 1.0 character references and rejects forbidden Unicode values; it does not use a manual chain of replacements. The release CI builds the pinned v0.1.3 candidate and the current release, installs real bundled tarballs in an isolated per-user prefix, then runs the installed CLI to upgrade and roll back. It verifies all 190 tool schemas and the exact unchanged fixture pairing bytes. Native login/reboot, live OAuth and provider/payment activation remain independent gates. No automatic OS startup registration occurs in these tests.

## Android legacy migration (v0.1.3 to v0.1.4 candidate)

The v0.1.3 Android updater itself has a 120-second npm installation deadline;
the newer runtime cannot change that deadline until it is installed. On slow
Termux devices, use the explicitly confirmed migration command from a
separate, trusted v0.1.4 installation. This is **not** a silent update or a
repair for a partially missing installation.

1. Disconnect the worker gracefully and inspect connection-status. Resolve
   uncertain jobs first. Preserve the existing private pairing configuration.
2. Both v0.1.3 and v0.1.4 archives must already be staged in the normal
   release cache for the same paired HTTPS origin. Use the existing stage
   workflow. If the old verified archive is unavailable, stop; do not invent
   a manifest, alter a cached digest or overwrite a published version.
3. Check the v0.1.4 cached archive's SHA-256 and size against the trusted
   official release manifest immediately before installing it in a fresh
   temporary prefix outside the normal $HOME/.local installation. Use the
   same offline, ignore-scripts npm installation flags. Do not run an
   unverified archive or install as root.
4. From that separately installed helper run its agent.mjs using Node with
   the arguments migrate-legacy --confirm. It targets only the normal
   per-user v0.1.3 install, uses the usual verified cache, locks and bounded
   restoration, and never changes pairing or starts a worker. No custom
   target directory or forced migration is accepted.
5. Verify the normal installed version and doctor, then reconnect using
   the existing configuration. The normal v0.1.4 rollback command retains
   the old verified archive. Do not reconnect if installation and
   restoration both fail; inspect the release state first.

The native Android lifecycle fixture exercises this migration path using two
real isolated installations, not a modified historical runtime. The
Linux/macOS/Windows fixture continues to test the normal installed updater.
This candidate procedure requires native Android acceptance before release.
