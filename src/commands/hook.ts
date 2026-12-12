import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import {
  HOOK_DENY_GUIDANCE,
  dedupeStrings,
  extractAgentTargetPaths,
  formatGuardProtectedResponse,
  isAgentName,
  isHookSubcommand,
  isRecord,
  type AgentName,
  type GuardHookResponse,
  type HookSubcommand,
} from '../adapters/index.ts';
import { CONFIG_PATH, loadConfig } from '../checks/config.ts';
import { checkDocLinks, isDocLinkFile } from '../checks/doc-links/index.ts';
import { globToRegExp } from '../checks/glob.ts';
import { checkLifecycle } from '../checks/lifecycle/index.ts';
import { checkPolicies } from '../checks/policies/index.ts';
import { checkReferenceKeys } from '../checks/policies/reference-rules.ts';
import { extensionOf, findReferences } from '../checks/references.ts';
import { readRegistry } from '../checks/registry.ts';
import { ExitCode, type CommandHandler, type ExitCodeValue, type Io } from '../command.ts';
import { gitTopLevel, runGit, type Env } from '../fs/git.ts';
import { memoryView } from '../fs/memory.ts';
import { diskView } from '../fs/view.ts';
import { formatProblems, type Problem } from '../output.ts';
import { checkCommand } from './check.ts';
import { checkGitHooksWarning } from './doctor.ts';
import { parseOptions } from './input.ts';

const USAGE = 'usage: dh hook <guard|after-edit|stop> --agent <claude|codex|gemini>\n';
const MAX_SYMLINK_HOPS = 64;

class SymlinkResolutionError extends Error {
  readonly rawPath: string;

  constructor(rawPath: string) {
    super(`심볼릭 링크 해석 한도(${String(MAX_SYMLINK_HOPS)})를 초과했다: ${rawPath}`);
    this.name = 'SymlinkResolutionError';
    this.rawPath = rawPath;
  }
}

export const DEFAULT_PROTECTED_PATHS = [
  'tooling/doc-harness/**',
  '.agents/skills/dh-*/**',
  '.claude/**',
  '.codex/**',
  '.gemini/**',
  'AGENTS.md',
  'CLAUDE.md',
  'lefthook.yml',
  '.github/**',
  '.gitattributes',
  'docs/policies/**',
] as const;

export type HookLogResult = 'allow' | 'ask' | 'block' | 'error';

export interface HookDeps {
  readonly checkGitHooksWarning?: (root: string, env: Env) => readonly Problem[];
  readonly platform?: NodeJS.Platform;
}

type FinishFn = (result: HookLogResult, exitCode: ExitCodeValue) => ExitCodeValue;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function appendHookLog(
  io: Io,
  hook: HookSubcommand,
  agent: AgentName,
  result: HookLogResult,
): void {
  const logPath = io.env.DH_HOOK_LOG;
  if (logPath === undefined || logPath.trim() === '') return;
  const line = `${JSON.stringify({ ts: new Date().toISOString(), hook, agent, result })}\n`;
  try {
    mkdirSync(dirname(logPath), { recursive: true });
    appendFileSync(logPath, line, 'utf8');
  } catch (error) {
    io.stderr(`dh: hook ${hook}: 로그 기록 실패 (${errorMessage(error)})\n`);
  }
}

function parseHookPayload(raw: string): Record<string, unknown> | null {
  if (raw.trim() === '') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function toSlash(path: string): string {
  return path.replaceAll('\\', '/');
}

function stripTrailingSlash(path: string): string {
  const stripped = path.replace(/\/+$/, '');
  return stripped === '' ? '/' : stripped;
}

function toRepoRelative(
  absPath: string,
  baseRoot: string,
  normalizeBackslash: boolean,
): string | null {
  const normAbs = stripTrailingSlash(
    normalizeBackslash ? toSlash(resolve(absPath)) : resolve(absPath),
  ).normalize('NFC');
  const normRoot = stripTrailingSlash(
    normalizeBackslash ? toSlash(resolve(baseRoot)) : resolve(baseRoot),
  ).normalize('NFC');
  const absLower = normAbs.toLowerCase();
  const rootLower = normRoot.toLowerCase();
  if (absLower === rootLower) return null;
  const prefix = normRoot === '/' ? '/' : `${normRoot}/`;
  if (!absLower.startsWith(prefix.toLowerCase())) return null;
  return normAbs.slice(prefix.length);
}

function splitRootAndSegments(
  path: string,
  normalizeBackslash: boolean,
): {
  readonly root: string;
  readonly segments: string[];
} {
  const normalized = normalizeBackslash ? toSlash(path) : path;
  if (normalizeBackslash) {
    const driveMatch = /^[A-Za-z]:\//.exec(normalized);
    if (driveMatch !== null) {
      return {
        root: driveMatch[0],
        segments: normalized.slice(3).split('/'),
      };
    }
  }
  if (normalized.startsWith('/')) {
    return {
      root: '/',
      segments: normalized.slice(1).split('/'),
    };
  }
  return {
    root: '',
    segments: normalized.split('/'),
  };
}

function joinRootSegments(root: string, segments: readonly string[]): string {
  if (segments.length === 0) return root === '' ? '.' : root;
  return `${root}${segments.join('/')}`;
}

function resolvePosixPath(
  rawPath: string,
  resolvedBaseDir: string,
  followFinalSymlink: boolean,
  normalizeBackslash: boolean,
): string {
  const rawParts = splitRootAndSegments(rawPath, normalizeBackslash);
  let root: string;
  let resolved: string[];
  let queue: string[];
  if (rawParts.root !== '') {
    root = rawParts.root;
    resolved = [];
    queue = [...rawParts.segments];
  } else {
    const baseParts = splitRootAndSegments(resolvedBaseDir, normalizeBackslash);
    root = baseParts.root;
    resolved = baseParts.segments.filter((segment) => segment !== '' && segment !== '.');
    queue = [...rawParts.segments];
  }

  let hops = 0;

  while (queue.length > 0) {
    const segment = queue.shift();
    if (segment === undefined || segment === '' || segment === '.') continue;
    if (segment === '..') {
      resolved.pop();
      continue;
    }

    const isFinalSegment = queue.length === 0;
    if (!followFinalSymlink && isFinalSegment) {
      resolved.push(segment);
      continue;
    }

    const candidatePath = joinRootSegments(root, [...resolved, segment]);
    let isSymlink = false;
    try {
      isSymlink = lstatSync(candidatePath).isSymbolicLink();
    } catch {
      // Missing path or non-directory ancestor cannot be a symlink.
    }

    if (isSymlink) {
      if (hops >= MAX_SYMLINK_HOPS) {
        throw new SymlinkResolutionError(rawPath);
      }
      let target: string;
      try {
        const rawTarget = readlinkSync(candidatePath);
        target = normalizeBackslash ? toSlash(rawTarget) : rawTarget;
      } catch {
        resolved.push(segment);
        continue;
      }
      hops += 1;
      const targetParts = splitRootAndSegments(target, normalizeBackslash);
      if (targetParts.root !== '') {
        root = targetParts.root;
        resolved.length = 0;
      }
      queue = [...targetParts.segments, ...queue];
      continue;
    }

    resolved.push(segment);
  }

  return joinRootSegments(root, resolved);
}

function resolveRepoContext(
  payload: Record<string, unknown>,
  io: Io,
  platform: NodeJS.Platform,
): { readonly effectiveCwd: string; readonly root: string; readonly realRoot: string } {
  const normalizeBackslash = platform === 'win32';
  const physicalIoCwd = resolvePosixPath(resolve(io.cwd), '/', true, normalizeBackslash);
  const rawCwd = payload.cwd;
  const effectiveCwd =
    typeof rawCwd === 'string' && rawCwd.trim() !== ''
      ? resolvePosixPath(rawCwd, physicalIoCwd, true, normalizeBackslash)
      : physicalIoCwd;
  const root = gitTopLevel(effectiveCwd, io.env);
  const realRoot = realpathSync.native(root);
  return { effectiveCwd, root, realRoot };
}

function expandHomeVariants(
  rawPath: string,
  homeDir: string | undefined,
  normalizeBackslash: boolean,
): readonly string[] {
  if (homeDir === undefined || homeDir.trim() === '') return [rawPath];
  const normalizedHome = stripTrailingSlash(normalizeBackslash ? toSlash(homeDir) : homeDir);
  if (rawPath === '~') return [rawPath, normalizedHome];
  if (rawPath.startsWith('~/')) {
    return [rawPath, `${normalizedHome}/${rawPath.slice(2)}`];
  }
  return [rawPath];
}

interface CandidateResolution {
  readonly candidates: readonly string[];
  readonly symlinkError: boolean;
}

function collectRepoRelativeCandidates(
  inputPath: string,
  realCwd: string,
  resolvedRoot: string,
  realRoot: string,
  homeDir: string | undefined,
  normalizeBackslash: boolean,
): CandidateResolution {
  const candidates: string[] = [];
  let symlinkError = false;

  for (const variant of expandHomeVariants(inputPath, homeDir, normalizeBackslash)) {
    const logicalAbs = resolve(realCwd, variant);

    const logicalFromRoot = toRepoRelative(logicalAbs, resolvedRoot, normalizeBackslash);
    if (logicalFromRoot !== null) candidates.push(logicalFromRoot);

    const logicalFromRealRoot = toRepoRelative(logicalAbs, realRoot, normalizeBackslash);
    if (logicalFromRealRoot !== null) candidates.push(logicalFromRealRoot);

    try {
      const noFollowAbs = resolvePosixPath(variant, realCwd, false, normalizeBackslash);
      const noFollowFromRealRoot = toRepoRelative(noFollowAbs, realRoot, normalizeBackslash);
      if (noFollowFromRealRoot !== null) candidates.push(noFollowFromRealRoot);
    } catch (error) {
      if (error instanceof SymlinkResolutionError) {
        symlinkError = true;
      } else {
        throw error;
      }
    }

    try {
      const posixAbs = resolvePosixPath(variant, realCwd, true, normalizeBackslash);
      const posixFromRealRoot = toRepoRelative(posixAbs, realRoot, normalizeBackslash);
      if (posixFromRealRoot !== null) candidates.push(posixFromRealRoot);

      const posixFromRoot = toRepoRelative(posixAbs, resolvedRoot, normalizeBackslash);
      if (posixFromRoot !== null) candidates.push(posixFromRoot);
    } catch (error) {
      if (error instanceof SymlinkResolutionError) {
        symlinkError = true;
      } else {
        throw error;
      }
    }
  }

  return { candidates, symlinkError };
}

function resolveRepoRelativeCandidates(
  rawPath: string,
  realCwd: string,
  resolvedRoot: string,
  realRoot: string,
  platform: NodeJS.Platform,
  homeDir?: string,
): CandidateResolution {
  if (platform === 'win32') {
    const resolved = collectRepoRelativeCandidates(
      toSlash(rawPath),
      realCwd,
      resolvedRoot,
      realRoot,
      homeDir,
      true,
    );
    return {
      candidates: dedupeStrings(resolved.candidates),
      symlinkError: resolved.symlinkError,
    };
  }

  const primary = collectRepoRelativeCandidates(
    rawPath,
    realCwd,
    resolvedRoot,
    realRoot,
    homeDir,
    false,
  );
  const candidates = [...primary.candidates];
  let symlinkError = primary.symlinkError;
  if (rawPath.includes('\\')) {
    const aux = collectRepoRelativeCandidates(
      toSlash(rawPath),
      realCwd,
      resolvedRoot,
      realRoot,
      homeDir,
      true,
    );
    candidates.push(...aux.candidates);
    symlinkError = symlinkError || aux.symlinkError;
  }
  return { candidates: dedupeStrings(candidates), symlinkError };
}

function loadAdditionalProtectedPaths(root: string): readonly string[] {
  const configFullPath = join(root, CONFIG_PATH);
  try {
    const stat = lstatSync(configFullPath);
    if (!stat.isFile()) return [];
    const raw = readFileSync(configFullPath, 'utf8');
    const loaded = loadConfig(memoryView({ [CONFIG_PATH]: raw }));
    return loaded.config?.protectedPaths ?? [];
  } catch {
    return [];
  }
}

function normalizeProtectedPattern(rawPattern: string): string | null {
  let pattern = toSlash(rawPattern)
    .trim()
    .normalize('NFC')
    .replace(/\/{2,}/g, '/');
  while (pattern.includes('/./')) {
    pattern = pattern.replaceAll('/./', '/');
  }
  pattern = pattern.replace(/^(?:\/+|\.\/)+/, '');
  if (pattern === '' || pattern === '.') return null;
  if (pattern.endsWith('/')) {
    const stripped = pattern.replace(/\/+$/, '');
    if (stripped === '' || stripped === '.') return null;
    pattern = `${stripped}/**`;
  }
  return pattern;
}

function compileProtectedPatterns(patterns: readonly string[]): readonly RegExp[] {
  const compiled: RegExp[] = [];
  for (const rawPattern of patterns) {
    const pattern = normalizeProtectedPattern(rawPattern);
    if (pattern === null) continue;
    compiled.push(new RegExp(globToRegExp(pattern).source, 'i'));
    if (pattern.endsWith('/**')) {
      const dirPrefix = pattern.slice(0, -3);
      if (dirPrefix !== '') {
        compiled.push(new RegExp(globToRegExp(dirPrefix).source, 'i'));
      }
    }
  }
  return compiled;
}

function isPolicyOrChangePath(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  if (lower === 'docs/policies/registry.json') return true;
  if (lower.startsWith('docs/policies/') && !lower.startsWith('docs/policies/_template/')) {
    return true;
  }
  if (lower.startsWith('docs/draft-policies/')) return true;
  if (lower.startsWith('docs/changes/') && !lower.startsWith('docs/changes/archive/')) {
    return true;
  }
  return false;
}

function dedupeProblems(problems: readonly Problem[]): Problem[] {
  const seen = new Set<string>();
  const result: Problem[] = [];
  for (const problem of problems) {
    const key = `${problem.file}\0${String(problem.line)}\0${problem.rule}\0${problem.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(problem);
  }
  return result;
}

function formatGuardSymlinkBlock(
  agent: AgentName,
  unresolvedPaths: readonly string[],
): GuardHookResponse {
  const reason = `심볼릭 링크 해석 한도(${String(MAX_SYMLINK_HOPS)}) 초과 또는 순환 링크로 보호 경로 여부를 판별할 수 없다 (${unresolvedPaths.join(', ')})`;
  if (agent === 'claude') {
    const output = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: `${reason}. 사용자 확인이 필요하다`,
      },
    };
    return {
      exitCode: 0,
      stdout: `${JSON.stringify(output)}\n`,
      stderr: '',
    };
  }
  return {
    exitCode: 2,
    stdout: '',
    stderr: `${reason}. ${HOOK_DENY_GUIDANCE}.\n`,
  };
}

function formatGuardBlockedResponse(
  agent: AgentName,
  matchedProtected: readonly string[],
  unresolvedSymlinks: readonly string[],
): GuardHookResponse {
  if (unresolvedSymlinks.length === 0) {
    return formatGuardProtectedResponse(agent, matchedProtected);
  }
  if (matchedProtected.length === 0) {
    return formatGuardSymlinkBlock(agent, unresolvedSymlinks);
  }
  if (agent === 'claude') {
    const output = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: `보호 경로 편집: 사용자 확인이 필요하다 (${matchedProtected.join(', ')}); 심볼릭 링크 해석 한도(${String(MAX_SYMLINK_HOPS)}) 초과 또는 순환 링크 (${unresolvedSymlinks.join(', ')})`,
      },
    };
    return {
      exitCode: 0,
      stdout: `${JSON.stringify(output)}\n`,
      stderr: '',
    };
  }
  const protectedResponse = formatGuardProtectedResponse(agent, matchedProtected);
  const symlinkResponse = formatGuardSymlinkBlock(agent, unresolvedSymlinks);
  return {
    exitCode: 2,
    stdout: '',
    stderr: `${protectedResponse.stderr}${symlinkResponse.stderr}`,
  };
}

function emitGuardResponse(io: Io, response: GuardHookResponse, finish: FinishFn): ExitCodeValue {
  if (response.stdout !== '') io.stdout(response.stdout);
  if (response.stderr !== '') io.stderr(response.stderr);
  return finish(response.exitCode === 0 ? 'ask' : 'block', response.exitCode);
}

function runGuard(
  agent: AgentName,
  payload: Record<string, unknown>,
  io: Io,
  platform: NodeJS.Platform,
  finish: FinishFn,
): ExitCodeValue {
  if (io.env.DH_ALLOW_PROTECTED === '1') {
    return finish('allow', ExitCode.ok);
  }
  const targetPaths = extractAgentTargetPaths(agent, payload);
  if (targetPaths.length === 0) {
    io.stderr('dh: hook guard: 입력에 편집 대상 경로가 없어 통과한다\n');
    return finish('allow', ExitCode.ok);
  }
  let ctx: { readonly effectiveCwd: string; readonly root: string; readonly realRoot: string };
  try {
    ctx = resolveRepoContext(payload, io, platform);
  } catch (error) {
    if (error instanceof SymlinkResolutionError) {
      return emitGuardResponse(io, formatGuardSymlinkBlock(agent, [error.rawPath]), finish);
    }
    throw error;
  }
  const { effectiveCwd, root, realRoot } = ctx;
  const patterns = compileProtectedPatterns([
    ...DEFAULT_PROTECTED_PATHS,
    ...loadAdditionalProtectedPaths(root),
  ]);
  const matchedProtected: string[] = [];
  const unresolvedSymlinks: string[] = [];
  for (const rawPath of targetPaths) {
    const { candidates, symlinkError } = resolveRepoRelativeCandidates(
      rawPath,
      effectiveCwd,
      root,
      realRoot,
      platform,
      io.env.HOME,
    );
    if (symlinkError) {
      unresolvedSymlinks.push(rawPath);
    }
    for (const candidate of candidates) {
      if (patterns.some((pattern) => pattern.test(candidate))) {
        matchedProtected.push(candidate);
      }
    }
  }
  const uniqueMatched = dedupeStrings(matchedProtected);
  const uniqueUnresolved = dedupeStrings(unresolvedSymlinks);
  if (uniqueMatched.length > 0 || uniqueUnresolved.length > 0) {
    return emitGuardResponse(
      io,
      formatGuardBlockedResponse(agent, uniqueMatched, uniqueUnresolved),
      finish,
    );
  }
  return finish('allow', ExitCode.ok);
}

function runAfterEdit(
  agent: AgentName,
  payload: Record<string, unknown>,
  io: Io,
  platform: NodeJS.Platform,
  finish: FinishFn,
): ExitCodeValue {
  const targetPaths = extractAgentTargetPaths(agent, payload);
  if (targetPaths.length === 0) {
    io.stderr('dh: hook after-edit: 입력에 편집 대상 경로가 없어 통과한다\n');
    return finish('allow', ExitCode.ok);
  }
  const { effectiveCwd, root, realRoot } = resolveRepoContext(payload, io, platform);
  const files = diskView(root, io.env);
  const lowerToTracked = new Map<string, string>();
  for (const trackedPath of files.paths()) {
    const lower = trackedPath.normalize('NFC').toLowerCase();
    if (!lowerToTracked.has(lower)) {
      lowerToTracked.set(lower, trackedPath);
    }
  }

  const editedMdFiles = new Set<string>();
  let needsPolicyOrChangeCheck = false;
  for (const rawPath of targetPaths) {
    const { candidates, symlinkError } = resolveRepoRelativeCandidates(
      rawPath,
      effectiveCwd,
      root,
      realRoot,
      platform,
      io.env.HOME,
    );
    if (symlinkError) {
      io.stderr(
        `dh: hook after-edit: 심볼릭 링크 해석 한도(${String(MAX_SYMLINK_HOPS)}) 초과 또는 순환 링크를 건너뛴다: ${rawPath}\n`,
      );
    }
    for (const candidate of candidates) {
      const tracked = files.exists(candidate)
        ? candidate
        : lowerToTracked.get(candidate.normalize('NFC').toLowerCase());
      if (tracked !== undefined) {
        if (extensionOf(tracked) === 'md' && isDocLinkFile(tracked)) {
          editedMdFiles.add(tracked);
        }
        if (isPolicyOrChangePath(tracked)) {
          needsPolicyOrChangeCheck = true;
        }
      }
      if (isPolicyOrChangePath(candidate)) {
        needsPolicyOrChangeCheck = true;
      }
    }
  }

  const problems: Problem[] = [];
  if (editedMdFiles.size > 0) {
    problems.push(...checkDocLinks(files, editedMdFiles));
  }
  if (needsPolicyOrChangeCheck) {
    const config = loadConfig(files);
    const registry = readRegistry(files);
    if (!registry.ok) {
      problems.push(registry.problem);
    } else {
      problems.push(...checkPolicies(registry.registry, files));
    }
    const readable = registry.ok ? registry.registry : null;
    const references = config.config === null ? null : findReferences(files, config.config);
    if (references !== null) {
      problems.push(...checkReferenceKeys(references, readable));
    }
    problems.push(
      ...checkLifecycle(
        { files, baseRegistry: { kind: 'none' }, gate: false, config },
        readable,
        references,
      ),
    );
  }

  const formatted = formatProblems(dedupeProblems(problems));
  if (formatted !== '') {
    io.stderr(formatted);
    return finish('block', ExitCode.internal);
  }
  return finish('allow', ExitCode.ok);
}

async function runStop(
  payload: Record<string, unknown>,
  io: Io,
  deps: HookDeps,
  platform: NodeJS.Platform,
  finish: FinishFn,
): Promise<ExitCodeValue> {
  if (payload.stop_hook_active === true) {
    return finish('allow', ExitCode.ok);
  }
  const { root } = resolveRepoContext(payload, io, platform);
  const status = runGit(root, ['status', '--porcelain'], io.env).trim();
  if (status === '') {
    return finish('allow', ExitCode.ok);
  }
  let checkStderr = '';
  const checkCode = await checkCommand(['--fast'], {
    ...io,
    cwd: root,
    stdout: () => undefined,
    stderr: (chunk) => {
      checkStderr += chunk;
    },
  });
  const checkHooks = deps.checkGitHooksWarning ?? checkGitHooksWarning;
  const gitHooksText = formatProblems(checkHooks(root, io.env));
  if (checkCode !== ExitCode.ok) {
    const output = `${checkStderr}${gitHooksText}`;
    if (output !== '') io.stderr(output);
    return finish('block', ExitCode.internal);
  }
  if (gitHooksText !== '') {
    io.stderr(gitHooksText);
  }
  return finish('allow', ExitCode.ok);
}

export async function executeHook(
  args: readonly string[],
  io: Io,
  deps: HookDeps = {},
): Promise<ExitCodeValue> {
  const parsed = parseOptions(args, { valueOptions: ['--agent'] });
  const subcommand = parsed?.positionals.length === 1 ? parsed.positionals[0] : undefined;
  const rawAgent = parsed?.values['--agent'];
  if (
    parsed === null ||
    subcommand === undefined ||
    !isHookSubcommand(subcommand) ||
    rawAgent === undefined ||
    !isAgentName(rawAgent)
  ) {
    io.stderr(USAGE);
    return ExitCode.violation;
  }

  const finish: FinishFn = (result, exitCode) => {
    if (result === 'allow' && exitCode === ExitCode.ok && rawAgent === 'gemini') {
      io.stdout('{}\n');
    }
    appendHookLog(io, subcommand, rawAgent, result);
    return exitCode;
  };

  try {
    const rawStdin = io.stdin !== undefined ? io.stdin() : '';
    const payload = parseHookPayload(rawStdin);
    if (payload === null) {
      io.stderr(`dh: hook ${subcommand}: stdin JSON 을 읽지 못해 통과한다\n`);
      return finish('allow', ExitCode.ok);
    }
    const platform = deps.platform ?? process.platform;
    switch (subcommand) {
      case 'guard':
        return runGuard(rawAgent, payload, io, platform, finish);
      case 'after-edit':
        return runAfterEdit(rawAgent, payload, io, platform, finish);
      case 'stop':
        return await runStop(payload, io, deps, platform, finish);
    }
  } catch (error) {
    io.stderr(`dh: hook ${subcommand}: ${errorMessage(error)}\n`);
    return finish('error', ExitCode.violation);
  }
}

export const hookCommand: CommandHandler = (args, io) => executeHook(args, io);
