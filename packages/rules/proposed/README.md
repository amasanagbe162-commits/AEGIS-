# Proposed rules

Rules in this folder are **drafts waiting for review**. They are deliberately outside `packages/rules/data`, so they are not bundled, not selected by `aegis scan`, and never written into agent instruction files.

## How a proposed rule becomes a bundled rule

1. Review it against every gate in `docs/rule-authoring.md` (examples correct, corrected example solves the problem, references legitimate, tests pass, and so on).
2. Add executable tests for its examples in `tests/rules/rule-examples.test.ts`, as the existing six rules have.
3. Fill in `status: approved` and the `review` block honestly, including whether the reviewer is a person or AI-assisted.
4. Move the file into `packages/rules/data/<category>/` and update the rule count asserted in `tests/rules/rule-examples.test.ts`.

`tests/rules/proposed-rules.test.ts` checks that every file here still parses against the rule schema and is still marked `proposed`.
