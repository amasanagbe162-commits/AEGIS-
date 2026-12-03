import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadRulesFromDir, type Rule } from "../../packages/core/src/index.js";
import { RULES_DIR } from "../../packages/rules/src/index.js";

/**
 * Proposed rules live in packages/rules/proposed. They are drafts waiting for review, so they are
 * not bundled, not selected by scans and never written into agent instruction files. These tests
 * keep them valid and keep them from being mistaken for approved rules.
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

describe("proposed rules", () => {
  it("parse against the rule schema without diagnostics", () => {
    expect(proposedLoad.diagnostics).toEqual([]);
    expect(proposed.size).toBeGreaterThanOrEqual(3);
  });

  it("are all still proposed, have no approval record, and are not bundled", () => {
    const bundledIds = new Set(bundledLoad.rules.map((r) => r.rule.id));
    for (const r of proposed.values()) {
      expect(r.status, r.id).toBe("proposed");
      expect(r.review, r.id).toBeUndefined();
      expect(bundledIds.has(r.id), r.id).toBe(false);
    }
  });
});

describe("AEGIS-TST-0001: do not weaken a test", () => {
  it("the unsafe example skips the test and the corrected example does not", () => {
    expect(rule("AEGIS-TST-0001").badExample.code).toMatch(/\.skip\(/);
    expect(rule("AEGIS-TST-0001").goodExample.code).not.toMatch(/\.skip\(|\.only\(/);
  });
});

describe("AEGIS-COD-0002: empty catch", () => {
  const emptyCatch = /catch\s*(\([^)]*\))?\s*\{\s*\}/;
  it("the unsafe example has an empty catch and the corrected example does not", () => {
    expect(rule("AEGIS-COD-0002").badExample.code).toMatch(emptyCatch);
    expect(rule("AEGIS-COD-0002").goodExample.code).not.toMatch(emptyCatch);
  });
});

describe("AEGIS-SEC-0005: Row Level Security", () => {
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
