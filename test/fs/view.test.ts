import { existsSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decodeText, diskView } from '../../src/fs/view.ts';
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

/** Whether the temporary folder's file system ignores letter case (macOS and Windows defaults). */
const caseInsensitive = (() => {
  const probe = makeTempDir();
  try {
    mkdirSync(join(probe, 'case'));
    return existsSync(join(probe, 'CASE'));
  } finally {
    removeDir(probe);
  }
})();

beforeEach(() => {
  dir = makeTempDir();
  root = join(dir, 'repo');
  mkdirSync(root);
  initRepo(root);
});

afterEach(() => {
  removeDir(dir);
});

describe('diskView', () => {
  it('lists tracked and untracked files, skips ignored ones', () => {
    writeFile(root, 'a.txt', 'a');
    writeFile(root, '.gitignore', 'ignored.txt\n');
    commitAll(root, 'init');
    writeFile(root, 'sub/b.txt', 'b');
    writeFile(root, 'ignored.txt', 'x');
    const view = diskView(root, testEnv);
    expect(view.paths()).toEqual(['.gitignore', 'a.txt', 'sub/b.txt']);
    expect(view.exists('a.txt')).toBe(true);
    expect(view.exists('ignored.txt')).toBe(false);
    expect(view.read('sub/b.txt')).toBe('b');
  });

  it('works in a repository with no commits', () => {
    writeFile(root, 'a.txt', 'a');
    expect(diskView(root, testEnv).paths()).toEqual(['a.txt']);
  });

  it('skips tracked files deleted from the working tree', () => {
    writeFile(root, 'a.txt', 'a');
    writeFile(root, 'b.txt', 'b');
    commitAll(root, 'init');
    rmSync(join(root, 'a.txt'));
    expect(diskView(root, testEnv).paths()).toEqual(['b.txt']);
  });

  it('skips file and directory symlinks', () => {
    writeFile(root, 'real/x.txt', 'x');
    symlinkSync('real', join(root, 'dirlink'));
    symlinkSync('real/x.txt', join(root, 'filelink'));
    commitAll(root, 'init');
    const view = diskView(root, testEnv);
    expect(view.paths()).toEqual(['real/x.txt']);
    expect(view.exists('dirlink')).toBe(false);
  });

  it('reads only listed files', () => {
    writeFile(root, '.gitignore', 'ignored.txt\n');
    writeFile(root, 'ignored.txt', 'x');
    writeFile(root, 'real.txt', 'r');
    symlinkSync('real.txt', join(root, 'link.txt'));
    writeFile(dir, 'outside.txt', 'o');
    const view = diskView(root, testEnv);
    for (const path of ['ignored.txt', 'link.txt', '../outside.txt', 'nope.txt']) {
      expect(() => view.read(path)).toThrow(`file not found: ${path}`);
    }
  });

  it('strips GIT_* variables so a linked worktree is listed from its own index', () => {
    writeFile(root, '.gitignore', '*.log\n');
    writeFile(root, 'main.txt', 'm');
    commitAll(root, 'init');
    const linked = join(dir, 'linked');
    git(root, 'worktree', 'add', '-q', '-b', 'feature', linked);
    // kept.log is ignored, so it is listed only when git reads the linked worktree's own index,
    // where it was force-added. With GIT_DIR pointing at the main repository it would vanish.
    writeFile(linked, 'kept.log', 'k');
    git(linked, 'add', '-f', 'kept.log');
    commitAll(linked, 'force-add log');
    const env = { ...testEnv, GIT_DIR: join(realpathSync(root), '.git') };
    expect(diskView(linked, env).paths()).toEqual(['.gitignore', 'kept.log', 'main.txt']);
  });

  it('rejects a subdirectory of the working tree as root', () => {
    writeFile(root, 'sub/a.txt', 'a');
    expect(() => diskView(join(root, 'sub'), testEnv)).toThrow('is not the top level');
  });

  it.skipIf(!caseInsensitive)(
    'accepts the top level spelled in another letter case on a case-insensitive file system',
    () => {
      writeFile(root, 'a.txt', 'a');
      const upper = join(dir, 'REPO');
      expect(diskView(upper, testEnv).paths()).toEqual(['a.txt']);
    },
  );

  it('reports a directory outside any repository with the git message', () => {
    const plain = join(dir, 'plain');
    mkdirSync(plain);
    expect(() => diskView(plain, testEnv)).toThrow(/not a git repository/);
  });
});

describe('decodeText', () => {
  it('keeps_a_BOM_replaces_bad_bytes_and_does_not_normalize_(review_F5)', () => {
    const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);
    expect(decodeText(bytes(0xef, 0xbb, 0xbf, 0x23))).toBe('\uFEFF#');
    expect(decodeText(bytes(0xff, 0x41, 0xe2, 0x82, 0x41))).toBe('\uFFFDA\uFFFDA');
    const nfd = '규칙'.normalize('NFD');
    expect(decodeText(new TextEncoder().encode(nfd))).toBe(nfd);
    for (const sample of [
      bytes(0xef, 0xbb, 0xbf, 0x41),
      bytes(0xed, 0xa0, 0x80),
      bytes(0xf0, 0x9f, 0x98),
    ]) {
      expect(decodeText(sample)).toBe(Buffer.from(sample).toString('utf8'));
    }
  });

  it('is_what_the_disk_view_reads_(review_F5)', () => {
    writeFileSync(join(root, 'bom.md'), Buffer.from([0xef, 0xbb, 0xbf, 0x23, 0x20, 0xff, 0x0a]));
    expect(diskView(root, testEnv).read('bom.md')).toBe('\uFEFF# \uFFFD\n');
  });
});
