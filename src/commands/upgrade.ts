import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { sourceCommit, version } from '../build-info.ts';
import { CONFIG_PATH } from '../checks/config.ts';
import { parseJson, type JsonEntry } from '../checks/json.ts';
import { ExitCode, type CommandHandler, type ExitCodeValue, type Io } from '../command.ts';
import { GitError, runGit, type Env } from '../fs/git.ts';
import { formatProblems } from '../output.ts';
import { runDoctor } from './doctor.ts';
import { BUNDLE_DEST_PATH, MANIFEST_PATH, sha256Hex, type ManifestData } from './harness-files.ts';
import {
  HarnessSyncValidationError,
  applyHarnessSync,
  inspectRepoFile,
  planHarnessSync,
  readdirSafe,
  realpathNative,
  type HarnessBuildInfo,
  type PreparedHarnessSync,
} from './harness-sync.ts';
import { parseOptions } from './input.ts';
import { usageError } from './lifecycle-common.ts';
import { compareSemver, parseSemver } from './semver.ts';

const USAGE = 'usage: dh upgrade [<dir>] [--dry-run] [--allow-downgrade]\n';
const DEV_VERSION = '0.0.0-dev';
const SELF_BUNDLE_HINT =
  '프로젝트 내부 번들을 실행했다. 최신 버전으로 올리려면 npx @yangga/doc-harness@latest upgrade 를 실행한다';
const MANIFEST_ALLOWED_KEYS = new Set(['version', 'sourceCommit', 'stack', 'dhSha256']);

export interface UpgradeOptions {
  readonly targetDir?: string;
  readonly cwd: string;
  readonly env: Env;
  readonly bundlePath: string;
  readonly dryRun?: boolean;
  readonly allowDowngrade?: boolean;
  readonly buildInfo?: HarnessBuildInfo;
  readonly nodeVersion?: string;
  readonly hasLefthook?: () => boolean;
  readonly platform?: NodeJS.Platform;
  readonly symlink?: (target: string, path: string, type?: string) => void;
  readonly rename?: (oldPath: string, newPath: string) => void;
  readonly realpath?: (fullPath: string) => string;
  readonly readdirSkills?: (dirPath: string) => readonly string[] | null;
}

type DirInspection =
  { readonly kind: 'ok' } | { readonly kind: 'reject'; readonly message: string };

type RepoRootResult =
  | { readonly kind: 'ok'; readonly root: string }
  | { readonly kind: 'reject'; readonly message: string };

type ManifestReadResult =
  | { readonly ok: true; readonly manifest: ManifestData }
  | { readonly ok: false; readonly reason: string };

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

function rejectUpgrade(io: Pick<Io, 'stdout' | 'stderr'>, message: string): ExitCodeValue {
  io.stderr(`${message}\n`);
  return ExitCode.violation;
}

function isNotGitRepositoryError(error: unknown): boolean {
  return (
    error instanceof GitError && error.status === 128 && /not a git repository/i.test(error.message)
  );
}

function isInsideGitDirError(error: unknown): boolean {
  return (
    error instanceof GitError &&
    error.status === 128 &&
    /must be run in a work tree/i.test(error.message)
  );
}

function inspectTargetDir(candidate: string, dirArg: string): DirInspection {
  try {
    const stat = lstatSync(candidate);
    if (stat.isSymbolicLink()) {
      return {
        kind: 'reject',
        message: `대상 경로 "${dirArg}" 은 심볼릭 링크이므로 업그레이드할 수 없다`,
      };
    }
    if (!stat.isDirectory()) {
      return { kind: 'reject', message: `대상 경로 "${dirArg}" 은 디렉터리가 아니다` };
    }
    return { kind: 'ok' };
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT') {
      return {
        kind: 'reject',
        message: `대상 경로 "${dirArg}" 가 없거나 상위 경로에 깨진 심볼릭 링크가 있다`,
      };
    }
    if (code === 'ENOTDIR') {
      return {
        kind: 'reject',
        message: `대상 경로 "${dirArg}" 의 상위 경로에 디렉터리가 아닌 항목이 있다`,
      };
    }
    if (code === 'ELOOP') {
      return {
        kind: 'reject',
        message: `대상 경로 "${dirArg}" 의 상위 경로에 순환 심볼릭 링크가 있다`,
      };
    }
    throw error;
  }
}

function resolveRepoRoot(
  options: Pick<UpgradeOptions, 'targetDir' | 'cwd' | 'env'>,
): RepoRootResult {
  const { targetDir } = options;
  let startDir: string;
  if (targetDir !== undefined) {
    if (targetDir === '') {
      return { kind: 'reject', message: '대상 경로가 비어 있다' };
    }
    startDir = resolve(options.cwd, targetDir);
    const inspected = inspectTargetDir(startDir, targetDir);
    if (inspected.kind === 'reject') return inspected;
  } else {
    startDir = resolve(options.cwd);
  }

  let output: string;
  try {
    output = runGit(startDir, ['rev-parse', '--show-toplevel', '--show-prefix'], {
      ...options.env,
      LC_ALL: 'C',
      LANG: 'C',
      LANGUAGE: 'C',
    });
  } catch (error) {
    if (isNotGitRepositoryError(error)) {
      return {
        kind: 'reject',
        message:
          targetDir !== undefined
            ? `대상 경로 "${targetDir}" 는 git 저장소가 아니다`
            : `현재 디렉터리(${startDir})는 git 저장소가 아니다`,
      };
    }
    if (isInsideGitDirError(error)) {
      return {
        kind: 'reject',
        message:
          targetDir !== undefined
            ? `대상 경로 "${targetDir}" 는 git 메타데이터 디렉터리(.git 또는 bare 저장소)이므로 업그레이드할 수 없다`
            : `현재 디렉터리(${startDir})는 git 메타데이터 디렉터리(.git 또는 bare 저장소)이므로 업그레이드할 수 없다`,
      };
    }
    throw error;
  }

  const [top = '', prefix = ''] = output.split(/\r?\n/);
  if (targetDir !== undefined && prefix !== '') {
    return {
      kind: 'reject',
      message: `대상 경로 "${targetDir}" 는 git 저장소(${top})의 하위 디렉터리다. 저장소 루트를 지정하거나 <dir> 없이 실행한다`,
    };
  }

  const resolvedRoot = resolve(top);
  const gitEntries = readdirSync(resolvedRoot).filter((entry) => entry.toLowerCase() === '.git');
  for (const entry of gitEntries) {
    if (lstatSync(join(resolvedRoot, entry)).isSymbolicLink()) {
      return {
        kind: 'reject',
        message: `대상 저장소(${resolvedRoot})의 .git 이 심볼릭 링크이므로 업그레이드할 수 없다`,
      };
    }
  }

  return { kind: 'ok', root: resolvedRoot };
}

function readNonEmptyString(entries: ReadonlyMap<string, JsonEntry>, key: string): string | null {
  const entry = entries.get(key);
  if (
    entry?.node.kind !== 'scalar' ||
    typeof entry.node.value !== 'string' ||
    entry.node.value === ''
  ) {
    return null;
  }
  return entry.node.value;
}

function readStrictManifest(fullPath: string): ManifestReadResult {
  const parsed = parseJson(readFileSync(fullPath, 'utf8'));
  if (!parsed.ok) {
    return { ok: false, reason: `JSON 구문 오류 (줄 ${String(parsed.line)})` };
  }
  if (parsed.node.kind !== 'object') {
    return { ok: false, reason: '최상위 값이 JSON 객체가 아니다' };
  }

  const entries = new Map<string, JsonEntry>();
  for (const entry of parsed.node.entries) {
    if (!MANIFEST_ALLOWED_KEYS.has(entry.key)) {
      return {
        ok: false,
        reason: `허용되지 않은 키 "${entry.key}" 가 있다 (줄 ${String(entry.keyLine)})`,
      };
    }
    if (entries.has(entry.key)) {
      return {
        ok: false,
        reason: `중복 키 "${entry.key}" 가 있다 (줄 ${String(entry.keyLine)})`,
      };
    }
    entries.set(entry.key, entry);
  }

  const manifestVersion = readNonEmptyString(entries, 'version');
  if (manifestVersion === null) {
    return { ok: false, reason: 'version 필드가 비어 있지 않은 문자열이 아니다' };
  }
  if (manifestVersion !== DEV_VERSION && parseSemver(manifestVersion) === null) {
    return {
      ok: false,
      reason: `version "${manifestVersion}" 이 유효한 SemVer 2.0.0 형식이 아니다`,
    };
  }

  const manifestCommit = readNonEmptyString(entries, 'sourceCommit');
  if (manifestCommit === null) {
    return { ok: false, reason: 'sourceCommit 필드가 비어 있지 않은 문자열이 아니다' };
  }

  const manifestSha = readNonEmptyString(entries, 'dhSha256');
  if (manifestSha === null) {
    return { ok: false, reason: 'dhSha256 필드가 비어 있지 않은 문자열이 아니다' };
  }

  const stackValue = readNonEmptyString(entries, 'stack');
  if (stackValue !== 'none' && stackValue !== 'ts-pnpm') {
    return { ok: false, reason: 'stack 필드는 "none" 또는 "ts-pnpm" 이어야 한다' };
  }

  return {
    ok: true,
    manifest: {
      version: manifestVersion,
      sourceCommit: manifestCommit,
      stack: stackValue,
      dhSha256: manifestSha,
    },
  };
}

function isSelfBundleExecution(
  resolvedRoot: string,
  realRoot: string,
  bundlePath: string,
  realpathFn: (fullPath: string) => string,
): boolean {
  const targetState = inspectRepoFile(resolvedRoot, realRoot, BUNDLE_DEST_PATH);
  if (targetState.kind !== 'file') return false;
  return realpathFn(targetState.fullPath) === realpathFn(bundlePath);
}

function upToDateMessage(buildInfo: HarnessBuildInfo, selfBundle: boolean): string {
  const lines = [`이미 최신 상태다 (${buildInfo.version} ${buildInfo.sourceCommit})`];
  if (selfBundle) {
    lines.push(SELF_BUNDLE_HINT);
  }
  return `${lines.join('\n')}\n`;
}

function dryRunPreviewMessage(
  manifest: ManifestData,
  buildInfo: HarnessBuildInfo,
  changedPaths: readonly string[],
): string {
  return [
    `upgrade 미리보기 (디스크 무변경): ${manifest.version} (${manifest.sourceCommit}) -> ${buildInfo.version} (${buildInfo.sourceCommit}) [stack: ${manifest.stack}]`,
    ...changedPaths.map((path) => `- ${path}`),
    '',
  ].join('\n');
}

function upgradedMessage(
  manifest: ManifestData,
  buildInfo: HarnessBuildInfo,
  changedPaths: readonly string[],
): string {
  return [
    `doc-harness 를 업그레이드했다: ${manifest.version} (${manifest.sourceCommit}) -> ${buildInfo.version} (${buildInfo.sourceCommit}) [stack: ${manifest.stack}]`,
    '',
    '갱신된 파일:',
    ...changedPaths.map((path) => `- ${path}`),
    '',
    '다음 할 일:',
    '1. 변경 사항 확인: git diff',
    '2. 전체 검사 실행: node tooling/doc-harness/dh.mjs check',
    '3. 변경 커밋: git add -A && git commit -m "chore: upgrade doc-harness"',
    '',
  ].join('\n');
}

export function runUpgrade(
  options: UpgradeOptions,
  io: Pick<Io, 'stdout' | 'stderr'>,
): ExitCodeValue {
  const rootResult = resolveRepoRoot(options);
  if (rootResult.kind === 'reject') {
    return rejectUpgrade(io, rootResult.message);
  }
  const resolvedRoot = rootResult.root;
  const realRoot = realpathNative(resolvedRoot);
  const realpathFn = options.realpath ?? realpathNative;

  const manifestState = inspectRepoFile(resolvedRoot, realRoot, MANIFEST_PATH);
  if (manifestState.kind !== 'file') {
    return rejectUpgrade(
      io,
      `${MANIFEST_PATH} 가 일반 파일로 존재하지 않아 업그레이드할 수 없다. 먼저 dh init 으로 초기화한다`,
    );
  }
  const configState = inspectRepoFile(resolvedRoot, realRoot, CONFIG_PATH);
  if (configState.kind !== 'file') {
    return rejectUpgrade(
      io,
      `${CONFIG_PATH} 가 일반 파일로 존재하지 않아 업그레이드할 수 없다. 먼저 dh init 으로 초기화한다`,
    );
  }

  const manifestResult = readStrictManifest(manifestState.fullPath);
  if (!manifestResult.ok) {
    return rejectUpgrade(
      io,
      `${MANIFEST_PATH} 이 손상되어 업그레이드할 수 없다: ${manifestResult.reason}. manifest.json 을 수동 복구하거나 dh doctor --fix 로 복구한 뒤 다시 시도한다`,
    );
  }
  const { manifest } = manifestResult;

  const buildInfo = options.buildInfo ?? { version, sourceCommit };
  if (
    compareSemver(buildInfo.version, manifest.version) === -1 &&
    options.allowDowngrade !== true
  ) {
    return rejectUpgrade(
      io,
      `다운그레이드는 기본 차단된다 (${manifest.version} -> ${buildInfo.version}). 의도한 경우 --allow-downgrade 를 지정한다`,
    );
  }

  const bundleBytes = readFileSync(options.bundlePath);
  const expectedSha256 = sha256Hex(bundleBytes);
  const platform = options.platform ?? process.platform;
  const readdirSkills = options.readdirSkills ?? readdirSafe;
  const selfBundle = isSelfBundleExecution(resolvedRoot, realRoot, options.bundlePath, realpathFn);

  let plan: PreparedHarnessSync;
  try {
    plan = planHarnessSync({
      resolvedRoot,
      realRoot,
      bundlePath: options.bundlePath,
      bundleBytes,
      expectedSha256,
      buildInfo,
      stack: manifest.stack,
      platform,
      realpathFn,
      readdirSkills,
    });
  } catch (error) {
    if (error instanceof HarnessSyncValidationError) {
      return rejectUpgrade(io, `업그레이드 안전 검증 실패: ${error.message}`);
    }
    throw error;
  }

  if (options.dryRun === true) {
    if (!plan.hasChanges) {
      io.stdout(upToDateMessage(buildInfo, selfBundle));
      return ExitCode.ok;
    }
    io.stdout(dryRunPreviewMessage(manifest, buildInfo, plan.changedPaths));
    return ExitCode.ok;
  }

  if (plan.hasChanges) {
    applyHarnessSync(plan, {
      ...(options.symlink === undefined ? {} : { symlinkFn: options.symlink }),
      ...(options.rename === undefined ? {} : { renameFn: options.rename }),
    });
    io.stdout(upgradedMessage(manifest, buildInfo, plan.changedPaths));
  } else {
    io.stdout(upToDateMessage(buildInfo, selfBundle));
  }

  const doctorResult = runDoctor({
    root: resolvedRoot,
    env: options.env,
    bundlePath: options.bundlePath,
    fix: false,
    buildInfo,
    ...(options.nodeVersion === undefined ? {} : { nodeVersion: options.nodeVersion }),
    ...(options.hasLefthook === undefined ? {} : { hasLefthook: options.hasLefthook }),
    ...(options.platform === undefined ? {} : { platform: options.platform }),
    ...(options.realpath === undefined ? {} : { realpath: options.realpath }),
    ...(options.readdirSkills === undefined ? {} : { readdirSkills: options.readdirSkills }),
  });
  const problemText = formatProblems(doctorResult.problems);
  if (problemText !== '') {
    io.stderr(problemText);
  }
  return doctorResult.hasError ? ExitCode.violation : ExitCode.ok;
}

function executeUpgrade(args: readonly string[], io: Io): ExitCodeValue {
  const parsed = parseOptions(args, { flagOptions: ['--dry-run', '--allow-downgrade'] });
  if (parsed === null || parsed.positionals.length > 1) {
    return usageError(io, USAGE);
  }
  const targetDir = parsed.positionals[0];
  if (targetDir === '') {
    return usageError(io, USAGE);
  }
  return runUpgrade(
    {
      ...(targetDir === undefined ? {} : { targetDir }),
      cwd: io.cwd,
      env: io.env,
      bundlePath: io.bundlePath,
      dryRun: parsed.flags.has('--dry-run'),
      allowDowngrade: parsed.flags.has('--allow-downgrade'),
    },
    io,
  );
}

export const upgradeCommand: CommandHandler = (args, io) =>
  Promise.resolve(executeUpgrade(args, io));
