import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

import { gitEnv } from './embedded-source.ts';

function git(root: string, args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd: root,
    // No GIT_DIR from a hook; no index refresh lock, since status only reads here.
    env: { ...gitEnv(), GIT_OPTIONAL_LOCKS: '0' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/**
 * The commit the bundle is built from: `git rev-parse HEAD`, with `-dirty` appended when the
 * working tree has changes (untracked files included). Throws a clear error when `root` is not
 * the top level of a git repository with at least one commit, instead of recording an outer
 * repository's HEAD or failing with git's raw message.
 */
export function sourceCommit(root: string): string {
  let top: string;
  let head: string;
  try {
    top = git(root, ['rev-parse', '--show-toplevel']);
    head = git(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
  } catch {
    throw new Error(
      `${root} is not a git repository with commits; sourceCommit needs git rev-parse HEAD`,
    );
  }
  if (realpathSync(top) !== realpathSync(root)) {
    throw new Error(`${root} is inside another git repository (${top}); build from a clone`);
  }
  // --untracked-files=normal overrides a status.showUntrackedFiles=no setting.
  const dirty = git(root, ['status', '--porcelain', '--untracked-files=normal']) !== '';
  return dirty ? `${head}-dirty` : head;
}
