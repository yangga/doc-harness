import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];

/** An empty HOME, so the developer's global git config (excludesFile, hooks, …) cannot leak in. */
const isolatedHome = mkdtempSync(join(tmpdir(), 'dh-home-'));
process.on('exit', () => {
  rmSync(isolatedHome, { recursive: true, force: true });
});

/**
 * The environment tests pass to git and to src/fs. It is an allowlist, not process.env minus a
 * few names: variables such as CI or GITHUB_BASE_REF change what findBaseRegistry returns, and
 * HOME brings in the global git config. Only what git needs to start is kept.
 */
export const testEnv: Readonly<Record<string, string | undefined>> = Object.freeze({
  PATH: process.env.PATH,
  ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}),
  HOME: isolatedHome,
  XDG_CONFIG_HOME: join(isolatedHome, '.config'),
  GIT_CONFIG_NOSYSTEM: '1',
  LANG: 'C',
  LC_ALL: 'C',
});

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', [...identity, '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    env: { ...testEnv },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function writeFile(root: string, path: string, content: string): void {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

export function commitAll(root: string, message: string): void {
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', message);
}

export function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), 'dh-test-'));
}

export function removeDir(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

export function initRepo(root: string): void {
  git(root, 'init', '-q', '-b', 'main');
}
