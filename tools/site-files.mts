// Copies the static shell around the compiled browser entry.

import { cp, mkdir, rm, copyFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';

const projectRoot = resolve(import.meta.dirname, '..');
const outputRoot = resolve(projectRoot, 'dist');

function projectPath(relativePath: string): string {
  return resolve(projectRoot, relativePath);
}

/**
 * The site gets the reviewed sheets and nothing else. Underscore folders under
 * `assets/` are raw PixelLab downloads and unreviewed candidates — `.gitignore`
 * already refuses them, and copying the tree wholesale put 3.3 MB of them back
 * into every deploy, two thirds of the whole site. The manifest is TypeScript
 * and is already compiled into the bundle.
 */
function shipped(source: string): boolean {
  const parts = relative(projectPath('assets'), source).split(/[\\/]/);
  return !parts.some((part) => part.startsWith('_')) && !source.endsWith('.ts');
}

async function prepare(): Promise<void> {
  await rm(outputRoot, { recursive: true, force: true });
  await mkdir(resolve(outputRoot, 'src'), { recursive: true });
}

async function copyStaticFiles(): Promise<void> {
  await copyFile(projectPath('index.html'), resolve(outputRoot, 'index.html'));
  await cp(projectPath('assets'), resolve(outputRoot, 'assets'), { recursive: true, filter: shipped });
  await cp(projectPath('vendor'), resolve(outputRoot, 'vendor'), { recursive: true });
  await copyFile(projectPath('.nojekyll'), resolve(outputRoot, '.nojekyll'));
  await mkdir(resolve(outputRoot, 'tools'), { recursive: true });
  // The two dev pages: the viewport harness and the theme audition. Their
  // scripts are compiled beside the game by the build.
  for (const page of ['tools/viewport-qa.html', 'tools/theme-audition.html']) {
    await copyFile(projectPath(page), resolve(outputRoot, page));
  }
}

const command = process.argv[2];
if (command === 'prepare') {
  await prepare();
} else if (command === 'copy') {
  await copyStaticFiles();
} else {
  throw new Error("Expected 'prepare' or 'copy'.");
}
