import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CommandResult {
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface E2eContext {
  readonly repoRoot: string;
  readonly tempRoot: string;
  readonly isolatedBundle: string;
  readonly isolatedHome: string;
  readonly isolatedXdg: string;
  readonly projectDir: string;
  readonly bareRemoteDir: string;
  readonly normalCloneDir: string;
  readonly noSymlinkCloneDir: string;
  readonly lefthookCloneDir: string;
  readonly worktreeDir: string;
  readonly tsPnpmDir: string;
  readonly realEnv: Readonly<NodeJS.ProcessEnv>;
}

export interface ProblemLine {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
  readonly message: string;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const PROBLEM_LINE_RE = /^(.+?):(\d+) ([a-z][a-z0-9-]*) (.+)$/;
const GIT_IDENTITY_ARGS: readonly string[] = [
  '-c',
  'user.name=E2E Tester',
  '-c',
  'user.email=e2e@example.com',
  '-c',
  'commit.gpgsign=false',
];

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

export function assertEqual(actual: unknown, expected: unknown, label: string): void {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(`${label}: expected ${expectedJson}, got ${actualJson}`);
  }
}

export function formatCommandOutput(result: CommandResult): string {
  const parts: string[] = [
    `status=${String(result.status)}`,
    ...(result.signal === null ? [] : [`signal=${result.signal}`]),
  ];
  if (result.stdout.trim() !== '') {
    parts.push(`stdout:\n${result.stdout.trimEnd()}`);
  }
  if (result.stderr.trim() !== '') {
    parts.push(`stderr:\n${result.stderr.trimEnd()}`);
  }
  return parts.join('\n');
}

export function assertExit(result: CommandResult, expectedStatus: number, label: string): void {
  if (result.status !== expectedStatus || result.signal !== null) {
    throw new Error(
      `${label}: expected exit ${String(expectedStatus)}\n${formatCommandOutput(result)}`,
    );
  }
}

export function parseProblemLines(stderr: string): readonly ProblemLine[] {
  const problems: ProblemLine[] = [];
  for (const rawLine of stderr.split(/\r?\n/)) {
    if (rawLine === '') continue;
    const match = PROBLEM_LINE_RE.exec(rawLine);
    if (
      match?.[1] !== undefined &&
      match[2] !== undefined &&
      match[3] !== undefined &&
      match[4] !== undefined
    ) {
      problems.push({
        file: match[1],
        line: Number.parseInt(match[2], 10),
        rule: match[3],
        message: match[4],
      });
    }
  }
  return problems;
}

export function assertRule(
  result: CommandResult,
  ruleId: string,
  label: string,
  expectedFile?: string,
): void {
  const problems = parseProblemLines(result.stderr);
  const matched = problems.some(
    (problem) =>
      problem.rule === ruleId && (expectedFile === undefined || problem.file === expectedFile),
  );
  if (!matched) {
    const target = expectedFile === undefined ? ruleId : `${ruleId}@${expectedFile}`;
    throw new Error(`${label}: expected rule ${target}\n${formatCommandOutput(result)}`);
  }
}

export function assertContains(text: string, substring: string, label: string): void {
  if (!text.includes(substring)) {
    throw new Error(`${label}: expected output to contain ${JSON.stringify(substring)}\n${text}`);
  }
}

export function assertNotContains(text: string, substring: string, label: string): void {
  if (text.includes(substring)) {
    throw new Error(
      `${label}: expected output NOT to contain ${JSON.stringify(substring)}\n${text}`,
    );
  }
}

function assertNoAncestorNodeModules(dir: string): void {
  let current = realpathSync.native(dir);
  for (;;) {
    if (existsSync(join(current, 'node_modules'))) {
      throw new Error(`Isolated temp directory has node_modules in ancestor chain: ${current}`);
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

export function createE2eContext(): E2eContext {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const distBundle = join(repoRoot, 'dist', 'dh.mjs');
  if (!existsSync(distBundle)) {
    throw new Error(`Built bundle not found: ${distBundle}. Run pnpm build first.`);
  }

  const rawTempRoot = mkdtempSync(join(tmpdir(), 'dh-e2e-'));
  try {
    const tempRoot = realpathSync.native(rawTempRoot);
    assertNoAncestorNodeModules(tempRoot);

    const bundleDir = join(tempRoot, 'bundle');
    mkdirSync(bundleDir, { recursive: true });
    const isolatedBundle = join(bundleDir, 'dh.mjs');
    copyFileSync(distBundle, isolatedBundle);
    chmodSync(isolatedBundle, 0o755);

    const isolatedHome = join(tempRoot, 'home');
    const isolatedXdg = join(tempRoot, 'xdg');
    mkdirSync(isolatedHome, { recursive: true });
    mkdirSync(isolatedXdg, { recursive: true });

    return {
      repoRoot,
      tempRoot,
      isolatedBundle,
      isolatedHome,
      isolatedXdg,
      projectDir: join(tempRoot, 'project'),
      bareRemoteDir: join(tempRoot, 'remote.git'),
      normalCloneDir: join(tempRoot, 'clone-normal'),
      noSymlinkCloneDir: join(tempRoot, 'clone-nosym'),
      lefthookCloneDir: join(tempRoot, 'clone-lefthook'),
      worktreeDir: join(tempRoot, 'worktree-lefthook'),
      tsPnpmDir: join(tempRoot, 'project-ts-pnpm'),
      realEnv: { ...process.env },
    };
  } catch (error) {
    cleanupTempRoot(rawTempRoot);
    throw error;
  }
}

function stripGitAndHarnessVars(sourceEnv: Readonly<NodeJS.ProcessEnv>): NodeJS.ProcessEnv {
  const cleaned: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) continue;
    if (key.startsWith('GIT_')) continue;
    if (
      key === 'CI' ||
      key === 'GITHUB_BASE_REF' ||
      key === 'DH_ALLOW_PROTECTED' ||
      key === 'DH_HOOK_LOG'
    ) {
      continue;
    }
    cleaned[key] = value;
  }
  const nodeBinDir = dirname(process.execPath);
  const existingPath = cleaned.PATH ?? '';
  cleaned.PATH = existingPath === '' ? nodeBinDir : `${nodeBinDir}${delimiter}${existingPath}`;
  cleaned.NODE_PATH = '';
  return cleaned;
}

export function isolatedEnv(
  ctx: E2eContext,
  extra: Readonly<Record<string, string | undefined>> = {},
): NodeJS.ProcessEnv {
  const env = stripGitAndHarnessVars(ctx.realEnv);
  env.HOME = ctx.isolatedHome;
  env.XDG_CONFIG_HOME = ctx.isolatedXdg;
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) {
      Reflect.deleteProperty(env, key);
    } else {
      env[key] = value;
    }
  }
  return env;
}

export function pnpmEnv(
  ctx: E2eContext,
  extra: Readonly<Record<string, string | undefined>> = {},
): NodeJS.ProcessEnv {
  const env = stripGitAndHarnessVars(ctx.realEnv);
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) {
      Reflect.deleteProperty(env, key);
    } else {
      env[key] = value;
    }
  }
  return env;
}

export function runCommand(
  command: string,
  args: readonly string[],
  options: {
    readonly cwd: string;
    readonly env: NodeJS.ProcessEnv;
    readonly input?: string;
    readonly timeoutMs?: number;
  },
): CommandResult {
  const result = spawnSync(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    input: options.input,
    encoding: 'utf8',
    timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER_BYTES,
    stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  if (result.error !== undefined) {
    throw new Error(`Failed to spawn ${command} ${args.join(' ')}: ${result.error.message}`);
  }
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

export function runSh(
  shellCommand: string,
  options: {
    readonly cwd: string;
    readonly env: NodeJS.ProcessEnv;
    readonly input?: string;
    readonly timeoutMs?: number;
  },
): CommandResult {
  return runCommand('sh', ['-c', shellCommand], options);
}

/** Runs the standalone isolated `dist/dh.mjs` bundle. MUST ONLY be used for `init`. */
export function runInitBundle(
  ctx: E2eContext,
  args: readonly string[],
  cwd: string = ctx.tempRoot,
): CommandResult {
  return runCommand(process.execPath, [ctx.isolatedBundle, ...args], {
    cwd,
    env: isolatedEnv(ctx),
  });
}

/** Runs the installed `tooling/doc-harness/dh.mjs` inside `projectDir`. */
export function runInstalledDh(
  ctx: E2eContext,
  projectDir: string,
  args: readonly string[],
  options: {
    readonly extraEnv?: Readonly<Record<string, string | undefined>>;
    readonly timeoutMs?: number;
  } = {},
): CommandResult {
  const installedPath = join(projectDir, 'tooling', 'doc-harness', 'dh.mjs');
  assert(existsSync(installedPath), `Installed bundle missing at ${installedPath}`);
  return runCommand(process.execPath, [installedPath, ...args], {
    cwd: projectDir,
    env: isolatedEnv(ctx, options.extraEnv),
    timeoutMs: options.timeoutMs,
  });
}

/** Runs the installed `tooling/doc-harness/dh.mjs` inside `projectDir` with a custom env. */
export function runInstalledDhWithEnv(
  projectDir: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): CommandResult {
  const installedPath = join(projectDir, 'tooling', 'doc-harness', 'dh.mjs');
  assert(existsSync(installedPath), `Installed bundle missing at ${installedPath}`);
  return runCommand(process.execPath, [installedPath, ...args], {
    cwd: projectDir,
    env,
    timeoutMs,
  });
}

export function gitRaw(
  ctx: E2eContext,
  cwd: string,
  args: readonly string[],
  extraEnv: Readonly<Record<string, string | undefined>> = {},
): CommandResult {
  return runCommand('git', [...GIT_IDENTITY_ARGS, ...args], {
    cwd,
    env: isolatedEnv(ctx, extraEnv),
  });
}

export function git(
  ctx: E2eContext,
  cwd: string,
  args: readonly string[],
  extraEnv: Readonly<Record<string, string | undefined>> = {},
): string {
  const result = gitRaw(ctx, cwd, args, extraEnv);
  assertExit(result, 0, `git ${args.join(' ')}`);
  return result.stdout;
}

export function writeText(root: string, relPath: string, content: string): void {
  const fullPath = join(root, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, 'utf8');
}

export function readText(root: string, relPath: string): string {
  return readFileSync(join(root, relPath), 'utf8');
}

export function readJsonRecord(root: string, relPath: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readText(root, relPath));
  if (!isRecord(parsed)) {
    throw new Error(`Expected JSON object in ${relPath}`);
  }
  return parsed;
}

export function snapshotTree(root: string): Record<string, string> {
  const snapshot: Record<string, string> = {};
  const walk = (rel: string): void => {
    const dir = rel === '' ? root : join(root, rel);
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const fullPath = join(root, next);
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        snapshot[next] = 'symlink';
      } else if (stat.isDirectory()) {
        walk(next);
      } else {
        snapshot[next] = createHash('sha256').update(readFileSync(fullPath)).digest('hex');
      }
    }
  };
  walk('');
  return snapshot;
}

export function restoreClean(ctx: E2eContext, repoDir: string): void {
  git(ctx, repoDir, ['reset', '--hard', 'HEAD']);
  git(ctx, repoDir, ['clean', '-fd']);
}

export function cleanupTempRoot(tempRoot: string): void {
  rmSync(tempRoot, { recursive: true, force: true });
}

export function runStep(id: string, title: string, fn: () => void): void {
  try {
    fn();
    process.stdout.write(`PASS ${id} ${title}\n`);
  } catch (error) {
    process.stderr.write(`FAIL ${id} ${title}: ${errorMessage(error)}\n`);
    throw error;
  }
}
