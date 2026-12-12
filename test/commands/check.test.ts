import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { defaultConfig, type ProjectCheck } from '../../src/checks/config.ts';
import { dispatch, ExitCode, run } from '../../src/cli.ts';
import {
  checkCommand,
  PROJECT_CHECK_MAX_BUFFER,
  PROJECT_CHECK_TIMEOUT_MS,
  runProjectChecks,
} from '../../src/commands/check.ts';
import { harnessOwnedFiles } from '../../src/commands/harness-files.ts';
import type { Io } from '../../src/command.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import {
  commitAll,
  git,
  initRepo,
  makeTempDir,
  removeDir,
  testEnv,
  writeFile,
} from '../helpers/git.ts';

const skipNotice = (reason: string): string => `dh: base registry comparison skipped (${reason})\n`;
const registryPath = 'docs/policies/registry.json';
const configPath = 'tooling/doc-harness/config.json';
const BUNDLE_CONTENT = '#!/usr/bin/env node\nexport const sentinel = "dh-check-test";\n';
const GIT_HOOKS_WARNING_LINE =
  '.:1 doctor-git-hooks git 훅이 걸려 있지 않다(경고). lefthook 을 설치하고 lefthook install 을 실행한다\n';

const FULL_CHECK_TIMEOUT_MS = 20_000;

interface Result {
  code: number;
  out: string;
  err: string;
}

let workspace = '';
let root = '';
let bundlePath = '';

async function runCli(
  cwd: string,
  argv: readonly string[],
  env: Record<string, string | undefined> = {},
): Promise<Result> {
  let out = '';
  let err = '';
  const io: Io = {
    cwd,
    env: { ...testEnv, ...env },
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    bundlePath,
  };
  const code = await run(argv, io);
  return { code, out, err };
}

async function runCheck(
  cwd: string,
  args: string[],
  env: Record<string, string | undefined> = {},
): Promise<Result> {
  let out = '';
  let err = '';
  const io: Io = {
    cwd,
    env: { ...testEnv, ...env },
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    bundlePath,
  };
  const code = await dispatch({ check: checkCommand }, ['check', ...args], io);
  return { code, out, err };
}

function writeSample(): void {
  for (const [path, content] of Object.entries(sampleFiles)) writeFile(root, path, content);
}

async function initCommittedProject(name = 'project'): Promise<string> {
  const dir = join(workspace, name);
  const res = await runCli(workspace, ['init', dir]);
  expect(res.code).toBe(ExitCode.ok);
  commitAll(dir, 'initial');
  return dir;
}

function writeConfig(
  projectRoot: string,
  overrides: { checks?: readonly ProjectCheck[]; testGlobs?: readonly string[] },
): void {
  writeFile(
    projectRoot,
    configPath,
    `${JSON.stringify({ ...defaultConfig, ...overrides }, null, 2)}\n`,
  );
}

beforeEach(() => {
  workspace = makeTempDir();
  bundlePath = join(workspace, 'source-dh.mjs');
  writeFileSync(bundlePath, BUNDLE_CONTENT, 'utf8');
  root = join(workspace, 'sample');
  mkdirSync(root);
  initRepo(root);
});

afterEach(() => {
  removeDir(workspace);
});

describe('check command', () => {
  it('passes the sample on the main branch: nothing on stdout, a skip notice for the unborn base', async () => {
    writeSample();
    const noCommits = await runCheck(root, ['--fast']);
    expect(noCommits).toEqual({ code: 0, out: '', err: skipNotice('no-commits') });
    commitAll(root, 'sample');
    const onMain = await runCheck(root, ['--fast']);
    expect(onMain.code).toBe(0);
    expect(onMain.out).toBe('');
    expect(onMain.err).toBe('');
  });

  it(
    'passes full check after init across core, doctor, selftest, and config.checks while keeping git-hooks warning exit 0',
    async () => {
      const project = await initCommittedProject();
      writeConfig(project, {
        checks: [{ name: 'marker', run: 'printf ok > marker.txt', fast: false }],
      });

      const result = await runCheck(project, []);
      expect(result).toEqual({
        code: ExitCode.ok,
        out: '',
        err: GIT_HOOKS_WARNING_LINE,
      });
      expect(readFileSync(join(project, 'marker.txt'), 'utf8')).toBe('ok');
    },
    FULL_CHECK_TIMEOUT_MS,
  );

  it('prints sorted problems on stderr and exits 1, also from a subdirectory', async () => {
    writeSample();
    writeFile(root, 'docs/note.md', '[a](missing.md)\n[b](gone.md)\n');
    commitAll(root, 'sample');
    const first = await runCheck(root, ['--fast']);
    expect(first.err).toMatch(/^docs\/note\.md:1 broken-link .*\ndocs\/note\.md:2 broken-link /);
    expect(first.err.split('\n')).toHaveLength(3);
    expect(first.code).toBe(1);
    expect(first.out).toBe('');
    mkdirSync(join(root, 'docs/policies'), { recursive: true });
    expect(await runCheck(join(root, 'docs/policies'), ['--fast'])).toEqual(first);
  });

  it('judges open-change-on-merge with --gate merge in any argument order under --fast', async () => {
    writeSample();
    commitAll(root, 'sample');
    expect((await runCheck(root, ['--fast'])).code).toBe(0);
    const sampleGated = await runCheck(root, ['--gate', 'merge', '--fast']);
    expect(sampleGated.code).toBe(1);
    expect(sampleGated.err).toMatch(
      /^docs\/changes\/2026-12-05-add-ending\/.* open-change-on-merge /,
    );
    expect(sampleGated.err.split('\n')).toHaveLength(2);
    expect(await runCheck(root, ['--fast', '--gate', 'merge'])).toEqual(sampleGated);
  });

  it(
    'judges open-change-on-merge only with --gate merge for full check',
    async () => {
      const project = await initCommittedProject('gate-project');
      const opened = await runCli(project, ['change', 'new', 'open-task', '--title', '열린 변경']);
      expect(opened.code).toBe(ExitCode.ok);

      expect((await runCheck(project, ['--fast'])).code).toBe(ExitCode.ok);
      expect((await runCheck(project, [])).code).toBe(ExitCode.ok);

      const fastGate = await runCheck(project, ['--fast', '--gate', 'merge']);
      expect(fastGate.code).toBe(ExitCode.violation);
      expect(fastGate.out).toBe('');
      expect(fastGate.err).toMatch(
        /^docs\/changes\/\d{4}-\d{2}-\d{2}-open-task\/.* open-change-on-merge /,
      );

      const fullGate = await runCheck(project, ['--gate', 'merge']);
      expect(fullGate.code).toBe(ExitCode.violation);
      expect(fullGate.out).toBe('');
      expect(fullGate.err).toMatch(
        /^docs\/changes\/\d{4}-\d{2}-\d{2}-open-task\/.* open-change-on-merge /,
      );
      expect(fullGate.err).toContain(GIT_HOOKS_WARNING_LINE);
    },
    FULL_CHECK_TIMEOUT_MS,
  );

  it(
    'passes --fast but fails full check with doctor-harness-file-changed when a skill file is modified by one character',
    async () => {
      const project = await initCommittedProject('skill-drift');
      const skillPath = Object.keys(harnessOwnedFiles()).find((p) =>
        p.startsWith('.agents/skills/'),
      );
      expect(skillPath).toBeDefined();
      if (skillPath === undefined) return;

      const fullPath = join(project, skillPath);
      writeFileSync(fullPath, `${readFileSync(fullPath, 'utf8')}!`, 'utf8');

      const fast = await runCheck(project, ['--fast']);
      expect(fast).toEqual({ code: ExitCode.ok, out: '', err: '' });

      const full = await runCheck(project, []);
      expect(full.code).toBe(ExitCode.violation);
      expect(full.out).toBe('');
      expect(full.err).toContain(
        `${skillPath}:1 doctor-harness-file-changed ${skillPath} 가 내장본과 다르다. dh doctor --fix 로 되돌린다\n`,
      );
    },
    FULL_CHECK_TIMEOUT_MS,
  );

  it(
    'fails full check with FAIL lines and selftest summary on stderr when project selftest fails, and continues running all stages',
    async () => {
      const project = await initCommittedProject('selftest-fail');
      writeConfig(project, {
        testGlobs: ['**'],
        checks: [{ name: 'after-selftest', run: 'echo ran-stage-4; exit 2', fast: false }],
      });

      const full = await runCheck(project, []);
      expect(full.code).toBe(ExitCode.violation);
      expect(full.out).toBe('');
      expect(full.err).toContain(' config-invalid ');
      expect(full.err).toContain(' doctor-adapter-missing ');
      expect(full.err).toContain('FAIL project:setup ');
      expect(full.err).not.toContain('PASS ');
      expect(full.err).toMatch(/selftest: \d+ passed, 1 failed\n/);
      expect(full.err).toContain('dh: check "after-selftest" failed (exit 2)\nran-stage-4\n');
      expect(full.err.indexOf(' config-invalid ')).toBeLessThan(
        full.err.indexOf(' doctor-adapter-missing '),
      );
      expect(full.err.indexOf(' doctor-adapter-missing ')).toBeLessThan(
        full.err.indexOf('FAIL project:setup '),
      );
      expect(full.err.indexOf('FAIL project:setup ')).toBeLessThan(
        full.err.indexOf('dh: check "after-selftest" failed (exit 2)'),
      );
    },
    FULL_CHECK_TIMEOUT_MS,
  );

  it(
    'respects config.checks fast: false (skipped in --fast, fails in full check)',
    async () => {
      const project = await initCommittedProject('checks-fast-false');
      writeConfig(project, {
        checks: [{ name: 'slow-fail', run: 'exit 1', fast: false }],
      });

      expect(await runCheck(project, ['--fast'])).toEqual({
        code: ExitCode.ok,
        out: '',
        err: '',
      });
      const slowFull = await runCheck(project, []);
      expect(slowFull.code).toBe(ExitCode.violation);
      expect(slowFull.out).toBe('');
      expect(slowFull.err).toContain('dh: check "slow-fail" failed (exit 1)\n');
    },
    FULL_CHECK_TIMEOUT_MS,
  );

  it(
    'respects config.checks fast: true (fails in both --fast and full check)',
    async () => {
      const project = await initCommittedProject('checks-fast-true');
      writeConfig(project, {
        checks: [{ name: 'fast-fail', run: 'exit 1', fast: true }],
      });
      const fastOnly = await runCheck(project, ['--fast']);
      expect(fastOnly).toEqual({
        code: ExitCode.violation,
        out: '',
        err: 'dh: check "fast-fail" failed (exit 1)\n',
      });
      const fastFull = await runCheck(project, []);
      expect(fastFull.code).toBe(ExitCode.violation);
      expect(fastFull.out).toBe('');
      expect(fastFull.err).toContain('dh: check "fast-fail" failed (exit 1)\n');
    },
    FULL_CHECK_TIMEOUT_MS,
  );

  it(
    'produces no output from passing config.checks',
    async () => {
      const project = await initCommittedProject('checks-silent-pass');
      writeConfig(project, {
        checks: [
          { name: 'noisy-fast', run: 'echo fast-out; echo fast-err >&2', fast: true },
          { name: 'noisy-slow', run: 'echo slow-out; echo slow-err >&2', fast: false },
        ],
      });

      expect(await runCheck(project, ['--fast'])).toEqual({
        code: ExitCode.ok,
        out: '',
        err: '',
      });
      const full = await runCheck(project, []);
      expect(full).toEqual({
        code: ExitCode.ok,
        out: '',
        err: GIT_HOOKS_WARNING_LINE,
      });
    },
    FULL_CHECK_TIMEOUT_MS,
  );

  it('runs all failing config.checks in order without stopping and forwards stdout/stderr to io.stderr', async () => {
    const project = await initCommittedProject('checks-multi-fail');
    writeConfig(project, {
      checks: [
        {
          name: 'first',
          run: "printf 'first-out'; printf 'first-err' >&2; exit 2",
          fast: true,
        },
        {
          name: 'middle-pass',
          run: 'echo ignored-out',
          fast: true,
        },
        {
          name: 'second',
          run: "printf 'second-out\\n'; printf 'second-err\\n' >&2; exit 5",
          fast: true,
        },
      ],
    });

    const result = await runCheck(project, ['--fast']);
    expect(result).toEqual({
      code: ExitCode.violation,
      out: '',
      err: [
        'dh: check "first" failed (exit 2)',
        'first-out',
        'first-err',
        'dh: check "second" failed (exit 5)',
        'second-out',
        'second-err',
        '',
      ].join('\n'),
    });
  });

  it('reports signal termination for config.checks', async () => {
    const project = await initCommittedProject('checks-signal');
    writeConfig(project, {
      checks: [{ name: 'sigterm', run: 'kill -TERM $$', fast: true }],
    });

    const result = await runCheck(project, ['--fast']);
    expect(result).toEqual({
      code: ExitCode.violation,
      out: '',
      err: 'dh: check "sigterm" failed (signal SIGTERM)\n',
    });
  });

  it('allows config.checks commands with output exceeding 2 MiB without ENOBUFS and enforces execution timeout', async () => {
    expect(PROJECT_CHECK_MAX_BUFFER).toBe(1 << 28);
    expect(PROJECT_CHECK_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);

    const project = await initCommittedProject('checks-large-output');
    writeConfig(project, {
      checks: [
        {
          name: 'large-output',
          run: `node -e "process.stdout.write('x'.repeat(2 * 1024 * 1024 + 1024))"`,
          fast: true,
        },
      ],
    });

    const largeRes = await runCheck(project, ['--fast']);
    expect(largeRes).toEqual({ code: ExitCode.ok, out: '', err: '' });

    let err = '';
    const io: Io = {
      cwd: project,
      env: testEnv,
      stdout: () => undefined,
      stderr: (text) => {
        err += text;
      },
      bundlePath,
    };
    const timedOut = runProjectChecks(
      project,
      [{ name: 'hang', run: 'exec node -e "setInterval(() => {}, 1000)"', fast: true }],
      io,
      { timeoutMs: 150 },
    );
    expect(timedOut).toBe(true);
    expect(err).toContain('dh: check "hang" failed (error:');
    expect(err).toContain('ETIMEDOUT');
  });

  it('strips GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, and GIT_PREFIX from config.checks environment', async () => {
    const project = await initCommittedProject('checks-clean-env');
    writeConfig(project, {
      checks: [
        {
          name: 'env-check',
          run: 'printf "%s" "ran:${GIT_DIR-unset}:${GIT_WORK_TREE-unset}:${GIT_INDEX_FILE-unset}:${GIT_PREFIX-unset}" > env-check.txt',
          fast: true,
        },
      ],
    });

    const result = await runCheck(project, ['--fast'], {
      GIT_DIR: '/tmp/decoy-git-dir',
      GIT_WORK_TREE: '/tmp/decoy-work-tree',
      GIT_INDEX_FILE: '/tmp/decoy-index',
      GIT_PREFIX: 'nested/',
    });
    expect(result).toEqual({ code: ExitCode.ok, out: '', err: '' });
    expect(readFileSync(join(project, 'env-check.txt'), 'utf8')).toBe(
      'ran:unset:unset:unset:unset',
    );
  });

  it('finds the base registry on main from a feature branch and reports a dropped key', async () => {
    writeSample();
    commitAll(root, 'sample');
    git(root, 'switch', '-q', '-c', 'feature');
    const registry = (sampleFiles[registryPath] ?? '').replace(
      /"retired": \[[^\]]*\]/,
      '"retired": []',
    );
    expect(registry).not.toContain('GREET-003');
    writeFile(root, registryPath, registry);
    const result = await runCheck(root, ['--fast']);
    expect(result.code).toBe(1);
    expect(result.err).toContain(
      `${registryPath}:1 registry-key-dropped 기준 registry(main)의 은퇴 키 GREET-003 가 retired 에서 사라졌다\n`,
    );
    expect(result.err).not.toContain('skipped');
  });

  it('reports base-ref-missing in CI when no base ref exists, and skips outside CI', async () => {
    writeSample();
    commitAll(root, 'sample');
    git(root, 'branch', '-m', 'work');
    const ci = await runCheck(root, ['--fast'], { CI: 'true' });
    expect(ci.code).toBe(1);
    expect(ci.err).toMatch(
      new RegExp(
        `^${configPath}:\\d+ base-ref-missing 기준 ref 를 찾지 못했다\\(찾아 본 것: origin/main, main\\)`,
      ),
    );
    expect(ci.err.split('\n')).toHaveLength(2);
    expect(await runCheck(root, ['--fast'])).toEqual({
      code: 0,
      out: '',
      err: skipNotice('ref-not-found'),
    });
  });

  it('does not look for a base registry when the config is unusable', async () => {
    writeSample();
    writeFile(root, configPath, '{');
    commitAll(root, 'broken config');
    git(root, 'branch', '-m', 'work');
    const result = await runCheck(root, ['--fast'], { CI: 'true' });
    expect(result.code).toBe(1);
    expect(result.err).toContain(' config-invalid ');
    expect(result.err).not.toContain('base-ref-missing');
    expect(result.err).not.toContain('skipped');
  });

  it.each([
    [['--bogus']],
    [['--fast', '--fast']],
    [['--gate']],
    [['--gate', 'other']],
    [['--gate', 'merge', '--gate', 'merge']],
    [['--gate', '--fast']],
    [['extra']],
    [['--fast', 'extra']],
  ])('rejects arguments %j with usage and exit 2', async (args) => {
    writeSample();
    expect(await runCheck(root, args)).toEqual({
      code: 2,
      out: '',
      err: 'usage: dh check [--fast] [--gate merge]\n',
    });
  });

  it('exits 2 through dispatch outside a git repository', async () => {
    const plain = makeTempDir();
    try {
      const result = await runCheck(plain, ['--fast'], { GIT_CEILING_DIRECTORIES: '' });
      expect(result.code).toBe(ExitCode.internal);
      expect(result.out).toBe('');
      expect(result.err).toMatch(/^dh: check: git rev-parse failed in .*not a git repository/);
    } finally {
      removeDir(plain);
    }
  });

  it('is registered in the real command table', async () => {
    let err = '';
    const io: Io = {
      cwd: root,
      env: testEnv,
      stdout: () => undefined,
      stderr: (text) => {
        err += text;
      },
      bundlePath,
    };
    expect(await run(['check', '--bogus'], io)).toBe(ExitCode.internal);
    expect(err).toContain('usage: dh check');
  });
});
