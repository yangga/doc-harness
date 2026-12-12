import { describe, expect, it } from 'vitest';
import { assertRepoPath, overlay } from '../../src/fs/overlay.ts';
import type { FileView } from '../../src/fs/view.ts';

function memView(files: Record<string, string>): FileView {
  return {
    paths: () => Object.keys(files).sort(),
    read: (path) => {
      const content = files[path];
      if (content === undefined) throw new Error(`missing ${path}`);
      return content;
    },
    exists: (path) => Object.hasOwn(files, path),
  };
}

describe('overlay', () => {
  it('adds files and keeps paths sorted', () => {
    const view = overlay(memView({ 'b.txt': 'b', 'd.txt': 'd' }));
    view.write('c.txt', 'c');
    view.write('a.txt', 'a');
    expect(view.paths()).toEqual(['a.txt', 'b.txt', 'c.txt', 'd.txt']);
    expect(view.read('c.txt')).toBe('c');
    expect(view.exists('a.txt')).toBe(true);
  });

  it('modifies without touching the base', () => {
    const base = memView({ 'a.txt': 'old' });
    const view = overlay(base);
    view.write('a.txt', 'new');
    expect(view.read('a.txt')).toBe('new');
    expect(base.read('a.txt')).toBe('old');
    expect(view.paths()).toEqual(['a.txt']);
  });

  it('removes base and added files', () => {
    const view = overlay(memView({ 'a.txt': 'a' }));
    view.write('b.txt', 'b');
    view.remove('a.txt');
    view.remove('b.txt');
    expect(view.paths()).toEqual([]);
    expect(view.exists('a.txt')).toBe(false);
    expect(() => view.read('a.txt')).toThrow('file not found');
  });

  it('allows re-adding a removed file', () => {
    const view = overlay(memView({ 'a.txt': 'a' }));
    view.remove('a.txt');
    view.write('a.txt', 'again');
    expect(view.read('a.txt')).toBe('again');
    expect(view.paths()).toEqual(['a.txt']);
  });

  it('moves files, including modified ones', () => {
    const view = overlay(memView({ 'a.txt': 'a', 'z.txt': 'z' }));
    view.write('a.txt', 'a2');
    view.move('a.txt', 'm/a.txt');
    expect(view.paths()).toEqual(['m/a.txt', 'z.txt']);
    expect(view.read('m/a.txt')).toBe('a2');
    view.move('z.txt', 'z.txt');
    expect(view.exists('z.txt')).toBe(true);
  });

  it('throws when removing or moving a missing path', () => {
    const view = overlay(memView({ 'a.txt': 'a' }));
    expect(() => {
      view.remove('nope');
    }).toThrow('file not found: nope');
    expect(() => {
      view.move('nope', 'x');
    }).toThrow('file not found: nope');
    view.remove('a.txt');
    expect(() => {
      view.move('a.txt', 'x');
    }).toThrow('file not found');
  });

  it('refuses to move onto an existing file, like git mv', () => {
    const view = overlay(memView({ 'a.md': 'a', 'b.md': 'b' }));
    expect(() => {
      view.move('a.md', 'b.md');
    }).toThrow('file exists: b.md');
    expect(view.paths()).toEqual(['a.md', 'b.md']);
    expect(view.read('b.md')).toBe('b');
    view.write('c.md', 'c');
    expect(() => {
      view.move('a.md', 'c.md');
    }).toThrow('file exists: c.md');
    view.remove('b.md');
    view.move('a.md', 'b.md');
    expect(view.read('b.md')).toBe('a');
  });

  it.each(['', './a.md', 'c/', '/abs', 'd\\e', '../up', 'a//b', 'a/./b'])(
    'rejects the non-canonical path %j',
    (path) => {
      const view = overlay(memView({ 'a.md': 'a' }));
      expect(() => {
        view.write(path, 'x');
      }).toThrow('invalid repository path');
      expect(() => {
        view.move('a.md', path);
      }).toThrow('invalid repository path');
      expect(view.paths()).toEqual(['a.md']);
    },
  );

  it('reflects every change in paths()', () => {
    const view = overlay(memView({ 'b.md': 'b' }));
    expect(view.paths()).toEqual(['b.md']);
    view.write('a.md', 'a');
    expect(view.paths()).toEqual(['a.md', 'b.md']);
    view.move('b.md', 'c.md');
    expect(view.paths()).toEqual(['a.md', 'c.md']);
    view.remove('a.md');
    expect(view.paths()).toEqual(['c.md']);
  });

  it('follows a base overlay that changes after paths() was read', () => {
    const inner = overlay(memView({ 'a.md': 'a' }));
    inner.paths();
    const outer = overlay(inner);
    expect(outer.paths()).toEqual(['a.md']);
    inner.write('b.md', 'b');
    expect(outer.paths()).toEqual(['a.md', 'b.md']);
    expect(outer.exists('b.md')).toBe(true);
  });

  it('returns a frozen paths() array that callers cannot change', () => {
    const view = overlay(memView({ 'a.md': 'a' }));
    const paths = view.paths();
    expect(Object.isFrozen(paths)).toBe(true);
    expect(() => Reflect.apply(Array.prototype.push, paths, ['x.md'])).toThrow(TypeError);
    expect(view.paths()).toEqual(['a.md']);
  });

  it('refuses a file where a directory is, and a file under a file', () => {
    const view = overlay(memView({ 'docs/x.md': 'x', 'a.md': 'a', 'b.md': 'b' }));
    expect(() => {
      view.write('docs', 'd');
    }).toThrow('cannot create docs: it is a directory holding docs/x.md');
    expect(() => {
      view.write('a.md/c.md', 'c');
    }).toThrow('cannot create a.md/c.md: a.md is a file');
    expect(() => {
      view.move('a.md', 'b.md/a.md');
    }).toThrow('b.md is a file');
    expect(() => {
      view.move('a.md', 'a.md/a.md');
    }).toThrow('a.md is a file');
    expect(() => {
      view.move('a.md', 'docs');
    }).toThrow('it is a directory');
    expect(view.paths()).toEqual(['a.md', 'b.md', 'docs/x.md']);
    view.remove('docs/x.md');
    view.write('docs', 'd');
    expect(view.paths()).toEqual(['a.md', 'b.md', 'docs']);
  });

  it('rejects NUL bytes in repository paths', () => {
    expect(() => {
      assertRepoPath('docs/bad\0.md');
    }).toThrow('invalid repository path');
    const view = overlay(memView({}));
    expect(() => {
      view.write('a\0b.md', 'x');
    }).toThrow('invalid repository path');
  });

  describe('changes()', () => {
    it('tracks added, modified, removed, and moved files in sorted order', () => {
      const view = overlay(
        memView({
          'z.md': 'z',
          'b.md': 'b',
          'm2.md': 'm2',
          'm1.md': 'm1',
          'r2.md': 'r2',
          'r1.md': 'r1',
          'keep.md': 'keep',
        }),
      );
      view.write('n2.md', 'n2');
      view.write('n1.md', 'n1');
      view.write('z.md', 'z2');
      view.write('b.md', 'b2');
      view.remove('r2.md');
      view.remove('r1.md');
      view.move('m2.md', 'dest/a.md');
      view.move('m1.md', 'dest/z.md');

      expect(view.changes()).toEqual({
        added: ['n1.md', 'n2.md'],
        modified: ['b.md', 'z.md'],
        removed: ['r1.md', 'r2.md'],
        moved: [
          { from: 'm1.md', to: 'dest/z.md' },
          { from: 'm2.md', to: 'dest/a.md' },
        ],
      });
    });

    it('collapses chained moves and keeps modified move destinations as moved', () => {
      const view = overlay(memView({ 'a.md': 'a', 'b.md': 'b' }));
      view.move('a.md', 'tmp/a.md');
      view.move('tmp/a.md', 'final/a.md');
      view.move('b.md', 'final/b.md');
      view.write('final/b.md', 'b-edited');

      expect(view.changes()).toEqual({
        added: [],
        modified: [],
        removed: [],
        moved: [
          { from: 'a.md', to: 'final/a.md' },
          { from: 'b.md', to: 'final/b.md' },
        ],
      });
    });

    it('omits added-then-removed files and treats removed-then-rewritten as modified', () => {
      const view = overlay(memView({ 'a.md': 'a' }));
      view.write('temp.md', 'temp');
      view.remove('temp.md');
      view.remove('a.md');
      view.write('a.md', 'a-new');

      expect(view.changes()).toEqual({
        added: [],
        modified: ['a.md'],
        removed: [],
        moved: [],
      });
    });

    it('reports moving a file away and back to its original path as modified', () => {
      const view = overlay(memView({ 'a.md': 'a' }));
      view.move('a.md', 'b.md');
      view.move('b.md', 'a.md');

      expect(view.changes()).toEqual({
        added: [],
        modified: ['a.md'],
        removed: [],
        moved: [],
      });
    });

    it('breaks move tracking when from is rewritten, destination is removed, or file was newly added', () => {
      const view = overlay(memView({ 'a.md': 'a', 'b.md': 'b' }));
      view.move('a.md', 'a-copy.md');
      view.write('a.md', 'a-fresh');
      view.move('b.md', 'b-gone.md');
      view.remove('b-gone.md');
      view.write('new.md', 'new');
      view.move('new.md', 'renamed-new.md');

      expect(view.changes()).toEqual({
        added: ['a-copy.md', 'renamed-new.md'],
        modified: ['a.md'],
        removed: ['b.md'],
        moved: [],
      });
    });

    it('computes net changes relative to an inner overlay when nested', () => {
      const inner = overlay(memView({ 'a.md': 'a', 'b.md': 'b' }));
      inner.write('c.md', 'c');
      inner.remove('b.md');

      const outer = overlay(inner);
      outer.move('c.md', 'd.md');
      outer.write('b.md', 'b-recreated');
      outer.write('a.md', 'a-edited');

      expect(inner.changes()).toEqual({
        added: ['c.md'],
        modified: [],
        removed: ['b.md'],
        moved: [],
      });
      expect(outer.changes()).toEqual({
        added: ['b.md'],
        modified: ['a.md'],
        removed: [],
        moved: [{ from: 'c.md', to: 'd.md' }],
      });
    });
  });
});
