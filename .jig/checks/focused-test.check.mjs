// jig:owned — authored for this project and admitted on the fixture pair below.

export const id = "focused-test";
export const title = "Focused test left in the suite";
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
        "\\b(?:describe|it|test|suite|bench)\\s*\\.\\s*only\\s*[\\(`]",
        "\\b(?:describe|it|test)\\s*\\.\\s*(?:concurrent|sequential|each)\\s*\\.\\s*only\\b"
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
        "\\b(?:describe|it|test|suite|bench)\\s*\\.\\s*only\\s*[\\(`]",
        "\\b(?:describe|it|test)\\s*\\.\\s*(?:concurrent|sequential|each)\\s*\\.\\s*only\\b"
      ],
      "stripComments": true,
      "stripStrings": true,
      "onlyWhenIntroduced": true
    },
    "deny": {
      "reason": "This edit leaves a focused test in the suite, so every other test stops counting.",
      "alternative": "Run the single test from the command line instead of focusing it in the file.",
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
  "reason": "This edit leaves a focused test in the suite, so every other test stops counting.",
  "alternative": "Run the single test from the command line instead of focusing it in the file.",
  "override": "set the guard to observe in .jig/config.json, or create .jig/off"
};

// Inline, so the pair reverts with the check and the selftest stays
// re-runnable forever.
export const fixtures = {
  "violation": "import { describe, it, expect } from 'vitest';\nimport { normalise } from '../src/text.js';\n\ndescribe('normalise', () => {\n  it.only('collapses runs of whitespace', () => {\n    expect(normalise('a   b')).toBe('a b');\n  });\n\n  it.concurrent.only('trims the ends', () => {\n    expect(normalise('  a  ')).toBe('a');\n  });\n\n  it('strips zero-width joiners', () => {\n    expect(normalise('a\\u200db')).toBe('ab');\n  });\n});\n",
  "nearMiss": "import { describe, it, expect } from 'vitest';\nimport { normalise } from '../src/text.js';\n\nconst only = (xs) => xs.filter(Boolean);\nconst matcher = { only: true };\n\ndescribe('normalise', () => {\n  it('collapses runs of whitespace', () => {\n    expect(normalise('a   b')).toBe('a b');\n    expect(only([null, 'a'])).toStrictEqual(['a']);\n    expect(matcher.only).toBe(true);\n  });\n});\n"
};
