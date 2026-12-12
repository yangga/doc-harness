import { spawn, type ChildProcess } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { REGISTRY_PATH } from '../checks/registry.ts';
import type { BaseRegistryInput } from '../checks/input.ts';
import { cleanEnv, gitTopLevel, runGit, type Env } from '../fs/git.ts';
import { memoryView } from '../fs/memory.ts';
import { overlay } from '../fs/overlay.ts';
import type { FileView } from '../fs/view.ts';
import { checkRules } from '../rules/ids.ts';
import { selftestCases, type SelftestCase } from './cases.ts';
import type { SelftestLine } from './run.ts';
import { sampleFiles } from './sample.ts';

export interface OnDiskProcessResult {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: Error;
}

export type OnDiskProcessRunner = (
  cwd: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
) => Promise<OnDiskProcessResult>;

export interface RunOnDiskOptions {
  readonly cwd: string;
  readonly env: Env;
  readonly bundlePath: string;
  readonly cases?: readonly SelftestCase[];
  readonly runner?: OnDiskProcessRunner;
  readonly concurrency?: number;
}

export interface DefaultOnDiskRunnerOptions {
  readonly activeChildren?: Set<ChildProcess>;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
}

const MAX_DEFAULT_WORKERS = 6;
const DEFAULT_CASE_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const GIT_IDENTITY_ARGS: readonly string[] = [
  '-c',
  'user.name=dh-selftest',
  '-c',
  'user.email=dh-selftest@example.com',
  '-c',
  'commit.gpgsign=false',
];
const NO_COMMITS_SKIP_LINE = /^dh: base registry comparison skipped \(no-commits\)$/;
const PROBLEM_STDERR_LINE = /^(.+?):(\d+) ([a-z][a-z0-9-]*) (.+)$/;
const TEMP_INSIDE_ROOT_ERROR =
  '임시 디렉터리가 작업 디렉터리 또는 저장소 루트 내부에 있어 --on-disk 자가 검증을 실행할 수 없다. TMPDIR 을 밖으로 지정한다';

const notation = (items: readonly string[]): string =>
  items.length === 0 ? '-' : [...items].sort().join(',');

function resolveTempBase(env: Env): string {
  const candidate = process.platform === 'win32' ? (env.TEMP ?? env.TMP) : env.TMPDIR;
  if (candidate !== undefined && candidate !== '') {
    return candidate;
  }
  return tmpdir();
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

function findGitRoot(cwd: string, env: Env): string | null {
  try {
    return gitTopLevel(cwd, env);
  } catch {
    return null;
  }
}

function assertTempOutsideRoots(realTempDir: string, cwd: string, env: Env): void {
  const realCwd = realpathSync.native(cwd);
  if (isDirInsideRoot(realTempDir, realCwd)) {
    throw new Error(TEMP_INSIDE_ROOT_ERROR);
  }
  const gitRoot = findGitRoot(cwd, env);
  if (gitRoot !== null && isDirInsideRoot(realTempDir, realpathSync.native(gitRoot))) {
    throw new Error(TEMP_INSIDE_ROOT_ERROR);
  }
}

function gitSetup(cwd: string, args: readonly string[], env: Env): void {
  runGit(cwd, [...GIT_IDENTITY_ARGS, ...args], env);
}

function cleanWorktree(dir: string): void {
  for (const entry of readdirSync(dir)) {
    if (entry === '.git') continue;
    rmSync(join(dir, entry), { recursive: true, force: true });
  }
}

function materializeProject(dir: string, project: FileView): void {
  cleanWorktree(dir);
  for (const path of project.paths()) {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, project.read(path), 'utf8');
  }
}

function commitRegistryState(
  repoDir: string,
  content: string | null,
  message: string,
  env: Env,
): void {
  cleanWorktree(repoDir);
  if (content !== null) {
    const full = join(repoDir, REGISTRY_PATH);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  gitSetup(repoDir, ['add', '-A'], env);
  gitSetup(repoDir, ['commit', '-q', '--allow-empty', '-m', message], env);
}

function selectParentRegistry(registries: readonly (string | null)[]): string | null {
  if (registries.length === 2) {
    return registries[1] ?? null;
  }
  return registries.slice(1).findLast((entry) => entry !== null) ?? registries[1] ?? null;
}

function prepareDedicatedRepo(
  caseDir: string,
  baseRegistry: Exclude<BaseRegistryInput, { kind: 'none' }>,
  env: Env,
): { readonly workDir: string; readonly ci: boolean } {
  mkdirSync(caseDir, { recursive: true });
  if (baseRegistry.kind === 'found') {
    gitSetup(caseDir, ['init', '-q', '-b', 'main'], env);
    if (baseRegistry.registries.length <= 1) {
      commitRegistryState(caseDir, baseRegistry.registries[0] ?? null, 'base', env);
      gitSetup(caseDir, ['checkout', '-q', '-b', 'feature'], env);
      gitSetup(caseDir, ['commit', '-q', '--allow-empty', '-m', 'feature'], env);
    } else {
      const parentRegistry = selectParentRegistry(baseRegistry.registries);
      const headRegistry = baseRegistry.registries[0] ?? null;
      commitRegistryState(caseDir, parentRegistry, 'parent', env);
      commitRegistryState(caseDir, headRegistry, 'head', env);
    }
    return { workDir: caseDir, ci: false };
  }

  if (baseRegistry.reason === 'ref-not-found') {
    gitSetup(caseDir, ['init', '-q', '-b', 'feature'], env);
    gitSetup(caseDir, ['commit', '-q', '--allow-empty', '-m', 'init'], env);
    return { workDir: caseDir, ci: true };
  }

  const originDir = join(caseDir, 'origin');
  const workDir = join(caseDir, 'work');
  mkdirSync(originDir, { recursive: true });
  gitSetup(originDir, ['init', '-q', '-b', 'main'], env);
  gitSetup(originDir, ['commit', '-q', '--allow-empty', '-m', 'first'], env);
  gitSetup(originDir, ['commit', '-q', '--allow-empty', '-m', 'second'], env);
  gitSetup(caseDir, ['clone', '-q', '--depth', '1', pathToFileURL(originDir).href, workDir], env);
  return { workDir, ci: true };
}

function buildCaseEnv(baseEnv: Env, isolatedHome: string, ci: boolean): NodeJS.ProcessEnv {
  const env = cleanEnv(baseEnv);
  delete env.CI;
  delete env.GITHUB_BASE_REF;
  env.NODE_PATH = '';
  env.HOME = isolatedHome;
  env.XDG_CONFIG_HOME = join(isolatedHome, '.config');
  if (ci) {
    env.CI = 'true';
  }
  return env;
}

export function createDefaultOnDiskRunner(
  bundlePath: string,
  options: DefaultOnDiskRunnerOptions = {},
): OnDiskProcessRunner {
  const timeoutMs = options.timeoutMs ?? DEFAULT_CASE_TIMEOUT_MS;
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const activeChildren = options.activeChildren;

  return (cwd, args, env) =>
    new Promise<OnDiskProcessResult>((resolve) => {
      const child = spawn(process.execPath, [bundlePath, ...args], {
        cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      activeChildren?.add(child);

      let stdout = '';
      let stderr = '';
      let outputBytes = 0;
      let timedOut = false;
      let outputExceeded = false;
      let settled = false;

      const killChild = (): void => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Process may have already exited.
        }
      };

      const timer = setTimeout(() => {
        timedOut = true;
        killChild();
      }, timeoutMs);

      const finish = (result: OnDiskProcessResult): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        activeChildren?.delete(child);
        if (timedOut) {
          resolve({
            ...result,
            error: new Error(`timed out after ${String(timeoutMs)}ms`),
          });
          return;
        }
        if (outputExceeded) {
          resolve({
            ...result,
            error: new Error(`output exceeded ${String(maxOutputBytes)} bytes`),
          });
          return;
        }
        resolve(result);
      };

      const appendChunk = (target: 'stdout' | 'stderr', chunk: string): void => {
        if (outputExceeded) return;
        const chunkBytes = Buffer.byteLength(chunk, 'utf8');
        if (outputBytes + chunkBytes > maxOutputBytes) {
          outputExceeded = true;
          killChild();
          return;
        }
        outputBytes += chunkBytes;
        if (target === 'stdout') {
          stdout += chunk;
        } else {
          stderr += chunk;
        }
      };

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        appendChunk('stdout', chunk);
      });
      child.stderr.on('data', (chunk: string) => {
        appendChunk('stderr', chunk);
      });
      child.on('error', (error: Error) => {
        finish({ exitCode: null, signal: null, stdout, stderr, error });
      });
      child.on('close', (exitCode, signal) => {
        finish({ exitCode, signal, stdout, stderr });
      });
    });
}

function parseCheckStderr(
  stderr: string,
  allowNoCommitsSkip: boolean,
): {
  readonly problems: string[];
  readonly unexpectedStderr: boolean;
} {
  const problems: string[] = [];
  let unexpectedStderr = false;
  for (const rawLine of stderr.split(/\r?\n/)) {
    if (rawLine === '') continue;
    if (allowNoCommitsSkip && NO_COMMITS_SKIP_LINE.test(rawLine)) continue;
    const match = PROBLEM_STDERR_LINE.exec(rawLine);
    if (match?.[1] !== undefined && match[3] !== undefined) {
      problems.push(`${match[3]}@${match[1]}`);
      continue;
    }
    unexpectedStderr = true;
  }
  return { problems, unexpectedStderr };
}

function evaluateCaseResult(
  testCase: SelftestCase,
  result: OnDiskProcessResult,
): { readonly line: SelftestLine; readonly observedRules: readonly string[] } {
  const expectedItems = (testCase.onDiskExpected ?? testCase.expected)
    .map(({ rule, file }) => `${rule}@${file}`)
    .sort();
  const expectedExitCode = expectedItems.length === 0 ? 0 : 1;
  const allowNoCommitsSkip =
    testCase.baseRegistry === undefined || testCase.baseRegistry.kind === 'none';
  const parsed = parseCheckStderr(result.stderr, allowNoCommitsSkip);
  const diagnostics: string[] = [];

  if (result.error !== undefined) {
    diagnostics.push(`error=${result.error.message}`);
  }
  if (result.signal !== null) {
    diagnostics.push(`signal=${result.signal}`);
  }
  if (
    result.error === undefined &&
    result.signal === null &&
    result.exitCode !== expectedExitCode
  ) {
    diagnostics.push(`exit=${String(result.exitCode)}`);
  }
  if (result.stdout !== '') {
    diagnostics.push('stdout-non-empty');
  }
  if (parsed.unexpectedStderr) {
    diagnostics.push('unexpected-stderr');
  }

  const actualItems = [...parsed.problems, ...diagnostics];
  const pass = diagnostics.length === 0 && notation(expectedItems) === notation(parsed.problems);
  const observedRules = pass ? parsed.problems.map((item) => item.slice(0, item.indexOf('@'))) : [];
  return {
    line: {
      pass,
      name: testCase.name,
      expected: notation(expectedItems),
      actual: notation(actualItems),
    },
    observedRules,
  };
}

interface SingleCaseContext {
  readonly testCase: SelftestCase;
  readonly caseIndex: number;
  readonly sharedRepo: string;
  readonly realTempDir: string;
  readonly isolatedHome: string;
  readonly baseEnv: Env;
  readonly gitEnv: Env;
  readonly runner: OnDiskProcessRunner;
}

interface SingleCaseOutcome {
  readonly line: SelftestLine;
  readonly observedRules: readonly string[];
}

async function runSingleCase(context: SingleCaseContext): Promise<SingleCaseOutcome> {
  const { testCase } = context;
  const project = overlay(memoryView(sampleFiles));
  testCase.edit?.(project);

  const args =
    testCase.gate === true ? ['check', '--fast', '--gate', 'merge'] : ['check', '--fast'];
  const baseRegistry = testCase.baseRegistry;

  if (baseRegistry === undefined || baseRegistry.kind === 'none') {
    materializeProject(context.sharedRepo, project);
    const env = buildCaseEnv(context.baseEnv, context.isolatedHome, false);
    const result = await context.runner(context.sharedRepo, args, env);
    return evaluateCaseResult(testCase, result);
  }

  const caseDir = join(context.realTempDir, `case-${String(context.caseIndex)}`);
  try {
    const { workDir, ci } = prepareDedicatedRepo(caseDir, baseRegistry, context.gitEnv);
    materializeProject(workDir, project);
    const env = buildCaseEnv(context.baseEnv, context.isolatedHome, ci);
    const result = await context.runner(workDir, args, env);
    return evaluateCaseResult(testCase, result);
  } finally {
    try {
      rmSync(caseDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race errors on teardown.
    }
  }
}

export async function runOnDiskBundleLayer(options: RunOnDiskOptions): Promise<SelftestLine[]> {
  if (options.runner === undefined && !existsSync(options.bundlePath)) {
    throw new Error(`bundle not found: ${options.bundlePath}`);
  }

  const cases = options.cases ?? selftestCases;
  const activeChildren = new Set<ChildProcess>();
  const runner =
    options.runner ?? createDefaultOnDiskRunner(options.bundlePath, { activeChildren });
  const tempDir = mkdtempSync(join(resolveTempBase(options.env), 'dh-selftest-on-disk-'));

  let aborted = false;
  const killActiveChildren = (): void => {
    for (const child of activeChildren) {
      try {
        child.kill('SIGKILL');
      } catch {
        // Process may have already exited.
      }
    }
    activeChildren.clear();
  };
  const cleanup = (): void => {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race errors (e.g. ENOTEMPTY/EBUSY during signal teardown).
    }
  };
  const onSignal = (signal: NodeJS.Signals): void => {
    aborted = true;
    killActiveChildren();
    cleanup();
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    process.kill(process.pid, signal);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  let workers: Promise<
    {
      readonly index: number;
      readonly line: SelftestLine;
      readonly observedRules: readonly string[];
    }[]
  >[] = [];

  try {
    const realTempDir = realpathSync.native(tempDir);
    assertTempOutsideRoots(realTempDir, options.cwd, options.env);

    const isolatedHome = join(realTempDir, 'home');
    mkdirSync(isolatedHome, { recursive: true });
    const gitEnv = buildCaseEnv(options.env, isolatedHome, false);

    const defaultConcurrency = Math.min(Math.max(availableParallelism(), 1), MAX_DEFAULT_WORKERS);
    const workerCount = Math.max(
      1,
      Math.min(options.concurrency ?? defaultConcurrency, cases.length),
    );

    let nextIndex = 0;
    const runWorker = async (
      workerId: number,
    ): Promise<
      {
        readonly index: number;
        readonly line: SelftestLine;
        readonly observedRules: readonly string[];
      }[]
    > => {
      const sharedRepo = join(realTempDir, `worker-${String(workerId)}`);
      let sharedInitialized = false;
      const batch: {
        readonly index: number;
        readonly line: SelftestLine;
        readonly observedRules: readonly string[];
      }[] = [];

      try {
        for (;;) {
          if (aborted) return batch;
          const index = nextIndex++;
          const testCase = cases[index];
          if (testCase === undefined) return batch;

          const needsDedicated =
            testCase.baseRegistry !== undefined && testCase.baseRegistry.kind !== 'none';
          if (!needsDedicated && !sharedInitialized) {
            mkdirSync(sharedRepo, { recursive: true });
            gitSetup(sharedRepo, ['init', '-q', '-b', 'main'], gitEnv);
            sharedInitialized = true;
          }

          const outcome = await runSingleCase({
            testCase,
            caseIndex: index,
            sharedRepo,
            realTempDir,
            isolatedHome,
            baseEnv: options.env,
            gitEnv,
            runner,
          });
          batch.push({ index, line: outcome.line, observedRules: outcome.observedRules });
        }
      } catch (error) {
        aborted = true;
        killActiveChildren();
        throw error;
      }
    };

    workers = Array.from({ length: workerCount }, (_, workerId) => runWorker(workerId));
    const batches = await Promise.all(workers);
    const ordered = batches.flat().sort((a, b) => a.index - b.index);
    const lines = ordered.map((entry) => entry.line);

    // coverage:<id> requires both a declared case expecting <id> (onDiskExpected ?? expected)
    // and actual observation of <id> from at least one passing on-disk case execution.
    const declaredCovered = new Set(
      cases.flatMap((testCase) =>
        (testCase.onDiskExpected ?? testCase.expected).map(({ rule }) => rule),
      ),
    );
    const observedCovered = new Set(ordered.flatMap((entry) => entry.observedRules));
    for (const { id } of checkRules) {
      const hit = declaredCovered.has(id) && observedCovered.has(id);
      lines.push({
        pass: hit,
        name: `coverage:${id}`,
        expected: id,
        actual: hit ? id : '-',
      });
    }
    return lines;
  } finally {
    aborted = true;
    killActiveChildren();
    await Promise.allSettled(workers);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    cleanup();
  }
}
