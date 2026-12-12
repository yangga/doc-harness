import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  commitOverlay,
  hasTargetPathConflict,
  isBinaryOrNonUtf8File,
} from '../../src/fs/commit.ts';
import { overlay } from '../../src/fs/overlay.ts';
import { diskView } from '../../src/fs/view.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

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

describe('commitOverlay', () => {
  it('does nothing when the overlay has no changes', () => {
    writeFile(root, 'a.md', 'a');
    commitAll(root, 'init');
    const ov = overlay(diskView(root, testEnv));
    let touched = false;
    commitOverlay(root, ov, {
      fs: {
        mkdtempSync: () => {
          touched = true;
          return dir;
        },
      },
    });
    expect(touched).toBe(false);
    expect(readFileSync(join(root, 'a.md'), 'utf8')).toBe('a');
  });

  it('commits added, modified, removed, and moved files to disk', () => {
    writeFile(root, 'keep.md', 'keep');
    writeFile(root, 'mod.md', 'old');
    writeFile(root, 'del.md', 'del');
    writeFile(root, 'from.md', 'moved');
    commitAll(root, 'init');

    const ov = overlay(diskView(root, testEnv));
    ov.write('add/new.md', 'new');
    ov.write('mod.md', 'updated');
    ov.remove('del.md');
    ov.move('from.md', 'to/moved.md');

    commitOverlay(root, ov);

    expect(readFileSync(join(root, 'keep.md'), 'utf8')).toBe('keep');
    expect(readFileSync(join(root, 'add/new.md'), 'utf8')).toBe('new');
    expect(readFileSync(join(root, 'mod.md'), 'utf8')).toBe('updated');
    expect(existsSync(join(root, 'del.md'))).toBe(false);
    expect(existsSync(join(root, 'from.md'))).toBe(false);
    expect(readFileSync(join(root, 'to/moved.md'), 'utf8')).toBe('moved');
  });

  it('writes paths listed in options.last at the end in the given order', () => {
    writeFile(root, 'docs/policies/registry.json', '{"v":1}');
    writeFile(root, 'a.md', 'a');
    commitAll(root, 'init');

    const ov = overlay(diskView(root, testEnv));
    ov.write('z.md', 'z');
    ov.write('a.md', 'a2');
    ov.write('docs/policies/registry.json', '{"v":2}');
    ov.write('docs/policies/index.md', 'idx');

    const writeOrder: string[] = [];
    commitOverlay(root, ov, {
      last: ['docs/policies/index.md', 'docs/policies/registry.json', 'untouched.md'],
      fs: {
        writeFileSync: (path, data, encoding) => {
          if (path.startsWith(root)) {
            writeOrder.push(path.slice(root.length + 1));
          }
          writeFileSync(path, data, encoding);
        },
      },
    });

    expect(writeOrder).toEqual([
      'a.md',
      'z.md',
      'docs/policies/index.md',
      'docs/policies/registry.json',
    ]);
    expect(readFileSync(join(root, 'docs/policies/registry.json'), 'utf8')).toBe('{"v":2}');
  });

  it('handles case-only move without losing the file or its target letter case', () => {
    writeFile(root, 'a.md', 'hello');
    writeFile(root, 'sub/b.md', 'world');
    commitAll(root, 'init');

    const ov = overlay(diskView(root, testEnv));
    ov.move('a.md', 'A.md');
    ov.move('sub/b.md', 'sub/B.md');

    commitOverlay(root, ov);

    expect(readdirSync(root)).toContain('A.md');
    expect(readdirSync(root)).not.toContain('a.md');
    expect(readFileSync(join(root, 'A.md'), 'utf8')).toBe('hello');
    expect(readdirSync(join(root, 'sub'))).toEqual(['B.md']);
    expect(readFileSync(join(root, 'sub/B.md'), 'utf8')).toBe('world');
  });

  it('prunes emptied parent directories without removing root or non-empty siblings', () => {
    writeFile(root, 'deep/nested/only.md', 'x');
    writeFile(root, 'keep/a.md', 'a');
    writeFile(root, 'keep/sub/b.md', 'b');
    commitAll(root, 'init');

    const ov = overlay(diskView(root, testEnv));
    ov.remove('deep/nested/only.md');
    ov.remove('keep/sub/b.md');

    commitOverlay(root, ov);

    expect(existsSync(root)).toBe(true);
    expect(existsSync(join(root, 'deep'))).toBe(false);
    expect(existsSync(join(root, 'keep/sub'))).toBe(false);
    expect(readFileSync(join(root, 'keep/a.md'), 'utf8')).toBe('a');
  });

  it('rolls back changes and restores backups when a normal write fails', () => {
    writeFile(root, 'a.md', 'orig-a');
    writeFile(root, 'del/gone.md', 'orig-gone');
    commitAll(root, 'init');

    const ov = overlay(diskView(root, testEnv));
    ov.remove('del/gone.md');
    ov.write('a.md', 'new-a');
    ov.write('fresh/added.md', 'added');
    ov.write('z-fail.md', 'fail');

    let backupDirSeen = '';
    expect(() => {
      commitOverlay(root, ov, {
        fs: {
          mkdtempSync: (prefix) => {
            const created = makeTempDir();
            expect(prefix).toContain('dh-backup-');
            backupDirSeen = created;
            return created;
          },
          writeFileSync: (path, data, encoding) => {
            if (path === join(root, 'z-fail.md')) {
              throw new Error('injected write failure');
            }
            writeFileSync(path, data, encoding);
          },
        },
      });
    }).toThrow('injected write failure');

    expect(readFileSync(join(root, 'a.md'), 'utf8')).toBe('orig-a');
    expect(readFileSync(join(root, 'del/gone.md'), 'utf8')).toBe('orig-gone');
    expect(existsSync(join(root, 'fresh/added.md'))).toBe(false);
    expect(existsSync(join(root, 'fresh'))).toBe(false);
    expect(existsSync(join(root, 'z-fail.md'))).toBe(false);
    expect(existsSync(backupDirSeen)).toBe(false);
  });

  it('rolls back everything when writing a last file fails', () => {
    writeFile(root, 'docs/policies/registry.json', '{"v":1}');
    writeFile(root, 'a.md', 'orig-a');
    writeFile(root, 'old.md', 'orig-old');
    commitAll(root, 'init');

    const ov = overlay(diskView(root, testEnv));
    ov.write('a.md', 'new-a');
    ov.write('brand-new.md', 'brand-new');
    ov.remove('old.md');
    ov.write('docs/policies/registry.json', '{"v":2}');

    let failedOnce = false;
    expect(() => {
      commitOverlay(root, ov, {
        last: ['docs/policies/registry.json'],
        fs: {
          writeFileSync: (path, data, encoding) => {
            if (!failedOnce && path === join(root, 'docs/policies/registry.json')) {
              failedOnce = true;
              throw new Error('registry write failed');
            }
            writeFileSync(path, data, encoding);
          },
        },
      });
    }).toThrow('registry write failed');

    expect(readFileSync(join(root, 'docs/policies/registry.json'), 'utf8')).toBe('{"v":1}');
    expect(readFileSync(join(root, 'a.md'), 'utf8')).toBe('orig-a');
    expect(readFileSync(join(root, 'old.md'), 'utf8')).toBe('orig-old');
    expect(existsSync(join(root, 'brand-new.md'))).toBe(false);
  });

  it('restores original file and exact letter case on rollback after a case-only move', () => {
    writeFile(root, 'a.md', 'orig-a');
    writeFile(root, 'docs/policies/registry.json', '{"v":1}');
    commitAll(root, 'init');

    const ov = overlay(diskView(root, testEnv));
    ov.move('a.md', 'A.md');
    ov.write('A.md', 'updated-A');
    ov.write('docs/policies/registry.json', '{"v":2}');

    let failedOnce = false;
    expect(() => {
      commitOverlay(root, ov, {
        last: ['docs/policies/registry.json'],
        fs: {
          writeFileSync: (path, data, encoding) => {
            if (!failedOnce && path === join(root, 'docs/policies/registry.json')) {
              failedOnce = true;
              throw new Error('last write failed');
            }
            writeFileSync(path, data, encoding);
          },
        },
      });
    }).toThrow('last write failed');

    expect(readdirSync(root)).toContain('a.md');
    expect(readdirSync(root)).not.toContain('A.md');
    expect(readFileSync(join(root, 'a.md'), 'utf8')).toBe('orig-a');
    expect(readFileSync(join(root, 'docs/policies/registry.json'), 'utf8')).toBe('{"v":1}');
  });

  it('restores already-removed files when a later unlink fails', () => {
    writeFile(root, 'a.md', 'orig-a');
    writeFile(root, 'b.md', 'orig-b');
    commitAll(root, 'init');

    const ov = overlay(diskView(root, testEnv));
    ov.remove('a.md');
    ov.remove('b.md');

    expect(() => {
      commitOverlay(root, ov, {
        fs: {
          unlinkSync: (path) => {
            if (path === join(root, 'b.md')) {
              throw new Error('unlink failed');
            }
            unlinkSync(path);
          },
        },
      });
    }).toThrow('unlink failed');

    expect(readFileSync(join(root, 'a.md'), 'utf8')).toBe('orig-a');
    expect(readFileSync(join(root, 'b.md'), 'utf8')).toBe('orig-b');
  });

  it('backs up and restores an existing destination overwritten by a move', () => {
    writeFile(root, 'a.md', 'orig-a');
    writeFile(root, 'b.md', 'orig-b');
    commitAll(root, 'init');

    const ov = overlay(diskView(root, testEnv));
    ov.remove('b.md');
    ov.move('a.md', 'b.md');
    ov.write('z-fail.md', 'boom');

    expect(() => {
      commitOverlay(root, ov, {
        fs: {
          writeFileSync: (path, data, encoding) => {
            if (path === join(root, 'z-fail.md')) {
              throw new Error('boom');
            }
            writeFileSync(path, data, encoding);
          },
        },
      });
    }).toThrow('boom');

    expect(readFileSync(join(root, 'a.md'), 'utf8')).toBe('orig-a');
    expect(readFileSync(join(root, 'b.md'), 'utf8')).toBe('orig-b');
    expect(existsSync(join(root, 'z-fail.md'))).toBe(false);
  });

  it('refuses to commit through live, broken, or directory symbolic links outside repository root', () => {
    const outsideDir = join(dir, 'outside');
    mkdirSync(outsideDir, { recursive: true });
    const liveOutside = join(outsideDir, 'live.md');
    writeFileSync(liveOutside, 'outside-orig');
    const danglingOutside = join(outsideDir, 'dangling.md');

    writeFile(root, 'base.md', 'base');
    commitAll(root, 'init');

    symlinkSync(liveOutside, join(root, 'live-link.md'));
    const ovLive = overlay(diskView(root, testEnv));
    ovLive.write('live-link.md', 'pwned');
    expect(() => {
      commitOverlay(root, ovLive);
    }).toThrow('symbolic link');
    expect(readFileSync(liveOutside, 'utf8')).toBe('outside-orig');

    symlinkSync(danglingOutside, join(root, 'dangling-link.md'));
    const ovDangling = overlay(diskView(root, testEnv));
    ovDangling.write('dangling-link.md', 'created');
    expect(() => {
      commitOverlay(root, ovDangling);
    }).toThrow('symbolic link');
    expect(existsSync(danglingOutside)).toBe(false);

    symlinkSync(outsideDir, join(root, 'symdir'));
    const ovDir = overlay(diskView(root, testEnv));
    ovDir.write('symdir/escape.md', 'escaped');
    expect(() => {
      commitOverlay(root, ovDir);
    }).toThrow('symbolic link');
    expect(existsSync(join(outsideDir, 'escape.md'))).toBe(false);

    const ovOutsideRealpath = overlay(diskView(root, testEnv));
    ovOutsideRealpath.write('base.md', 'updated');
    expect(() => {
      commitOverlay(root, ovOutsideRealpath, {
        fs: {
          realpathSync: (p) => (p.endsWith('base.md') ? liveOutside : p),
        },
      });
    }).toThrow('outside repository root');
    expect(readFileSync(join(root, 'base.md'), 'utf8')).toBe('base');
  });

  it('refuses overlay and disk case-insensitive coexistence collisions without modifying disk', () => {
    writeFile(root, 'a.md', 'ORIG_A');
    writeFile(root, 'b.md', 'ORIG_B');
    writeFile(root, '.gitignore', 'ignored.md\n');
    writeFile(root, 'ignored.md', 'ORIG_IGNORED');
    commitAll(root, 'init');

    const ovMove = overlay(diskView(root, testEnv));
    ovMove.move('b.md', 'A.md');
    expect(() => {
      commitOverlay(root, ovMove);
    }).toThrow('case-insensitive path collision');
    expect(readFileSync(join(root, 'a.md'), 'utf8')).toBe('ORIG_A');
    expect(readFileSync(join(root, 'b.md'), 'utf8')).toBe('ORIG_B');

    const ovParentClash = overlay(diskView(root, testEnv));
    ovParentClash.write('dir', 'file');
    ovParentClash.write('DIR/sub.md', 'nested');
    expect(() => {
      commitOverlay(root, ovParentClash);
    }).toThrow('case-insensitive path collision');

    const ovIgnoredClash = overlay(diskView(root, testEnv));
    ovIgnoredClash.write('IGNORED.md', 'OVERWRITE');
    expect(() => {
      commitOverlay(root, ovIgnoredClash);
    }).toThrow('case-insensitive disk collision');
    expect(readFileSync(join(root, 'ignored.md'), 'utf8')).toBe('ORIG_IGNORED');
    expect(readdirSync(root)).toContain('ignored.md');

    // Intermediate directory case mismatch in overlay (Sub/existing.md vs sub/new.md)
    const ovDirCaseClash = overlay(diskView(root, testEnv));
    ovDirCaseClash.write('Sub/existing.md', 'existing');
    ovDirCaseClash.write('sub/new.md', 'new');
    expect(() => {
      commitOverlay(root, ovDirCaseClash);
    }).toThrow('case-insensitive path collision');

    // Intermediate directory case mismatch on disk: empty dir Greeting/ blocks greeting/promo.md
    mkdirSync(join(root, 'docs/policies/Greeting'), { recursive: true });
    const ovEmptyDirCase = overlay(diskView(root, testEnv));
    ovEmptyDirCase.write('docs/policies/greeting/promo.md', 'promo');
    expect(() => {
      commitOverlay(root, ovEmptyDirCase);
    }).toThrow('case-insensitive disk collision');
    expect(readdirSync(join(root, 'docs/policies'))).toEqual(['Greeting']);
    expect(readdirSync(join(root, 'docs/policies/Greeting'))).toEqual([]);

    // Intermediate directory case mismatch on disk with gitignored file inside
    writeFile(root, '.gitignore', 'ignored.md\nIgnoredDir/\nignored-blocker\n');
    writeFile(root, 'IgnoredDir/keep.md', 'keep');
    const ovIgnoredDirCase = overlay(diskView(root, testEnv));
    ovIgnoredDirCase.write('ignoreddir/new.md', 'new');
    expect(() => {
      commitOverlay(root, ovIgnoredDirCase);
    }).toThrow('case-insensitive disk collision');
    expect(readdirSync(join(root, 'IgnoredDir'))).toEqual(['keep.md']);

    // Intermediate directory case-only rename succeeds when every descendant file is removed
    writeFile(root, 'RenameDir/nested/only.md', 'only');
    commitAll(root, 'add RenameDir');
    const ovDirRename = overlay(diskView(root, testEnv));
    ovDirRename.move('RenameDir/nested/only.md', 'renamedir/nested/only.md');
    commitOverlay(root, ovDirRename);
    expect(readdirSync(root)).toContain('renamedir');
    expect(readdirSync(root)).not.toContain('RenameDir');
    expect(readFileSync(join(root, 'renamedir/nested/only.md'), 'utf8')).toBe('only');

    // Intermediate directory case rename is refused if a nested subdirectory stays non-prunable
    mkdirSync(join(root, 'MixDir/empty'), { recursive: true });
    writeFile(root, 'MixDir/only.md', 'only');
    commitAll(root, 'add MixDir');
    const ovMixDir = overlay(diskView(root, testEnv));
    ovMixDir.move('MixDir/only.md', 'mixdir/only.md');
    expect(() => {
      commitOverlay(root, ovMixDir);
    }).toThrow('case-insensitive disk collision');

    // Intermediate directory containing a symlink is refused during case-only rename
    const outsideDir = join(dir, 'outside-mix');
    mkdirSync(outsideDir, { recursive: true });
    writeFile(root, 'SymMix/only.md', 'only');
    symlinkSync(outsideDir, join(root, 'SymMix/link'));
    commitAll(root, 'add SymMix');
    const ovSymMix = overlay(diskView(root, testEnv));
    ovSymMix.move('SymMix/only.md', 'symmix/only.md');
    expect(() => {
      commitOverlay(root, ovSymMix);
    }).toThrow('case-insensitive disk collision');

    // .gitignore ancestor regular file blocks creating a child path under it (commit.ts:256-257)
    writeFile(root, 'ignored-blocker', 'not a dir');
    const ovIgnoredBlocker = overlay(diskView(root, testEnv));
    ovIgnoredBlocker.write('ignored-blocker/child.md', 'child');
    expect(() => {
      commitOverlay(root, ovIgnoredBlocker);
    }).toThrow('is not a directory');
    expect(readFileSync(join(root, 'ignored-blocker'), 'utf8')).toBe('not a dir');

    // Case-variant symlink detected by assertNoDiskCaseCollisionForWrite (commit.ts:236)
    const outsideTarget = join(outsideDir, 'case-sym.md');
    writeFileSync(outsideTarget, 'outside-safe');
    symlinkSync(outsideTarget, join(root, 'CaseLink.md'));
    const ovCaseSym = overlay(diskView(root, testEnv));
    ovCaseSym.write('caselink.md', 'pwned');
    expect(() => {
      commitOverlay(root, ovCaseSym, {
        fs: {
          lstatSync: (p) => {
            if (p === join(root, 'caselink.md')) {
              throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
            }
            return lstatSync(p);
          },
        },
      });
    }).toThrow('refusing to commit through symbolic link: CaseLink.md');
    expect(readFileSync(outsideTarget, 'utf8')).toBe('outside-safe');
  });

  it('detects target path conflicts across view, case variants, symlinks, ignored files, and empty dirs', () => {
    const outsideDir = join(dir, 'outside-check');
    mkdirSync(outsideDir, { recursive: true });
    writeFile(root, 'docs/policies/greeting/README.md', '# readme\n');
    writeFile(root, '.gitignore', 'docs/policies/greeting/ignored.md\n');
    writeFile(root, 'docs/policies/greeting/ignored.md', 'ignored\n');
    mkdirSync(join(root, 'docs/policies/greeting/empty.md'), { recursive: true });
    mkdirSync(join(root, 'docs/draft-policies'), { recursive: true });
    symlinkSync(join(outsideDir, 'missing.md'), join(root, 'docs/policies/greeting/dangling.md'));
    symlinkSync(outsideDir, join(root, 'docs/draft-policies/symdir'));
    commitAll(root, 'init');

    const paths = diskView(root, testEnv).paths();
    expect(hasTargetPathConflict(root, paths, 'docs/policies/greeting/readme.md')).toBe(true);
    expect(hasTargetPathConflict(root, paths, 'docs/policies/greeting/ignored.md')).toBe(true);
    expect(hasTargetPathConflict(root, paths, 'docs/policies/greeting/empty.md')).toBe(true);
    expect(hasTargetPathConflict(root, paths, 'docs/policies/greeting/dangling.md')).toBe(true);
    expect(hasTargetPathConflict(root, paths, 'docs/draft-policies/symdir/new.md')).toBe(true);
    expect(hasTargetPathConflict(root, paths, 'docs/policies/greeting/README.md/sub.md')).toBe(
      true,
    );
    expect(hasTargetPathConflict(root, paths, 'docs/policies/greeting/fresh.md')).toBe(false);

    // Intermediate directory case mismatch on disk (empty dir) and in existingPaths
    mkdirSync(join(root, 'docs/policies/Billing'), { recursive: true });
    expect(hasTargetPathConflict(root, paths, 'docs/policies/billing/promo.md')).toBe(true);
    expect(
      hasTargetPathConflict(
        root,
        [...paths, 'docs/policies/Auth/login.md'],
        'docs/policies/auth/logout.md',
      ),
    ).toBe(true);
  });

  it('detects binary NUL bytes and invalid UTF-8 files while allowing valid UTF-8 with BOM', () => {
    writeFileSync(join(root, 'nul.ts'), Buffer.from([0x2f, 0x2f, 0x00, 0x61]));
    writeFileSync(join(root, 'bad-utf8.ts'), Buffer.from([0xff, 0xfe, 0x80]));
    writeFileSync(
      join(root, 'bom.ts'),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('// ok\n', 'utf8')]),
    );

    expect(isBinaryOrNonUtf8File(root, 'nul.ts')).toBe(true);
    expect(isBinaryOrNonUtf8File(root, 'bad-utf8.ts')).toBe(true);
    expect(isBinaryOrNonUtf8File(root, 'bom.ts')).toBe(false);
    expect(isBinaryOrNonUtf8File(root, 'does-not-exist.ts')).toBe(false);
  });
});
