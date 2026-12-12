import { isDocLinkFile, resolveLink } from '../checks/doc-links/index.ts';
import { runChecks } from '../checks/index.ts';
import type { BaseRegistryInput } from '../checks/input.ts';
import { CHANGES_ROOT, checkChangeDecisionsFile } from '../checks/lifecycle/change-folder.ts';
import { rulesHash } from '../checks/lifecycle/rules-hash.ts';
import { linksOf, metaBlock, readMarkdown } from '../checks/markdown.ts';
import { isNone } from '../checks/policies/docs.ts';
import { DRAFT_ROOT, POLICY_ROOT, companionPath, policyFiles } from '../checks/policies/paths.ts';
import { fileClassifier, findReferences } from '../checks/references.ts';
import { REGISTRY_PATH, type PolicyEntry } from '../checks/registry.ts';
import { ExitCode, type ExitCodeValue, type Io } from '../command.ts';
import { findBaseRegistry } from '../fs/base-registry.ts';
import {
  commitOverlay,
  hasTargetPathConflict,
  isBinaryOrNonUtf8File,
  type CommitFsOps,
} from '../fs/commit.ts';
import { overlay } from '../fs/overlay.ts';
import { formatProblem, formatProblems } from '../output.ts';
import { parseOptions, todayDate } from './input.ts';
import {
  compareCodeUnit,
  loadOpenChange,
  loadReadableRegistry,
  loadUsableConfig,
  reject,
  toChangeJsonData,
  toRegistryData,
  usageError,
} from './lifecycle-common.ts';
import {
  replaceReferencesInText,
  rewriteRelativeLinks,
  updatePolicyBodyMeta,
} from './markdown-edit.ts';
import { openProject } from './project.ts';
import { serializeChangeJson, serializeRegistry, type MutableRegistryData } from './serialize.ts';

const CLOSE_USAGE = 'usage: dh change close <id> [--dry-run]\n';
const DRAFT_PREFIX = `${DRAFT_ROOT}/`;
const EXTERNAL_SCHEME = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

export interface ChangeCloseOptions {
  readonly now?: Date;
  readonly fs?: Partial<CommitFsOps>;
}

interface ReplacedFile {
  readonly file: string;
  readonly count: number;
}

function decodeUri(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function updateRulesHashIfChanged(
  registry: MutableRegistryData,
  filePath: string,
  before: string,
  after: string,
  rehashedKeys: Set<string>,
): void {
  for (const [i, policy] of registry.policies.entries()) {
    if (policy.status === '초안' || policy.path !== filePath) {
      continue;
    }
    const beforeHash = rulesHash(before);
    const afterHash = rulesHash(after);
    if (beforeHash !== afterHash && policy.rulesHash === beforeHash) {
      registry.policies[i] = { ...policy, rulesHash: afterHash };
      rehashedKeys.add(policy.key);
    }
  }
}

function formatSection(header: string, items: readonly string[]): readonly string[] {
  return [header, ...(items.length === 0 ? ['  없음'] : items.map((item) => `  ${item}`))];
}

function formatSummary(
  id: string,
  dryRun: boolean,
  enforced: readonly string[],
  retired: readonly string[],
  replaced: readonly ReplacedFile[],
  rehashed: readonly string[],
): string {
  const replacedLines = [...replaced]
    .sort((a, b) => compareCodeUnit(a.file, b.file))
    .map((item) => `${item.file} (${String(item.count)})`);
  const lines = [
    dryRun ? `dry-run: ${id}` : `closed: ${id}`,
    ...formatSection('enforced:', enforced),
    ...formatSection('retired:', retired),
    ...formatSection('replaced:', replacedLines),
    ...formatSection('rehashed:', rehashed),
  ];
  return `${lines.join('\n')}\n`;
}

export function changeClose(
  args: readonly string[],
  io: Io,
  options?: ChangeCloseOptions,
): ExitCodeValue {
  const parsed = parseOptions(args, { flagOptions: ['--dry-run'] });
  const [id] = parsed?.positionals ?? [];
  if (parsed?.positionals.length !== 1 || id === undefined) {
    return usageError(io, CLOSE_USAGE);
  }
  const dryRun = parsed.flags.has('--dry-run');

  const { root, files } = openProject(io);
  const registry = loadReadableRegistry(files, io);
  if (registry === null) return ExitCode.violation;
  const loadedConfig = loadUsableConfig(files, io);
  const config = loadedConfig?.config ?? null;
  if (loadedConfig === null || config === null) return ExitCode.violation;

  const changeDir = `${CHANGES_ROOT}/${id}`;
  const changePrefix = `${changeDir}/`;
  const archiveDir = `${CHANGES_ROOT}/archive/${id}`;
  const archivePrefix = `${archiveDir}/`;

  if (id !== '') {
    const archivePrefixLower = archivePrefix.toLowerCase();
    if (files.paths().some((path) => path.toLowerCase().startsWith(archivePrefixLower))) {
      return reject(io, `변경 "${id}" 는 이미 보관되어 있다 (${archiveDir})`);
    }
    if (hasTargetPathConflict(root, files.paths(), archiveDir)) {
      return reject(io, `보관 대상 경로가 충돌한다: ${archiveDir}`);
    }
  }

  const loadedChange = loadOpenChange(files, id, io);
  if (loadedChange === null) return ExitCode.violation;
  const { folder, change } = loadedChange;

  const openQuestionDrafts = registry.policies
    .filter((policy) => policy.change === id && policy.status === '초안')
    .sort((a, b) => compareCodeUnit(a.key, b.key))
    .filter((policy) => {
      const questionsPath = companionPath(policy.path, 'questions');
      if (!files.exists(questionsPath)) return true;
      return !isNone(metaBlock(readMarkdown(files.read(questionsPath))).body);
    })
    .map((policy) => policy.key);
  if (openQuestionDrafts.length > 0) {
    return reject(
      io,
      `초안 정책에 미결 질문이 남아 있어 변경을 닫을 수 없다(${openQuestionDrafts.join(', ')}). 버릴 것이면 dh policy drop 을 쓰라`,
    );
  }

  const docErrors: string[] = [];
  for (const name of ['proposal.md', 'tasks.md'] as const) {
    const filePath = `${changePrefix}${name}`;
    if (!files.exists(filePath)) {
      docErrors.push(`${filePath} 가 없다`);
      continue;
    }
    for (const line of readMarkdown(files.read(filePath))) {
      if (line.code === undefined && line.text.includes('{{')) {
        docErrors.push(`${filePath}:${String(line.number)} 자리표시자 "{{" 가 남아 있다`);
      }
    }
  }
  const changeDecisionsPath = `${changePrefix}decisions.md`;
  if (!files.exists(changeDecisionsPath)) {
    docErrors.push(`${changeDecisionsPath} 가 없다`);
  } else {
    for (const problem of checkChangeDecisionsFile(
      changeDecisionsPath,
      files.read(changeDecisionsPath),
    )) {
      docErrors.push(formatProblem(problem));
    }
  }
  if (docErrors.length > 0) {
    return reject(io, docErrors.join('\n'));
  }

  const retireErrors: string[] = [];
  const retireTargets: { readonly policy: PolicyEntry; readonly supersededBy: string | null }[] =
    [];
  const seenRetires = new Set<string>();
  for (const item of change.retires) {
    if (seenRetires.has(item.key)) {
      retireErrors.push(`retires 에 "${item.key}" 가 중복되어 있다`);
      continue;
    }
    seenRetires.add(item.key);
    const target = registry.policies.find((policy) => policy.key === item.key);
    if (target === undefined) {
      retireErrors.push(`retires 의 정책 "${item.key}" 이 registry 에 없다`);
    } else if (target.status !== '시행') {
      retireErrors.push(
        `retires 의 정책 "${item.key}" 은 시행 정책이 아니다 (현재 상태: ${target.status})`,
      );
    } else {
      retireTargets.push({ policy: target, supersededBy: item.supersededBy });
    }
  }
  if (retireErrors.length > 0) {
    return reject(io, retireErrors.join('\n'));
  }

  const ov = overlay(files);
  const today = todayDate(options?.now);
  const mutableReg = toRegistryData(registry);

  const classify = fileClassifier(config);
  const refsBefore = findReferences(ov, config);
  const hasCodeRef = new Set<string>();
  const hasTestRef = new Set<string>();
  for (const ref of refsBefore) {
    if (classify.isCode(ref.file)) hasCodeRef.add(ref.value);
    if (classify.isTest(ref.file)) hasTestRef.add(ref.value);
  }

  const ownedPolicies = registry.policies.filter((policy) => policy.change === id);
  const toPromote: PolicyEntry[] = [];
  const toRetireDrafts: PolicyEntry[] = [];
  for (const policy of ownedPolicies) {
    if (policy.status === '승인' && hasCodeRef.has(policy.key) && hasTestRef.has(policy.key)) {
      toPromote.push(policy);
    } else {
      toRetireDrafts.push(policy);
    }
  }

  const invalidSourceErrors: string[] = [];
  for (const policy of toPromote) {
    if (!policy.path.startsWith(DRAFT_PREFIX)) {
      invalidSourceErrors.push(
        `승격 대상 정책 "${policy.key}" 의 경로가 ${DRAFT_PREFIX} 아래가 아니다 (${policy.path})`,
      );
      continue;
    }
    for (const filePath of policyFiles(policy.path)) {
      if (!ov.exists(filePath)) {
        invalidSourceErrors.push(`승격 대상 정책 "${policy.key}" 의 파일이 없다 (${filePath})`);
      }
    }
  }
  if (invalidSourceErrors.length > 0) {
    return reject(io, invalidSourceErrors.join('\n'));
  }

  const existingPaths = ov.paths();
  const conflictPaths = new Set<string>();
  const seenTargetsLower = new Set<string>();
  for (const policy of toPromote) {
    const targetBody = `${POLICY_ROOT}/${policy.path.slice(DRAFT_PREFIX.length)}`;
    const targetBodyLower = targetBody.toLowerCase();
    const targetFiles = policyFiles(targetBody);
    for (const targetPath of targetFiles) {
      const targetLower = targetPath.toLowerCase();
      if (
        seenTargetsLower.has(targetLower) ||
        hasTargetPathConflict(root, existingPaths, targetPath)
      ) {
        conflictPaths.add(targetPath);
      }
      seenTargetsLower.add(targetLower);
    }
    if (
      registry.policies.some(
        (other) => other.key !== policy.key && other.path.toLowerCase() === targetBodyLower,
      )
    ) {
      conflictPaths.add(targetBody);
    }
  }
  if (conflictPaths.size > 0) {
    const sorted = [...conflictPaths].sort(compareCodeUnit);
    const lines = [
      '승격 대상 경로가 충돌한다:',
      ...sorted.map((path) => `  ${path}`),
      '해소 방법은 dh policy rekey 가 아니라 초안 정책 3파일 이름과 registry.json 의 path 를 바꾸는 것이다',
    ];
    return reject(io, lines.join('\n'));
  }

  const movedFiles = new Map<string, string>();
  const newToOld = new Map<string, string>();
  for (const policy of toPromote) {
    const targetBody = `${POLICY_ROOT}/${policy.path.slice(DRAFT_PREFIX.length)}`;
    const updatedBody = updatePolicyBodyMeta(ov.read(policy.path), {
      status: '시행',
      effectiveDate: today,
    });
    const pairs: readonly (readonly [string, string])[] = [
      [policy.path, targetBody],
      [companionPath(policy.path, 'questions'), companionPath(targetBody, 'questions')],
      [companionPath(policy.path, 'decisions'), companionPath(targetBody, 'decisions')],
    ];
    for (const [oldPath, newPath] of pairs) {
      ov.move(oldPath, newPath);
      movedFiles.set(oldPath, newPath);
      newToOld.set(newPath, oldPath);
    }
    ov.write(targetBody, updatedBody);
    mutableReg.policies = mutableReg.policies.map((item) =>
      item.key === policy.key
        ? {
            key: item.key,
            title: item.title,
            status: '시행',
            path: targetBody,
            ...(item.rulesHash === undefined ? {} : { rulesHash: item.rulesHash }),
          }
        : item,
    );
  }

  const deletedFiles = new Set<string>();
  const retiredWithoutSuccessor = new Set<string>();
  for (const policy of toRetireDrafts) {
    for (const filePath of policyFiles(policy.path)) {
      if (ov.exists(filePath)) {
        ov.remove(filePath);
        deletedFiles.add(filePath);
      }
    }
    mutableReg.policies = mutableReg.policies.filter((item) => item.key !== policy.key);
    mutableReg.retired.push({
      key: policy.key,
      title: policy.title,
      was: policy.status,
      date: today,
      change: id,
      supersededBy: null,
    });
    retiredWithoutSuccessor.add(policy.key);
  }

  const replacements = new Map<string, string>();
  for (const { policy, supersededBy } of retireTargets) {
    for (const filePath of policyFiles(policy.path)) {
      if (ov.exists(filePath)) {
        ov.remove(filePath);
        deletedFiles.add(filePath);
      }
    }
    mutableReg.policies = mutableReg.policies.filter((entry) => entry.key !== policy.key);
    mutableReg.retired.push({
      key: policy.key,
      title: policy.title,
      was: '시행',
      date: today,
      change: id,
      supersededBy,
    });
    if (supersededBy !== null) {
      replacements.set(policy.key, supersededBy);
    } else {
      retiredWithoutSuccessor.add(policy.key);
    }
  }

  const replacedFiles: ReplacedFile[] = [];
  const rehashedKeys = new Set<string>();
  if (replacements.size > 0) {
    for (const filePath of ov.paths()) {
      if (!classify.isReference(filePath) || filePath.startsWith(changePrefix)) continue;
      const diskSourcePath = newToOld.get(filePath) ?? filePath;
      if (isBinaryOrNonUtf8File(root, diskSourcePath)) continue;
      const before = ov.read(filePath);
      const result = replaceReferencesInText(filePath, before, replacements);
      if (result.count > 0) {
        ov.write(filePath, result.content);
        replacedFiles.push({ file: filePath, count: result.count });
        updateRulesHashIfChanged(mutableReg, filePath, before, result.content, rehashedKeys);
      }
    }
  }

  for (const filePath of ov.paths()) {
    if (filePath.startsWith(changePrefix)) {
      movedFiles.set(filePath, `${archivePrefix}${filePath.slice(changePrefix.length)}`);
    }
  }

  const resolveMovedTarget = (resolvedOld: string): string => {
    const mapped = movedFiles.get(resolvedOld);
    if (mapped !== undefined) return mapped;
    if (resolvedOld === changeDir) return archiveDir;
    if (resolvedOld.startsWith(changePrefix)) {
      return `${archivePrefix}${resolvedOld.slice(changePrefix.length)}`;
    }
    return resolvedOld;
  };

  for (const curPath of ov.paths().filter(isDocLinkFile)) {
    const docOldPath = newToOld.get(curPath) ?? curPath;
    if (isBinaryOrNonUtf8File(root, docOldPath)) continue;
    const docNewPath = curPath.startsWith(changePrefix)
      ? (movedFiles.get(curPath) ?? curPath)
      : curPath;
    const before = ov.read(curPath);
    const rewritten = rewriteRelativeLinks(before, docOldPath, docNewPath, resolveMovedTarget);
    if (rewritten.count > 0) {
      ov.write(curPath, rewritten.content);
      updateRulesHashIfChanged(mutableReg, curPath, before, rewritten.content, rehashedKeys);
    }
  }

  const enforcedKeys = toPromote.map((policy) => policy.key).sort(compareCodeUnit);
  const retiredKeys = [
    ...new Set([
      ...change.dropped.map((item) => item.key),
      ...toRetireDrafts.map((policy) => policy.key),
      ...change.retires.map((item) => item.key),
    ]),
  ].sort(compareCodeUnit);

  const changeData = toChangeJsonData(change);
  ov.write(
    folder.jsonPath,
    serializeChangeJson({
      ...changeData,
      result: {
        closedAt: today,
        enforced: enforcedKeys,
        retired: retiredKeys,
      },
    }),
  );

  const changeFiles = ov.paths().filter((path) => path.startsWith(changePrefix));
  for (const filePath of changeFiles) {
    ov.move(filePath, `${archivePrefix}${filePath.slice(changePrefix.length)}`);
  }

  ov.write(REGISTRY_PATH, serializeRegistry(mutableReg));

  const postErrors: string[] = [];
  for (const item of change.retires) {
    if (item.supersededBy === null) continue;
    const successorEnforced = mutableReg.policies.some(
      (policy) => policy.key === item.supersededBy && policy.status === '시행',
    );
    if (!successorEnforced) {
      postErrors.push(
        `retires 의 "${item.key}" 를 대체하는 "${item.supersededBy}" 가 시행 상태가 되지 못했다`,
      );
    }
  }

  if (retiredWithoutSuccessor.size > 0) {
    for (const ref of findReferences(ov, config)) {
      if (retiredWithoutSuccessor.has(ref.value)) {
        postErrors.push(
          `${ref.file}:${String(ref.line)} 대체 키 없는 은퇴 정책 policy:${ref.value} 참조가 남아 있다`,
        );
      }
    }
  }

  if (deletedFiles.size > 0) {
    for (const file of ov.paths().filter(isDocLinkFile)) {
      for (const { line, target } of linksOf(readMarkdown(ov.read(file)))) {
        if (EXTERNAL_SCHEME.test(target)) continue;
        const hash = target.indexOf('#');
        const beforeHash = hash === -1 ? target : target.slice(0, hash);
        const query = beforeHash.indexOf('?');
        const pathPart = query === -1 ? beforeHash : beforeHash.slice(0, query);
        if (pathPart === '') continue;
        const resolved = resolveLink(file, decodeUri(pathPart));
        if (resolved !== undefined && deletedFiles.has(resolved)) {
          postErrors.push(`${file}:${String(line)} 삭제되는 파일로의 링크가 남아 있다: ${target}`);
        }
      }
    }
  }

  if (postErrors.length > 0) {
    return reject(io, postErrors.join('\n'));
  }

  const baseResult = findBaseRegistry({ root, baseRef: config.baseRef, env: io.env });
  const baseRegistry: BaseRegistryInput =
    baseResult.kind === 'skip' ? { kind: 'none' } : baseResult;
  const problems = runChecks({
    files: ov,
    baseRegistry,
    gate: false,
    config: loadedConfig,
  });
  if (problems.length > 0) {
    io.stderr(formatProblems(problems));
    return ExitCode.violation;
  }

  const rehashedList = [...rehashedKeys].sort(compareCodeUnit);
  const summary = formatSummary(id, dryRun, enforcedKeys, retiredKeys, replacedFiles, rehashedList);
  if (dryRun) {
    io.stdout(summary);
    return ExitCode.ok;
  }

  commitOverlay(root, ov, {
    last: [REGISTRY_PATH],
    ...(options?.fs === undefined ? {} : { fs: options.fs }),
  });
  io.stdout(summary);
  return ExitCode.ok;
}
