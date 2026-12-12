import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { dirname, join, sep } from 'node:path';
import {
  CLAUDE_SKILLS_DIR,
  claudeSkillLinkPath,
  claudeSkillLinkTarget,
  claudeSkillNames,
  skillFilesFor,
} from '../adapters/index.ts';
import { sortPaths } from '../fs/view.ts';
import {
  BUNDLE_DEST_PATH,
  MANIFEST_PATH,
  harnessOwnedFiles,
  serializeManifest,
  type StackName,
} from './harness-files.ts';

export type RepoFileState =
  | { readonly kind: 'missing' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'file'; readonly fullPath: string; readonly size: number };

export type SkillFixAction = 'noop' | 'symlink-or-copy' | 'copy';
export type SkillEntryKind = 'missing' | 'symlink' | 'file' | 'dir';

export interface PlannedWrite {
  readonly relPath: string;
  readonly fullPath: string;
  readonly bytes: Buffer;
  readonly mode?: number;
  readonly removeCaseVariantPaths: readonly string[];
  readonly needsWrite: boolean;
}

export interface PlannedSkillFix {
  readonly skillName: string;
  readonly destPath: string;
  readonly action: SkillFixAction;
  readonly existingKind: SkillEntryKind;
  readonly removeCaseVariantPaths: readonly string[];
  readonly files: Readonly<Record<string, string>>;
}

export interface HarnessBuildInfo {
  readonly version: string;
  readonly sourceCommit: string;
}

export interface PreparedHarnessSync {
  readonly stack: StackName;
  readonly changedPaths: readonly string[];
  readonly hasChanges: boolean;
  readonly ownedPlans: readonly PlannedWrite[];
  readonly skillPlans: readonly PlannedSkillFix[];
  readonly manifestPlan: PlannedWrite;
}

export class HarnessSyncValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HarnessSyncValidationError';
  }
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

export function lstatSafe(fullPath: string): Stats | null {
  try {
    return lstatSync(fullPath);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
}

export function readdirSafe(dirPath: string): readonly string[] | null {
  try {
    return readdirSync(dirPath);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
}

export function realpathNative(fullPath: string): string {
  return realpathSync.native(fullPath);
}

export function isInsideRealRoot(candidate: string, realRoot: string): boolean {
  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  return candidate === realRoot || candidate.startsWith(prefix);
}

export function inspectRepoFile(
  resolvedRoot: string,
  realRoot: string,
  relPath: string,
): RepoFileState {
  const segments = relPath.split('/');
  let current = resolvedRoot;
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (segment === undefined || segment === '' || segment === '.' || segment === '..') {
      return { kind: 'invalid' };
    }
    const entries = readdirSafe(current);
    if (entries?.includes(segment) !== true) return { kind: 'missing' };
    current = join(current, segment);
    const stat = lstatSafe(current);
    if (stat === null) return { kind: 'missing' };
    if (stat.isSymbolicLink()) return { kind: 'invalid' };
    const isLeaf = i === segments.length - 1;
    if (isLeaf ? !stat.isFile() : !stat.isDirectory()) return { kind: 'invalid' };
    let realCurrent: string;
    try {
      realCurrent = realpathNative(current);
    } catch {
      return { kind: 'invalid' };
    }
    if (!isInsideRealRoot(realCurrent, realRoot)) return { kind: 'invalid' };
    if (isLeaf) {
      return { kind: 'file', fullPath: current, size: stat.size };
    }
  }
  return { kind: 'invalid' };
}

export function inspectRepoDir(
  resolvedRoot: string,
  realRoot: string,
  relDir: string,
): string | null {
  const segments = relDir.split('/');
  let current = resolvedRoot;
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') return null;
    const entries = readdirSafe(current);
    if (entries?.includes(segment) !== true) return null;
    current = join(current, segment);
    const stat = lstatSafe(current);
    if (stat === null || stat.isSymbolicLink() || !stat.isDirectory()) return null;
    let realCurrent: string;
    try {
      realCurrent = realpathNative(current);
    } catch {
      return null;
    }
    if (!isInsideRealRoot(realCurrent, realRoot)) return null;
  }
  return current;
}

export function isValidSkillSymlink(
  leafPath: string,
  skillName: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  let rawTarget: string;
  try {
    rawTarget = readlinkSync(leafPath);
  } catch {
    return false;
  }
  const normalized = platform === 'win32' ? rawTarget.replaceAll('\\', '/') : rawTarget;
  return normalized.replace(/\/+$/, '') === claudeSkillLinkTarget(skillName);
}

export function isValidSkillCopyDir(dirPath: string, realRoot: string, skillName: string): boolean {
  let realDir: string;
  try {
    realDir = realpathNative(dirPath);
  } catch {
    return false;
  }
  if (!isInsideRealRoot(realDir, realRoot)) return false;

  const expectedFiles = new Map<string, string>(Object.entries(skillFilesFor(skillName)));
  const seenFiles = new Set<string>();

  const walk = (currentDir: string, relPrefix: string): boolean => {
    const entries = readdirSafe(currentDir);
    if (entries === null) return false;
    if (relPrefix !== '' && entries.length === 0) return false;

    for (const entry of entries) {
      const childRel = relPrefix === '' ? entry : `${relPrefix}/${entry}`;
      const childPath = join(currentDir, entry);
      const stat = lstatSafe(childPath);
      if (stat === null || stat.isSymbolicLink()) return false;
      let realChild: string;
      try {
        realChild = realpathNative(childPath);
      } catch {
        return false;
      }
      if (!isInsideRealRoot(realChild, realRoot)) return false;

      if (stat.isDirectory()) {
        if (!walk(childPath, childRel)) return false;
      } else if (stat.isFile()) {
        const expectedContent = expectedFiles.get(childRel);
        if (expectedContent === undefined) return false;
        if (!readFileSync(childPath).equals(Buffer.from(expectedContent, 'utf8'))) return false;
        seenFiles.add(childRel);
      } else {
        return false;
      }
    }
    return true;
  };

  return walk(dirPath, '') && seenFiles.size === expectedFiles.size;
}

export function decideSkillFixAction(
  existingKind: SkillEntryKind,
  isValidExisting: boolean,
  hasCaseVariants: boolean,
  hasCopyModeVariant: boolean,
): SkillFixAction {
  if (!hasCaseVariants) {
    if (existingKind === 'missing') return 'symlink-or-copy';
    if (existingKind === 'symlink') return isValidExisting ? 'noop' : 'symlink-or-copy';
    if (existingKind === 'dir') return isValidExisting ? 'noop' : 'copy';
    return 'copy';
  }
  if (existingKind === 'symlink') return 'symlink-or-copy';
  if (existingKind === 'file' || existingKind === 'dir' || hasCopyModeVariant) return 'copy';
  return 'symlink-or-copy';
}

export function validateAncestorSegments(
  resolvedRoot: string,
  realRoot: string,
  segments: readonly string[],
  displayPath: string,
): { readonly exists: boolean; readonly current: string } {
  let current = resolvedRoot;
  let exists = true;

  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (segment === undefined || segment === '' || segment === '.' || segment === '..') {
      throw new HarnessSyncValidationError(`유효하지 않은 경로다: ${displayPath}`);
    }
    const entries = readdirSafe(current);
    if (entries === null) {
      exists = false;
      break;
    }
    const partial = segments.slice(0, i + 1).join('/');
    const segLower = segment.toLowerCase();
    const matches = entries.filter((entry) => entry.toLowerCase() === segLower);
    if (matches.length === 0) {
      exists = false;
      break;
    }
    const caseMismatch = matches.find((entry) => entry !== segment);
    if (caseMismatch !== undefined) {
      throw new HarnessSyncValidationError(
        `상위 경로의 대소문자가 일치하지 않는다: ${partial} (실제: ${caseMismatch})`,
      );
    }
    current = join(current, segment);
    const stat = lstatSafe(current);
    if (stat === null) {
      exists = false;
      break;
    }
    if (stat.isSymbolicLink()) {
      throw new HarnessSyncValidationError(`상위 경로가 심볼릭 링크다: ${partial}`);
    }
    if (!stat.isDirectory()) {
      throw new HarnessSyncValidationError(`상위 경로가 디렉터리가 아니다: ${partial}`);
    }
    if (!isInsideRealRoot(realpathNative(current), realRoot)) {
      throw new HarnessSyncValidationError(`저장소 루트 밖 경로다: ${partial}`);
    }
  }

  return { exists, current };
}

export function validateWriteTarget(
  resolvedRoot: string,
  realRoot: string,
  relPath: string,
  bytes: Buffer,
  options?: {
    readonly mode?: number;
    readonly skipIfUnchangedBundlePath?: string;
    readonly platform?: NodeJS.Platform;
  },
): PlannedWrite {
  const segments = relPath.split('/');
  const ancestor = validateAncestorSegments(resolvedRoot, realRoot, segments.slice(0, -1), relPath);
  const parentExists = ancestor.exists;
  const current = ancestor.current;

  const leafSegment = segments[segments.length - 1];
  if (
    leafSegment === undefined ||
    leafSegment === '' ||
    leafSegment === '.' ||
    leafSegment === '..'
  ) {
    throw new HarnessSyncValidationError(`유효하지 않은 경로다: ${relPath}`);
  }

  const fullPath = join(resolvedRoot, relPath);
  const removeCaseVariantPaths: string[] = [];
  let exactRegularStat: Stats | null = null;
  let exactIsSymlink = false;

  if (parentExists) {
    const parentEntries = readdirSafe(current) ?? [];
    const leafLower = leafSegment.toLowerCase();
    for (const entry of parentEntries) {
      if (entry.toLowerCase() !== leafLower) continue;
      const entryFullPath = join(current, entry);
      const leafStat = lstatSafe(entryFullPath);
      if (leafStat === null) continue;
      if (leafStat.isSymbolicLink()) {
        if (entry === leafSegment) {
          exactIsSymlink = true;
        } else {
          removeCaseVariantPaths.push(entryFullPath);
        }
      } else if (!leafStat.isFile()) {
        throw new HarnessSyncValidationError(
          `파일 자리에 디렉터리 또는 특수 파일이 있다: ${relPath}`,
        );
      } else if (!isInsideRealRoot(realpathNative(entryFullPath), realRoot)) {
        throw new HarnessSyncValidationError(`저장소 루트 밖 경로다: ${relPath}`);
      } else if (entry === leafSegment) {
        exactRegularStat = leafStat;
      } else {
        removeCaseVariantPaths.push(entryFullPath);
      }
    }
  }

  const platform = options?.platform ?? process.platform;
  let needsWrite = true;
  if (exactRegularStat !== null && !exactIsSymlink && removeCaseVariantPaths.length === 0) {
    const sameFile =
      options?.skipIfUnchangedBundlePath !== undefined &&
      realpathNative(fullPath) === realpathNative(options.skipIfUnchangedBundlePath);
    const modeOk =
      options?.mode === undefined || platform === 'win32' || (exactRegularStat.mode & 0o111) !== 0;
    if (sameFile || (readFileSync(fullPath).equals(bytes) && modeOk)) {
      needsWrite = false;
    }
  }

  return {
    relPath,
    fullPath,
    bytes,
    ...(options?.mode === undefined ? {} : { mode: options.mode }),
    removeCaseVariantPaths,
    needsWrite,
  };
}

function planClaudeSkillFixes(
  resolvedRoot: string,
  realRoot: string,
  platform: NodeJS.Platform = process.platform,
  realpathFn: (fullPath: string) => string = realpathNative,
  readdirFn: (dirPath: string) => readonly string[] | null = readdirSafe,
): readonly PlannedSkillFix[] {
  const ancestor = validateAncestorSegments(
    resolvedRoot,
    realRoot,
    CLAUDE_SKILLS_DIR.split('/'),
    CLAUDE_SKILLS_DIR,
  );
  const skillsDir = join(resolvedRoot, CLAUDE_SKILLS_DIR);
  const existingEntries = ancestor.exists ? (readdirFn(ancestor.current) ?? []) : [];

  const plans: PlannedSkillFix[] = [];
  for (const skillName of claudeSkillNames()) {
    const destPath = join(skillsDir, skillName);
    const relPath = claudeSkillLinkPath(skillName);
    const files = skillFilesFor(skillName);
    const removeCaseVariantPaths: string[] = [];
    let existingKind: SkillEntryKind = 'missing';
    let hasCopyModeVariant = false;

    const nameLower = skillName.toLowerCase();
    for (const entry of existingEntries) {
      if (entry.toLowerCase() !== nameLower) continue;
      const entryFullPath = join(skillsDir, entry);
      const stat = lstatSafe(entryFullPath);
      if (stat === null) continue;

      let kind: Exclude<SkillEntryKind, 'missing'>;
      if (stat.isSymbolicLink()) {
        kind = 'symlink';
      } else if (stat.isFile()) {
        if (!isInsideRealRoot(realpathFn(entryFullPath), realRoot)) {
          throw new HarnessSyncValidationError(`저장소 루트 밖 경로다: ${relPath}`);
        }
        kind = 'file';
      } else if (stat.isDirectory()) {
        if (!isInsideRealRoot(realpathFn(entryFullPath), realRoot)) {
          throw new HarnessSyncValidationError(`저장소 루트 밖 경로다: ${relPath}`);
        }
        kind = 'dir';
      } else {
        throw new HarnessSyncValidationError(`스킬 경로에 특수 파일이 있다: ${relPath}`);
      }

      if (entry === skillName) {
        existingKind = kind;
      } else {
        removeCaseVariantPaths.push(entryFullPath);
        if (kind === 'file' || kind === 'dir') {
          hasCopyModeVariant = true;
        }
      }
    }

    const isValidExisting =
      existingKind === 'symlink'
        ? isValidSkillSymlink(destPath, skillName, platform)
        : existingKind === 'dir'
          ? isValidSkillCopyDir(destPath, realRoot, skillName)
          : false;
    const action = decideSkillFixAction(
      existingKind,
      isValidExisting,
      removeCaseVariantPaths.length > 0,
      hasCopyModeVariant,
    );

    plans.push({
      skillName,
      destPath,
      action,
      existingKind,
      removeCaseVariantPaths,
      files,
    });
  }

  return plans;
}

function writeAtomically(
  plan: PlannedWrite,
  counter: number,
  renameFn: (oldPath: string, newPath: string) => void = renameSync,
): void {
  const parentDir = dirname(plan.fullPath);
  mkdirSync(parentDir, { recursive: true });
  const tmpPath = join(
    parentDir,
    `.dh-tmp-${String(process.pid)}-${String(counter)}-${randomBytes(4).toString('hex')}`,
  );
  try {
    writeFileSync(tmpPath, plan.bytes, plan.mode === undefined ? undefined : { mode: plan.mode });
    if (plan.mode !== undefined) {
      chmodSync(tmpPath, plan.mode);
    }
    for (const variantPath of plan.removeCaseVariantPaths) {
      unlinkSync(variantPath);
    }
    renameFn(tmpPath, plan.fullPath);
  } catch (error) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // Best-effort cleanup of temp file.
    }
    throw error;
  }
}

function applySkillCopyDir(
  plan: PlannedSkillFix,
  counter: number,
  renameFn: (oldPath: string, newPath: string) => void = renameSync,
): void {
  const skillsDir = dirname(plan.destPath);
  mkdirSync(skillsDir, { recursive: true });
  const tmpDir = join(
    skillsDir,
    `.dh-tmp-skill-${String(process.pid)}-${String(counter)}-${randomBytes(4).toString('hex')}`,
  );
  try {
    mkdirSync(tmpDir, { recursive: true });
    for (const [relFile, content] of Object.entries(plan.files)) {
      const filePath = join(tmpDir, relFile);
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(filePath, content, 'utf8');
    }
    for (const variantPath of plan.removeCaseVariantPaths) {
      rmSync(variantPath, { recursive: true, force: true });
    }
    if (plan.existingKind === 'dir') {
      const backupDir = join(
        skillsDir,
        `.dh-tmp-old-${String(process.pid)}-${String(counter)}-${randomBytes(4).toString('hex')}`,
      );
      renameFn(plan.destPath, backupDir);
      try {
        renameFn(tmpDir, plan.destPath);
      } catch (renameError) {
        try {
          renameFn(backupDir, plan.destPath);
        } catch {
          // Best-effort restore of previous directory.
        }
        throw renameError;
      }
      rmSync(backupDir, { recursive: true, force: true });
    } else {
      if (plan.existingKind === 'file' || plan.existingKind === 'symlink') {
        unlinkSync(plan.destPath);
      }
      renameFn(tmpDir, plan.destPath);
    }
  } catch (error) {
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup of temp directory.
    }
    throw error;
  }
}

function applySkillFix(
  plan: PlannedSkillFix,
  counter: number,
  symlinkFn?: (target: string, path: string, type?: string) => void,
  renameFn: (oldPath: string, newPath: string) => void = renameSync,
): void {
  if (plan.action === 'copy') {
    applySkillCopyDir(plan, counter, renameFn);
    return;
  }

  const skillsDir = dirname(plan.destPath);
  mkdirSync(skillsDir, { recursive: true });
  const tmpSymlink = join(
    skillsDir,
    `.dh-tmp-skill-${String(process.pid)}-${String(counter)}-${randomBytes(4).toString('hex')}`,
  );
  const makeSymlink =
    symlinkFn ??
    ((target: string, linkPath: string) => {
      symlinkSync(target, linkPath, 'dir');
    });

  let symlinkCreated = false;
  try {
    makeSymlink(claudeSkillLinkTarget(plan.skillName), tmpSymlink, 'dir');
    symlinkCreated = true;
  } catch {
    try {
      rmSync(tmpSymlink, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup of temp symlink.
    }
  }

  if (symlinkCreated) {
    try {
      for (const variantPath of plan.removeCaseVariantPaths) {
        rmSync(variantPath, { recursive: true, force: true });
      }
      renameFn(tmpSymlink, plan.destPath);
      return;
    } catch (error) {
      try {
        rmSync(tmpSymlink, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of temp symlink.
      }
      throw error;
    }
  }

  applySkillCopyDir(plan, counter, renameFn);
}

export function planHarnessSync(options: {
  readonly resolvedRoot: string;
  readonly realRoot: string;
  readonly bundlePath: string;
  readonly bundleBytes: Buffer;
  readonly expectedSha256: string;
  readonly buildInfo: HarnessBuildInfo;
  readonly stack: StackName;
  readonly platform?: NodeJS.Platform;
  readonly realpathFn?: (fullPath: string) => string;
  readonly readdirSkills?: (dirPath: string) => readonly string[] | null;
}): PreparedHarnessSync {
  const {
    resolvedRoot,
    realRoot,
    bundlePath,
    bundleBytes,
    expectedSha256,
    buildInfo,
    stack,
    platform = process.platform,
    realpathFn = realpathNative,
    readdirSkills = readdirSafe,
  } = options;

  const manifestBytes = Buffer.from(
    serializeManifest({
      version: buildInfo.version,
      sourceCommit: buildInfo.sourceCommit,
      stack,
      dhSha256: expectedSha256,
    }),
    'utf8',
  );

  // Phase 1: pre-validate every target before modifying any file on disk.
  const ownedPlans: PlannedWrite[] = [];
  for (const [relPath, content] of Object.entries(harnessOwnedFiles())) {
    ownedPlans.push(
      validateWriteTarget(resolvedRoot, realRoot, relPath, Buffer.from(content, 'utf8')),
    );
  }
  ownedPlans.push(
    validateWriteTarget(resolvedRoot, realRoot, BUNDLE_DEST_PATH, bundleBytes, {
      mode: 0o755,
      skipIfUnchangedBundlePath: bundlePath,
      platform,
    }),
  );
  const skillPlans = planClaudeSkillFixes(
    resolvedRoot,
    realRoot,
    platform,
    realpathFn,
    readdirSkills,
  );
  // Always plan manifest.json last so it is recorded only after all owned files and skill links succeed.
  const manifestPlan = validateWriteTarget(resolvedRoot, realRoot, MANIFEST_PATH, manifestBytes);

  const changed: string[] = [];
  for (const plan of ownedPlans) {
    if (plan.needsWrite) changed.push(plan.relPath);
  }
  for (const skillPlan of skillPlans) {
    if (skillPlan.action !== 'noop') changed.push(claudeSkillLinkPath(skillPlan.skillName));
  }
  if (manifestPlan.needsWrite) {
    changed.push(manifestPlan.relPath);
  }
  const changedPaths = sortPaths(changed);

  return {
    stack,
    changedPaths,
    hasChanges: changedPaths.length > 0,
    ownedPlans,
    skillPlans,
    manifestPlan,
  };
}

export function applyHarnessSync(
  plan: PreparedHarnessSync,
  options?: {
    readonly symlinkFn?: (target: string, path: string, type?: string) => void;
    readonly renameFn?: (oldPath: string, newPath: string) => void;
  },
): void {
  const symlinkFn = options?.symlinkFn;
  const renameFn = options?.renameFn ?? renameSync;

  let counter = 0;
  for (const writePlan of plan.ownedPlans) {
    if (!writePlan.needsWrite) continue;
    writeAtomically(writePlan, counter, renameFn);
    counter += 1;
  }
  for (const skillPlan of plan.skillPlans) {
    if (skillPlan.action === 'noop') continue;
    applySkillFix(skillPlan, counter, symlinkFn, renameFn);
    counter += 1;
  }
  if (plan.manifestPlan.needsWrite) {
    writeAtomically(plan.manifestPlan, counter, renameFn);
  }
}
