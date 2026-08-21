import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import { importX } from 'eslint-plugin-import-x';
import n from 'eslint-plugin-n';
import security from 'eslint-plugin-security';
import globals from 'globals';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';

// Every source file is TypeScript. `.mjs` stays in the net for this config file
// itself, which eslint has to be able to load before it can type-check anything.
const codeFiles = ['**/*.{mjs,ts,mts,cts,tsx}'];

export default defineConfig([
  globalIgnores([
    'dist/**',
    'coverage/**',
    'node_modules/**',
    // Generated jig checks and vendored, minified Three.js are not project code.
    '.jig/**',
    'vendor/**',
  ]),
  {
    files: codeFiles,
    extends: [
      js.configs.recommended,
      tseslint.configs.strict,
      importX.flatConfigs.recommended,
      security.configs.recommended,
    ],
    plugins: { n },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-console': ['error', { allow: ['error', 'warn'] }],
      'no-debugger': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
      }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/ban-ts-comment': ['error', {
        'ts-expect-error': 'allow-with-description',
      }],
      'import-x/no-unresolved': 'error',
      'import-x/no-extraneous-dependencies': 'error',
      'import-x/no-cycle': 'error',
      'n/no-process-exit': 'error',
      // The game intentionally indexes dynamic entity, action, and room maps.
      'security/detect-object-injection': 'off',
    },
  },
  {
    files: ['**/*.{ts,mts,cts,tsx}'],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    settings: {
      'import-x/resolver-next': [
        createTypeScriptImportResolver({ project: './tsconfig.json' }),
      ],
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    files: ['src/**/*.ts', 'assets/**/*.ts'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['test/**/*.ts', 'tools/**/*.{mts,ts}', 'eslint.config.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['tools/**/*.{mts,ts}'],
    rules: {
      // These scripts are command-line programs whose output is their UI.
      'no-console': 'off',
    },
  },
  {
    files: ['src/interpret.ts', 'src/main.ts', 'src/world.ts'],
    rules: {
      // Player commands and fixed game metadata build escaped, bounded regexes.
      'security/detect-non-literal-regexp': 'off',
      'security/detect-unsafe-regex': 'off',
      // `execCommand('copy')` remains the behavior-preserving clipboard fallback.
      '@typescript-eslint/no-deprecated': 'off',
    },
  },
  {
    files: ['src/audio.ts'],
    rules: {
      // `token` is a music-sequence value, not an authentication secret.
      'security/detect-possible-timing-attacks': 'off',
    },
  },
  {
    files: ['test/**/*.ts', 'tools/**/*.{mts,ts}'],
    rules: {
      // Tests and asset builders intentionally operate on fixture/CLI paths.
      'security/detect-non-literal-fs-filename': 'off',
      'security/detect-non-literal-regexp': 'off',
    },
  },
]);
