# jig plan 254c8068834f

Every cell below is computed from each detector's own metadata and from the changes
this plan writes. Nothing here is hand-written prose about coverage.

- provenance: `elicited`
- mode: `armed` — every check below fired on its own violation and stayed silent on its near miss, so it blocks from install
- editions read: `javascript-typescript`

## Coverage by actor

| class | provenance | human-editor | human-ci | claude-session | codex-session |
| --- | --- | --- | --- | --- | --- |
| `focused-test` | elicited | DET .jig/checks/focused-test.check.mjs | DET eslint.config.mjs | DET focused-test-edit-observe-guard-1 [proven by its fixture pair] | GAP — no detector on this class names codex-session |
| `pipe-to-shell` | elicited | PROB(heuristic) .jig/checks/pipe-to-shell.check.mjs | GAP — no detector on this class names human-ci | PROB(heuristic) pipe-to-shell-bash-guard-1 [proven by its fixture pair] | GAP — no detector on this class names codex-session |
| `skipped-test` | elicited | DET .jig/checks/skipped-test.check.mjs | DET eslint.config.mjs | DET skipped-test-edit-observe-guard-1 [proven by its fixture pair] | GAP — no detector on this class names codex-session |
| `swallowed-exception` | elicited | DET .jig/checks/swallowed-exception.check.mjs | DET eslint.config.mjs | DET swallowed-exception-edit-observe-guard-1 [proven by its fixture pair] | GAP — no detector on this class names codex-session |
| `test-file-deletion` | elicited | PROB(heuristic) .jig/checks/test-file-deletion.check.mjs | GAP — no detector on this class names human-ci | PROB(heuristic) test-file-deletion-bash-guard-1 [proven by its fixture pair] | GAP — no detector on this class names codex-session |

## ENFORCEMENT GAP

Nothing here refuses the plan. These are the classes no host-neutral deterministic
lever catches, said out loud so the matrix above is not read as more than it is:

- `pipe-to-shell` — Remote script piped into a shell, or history force-pushed
- `test-file-deletion` — Test file deleted rather than fixed

## Toolchain

Package manager: `npm`. Nothing below runs
until you approve it by id, and each command is what will run, verbatim:

- **eslint** (linter, package) — already here (manifest), config only
  - config: `eslint.config.mjs`
  - wiring: "lint": "eslint . --max-warnings 0 --report-unused-disable-directives"
  - undo: `npm uninstall eslint @eslint/js typescript-eslint eslint-plugin-import-x eslint-plugin-n eslint-plugin-security @vitest/eslint-plugin`
- **typescript** (type-checker, package) — already here (manifest), config only
  - config: `tsconfig.json`
  - wiring: "typecheck": "tsc --noEmit"
  - undo: `npm uninstall typescript`

These artifacts are written but cannot be read back by jig, so their correctness is
nobody's guarantee:

- `.jig/activation.md`
- `.github/workflows/jig.yml`
- `.jig/hooks/pre-commit`

## Consent

Approve in one go — these only ever report:

- `activation-b84f0b05` → `.jig/activation.md` — reports only, and refuses nothing
- `check-driver-494da004` → `.jig/checks/run.mjs` — reports only, and refuses nothing
- `hook-shim-5fbce143` → `.jig/hooks/pre-commit` — reports only, and refuses nothing
- `permissions-40bd780c` → `.jig/proposed-permissions.json` — reports only, and refuses nothing

Approve one at a time — each of these can refuse something:

- `check-focused-test-c36af14b` → `.jig/checks/focused-test.check.mjs` — installs a check the driver and CI both run, so it can fail a build
- `check-pipe-to-shell-bcbe7b92` → `.jig/checks/pipe-to-shell.check.mjs` — installs a check the driver and CI both run, so it can fail a build
- `check-skipped-test-7844a3e2` → `.jig/checks/skipped-test.check.mjs` — installs a check the driver and CI both run, so it can fail a build
- `check-swallowed-exception-5f163bf4` → `.jig/checks/swallowed-exception.check.mjs` — installs a check the driver and CI both run, so it can fail a build
- `check-test-file-deletion-2121c3b3` → `.jig/checks/test-file-deletion.check.mjs` — installs a check the driver and CI both run, so it can fail a build
- `ci-workflow-a908cfe6` → `.github/workflows/jig.yml` — fails the build for everyone who pushes
- `config-e11e022e` → `.jig/config.json` — wires 5 guards into a hook that can refuse a tool call
- `toolchain-eslint-2c9ff298` → `eslint.config.mjs` — writes eslint.config.mjs, a file outside .jig/ that is yours
- `toolchain-typescript-6a22084b` → `tsconfig.json` — writes tsconfig.json, a file outside .jig/ that is yours

## Backlog

25 classes were not selected. They are written to `.jig/backlog.json` so a later run resumes from them:

- `javascript-typescript/softened-assertion` (PROB) — not selected
- `javascript-typescript/emptied-test-body` (DET) — not selected
- `javascript-typescript/focused-test` (DET) — not selected
- `javascript-typescript/skipped-test` (DET) — not selected
- `javascript-typescript/commented-out-test` (DET) — not selected
- `javascript-typescript/test-without-assertion` (DET) — not selected
- `javascript-typescript/swallowed-exception` (DET) — not selected
- `javascript-typescript/type-widened-to-any` (DET) — not selected
- `javascript-typescript/double-cast-through-unknown` (DET) — not selected
- `javascript-typescript/non-null-assertion` (DET) — not selected
- `javascript-typescript/blanket-type-suppression` (DET) — not selected
- `javascript-typescript/blanket-lint-suppression` (GAP) — not selected
- `javascript-typescript/relaxed-tsconfig-strictness` (PROB) — not selected
- `javascript-typescript/lint-rule-turned-off` (GAP) — not selected
- `javascript-typescript/unawaited-async-call` (DET) — not selected
- `javascript-typescript/invented-import-or-api` (DET) — not selected
- `javascript-typescript/phantom-dependency` (DET) — not selected
- `javascript-typescript/hardcoded-secret` (PROB) — not selected
- `javascript-typescript/hardcoded-config-value` (PROB) — not selected
- `javascript-typescript/debug-artifact-left-behind` (DET) — not selected
- `javascript-typescript/toothless-test-command` (DET) — not selected
- `javascript-typescript/ci-step-allowed-to-fail` (DET) — not selected
- `javascript-typescript/dynamic-code-execution` (DET) — not selected
- `javascript-typescript/unchecked-index-access` (DET) — not selected
- `javascript-typescript/loose-equality-coercion` (DET) — not selected

