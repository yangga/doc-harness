import { runGit, tryGit, type Env } from './git.ts';
import { sortPaths } from './view.ts';

export const REGISTRY_PATH = 'docs/policies/registry.json';

export type BaseRegistryResult =
  | { kind: 'skip'; reason: 'no-commits' | 'ref-not-found' | 'shallow' }
  | { kind: 'missing'; reason: 'ref-not-found' | 'shallow'; refs: string[] }
  | { kind: 'found'; ref: string; registries: (string | null)[] };

export interface FindBaseRegistryOptions {
  root: string;
  baseRef: string;
  env: Env;
}

interface Candidate {
  /** Name used in output, e.g. `origin/main`. */
  name: string;
  /** Full ref name, so a tag or an oddly named branch cannot shadow it. */
  full: string;
}

interface ResolvedBaseRef {
  name: string;
  commit: string;
}

function resolveCommit(root: string, rev: string, env: Env): string | null {
  const out = tryGit(root, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], env);
  return out === null ? null : out.trim();
}

function resolveBaseRef(
  root: string,
  baseRef: string,
  env: Env,
): { found: ResolvedBaseRef | undefined; candidates: Candidate[] } {
  const candidates: Candidate[] = [];
  const githubBase = env.GITHUB_BASE_REF;
  if (githubBase !== undefined && githubBase !== '') {
    candidates.push({ name: `origin/${githubBase}`, full: `refs/remotes/origin/${githubBase}` });
  }
  candidates.push(
    { name: `origin/${baseRef}`, full: `refs/remotes/origin/${baseRef}` },
    { name: baseRef, full: `refs/heads/${baseRef}` },
  );

  for (const candidate of candidates) {
    const commit = resolveCommit(root, candidate.full, env);
    if (commit !== null) {
      return { found: { name: candidate.name, commit }, candidates };
    }
  }
  return { found: undefined, candidates };
}

/** The registry text at `commit`, or null when there is no regular file at REGISTRY_PATH. */
function readRegistryAt(root: string, commit: string | null, env: Env): string | null {
  if (commit === null) return null;
  const listing = runGit(root, ['ls-tree', '-z', commit, '--', REGISTRY_PATH], env);
  const match = /^(\d+) (\w+) ([0-9a-f]+)\t/.exec(listing);
  if (match === null) return null;
  const [, mode, type, object] = match;
  if (type !== 'blob' || (mode !== '100644' && mode !== '100755') || object === undefined) {
    return null;
  }
  return runGit(root, ['cat-file', 'blob', object], env);
}

function isShallow(root: string, env: Env): boolean {
  return runGit(root, ['rev-parse', '--is-shallow-repository'], env).trim() === 'true';
}

function splitNullPaths(output: string): string[] {
  return output.split('\0').filter((entry) => entry !== '');
}

export function findBaseRegistry(options: FindBaseRegistryOptions): BaseRegistryResult {
  const { root, baseRef, env } = options;
  const ci = env.CI === 'true';
  const head = resolveCommit(root, 'HEAD', env);
  if (head === null) return { kind: 'skip', reason: 'no-commits' };

  const { found, candidates } = resolveBaseRef(root, baseRef, env);
  if (found === undefined) {
    return ci
      ? { kind: 'missing', reason: 'ref-not-found', refs: candidates.map((c) => c.name) }
      : { kind: 'skip', reason: 'ref-not-found' };
  }

  // A shallow clone hides history, so a missing merge-base or parent says nothing about the
  // base registry. Fail in CI (fetch-depth: 0 is required) instead of comparing with nothing.
  const shallow = (): BaseRegistryResult =>
    ci
      ? { kind: 'missing', reason: 'shallow', refs: [found.name] }
      : { kind: 'skip', reason: 'shallow' };

  const mergeBase = tryGit(root, ['merge-base', found.commit, head], env)?.trim() ?? null;
  let commits: (string | null)[];
  if (mergeBase === null) {
    if (isShallow(root, env)) return shallow();
    commits = [null]; // unrelated histories: no common ancestor, compare with an empty registry
  } else if (mergeBase === head) {
    const parent = resolveCommit(root, 'HEAD~1', env);
    if (parent === null && isShallow(root, env)) return shallow();
    commits = [head, parent];
  } else {
    commits = [mergeBase];
  }
  return {
    kind: 'found',
    ref: found.name,
    registries: commits.map((commit) => readRegistryAt(root, commit, env)),
  };
}

export function findBaseRefTipRegistry(options: FindBaseRegistryOptions): string | null {
  const { root, baseRef, env } = options;
  const { found } = resolveBaseRef(root, baseRef, env);
  if (found === undefined) return null;
  return readRegistryAt(root, found.commit, env);
}

export function findBranchChangedFiles(options: FindBaseRegistryOptions): readonly string[] | null {
  const { root, baseRef, env } = options;
  const head = resolveCommit(root, 'HEAD', env);
  if (head === null) return null;

  const { found } = resolveBaseRef(root, baseRef, env);
  if (found === undefined) return null;

  const mergeBase = tryGit(root, ['merge-base', found.commit, head], env)?.trim() ?? null;
  if (mergeBase === null) return null;

  const diffOut = runGit(root, ['diff', '--name-only', '-z', mergeBase], env);
  const untrackedOut = runGit(root, ['ls-files', '--others', '--exclude-standard', '-z'], env);
  return sortPaths(new Set([...splitNullPaths(diffOut), ...splitNullPaths(untrackedOut)]));
}
