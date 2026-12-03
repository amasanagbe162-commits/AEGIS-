/**
 * Claude Code PreToolUse guard.
 *
 * Claude Code runs this before a tool call and sends a JSON description on standard input. The
 * guard blocks a short list of dangerous shell commands and file accesses and lets everything
 * else through. It is a best-effort deny list, NOT a sandbox: a command can be written in many
 * ways, and a determined agent (or a script it writes) can reach the same effect another way.
 * Its job is to stop the common, accidental, irreversible mistakes and send the agent back to
 * the person.
 *
 * Everything here is a pure function, so every branch is easy to test. The guard fails open:
 * input it cannot read never blocks anything.
 */

/** The part of Claude Code's PreToolUse hook input that AEGIS uses. */
export interface PreToolInput {
  toolName: string;
  /** The shell command, for the Bash tool. */
  command?: string;
  /** The target file, for file tools. */
  filePath?: string;
  cwd?: string;
}

export interface PreToolDecision {
  /** 2 blocks the tool call (the message in `stderr` is shown to Claude). 0 lets it run. */
  exitCode: 0 | 2;
  stderr?: string;
  /** Short id of the guard that matched, for tests and logs. */
  guard?: string;
}

const MAX_INPUT_BYTES = 256 * 1024;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function pick(o: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = o[key];
    if (typeof value === "string" && value !== "") return value;
  }
  return undefined;
}

/** Parse the JSON that Claude Code sends on stdin. Returns undefined for anything unexpected. */
export function parsePreToolInput(text: string): PreToolInput | undefined {
  if (Buffer.byteLength(text, "utf8") > MAX_INPUT_BYTES) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  const o = asRecord(data);
  if (!o) return undefined;
  const toolName = typeof o["tool_name"] === "string" ? o["tool_name"] : "";
  if (toolName === "") return undefined;
  const toolInput = asRecord(o["tool_input"]) ?? {};
  const command = pick(toolInput, ["command"]);
  const filePath = pick(toolInput, ["file_path", "notebook_path", "path"]);
  const cwd = pick(o, ["cwd"]);
  return {
    toolName,
    ...(command ? { command } : {}),
    ...(filePath ? { filePath } : {}),
    ...(cwd ? { cwd } : {}),
  };
}

interface Hit {
  guard: string;
  reason: string;
}

const hit = (guard: string, reason: string): Hit => ({ guard, reason });

// ---------------------------------------------------------------------------------------------
// Shell commands
// ---------------------------------------------------------------------------------------------

const WRAPPERS = new Set(["sudo", "env", "command", "time", "nohup", "exec"]);

/** Words of one simple command, without quotes, wrappers such as sudo, or NAME=value prefixes. */
function words(segment: string): string[] {
  const tokens = segment
    .replace(/["'`]/g, "")
    .trim()
    .split(/\s+/)
    .filter((t) => t !== "");
  while (tokens.length > 0) {
    const first = tokens[0] ?? "";
    if (WRAPPERS.has(first) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) tokens.shift();
    else break;
  }
  return tokens;
}

const hasLetterFlag = (flag: string, letters: string): boolean =>
  new RegExp(`^-[A-Za-z]*[${letters}][A-Za-z]*$`).test(flag);

const BROAD_DELETE_TARGETS = new Set([
  "/",
  "/*",
  "~",
  "~/",
  "~/*",
  "$HOME",
  "$HOME/",
  "${HOME}",
  "${HOME}/",
  ".",
  "./",
  "..",
  "../",
  "*",
  "./*",
  ".git",
  ".git/",
]);

function checkRm(t: readonly string[]): Hit | undefined {
  if (t[0] !== "rm") return undefined;
  const args = t.slice(1);
  const flags = args.filter((a) => a.startsWith("-"));
  const recursive = flags.some((f) => f === "--recursive" || hasLetterFlag(f, "rR"));
  const force = flags.some((f) => f === "--force" || hasLetterFlag(f, "f"));
  if (!recursive || !force) return undefined;
  if (args.some((a) => BROAD_DELETE_TARGETS.has(a))) {
    return hit(
      "rm-broad-delete",
      "Recursive forced deletion of a root, home, current or parent folder (or everything in it) cannot be undone. Delete specific paths instead.",
    );
  }
  return undefined;
}

function checkGit(t: readonly string[]): Hit | undefined {
  if (t[0] !== "git") return undefined;
  const rest = t.slice(1);
  const forceFlag = (a: string) => a === "--force" || hasLetterFlag(a, "f");

  if (rest.includes("push") && rest.some((a) => forceFlag(a) || a.startsWith("--force-"))) {
    return hit(
      "git-force-push",
      "Force-pushing can overwrite other people's commits and cannot be undone from here. Ask the user to run it themselves if it is really needed.",
    );
  }
  if (
    (rest.includes("reset") && rest.includes("--hard")) ||
    (rest.includes("clean") && rest.some(forceFlag))
  ) {
    return hit(
      "git-discard-changes",
      "This discards uncommitted work. Ask the user before running it.",
    );
  }
  const hookable = ["commit", "push", "merge", "rebase", "cherry-pick", "am"];
  if (rest.some((a) => hookable.includes(a)) && rest.includes("--no-verify")) {
    return hit(
      "git-skip-hooks",
      "Skipping git hooks hides failing checks. Fix the failure instead of bypassing the check.",
    );
  }
  return undefined;
}

const PUBLISHERS = new Set(["npm", "pnpm", "yarn", "bun", "cargo"]);

function checkPublish(t: readonly string[]): Hit | undefined {
  if (!PUBLISHERS.has(t[0] ?? "")) return undefined;
  const rest = t.slice(1);
  if (rest.includes("publish") && !rest.includes("--dry-run")) {
    return hit("publish", "Publishing is irreversible. Ask the user to publish it themselves.");
  }
  return undefined;
}

function checkChmod(t: readonly string[]): Hit | undefined {
  if (t[0] !== "chmod") return undefined;
  const rest = t.slice(1);
  const recursive = rest.some((a) => a === "--recursive" || hasLetterFlag(a, "R"));
  if (recursive && rest.includes("777")) {
    return hit(
      "chmod-recursive-777",
      "Making a whole tree world-writable is a security risk. Use the narrowest permission that works.",
    );
  }
  return undefined;
}

const SQL_CLIENTS = new Set(["psql", "mysql", "sqlite3", "supabase", "mongosh"]);
const DESTRUCTIVE_SQL = /\b(?:drop\s+(?:table|database|schema)|truncate\s+table)\b/i;

function checkSql(t: readonly string[], segment: string): Hit | undefined {
  if (!SQL_CLIENTS.has(t[0] ?? "") || !DESTRUCTIVE_SQL.test(segment)) return undefined;
  return hit(
    "destructive-sql",
    "This command drops or empties database objects. Ask the user before running it.",
  );
}

const PIPE_TO_SHELL = /\b(?:curl|wget)\b[^|;&\n]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/i;

function findBashHit(command: string): Hit | undefined {
  if (PIPE_TO_SHELL.test(command)) {
    return hit(
      "pipe-to-shell",
      "Piping a download straight into a shell runs unreviewed code. Download the file, read it, then decide with the user.",
    );
  }
  for (const segment of command.split(/&&|\|\||[;\n|]/)) {
    const t = words(segment);
    if (t.length === 0) continue;
    const found =
      checkRm(t) ?? checkGit(t) ?? checkPublish(t) ?? checkChmod(t) ?? checkSql(t, segment);
    if (found) return found;
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------

const READ_TOOLS = new Set(["Read"]);
const WRITE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const EXAMPLE_ENV = /\.(?:example|sample|template|dist|defaults?)$/;
const LOCKFILES = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "cargo.lock",
  "poetry.lock",
  "composer.lock",
  "gemfile.lock",
]);

function isSecretFile(base: string): boolean {
  if (base === ".env" || (base.startsWith(".env.") && !EXAMPLE_ENV.test(base))) return true;
  if (/\.(?:pem|key|p12|pfx)$/.test(base)) return true;
  return (
    (base.startsWith("id_rsa") || base.startsWith("id_ed25519")) && !base.endsWith(".pub")
  );
}

function findFileHit(toolName: string, filePath: string): Hit | undefined {
  const reading = READ_TOOLS.has(toolName);
  const writing = WRITE_TOOLS.has(toolName);
  if (!reading && !writing) return undefined;

  const normalized = filePath.replace(/\\/g, "/");
  const base = (normalized.split("/").pop() ?? "").toLowerCase();

  if (isSecretFile(base)) {
    return reading
      ? hit(
          "secret-file-read",
          "Secret files such as .env must not be read into the conversation. Ask the user for the variable names, or read the example file.",
        )
      : hit(
          "secret-file-write",
          "Secret files such as .env and key files are never edited by the agent. Tell the user what needs to change.",
        );
  }
  if (writing && /(^|\/)\.git\//.test(normalized)) {
    return hit(
      "git-internals",
      "Files inside .git must not be edited by hand. Use git commands, and ask the user before anything destructive.",
    );
  }
  if (writing && LOCKFILES.has(base)) {
    return hit(
      "lockfile-edit",
      "Lockfiles are not edited by hand. Change dependencies with the package manager and review the resulting diff.",
    );
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Decision
// ---------------------------------------------------------------------------------------------

function findHit(input: PreToolInput): Hit | undefined {
  if (input.toolName === "Bash") return input.command ? findBashHit(input.command) : undefined;
  return input.filePath ? findFileHit(input.toolName, input.filePath) : undefined;
}

/**
 * Decide what the PreToolUse guard does. Exit code 2 blocks the tool call and shows the message to
 * Claude. The message never repeats the command or path, so a secret inside it cannot be echoed.
 */
export function decidePreTool(input: PreToolInput): PreToolDecision {
  const found = findHit(input);
  if (!found) return { exitCode: 0 };
  const name = input.toolName.replace(/[^A-Za-z0-9_.:-]/g, "?").slice(0, 40);
  return {
    exitCode: 2,
    guard: found.guard,
    stderr: [
      `AEGIS blocked this ${name} call (${found.guard}): ${found.reason}`,
      "Do not look for another way to do the same thing. Tell the user what you wanted to do and why, and let them decide or run it themselves.",
    ].join("\n"),
  };
}
