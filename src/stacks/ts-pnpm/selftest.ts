import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { loadConfig } from '../../checks/config.ts';
import { PROJECT_CHECK_MAX_BUFFER, PROJECT_CHECK_TIMEOUT_MS } from '../../commands/check.ts';
import { cleanEnv, type Env } from '../../fs/git.ts';
import type { FileView } from '../../fs/view.ts';

export type SelftestCheckName = 'lint' | 'knip' | 'type-coverage';

export interface TsPnpmSelftestCase {
  readonly name: string;
  readonly check: SelftestCheckName;
  readonly file: string;
  readonly content: string;
  readonly expectedSignature: string;
  readonly expectedPattern: RegExp;
}

export interface CommandResult {
  readonly ok: boolean;
  readonly exitFailure: boolean;
  readonly detail: string;
  readonly output: string;
}

export type CommandRunner = (command: string, cwd: string, env: Env) => CommandResult;

export interface StackSelftestLine {
  readonly pass: boolean;
  readonly name: string;
  readonly expected: string;
  readonly actual: string;
}

export interface TsPnpmSelftestOptions {
  readonly root: string;
  readonly files: FileView;
  readonly env: Env;
  readonly runner?: CommandRunner;
}

export type CopyProjectResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: string };

const REQUIRED_CHECKS: readonly SelftestCheckName[] = ['lint', 'knip', 'type-coverage'];
const TOP_LEVEL_SKIP = new Set(['.git', 'dist', 'coverage']);
const MISSING_NODE_MODULES_REASON = 'node_modules 가 없다. 먼저 pnpm install 을 실행한다';
const TEMP_INSIDE_ROOT_REASON =
  '임시 디렉터리가 저장소 루트 내부에 있어 자가 검증을 실행할 수 없다. TMPDIR 을 저장소 밖으로 지정한다';

export const TS_PNPM_SELFTEST_CASES: readonly TsPnpmSelftestCase[] = [
  {
    name: 'explicit-any',
    check: 'lint',
    file: 'src/__dh_selftest_explicit_any.ts',
    content: 'export type SelftestExplicitAny = any;\n',
    expectedSignature: '@typescript-eslint/no-explicit-any',
    expectedPattern: /@typescript-eslint\/no-explicit-any/,
  },
  {
    name: 'type-assertion',
    check: 'lint',
    file: 'src/__dh_selftest_type_assertion.ts',
    content:
      'export function selftestTypeAssertion(value: unknown): string {\n  return value as string;\n}\n',
    expectedSignature: '@typescript-eslint/consistent-type-assertions',
    expectedPattern: /@typescript-eslint\/consistent-type-assertions/,
  },
  {
    name: 'ts-ignore',
    check: 'lint',
    file: 'src/__dh_selftest_ts_ignore.ts',
    content: '// @ts-ignore\nexport const selftestTsIgnore = 1;\n',
    expectedSignature: '@typescript-eslint/ban-ts-comment',
    expectedPattern: /@typescript-eslint\/ban-ts-comment/,
  },
  {
    name: 'unused-file',
    check: 'knip',
    file: 'src/__dh_selftest_unused_file.ts',
    content: 'export const selftestUnusedFile = 1;\n',
    expectedSignature: 'src/__dh_selftest_unused_file.ts',
    expectedPattern: /src[\\/]__dh_selftest_unused_file\.ts/,
  },
  {
    name: 'type-coverage-drop',
    check: 'type-coverage',
    file: 'src/__dh_selftest_type_coverage.ts',
    content: "export const selftestImplicitAny = JSON.parse('{}');\n",
    expectedSignature: 'type-coverage',
    expectedPattern: /type coverage rate.*lower than the target/i,
  },
];

function combinedOutput(
  stdout: string | null | undefined,
  stderr: string | null | undefined,
): string {
  const parts: string[] = [];
  if (typeof stdout === 'string' && stdout.length > 0) parts.push(stdout);
  if (typeof stderr === 'string' && stderr.length > 0) parts.push(stderr);
  return parts.join('\n');
}

export function classifySpawnResult(result: SpawnSyncReturns<string>): CommandResult {
  const output = combinedOutput(result.stdout, result.stderr);
  if (result.error !== undefined) {
    return { ok: false, exitFailure: false, detail: `error(${result.error.message})`, output };
  }
  if (result.signal !== null) {
    return { ok: false, exitFailure: false, detail: `signal(${result.signal})`, output };
  }
  if (result.status === 0) {
    return { ok: true, exitFailure: false, detail: 'pass', output };
  }
  if (result.status !== null) {
    return {
      ok: false,
      exitFailure: true,
      detail: `fail(exit=${String(result.status)})`,
      output,
    };
  }
  return { ok: false, exitFailure: false, detail: 'error(no-status)', output };
}

export const defaultCommandRunner: CommandRunner = (command, cwd, env) =>
  classifySpawnResult(
    spawnSync(command, {
      cwd,
      env: cleanEnv(env),
      shell: true,
      encoding: 'utf8',
      maxBuffer: PROJECT_CHECK_MAX_BUFFER,
      timeout: PROJECT_CHECK_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  );

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isDirInsideRoot(realCandidate: string, realRoot: string): boolean {
  const rootPrefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  if (realCandidate === realRoot || realCandidate.startsWith(rootPrefix)) {
    return true;
  }
  const rootStat = statSync(realRoot);
  let current = realCandidate;
  for (;;) {
    const curStat = statSync(current);
    if (curStat.dev === rootStat.dev && curStat.ino === rootStat.ino) {
      return true;
    }
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

function copyTree(srcDir: string, dstDir: string, isRoot: boolean, tempStat: Stats): void {
  for (const entry of readdirSync(srcDir)) {
    if (entry === 'node_modules') continue;
    if (isRoot && TOP_LEVEL_SKIP.has(entry)) continue;
    const srcPath = join(srcDir, entry);
    const dstPath = join(dstDir, entry);
    const stat = lstatSync(srcPath);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      if (stat.dev === tempStat.dev && stat.ino === tempStat.ino) continue;
      mkdirSync(dstPath, { recursive: true });
      copyTree(srcPath, dstPath, false, tempStat);
    } else if (stat.isFile()) {
      copyFileSync(srcPath, dstPath);
    }
  }
}

export function copyProjectToTemp(root: string, tempDir: string): CopyProjectResult {
  const realRoot = realpathSync.native(root);
  const realTempDir = realpathSync.native(tempDir);
  if (isDirInsideRoot(realTempDir, realRoot)) {
    return { ok: false, reason: TEMP_INSIDE_ROOT_REASON };
  }
  const nodeModulesPath = join(realRoot, 'node_modules');
  if (!isDirectory(nodeModulesPath)) {
    return { ok: false, reason: MISSING_NODE_MODULES_REASON };
  }
  const tempStat = statSync(realTempDir);
  copyTree(realRoot, realTempDir, true, tempStat);
  symlinkSync(realpathSync.native(nodeModulesPath), join(realTempDir, 'node_modules'), 'dir');
  return { ok: true };
}

function resolveTempBase(env: Env): string {
  const candidate = process.platform === 'win32' ? (env.TEMP ?? env.TMP) : env.TMPDIR;
  if (candidate !== undefined && candidate !== '') {
    return candidate;
  }
  return tmpdir();
}

export function runTsPnpmSelftest(options: TsPnpmSelftestOptions): readonly StackSelftestLine[] {
  const loaded = loadConfig(options.files);
  if (loaded.config === null || loaded.problems.length > 0) {
    const reason = loaded.problems.map((problem) => problem.rule).join(',');
    return [{ pass: false, name: 'setup', expected: 'pass', actual: reason }];
  }

  const lintCheck = loaded.config.checks.find((check) => check.name === 'lint');
  const knipCheck = loaded.config.checks.find((check) => check.name === 'knip');
  const typeCoverageCheck = loaded.config.checks.find((check) => check.name === 'type-coverage');
  const missing: SelftestCheckName[] = [];
  if (lintCheck === undefined) missing.push('lint');
  if (knipCheck === undefined) missing.push('knip');
  if (typeCoverageCheck === undefined) missing.push('type-coverage');
  if (lintCheck === undefined || knipCheck === undefined || typeCoverageCheck === undefined) {
    return [
      {
        pass: false,
        name: 'setup',
        expected: 'pass',
        actual: `missing-checks:${missing.join(',')}`,
      },
    ];
  }

  const commands: Readonly<Record<SelftestCheckName, string>> = {
    lint: lintCheck.run,
    knip: knipCheck.run,
    'type-coverage': typeCoverageCheck.run,
  };
  const runner = options.runner ?? defaultCommandRunner;
  const tempDir = mkdtempSync(join(resolveTempBase(options.env), 'dh-ts-pnpm-selftest-'));

  const cleanup = (): void => {
    rmSync(tempDir, { recursive: true, force: true });
  };
  const onSignal = (signal: NodeJS.Signals): void => {
    cleanup();
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    process.kill(process.pid, signal);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    const copied = copyProjectToTemp(options.root, tempDir);
    if (!copied.ok) {
      return [{ pass: false, name: 'setup', expected: 'pass', actual: copied.reason }];
    }
    const realTempDir = realpathSync.native(tempDir);
    const lines: StackSelftestLine[] = [];
    const baselinePassed = new Map<SelftestCheckName, boolean>();

    for (const name of REQUIRED_CHECKS) {
      const result = runner(commands[name], realTempDir, options.env);
      baselinePassed.set(name, result.ok);
      lines.push({
        pass: result.ok,
        name: `baseline:${name}`,
        expected: 'pass',
        actual: result.detail,
      });
    }

    for (const testCase of TS_PNPM_SELFTEST_CASES) {
      if (baselinePassed.get(testCase.check) !== true) {
        lines.push({
          pass: false,
          name: testCase.name,
          expected: 'fail',
          actual: `baseline-failed:${testCase.check}`,
        });
        continue;
      }

      const targetPath = join(realTempDir, testCase.file);
      if (existsSync(targetPath)) {
        lines.push({
          pass: false,
          name: testCase.name,
          expected: 'fail',
          actual: `target-exists:${testCase.file}`,
        });
        continue;
      }
      mkdirSync(dirname(targetPath), { recursive: true });
      writeFileSync(targetPath, testCase.content, 'utf8');
      try {
        const result = runner(commands[testCase.check], realTempDir, options.env);
        const matchedSignature = result.exitFailure && testCase.expectedPattern.test(result.output);
        const actual =
          result.exitFailure && !matchedSignature
            ? `unexpected-failure(missing:${testCase.expectedSignature})`
            : result.detail;
        lines.push({
          pass: matchedSignature,
          name: testCase.name,
          expected: 'fail',
          actual,
        });
      } finally {
        rmSync(targetPath, { force: true });
      }
    }

    return lines;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    cleanup();
  }
}

export function formatStackSelftest(lines: readonly StackSelftestLine[]): string {
  const failed = lines.filter((entry) => !entry.pass).length;
  const passed = lines.length - failed;
  return (
    [
      ...lines.map(
        (entry) =>
          `${entry.pass ? 'PASS' : 'FAIL'} ${entry.name} expected=${entry.expected} actual=${entry.actual}`,
      ),
      `stack-selftest: ${String(passed)} passed, ${String(failed)} failed`,
    ].join('\n') + '\n'
  );
}
