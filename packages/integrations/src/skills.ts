import type { FileSpec, InstructionInput } from "./types.js";

/** Folder name and skill name. Lowercase letters and hyphens, as Claude Code and Codex expect. */
export const WORKFLOW_SKILL_NAME = "aegis-workflow";

const DESCRIPTION =
  "AEGIS engineering workflow for this project. Use when writing, changing, debugging or reviewing code to plan, verify and report the work.";

/** YAML front matter that starts the SKILL.md file. The description is quoted so it stays valid YAML. */
export const WORKFLOW_SKILL_FRONT_MATTER = `---\nname: ${WORKFLOW_SKILL_NAME}\ndescription: "${DESCRIPTION}"\n---\n`;

/**
 * The body of the workflow skill. It holds the how (plan, change, verify, report), while the rules
 * file holds the what (specific mistakes to avoid). Skills are loaded on demand, so this text costs
 * nothing until the agent decides the task needs it.
 */
export function buildWorkflowSkill(input: InstructionInput): string {
  return [
    "# AEGIS engineering workflow",
    "",
    "Use this workflow whenever you write, change, debug or review code in this project.",
    "",
    "## Before you change anything",
    "",
    "1. Read the code you are about to change and the code that calls it. Do not guess how it works.",
    "2. State the goal and the smallest change that reaches it. If the request is ambiguous or risky, ask first.",
    "3. Find how this project builds, tests and lints (package scripts, CI configuration) and use those exact commands.",
    "4. Confirm that every package, function and API you plan to use exists in the version this project has installed. Check node_modules, the lockfile or the official documentation. Never invent names.",
    "",
    "## While you work",
    "",
    "- Keep the change small and on task. No unrelated refactors, renames or formatting changes.",
    "- Follow the style and patterns already in the code before introducing new ones.",
    "- Reproduce a bug with a failing test or a concrete command before fixing it. Fix the root cause, not the symptom.",
    "- Handle errors where they happen. Never leave an empty catch block or report success after a failure.",
    "- Validate input at the boundary. Never build SQL, shell commands or HTML from untrusted text.",
    "- Keep secrets out of code, logs, tests and commit messages. Do not read or edit .env files.",
    "- Add or update tests for behavior you change. Never skip, delete or loosen a test to get a pass.",
    "- Add a dependency only when it is needed, and check its exact name and that it is maintained.",
    "",
    "## After you change code",
    "",
    `1. Run the project's real checks: \`${input.checkCommand}\`, plus its own tests, type check and linter.`,
    "2. Read the output. A check that did not run is not a pass.",
    `3. If a check fails, find the root cause and fix it. You have ${input.maxAttempts} attempts per blocking finding, then report it honestly.`,
    "4. Review your own diff for unrelated changes, leftover debug code and secrets.",
    "",
    "## Final report",
    "",
    "End every task with these four parts.",
    "",
    "- Changed: what you changed and why.",
    "- Verified: which commands you ran and what they showed.",
    "- Not verified: what you could not check.",
    "- Risks: what could still go wrong.",
    "",
    "## Never",
    "",
    "- Claim something works without running it.",
    "- Disable a check, suppress a finding or bypass a hook (for example with --no-verify).",
    "- Force-push, delete data or publish a package without the user's explicit approval.",
    "",
  ].join("\n");
}

/** The skill file for one agent. `dir` is the agent's skills folder, for example .claude/skills. */
export function workflowSkillSpec(dir: string, input: InstructionInput): FileSpec {
  return {
    path: `${dir}/${WORKFLOW_SKILL_NAME}/SKILL.md`,
    mode: "owned",
    frontMatter: WORKFLOW_SKILL_FRONT_MATTER,
    body: buildWorkflowSkill(input),
    purpose: "AEGIS engineering workflow skill, loaded on demand (opt-in with --skills)",
  };
}
