import type { ChildProcess } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { findBaseRegistry } from '../../src/fs/base-registry.ts';
import { checkRules } from '../../src/rules/ids.ts';
import { selftestCases, type SelftestCase } from '../../src/selftest/cases.ts';
import {
  createDefaultOnDiskRunner,
  runOnDiskBundleLayer,
  type OnDiskProcessResult,
  type OnDiskProcessRunner,
} from '../../src/selftest/on-disk.ts';
import { initRepo, makeTempDir, removeDir, testEnv } from '../helpers/git.ts';

const MAIN_ENTRY = fileURLToPath(new URL('../../src/main.ts', import.meta.url));

function findCase(name: string): SelftestCase {
  const found = selftestCases.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`missing selftest case: ${name}`);
  return found;
}

const okResult: OnDiskProcessResult = {
  exitCode: 0,
  signal: null,
  stdout: '',
  stderr: 'dh: base registry comparison skipped (no-commits)\n',
};

let cwd = '';

beforeEach(() => {
  cwd = makeTempDir();
  initRepo(cwd);
});

afterEach(() => {
  removeDir(cwd);
});

describe('runOnDiskBundleLayer (unit)', () => {
  it('evaluates pass, fail, coverage, and preserves deterministic order under concurrency', async () => {
    const cases: SelftestCase[] = [
      { name: 'baseline', expected: [] },
      {
        name: 'exact-hit',
        expected: [{ rule: 'config-invalid', file: 'tooling/doc-harness/config.json' }],
      },
      {
        name: 'mismatch',
        expected: [{ rule: 'config-invalid', file: 'tooling/doc-harness/config.json' }],
      },
    ];
    let call = 0;
    const runner: OnDiskProcessRunner = async () => {
      const id = call++;
      await new Promise((resolve) => setTimeout(resolve, id === 0 ? 30 : 5));
      if (id === 0) return okResult;
      if (id === 1) {
        return {
          exitCode: 1,
          signal: null,
          stdout: '',
          stderr:
            'dh: base registry comparison skipped (no-commits)\n' +
            'tooling/doc-harness/config.json:1 config-invalid 읽을 수 없음\n',
        };
      }
      return {
        exitCode: 1,
        signal: null,
        stdout: '',
        stderr: 'docs/policies/registry.json:1 registry-invalid 읽을 수 없음\n',
      };
    };

    const lines = await runOnDiskBundleLayer({
      cwd,
      env: testEnv,
      bundlePath: MAIN_ENTRY,
      cases,
      runner,
      concurrency: 3,
    });

    expect(lines).toHaveLength(cases.length + checkRules.length);
    expect(lines[0]).toEqual({ pass: true, name: 'baseline', expected: '-', actual: '-' });
    expect(lines[1]).toEqual({
      pass: true,
      name: 'exact-hit',
      expected: 'config-invalid@tooling/doc-harness/config.json',
      actual: 'config-invalid@tooling/doc-harness/config.json',
    });
    expect(lines[2]).toEqual({
      pass: false,
      name: 'mismatch',
      expected: 'config-invalid@tooling/doc-harness/config.json',
      actual: 'registry-invalid@docs/policies/registry.json',
    });

    const configCoverage = lines.find((entry) => entry.name === 'coverage:config-invalid');
    const otherCoverage = lines.find((entry) => entry.name === 'coverage:broken-link');
    expect(configCoverage).toEqual({
      pass: true,
      name: 'coverage:config-invalid',
      expected: 'config-invalid',
      actual: 'config-invalid',
    });
    expect(otherCoverage).toEqual({
      pass: false,
      name: 'coverage:broken-link',
      expected: 'broken-link',
      actual: '-',
    });
  });

  it('handles an empty cases list by emitting only coverage failures', async () => {
    const lines = await runOnDiskBundleLayer({
      cwd,
      env: testEnv,
      bundlePath: MAIN_ENTRY,
      cases: [],
      runner: () => Promise.resolve(okResult),
    });
    expect(lines).toHaveLength(checkRules.length);
    expect(lines.every((entry) => !entry.pass && entry.actual === '-')).toBe(true);
  });

  it('reports diagnostics for exit code mismatch, stdout, unexpected stderr, signal, and spawn error', async () => {
    const cases: SelftestCase[] = [
      { name: 'wrong-exit-on-pass', expected: [] },
      { name: 'wrong-exit-on-fail', expected: [{ rule: 'broken-link', file: 'docs/a.md' }] },
      { name: 'internal-exit-2', expected: [{ rule: 'broken-link', file: 'docs/a.md' }] },
      { name: 'stdout-present', expected: [] },
      { name: 'unexpected-stderr', expected: [] },
      { name: 'killed-by-signal', expected: [] },
      { name: 'spawn-error', expected: [] },
      { name: 'skip-no-commits-allowed-for-none', expected: [] },
      { name: 'skip-ref-not-found-rejected-for-none', expected: [] },
      { name: 'skip-shallow-rejected-for-none', expected: [] },
      {
        name: 'skip-rejected-for-found',
        baseRegistry: { kind: 'found', ref: 'main', registries: [null] },
        expected: [],
      },
      {
        name: 'skip-rejected-for-missing',
        baseRegistry: { kind: 'missing', reason: 'ref-not-found', refs: ['origin/main', 'main'] },
        expected: [],
      },
    ];
    const responses: OnDiskProcessResult[] = [
      { exitCode: 1, signal: null, stdout: '', stderr: '' },
      { exitCode: 0, signal: null, stdout: '', stderr: 'docs/a.md:1 broken-link broken\n' },
      { exitCode: 2, signal: null, stdout: '', stderr: 'dh: check: internal error\n' },
      { exitCode: 0, signal: null, stdout: 'noise\n', stderr: '' },
      { exitCode: 0, signal: null, stdout: '', stderr: 'warning: unexpected line\n' },
      { exitCode: null, signal: 'SIGTERM', stdout: '', stderr: '' },
      { exitCode: null, signal: null, stdout: '', stderr: '', error: new Error('ENOENT') },
      {
        exitCode: 0,
        signal: null,
        stdout: '',
        stderr: 'dh: base registry comparison skipped (no-commits)\n',
      },
      {
        exitCode: 0,
        signal: null,
        stdout: '',
        stderr: 'dh: base registry comparison skipped (ref-not-found)\n',
      },
      {
        exitCode: 0,
        signal: null,
        stdout: '',
        stderr: 'dh: base registry comparison skipped (shallow)\n',
      },
      {
        exitCode: 0,
        signal: null,
        stdout: '',
        stderr: 'dh: base registry comparison skipped (ref-not-found)\n',
      },
      {
        exitCode: 0,
        signal: null,
        stdout: '',
        stderr: 'dh: base registry comparison skipped (no-commits)\n',
      },
    ];
    let index = 0;
    const runner: OnDiskProcessRunner = () => {
      const next = responses[index++] ?? okResult;
      return Promise.resolve(next);
    };

    const lines = await runOnDiskBundleLayer({
      cwd,
      env: testEnv,
      bundlePath: MAIN_ENTRY,
      cases,
      runner,
      concurrency: 1,
    });

    expect(lines[0]).toEqual({
      pass: false,
      name: 'wrong-exit-on-pass',
      expected: '-',
      actual: 'exit=1',
    });
    expect(lines[1]).toEqual({
      pass: false,
      name: 'wrong-exit-on-fail',
      expected: 'broken-link@docs/a.md',
      actual: 'broken-link@docs/a.md,exit=0',
    });
    expect(lines[2]).toEqual({
      pass: false,
      name: 'internal-exit-2',
      expected: 'broken-link@docs/a.md',
      actual: 'exit=2,unexpected-stderr',
    });
    expect(lines[3]).toEqual({
      pass: false,
      name: 'stdout-present',
      expected: '-',
      actual: 'stdout-non-empty',
    });
    expect(lines[4]).toEqual({
      pass: false,
      name: 'unexpected-stderr',
      expected: '-',
      actual: 'unexpected-stderr',
    });
    expect(lines[5]).toEqual({
      pass: false,
      name: 'killed-by-signal',
      expected: '-',
      actual: 'signal=SIGTERM',
    });
    expect(lines[6]).toEqual({
      pass: false,
      name: 'spawn-error',
      expected: '-',
      actual: 'error=ENOENT',
    });
    expect(lines[7]).toEqual({
      pass: true,
      name: 'skip-no-commits-allowed-for-none',
      expected: '-',
      actual: '-',
    });
    expect(lines[8]).toEqual({
      pass: false,
      name: 'skip-ref-not-found-rejected-for-none',
      expected: '-',
      actual: 'unexpected-stderr',
    });
    expect(lines[9]).toEqual({
      pass: false,
      name: 'skip-shallow-rejected-for-none',
      expected: '-',
      actual: 'unexpected-stderr',
    });
    expect(lines[10]).toEqual({
      pass: false,
      name: 'skip-rejected-for-found',
      expected: '-',
      actual: 'unexpected-stderr',
    });
    expect(lines[11]).toEqual({
      pass: false,
      name: 'skip-rejected-for-missing',
      expected: '-',
      actual: 'unexpected-stderr',
    });
    // A declared rule whose case failed must not count as covered
    expect(lines.find((entry) => entry.name === 'coverage:broken-link')).toEqual({
      pass: false,
      name: 'coverage:broken-link',
      expected: 'broken-link',
      actual: '-',
    });
  });

  it('uses onDiskExpected for both case evaluation and rule coverage', async () => {
    const customCase: SelftestCase = {
      name: 'custom-override',
      expected: [
        { rule: 'config-invalid', file: 'tooling/doc-harness/config.json' },
        { rule: 'base-ref-missing', file: 'tooling/doc-harness/config.json' },
      ],
      onDiskExpected: [{ rule: 'config-invalid', file: 'tooling/doc-harness/config.json' }],
    };

    const lines = await runOnDiskBundleLayer({
      cwd,
      env: testEnv,
      bundlePath: MAIN_ENTRY,
      cases: [customCase],
      runner: () =>
        Promise.resolve({
          exitCode: 1,
          signal: null,
          stdout: '',
          stderr: 'tooling/doc-harness/config.json:1 config-invalid 읽을 수 없음\n',
        }),
    });

    expect(lines[0]).toEqual({
      pass: true,
      name: 'custom-override',
      expected: 'config-invalid@tooling/doc-harness/config.json',
      actual: 'config-invalid@tooling/doc-harness/config.json',
    });
    expect(lines.find((entry) => entry.name === 'coverage:config-invalid')?.pass).toBe(true);
    expect(lines.find((entry) => entry.name === 'coverage:base-ref-missing')?.pass).toBe(false);
  });

  it('materializes git repos, env vars, and gate args faithfully for all baseRegistry modes', async () => {
    const regA = '{ "domains": {}, "policies": [], "retired": [] }\n';
    const regB = '{ "domains": {}, "policies": [{ "key": "GREET-009" }], "retired": [] }\n';
    const cases: SelftestCase[] = [
      { name: 'none-default', baseRegistry: { kind: 'none' }, expected: [] },
      { name: 'gate-on', gate: true, expected: [] },
      {
        name: 'found-1',
        baseRegistry: { kind: 'found', ref: 'main', registries: [regA] },
        expected: [],
      },
      {
        name: 'found-1-null',
        baseRegistry: { kind: 'found', ref: 'main', registries: [null] },
        expected: [],
      },
      {
        name: 'found-2',
        baseRegistry: { kind: 'found', ref: 'main', registries: [regA, regB] },
        expected: [],
      },
      {
        name: 'found-3-non-null-tail',
        baseRegistry: { kind: 'found', ref: 'main', registries: [regA, null, '{ not json'] },
        expected: [],
      },
      {
        name: 'found-3-null-tail',
        baseRegistry: { kind: 'found', ref: 'main', registries: [regA, null, null] },
        expected: [],
      },
      {
        name: 'missing-ref',
        baseRegistry: { kind: 'missing', reason: 'ref-not-found', refs: ['origin/main', 'main'] },
        expected: [],
      },
      {
        name: 'missing-shallow',
        baseRegistry: { kind: 'missing', reason: 'shallow', refs: ['origin/main'] },
        expected: [],
      },
    ];

    const observed: {
      readonly args: readonly string[];
      readonly ci: string | undefined;
      readonly githubBaseRef: string | undefined;
      readonly nodePath: string | undefined;
      readonly baseResult: ReturnType<typeof findBaseRegistry>;
      readonly hasSampleRegistry: boolean;
    }[] = [];

    const runner: OnDiskProcessRunner = (workDir, args, env) => {
      const baseResult = findBaseRegistry({ root: workDir, baseRef: 'main', env });
      observed.push({
        args,
        ci: env.CI,
        githubBaseRef: env.GITHUB_BASE_REF,
        nodePath: env.NODE_PATH,
        baseResult,
        hasSampleRegistry: existsSync(join(workDir, 'docs/policies/registry.json')),
      });
      return Promise.resolve(
        baseResult.kind === 'skip'
          ? okResult
          : { exitCode: 0, signal: null, stdout: '', stderr: '' },
      );
    };

    const lines = await runOnDiskBundleLayer({
      cwd,
      env: { ...testEnv, CI: 'true', GITHUB_BASE_REF: 'develop', NODE_PATH: '/some/path' },
      bundlePath: MAIN_ENTRY,
      cases,
      runner,
      concurrency: 1,
    });

    expect(lines.slice(0, cases.length).every((entry) => entry.pass)).toBe(true);
    expect(observed).toHaveLength(cases.length);
    for (const item of observed) {
      expect(item.githubBaseRef).toBeUndefined();
      expect(item.nodePath).toBe('');
      expect(item.hasSampleRegistry).toBe(true);
    }

    expect(observed[0]?.args).toEqual(['check', '--fast']);
    expect(observed[0]?.ci).toBeUndefined();
    expect(observed[0]?.baseResult).toEqual({ kind: 'skip', reason: 'no-commits' });

    expect(observed[1]?.args).toEqual(['check', '--fast', '--gate', 'merge']);
    expect(observed[2]?.baseResult).toEqual({ kind: 'found', ref: 'main', registries: [regA] });
    expect(observed[3]?.baseResult).toEqual({ kind: 'found', ref: 'main', registries: [null] });
    expect(observed[4]?.baseResult).toEqual({
      kind: 'found',
      ref: 'main',
      registries: [regA, regB],
    });
    expect(observed[5]?.baseResult).toEqual({
      kind: 'found',
      ref: 'main',
      registries: [regA, '{ not json'],
    });
    expect(observed[6]?.baseResult).toEqual({
      kind: 'found',
      ref: 'main',
      registries: [regA, null],
    });

    expect(observed[7]?.ci).toBe('true');
    expect(observed[7]?.baseResult).toEqual({
      kind: 'missing',
      reason: 'ref-not-found',
      refs: ['origin/main', 'main'],
    });

    expect(observed[8]?.ci).toBe('true');
    expect(observed[8]?.baseResult).toEqual({
      kind: 'missing',
      reason: 'shallow',
      refs: ['origin/main'],
    });
  });

  it('rejects missing bundlePath when no custom runner is injected', async () => {
    await expect(
      runOnDiskBundleLayer({
        cwd,
        env: testEnv,
        bundlePath: join(cwd, 'does-not-exist.mjs'),
        cases: [],
      }),
    ).rejects.toThrow(/bundle not found/);
  });

  it('rejects TMPDIR inside cwd or inside the git repo root and cleans up the empty temp dir', async () => {
    const insideCwd = join(cwd, 'tmp-inside');
    mkdirSync(insideCwd, { recursive: true });
    await expect(
      runOnDiskBundleLayer({
        cwd,
        env: { ...testEnv, TMPDIR: insideCwd },
        bundlePath: MAIN_ENTRY,
        cases: [],
        runner: () => Promise.resolve(okResult),
      }),
    ).rejects.toThrow(/TMPDIR/);
    expect(readdirSync(insideCwd)).toEqual([]);

    const subCwd = join(cwd, 'packages', 'sub');
    const siblingTmp = join(cwd, 'repo-tmp');
    mkdirSync(subCwd, { recursive: true });
    mkdirSync(siblingTmp, { recursive: true });
    await expect(
      runOnDiskBundleLayer({
        cwd: subCwd,
        env: { ...testEnv, TMPDIR: siblingTmp },
        bundlePath: MAIN_ENTRY,
        cases: [],
        runner: () => Promise.resolve(okResult),
      }),
    ).rejects.toThrow(/TMPDIR/);
    expect(readdirSync(siblingTmp)).toEqual([]);

    // Also test via symlink pointing inside cwd
    const outside = makeTempDir();
    try {
      const linkToInside = join(outside, 'link-tmp');
      symlinkSync(insideCwd, linkToInside, 'dir');
      await expect(
        runOnDiskBundleLayer({
          cwd,
          env: { ...testEnv, TMPDIR: linkToInside },
          bundlePath: MAIN_ENTRY,
          cases: [],
          runner: () => Promise.resolve(okResult),
        }),
      ).rejects.toThrow(/TMPDIR/);
      expect(readdirSync(insideCwd)).toEqual([]);
    } finally {
      removeDir(outside);
    }
  });

  it('works outside a git repository and when TMPDIR is unset', async () => {
    const plain = makeTempDir();
    try {
      const envWithoutTmp: Record<string, string | undefined> = { ...testEnv };
      delete envWithoutTmp.TMPDIR;
      const lines = await runOnDiskBundleLayer({
        cwd: plain,
        env: envWithoutTmp,
        bundlePath: MAIN_ENTRY,
        cases: [{ name: 'baseline', expected: [] }],
        runner: () => Promise.resolve(okResult),
      });
      expect(lines[0]).toEqual({ pass: true, name: 'baseline', expected: '-', actual: '-' });
    } finally {
      removeDir(plain);
    }
  });

  it('captures spawn errors cleanly in createDefaultOnDiskRunner', async () => {
    const runner = createDefaultOnDiskRunner(MAIN_ENTRY);
    const result = await runner(join(cwd, 'no-such-dir'), ['check', '--fast'], { ...testEnv });
    expect(result.error).toBeInstanceOf(Error);
    expect(result.exitCode).toBeNull();
  });

  it('aborts sibling workers and leaves zero dh-selftest-on-disk-* directories on worker exception', async () => {
    const tmpBase = makeTempDir();
    try {
      const cases: SelftestCase[] = [
        { name: 'slow-case', expected: [] },
        {
          name: 'throwing-case',
          edit: () => {
            throw new Error('injected worker boom');
          },
          expected: [],
        },
        {
          name: 'queued-dedicated-1',
          baseRegistry: { kind: 'found', ref: 'main', registries: [null] },
          expected: [],
        },
        {
          name: 'queued-dedicated-2',
          baseRegistry: { kind: 'found', ref: 'main', registries: [null] },
          expected: [],
        },
      ];
      let runnerCalls = 0;
      const runner: OnDiskProcessRunner = async () => {
        runnerCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 60));
        return okResult;
      };

      await expect(
        runOnDiskBundleLayer({
          cwd,
          env: { ...testEnv, TMPDIR: tmpBase },
          bundlePath: MAIN_ENTRY,
          cases,
          runner,
          concurrency: 2,
        }),
      ).rejects.toThrow(/injected worker boom/);

      // Wait briefly to confirm no detached worker recreates temp dirs after rejection
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(runnerCalls).toBe(1);
      expect(
        readdirSync(tmpBase).filter((name) => name.startsWith('dh-selftest-on-disk-')),
      ).toEqual([]);
    } finally {
      removeDir(tmpBase);
    }
  });

  it('tracks active children, enforces per-case timeout, and enforces max output bytes in createDefaultOnDiskRunner', async () => {
    const scriptDir = makeTempDir();
    try {
      const hangScript = join(scriptDir, 'hang.mjs');
      writeFileSync(hangScript, 'setInterval(() => {}, 1000);\n', 'utf8');
      const activeForTimeout = new Set<ChildProcess>();
      const timeoutRunner = createDefaultOnDiskRunner(hangScript, {
        activeChildren: activeForTimeout,
        timeoutMs: 80,
      });
      const timeoutPromise = timeoutRunner(scriptDir, [], { ...testEnv });
      expect(activeForTimeout.size).toBe(1);
      const timeoutResult = await timeoutPromise;
      expect(activeForTimeout.size).toBe(0);
      expect(timeoutResult.error?.message).toMatch(/timed out after 80ms/);

      const floodScript = join(scriptDir, 'flood.mjs');
      writeFileSync(
        floodScript,
        'process.stdout.write("a".repeat(256)); process.stderr.write("b".repeat(256));\n',
        'utf8',
      );
      const activeForFlood = new Set<ChildProcess>();
      const floodRunner = createDefaultOnDiskRunner(floodScript, {
        activeChildren: activeForFlood,
        maxOutputBytes: 64,
      });
      const floodResult = await floodRunner(scriptDir, [], { ...testEnv });
      expect(activeForFlood.size).toBe(0);
      expect(floodResult.error?.message).toMatch(/output exceeded 64 bytes/);

      // Sibling worker exception kills active default-runner child process immediately and cleans up
      const tmpBase = makeTempDir();
      try {
        await expect(
          runOnDiskBundleLayer({
            cwd,
            env: { ...testEnv, TMPDIR: tmpBase },
            bundlePath: hangScript,
            cases: [
              { name: 'hanging-child', expected: [] },
              {
                name: 'sibling-throws',
                edit: () => {
                  throw new Error('kill hanging child');
                },
                expected: [],
              },
            ],
            concurrency: 2,
          }),
        ).rejects.toThrow(/kill hanging child/);
        expect(
          readdirSync(tmpBase).filter((name) => name.startsWith('dh-selftest-on-disk-')),
        ).toEqual([]);
      } finally {
        removeDir(tmpBase);
      }
    } finally {
      removeDir(scriptDir);
    }
  });
});

describe('runOnDiskBundleLayer (real child process via src/main.ts)', () => {
  it('passes a representative subset covering baseline, failure, gate, baseRegistry found/missing, and onDiskExpected', async () => {
    const subset: SelftestCase[] = [
      findCase('baseline: the sample project has no problems'),
      findCase('open-change-on-merge: an open change is left at the merge gate'),
      findCase('registry-key-dropped: a base policy is in neither policies nor retired'),
      findCase(
        'registry-key-dropped: a key retired in both base registries is gone (reported once)',
      ),
      findCase(
        'base registries: dropped nothing, an empty base, a key that became retired, an unreadable base',
      ),
      findCase('base-ref-missing: no candidate ref was found'),
      findCase('base-ref-missing: the clone is shallow'),
      findCase('base-ref-missing: config.json is unreadable too'),
      findCase('glossary-domain-folder: the file is not named after the folder'),
    ];

    const lines = await runOnDiskBundleLayer({
      cwd,
      env: testEnv,
      bundlePath: MAIN_ENTRY,
      cases: subset,
      concurrency: 3,
    });

    const caseLines = lines.slice(0, subset.length);
    expect(caseLines.filter((entry) => !entry.pass)).toEqual([]);
    expect(caseLines).toHaveLength(subset.length);
    // Verify cwd was never modified
    expect(readdirSync(cwd)).toEqual(['.git']);
    // Sanity check the onDiskExpected line specifically
    const unreadableLine = caseLines.find(
      (entry) => entry.name === 'base-ref-missing: config.json is unreadable too',
    );
    expect(unreadableLine).toEqual({
      pass: true,
      name: 'base-ref-missing: config.json is unreadable too',
      expected: 'config-invalid@tooling/doc-harness/config.json',
      actual: 'config-invalid@tooling/doc-harness/config.json',
    });
    expect(readFileSync(MAIN_ENTRY, 'utf8')).toContain('run(');
  }, 30_000);
});
