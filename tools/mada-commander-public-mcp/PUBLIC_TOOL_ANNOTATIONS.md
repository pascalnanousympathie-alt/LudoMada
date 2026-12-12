# Public tool annotation justification matrix

This is the operator's submission worksheet for OpenAI's MCP review. The current submission requirements ask for a justification for **each** `readOnlyHint`, `openWorldHint`, and `destructiveHint` value on every tool. Enter the corresponding rationale in the review portal for each tool. These explanations are review metadata; do **not** add invented justification fields to the MCP wire-format annotations.

| Tool | `readOnlyHint` and rationale | `openWorldHint` and rationale | `destructiveHint` and rationale |
|---|---|---|---|
| `mada_agent_status` | `true`: reads the signed-in user's own paired-agent names and recent online state; does not change records. | `false`: reads only agents owned by the authenticated account; it does not browse or act on arbitrary external targets. | `false`: the call cannot revoke, edit, enroll or delete an agent. |
| `mada_list_projects` | `true`: lists only aliases and bounded Git metadata already registered by the user's own agent. | `false`: results are restricted to the authenticated user's pre-registered projects; it accepts no URL, path or arbitrary external target. | `false`: it does not modify the project, repository, agent or service records. |
| `mada_run_diagnostics` | `false`: queues a new diagnostic job, which changes service state. The later local check is limited to fixed, read-only profiles. | `false`: the account must select an existing project and its exact owning agent; the profile must be one of `git_status`, `toolchain` or `inventory`. It cannot target arbitrary internet systems. | `false`: queueing a job does not delete or alter project files; the local agent runs only the fixed read-only diagnostic definitions. |
| `mada_job_status` | `true`: reads one diagnostic job only when it belongs to the authenticated user, returning bounded, sanitized output. | `false`: lookup is scoped to the authenticated user's own job and project; no arbitrary URL, system or third-party service is targeted. | `false`: the call does not cancel, rerun, modify or delete a job. |
| `mada_connection_help` | `true`: returns instructions only; it does not issue pairing codes or mutate agent state. | `false`: guidance applies only to the user's own paired device and locally registered project. | `false`: the call does not revoke an agent or delete account data; those actions require separate authenticated dashboard operations. |

The hosted endpoint being publicly reachable does not, by itself, make a tool open-world. These justifications describe the actual tool behavior and do not replace server-side authorization or validation.

Before submission, compare this matrix against the current tool scan. If any tool behavior or hint changes, update the justification for every affected hint in the OpenAI submission portal and rerun the scan.

## Additional workspace and browser tools

| Tool | `readOnlyHint` and rationale | `openWorldHint` and rationale | `destructiveHint` and rationale |
|---|---|---|---|
| `mada_workspace_list` | `true`: lists bounded names/types from one registered local project folder. | `false`: resolved only against the account's paired agent and project alias; sensitive/generated directories are excluded. | `false`: no local files are changed. |
| `mada_workspace_read` | `true`: reads a bounded text/source file and sanitizes the returned content. | `false`: file names are relative to one registered project; absolute paths and credentials are not accepted. | `false`: no files are changed. |
| `mada_workspace_write` | `false`: queues a change to a source/text file in the user's registered project. | `false`: only a paired agent and project-relative path are accepted, with blocked secret paths and content checks. | `true`: an existing source file can be replaced; subsequent tests and Git review are recommended. |
| `mada_run_task` | `false`: queues one operation from the fixed Git/npm/Gradle task allowlist. | `false`: the task runs only in a selected registered project and accepts no free-form command or arguments. | `false`: tasks are limited to Git status/diff, existing test/lint/build scripts and fixed Android test/build wrapper tasks; no file-deletion command is exposed. |
| `mada_run_command` | `false`: queues an approved command execution, creating an auditable job record, then returns bounded output. | `true`: the direct executable may access external services or the network using the paired user permissions. | `true`: approved commands can modify/delete files, install dependencies, change repositories, or affect external services; arguments are separate and shell parsing is not available. |
| `mada_run_shell` | `false`: queues a complete shell command and returns bounded, redacted output after the paired agent finishes. | `true`: shell execution runs with the paired OS user's network permissions. | `true`: pipelines, redirection and command chaining can read, modify or delete accessible files, install software and affect external services; output redaction is best-effort, so never request secret disclosure. |
| `mada_opera_status` | `true`: reads the paired Opera instance's version and open-tab count. | `false`: targets only the loopback CDP service of the user's paired Termux agent. | `false`: no browser state is changed. |
| `mada_opera_tabs` | `true`: lists bounded tab IDs, titles and sanitized addresses. | `false`: the tool cannot specify arbitrary browser or network targets. | `false`: it does not change tabs. |
| `mada_opera_navigate` | `false`: changes the selected Opera tab's address. | `false`: it accepts only a selected tab and validated HTTP(S) or Opera settings/about address; secret-like URL query values are rejected. | `false`: navigation is reversible and does not itself delete data or change account permissions. |
| `mada_opera_action` | `false`: can change visible page controls through a fixed structured action allowlist. | `false`: no arbitrary JavaScript is accepted; the target is one tab of the paired local Opera instance. | `true`: a supported click, fill, selection or toggle can change settings; password, identity, token and destructive controls are blocked. |


## Optional local MCP bridge tools

| Tool | `readOnlyHint` and rationale | `openWorldHint` and rationale | `destructiveHint` and rationale |
|---|---|---|---|
| `mada_mcp_integrations` | `false`: it queues a local inventory job and therefore creates job state, while the local operation only reports configuration metadata. | `false`: it reads only the signed-in user's own paired agent's local MCP registry; no endpoint or command is accepted from the caller. | `false`: it does not execute an external MCP tool or change the registry. |
| `mada_mcp_tools` | `false`: it queues a tool-discovery job and creates job state, even though the discovery request does not intentionally mutate the target service. | `true`: the selected, owner-configured MCP server can be a remote HTTPS service, so discovery communicates outside the local workspace. | `false`: discovery lists only locally allowlisted tools and does not call a tool. |
| `mada_mcp_call` | `false`: it queues and runs an external MCP call; a queue record is created and the external tool may have side effects. | `true`: a locally approved MCP tool can communicate with remote services or browser targets. The caller cannot supply a new server URL, command, or server configuration. | `true`: the owner may deliberately enable explicitly allowlisted write tools in the local config. By default, only the `readOnlyTools` list is exposed; credentials are mapped from local environment variables and never returned by the catalog. |

## Extended operations

Queued operations change queue state. Account summaries only read data.

| Tool | readOnlyHint | destructiveHint | openWorldHint | Rationale |
|---|---|---|---|---|
|`mada_file_info`|false|false|false|Inspect the type, size and modification time of a workspace item. Queue on a paired agent and poll mada_job_status.|
|`mada_read_many`|false|false|false|Read previews of up to six text files with explicit truncation flags. Queue on a paired agent and poll mada_job_status.|
|`mada_read_chunk`|false|false|false|Read text in pages using offset zero then nextOffset until null. Offsets count UTF-16 units. Queue on a paired agent and poll mada_job_status.|
|`mada_write_chunk`|false|true|false|Write the next UTF-8 text chunk. Use uploadId=new and offset=0 first, then returned uploadId and nextOffset. Supply the original sha256 or new for absent files. Only final=true commits. Queue on a paired agent and poll mada_job_status.|
|`mada_edit_block`|false|true|false|Replace exactly one matching block in a text file after verifying sha256. Queue on a paired agent and poll mada_job_status.|
|`mada_mkdir`|false|true|false|Create one project directory under an existing directory. Queue on a paired agent and poll mada_job_status.|
|`mada_move_file`|false|true|false|Move a text file without overwriting an existing destination. Queue on a paired agent and poll mada_job_status.|
|`mada_copy_file`|false|true|false|Copy a project text file to a new project file without overwriting. Queue on a paired agent and poll mada_job_status.|
|`mada_checksum`|false|false|false|Compute the SHA-256 digest of a registered text file. Queue on a paired agent and poll mada_job_status.|
|`mada_search_start`|false|false|false|Search recursively for literal text or names in a directory. Use dot for the root. Returns a bounded snapshot and a searchId. Queue on a paired agent and poll mada_job_status.|
|`mada_search_more`|false|false|false|Read a page from a search snapshot using its nextOffset. Queue on a paired agent and poll mada_job_status.|
|`mada_search_list`|false|false|false|List active search snapshots for the selected project. Queue on a paired agent and poll mada_job_status.|
|`mada_search_stop`|false|true|false|Release one search snapshot and its cached results. Queue on a paired agent and poll mada_job_status.|
|`mada_terminal_start`|false|true|true|Start an interactive shell with pipes on a locally opted-in agent. Runs with device permissions, including network and file deletion. Never send secrets. Queue on a paired agent and poll mada_job_status.|
|`mada_terminal_input`|false|true|true|Send a line to a running shell. Can modify files and use the network as the device user. Never send secrets. Queue on a paired agent and poll mada_job_status.|
|`mada_terminal_read`|false|false|false|Read bounded shell output using the returned cursor, starting at zero. Queue on a paired agent and poll mada_job_status.|
|`mada_terminal_close`|false|true|false|Close stdin on a managed shell and request a graceful exit. Queue on a paired agent and poll mada_job_status.|
|`mada_process_list`|false|false|false|List processes started by this project's managed terminal sessions. Queue on a paired agent and poll mada_job_status.|
|`mada_process_status`|false|false|false|Inspect one managed process, exit state and output cursor. Queue on a paired agent and poll mada_job_status.|
|`mada_process_stop`|false|true|false|Terminate one managed terminal process group, never a supplied OS PID. Queue on a paired agent and poll mada_job_status.|
|`mada_pdf_create`|false|true|false|Write a new paginated PDF from plain Latin text in the workspace. Queue on a paired agent and poll mada_job_status.|
|`mada_pdf_info`|false|false|false|Read page count and first page dimensions of a small project PDF. Queue on a paired agent and poll mada_job_status.|
|`mada_click`|false|true|true|Click a visible Opera control by CSS selector through the guarded Opera action. Inspect the tab before and after. Queue on a paired agent and poll mada_job_status.|
|`mada_usage`|true|false|false|Inspect your UTC month, plan, usage, remaining requests and renewal boundary.|
|`mada_history`|true|false|false|List your latest admitted tool calls without arguments, file contents or output.|
|`mada_project_analyze`|false|false|false|Inventory a bounded project tree and infer toolchains from manifest names. Queue on a paired agent and poll mada_job_status.|
|`mada_code_index`|false|false|false|List bounded lexical source declarations with file and line; not semantic LSP resolution. Queue on a paired agent and poll mada_job_status.|
|`mada_find_references`|false|false|false|Find exact lexical identifier occurrences with file and line; not semantic references. Queue on a paired agent and poll mada_job_status.|
|`mada_binary_checksum`|false|false|false|Compute SHA-256 for a supported project artifact up to 256 MiB without returning raw bytes. Queue on a paired agent and poll mada_job_status.|
|`mada_toolchain_capabilities`|false|false|false|Report fixed local developer and media executable availability without running programs. Queue on a paired agent and poll mada_job_status.|
|`mada_image_info`|false|false|false|Inspect local image dimensions, codec and size without returning pixels. Queue on a paired agent and poll mada_job_status.|
|`mada_image_convert`|false|true|false|Convert a local PNG, JPEG or WebP image to the destination format. Queue on a paired agent and poll mada_job_status.|
|`mada_image_resize`|false|true|false|Resize a local image to exact bounded pixel dimensions. Queue on a paired agent and poll mada_job_status.|
|`mada_image_crop`|false|true|false|Crop a local image to an in-bounds rectangle. Queue on a paired agent and poll mada_job_status.|
|`mada_image_rotate`|false|true|false|Rotate a local image clockwise by 90, 180 or 270 degrees. Queue on a paired agent and poll mada_job_status.|
|`mada_image_flip`|false|true|false|Flip a local image horizontally or vertically. Queue on a paired agent and poll mada_job_status.|
|`mada_image_grayscale`|false|true|false|Convert a local image to grayscale and save a new artifact. Queue on a paired agent and poll mada_job_status.|
|`mada_image_thumbnail`|false|true|false|Create a bounded aspect-preserving image thumbnail without enlarging it. Queue on a paired agent and poll mada_job_status.|
|`mada_image_compress`|false|true|false|Encode a local image as JPEG or WebP with an explicit quality setting. Queue on a paired agent and poll mada_job_status.|
|`mada_image_ocr`|false|false|false|Recognize English text in a local image using Tesseract, with redacted bounded output. Queue on a paired agent and poll mada_job_status.|
|`mada_audio_info`|false|false|false|Inspect audio codec, duration, sample rate and channels without returning raw audio. Queue on a paired agent and poll mada_job_status.|
|`mada_audio_convert`|false|true|false|Convert local audio to WAV, MP3, FLAC, M4A or Ogg according to destination extension. Queue on a paired agent and poll mada_job_status.|
|`mada_audio_cut`|false|true|false|Extract an audio time range into a new local artifact. Queue on a paired agent and poll mada_job_status.|
|`mada_audio_normalize`|false|true|false|Apply single-pass EBU loudness normalization to local audio. Queue on a paired agent and poll mada_job_status.|
|`mada_audio_denoise`|false|true|false|Reduce stationary background noise using FFmpeg spectral denoising. Queue on a paired agent and poll mada_job_status.|
|`mada_audio_volume`|false|true|false|Adjust local audio amplitude by a specified percentage. Queue on a paired agent and poll mada_job_status.|
|`mada_audio_fade`|false|true|false|Apply a timed audio fade-in or fade-out. Queue on a paired agent and poll mada_job_status.|
|`mada_audio_mix`|false|true|false|Mix two local audio tracks with normalization, keeping the longer duration. Queue on a paired agent and poll mada_job_status.|
|`mada_audio_resample`|false|true|false|Resample local audio to the requested sample rate in Hz. Queue on a paired agent and poll mada_job_status.|
|`mada_audio_channels`|false|true|false|Convert local audio to mono or stereo. Queue on a paired agent and poll mada_job_status.|
|`mada_audio_speed`|false|true|false|Change local audio playback tempo without deliberately changing pitch. Queue on a paired agent and poll mada_job_status.|
|`mada_video_info`|false|false|false|Inspect video dimensions, duration and codecs without returning raw video. Queue on a paired agent and poll mada_job_status.|
|`mada_video_convert`|false|true|false|Transcode local video to MP4, MOV, WebM or MKV using fixed local encoders. Queue on a paired agent and poll mada_job_status.|
|`mada_video_cut`|false|true|false|Extract a bounded local video time range with its audio when present. Queue on a paired agent and poll mada_job_status.|
|`mada_video_resize`|false|true|false|Resize local video to exact even pixel dimensions. Queue on a paired agent and poll mada_job_status.|
|`mada_video_thumbnail`|false|true|false|Extract a video frame at a selected timestamp to a local image. Queue on a paired agent and poll mada_job_status.|
|`mada_video_mute`|false|true|false|Save a copy of local video without an audio stream. Queue on a paired agent and poll mada_job_status.|
|`mada_audio_extract`|false|true|false|Extract the first audio stream from local video into a supported audio format. Queue on a paired agent and poll mada_job_status.|
|`mada_video_rotate`|false|true|false|Rotate local video clockwise while preserving audio when present. Queue on a paired agent and poll mada_job_status.|
|`mada_video_speed`|false|true|false|Adjust local video speed and audio tempo together. Queue on a paired agent and poll mada_job_status.|
|`mada_video_merge`|false|true|false|Concatenate two local videos with matching audio presence, scaling to the first video dimensions. Queue on a paired agent and poll mada_job_status.|
|`mada_artifact_list`|false|false|false|List approved binary artifacts in a bounded registered project tree, excluding protected and linked paths. Queue on a paired agent and poll mada_job_status.|
|`mada_artifact_copy`|false|true|false|Copy an approved binary artifact locally, verify its SHA-256, and refuse overwrite. Queue on a paired agent and poll mada_job_status.|
|`mada_binary_upload_start`|false|true|false|Reserve a private local transfer for an approved non-secret artifact with declared size and SHA-256; requires agent opt-in. Queue on a paired agent and poll mada_job_status.|
|`mada_binary_upload_append`|false|true|false|Append canonical base64 at the exact returned byte offset; requires agent binary-transfer opt-in. Queue on a paired agent and poll mada_job_status.|
|`mada_binary_upload_status`|false|false|false|Inspect an owned upload transfer's size and next byte offset without returning its contents. Queue on a paired agent and poll mada_job_status.|
|`mada_binary_upload_finish`|false|true|false|Verify the complete uploaded artifact's format, length and SHA-256, then publish without overwrite. Queue on a paired agent and poll mada_job_status.|
|`mada_binary_upload_cancel`|false|true|false|Discard only the owned private temporary upload; existing project files are unchanged. Queue on a paired agent and poll mada_job_status.|
|`mada_binary_download_start`|false|false|false|Snapshot an explicitly approved non-secret binary artifact for chunked export; requires local opt-in. Queue on a paired agent and poll mada_job_status.|
|`mada_binary_download_chunk`|false|false|false|Read a bounded base64 chunk from an owned approved artifact snapshot; requires local opt-in. Queue on a paired agent and poll mada_job_status.|
|`mada_binary_download_close`|false|true|false|Release an owned private download snapshot without modifying the source artifact. Queue on a paired agent and poll mada_job_status.|
|`mada_code_parse`|false|false|false|Parse JavaScript or TypeScript into an AST and report syntax diagnostics and node counts. Queue on a paired agent and poll mada_job_status.|
|`mada_code_outline`|false|false|false|Return a bounded TypeScript language-service document symbol outline. Queue on a paired agent and poll mada_job_status.|
|`mada_code_imports`|false|false|false|Inspect static imports, exports and literal dynamic imports using the TypeScript AST. Queue on a paired agent and poll mada_job_status.|
|`mada_go_to_definition`|false|false|false|Resolve an actual TypeScript or JavaScript definition at a one-based source position. Queue on a paired agent and poll mada_job_status.|
|`mada_semantic_references`|false|false|false|Find semantic references using TypeScript symbol resolution, not text matching. Queue on a paired agent and poll mada_job_status.|
|`mada_code_hover`|false|false|false|Return bounded TypeScript type and documentation information at a source position. Queue on a paired agent and poll mada_job_status.|
|`mada_code_diagnostics`|false|false|false|Compute syntactic and semantic TypeScript diagnostics in the bounded project snapshot. Queue on a paired agent and poll mada_job_status.|
|`mada_code_completions`|false|false|false|Return TypeScript language-service completion suggestions at a source position. Queue on a paired agent and poll mada_job_status.|
|`mada_code_signature_help`|false|false|false|Return available TypeScript call signatures and active parameter information. Queue on a paired agent and poll mada_job_status.|
|`mada_code_rename_preview`|false|false|false|Preview semantic rename locations without editing any source files. Queue on a paired agent and poll mada_job_status.|
|`mada_code_format_preview`|false|false|false|Preview TypeScript formatting text edits without modifying source. Queue on a paired agent and poll mada_job_status.|
|`mada_code_implementation`|false|false|false|Resolve implementation locations for the selected TypeScript symbol. Queue on a paired agent and poll mada_job_status.|
|`mada_code_type_definition`|false|false|false|Resolve the selected symbol's TypeScript type definition. Queue on a paired agent and poll mada_job_status.|
|`mada_code_call_hierarchy`|false|false|false|Inspect incoming and outgoing TypeScript call hierarchy relationships. Queue on a paired agent and poll mada_job_status.|
|`mada_code_unused_symbols`|false|false|false|Report TypeScript diagnostics for unused locals, parameters and imports. Queue on a paired agent and poll mada_job_status.|
|`mada_code_dependency_graph`|false|false|false|Resolve bounded local source import relationships using TypeScript module resolution. Queue on a paired agent and poll mada_job_status.|
|`mada_code_complexity`|false|false|false|Compute AST-based branch counts and approximate cyclomatic complexity per function. Queue on a paired agent and poll mada_job_status.|
|`mada_code_export_symbols`|false|false|false|Inspect actual exported module symbols and their TypeScript types. Queue on a paired agent and poll mada_job_status.|
|`mada_code_fix_preview`|false|false|false|Preview TypeScript code fixes for diagnostics at a source position without applying edits. Queue on a paired agent and poll mada_job_status.|
|`mada_code_document_highlights`|false|false|false|Return semantic read/write/reference highlight locations in the selected document. Queue on a paired agent and poll mada_job_status.|
|`mada_android_sdk_status`|false|false|false|Discover installed Android platforms, build tools and Java executable availability on the paired agent. Queue on a paired agent and poll mada_job_status.|
|`mada_android_project_create`|false|true|false|Create a new minimal Java Android application source project without overwriting files or installing dependencies. Queue on a paired agent and poll mada_job_status.|
|`mada_android_project_analyze`|false|false|false|Inventory Android manifests, Java and Kotlin sources, resource modules and project build markers. Queue on a paired agent and poll mada_job_status.|
|`mada_android_manifest_info`|false|false|false|Parse a bounded Android source manifest using an XML parser and report package, versions and components. Queue on a paired agent and poll mada_job_status.|
|`mada_android_manifest_security`|false|false|false|Review declared Android manifest permissions and explicit exported, debug, cleartext and backup settings. Queue on a paired agent and poll mada_job_status.|
|`mada_android_resource_inventory`|false|false|false|Inventory Android resource categories and filenames in a bounded project tree. Queue on a paired agent and poll mada_job_status.|
|`mada_android_gradle_inventory`|false|false|false|Inspect static Gradle build markers and wrapper version without executing Gradle or project scripts. Queue on a paired agent and poll mada_job_status.|
|`mada_android_apk_info`|false|false|false|Read APK package, version and SDK metadata using the local Android packaging tool. Queue on a paired agent and poll mada_job_status.|
|`mada_android_apk_contents`|false|false|false|Inspect APK ZIP directory entries, DEX files and resource counts without extracting archive contents. Queue on a paired agent and poll mada_job_status.|
|`mada_android_apk_verify`|false|false|false|Verify an APK signature using the local Android SDK signing tool; no private signing material is returned. Queue on a paired agent and poll mada_job_status.|
|`mada_android_aab_info`|false|false|false|Inspect Android App Bundle archive module layout without extracting or publishing the bundle. Queue on a paired agent and poll mada_job_status.|
|`mada_android_build_apk`|false|true|false|Compile a bounded dependency-free Java Android source project into a new APK using installed SDK tools. No install or release. Queue on a paired agent and poll mada_job_status.|
|`mada_software_build_inventory`|false|false|false|Inspect project build-system markers and source languages without executing build scripts. Queue on a paired agent and poll mada_job_status.|
|`mada_software_c_check`|false|false|false|Run a bounded C syntax check on a single source file using the locally authorized native compiler. Queue on a paired agent and poll mada_job_status.|
|`mada_software_cpp_check`|false|false|false|Run a bounded C++ syntax check on a single source file using the locally authorized native compiler. Queue on a paired agent and poll mada_job_status.|
|`mada_software_c_build`|false|true|false|Compile a single dependency-free C source file into a new native executable without running it. Queue on a paired agent and poll mada_job_status.|
|`mada_software_cpp_build`|false|true|false|Compile a single dependency-free C++ source file into a new native executable without running it. Queue on a paired agent and poll mada_job_status.|
|`mada_software_rust_check`|false|false|false|Compile a single Rust source file to metadata to check syntax and types without running it. Queue on a paired agent and poll mada_job_status.|
|`mada_software_rust_build`|false|true|false|Compile a single dependency-free Rust source file into a new native executable without running it. Queue on a paired agent and poll mada_job_status.|
|`mada_software_java_check`|false|false|false|Check a single Java source file using javac with annotation processing disabled. Queue on a paired agent and poll mada_job_status.|
|`mada_software_java_build`|false|true|false|Compile a single Java source file and package its classes into a new runnable JAR without executing them. Queue on a paired agent and poll mada_job_status.|
|`mada_software_wasm_build`|false|true|false|Compile freestanding single-file C source into a new WebAssembly module with exported functions. Queue on a paired agent and poll mada_job_status.|
|`mada_software_python_check`|false|false|false|Parse Python source using the local interpreter AST parser without executing project code. Queue on a paired agent and poll mada_job_status.|
|`mada_software_python_imports`|false|false|false|List static Python import statements using the AST parser without executing project code. Queue on a paired agent and poll mada_job_status.|
|`mada_software_binary_info`|false|false|false|Inspect bounded native ELF, PE, Mach-O or WebAssembly file headers without executing the binary. Queue on a paired agent and poll mada_job_status.|
|`mada_software_jar_info`|false|false|false|Inspect a JAR archive directory and class entries without extracting or executing classes. Queue on a paired agent and poll mada_job_status.|
|`mada_system_memory_info`|false|false|false|Report local host memory and agent memory usage without inspecting other processes. Queue on a paired agent and poll mada_job_status.|
|`mada_system_cpu_info`|false|false|false|Report local CPU architecture, logical processor count and available parallelism. Queue on a paired agent and poll mada_job_status.|
|`mada_system_disk_usage`|false|false|false|Report total and available capacity of the filesystem containing the registered project directory. Queue on a paired agent and poll mada_job_status.|
|`mada_system_shell_inventory`|false|false|false|Discover native shell executable availability for the paired operating system without executing shell commands. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_preview_start`|false|true|false|Start a private Chromium QA session from a bounded local website snapshot. No existing browser profile or public URL; local opt-in required. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_preview_status`|false|false|false|Inspect an owned private browser QA session and its current viewport. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_preview_close`|false|true|false|Close an owned private QA browser and release its temporary profile. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_snapshot`|false|false|false|Read bounded rendered text, visible controls and title from an owned private local preview. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_click`|false|true|false|Click an unambiguous visible nonsensitive button or local link using real browser mouse input in an owned preview. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_fill`|false|true|false|Fill a nonsensitive text input in an owned local QA preview and dispatch input/change events. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_select`|false|true|false|Select an existing nonsensitive option in an owned local QA preview. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_scroll`|false|true|false|Scroll an owned local QA viewport by bounded pixel offsets. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_viewport`|false|true|false|Change the owned local QA browser viewport. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_screenshot`|false|true|false|Capture only the owned local QA preview into a new workspace PNG; never capture the existing desktop or browser. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_console`|false|false|false|Inspect bounded browser warning/error counts without returning raw console values. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_network`|false|false|false|Inspect local snapshot resource outcomes and blocked external request counts without headers or credential values. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_accessibility`|false|false|false|Inspect bounded computed browser accessibility roles and names, excluding field values. Queue on a paired agent and poll mada_job_status.|
|`mada_browser_responsive_test`|false|true|false|Measure layout overflow and image loading at phone, tablet and desktop viewports, then restore the original viewport. Queue on a paired agent and poll mada_job_status.|
|`mada_web_html_validate`|false|false|false|Parse bounded HTML with the HTML5 parser and report syntax errors and duplicate IDs. Queue on a paired agent and poll mada_job_status.|
|`mada_web_link_check`|false|false|false|Check local HTML hyperlinks and internal anchors against a bounded workspace site inventory. No external network requests. Queue on a paired agent and poll mada_job_status.|
|`mada_web_asset_check`|false|false|false|Check local HTML resource references against the workspace site inventory. External and unsupported references are counted, not fetched. Queue on a paired agent and poll mada_job_status.|
|`mada_web_seo_audit`|false|false|false|Inspect static document title, meta descriptions, heading structure and metadata presence. Queue on a paired agent and poll mada_job_status.|
|`mada_web_accessibility_audit`|false|false|false|Inspect static image alternatives, language, form labels and control names. Not full WCAG certification. Queue on a paired agent and poll mada_job_status.|
|`mada_web_bundle_inventory`|false|false|false|Measure eligible static site files and sizes, excluding linked and protected paths. Queue on a paired agent and poll mada_job_status.|
|`mada_web_route_inventory`|false|false|false|Discover actual static HTML page routes within the selected workspace directory. Queue on a paired agent and poll mada_job_status.|
|`mada_web_manifest_info`|false|false|false|Parse a bounded JSON web app manifest and inspect its app metadata and declared icon entries. Queue on a paired agent and poll mada_job_status.|
|`mada_web_headers_audit`|false|false|false|Inspect security header declarations in local Vercel JSON or Cloudflare Pages _headers configuration. Queue on a paired agent and poll mada_job_status.|
|`mada_cloud_config_inventory`|false|false|false|Discover recognized local hosting configuration files for Vercel, Cloudflare, Railway, Render and containers. Queue on a paired agent and poll mada_job_status.|
|`mada_cloud_config_validate`|false|false|false|Parse a local Vercel, Wrangler or Railway JSON config and report selected structure checks without returning environment values. Queue on a paired agent and poll mada_job_status.|
|`mada_web_site_package`|false|true|false|Package approved static website assets into a new ZIP with verified SHA-256. No network access or deployment. Queue on a paired agent and poll mada_job_status.|
|`mada_db_session_start`|false|true|false|Create a private, temporary SQLite development database for the paired project. No external database connection. Queue on a paired agent and poll mada_job_status.|
|`mada_db_migration_apply`|false|true|false|Apply a bounded local SQL migration transaction to an owned temporary SQLite database. No production or external database access. Queue on a paired agent and poll mada_job_status.|
|`mada_db_query`|false|false|false|Run one bounded read-only SQL query from a workspace SQL file against an owned temporary SQLite database. Queue on a paired agent and poll mada_job_status.|
|`mada_db_table_list`|false|false|false|List user tables and views in an owned temporary SQLite database. Queue on a paired agent and poll mada_job_status.|
|`mada_db_table_info`|false|false|false|Inspect columns and index names in one table of an owned temporary SQLite database. Queue on a paired agent and poll mada_job_status.|
|`mada_db_query_plan`|false|false|false|Inspect a SQLite query plan for one read-only local SQL file in an owned temporary database. Queue on a paired agent and poll mada_job_status.|
|`mada_db_export_csv`|false|true|false|Export bounded read-only query results from an owned temporary database to a new formula-safe workspace CSV. Queue on a paired agent and poll mada_job_status.|
|`mada_db_session_close`|false|true|false|Close and remove only the owned temporary SQLite development database. Queue on a paired agent and poll mada_job_status.|
|`mada_workflow_start`|false|true|false|Validate a local JSON QA plan and create an owned in-memory workflow from allowlisted local inspection tools. Queue on a paired agent and poll mada_job_status.|
|`mada_workflow_step`|false|true|false|Execute the next allowlisted step in an owned workflow and record its actual assertion outcome. Queue on a paired agent and poll mada_job_status.|
|`mada_workflow_run`|false|true|false|Execute up to three remaining local QA workflow steps, stopping on a failed assertion or handler. Queue on a paired agent and poll mada_job_status.|
|`mada_workflow_status`|false|false|false|Inspect progress and bounded evidence of an owned local workflow. Queue on a paired agent and poll mada_job_status.|
|`mada_workflow_cancel`|false|true|false|Cancel future steps of an owned workflow between executions; no background process is started. Queue on a paired agent and poll mada_job_status.|
|`mada_workflow_report`|false|true|false|Save an owned workflow's bounded evidence as a new verified workspace JSON report. Queue on a paired agent and poll mada_job_status.|
|`mada_ai_provider_status`|false|false|false|Inspect locally configured AI provider mappings and bridge readiness without calling any external provider. Queue on a paired agent and poll mada_job_status.|
|`mada_ai_image_generate`|false|true|true|Submit a bounded image generation request to an explicitly configured local or metered MCP provider. Metered requests require explicit consent. Queue on a paired agent and poll mada_job_status.|
|`mada_ai_image_edit`|false|true|true|Submit an image edit for a project-owned or locally approved provider asset ID. No arbitrary file upload or URL. Queue on a paired agent and poll mada_job_status.|
|`mada_ai_music_generate`|false|true|true|Submit a bounded music or instrumental generation request to an explicitly configured MCP provider. Queue on a paired agent and poll mada_job_status.|
|`mada_ai_voice_generate`|false|true|true|Submit text-to-speech using a provider voice ID and explicit local configuration. Queue on a paired agent and poll mada_job_status.|
|`mada_ai_video_generate`|false|true|true|Submit a bounded video generation request to an explicitly configured MCP provider. Queue on a paired agent and poll mada_job_status.|
|`mada_ai_audio_transcribe`|false|true|true|Transcribe an owned or locally approved audio/video provider asset through an explicit MCP mapping. Queue on a paired agent and poll mada_job_status.|
|`mada_ai_text_generate`|false|true|true|Generate bounded text through an explicitly configured local or metered AI provider with an output budget in model tokens. Queue on a paired agent and poll mada_job_status.|
|`mada_ai_job_status`|false|true|true|Inspect the actual provider status of a generation job previously admitted for this paired project. Queue on a paired agent and poll mada_job_status.|
|`mada_ai_job_cancel`|false|true|true|Request provider cancellation of a generation job previously admitted for this paired project. Never cancel another project's job. Queue on a paired agent and poll mada_job_status.|
|`mada_support`|true|false|false|Explain how to diagnose a disconnected agent, failed job or quota issue.|
