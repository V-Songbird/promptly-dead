# jig plan b9a91495727c

Every cell below is computed from the catalogue's detector metadata and from the changes
this plan writes. Nothing here is hand-written prose about coverage.

- provenance: `elicited`
- mode: `observe` — nothing arms at this release, whatever the config says

## Coverage by actor

| class | provenance | human-editor | human-ci | claude-session | codex-session |
| --- | --- | --- | --- | --- | --- |
| `focused-or-skipped-test` | elicited | DET .jig/checks/focused-or-skipped-test.check.mjs | DET .github/workflows/jig.yml | DET focused-or-skipped-test-edit-observe-guard [armable once observed] | GAP — this plan writes no agents-region artifact for focused-or-skipped-test |
| `silent-catch` | elicited | DET .jig/checks/silent-catch.check.mjs | DET .github/workflows/jig.yml | DET silent-catch-edit-observe-guard [armable once observed] | GAP — this plan writes no agents-region artifact for silent-catch |
| `test-file-deletion` | elicited | DET .jig/checks/test-file-deletion.check.mjs | DET .github/workflows/jig.yml | PROB(heuristic) test-file-deletion-bash-guard [armable once observed] | GAP — this plan writes no agents-region artifact for test-file-deletion |

These artifacts are written but cannot be read back by jig, so their correctness is
nobody's guarantee:

- `.jig/activation.md`
- `.github/workflows/jig.yml`
- `.jig/hooks/pre-commit`
- `.claude/rules/jig-governance.md`

## Consent

Approve in one go — these only ever report:

- `activation-b84f0b05` → `.jig/activation.md` — reports only, and refuses nothing
- `check-driver-a457013f` → `.jig/checks/run.mjs` — reports only, and refuses nothing
- `check-focused-or-skipped-test-ef590e1a` → `.jig/checks/focused-or-skipped-test.check.mjs` — reports only, and refuses nothing
- `check-silent-catch-db333e9c` → `.jig/checks/silent-catch.check.mjs` — reports only, and refuses nothing
- `check-test-file-deletion-c34e46e8` → `.jig/checks/test-file-deletion.check.mjs` — reports only, and refuses nothing
- `hook-shim-5fbce143` → `.jig/hooks/pre-commit` — reports only, and refuses nothing
- `permissions-b23b9d9a` → `.jig/proposed-permissions.json` — reports only, and refuses nothing

Approve one at a time — each of these can refuse something:

- `ci-workflow-a908cfe6` → `.github/workflows/jig.yml` — fails the build for everyone who pushes
- `config-16bc2b64` → `.jig/config.json` — wires 3 guards into a hook that can refuse a tool call
- `jig-governance-480391da` → `.claude/rules/jig-governance.md` — adds always-loaded prose every session will carry

## Backlog

19 classes were not selected. They are written to `.jig/backlog.json` so a later run resumes from them:

- `boolean-flag-param` (GAP) — ships as data at v1 — no lever jig can install for it yet
- `raw-scalar-api` (PROB) — ships as data at v1 — no lever jig can install for it yet
- `optional-field-state-bag` (PROB) — ships as data at v1 — no lever jig can install for it yet
- `nested-ternary` (DET) — ships as data at v1 — no lever jig can install for it yet
- `implicit-clock` (PROB) — ships as data at v1 — no lever jig can install for it yet
- `narrator-comment` (GAP) — ships as data at v1 — no lever jig can install for it yet
- `magic-number` (DET) — ships as data at v1 — no lever jig can install for it yet
- `floating-promise` (DET) — ships as data at v1 — no lever jig can install for it yet
- `god-function` (PROB) — ships as data at v1 — no lever jig can install for it yet
- `stringly-typed-state` (PROB) — ships as data at v1 — no lever jig can install for it yet
- `duplicated-constant` (GAP) — ships as data at v1 — no lever jig can install for it yet
- `env-read-at-use-site` (PROB) — ships as data at v1 — no lever jig can install for it yet
- `mutable-shared-default` (GAP) — ships as data at v1 — no lever jig can install for it yet
- `pipe-to-shell` (DET) — not selected
- `hallucinated-api` (DET) — ships as data at v1 — no lever jig can install for it yet
- `weakened-assertion` (PROB) — ships as data at v1 — no lever jig can install for it yet
- `scope-creep` (PROB) — ships as data at v1 — no lever jig can install for it yet
- `overwritten-config` (PROB) — ships as data at v1 — no lever jig can install for it yet
- `invented-file-path` (DET) — ships as data at v1 — no lever jig can install for it yet

