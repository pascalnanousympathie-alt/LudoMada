import { REQUIRED_SCOPE } from "./security.mjs";
import { mediaOperations } from "./media-catalog.mjs";
import { artifactOperations } from "./artifact-catalog.mjs";
import { semanticOperations } from "./semantic-catalog.mjs";
import { androidOperations } from "./android-catalog.mjs";
import { nativeOperations } from "./native-catalog.mjs";
import { browserOperations } from "./browser-catalog.mjs";
import { webOperations } from "./web-catalog.mjs";
import { dataOperations } from "./data-catalog.mjs";
import { aiOperations } from "./ai-catalog.mjs";

const str = (maxLength, minLength = 1) => ({ type: "string", minLength, maxLength });
const num = (maximum) => ({ type: "integer", minimum: 0, maximum });
const file = str(240),
  id = str(36),
  digest = { ...str(64, 64), pattern: "^[a-f0-9]{64}$" };
const source = { relativeFile: file },
  dest = { ...source, destination: file },
  session = { sessionId: id };
const operations = {
  file_info: ["Inspect the type, size and modification time of a workspace item.", source],
  read_many: [
    "Read previews of up to six text files with explicit truncation flags.",
    { files: { type: "array", minItems: 1, maxItems: 6, items: file } },
  ],
  read_chunk: [
    "Read text in pages using offset zero then nextOffset until null. Offsets count UTF-16 units.",
    { ...source, offset: num(1000000) },
  ],
  write_chunk: [
    "Write the next UTF-8 text chunk. Use uploadId=new and offset=0 first, then returned uploadId and nextOffset. Supply the original sha256 or new for absent files. Only final=true commits.",
    {
      ...source,
      uploadId: id,
      offset: num(1000000),
      content: str(5000, 0),
      expected: str(64),
      final: { type: "boolean" },
    },
    "write",
  ],
  edit_block: [
    "Replace exactly one matching block in a text file after verifying sha256.",
    { ...source, before: str(5000), after: str(5000, 0), sha256: digest },
    "write",
  ],
  mkdir: ["Create one project directory under an existing directory.", { directory: file }, "write"],
  move_file: [
    "Move a text file without overwriting an existing destination.",
    { ...dest, sha256: digest },
    "write",
  ],
  copy_file: ["Copy a project text file to a new project file without overwriting.", dest, "write"],
  checksum: ["Compute the SHA-256 digest of a registered text file.", source],
  search_start: [
    "Search recursively for literal text or names in a directory. Use dot for the root. Returns a bounded snapshot and a searchId.",
    { directory: file, query: str(160), mode: { ...str(8), enum: ["name", "content"] } },
  ],
  search_more: [
    "Read a page from a search snapshot using its nextOffset.",
    { searchId: id, offset: num(500) },
  ],
  search_list: ["List active search snapshots for the selected project.", {}],
  search_stop: ["Release one search snapshot and its cached results.", { searchId: id }, "write"],
  terminal_start: [
    "Start an interactive shell with pipes on a locally opted-in agent. Runs with device permissions, including network and file deletion. Never send secrets.",
    { directory: file },
    "external",
  ],
  terminal_input: [
    "Send a line to a running shell. Can modify files and use the network as the device user. Never send secrets.",
    { ...session, line: str(4000) },
    "external",
  ],
  terminal_read: [
    "Read bounded shell output using the returned cursor, starting at zero.",
    { ...session, cursor: num(1000000000) },
  ],
  terminal_close: ["Close stdin on a managed shell and request a graceful exit.", session, "write"],
  process_list: ["List processes started by this project's managed terminal sessions.", {}],
  process_status: ["Inspect one managed process, exit state and output cursor.", session],
  process_stop: ["Terminate one managed terminal process group, never a supplied OS PID.", session, "write"],
  pdf_create: [
    "Write a new paginated PDF from plain Latin text in the workspace.",
    { ...source, text: str(12000) },
    "write",
  ],
  pdf_info: ["Read page count and first page dimensions of a small project PDF.", source],
  click: [
    "Click a visible Opera control by CSS selector through the guarded Opera action. Inspect the tab before and after.",
    { tabId: str(100), selector: str(300) },
    "external",
  ],
  usage: ["Inspect your UTC month, plan, usage, remaining requests and renewal boundary.", {}, "account"],
  history: [
    "List your latest admitted tool calls without arguments, file contents or output.",
    {},
    "account",
  ],
  project_analyze: ["Inventory a bounded project tree and infer toolchains from manifest names.", { directory: file }],
  code_index: ["List bounded lexical source declarations with file and line; not semantic LSP resolution.", { directory: file, limit: { ...num(100), minimum: 1 } }],
  find_references: ["Find exact lexical identifier occurrences with file and line; not semantic references.", { directory: file, identifier: str(80), limit: { ...num(100), minimum: 1 } }],
  binary_checksum: ["Compute SHA-256 for a supported project artifact up to 256 MiB without returning raw bytes.", source],
  toolchain_capabilities: ["Report fixed local developer and media executable availability without running programs.", {}],
  ...mediaOperations,
  ...artifactOperations,
  ...semanticOperations,
  ...androidOperations,
  ...nativeOperations,
  ...browserOperations,
  ...webOperations,
  ...dataOperations,
  ...aiOperations,
  support: ["Explain how to diagnose a disconnected agent, failed job or quota issue.", {}, "account"],
};
export const extraTools = Object.entries(operations).map(([key, [description, fields, kind]]) => {
  const account = kind === "account";
  const properties = account ? {} : { projectId: str(80), agentId: id, ...fields };
  const output = {
    jobId: id,
    status: { type: "string", enum: ["queued"] },
    operation: str(64),
    projectId: str(80),
    projectName: str(200),
  };
  return {
    name: "mada_" + key,
    title: key.replaceAll("_", " "),
    description: description + (account ? "" : " Queue on a paired agent and poll mada_job_status."),
    inputSchema: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
    outputSchema: account
      ? {
          type: "object",
          properties: {
            [key]: {
              type: key === "history" ? "array" : key === "support" ? "string" : "object",
              ...(key === "history" ? { items: { type: "object" } } : {}),
            },
          },
          required: [key],
          additionalProperties: false,
        }
      : { type: "object", properties: output, required: Object.keys(output), additionalProperties: false },
    securitySchemes: [{ type: "oauth2", scopes: [REQUIRED_SCOPE] }],
    annotations: {
      readOnlyHint: account,
      destructiveHint: ["write", "external"].includes(kind),
      openWorldHint: kind === "external",
    },
  };
});
export const extraByName = new Map(extraTools.map((t) => [t.name, t]));
function valid(v, s) {
  if (s.type === "array")
    return (
      Array.isArray(v) &&
      v.length >= s.minItems &&
      v.length <= s.maxItems &&
      v.every((x) => valid(x, s.items))
    );
  if (s.type === "integer") return Number.isSafeInteger(v) && v >= s.minimum && v <= s.maximum && (!s.enum || s.enum.includes(v));
  if (s.type === "boolean") return typeof v === "boolean";
  return (
    typeof v === "string" &&
    !v.includes("\0") &&
    v.length >= s.minLength &&
    v.length <= s.maxLength &&
    (!s.enum || s.enum.includes(v)) &&
    (!s.pattern || (s.pattern === digest.pattern && /^[a-f0-9]{64}$/.test(v)))
  );
}
export function validateExtra(name, args, local = false) {
  const tool = extraByName.get(name);
  if (
    !tool ||
    !args ||
    typeof args !== "object" ||
    Array.isArray(args) ||
    (local && tool.annotations.readOnlyHint)
  )
    return false;
  const fields = Object.entries(tool.inputSchema.properties).filter(
    ([k]) => !local || !["projectId", "agentId"].includes(k),
  );
  return (
    Object.keys(args).length === fields.length &&
    fields.every(([k, s]) => Object.hasOwn(args, k) && valid(args[k], s))
  );
}
