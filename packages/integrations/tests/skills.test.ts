import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ADAPTERS } from "../src/adapters.js";
import { applyPlan, planFiles } from "../src/plan.js";
import {
  WORKFLOW_SKILL_FRONT_MATTER,
  WORKFLOW_SKILL_NAME,
  buildWorkflowSkill,
} from "../src/skills.js";
import { makeInput, withTempDir } from "./helpers.js";

const CLAUDE_SKILL = `.claude/skills/${WORKFLOW_SKILL_NAME}/SKILL.md`;
const CODEX_SKILL = `.agents/skills/${WORKFLOW_SKILL_NAME}/SKILL.md`;

describe("workflow skill", () => {
  it("is written only when skills are requested", async () => {
    const input = await makeInput();
    const without = [
      ...ADAPTERS["claude-code"].files(input, { hooks: true }),
      ...ADAPTERS.codex.files(input, { hooks: false }),
    ].map((s) => s.path);
    expect(without).not.toContain(CLAUDE_SKILL);
    expect(without).not.toContain(CODEX_SKILL);

    const claude = ADAPTERS["claude-code"].files(input, { hooks: false, skills: true });
    const codex = ADAPTERS.codex.files(input, { hooks: false, skills: true });
    expect(claude.map((s) => s.path)).toContain(CLAUDE_SKILL);
    expect(codex.map((s) => s.path)).toContain(CODEX_SKILL);
    expect(ADAPTERS["github-copilot"].files(input, { hooks: false, skills: true })).toHaveLength(1);
    expect(ADAPTERS.chatgpt.files(input, { hooks: false, skills: true })).toHaveLength(1);
  });

  it("has valid front matter and uses the project's own check command", async () => {
    const input = await makeInput();
    expect(WORKFLOW_SKILL_NAME).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(WORKFLOW_SKILL_FRONT_MATTER).toMatch(
      /^---\nname: aegis-workflow\ndescription: "[^"\n]{20,1000}"\n---\n$/,
    );
    const body = buildWorkflowSkill(input);
    expect(body).toContain(input.checkCommand);
    expect(body).toContain(`${input.maxAttempts} attempts`);
    for (const part of ["Changed:", "Verified:", "Not verified:", "Risks:"]) {
      expect(body).toContain(part);
    }
  });

  it("is created once and then reported as unchanged", async () => {
    await withTempDir(async (dir) => {
      const input = await makeInput();
      const specs = ADAPTERS["claude-code"]
        .files(input, { hooks: false, skills: true })
        .filter((s) => s.path === CLAUDE_SKILL);
      const first = await planFiles(dir, specs);
      expect(first.map((f) => f.action)).toEqual(["create"]);
      await applyPlan(dir, first);
      const text = await readFile(path.join(dir, ...CLAUDE_SKILL.split("/")), "utf8");
      expect(text.startsWith(WORKFLOW_SKILL_FRONT_MATTER)).toBe(true);
      expect((await planFiles(dir, specs)).map((f) => f.action)).toEqual(["unchanged"]);
    });
  });

  it("never overwrites a skill file of the same name that AEGIS did not write", async () => {
    await withTempDir(async (dir) => {
      const input = await makeInput();
      const specs = ADAPTERS["claude-code"]
        .files(input, { hooks: false, skills: true })
        .filter((s) => s.path === CLAUDE_SKILL);
      await mkdir(path.dirname(path.join(dir, ...CLAUDE_SKILL.split("/"))), { recursive: true });
      await writeFile(path.join(dir, ...CLAUDE_SKILL.split("/")), "my own skill\n");
      const plan = await planFiles(dir, specs);
      expect(plan.map((f) => f.action)).toEqual(["keep"]);
      await applyPlan(dir, plan);
      expect(await readFile(path.join(dir, ...CLAUDE_SKILL.split("/")), "utf8")).toBe(
        "my own skill\n",
      );
    });
  });
});
