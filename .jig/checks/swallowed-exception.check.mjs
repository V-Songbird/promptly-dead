// jig:owned — authored for this project and admitted on the fixture pair below.

export const id = "swallowed-exception";
export const title = "Exception caught and discarded";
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
        "catch\\s*(?:\\([^)]*\\))?\\s*\\{\\s*\\}",
        "\\.catch\\s*\\(\\s*(?:\\(\\s*[\\w$,\\s]*\\s*\\)|[\\w$]+)\\s*=>\\s*(?:\\{\\s*\\}|undefined|null|void 0)\\s*\\)",
        "catch\\s*\\([^)]*\\)\\s*\\{\\s*return\\s*(?:null|undefined|false|\\[\\s*\\]|\\{\\s*\\})\\s*;?\\s*\\}"
      ],
      "paths": [
        "**/*.js",
        "**/*.mjs"
      ],
      "stripComments": false,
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
        "catch\\s*(?:\\([^)]*\\))?\\s*\\{\\s*\\}",
        "\\.catch\\s*\\(\\s*(?:\\(\\s*[\\w$,\\s]*\\s*\\)|[\\w$]+)\\s*=>\\s*(?:\\{\\s*\\}|undefined|null|void 0)\\s*\\)",
        "catch\\s*\\([^)]*\\)\\s*\\{\\s*return\\s*(?:null|undefined|false|\\[\\s*\\]|\\{\\s*\\})\\s*;?\\s*\\}"
      ],
      "stripComments": false,
      "stripStrings": true,
      "onlyWhenIntroduced": true
    },
    "deny": {
      "reason": "This edit catches an error and discards it, so nothing downstream can tell the call failed.",
      "alternative": "Rethrow it, log it and rethrow, or return a value that is visibly degraded.",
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
      "rule": "no-empty",
      "options": {
        "allowEmptyCatch": false
      }
    }
  }
];

export const deny = {
  "reason": "This edit catches an error and discards it, so nothing downstream can tell the call failed.",
  "alternative": "Rethrow it, log it and rethrow, or return a value that is visibly degraded.",
  "override": "set the guard to observe in .jig/config.json, or create .jig/off"
};

// Inline, so the pair reverts with the check and the selftest stays
// re-runnable forever.
export const fixtures = {
  "violation": "import { readFile } from 'node:fs/promises';\n\nexport async function loadManifest(path) {\n  try {\n    return JSON.parse(await readFile(path, 'utf8'));\n  } catch (error) {\n    return null;\n  }\n}\n\nexport async function warmCache(paths, cache) {\n  for (const path of paths) {\n    try {\n      cache.set(path, await loadManifest(path));\n    } catch {}\n  }\n  await cache.flush().catch(() => {});\n}\n",
  "nearMiss": "import { readFile } from 'node:fs/promises';\n\nexport class ManifestError extends Error {}\n\nexport async function loadManifest(path, logger) {\n  try {\n    return JSON.parse(await readFile(path, 'utf8'));\n  } catch (error) {\n    logger.warn({ path, error }, 'manifest unreadable');\n    throw new ManifestError(`cannot read ${path}`, { cause: error });\n  } finally {\n  }\n}\n\nexport async function warmCache(paths, cache, logger) {\n  await Promise.all(paths.map((p) => loadManifest(p, logger))).catch((error) => {\n    logger.error(error);\n    throw error;\n  });\n}\n\nexport function stopQuietly(source) {\n  try { source?.stop?.(); } catch { /* already stopped */ }\n}\n"
};
