import { mkdirSync, realpathSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  findBaseRefTipRegistry,
  findBaseRegistry,
  findBranchChangedFiles,
  REGISTRY_PATH,
} from '../../src/fs/base-registry.ts';
import {
  commitAll,
  git,
  initRepo,
  makeTempDir,
  removeDir,
  testEnv,
  writeFile,
} from '../helpers/git.ts';

let dir: string;
let root: string;

beforeEach(() => {
  dir = makeTempDir();
  root = join(dir, 'repo');
  mkdirSync(root);
  initRepo(root);
});

afterEach(() => {
  removeDir(dir);
});

function commitRegistry(text: string, at = root): void {
  writeFile(at, REGISTRY_PATH, text);
  commitAll(at, `registry ${text}`);
}

function find(env: Record<string, string> = {}, at = root) {
  return findBaseRegistry({ root: at, baseRef: 'main', env: { ...testEnv, ...env } });
}

function clone(...args: string[]): string {
  const target = join(dir, 'clone');
  git(dir, 'clone', '-q', ...args, `file://${realpathSync(root)}`, target);
  return target;
}

describe('findBaseRegistry', () => {
  it('runs with an allowlisted environment, whatever CI sets outside', () => {
    expect(Object.keys(testEnv).filter((key) => key === 'CI' || key.startsWith('GITHUB_'))).toEqual(
      [],
    );
    expect(testEnv.HOME).not.toBe(process.env.HOME);
  });

  it('skips when there are no commits', () => {
    expect(find()).toEqual({ kind: 'skip', reason: 'no-commits' });
    expect(find({ CI: 'true' })).toEqual({ kind: 'skip', reason: 'no-commits' });
  });

  it('throws with the git message outside a repository, even in CI', () => {
    const plain = join(dir, 'plain');
    mkdirSync(plain);
    expect(() => find({ CI: 'true' }, plain)).toThrow(/not a git repository/);
  });

  it('skips locally when no ref resolves', () => {
    commitRegistry('r1');
    git(root, 'branch', '-m', 'other');
    expect(find()).toEqual({ kind: 'skip', reason: 'ref-not-found' });
    expect(find({ CI: 'false' }).kind).toBe('skip');
  });

  it('reports missing refs when CI is true', () => {
    commitRegistry('r1');
    git(root, 'branch', '-m', 'other');
    expect(find({ CI: 'true', GITHUB_BASE_REF: 'dev' })).toEqual({
      kind: 'missing',
      reason: 'ref-not-found',
      refs: ['origin/dev', 'origin/main', 'main'],
    });
    expect(find({ CI: 'true' })).toEqual({
      kind: 'missing',
      reason: 'ref-not-found',
      refs: ['origin/main', 'main'],
    });
  });

  it('ignores an empty GITHUB_BASE_REF (push events)', () => {
    commitRegistry('r1');
    git(root, 'branch', '-m', 'other');
    expect(find({ CI: 'true', GITHUB_BASE_REF: '' })).toMatchObject({
      refs: ['origin/main', 'main'],
    });
  });

  it('uses HEAD and HEAD~1 when on the base branch', () => {
    commitRegistry('r1');
    commitRegistry('r2');
    expect(find()).toEqual({ kind: 'found', ref: 'main', registries: ['r2', 'r1'] });
  });

  it('uses null for the parent of a single root commit', () => {
    commitRegistry('r1');
    expect(find()).toEqual({ kind: 'found', ref: 'main', registries: ['r1', null] });
  });

  it('maps a parent commit without a registry to null', () => {
    writeFile(root, 'a.txt', 'a');
    commitAll(root, 'first');
    commitRegistry('r1');
    expect(find()).toMatchObject({ registries: ['r1', null] });
  });

  it('returns null when the base commit has no registry', () => {
    writeFile(root, 'a.txt', 'a');
    commitAll(root, 'first');
    git(root, 'switch', '-q', '-c', 'feature');
    commitRegistry('r1');
    expect(find()).toEqual({ kind: 'found', ref: 'main', registries: [null] });
  });

  it('treats a registry that is a symlink in the base commit as absent', () => {
    writeFile(root, 'docs/policies/real.json', 'linked');
    symlinkSync('real.json', join(root, REGISTRY_PATH));
    commitAll(root, 'symlinked registry');
    git(root, 'switch', '-q', '-c', 'feature');
    writeFile(root, 'a.txt', 'a');
    commitAll(root, 'feature');
    expect(find()).toEqual({ kind: 'found', ref: 'main', registries: [null] });
  });

  it('uses the merge-base on a feature branch', () => {
    commitRegistry('base');
    git(root, 'switch', '-q', '-c', 'feature');
    commitRegistry('feature');
    git(root, 'switch', '-q', 'main');
    commitRegistry('main-moved');
    git(root, 'switch', '-q', 'feature');
    expect(find()).toEqual({ kind: 'found', ref: 'main', registries: ['base'] });
  });

  it('uses an empty base for unrelated histories', () => {
    commitRegistry('main');
    git(root, 'switch', '-q', '--orphan', 'feature');
    commitRegistry('orphan');
    expect(find({ CI: 'true' })).toEqual({ kind: 'found', ref: 'main', registries: [null] });
  });

  it('finds origin/main from a detached HEAD without a local main', () => {
    commitRegistry('r1');
    const target = clone();
    git(target, 'switch', '-q', '--detach', 'origin/main');
    git(target, 'branch', '-D', 'main');
    expect(find({}, target)).toEqual({
      kind: 'found',
      ref: 'origin/main',
      registries: ['r1', null],
    });
  });

  it('uses the merge-base for a detached feature commit with only origin/main (PR shape)', () => {
    commitRegistry('base');
    git(root, 'switch', '-q', '-c', 'feature');
    commitRegistry('feature');
    git(root, 'switch', '-q', 'main');
    commitRegistry('main-moved');
    const target = clone('--no-single-branch');
    git(target, 'switch', '-q', '--detach', 'origin/feature');
    git(target, 'branch', '-D', 'main');
    expect(find({ CI: 'true' }, target)).toEqual({
      kind: 'found',
      ref: 'origin/main',
      registries: ['base'],
    });
  });

  it('prefers origin/<baseRef> over a local branch that points elsewhere', () => {
    commitRegistry('r1');
    const target = clone();
    commitRegistry('local-only', target);
    git(target, 'switch', '-q', '-c', 'feature');
    commitRegistry('feature', target);
    expect(find({}, target)).toEqual({ kind: 'found', ref: 'origin/main', registries: ['r1'] });
  });

  it('prefers GITHUB_BASE_REF over baseRef', () => {
    commitRegistry('r1');
    git(root, 'branch', 'release');
    git(root, 'switch', '-q', 'release');
    commitRegistry('r2');
    git(root, 'switch', '-q', 'main');
    const target = clone();
    git(target, 'switch', '-q', '-c', 'work', 'origin/release');
    expect(find({ GITHUB_BASE_REF: 'release' }, target)).toEqual({
      kind: 'found',
      ref: 'origin/release',
      registries: ['r2', 'r1'],
    });
  });

  it('is not shadowed by a tag named like the base branch', () => {
    commitRegistry('r1');
    git(root, 'tag', 'main');
    git(root, 'switch', '-q', '-c', 'feature');
    commitRegistry('feature');
    git(root, 'switch', '-q', 'main');
    commitRegistry('r2');
    git(root, 'switch', '-q', 'feature');
    // refs/tags/main points at r1 and would win over refs/heads/main for the short name "main".
    expect(find()).toEqual({ kind: 'found', ref: 'main', registries: ['r1'] });
    git(root, 'switch', '-q', 'main');
    expect(find()).toEqual({ kind: 'found', ref: 'main', registries: ['r2', 'r1'] });
  });

  it('is not shadowed by a local branch named origin/<baseRef>', () => {
    commitRegistry('r1');
    commitRegistry('r2');
    const target = clone();
    git(target, 'branch', 'origin/main', 'HEAD~1');
    git(target, 'switch', '-q', '-c', 'feature');
    commitRegistry('feature', target);
    expect(find({}, target)).toEqual({ kind: 'found', ref: 'origin/main', registries: ['r2'] });
  });

  it('ignores GIT_DIR from the environment', () => {
    commitRegistry('r1');
    const linked = join(dir, 'linked');
    git(root, 'worktree', 'add', '-q', '-b', 'feature', linked);
    commitRegistry('feature', linked);
    // With GIT_DIR honoured, HEAD would be the main worktree's HEAD (main), giving ['r1', null].
    const env = { GIT_DIR: join(realpathSync(root), '.git') };
    expect(find(env, linked)).toEqual({ kind: 'found', ref: 'main', registries: ['r1'] });
  });

  describe('shallow clones', () => {
    beforeEach(() => {
      commitRegistry('base');
      git(root, 'switch', '-q', '-c', 'feature');
      commitRegistry('feature');
      git(root, 'switch', '-q', 'main');
      commitRegistry('main-moved');
    });

    it('fails in CI and skips locally when the merge-base is cut off', () => {
      const target = clone('--depth', '1', '--no-single-branch');
      git(target, 'switch', '-q', '--detach', 'origin/feature');
      expect(find({ CI: 'true' }, target)).toEqual({
        kind: 'missing',
        reason: 'shallow',
        refs: ['origin/main'],
      });
      expect(find({}, target)).toEqual({ kind: 'skip', reason: 'shallow' });
    });

    it('fails in CI when HEAD~1 is cut off on the base branch', () => {
      const target = clone('--depth', '1');
      expect(find({ CI: 'true' }, target)).toEqual({
        kind: 'missing',
        reason: 'shallow',
        refs: ['origin/main'],
      });
    });
  });
});

describe('findBaseRefTipRegistry', () => {
  function findTip(env: Record<string, string> = {}, at = root): string | null {
    return findBaseRefTipRegistry({ root: at, baseRef: 'main', env: { ...testEnv, ...env } });
  }

  it('returns null when there are no commits or no matching base ref', () => {
    expect(findTip()).toBeNull();
    commitRegistry('r1');
    git(root, 'branch', '-m', 'other');
    expect(findTip()).toBeNull();
  });

  it('reads the tip of the base ref even when it moved past the merge-base', () => {
    commitRegistry('base');
    git(root, 'switch', '-q', '-c', 'feature');
    commitRegistry('feature');
    git(root, 'switch', '-q', 'main');
    commitRegistry('main-tip');
    git(root, 'switch', '-q', 'feature');

    expect(findTip()).toBe('main-tip');
  });

  it('returns null when the base ref tip has no regular registry file', () => {
    writeFile(root, 'a.txt', 'a');
    commitAll(root, 'no registry');
    expect(findTip()).toBeNull();
  });

  it('prefers GITHUB_BASE_REF and origin/<baseRef> over local <baseRef>', () => {
    commitRegistry('r1');
    git(root, 'branch', 'release');
    git(root, 'switch', '-q', 'release');
    commitRegistry('release-tip');
    git(root, 'switch', '-q', 'main');

    const target = clone();
    commitRegistry('local-main', target);
    expect(findTip({}, target)).toBe('r1');
    expect(findTip({ GITHUB_BASE_REF: 'release' }, target)).toBe('release-tip');
  });
});

describe('findBranchChangedFiles', () => {
  function findChanged(env: Record<string, string> = {}, at = root): readonly string[] | null {
    return findBranchChangedFiles({ root: at, baseRef: 'main', env: { ...testEnv, ...env } });
  }

  it('returns null when there are no commits, no base ref, or no merge-base', () => {
    expect(findChanged()).toBeNull();

    writeFile(root, 'a.md', 'a');
    commitAll(root, 'init');
    git(root, 'branch', '-m', 'other');
    expect(findChanged()).toBeNull();

    git(root, 'branch', '-m', 'main');
    git(root, 'switch', '-q', '--orphan', 'orphan');
    writeFile(root, 'o.md', 'o');
    commitAll(root, 'orphan');
    expect(findChanged()).toBeNull();
  });

  it('includes committed, staged, unstaged, deleted, and untracked files while excluding base-only and ignored files', () => {
    writeFile(root, '.gitignore', '*.ignored\n');
    writeFile(root, 'shared.md', 'v1');
    writeFile(root, 'to-delete.md', 'bye');
    commitAll(root, 'base');

    git(root, 'switch', '-q', '-c', 'feature');
    writeFile(root, 'committed.md', 'c1');
    commitAll(root, 'feature commit');

    git(root, 'switch', '-q', 'main');
    writeFile(root, 'main-only.md', 'm1');
    commitAll(root, 'main advance');

    git(root, 'switch', '-q', 'feature');
    writeFile(root, 'shared.md', 'v2');
    writeFile(root, 'staged.md', 's1');
    git(root, 'add', 'staged.md');
    unlinkSync(join(root, 'to-delete.md'));
    writeFile(root, 'untracked.md', 'u1');
    writeFile(root, 'skip.ignored', 'ignored');

    expect(findChanged()).toEqual([
      'committed.md',
      'shared.md',
      'staged.md',
      'to-delete.md',
      'untracked.md',
    ]);
  });

  it('returns only local edits and untracked files when on the base branch', () => {
    writeFile(root, 'a.md', 'a');
    commitAll(root, 'init');
    expect(findChanged()).toEqual([]);

    writeFile(root, 'a.md', 'a2');
    writeFile(root, 'new.md', 'new');
    expect(findChanged()).toEqual(['a.md', 'new.md']);
  });

  it('returns null in a shallow clone when merge-base is unavailable', () => {
    commitRegistry('base');
    git(root, 'switch', '-q', '-c', 'feature');
    commitRegistry('feature');
    git(root, 'switch', '-q', 'main');
    commitRegistry('main-moved');

    const target = clone('--depth', '1', '--no-single-branch');
    git(target, 'switch', '-q', '--detach', 'origin/feature');
    expect(findChanged({}, target)).toBeNull();
  });
});
