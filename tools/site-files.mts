// Copies the static shell around the compiled browser entry.

import { cp, mkdir, rm, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const projectRoot = resolve(import.meta.dirname, '..');
const outputRoot = resolve(projectRoot, 'dist');

function projectPath(relativePath: string): string {
  return resolve(projectRoot, relativePath);
}

async function prepare(): Promise<void> {
  await rm(outputRoot, { recursive: true, force: true });
  await mkdir(resolve(outputRoot, 'src'), { recursive: true });
}

async function copyStaticFiles(): Promise<void> {
  await copyFile(projectPath('index.html'), resolve(outputRoot, 'index.html'));
  await cp(projectPath('assets'), resolve(outputRoot, 'assets'), { recursive: true });
  await cp(projectPath('vendor'), resolve(outputRoot, 'vendor'), { recursive: true });
  await copyFile(projectPath('.nojekyll'), resolve(outputRoot, '.nojekyll'));
  await mkdir(resolve(outputRoot, 'tools'), { recursive: true });
  await copyFile(
    projectPath('tools/viewport-qa.html'),
    resolve(outputRoot, 'tools/viewport-qa.html'),
  );
}

const command = process.argv[2];
if (command === 'prepare') {
  await prepare();
} else if (command === 'copy') {
  await copyStaticFiles();
} else {
  throw new Error("Expected 'prepare' or 'copy'.");
}
