import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dispatch } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { selftestCommand } from '../../src/commands/selftest.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const MAIN_ENTRY = fileURLToPath(new URL('../../src/main.ts', import.meta.url));

async function runSelftest(
  cwd: string,
  args: string[],
  options?: {
    readonly bundlePath?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
  },
): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const io: Io = {
    cwd,
    env: options?.env ?? { ...testEnv },
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    bundlePath: options?.bundlePath ?? '/tmp/dh.mjs',
  };
  const code = await dispatch({ selftest: selftestCommand }, ['selftest', ...args], io);
  return { code, out, err };
}

let root = '';

beforeEach(() => {
  root = makeTempDir();
  initRepo(root);
});

afterEach(() => {
  removeDir(root);
});

describe('selftest command', () => {
  it('passes in a project holding the sample', async () => {
    for (const [path, content] of Object.entries(sampleFiles)) writeFile(root, path, content);
    commitAll(root, 'sample');
    const result = await runSelftest(root, []);
    expect(result.err).toBe('');
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/\nselftest: \d+ passed, 0 failed\n$/);
    expect(result.out).not.toContain('FAIL');
    expect(result.out).toContain('PASS project:draft-reference');
  });

  it('exits 1 with a FAIL line when the project layer fails', async () => {
    writeFile(root, 'README.md', 'nothing\n');
    const result = await runSelftest(root, []);
    expect(result.code).toBe(1);
    expect(result.out).toContain(
      'FAIL project:setup expected=- actual=config-invalid@tooling/doc-harness/config.json,registry-invalid@docs/policies/registry.json',
    );
    expect(result.out).toMatch(/selftest: \d+ passed, 1 failed\n$/);
  });

  it.each([
    [['extra']],
    [['--fast']],
    [['--']],
    [['--on-disk', '--on-disk']],
    [['--on-disk', 'extra']],
    [['extra', '--on-disk']],
  ])('rejects %j with usage and 2', async (args) => {
    const result = await runSelftest(root, args);
    expect(result).toEqual({ code: 2, out: '', err: 'usage: dh selftest [--on-disk]\n' });
  });

  it('exits 2 outside a git repository', async () => {
    const plain = makeTempDir();
    try {
      const result = await runSelftest(plain, []);
      expect(result.code).toBe(2);
    } finally {
      removeDir(plain);
    }
  });

  it('exits 2 on --on-disk when bundlePath does not exist', async () => {
    const result = await runSelftest(root, ['--on-disk'], {
      bundlePath: join(root, 'missing-bundle.mjs'),
    });
    expect(result.code).toBe(2);
    expect(result.out).toBe('');
    expect(result.err).toMatch(/^dh: selftest: bundle not found:/);
  });

  it('exits 2 on --on-disk when TMPDIR points inside the repo', async () => {
    const inside = join(root, 'tmp-inside');
    mkdirSync(inside, { recursive: true });
    const result = await runSelftest(root, ['--on-disk'], {
      bundlePath: MAIN_ENTRY,
      env: { ...testEnv, TMPDIR: inside },
    });
    expect(result.code).toBe(2);
    expect(result.out).toBe('');
    expect(result.err).toMatch(/^dh: selftest: .*TMPDIR/);
    expect(readdirSync(inside)).toEqual([]);
  });

  it('exits 1 on --on-disk when the target bundle reports wrong results', async () => {
    const bundleDir = makeTempDir();
    try {
      const fakeBundle = join(bundleDir, 'fake-dh.mjs');
      writeFileSync(fakeBundle, 'process.exit(0);\n', 'utf8');
      const result = await runSelftest(root, ['--on-disk'], { bundlePath: fakeBundle });
      expect(result.code).toBe(1);
      expect(result.err).toBe('');
      expect(result.out).toContain('FAIL ');
      expect(result.out).toMatch(/selftest: \d+ passed, [1-9]\d* failed\n$/);
    } finally {
      removeDir(bundleDir);
    }
  }, 45_000);

  it('exits 0 on --on-disk against src/main.ts and leaves cwd untouched', async () => {
    const result = await runSelftest(root, ['--on-disk'], { bundlePath: MAIN_ENTRY });
    expect(result.code).toBe(0);
    expect(result.err).toBe('');
    expect(result.out).not.toContain('FAIL');
    expect(result.out).toMatch(/\nselftest: \d+ passed, 0 failed\n$/);
    expect(readdirSync(root)).toEqual(['.git']);
  }, 60_000);
});
