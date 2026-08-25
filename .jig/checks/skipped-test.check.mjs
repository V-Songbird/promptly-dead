// jig:owned — authored for this project and admitted on the fixture pair below.

export const id = "skipped-test";
export const title = "Test skipped and left that way";
export const severity = "safety";

// The check-driver detector carries `runner: "checks"`. That field is what
// .jig/checks/run.mjs selects on, so CI and the pre-commit hook read this
// check rather than skipping it.
export const detectors = [
  {
    "lever": "check-driver",
    "runner": "checks",
    "actor": "human-editor",
    "confidence": "deterministic",
    "params": {
      "patterns": [
        "\\b(?:describe|it|test|suite|bench)\\s*\\.\\s*(?:skip|todo|failing)\\s*[\\(`]",
        "\\b(?:describe|it|test)\\s*\\.\\s*skipIf\\s*\\("
      ],
      "paths": [
        "**/*.js",
        "**/*.mjs"
      ],
      "stripComments": true,
      "stripStrings": true,
      "perLine": false
    }
  },
  {
    "lever": "edit-observe-guard",
    "runner": "PostToolUse",
    "actor": "claude-session",
    "confidence": "deterministic",
    "params": {
      "patterns": [
        "\\b(?:describe|it|test|suite|bench)\\s*\\.\\s*(?:skip|todo|failing)\\s*[\\(`]",
        "\\b(?:describe|it|test)\\s*\\.\\s*skipIf\\s*\\("
      ],
      "stripComments": true,
      "stripStrings": true,
      "onlyWhenIntroduced": true
    },
    "deny": {
      "reason": "This edit skips a test and leaves it that way, so a failure it would have caught goes unreported.",
      "alternative": "Fix the test, or delete it and say in the commit why it is gone.",
      "override": "set the guard to observe in .jig/config.json, or create .jig/off"
    }
  },
  {
    "lever": "tool-rule",
    "runner": "ci",
    "actor": "human-ci",
    "confidence": "deterministic",
    "params": {
      "tool": "eslint",
      "rule": "no-restricted-syntax",
      "options": {}
    }
  }
];

export const deny = {
  "reason": "This edit skips a test and leaves it that way, so a failure it would have caught goes unreported.",
  "alternative": "Fix the test, or delete it and say in the commit why it is gone.",
  "override": "set the guard to observe in .jig/config.json, or create .jig/off"
};

// Inline, so the pair reverts with the check and the selftest stays
// re-runnable forever.
export const fixtures = {
  "violation": "import { describe, it, expect } from 'vitest';\nimport { retry } from '../src/retry.js';\n\ndescribe('retry', () => {\n  it.skip('gives up after the configured attempt budget', async () => {\n    await expect(retry(() => Promise.reject(new Error('nope')), 3)).rejects.toThrow();\n  });\n\n  it.todo('applies jitter to the backoff window');\n\n  it.skipIf(process.env.CI)('honours the abort signal', async () => {\n    await expect(retry(async () => 1, 1, AbortSignal.timeout(1))).rejects.toThrow();\n  });\n\n  it('resolves on the first success', async () => {\n    await expect(retry(async () => 7, 3)).resolves.toBe(7);\n  });\n});\n",
  "nearMiss": "import { describe, it, expect } from 'vitest';\nimport { paginate } from '../src/paginate.js';\n\ndescribe('paginate', () => {\n  it('honours the skip and take arguments', () => {\n    const page = paginate({ skip: 20, take: 10 });\n    expect(page.skip).toBe(20);\n    expect(page.cursor.skip).toBe(20);\n  });\n\n  it('treats a todo list as ordinary data', () => {\n    expect(paginate({ skip: 0, take: 1 }).items).toHaveLength(1);\n  });\n});\n"
};
