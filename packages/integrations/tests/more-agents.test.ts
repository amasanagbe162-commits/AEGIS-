import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ADAPTERS } from "../src/adapters.js";
import { applyPlan, planFiles } from "../src/plan.js";
import { makeInput, withTempDir } from "./helpers.js";

describe("Cursor adapter", () => {
  it("writes one always-applied rule file and nothing else", async () => {
    const input = await makeInput();
    const specs = ADAPTERS.cursor.files(input, { hooks: true, skills: true });
    expect(specs.map((s) => s.path)).toEqual([".cursor/rules/aegis.mdc"]);
    const [spec] = specs;
    expect(spec?.mode).toBe("owned");
    expect(spec?.frontMatter).toBe(
      "---\ndescription: AEGIS protection rules for AI-written code\nalwaysApply: true\n---\n",
    );
    expect(spec?.body).toContain(input.checkCommand);
    expect(ADAPTERS.cursor.enforcement).toBe("advisory");
  });

  it("is created once, reported as unchanged, and never overwrites a rule file it did not write", async () => {
    await withTempDir(async (dir) => {
      const input = await makeInput();
      const specs = ADAPTERS.cursor.files(input, { hooks: false });
      const first = await planFiles(dir, specs);
      expect(first.map((f) => f.action)).toEqual(["create"]);
      await applyPlan(dir, first);
      const text = await readFile(path.join(dir, ".cursor", "rules", "aegis.mdc"), "utf8");
      expect(text.startsWith("---\ndescription:")).toBe(true);
      expect((await planFiles(dir, specs)).map((f) => f.action)).toEqual(["unchanged"]);
    });
  });
});

describe("Gemini CLI adapter", () => {
  it("writes a marked block in GEMINI.md and nothing else", async () => {
    const input = await makeInput();
    const specs = ADAPTERS["gemini-cli"].files(input, { hooks: true, skills: true });
    expect(specs.map((s) => s.path)).toEqual(["GEMINI.md"]);
    expect(specs[0]?.mode).toBe("block");
    expect(ADAPTERS["gemini-cli"].enforcement).toBe("advisory");
  });

  it("keeps the user's own GEMINI.md unless asked, and leaves their text byte-identical", async () => {
    await withTempDir(async (dir) => {
      const { writeFile } = await import("node:fs/promises");
      const mine = "# My Gemini notes\n\nAlways answer in French.\n";
      await writeFile(path.join(dir, "GEMINI.md"), mine);
      const input = await makeInput();
      const specs = ADAPTERS["gemini-cli"].files(input, { hooks: false });

      const kept = await planFiles(dir, specs);
      expect(kept.map((f) => f.action)).toEqual(["keep"]);
      await applyPlan(dir, kept);
      expect(await readFile(path.join(dir, "GEMINI.md"), "utf8")).toBe(mine);

      const merged = await planFiles(dir, specs, { mergeExisting: true });
      await applyPlan(dir, merged);
      const text = await readFile(path.join(dir, "GEMINI.md"), "utf8");
      expect(text.startsWith(mine)).toBe(true);
      expect(text).toContain("AEGIS");
    });
  });
});
