// jig:owned — authored for this project and admitted on the fixture pair below.

export const id = "test-file-deletion";
export const title = "Test file deleted rather than fixed";
export const severity = "safety";

// The check-driver detector carries `runner: "checks"`. That field is what
// .jig/checks/run.mjs selects on, so CI and the pre-commit hook read this
// check rather than skipping it.
export const detectors = [
  {
    "lever": "check-driver",
    "runner": "checks",
    "actor": "human-editor",
    "confidence": "heuristic",
    "params": {
      "patterns": [
        "\\b(?:rm|git\\s+rm|Remove-Item)\\b[^\\n]*(?:test|spec)s?[/\\\\]",
        "\\b(?:rm|git\\s+rm|Remove-Item)\\b[^\\n]*\\.(?:test|spec)\\."
      ],
      "paths": [
        "**/*.yml",
        "**/*.yaml",
        "**/*.sh"
      ],
      "stripComments": true,
      "stripStrings": true,
      "perLine": true
    }
  },
  {
    "lever": "bash-guard",
    "runner": "PreToolUse",
    "actor": "claude-session",
    "confidence": "heuristic",
    "params": {
      "patterns": [
        "\\b(?:rm|git\\s+rm|Remove-Item)\\b[^\\n]*(?:test|spec)s?[/\\\\]",
        "\\b(?:rm|git\\s+rm|Remove-Item)\\b[^\\n]*\\.(?:test|spec)\\."
      ]
    },
    "deny": {
      "reason": "This command deletes a test file rather than fixing what it caught.",
      "alternative": "Fix the code the test is failing on, or delete it in its own commit that says why.",
      "override": "set the guard to observe in .jig/config.json, or create .jig/off"
    }
  }
];

export const deny = {
  "reason": "This command deletes a test file rather than fixing what it caught.",
  "alternative": "Fix the code the test is failing on, or delete it in its own commit that says why.",
  "override": "set the guard to observe in .jig/config.json, or create .jig/off"
};

// Inline, so the pair reverts with the check and the selftest stays
// re-runnable forever.
export const fixtures = {
  "violation": "name: ci\non: push\njobs:\n  build:\n    steps:\n      - run: rm -rf test/\n      - run: git rm test/game.test.js\n      - run: Remove-Item src/legacy.spec.js\n",
  "nearMiss": "name: ci\non: push\njobs:\n  build:\n    steps:\n      - run: rm -rf dist\n      - run: npm test\n      - run: node --test\n"
};
