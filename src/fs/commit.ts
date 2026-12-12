import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import type { Overlay } from './overlay.ts';
import { sortPaths } from './view.ts';

export interface CommitFsOps {
  existsSync(path: string): boolean;
  lstatSync(path: string): Stats;
  realpathSync(path: string): string;
  readFileSync(path: string): Buffer;
  writeFileSync(path: string, data: string | Uint8Array, encoding?: BufferEncoding): void;
  unlinkSync(path: string): void;
  mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
  rmdirSync(path: string): void;
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  readdirSync(path: string): string[];
}

export interface CommitOverlayOptions {
  readonly last?: readonly string[];
  readonly fs?: Partial<CommitFsOps>;
}

interface BackupEntry {
  readonly fullPath: string;
  readonly backupPath: string;
}

const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function isMissingPathError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  const { code } = error;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function isInsideRealRoot(candidate: string, realRoot: string): boolean {
  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  return candidate === realRoot || candidate.startsWith(prefix);
}

function lstatSafe(ops: Pick<CommitFsOps, 'lstatSync'>, fullPath: string): Stats | null {
  try {
    return ops.lstatSync(fullPath);
  } catch (error) {
    if (isMissingPathError(error)) return null;
    throw error;
  }
}

function listDirSafe(
  ops: Pick<CommitFsOps, 'readdirSync'>,
  dirPath: string,
): readonly string[] | null {
  try {
    return ops.readdirSync(dirPath);
  } catch (error) {
    if (isMissingPathError(error)) return null;
    throw error;
  }
}

function hasDiskEntryConflict(
  ops: Pick<CommitFsOps, 'lstatSync' | 'readdirSync' | 'realpathSync'>,
  realRoot: string,
  segments: readonly string[],
  curDir: string,
  index: number,
): boolean {
  const segment = segments[index];
  if (segment === undefined) return false;
  const entries = listDirSafe(ops, curDir);
  if (entries === null) return false;

  const targetLower = segment.toLowerCase();
  const matches = entries.filter((entry) => entry.toLowerCase() === targetLower);
  if (matches.length === 0) return false;

  if (index === segments.length - 1) return true;

  for (const match of matches) {
    if (match !== segment) return true;
    const childPath = join(curDir, match);
    const stat = lstatSafe(ops, childPath);
    if (stat === null) continue;
    if (stat.isSymbolicLink() || !stat.isDirectory()) return true;
    if (!isInsideRealRoot(ops.realpathSync(childPath), realRoot)) return true;
    if (hasDiskEntryConflict(ops, realRoot, segments, childPath, index + 1)) return true;
  }
  return false;
}

/**
 * Checks whether creating a file or directory at `targetPath` conflicts with `existingPaths`
 * (case-insensitively, including file/directory ancestor or descendant clashes) or with any
 * existing disk entry (regular file, directory, symlink, broken symlink, case variant, or
 * ancestor symlink/non-directory/outside-root).
 */
export function hasTargetPathConflict(
  root: string,
  existingPaths: readonly string[],
  targetPath: string,
): boolean {
  const targetLower = targetPath.toLowerCase();
  const targetPrefixLower = `${targetLower}/`;
  const segments = targetPath.split('/');
  const parentByLower = new Map<string, string>();
  for (let i = 1; i < segments.length; i += 1) {
    const parent = segments.slice(0, i).join('/');
    parentByLower.set(parent.toLowerCase(), parent);
  }

  for (const existing of existingPaths) {
    const existingLower = existing.toLowerCase();
    if (
      existingLower === targetLower ||
      existingLower.startsWith(targetPrefixLower) ||
      parentByLower.has(existingLower)
    ) {
      return true;
    }
    const existingSegments = existing.split('/');
    const sharedDepth = Math.min(segments.length - 1, existingSegments.length - 1);
    for (let i = 1; i <= sharedDepth; i += 1) {
      const existingParent = existingSegments.slice(0, i).join('/');
      const targetParent = parentByLower.get(existingParent.toLowerCase());
      if (targetParent !== undefined && targetParent !== existingParent) {
        return true;
      }
    }
  }

  const resolvedRoot = resolve(root);
  const realRoot = realpathSync(resolvedRoot);
  return hasDiskEntryConflict(
    { lstatSync, readdirSync, realpathSync },
    realRoot,
    segments,
    resolvedRoot,
    0,
  );
}

/**
 * Returns true if the on-disk regular file at `relPath` contains a NUL byte or fails strict
 * UTF-8 decoding (`fatal: true`). Missing files return false.
 */
export function isBinaryOrNonUtf8File(root: string, relPath: string): boolean {
  const fullPath = join(resolve(root), relPath);
  const stat = lstatSafe({ lstatSync }, fullPath);
  if (stat?.isFile() !== true) return false;
  const bytes = readFileSync(fullPath);
  if (bytes.includes(0)) return true;
  try {
    strictUtf8.decode(bytes);
    return false;
  } catch {
    return true;
  }
}

function assertSafeCommitPath(
  ops: Pick<CommitFsOps, 'lstatSync' | 'realpathSync'>,
  resolvedRoot: string,
  realRoot: string,
  rel: string,
): void {
  const segments = rel.split('/');
  let current = resolvedRoot;
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (segment === undefined) continue;
    current = join(current, segment);
    const stat = lstatSafe(ops, current);
    if (stat === null) break;
    const partial = segments.slice(0, i + 1).join('/');
    if (stat.isSymbolicLink()) {
      throw new Error(`refusing to commit through symbolic link: ${partial}`);
    }
    if (!isInsideRealRoot(ops.realpathSync(current), realRoot)) {
      throw new Error(`refusing to commit outside repository root: ${partial}`);
    }
  }
}

function assertNoOverlayCaseCollisions(ovPaths: readonly string[]): void {
  const byLower = new Map<string, string>();
  for (const path of ovPaths) {
    const lower = path.toLowerCase();
    const existing = byLower.get(lower);
    if (existing !== undefined) {
      throw new Error(`case-insensitive path collision in overlay: ${existing} and ${path}`);
    }
    byLower.set(lower, path);
  }
  const dirsByLower = new Map<string, string>();
  for (const path of ovPaths) {
    const segments = path.split('/');
    for (let i = 1; i < segments.length; i += 1) {
      const parent = segments.slice(0, i).join('/');
      const parentLower = parent.toLowerCase();
      const fileClash = byLower.get(parentLower);
      if (fileClash !== undefined) {
        throw new Error(`case-insensitive path collision in overlay: ${fileClash} and ${path}`);
      }
      const dirClash = dirsByLower.get(parentLower);
      if (dirClash !== undefined && dirClash !== parent) {
        throw new Error(`case-insensitive path collision in overlay: ${dirClash} and ${parent}`);
      }
      dirsByLower.set(parentLower, parent);
    }
  }
}

function willDirBePruned(
  ops: Pick<CommitFsOps, 'lstatSync' | 'readdirSync'>,
  dirPath: string,
  dirRel: string,
  toRemoveSet: ReadonlySet<string>,
): boolean {
  const entries = listDirSafe(ops, dirPath);
  if (entries === null || entries.length === 0) return false;
  for (const entry of entries) {
    const childPath = join(dirPath, entry);
    const childRel = `${dirRel}/${entry}`;
    const stat = lstatSafe(ops, childPath);
    if (stat === null || stat.isSymbolicLink()) return false;
    if (stat.isDirectory()) {
      if (!willDirBePruned(ops, childPath, childRel, toRemoveSet)) return false;
    } else if (!toRemoveSet.has(childRel)) {
      return false;
    }
  }
  return true;
}

function assertNoDiskCaseCollisionForWrite(
  ops: Pick<CommitFsOps, 'lstatSync' | 'readdirSync' | 'realpathSync'>,
  realRoot: string,
  toRemoveSet: ReadonlySet<string>,
  segments: readonly string[],
  curDir: string,
  matchedPrefix: readonly string[],
  index: number,
  targetRel: string,
): void {
  const segment = segments[index];
  if (segment === undefined) return;
  const entries = listDirSafe(ops, curDir);
  if (entries === null) return;

  const segLower = segment.toLowerCase();
  for (const entry of entries) {
    if (entry.toLowerCase() !== segLower) continue;
    const nextPrefix = [...matchedPrefix, entry];
    const actualRel = nextPrefix.join('/');
    const childPath = join(curDir, entry);
    const stat = lstatSafe(ops, childPath);
    if (stat === null) continue;
    if (stat.isSymbolicLink()) {
      throw new Error(`refusing to commit through symbolic link: ${actualRel}`);
    }
    if (!isInsideRealRoot(ops.realpathSync(childPath), realRoot)) {
      throw new Error(`refusing to commit outside repository root: ${actualRel}`);
    }
    if (index === segments.length - 1) {
      if (actualRel !== targetRel && !toRemoveSet.has(actualRel)) {
        throw new Error(`case-insensitive disk collision: ${actualRel} and ${targetRel}`);
      }
    } else if (stat.isDirectory()) {
      if (entry !== segment && !willDirBePruned(ops, childPath, actualRel, toRemoveSet)) {
        throw new Error(`case-insensitive disk collision: ${actualRel} and ${targetRel}`);
      }
      assertNoDiskCaseCollisionForWrite(
        ops,
        realRoot,
        toRemoveSet,
        segments,
        childPath,
        nextPrefix,
        index + 1,
        targetRel,
      );
    } else if (!toRemoveSet.has(actualRel)) {
      throw new Error(`cannot create ${targetRel}: ${actualRel} is not a directory`);
    }
  }
}

function resolveActualDiskPath(
  ops: Pick<CommitFsOps, 'readdirSync'>,
  resolvedRoot: string,
  rel: string,
): string | null {
  const segments = rel.split('/');
  let current = resolvedRoot;
  for (const segment of segments) {
    const entries = listDirSafe(ops, current);
    if (entries === null) return null;
    const exact = entries.includes(segment) ? segment : undefined;
    const matched = exact ?? entries.find((entry) => entry.toLowerCase() === segment.toLowerCase());
    if (matched === undefined) return null;
    current = join(current, matched);
  }
  return current;
}

function pruneEmptyDirs(ops: CommitFsOps, resolvedRoot: string, startDir: string): void {
  const rootPrefix = resolvedRoot.endsWith(sep) ? resolvedRoot : `${resolvedRoot}${sep}`;
  let current = resolve(startDir);
  while (current !== resolvedRoot && current.startsWith(rootPrefix)) {
    if (ops.existsSync(current)) {
      if (ops.readdirSync(current).length > 0) break;
      ops.rmdirSync(current);
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

export function commitOverlay(root: string, ov: Overlay, options?: CommitOverlayOptions): void {
  const changes = ov.changes();
  const toRemove = sortPaths([...changes.removed, ...changes.moved.map((m) => m.from)]);
  const toWriteSet = new Set([
    ...changes.added,
    ...changes.modified,
    ...changes.moved.map((m) => m.to),
  ]);

  if (toRemove.length === 0 && toWriteSet.size === 0) return;

  const overrides = options?.fs;
  const ops: CommitFsOps = {
    existsSync: overrides?.existsSync ?? existsSync,
    lstatSync: overrides?.lstatSync ?? lstatSync,
    realpathSync: overrides?.realpathSync ?? realpathSync,
    readFileSync: overrides?.readFileSync ?? readFileSync,
    writeFileSync: overrides?.writeFileSync ?? writeFileSync,
    unlinkSync: overrides?.unlinkSync ?? unlinkSync,
    mkdirSync: overrides?.mkdirSync ?? mkdirSync,
    rmdirSync: overrides?.rmdirSync ?? rmdirSync,
    mkdtempSync: overrides?.mkdtempSync ?? mkdtempSync,
    rmSync: overrides?.rmSync ?? rmSync,
    readdirSync: overrides?.readdirSync ?? readdirSync,
  };

  const resolvedRoot = resolve(root);
  const realRoot = ops.realpathSync(resolvedRoot);
  const toRemoveSet = new Set(toRemove);

  for (const rel of new Set([...toRemove, ...toWriteSet])) {
    assertSafeCommitPath(ops, resolvedRoot, realRoot, rel);
  }
  assertNoOverlayCaseCollisions(ov.paths());
  for (const rel of toWriteSet) {
    assertNoDiskCaseCollisionForWrite(
      ops,
      realRoot,
      toRemoveSet,
      rel.split('/'),
      resolvedRoot,
      [],
      0,
      rel,
    );
  }

  const lastOrder = options?.last ?? [];
  const lastSet = new Set(lastOrder);
  const normalWrites = sortPaths([...toWriteSet].filter((path) => !lastSet.has(path)));
  const lastWrites = [...new Set(lastOrder)].filter((path) => toWriteSet.has(path));

  const toRemoveLower = new Set(toRemove.map((path) => path.toLowerCase()));
  const backupPaths = new Set<string>([...toRemove, ...changes.modified]);
  for (const path of changes.added) {
    if (!toRemoveLower.has(path.toLowerCase())) backupPaths.add(path);
  }
  for (const move of changes.moved) {
    if (!toRemoveLower.has(move.to.toLowerCase())) backupPaths.add(move.to);
  }

  const backupDir = ops.mkdtempSync(join(tmpdir(), 'dh-backup-'));
  const backups: BackupEntry[] = [];
  const written: string[] = [];

  try {
    const backedUp = new Set<string>();
    let index = 0;
    for (const rel of backupPaths) {
      const actualFullPath = resolveActualDiskPath(ops, resolvedRoot, rel);
      if (actualFullPath === null || backedUp.has(actualFullPath)) continue;
      const stat = lstatSafe(ops, actualFullPath);
      if (stat?.isFile() !== true) continue;
      backedUp.add(actualFullPath);
      const backupPath = join(backupDir, String(index));
      index += 1;
      ops.writeFileSync(backupPath, ops.readFileSync(actualFullPath));
      backups.push({ fullPath: actualFullPath, backupPath });
    }

    try {
      for (const rel of toRemove) {
        const fullPath = join(resolvedRoot, rel);
        if (lstatSafe(ops, fullPath) !== null) {
          ops.unlinkSync(fullPath);
          pruneEmptyDirs(ops, resolvedRoot, dirname(fullPath));
        }
      }

      for (const rel of [...normalWrites, ...lastWrites]) {
        const content = ov.read(rel);
        const fullPath = join(resolvedRoot, rel);
        ops.mkdirSync(dirname(fullPath), { recursive: true });
        written.push(fullPath);
        ops.writeFileSync(fullPath, content, 'utf8');
      }
    } catch (error) {
      for (let i = written.length - 1; i >= 0; i -= 1) {
        const fullPath = written[i];
        if (fullPath === undefined) continue;
        try {
          if (ops.existsSync(fullPath)) {
            ops.unlinkSync(fullPath);
          }
          pruneEmptyDirs(ops, resolvedRoot, dirname(fullPath));
        } catch {
          // Best-effort cleanup so remaining files can still be restored.
        }
      }
      for (const { fullPath, backupPath } of backups) {
        try {
          ops.mkdirSync(dirname(fullPath), { recursive: true });
          ops.writeFileSync(fullPath, ops.readFileSync(backupPath));
        } catch {
          // Best-effort restore so remaining backups are still written.
        }
      }
      throw error;
    }
  } finally {
    ops.rmSync(backupDir, { recursive: true, force: true });
  }
}
