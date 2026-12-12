import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  allAdapterTextFiles,
  claudeSkillLinkPath,
  claudeSkillNames,
  installClaudeSkillLinks,
} from '../adapters/index.ts';
import { sourceCommit, version } from '../build-info.ts';
import { CONFIG_PATH, defaultConfig } from '../checks/config.ts';
import { ExitCode, type CommandHandler, type ExitCodeValue, type Io } from '../command.ts';
import { hasTargetPathConflict } from '../fs/commit.ts';
import { GitError, runGit, type Env } from '../fs/git.ts';
import { sortPaths } from '../fs/view.ts';
import {
  BUNDLE_DEST_PATH,
  GITIGNORE_END_MARKER,
  GITIGNORE_START_MARKER,
  MANIFEST_PATH,
  TS_PNPM_PROTECTED_PATHS,
  gitignoreBlock,
  harnessOwnedFiles,
  projectTemplateFiles,
  serializeManifest,
  sha256Hex,
  stackConfig,
  stackTemplateFiles,
  type StackName,
} from './harness-files.ts';
import { parseOptions } from './input.ts';
import { reject, usageError } from './lifecycle-common.ts';

const USAGE = 'usage: dh init <dir> [--stack none|ts-pnpm] [--owner @핸들]\n';
const GITIGNORE_PATH = '.gitignore';
const CODEOWNERS_PATH = '.github/CODEOWNERS';
const OWNER_PATTERN =
  /^@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\/[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])?)?$/;

const CODEOWNERS_PATTERNS = [
  '/tooling/doc-harness/',
  '/.agents/skills/dh-*/',
  '/.claude/',
  '/.codex/',
  '/.gemini/',
  '/AGENTS.md',
  '/CLAUDE.md',
  '/lefthook.yml',
  '/.github/',
  '/.gitattributes',
  '/docs/policies/',
] as const;

type TargetInspection =
  | { readonly kind: 'ok'; readonly exists: boolean; readonly ancestor: string }
  | { readonly kind: 'reject'; readonly message: string };

type GitBoundary =
  | { readonly kind: 'ok'; readonly alreadyGitRoot: boolean }
  | { readonly kind: 'reject'; readonly message: string };

type GitignorePlan =
  { readonly kind: 'ok'; readonly content: Buffer } | { readonly kind: 'conflict' };

const GITIGNORE_START_MARKER_BYTES = Buffer.from(GITIGNORE_START_MARKER, 'utf8');
const GITIGNORE_END_MARKER_BYTES = Buffer.from(GITIGNORE_END_MARKER, 'utf8');

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

function isStackName(value: string): value is StackName {
  return value === 'none' || value === 'ts-pnpm';
}

function inspectTarget(targetDir: string, dirArg: string): TargetInspection {
  try {
    const stat = lstatSync(targetDir);
    if (stat.isSymbolicLink()) {
      return {
        kind: 'reject',
        message: `대상 경로 "${dirArg}" 은 심볼릭 링크이므로 초기화할 수 없다`,
      };
    }
    if (!stat.isDirectory()) {
      return { kind: 'reject', message: `대상 경로 "${dirArg}" 은 디렉터리가 아니다` };
    }
    return { kind: 'ok', exists: true, ancestor: targetDir };
  } catch (error) {
    const code = errorCode(error);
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
    if (code !== 'ENOENT') throw error;
  }

  let current = dirname(targetDir);
  for (;;) {
    try {
      const stat = statSync(current);
      if (!stat.isDirectory()) {
        return {
          kind: 'reject',
          message: `대상 경로 "${dirArg}" 의 상위 경로에 디렉터리가 아닌 항목이 있다`,
        };
      }
      return { kind: 'ok', exists: false, ancestor: current };
    } catch (error) {
      const code = errorCode(error);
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
      if (code !== 'ENOENT') throw error;
      try {
        if (lstatSync(current).isSymbolicLink()) {
          return {
            kind: 'reject',
            message: `대상 경로 "${dirArg}" 의 상위 경로에 깨진 심볼릭 링크가 있다`,
          };
        }
      } catch (lstatError) {
        const lstatCode = errorCode(lstatError);
        if (lstatCode === 'ELOOP') {
          return {
            kind: 'reject',
            message: `대상 경로 "${dirArg}" 의 상위 경로에 순환 심볼릭 링크가 있다`,
          };
        }
        if (lstatCode !== 'ENOENT') throw lstatError;
      }
    }
    const parent = dirname(current);
    if (parent === current) {
      throw new Error(`상위 디렉터리를 찾을 수 없다: ${targetDir}`);
    }
    current = parent;
  }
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

function inspectGitBoundary(
  targetDir: string,
  dirArg: string,
  targetExists: boolean,
  ancestor: string,
  env: Env,
): GitBoundary {
  let output: string;
  try {
    output = runGit(ancestor, ['rev-parse', '--show-toplevel', '--show-prefix'], {
      ...env,
      LC_ALL: 'C',
      LANG: 'C',
      LANGUAGE: 'C',
    });
  } catch (error) {
    if (isNotGitRepositoryError(error)) {
      return { kind: 'ok', alreadyGitRoot: false };
    }
    if (isInsideGitDirError(error)) {
      return {
        kind: 'reject',
        message: `대상 경로 "${dirArg}" 는 git 메타데이터 디렉터리(.git 또는 bare 저장소) 내부이므로 초기화할 수 없다`,
      };
    }
    throw error;
  }

  const [top = '', prefix = ''] = output.split(/\r?\n/);
  if (!targetExists || prefix !== '') {
    return {
      kind: 'reject',
      message: `대상 경로 "${dirArg}" 는 다른 git 저장소(${top})의 하위 디렉터리이므로 초기화할 수 없다`,
    };
  }
  const gitEntries = readdirSync(targetDir).filter((entry) => entry.toLowerCase() === '.git');
  for (const entry of gitEntries) {
    if (lstatSync(join(targetDir, entry)).isSymbolicLink()) {
      return {
        kind: 'reject',
        message: `대상 경로 "${dirArg}" 의 .git 이 심볼릭 링크이므로 초기화할 수 없다`,
      };
    }
  }
  return { kind: 'ok', alreadyGitRoot: true };
}

function buildCodeowners(owner: string, stack: StackName): string {
  const patterns: readonly string[] =
    stack === 'ts-pnpm'
      ? [...CODEOWNERS_PATTERNS, ...TS_PNPM_PROTECTED_PATHS.map((path) => `/${path}`)]
      : CODEOWNERS_PATTERNS;
  return `${patterns.map((pattern) => `${pattern} ${owner}`).join('\n')}\n`;
}

function appendGitignoreBlock(existing: Buffer, block: Buffer): Buffer {
  if (existing.length === 0) return block;
  const separator =
    existing[existing.length - 1] === 0x0a
      ? Buffer.from('\n', 'utf8')
      : Buffer.from('\n\n', 'utf8');
  return Buffer.concat([existing, separator, block]);
}

function planGitignore(targetDir: string, targetExists: boolean, stack: StackName): GitignorePlan {
  const blockBytes = Buffer.from(gitignoreBlock(stack), 'utf8');
  if (!targetExists) {
    return { kind: 'ok', content: blockBytes };
  }
  const matches = readdirSync(targetDir).filter((entry) => entry.toLowerCase() === GITIGNORE_PATH);
  if (matches.length === 0) {
    return { kind: 'ok', content: blockBytes };
  }
  if (matches.some((entry) => entry !== GITIGNORE_PATH)) {
    return { kind: 'conflict' };
  }
  const fullPath = join(targetDir, GITIGNORE_PATH);
  const stat = lstatSync(fullPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    return { kind: 'conflict' };
  }
  const existing = readFileSync(fullPath);
  if (
    existing.includes(GITIGNORE_START_MARKER_BYTES) ||
    existing.includes(GITIGNORE_END_MARKER_BYTES)
  ) {
    return { kind: 'conflict' };
  }
  return { kind: 'ok', content: appendGitignoreBlock(existing, blockBytes) };
}

function nextStepsMessage(targetDir: string, stack: StackName): string {
  const steps =
    stack === 'ts-pnpm'
      ? [
          '1. 의존성 설치: pnpm install',
          '2. 설치 상태 확인: node tooling/doc-harness/dh.mjs doctor',
          '3. 전체 검사 실행: node tooling/doc-harness/dh.mjs check',
          '4. git 훅 설치: lefthook install',
          '5. 초기 커밋 생성: git add -A && git commit -m "chore: initialize doc-harness"',
          '6. 첫 정책 영역 추가: node tooling/doc-harness/dh.mjs domain add <CODE> <folder> --name <이름>',
        ]
      : [
          '1. 설치 상태 확인: node tooling/doc-harness/dh.mjs doctor',
          '2. 전체 검사 실행: node tooling/doc-harness/dh.mjs check',
          '3. git 훅 설치: lefthook install',
          '4. 초기 커밋 생성: git add -A && git commit -m "chore: initialize doc-harness"',
          '5. 첫 정책 영역 추가: node tooling/doc-harness/dh.mjs domain add <CODE> <folder> --name <이름>',
        ];
  return [`doc-harness 를 초기화했다: ${targetDir}`, '', '다음 할 일:', ...steps, ''].join('\n');
}

function runInit(args: readonly string[], io: Io): ExitCodeValue {
  const parsed = parseOptions(args, { valueOptions: ['--stack', '--owner'] });
  if (parsed?.positionals.length !== 1) {
    return usageError(io, USAGE);
  }
  const dirArg = parsed.positionals[0];
  if (dirArg === undefined || dirArg === '') {
    return usageError(io, USAGE);
  }

  const stackRaw = parsed.values['--stack'] ?? 'none';
  if (!isStackName(stackRaw)) {
    return usageError(io, USAGE);
  }

  const owner = parsed.values['--owner'];
  if (owner !== undefined && !OWNER_PATTERN.test(owner)) {
    return reject(
      io,
      `--owner 값 "${owner}" 는 올바른 GitHub 사용자 또는 팀 핸들(@user 또는 @org/team)이 아니다`,
    );
  }

  const targetDir = resolve(io.cwd, dirArg);
  const target = inspectTarget(targetDir, dirArg);
  if (target.kind === 'reject') {
    return reject(io, target.message);
  }

  const gitBoundary = inspectGitBoundary(targetDir, dirArg, target.exists, target.ancestor, io.env);
  if (gitBoundary.kind === 'reject') {
    return reject(io, gitBoundary.message);
  }

  const textFiles: Record<string, string> = {
    ...projectTemplateFiles(),
    ...harnessOwnedFiles(),
    ...allAdapterTextFiles(),
    ...stackTemplateFiles(stackRaw),
    [CONFIG_PATH]: `${JSON.stringify(stackConfig(stackRaw), null, 2)}\n`,
  };
  if (owner !== undefined) {
    textFiles[CODEOWNERS_PATH] = buildCodeowners(owner, stackRaw);
  }

  const plannedPaths = sortPaths([
    ...Object.keys(textFiles),
    ...claudeSkillNames().map(claudeSkillLinkPath),
    MANIFEST_PATH,
    BUNDLE_DEST_PATH,
    ...(gitBoundary.alreadyGitRoot ? [] : ['.git']),
  ]);
  const conflicts: string[] = [];
  if (target.exists) {
    for (const relPath of plannedPaths) {
      if (hasTargetPathConflict(targetDir, [], relPath)) {
        conflicts.push(relPath);
      }
    }
  }

  const gitignorePlan = planGitignore(targetDir, target.exists, stackRaw);
  if (gitignorePlan.kind === 'conflict') {
    conflicts.push(GITIGNORE_PATH);
  }
  if (conflicts.length > 0) {
    const sorted = sortPaths(conflicts);
    return reject(
      io,
      `대상 디렉터리에 이미 있거나 충돌하는 경로가 있다:\n${sorted.map((path) => `- ${path}`).join('\n')}`,
    );
  }
  if (gitignorePlan.kind !== 'ok') {
    return ExitCode.violation;
  }

  const bundleBytes = readFileSync(io.bundlePath);
  const dhSha256 = sha256Hex(bundleBytes);
  textFiles[MANIFEST_PATH] = serializeManifest({
    version,
    sourceCommit,
    stack: stackRaw,
    dhSha256,
  });

  if (!target.exists) {
    mkdirSync(targetDir, { recursive: true });
  }
  if (!gitBoundary.alreadyGitRoot) {
    runGit(targetDir, ['init', '-b', defaultConfig.baseRef], io.env);
  }

  for (const relPath of sortPaths(Object.keys(textFiles))) {
    const content = textFiles[relPath];
    if (content === undefined) continue;
    const fullPath = join(targetDir, relPath);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content, 'utf8');
  }

  installClaudeSkillLinks(targetDir);

  const bundleFullPath = join(targetDir, BUNDLE_DEST_PATH);
  mkdirSync(dirname(bundleFullPath), { recursive: true });
  writeFileSync(bundleFullPath, bundleBytes, { mode: 0o755 });
  chmodSync(bundleFullPath, 0o755);

  writeFileSync(join(targetDir, GITIGNORE_PATH), gitignorePlan.content);

  io.stdout(nextStepsMessage(targetDir, stackRaw));
  return ExitCode.ok;
}

export const initCommand: CommandHandler = (args, io) => Promise.resolve(runInit(args, io));
