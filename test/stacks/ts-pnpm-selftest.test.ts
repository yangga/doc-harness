import { execFileSync, type SpawnSyncReturns } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CONFIG_PATH, defaultConfig, type Config } from '../../src/checks/config.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { stackConfig } from '../../src/commands/harness-files.ts';
import { memoryView } from '../../src/fs/memory.ts';
import { diskView } from '../../src/fs/view.ts';
import {
  TS_PNPM_SELFTEST_CASES,
  classifySpawnResult,
  copyProjectToTemp,
  defaultCommandRunner,
  formatStackSelftest,
  runTsPnpmSelftest,
  type CommandRunner,
  type TsPnpmSelftestCase,
} from '../../src/stacks/ts-pnpm/selftest.ts';
import {
  commitAll,
  git,
  initRepo,
  makeTempDir,
  removeDir,
  testEnv,
  writeFile,
} from '../helpers/git.ts';

const BUNDLE_CONTENT = '#!/usr/bin/env node\nexport const sentinel = "dh-ts-selftest";\n';
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const STACK_TEMPLATE_DIR = join(REPO_ROOT, 'stacks/ts-pnpm');

async function runCli(
  cwd: string,
  argv: readonly string[],
  bundlePath: string,
  envOverride?: Readonly<Record<string, string | undefined>>,
): Promise<{ readonly code: number; readonly out: string; readonly err: string }> {
  let out = '';
  let err = '';
  const io: Io = {
    cwd,
    env: envOverride ?? testEnv,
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

function makeFakeProject(root: string, config: Config = stackConfig('ts-pnpm')): void {
  mkdirSync(root, { recursive: true });
  initRepo(root);
  writeFile(root, CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`);
  writeFile(
    root,
    'src/example.ts',
    'export function add(a: number, b: number): number {\n  return a + b;\n}\n',
  );
  mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), 'export default 1;\n', 'utf8');
  writeFile(root, '.gitignore', 'node_modules\ndist\ncoverage\n');
  commitAll(root, 'init');
}

function sampleOutputForCase(testCase: TsPnpmSelftestCase): string {
  switch (testCase.name) {
    case 'explicit-any':
      return `${testCase.file}: 1:35 error @typescript-eslint/no-explicit-any\n`;
    case 'type-assertion':
      return `${testCase.file}: 2:10 error @typescript-eslint/consistent-type-assertions\n`;
    case 'ts-ignore':
      return `${testCase.file}: 1:1 error @typescript-eslint/ban-ts-comment\n`;
    case 'unused-file':
      return `Unused files (1)\n${testCase.file}\n`;
    case 'type-coverage-drop':
      return 'The type coverage rate(98.41%) is lower than the target(100%).\n';
    default:
      return '';
  }
}

describe('classifySpawnResult and defaultCommandRunner', () => {
  it('classifies pass, exit failure, signal, error, and no-status results with combined output', () => {
    const base: SpawnSyncReturns<string> = {
      pid: 1,
      output: [null, 'out\n', 'err\n'],
      stdout: 'out\n',
      stderr: 'err\n',
      status: 0,
      signal: null,
    };

    expect(classifySpawnResult(base)).toEqual({
      ok: true,
      exitFailure: false,
      detail: 'pass',
      output: 'out\n\nerr\n',
    });
    expect(classifySpawnResult({ ...base, status: 2, stdout: 'bad', stderr: '' })).toEqual({
      ok: false,
      exitFailure: true,
      detail: 'fail(exit=2)',
      output: 'bad',
    });
    expect(
      classifySpawnResult({ ...base, status: null, signal: 'SIGTERM', stdout: '', stderr: '' }),
    ).toEqual({
      ok: false,
      exitFailure: false,
      detail: 'signal(SIGTERM)',
      output: '',
    });
    expect(
      classifySpawnResult({
        ...base,
        status: null,
        stdout: '',
        stderr: '',
        error: new Error('spawn ENOENT'),
      }),
    ).toEqual({
      ok: false,
      exitFailure: false,
      detail: 'error(spawn ENOENT)',
      output: '',
    });
    expect(
      classifySpawnResult({ ...base, status: null, signal: null, stdout: '', stderr: '' }),
    ).toEqual({
      ok: false,
      exitFailure: false,
      detail: 'error(no-status)',
      output: '',
    });
  });

  it('executes lightweight shell commands via defaultCommandRunner', () => {
    const dir = makeTempDir();
    try {
      const pass = defaultCommandRunner('node -e "process.exit(0)"', dir, testEnv);
      expect(pass).toEqual({ ok: true, exitFailure: false, detail: 'pass', output: '' });

      const fail = defaultCommandRunner(
        'node -e "console.error(\'boom\'); process.exit(1)"',
        dir,
        testEnv,
      );
      expect(fail).toEqual({
        ok: false,
        exitFailure: true,
        detail: 'fail(exit=1)',
        output: 'boom\n',
      });

      const missingCwd = defaultCommandRunner(
        'node -e "process.exit(0)"',
        join(dir, 'nope'),
        testEnv,
      );
      expect(missingCwd.ok).toBe(false);
      expect(missingCwd.exitFailure).toBe(false);
      expect(missingCwd.detail).toContain('error(');

      if (process.platform !== 'win32') {
        const signaled = defaultCommandRunner('kill -TERM $$', dir, testEnv);
        expect(signaled).toEqual({
          ok: false,
          exitFailure: false,
          detail: 'signal(SIGTERM)',
          output: '',
        });
      }
    } finally {
      removeDir(dir);
    }
  });
});

describe('copyProjectToTemp', () => {
  let workspace = '';

  beforeEach(() => {
    workspace = makeTempDir();
  });

  afterEach(() => {
    removeDir(workspace);
  });

  it('copies regular files while skipping .git, dist, coverage, all-depth node_modules, symlinks, and special files, and symlinks root node_modules', () => {
    const projectDir = join(workspace, 'repo');
    const tempCopy = join(workspace, 'copy');
    mkdirSync(tempCopy, { recursive: true });
    makeFakeProject(projectDir);

    mkdirSync(join(projectDir, 'dist'), { recursive: true });
    writeFileSync(join(projectDir, 'dist', 'out.js'), 'x\n', 'utf8');
    mkdirSync(join(projectDir, 'coverage'), { recursive: true });
    writeFileSync(join(projectDir, 'coverage', 'lcov.info'), 'x\n', 'utf8');
    mkdirSync(join(projectDir, 'packages', 'sub', 'node_modules', 'dep'), { recursive: true });
    writeFileSync(
      join(projectDir, 'packages', 'sub', 'node_modules', 'dep', 'index.js'),
      'export default 2;\n',
      'utf8',
    );
    writeFileSync(join(projectDir, 'packages', 'sub', 'index.ts'), 'export const s = 1;\n', 'utf8');
    symlinkSync(join(projectDir, 'src', 'example.ts'), join(projectDir, 'root-link.ts'));
    symlinkSync(join(projectDir, 'src', 'example.ts'), join(projectDir, 'src', 'nested-link.ts'));
    if (process.platform !== 'win32') {
      execFileSync('mkfifo', [join(projectDir, 'src', 'pipe-entry')]);
    }

    const copied = copyProjectToTemp(projectDir, tempCopy);
    expect(copied).toEqual({ ok: true });

    expect(existsSync(join(tempCopy, 'src', 'example.ts'))).toBe(true);
    expect(existsSync(join(tempCopy, 'packages', 'sub', 'index.ts'))).toBe(true);
    expect(existsSync(join(tempCopy, 'packages', 'sub', 'node_modules'))).toBe(false);
    expect(existsSync(join(tempCopy, '.git'))).toBe(false);
    expect(existsSync(join(tempCopy, 'dist'))).toBe(false);
    expect(existsSync(join(tempCopy, 'coverage'))).toBe(false);
    expect(existsSync(join(tempCopy, 'root-link.ts'))).toBe(false);
    expect(existsSync(join(tempCopy, 'src', 'nested-link.ts'))).toBe(false);
    if (process.platform !== 'win32') {
      expect(existsSync(join(tempCopy, 'src', 'pipe-entry'))).toBe(false);
    }

    const nmLink = join(tempCopy, 'node_modules');
    expect(lstatSync(nmLink).isSymbolicLink()).toBe(true);
    expect(realpathSync(nmLink)).toBe(realpathSync(join(projectDir, 'node_modules')));
  });

  it('rejects tempDir located inside root (direct, symlink, and case-variant paths) to prevent recursive copy', () => {
    const projectDir = join(workspace, 'CaseRepo');
    makeFakeProject(projectDir);

    const nestedTemp = join(projectDir, '.tmp', 'copy');
    mkdirSync(nestedTemp, { recursive: true });
    const directRes = copyProjectToTemp(projectDir, nestedTemp);
    expect(directRes.ok).toBe(false);
    if (!directRes.ok) {
      expect(directRes.reason).toContain('TMPDIR');
    }

    const linkToTmp = join(workspace, 'symlink-into-repo');
    symlinkSync(nestedTemp, linkToTmp);
    const symlinkRes = copyProjectToTemp(projectDir, linkToTmp);
    expect(symlinkRes.ok).toBe(false);
    if (!symlinkRes.ok) {
      expect(symlinkRes.reason).toContain('TMPDIR');
    }

    const caseVariantTemp = join(workspace, 'caserepo', '.tmp', 'copy');
    if (existsSync(caseVariantTemp)) {
      const caseRes = copyProjectToTemp(projectDir, caseVariantTemp);
      expect(caseRes.ok).toBe(false);
    }
  });

  it('returns setup failure reason when node_modules is missing or not a directory', () => {
    const missingDir = join(workspace, 'no-nm');
    mkdirSync(missingDir, { recursive: true });
    const tempCopy = join(workspace, 'copy');
    mkdirSync(tempCopy, { recursive: true });

    expect(copyProjectToTemp(missingDir, tempCopy)).toEqual({
      ok: false,
      reason: 'node_modules 가 없다. 먼저 pnpm install 을 실행한다',
    });

    writeFileSync(join(missingDir, 'node_modules'), 'not a dir\n', 'utf8');
    expect(copyProjectToTemp(missingDir, tempCopy)).toEqual({
      ok: false,
      reason: 'node_modules 가 없다. 먼저 pnpm install 을 실행한다',
    });
  });
});

describe('runTsPnpmSelftest', () => {
  let workspace = '';

  beforeEach(() => {
    workspace = makeTempDir();
  });

  afterEach(() => {
    removeDir(workspace);
  });

  it('runs 3 baseline checks and 5 isolated mutation probes without touching the original repo', () => {
    const projectDir = join(workspace, 'repo');
    makeFakeProject(projectDir);
    symlinkSync(join(projectDir, 'src', 'example.ts'), join(projectDir, 'ignored-link.ts'));
    writeFile(projectDir, '.gitignore', 'node_modules\ndist\ncoverage\nignored-link.ts\n');
    commitAll(projectDir, 'ignore symlink');

    const examplePath = join(projectDir, 'src', 'example.ts');
    const beforeContent = readFileSync(examplePath, 'utf8');
    const beforeMtime = statSync(examplePath).mtimeMs;
    const realProjectDir = realpathSync(projectDir);

    const seenCwds = new Set<string>();
    const observedCaseFiles: string[] = [];

    const runner: CommandRunner = (_command, cwd) => {
      seenCwds.add(cwd);
      expect(cwd).not.toBe(realProjectDir);
      expect(existsSync(join(cwd, 'ignored-link.ts'))).toBe(false);
      expect(lstatSync(join(cwd, 'node_modules')).isSymbolicLink()).toBe(true);

      const present = TS_PNPM_SELFTEST_CASES.filter((testCase) =>
        existsSync(join(cwd, testCase.file)),
      );
      expect(present.length).toBeLessThanOrEqual(1);
      for (const testCase of TS_PNPM_SELFTEST_CASES) {
        expect(existsSync(join(projectDir, testCase.file))).toBe(false);
      }
      if (present.length === 1 && present[0] !== undefined) {
        observedCaseFiles.push(present[0].file);
        return {
          ok: false,
          exitFailure: true,
          detail: 'fail(exit=1)',
          output: sampleOutputForCase(present[0]),
        };
      }
      return { ok: true, exitFailure: false, detail: 'pass', output: '' };
    };

    const lines = runTsPnpmSelftest({
      root: projectDir,
      files: diskView(projectDir, testEnv),
      env: testEnv,
      runner,
    });

    expect(lines).toHaveLength(8);
    expect(lines.every((entry) => entry.pass)).toBe(true);
    expect(observedCaseFiles).toEqual(TS_PNPM_SELFTEST_CASES.map((testCase) => testCase.file));

    expect(seenCwds.size).toBe(1);
    for (const tempCwd of seenCwds) {
      expect(existsSync(tempCwd)).toBe(false);
    }

    expect(readFileSync(examplePath, 'utf8')).toBe(beforeContent);
    expect(statSync(examplePath).mtimeMs).toBe(beforeMtime);
    expect(existsSync(join(projectDir, 'node_modules', 'pkg', 'index.js'))).toBe(true);
    expect(git(projectDir, 'status', '--porcelain')).toBe('');

    const formatted = formatStackSelftest(lines);
    expect(formatted).toContain('PASS baseline:lint expected=pass actual=pass\n');
    expect(formatted).toContain('PASS explicit-any expected=fail actual=fail(exit=1)\n');
    expect(formatted.endsWith('stack-selftest: 8 passed, 0 failed\n')).toBe(true);
  });

  it('fails dependent mutation cases immediately when their baseline fails and rejects non-zero exits missing the expected signature', () => {
    const projectDir = join(workspace, 'repo');
    makeFakeProject(projectDir);

    let callCount = 0;
    const runner: CommandRunner = (command) => {
      callCount += 1;
      // baseline:lint fails; baseline:knip & baseline:type-coverage pass
      if (callCount === 1) {
        return { ok: false, exitFailure: true, detail: 'fail(exit=1)', output: 'baseline err' };
      }
      if (callCount <= 3) {
        return { ok: true, exitFailure: false, detail: 'pass', output: '' };
      }
      if (command === 'pnpm knip') {
        // Exits 1 but with unrelated error instead of expected unused file signature
        return {
          ok: false,
          exitFailure: true,
          detail: 'fail(exit=1)',
          output: 'unrelated config crash',
        };
      }
      if (command === 'pnpm type-coverage') {
        return { ok: false, exitFailure: false, detail: 'error(ENOENT)', output: '' };
      }
      return { ok: true, exitFailure: false, detail: 'pass', output: '' };
    };

    const lines = runTsPnpmSelftest({
      root: projectDir,
      files: diskView(projectDir, testEnv),
      env: testEnv,
      runner,
    });

    const byName = new Map(lines.map((entry) => [entry.name, entry]));
    expect(byName.get('baseline:lint')?.pass).toBe(false);
    expect(byName.get('baseline:knip')?.pass).toBe(true);
    expect(byName.get('baseline:type-coverage')?.pass).toBe(true);
    // All 3 lint mutation cases fail immediately with baseline-failed:lint
    expect(byName.get('explicit-any')).toEqual({
      pass: false,
      name: 'explicit-any',
      expected: 'fail',
      actual: 'baseline-failed:lint',
    });
    expect(byName.get('type-assertion')).toEqual({
      pass: false,
      name: 'type-assertion',
      expected: 'fail',
      actual: 'baseline-failed:lint',
    });
    expect(byName.get('ts-ignore')).toEqual({
      pass: false,
      name: 'ts-ignore',
      expected: 'fail',
      actual: 'baseline-failed:lint',
    });
    expect(byName.get('unused-file')).toEqual({
      pass: false,
      name: 'unused-file',
      expected: 'fail',
      actual: 'unexpected-failure(missing:src/__dh_selftest_unused_file.ts)',
    });
    expect(byName.get('type-coverage-drop')).toEqual({
      pass: false,
      name: 'type-coverage-drop',
      expected: 'fail',
      actual: 'error(ENOENT)',
    });
    expect(formatStackSelftest(lines)).toContain('stack-selftest: 2 passed, 6 failed\n');

    // Also verify when a mutation probe unexpectedly passes (exit 0)
    const passAllRunner: CommandRunner = () => ({
      ok: true,
      exitFailure: false,
      detail: 'pass',
      output: '',
    });
    const missedLines = runTsPnpmSelftest({
      root: projectDir,
      files: diskView(projectDir, testEnv),
      env: testEnv,
      runner: passAllRunner,
    });
    expect(missedLines.find((entry) => entry.name === 'explicit-any')).toEqual({
      pass: false,
      name: 'explicit-any',
      expected: 'fail',
      actual: 'pass',
    });
  });

  it('cleans up the empty temp directory and fails setup when TMPDIR points inside the repository', () => {
    const projectDir = join(workspace, 'repo-tmpdir');
    makeFakeProject(projectDir);
    const insideTmp = join(projectDir, '.tmp');
    mkdirSync(insideTmp, { recursive: true });

    const lines = runTsPnpmSelftest({
      root: projectDir,
      files: diskView(projectDir, testEnv),
      env: { ...testEnv, TMPDIR: insideTmp },
    });

    expect(lines).toHaveLength(1);
    expect(lines[0]?.pass).toBe(false);
    expect(lines[0]?.name).toBe('setup');
    expect(lines[0]?.actual).toContain('TMPDIR');
    // Immediately cleaned up so no dh-ts-pnpm-selftest-* remains inside repo
    expect(readdirSync(insideTmp)).toEqual([]);
  });

  it('fails setup on invalid config, weakening config, missing required checks, or missing node_modules', () => {
    const projectDir = join(workspace, 'repo');
    mkdirSync(projectDir, { recursive: true });

    const invalidConfigLines = runTsPnpmSelftest({
      root: projectDir,
      files: memoryView({ [CONFIG_PATH]: '{ broken\n' }),
      env: testEnv,
    });
    expect(invalidConfigLines).toEqual([
      { pass: false, name: 'setup', expected: 'pass', actual: 'config-invalid' },
    ]);

    const weakeningConfigLines = runTsPnpmSelftest({
      root: projectDir,
      files: memoryView({
        [CONFIG_PATH]: `${JSON.stringify({ ...defaultConfig, referenceExtensions: [] })}\n`,
      }),
      env: testEnv,
    });
    expect(weakeningConfigLines).toEqual([
      { pass: false, name: 'setup', expected: 'pass', actual: 'config-invalid' },
    ]);

    const missingChecksLines = runTsPnpmSelftest({
      root: projectDir,
      files: memoryView({ [CONFIG_PATH]: `${JSON.stringify(defaultConfig)}\n` }),
      env: testEnv,
    });
    expect(missingChecksLines).toEqual([
      {
        pass: false,
        name: 'setup',
        expected: 'pass',
        actual: 'missing-checks:lint,knip,type-coverage',
      },
    ]);

    const partialChecksConfig: Config = {
      ...defaultConfig,
      checks: [
        { name: 'lint', run: 'pnpm lint', fast: true },
        { name: 'type-coverage', run: 'pnpm type-coverage', fast: false },
      ],
    };
    const missingKnipLines = runTsPnpmSelftest({
      root: projectDir,
      files: memoryView({ [CONFIG_PATH]: `${JSON.stringify(partialChecksConfig)}\n` }),
      env: testEnv,
    });
    expect(missingKnipLines).toEqual([
      { pass: false, name: 'setup', expected: 'pass', actual: 'missing-checks:knip' },
    ]);

    const noNmLines = runTsPnpmSelftest({
      root: projectDir,
      files: memoryView({ [CONFIG_PATH]: `${JSON.stringify(stackConfig('ts-pnpm'))}\n` }),
      env: testEnv,
    });
    expect(noNmLines).toEqual([
      {
        pass: false,
        name: 'setup',
        expected: 'pass',
        actual: 'node_modules 가 없다. 먼저 pnpm install 을 실행한다',
      },
    ]);
  });

  it('fails the colliding case without overwriting when a selftest target file already exists', () => {
    const projectDir = join(workspace, 'conflict-repo');
    makeFakeProject(projectDir);
    const conflictFile = 'src/__dh_selftest_explicit_any.ts';
    writeFile(projectDir, conflictFile, 'export const existing = true;\n');
    commitAll(projectDir, 'pre-existing conflict');

    let observedConflictContent = '';
    const runner: CommandRunner = (_command, cwd) => {
      observedConflictContent = readFileSync(join(cwd, conflictFile), 'utf8');
      const otherPresent = TS_PNPM_SELFTEST_CASES.slice(1).find((testCase) =>
        existsSync(join(cwd, testCase.file)),
      );
      if (otherPresent !== undefined) {
        return {
          ok: false,
          exitFailure: true,
          detail: 'fail(exit=1)',
          output: sampleOutputForCase(otherPresent),
        };
      }
      return { ok: true, exitFailure: false, detail: 'pass', output: '' };
    };

    const lines = runTsPnpmSelftest({
      root: projectDir,
      files: diskView(projectDir, testEnv),
      env: testEnv,
      runner,
    });

    const explicitAny = lines.find((entry) => entry.name === 'explicit-any');
    expect(explicitAny).toEqual({
      pass: false,
      name: 'explicit-any',
      expected: 'fail',
      actual: `target-exists:${conflictFile}`,
    });
    expect(observedConflictContent).toBe('export const existing = true;\n');
    expect(readFileSync(join(projectDir, conflictFile), 'utf8')).toBe(
      'export const existing = true;\n',
    );
  });
});

describe('TS_PNPM_SELFTEST_CASES real-tool probe efficacy', () => {
  let workspace = '';

  beforeEach(() => {
    workspace = makeTempDir();
  });

  afterEach(() => {
    removeDir(workspace);
  });

  it('verifies with real ESLint API that lint probes each violate ONLY their target rule and pass when that rule is turned off', async () => {
    const projectDir = join(workspace, 'eslint-probe-repo');
    cpSync(STACK_TEMPLATE_DIR, projectDir, { recursive: true });
    symlinkSync(join(REPO_ROOT, 'node_modules'), join(projectDir, 'node_modules'), 'dir');

    const configFile = join(projectDir, 'eslint.config.ts');
    const baseEslint = new ESLint({
      cwd: projectDir,
      overrideConfigFile: configFile,
    });

    const baselineResults = await baseEslint.lintFiles(['src/example.ts', 'src/example.test.ts']);
    const baselineMessages = baselineResults.flatMap((r) => r.messages);
    expect(baselineMessages).toEqual([]);

    const lintCases = TS_PNPM_SELFTEST_CASES.filter((c) => c.check === 'lint');
    expect(lintCases.map((c) => c.name)).toEqual(['explicit-any', 'type-assertion', 'ts-ignore']);

    for (const testCase of lintCases) {
      const probePath = join(projectDir, testCase.file);
      writeFileSync(probePath, testCase.content, 'utf8');
      try {
        const results = await baseEslint.lintFiles([testCase.file]);
        const messages = results.flatMap((r) => r.messages);
        expect(
          messages.map((m) => m.ruleId),
          `${testCase.name} must trigger ONLY ${testCase.expectedSignature}`,
        ).toEqual([testCase.expectedSignature]);

        const formatter = await baseEslint.loadFormatter('stylish');
        const formatted = await formatter.format(results);
        expect(formatted).toMatch(testCase.expectedPattern);

        // Turning off ONLY the target rule must make the probe pass with zero warnings/errors.
        const weakenedEslint = new ESLint({
          cwd: projectDir,
          overrideConfigFile: configFile,
          overrideConfig: [
            {
              rules: {
                [testCase.expectedSignature]: 'off',
              },
            },
          ],
        });
        const weakenedResults = await weakenedEslint.lintFiles([testCase.file]);
        const weakenedMessages = weakenedResults.flatMap((r) => r.messages);
        expect(
          weakenedMessages,
          `${testCase.name} must pass when ${testCase.expectedSignature} is off`,
        ).toEqual([]);
      } finally {
        writeFileSync(probePath, '', 'utf8');
        execFileSync('rm', ['-f', probePath]);
      }
    }
  }, 20_000);

  it('verifies with TypeScript compiler API that unused-file and type-coverage-drop probes are valid TS with intended semantics', () => {
    const projectDir = join(workspace, 'ts-probe-repo');
    cpSync(STACK_TEMPLATE_DIR, projectDir, { recursive: true });
    symlinkSync(join(REPO_ROOT, 'node_modules'), join(projectDir, 'node_modules'), 'dir');

    const parsedConfig = ts.readConfigFile(join(projectDir, 'tsconfig.json'), (p) =>
      readFileSync(p, 'utf8'),
    );
    expect(parsedConfig.error).toBeUndefined();

    // 1. unused-file probe: valid TS, defines export, not imported by existing src files
    const unusedCase = TS_PNPM_SELFTEST_CASES.find((c) => c.name === 'unused-file');
    expect(unusedCase).toBeDefined();
    if (unusedCase === undefined) return;
    const unusedPath = join(projectDir, unusedCase.file);
    writeFileSync(unusedPath, unusedCase.content, 'utf8');

    const unusedSource = ts.createSourceFile(
      unusedCase.file,
      unusedCase.content,
      ts.ScriptTarget.Latest,
      true,
    );
    const hasExport = unusedSource.statements.some(
      (stmt) =>
        ts.canHaveModifiers(stmt) &&
        (ts.getModifiers(stmt)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false),
    );
    expect(hasExport).toBe(true);
    expect(readFileSync(join(projectDir, 'src/example.ts'), 'utf8')).not.toContain(
      '__dh_selftest_unused_file',
    );
    expect(readFileSync(join(projectDir, 'src/example.test.ts'), 'utf8')).not.toContain(
      '__dh_selftest_unused_file',
    );
    expect(unusedCase.expectedPattern.test(`Unused files (1)\n${unusedCase.file}\n`)).toBe(true);

    // 2. type-coverage-drop probe: compiles cleanly under strict tsconfig AND exports an `any`-typed binding
    const coverageCase = TS_PNPM_SELFTEST_CASES.find((c) => c.name === 'type-coverage-drop');
    expect(coverageCase).toBeDefined();
    if (coverageCase === undefined) return;
    const coveragePath = join(projectDir, coverageCase.file);
    writeFileSync(coveragePath, coverageCase.content, 'utf8');

    const cmd = ts.parseJsonConfigFileContent(parsedConfig.config, ts.sys, projectDir);
    const program = ts.createProgram(cmd.fileNames, cmd.options);
    const diagnostics = ts.getPreEmitDiagnostics(program);
    expect(diagnostics).toEqual([]);

    const checker = program.getTypeChecker();
    const coverageSf = program.getSourceFile(coveragePath);
    expect(coverageSf).toBeDefined();
    if (coverageSf === undefined) return;

    const anyBindings: string[] = [];
    ts.forEachChild(coverageSf, (node) => {
      if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          const type = checker.getTypeAtLocation(decl);
          if ((type.flags & ts.TypeFlags.Any) !== 0) {
            anyBindings.push(decl.name.getText(coverageSf));
          }
        }
      }
    });
    expect(anyBindings.length).toBeGreaterThanOrEqual(1);
    expect(
      coverageCase.expectedPattern.test(
        'The type coverage rate(98.41%) is lower than the target(100%).',
      ),
    ).toBe(true);
  }, 20_000);
});

describe('dh stack ts-pnpm selftest CLI', () => {
  let workspace = '';
  let sourceBundlePath = '';

  beforeEach(() => {
    workspace = makeTempDir();
    sourceBundlePath = join(workspace, 'source-dh.mjs');
    writeFileSync(sourceBundlePath, BUNDLE_CONTENT, 'utf8');
  });

  afterEach(() => {
    removeDir(workspace);
  });

  it('exits 0 with 8 PASS lines using real child processes and leaves original repo clean', async () => {
    const projectDir = join(workspace, 'cli-selftest');
    mkdirSync(projectDir);

    const initRes = await runCli(
      workspace,
      ['init', projectDir, '--stack', 'ts-pnpm'],
      sourceBundlePath,
    );
    expect(initRes.code).toBe(ExitCode.ok);

    mkdirSync(join(projectDir, 'node_modules'), { recursive: true });
    const failWithSignature = (entries: readonly (readonly [string, string])[]): string => {
      const payload = JSON.stringify(entries);
      return `node -e "const fs=require('node:fs');for(const [f,m] of ${payload.replaceAll('"', '\\"')}){if(fs.existsSync(f)){console.log(m);process.exit(1)}}process.exit(0)"`;
    };

    const customConfig: Config = {
      ...stackConfig('ts-pnpm'),
      checks: [
        {
          name: 'lint',
          run: failWithSignature([
            ['src/__dh_selftest_explicit_any.ts', '@typescript-eslint/no-explicit-any'],
            [
              'src/__dh_selftest_type_assertion.ts',
              '@typescript-eslint/consistent-type-assertions',
            ],
            ['src/__dh_selftest_ts_ignore.ts', '@typescript-eslint/ban-ts-comment'],
          ]),
          fast: true,
        },
        {
          name: 'knip',
          run: failWithSignature([
            [
              'src/__dh_selftest_unused_file.ts',
              'Unused files (1)\nsrc/__dh_selftest_unused_file.ts',
            ],
          ]),
          fast: false,
        },
        {
          name: 'type-coverage',
          run: failWithSignature([
            [
              'src/__dh_selftest_type_coverage.ts',
              'The type coverage rate(98.41%) is lower than the target(100%).',
            ],
          ]),
          fast: false,
        },
      ],
    };
    writeFile(projectDir, CONFIG_PATH, `${JSON.stringify(customConfig, null, 2)}\n`);
    commitAll(projectDir, 'init ts-pnpm');

    const res = await runCli(projectDir, ['stack', 'ts-pnpm', 'selftest'], sourceBundlePath);
    expect(res.code).toBe(ExitCode.ok);
    expect(res.err).toBe('');
    expect(res.out).toContain('PASS baseline:lint expected=pass actual=pass\n');
    expect(res.out).toContain('PASS baseline:knip expected=pass actual=pass\n');
    expect(res.out).toContain('PASS baseline:type-coverage expected=pass actual=pass\n');
    expect(res.out).toContain('PASS explicit-any expected=fail actual=fail(exit=1)\n');
    expect(res.out).toContain('PASS type-assertion expected=fail actual=fail(exit=1)\n');
    expect(res.out).toContain('PASS ts-ignore expected=fail actual=fail(exit=1)\n');
    expect(res.out).toContain('PASS unused-file expected=fail actual=fail(exit=1)\n');
    expect(res.out).toContain('PASS type-coverage-drop expected=fail actual=fail(exit=1)\n');
    expect(res.out).toContain('stack-selftest: 8 passed, 0 failed\n');
    expect(git(projectDir, 'status', '--porcelain')).toBe('');
  }, 20_000);

  it('exits 1 when setup or a selftest check fails', async () => {
    const projectDir = join(workspace, 'cli-selftest-fail');
    mkdirSync(projectDir);

    const initRes = await runCli(
      workspace,
      ['init', projectDir, '--stack', 'ts-pnpm'],
      sourceBundlePath,
    );
    expect(initRes.code).toBe(ExitCode.ok);

    const res = await runCli(projectDir, ['stack', 'ts-pnpm', 'selftest'], sourceBundlePath);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.err).toBe('');
    expect(res.out).toContain('FAIL setup expected=pass actual=node_modules 가 없다');
    expect(res.out).toContain('stack-selftest: 0 passed, 1 failed\n');
  });
});
