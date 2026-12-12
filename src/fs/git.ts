import { execFileSync } from 'node:child_process';

export type Env = Readonly<Record<string, string | undefined>>;

/** A git command that ran and exited with a non-zero status. */
export class GitError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'GitError';
    this.status = status;
  }
}

export function cleanEnv(env: Env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith('GIT_')) out[key] = value;
  }
  return out;
}

function exitStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('status' in error)) return null;
  return typeof error.status === 'number' ? error.status : null;
}

function hasErrorCode(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
  );
}

/** The last `fatal:` line of git's stderr, or its first line when there is none. */
function stderrDetail(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('stderr' in error)) return '';
  const { stderr } = error;
  const text =
    typeof stderr === 'string' ? stderr : Buffer.isBuffer(stderr) ? stderr.toString() : '';
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.findLast((line) => line.startsWith('fatal:')) ?? lines[0] ?? '';
}

/**
 * Turns what execFileSync threw into the error runGit throws. A non-zero exit status becomes a
 * GitError. Errors that are not an exit status (git missing: ENOENT, output over maxBuffer:
 * ENOBUFS, killed by a signal) are returned as they are, even when Node also set `status`.
 */
export function toGitError(error: unknown, cwd: string, args: readonly string[]): unknown {
  const status = exitStatus(error);
  if (hasErrorCode(error) || status === null || status === 0) return error;
  const detail = stderrDetail(error);
  return new GitError(
    status,
    `git ${args[0] ?? ''} failed in ${cwd} (exit ${String(status)})${detail === '' ? '' : `: ${detail}`}`,
  );
}

/**
 * Runs git with every GIT_* variable removed. A non-zero exit becomes a GitError whose message
 * carries git's `fatal:` line (for example "fatal: not a git repository ..."). Other errors,
 * such as git not being installed (ENOENT) or a listing over maxBuffer (ENOBUFS), are rethrown
 * as they are.
 */
export function runGit(cwd: string, args: readonly string[], env: Env): string {
  try {
    return execFileSync('git', args, {
      cwd,
      env: cleanEnv(env),
      encoding: 'utf8',
      // Below V8's maximum string length so a huge listing fails as ENOBUFS, not a crash.
      maxBuffer: 1 << 28,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw toGitError(error, cwd, args);
  }
}

/**
 * Like runGit, but returns null when git exits with status 1, which the commands used here
 * (`rev-parse --verify --quiet`, `merge-base`) use for "no such commit". Every other failure,
 * including 128 (not a repository, refused by safe.directory, corrupt), is rethrown.
 */
export function tryGit(cwd: string, args: readonly string[], env: Env): string | null {
  try {
    return runGit(cwd, args, env);
  } catch (error) {
    if (error instanceof GitError && error.status === 1) return null;
    throw error;
  }
}

/** The top level of the working tree that contains `cwd`. Throws a GitError outside a repository. */
export function gitTopLevel(cwd: string, env: Env): string {
  return runGit(cwd, ['rev-parse', '--show-toplevel'], env).replace(/\r?\n$/, '');
}
