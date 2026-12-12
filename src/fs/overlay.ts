import { sortPaths, type FileView } from './view.ts';

export interface OverlayMove {
  readonly from: string;
  readonly to: string;
}

export interface OverlayChanges {
  readonly added: readonly string[];
  readonly modified: readonly string[];
  readonly removed: readonly string[];
  readonly moved: readonly OverlayMove[];
}

export interface Overlay extends FileView {
  write(path: string, content: string): void;
  remove(path: string): void;
  move(from: string, to: string): void;
  changes(): OverlayChanges;
}

/**
 * Throws unless `path` is in the canonical form a FileView lists: relative to the repository
 * root, `/` separators, no NUL (`\0`) or `\`, no empty, `.` or `..` segments, no leading or
 * trailing `/`.
 */
export function assertRepoPath(path: string): void {
  const valid =
    path !== '' &&
    !path.includes('\0') &&
    !path.includes('\\') &&
    path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
  if (!valid) throw new Error(`invalid repository path: ${JSON.stringify(path)}`);
}

/**
 * A FileView with in-memory changes on top of `base`. The base may itself be an overlay that
 * keeps changing: paths() recomputes whenever base.paths() returns a different array. A path
 * cannot be both a file and a directory: writing `docs` while `docs/x.md` exists, or
 * `a.md/b.md` while `a.md` exists, throws, as it would on disk.
 */
export function overlay(base: FileView): Overlay {
  const added = new Map<string, string>();
  const removed = new Set<string>();
  const origins = new Map<string, string>();
  let cache: { base: readonly string[]; paths: readonly string[] } | null = null;

  const exists = (path: string): boolean =>
    added.has(path) || (!removed.has(path) && base.exists(path));

  const paths = (): readonly string[] => {
    const basePaths = base.paths();
    if (cache?.base !== basePaths) {
      const merged = sortPaths(
        new Set([...basePaths.filter((path) => !removed.has(path)), ...added.keys()]),
      );
      cache = { base: basePaths, paths: Object.freeze(merged) };
    }
    return cache.paths;
  };

  const read = (path: string): string => {
    const content = added.get(path);
    if (content !== undefined) return content;
    if (removed.has(path) || !base.exists(path)) throw new Error(`file not found: ${path}`);
    return base.read(path);
  };

  /** Throws when a file at `path` would clash with a directory, now or with an existing file. */
  const assertNoDirectoryClash = (path: string): void => {
    const segments = path.split('/');
    for (let i = 1; i < segments.length; i++) {
      const parent = segments.slice(0, i).join('/');
      if (exists(parent)) {
        throw new Error(`cannot create ${path}: ${parent} is a file`);
      }
    }
    const inside = `${path}/`;
    const child = paths().find((other) => other.startsWith(inside));
    if (child !== undefined) {
      throw new Error(`cannot create ${path}: it is a directory holding ${child}`);
    }
  };

  const write = (path: string, content: string): void => {
    assertRepoPath(path);
    assertNoDirectoryClash(path);
    cache = null;
    removed.delete(path);
    added.set(path, content);
    for (const [to, from] of origins) {
      if (from === path) {
        origins.delete(to);
        break;
      }
    }
  };

  const remove = (path: string): void => {
    assertRepoPath(path);
    if (!exists(path)) throw new Error(`file not found: ${path}`);
    cache = null;
    added.delete(path);
    removed.add(path);
    origins.delete(path);
  };

  const changes = (): OverlayChanges => {
    const movedList: OverlayMove[] = [];
    const movedFrom = new Set<string>();
    const movedTo = new Set<string>();
    for (const [to, from] of origins) {
      if (from !== to && base.exists(from) && !exists(from) && exists(to)) {
        movedList.push({ from, to });
        movedFrom.add(from);
        movedTo.add(to);
      }
    }
    movedList.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));

    const addedList: string[] = [];
    const modifiedList: string[] = [];
    for (const path of added.keys()) {
      if (movedTo.has(path)) continue;
      if (base.exists(path)) {
        modifiedList.push(path);
      } else {
        addedList.push(path);
      }
    }

    const removedList: string[] = [];
    for (const path of removed) {
      if (movedFrom.has(path) || added.has(path)) continue;
      if (base.exists(path)) {
        removedList.push(path);
      }
    }

    return {
      added: sortPaths(addedList),
      modified: sortPaths(modifiedList),
      removed: sortPaths(removedList),
      moved: movedList,
    };
  };

  return {
    paths,
    read,
    exists,
    write,
    remove,
    move: (from, to) => {
      assertRepoPath(from);
      assertRepoPath(to);
      const content = read(from);
      if (from === to) return;
      if (exists(to)) throw new Error(`file exists: ${to}`);
      // Check before removing `from`, so a refused move changes nothing. Like git mv, a file
      // cannot move into or onto a directory made by its own path (a.md -> a.md/b.md).
      assertNoDirectoryClash(to);
      const origin = origins.get(from) ?? (base.exists(from) ? from : undefined);
      remove(from);
      write(to, content);
      if (origin !== undefined && origin !== to) {
        origins.set(to, origin);
      }
    },
    changes,
  };
}
