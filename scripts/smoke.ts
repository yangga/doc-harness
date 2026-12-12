// Runs dist/dh.mjs copied alone into an empty directory (no node_modules), as a project would.
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const bundle = `${root}dist/dh.mjs`;
const timeout = 10_000;
const failures: string[] = [];

function expectEqual(name: string, actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures.push(`${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

/** The values scripts/build.ts injected into this bundle. */
function builtWith(): { version: string; sourceCommit: string } {
  const parsed: unknown = JSON.parse(readFileSync(`${root}dist/build-info.json`, 'utf8'));
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'version' in parsed &&
    typeof parsed.version === 'string' &&
    'sourceCommit' in parsed &&
    typeof parsed.sourceCommit === 'string'
  ) {
    return { version: parsed.version, sourceCommit: parsed.sourceCommit };
  }
  throw new Error('dist/build-info.json is malformed; run pnpm build');
}

/** Runs the bundle with one output stream closed before it writes, like `dh rules | head -0`. */
function runWithClosedStream(
  closedStream: 'stdout' | 'stderr',
  copy: string,
  cwd: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [copy, ...args], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child[closedStream].destroy();
    const output = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr'] as const) {
      if (name !== closedStream) {
        child[name].setEncoding('utf8').on('data', (chunk: string) => {
          output[name] += chunk;
        });
      }
    }
    const timer = setTimeout(() => child.kill(), timeout);
    child.on('error', reject);
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status, ...output });
    });
  });
}

const dir = mkdtempSync(join(tmpdir(), 'dh-smoke-'));
try {
  const copy = join(dir, 'dh.mjs');
  copyFileSync(bundle, copy);
  expectEqual('shebang', readFileSync(copy, 'utf8').split('\n')[0], '#!/usr/bin/env node');
  expectEqual('executable', (statSync(bundle).mode & 0o111) !== 0, true);

  const run = (...args: string[]) =>
    spawnSync(process.execPath, [copy, ...args], { cwd: dir, encoding: 'utf8', timeout });

  const rules = run('rules');
  expectEqual('rules exit code', rules.status, 0);
  expectEqual('rules stderr', rules.stderr, '');
  expectEqual('rules line count', rules.stdout.split('\n').filter((l) => l !== '').length, 70);

  const injected = builtWith();
  const version = run('--version');
  expectEqual('--version exit code', version.status, 0);
  expectEqual('--version output', version.stdout, `${injected.version} ${injected.sourceCommit}\n`);

  const linkPath = join(dir, 'doc-harness-link');
  symlinkSync(copy, linkPath);
  const linkVersion = spawnSync(process.execPath, [linkPath, '--version'], {
    cwd: dir,
    encoding: 'utf8',
    timeout,
  });
  expectEqual('symlink --version exit code', linkVersion.status, 0);
  expectEqual('symlink --version stderr', linkVersion.stderr, '');
  expectEqual(
    'symlink --version output',
    linkVersion.stdout,
    `${injected.version} ${injected.sourceCommit}\n`,
  );

  const unknown = run('no-such-command');
  expectEqual('unknown command exit code', unknown.status, 2);

  const closed = await runWithClosedStream('stdout', copy, dir, ['rules']);
  expectEqual('rules with closed stdout exit code', closed.status, 0);
  expectEqual('rules with closed stdout stderr', closed.stderr, '');

  const repo = join(dir, 'repo');
  mkdirSync(repo);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
  );
  env.HOME = dir;
  env.XDG_CONFIG_HOME = join(dir, 'xdg');
  env.GIT_CONFIG_NOSYSTEM = '1';
  const init = spawnSync('git', ['init', '--quiet', '-b', 'main'], {
    cwd: repo,
    env,
    encoding: 'utf8',
    timeout,
  });
  expectEqual('git init exit code', init.status, 0);

  const violation = spawnSync(process.execPath, [copy, 'check', '--fast'], {
    cwd: repo,
    env,
    encoding: 'utf8',
    timeout,
  });
  expectEqual('check --fast violation exit code', violation.status, 1);
  expectEqual('check --fast violation stderr is not empty', violation.stderr !== '', true);
  const closedStderr = await runWithClosedStream('stderr', copy, repo, ['check', '--fast'], env);
  expectEqual('check --fast with closed stderr exit code', closedStderr.status, 1);
  expectEqual('check --fast with closed stderr stdout', closedStderr.stdout, '');
} finally {
  rmSync(dir, { recursive: true, force: true });
}

if (failures.length > 0) {
  process.stderr.write(`smoke: ${bundle}\n${failures.map((f) => `  FAIL ${f}\n`).join('')}`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    'smoke: dist/dh.mjs ok (rules 70 lines, --version, symlink, exit codes, closed stdout, closed stderr)\n',
  );
}
