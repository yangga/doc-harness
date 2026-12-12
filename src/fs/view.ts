import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGit, type Env } from './git.ts';

export interface FileView {
  /**
   * Sorted paths. The array is frozen; a view that has not changed returns the same array, so
   * an overlay can tell whether its base changed.
   */
  paths(): readonly string[];
  read(path: string): string;
  exists(path: string): boolean;
}

// fatal: false turns bytes that are not UTF-8 into U+FFFD; ignoreBOM: true keeps a BOM.
const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });

/**
 * The text of a file's bytes as every check reads it (rules.md, 공통 규칙, 입력): UTF-8, a BOM
 * kept as the character U+FEFF, each ill-formed sequence replaced with U+FFFD, no Unicode
 * normalization. The same as `readFileSync(path, 'utf8')`, written out so it cannot drift.
 */
export function decodeText(bytes: Uint8Array): string {
  return utf8.decode(bytes);
}

export function sortPaths(paths: Iterable<string>): string[] {
  return [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Lists the files git tracks plus untracked files that are not ignored, keeping only regular
 * files that exist in the working tree. `root` must be the top level of the working tree.
 */
export function diskView(root: string, env: Env): FileView {
  // Ask git whether root is the top level (empty prefix) rather than comparing paths, which
  // differ in letter case on a case-insensitive file system ("myrepo" for "MyRepo").
  const [top = '', prefix = ''] = runGit(
    root,
    ['rev-parse', '--show-toplevel', '--show-prefix'],
    env,
  ).split('\n');
  if (prefix !== '') {
    throw new Error(`${root} is not the top level of its git working tree (${top})`);
  }
  const listed = runGit(
    root,
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    env,
  );
  const files = sortPaths(
    new Set(
      listed.split('\0').filter((entry) => {
        if (entry === '') return false;
        try {
          return lstatSync(join(root, entry)).isFile();
        } catch {
          return false;
        }
      }),
    ),
  );
  Object.freeze(files);
  const set = new Set(files);
  return {
    paths: () => files,
    read: (path) => {
      if (!set.has(path)) throw new Error(`file not found: ${path}`);
      return decodeText(readFileSync(join(root, path)));
    },
    exists: (path) => set.has(path),
  };
}
