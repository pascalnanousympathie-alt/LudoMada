import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolveWorkspacePath } from "./agent-operations.mjs";
import { redactSensitive } from "./security.mjs";

const sessions = new Map();
function summary(s) {
  return {
    sessionId: s.id,
    started: s.started,
    running: s.running,
    exitCode: s.code,
    signal: s.signal,
    end: s.end,
  };
}
function stop(s) {
  if (!s.running) return;
  try {
    process.kill(-s.child.pid, "SIGKILL");
  } catch {
    s.child.kill("SIGKILL");
  }
}
function start(owner, cwd) {
  if (process.platform === "win32" || process.env.MADA_ENABLE_TERMINAL !== "1")
    throw Error("Interactive sessions require local POSIX agent opt-in");
  if (sessions.size >= 16 || [...sessions.values()].filter((s) => s.running).length >= 4)
    throw Error("Session capacity reached");
  const child = spawn("sh", [], {
    cwd,
    detached: true,
    stdio: "pipe",
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      LANG: "C.UTF-8",
    },
  });
  const s = {
    owner,
    child,
    id: randomUUID(),
    started: Date.now(),
    running: true,
    output: "",
    end: 0,
    code: null,
    signal: null,
  };
  sessions.set(s.id, s);
  const deadline = setTimeout(() => stop(s), 600000);
  deadline.unref();
  const finish = (code, signal) => {
    if (!s.running) return;
    clearTimeout(deadline);
    s.running = false;
    s.code = code;
    s.signal = signal;
    setTimeout(() => sessions.delete(s.id), 60000).unref();
  };
  child.once("error", () => finish(-1, "spawn_error"));
  child.once("exit", (code, signal) => {
    // A background subprocess must not keep a closed session alive.
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {}
    finish(code, signal);
  });
  child.stdin.on("error", () => {});
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding("utf8").on("data", (chunk) => {
      s.end += chunk.length;
      s.output = (s.output + chunk).slice(-65536);
      if (s.end > 2000000) stop(s);
    });
  return summary(s);
}
export async function terminal(project, owner, op, a) {
  if (op === "terminal_start") {
    const { target } = await resolveWorkspacePath(project, a.directory, { allowRoot: true });
    return start(owner, target);
  }
  if (op === "process_list")
    return { processes: [...sessions.values()].filter((s) => s.owner === owner).map(summary) };
  const s = sessions.get(a.sessionId);
  if (!s || s.owner !== owner) throw Error("Unknown terminal session");
  if (op === "process_status") return summary(s);
  if (op === "process_stop") {
    stop(s);
    return { stopRequested: true };
  }
  if (op === "terminal_close") {
    s.child.stdin.end();
    return { inputClosed: true };
  }
  if (op === "terminal_input") {
    if (
      !s.running ||
      !s.child.stdin.writable ||
      s.child.stdin.writableLength > 16000 ||
      redactSensitive(a.line) !== a.line
    )
      throw Error("Input unavailable or sensitive");
    s.child.stdin.write(a.line + "\n");
    return { accepted: true };
  }
  if (op !== "terminal_read") throw Error("Unknown operation");
  const base = s.end - s.output.length,
    offset = Math.max(base, a.cursor);
  const block = s.output.slice(offset - base, offset - base + 4000);
  const safe = redactSensitive(s.output, 100000);
  const output = safe === s.output ? block : "[Output withheld: sensitive data detected]";
  return { ...summary(s), output, truncated: a.cursor < base, nextCursor: Math.min(s.end, offset + 4000) };
}
