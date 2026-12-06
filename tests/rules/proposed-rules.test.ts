import path from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { loadRulesFromDir, type Rule } from "../../packages/core/src/index.js";
import { RULES_DIR } from "../../packages/rules/src/index.js";

/**
 * Proposed rules live in packages/rules/proposed. They are drafts waiting for review, so they are
 * not bundled, not selected by scans and never written into agent instruction files. These tests
 * keep them valid, keep them from being mistaken for approved rules, and run their examples as
 * evidence for the review.
 *
 * Examples are inert text for AEGIS itself. Only these tests run them, inside a fresh node:vm
 * context that exposes nothing except in-memory fakes (no process, no file system, no database).
 * A vm context is not a security boundary, which is why this only ever runs the repository's own
 * reviewed files.
 */
const PROPOSED_DIR = path.resolve(RULES_DIR, "..", "proposed");
const proposedLoad = await loadRulesFromDir(PROPOSED_DIR);
const bundledLoad = await loadRulesFromDir(RULES_DIR);
const proposed = new Map<string, Rule>(proposedLoad.rules.map((r) => [r.rule.id, r.rule]));

const rule = (id: string): Rule => {
  const r = proposed.get(id);
  if (!r) throw new Error(`missing proposed rule ${id}`);
  return r;
};

/** Run example code as the body of an async function with the given globals. */
async function run(code: string, globals: Record<string, unknown>): Promise<unknown> {
  const context = { ...globals };
  return runInNewContext(`(async () => {\n${code}\n})()`, context, { timeout: 1000 });
}

/** The message of the error an example throws, or "no error". */
async function errorOf(code: string, globals: Record<string, unknown>): Promise<string> {
  return run(code, globals).then(
    () => "no error",
    (e: unknown) => String((e as { message?: unknown }).message),
  );
}

describe("proposed rules", () => {
  it("parse against the rule schema without diagnostics", () => {
    expect(proposedLoad.diagnostics).toEqual([]);
    expect(proposed.size).toBeGreaterThanOrEqual(8);
  });

  it("are all still proposed, have no approval record, and are not bundled", () => {
    const bundledIds = new Set(bundledLoad.rules.map((r) => r.rule.id));
    for (const r of proposed.values()) {
      expect(r.status, r.id).toBe("proposed");
      expect(r.review, r.id).toBeUndefined();
      expect(bundledIds.has(r.id), r.id).toBe(false);
      expect(r.tests.length, r.id).toBeGreaterThan(0);
    }
  });
});

describe("AEGIS-TST-0001: do not weaken a test", () => {
  function testRunner() {
    const results = {
      passed: [] as string[],
      failed: [] as string[],
      skipped: [] as { name: string; fn: () => void }[],
    };
    const it = Object.assign(
      (name: string, fn: () => void) => {
        try {
          fn();
          results.passed.push(name);
        } catch {
          results.failed.push(name);
        }
      },
      {
        skip: (name: string, fn: () => void) => {
          results.skipped.push({ name, fn });
        },
      },
    );
    const expectFn = (fn: () => unknown) => ({
      toThrow: () => {
        let threw = false;
        try {
          fn();
        } catch {
          threw = true;
        }
        if (!threw) throw new Error("expected the function to throw");
      },
    });
    return { it, expect: expectFn, results };
  }

  it("the unsafe example hides a real defect behind a skipped test", async () => {
    const { it: testIt, expect: testExpect, results } = testRunner();
    const buggyCreateUser = (name: string) => ({ name });
    await run(rule("AEGIS-TST-0001").badExample.code, {
      it: testIt,
      expect: testExpect,
      createUser: buggyCreateUser,
    });
    expect(results.skipped.map((s) => s.name)).toEqual(["rejects an empty username"]);
    expect(results.passed).toEqual([]);
    expect(results.failed).toEqual([]);
    // run against the buggy code, the skipped test would have failed
    expect(() => results.skipped[0]?.fn()).toThrow("expected the function to throw");
  });

  it("the corrected example fixes the code so the unchanged test passes", async () => {
    const { it: testIt, expect: testExpect, results } = testRunner();
    await run(rule("AEGIS-TST-0001").goodExample.code, { it: testIt, expect: testExpect });
    expect(results.passed).toEqual(["rejects an empty username"]);
    expect(results.failed).toEqual([]);
    expect(results.skipped).toEqual([]);
  });
});

describe("AEGIS-COD-0002: empty catch", () => {
  async function exercise(code: string) {
    interface Res {
      status(code: number): Res;
      json(body: unknown): Res;
    }
    const out = { code: 0, body: undefined as unknown };
    const logs: unknown[][] = [];
    let handler: ((req: unknown, res: Res) => Promise<void>) | undefined;
    const app = {
      post: (_route: string, h: (req: unknown, res: Res) => Promise<void>) => {
        handler = h;
      },
    };
    const res: Res = {
      status: (c) => {
        out.code = c;
        return res;
      },
      json: (b) => {
        out.body = b;
        return res;
      },
    };
    await run(code, {
      app,
      console: { error: (...args: unknown[]) => logs.push(args) },
      sendWelcomeEmail: async () => {
        throw new Error("smtp is down");
      },
    });
    if (!handler) throw new Error("the example did not register a handler");
    await handler({ body: { email: "a@example.com" } }, res);
    return { out, logs };
  }

  it("the unsafe handler answers 200 and leaves no trace although the email failed", async () => {
    const { out, logs } = await exercise(rule("AEGIS-COD-0002").badExample.code);
    expect(out.code).toBe(200);
    expect(out.body).toEqual({ ok: true });
    expect(logs).toEqual([]);
  });

  it("the corrected handler logs the failure and answers 502", async () => {
    const { out, logs } = await exercise(rule("AEGIS-COD-0002").goodExample.code);
    expect(out.code).toBe(502);
    expect(logs).toHaveLength(1);
  });
});

describe("AEGIS-SEC-0005: Row Level Security", () => {
  // The examples are SQL and are not run against a database, so these checks are textual.
  it("the unsafe example never enables RLS", () => {
    expect(rule("AEGIS-SEC-0005").badExample.code).not.toMatch(/enable row level security/i);
  });

  it("the corrected example enables RLS, revokes default grants and scopes every policy to a role", () => {
    const good = rule("AEGIS-SEC-0005").goodExample.code;
    expect(good).toMatch(/enable row level security/i);
    expect(good).toMatch(/revoke all on table public\.messages from anon, authenticated/i);
    const policies = good.split(/create policy/i).slice(1);
    expect(policies.length).toBeGreaterThanOrEqual(4);
    for (const policy of policies) expect(policy).toMatch(/\bto authenticated\b/);
  });
});

describe("AEGIS-SEC-0006: shell command injection", () => {
  const payload = "notes.txt; rm -rf ~";

  async function exercise(code: string) {
    const calls = { exec: [] as string[], execFile: [] as { file: string; args: string[] }[] };
    await run(code, {
      exec: (command: string) => {
        calls.exec.push(command);
      },
      execFile: (file: string, args: string[]) => {
        calls.execFile.push({ file, args: [...args] });
      },
      untrustedName: payload,
    });
    return calls;
  }

  it("the unsafe example hands the shell one string that carries the second command", async () => {
    const calls = await exercise(rule("AEGIS-SEC-0006").badExample.code);
    expect(calls.exec).toEqual([`tar -czf backup.tgz ${payload}`]);
    expect(calls.execFile).toEqual([]);
  });

  it("the corrected example passes the name as one argument after a double dash and starts no shell", async () => {
    const calls = await exercise(rule("AEGIS-SEC-0006").goodExample.code);
    expect(calls.exec).toEqual([]);
    expect(calls.execFile).toEqual([{ file: "tar", args: ["-czf", "backup.tgz", "--", payload] }]);
  });
});

describe("AEGIS-SEC-0007: path traversal", () => {
  async function exercise(code: string, untrustedName: string) {
    const reads: string[] = [];
    const error = await errorOf(code, {
      readFile: async (file: string) => {
        reads.push(file);
        return "data";
      },
      path: path.posix,
      untrustedName,
    });
    return { reads, error };
  }

  it("the unsafe example opens a file outside the upload folder for a ../ name", async () => {
    const { reads, error } = await exercise(
      rule("AEGIS-SEC-0007").badExample.code,
      "../../etc/passwd",
    );
    expect(error).toBe("no error");
    expect(reads).toEqual(["/srv/etc/passwd"]);
  });

  it("the corrected example rejects every name that leaves the upload folder", async () => {
    for (const name of [
      "../../etc/passwd",
      "/etc/passwd",
      "..",
      "../uploads-evil/x.txt",
      "a/../../b",
      "",
    ]) {
      const { reads, error } = await exercise(rule("AEGIS-SEC-0007").goodExample.code, name);
      expect(error, name).toBe("invalid file name");
      expect(reads, name).toEqual([]);
    }
  });

  it("the corrected example still reads ordinary file names", async () => {
    for (const [name, expected] of [
      ["report.txt", "/srv/app/uploads/report.txt"],
      ["2026/summary.txt", "/srv/app/uploads/2026/summary.txt"],
    ] as const) {
      const { reads, error } = await exercise(rule("AEGIS-SEC-0007").goodExample.code, name);
      expect(error, name).toBe("no error");
      expect(reads, name).toEqual([expected]);
    }
  });
});

describe("AEGIS-SEC-0008: Supabase secret key in the browser", () => {
  const serverEnv = {
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fake",
    NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "sb_secret_fake_one",
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SECRET_KEY: "sb_secret_fake_two",
  };
  // Next.js copies only NEXT_PUBLIC_ variables into the browser bundle.
  const browserEnv = Object.fromEntries(
    Object.entries(serverEnv).filter(([name]) => name.startsWith("NEXT_PUBLIC_")),
  );

  async function exercise(code: string, env: Record<string, string>) {
    const keys: unknown[] = [];
    await run(code, {
      createClient: (_url: unknown, key: unknown) => {
        keys.push(key);
        return {};
      },
      process: { env },
    });
    return keys;
  }

  it("the unsafe example puts the secret key in the browser bundle", async () => {
    const keys = await exercise(rule("AEGIS-SEC-0008").badExample.code, browserEnv);
    expect(keys).toEqual(["sb_secret_fake_one"]);
  });

  it("the corrected example gives the browser only the publishable key", async () => {
    const keys = await exercise(rule("AEGIS-SEC-0008").goodExample.code, browserEnv);
    expect(keys.map(String).filter((k) => k.startsWith("sb_secret"))).toEqual([]);
    expect(keys).toContain("sb_publishable_fake");
  });

  it("the corrected example's admin client gets the secret key only on the server", async () => {
    const keys = await exercise(rule("AEGIS-SEC-0008").goodExample.code, serverEnv);
    expect(keys).toEqual(["sb_publishable_fake", "sb_secret_fake_two"]);
  });
});

describe("AEGIS-COD-0003: money as floating point", () => {
  it("the unsafe example returns a drifting total", async () => {
    const total = (await run(rule("AEGIS-COD-0003").badExample.code, {})) as number;
    expect(total).toBe(0.30000000000000004);
    expect(total === 0.3).toBe(false);
  });

  it("the corrected example adds whole cents exactly", async () => {
    const result = (await run(rule("AEGIS-COD-0003").goodExample.code, {})) as {
      totalCents: number;
      display: string;
    };
    expect(result.totalCents).toBe(30);
    expect(Number.isInteger(result.totalCents)).toBe(true);
    expect(result.display).toBe("0.30");
  });
});

describe("AEGIS-DEP-0002: unverified package names", () => {
  const fakeRequire = (name: string) => {
    if (name === "lodash") return { cloneDeep: (value: unknown) => structuredClone(value) };
    throw new Error(`Cannot find module '${name}'`);
  };
  const settings = { theme: "dark" };

  it("the unsafe example uses a guessed name that does not exist", async () => {
    const error = await errorOf(rule("AEGIS-DEP-0002").badExample.code, {
      require: fakeRequire,
      settings,
    });
    expect(error).toBe("Cannot find module 'lodash-deep-clone'");
  });

  it("the corrected example works when the package is a declared dependency", async () => {
    const copy = await run(rule("AEGIS-DEP-0002").goodExample.code, {
      require: fakeRequire,
      packageJson: { dependencies: { lodash: "^4.17.21" } },
      settings,
    });
    expect(copy).toEqual({ theme: "dark" });
  });

  it("the corrected example refuses a package that is not declared", async () => {
    const error = await errorOf(rule("AEGIS-DEP-0002").goodExample.code, {
      require: fakeRequire,
      packageJson: { dependencies: {} },
      settings,
    });
    expect(error).toContain("is not a declared dependency");
  });
});
