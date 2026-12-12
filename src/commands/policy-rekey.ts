import { rulesHash } from '../checks/lifecycle/rules-hash.ts';
import { keyPattern } from '../checks/patterns.ts';
import { companionPath, policyFiles } from '../checks/policies/paths.ts';
import { fileClassifier } from '../checks/references.ts';
import { REGISTRY_PATH, readRegistry } from '../checks/registry.ts';
import { ExitCode, type ExitCodeValue, type Io } from '../command.ts';
import {
  findBaseRefTipRegistry,
  findBaseRegistry,
  findBranchChangedFiles,
} from '../fs/base-registry.ts';
import { commitOverlay, isBinaryOrNonUtf8File } from '../fs/commit.ts';
import { memoryView } from '../fs/memory.ts';
import { overlay } from '../fs/overlay.ts';
import { parseOptions } from './input.ts';
import {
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
  updateCompanionKey,
  updatePolicyBodyMeta,
} from './markdown-edit.ts';
import { openProject } from './project.ts';
import { nextPolicyKey, serializeChangeJson, serializeRegistry } from './serialize.ts';

const REKEY_USAGE = 'usage: dh policy rekey <OLD> [<NEW>] --change <id>\n';

function keysOfRegistryText(text: string | null): readonly string[] {
  if (text === null) return [];
  const result = readRegistry(memoryView({ [REGISTRY_PATH]: text }));
  if (!result.ok) return [];
  return [
    ...result.registry.policies.map((entry) => entry.key),
    ...result.registry.retired.map((entry) => entry.key),
  ];
}

export function policyRekey(args: readonly string[], io: Io): ExitCodeValue {
  const parsed = parseOptions(args, { valueOptions: ['--change'] });
  if (parsed === null || parsed.positionals.length < 1 || parsed.positionals.length > 2) {
    return usageError(io, REKEY_USAGE);
  }
  const [oldKey, explicitNewKey] = parsed.positionals;
  const changeId = parsed.values['--change'];
  if (oldKey === undefined || changeId === undefined) {
    return usageError(io, REKEY_USAGE);
  }

  const { root, files } = openProject(io);
  const registry = loadReadableRegistry(files, io);
  if (registry === null) return ExitCode.violation;
  const config = loadUsableConfig(files, io)?.config ?? null;
  if (config === null) return ExitCode.violation;
  const loadedChange = loadOpenChange(files, changeId, io);
  if (loadedChange === null) return ExitCode.violation;

  const policyIndex = registry.policies.findIndex((item) => item.key === oldKey);
  const policy = policyIndex === -1 ? undefined : registry.policies[policyIndex];
  if (policy === undefined) {
    return reject(io, `정책 "${oldKey}" 이 registry 에 없다`);
  }
  if (policy.status === '시행') {
    return reject(io, `시행 정책 "${oldKey}" 은 재키할 수 없다(초안·승인 정책만 허용한다)`);
  }
  if (policy.change !== changeId) {
    return reject(io, `정책 "${oldKey}" 은 변경 "${changeId}" 에 속하지 않는다`);
  }
  for (const filePath of policyFiles(policy.path)) {
    if (!files.exists(filePath)) {
      return reject(io, `정책 파일 "${filePath}" 이 없다`);
    }
  }

  const baseOptions = { root, baseRef: config.baseRef, env: io.env };
  const baseResult = findBaseRegistry(baseOptions);
  if (baseResult.kind === 'missing') {
    const message =
      baseResult.reason === 'shallow'
        ? `얕은 클론(shallow clone)에서는 기준 registry(${baseResult.refs.join(', ')})를 확인할 수 없어 재키할 수 없다`
        : `기준 브랜치(${baseResult.refs.join(', ')})를 찾을 수 없어 재키할 수 없다`;
    return reject(io, message);
  }
  if (baseResult.kind === 'skip' && baseResult.reason !== 'no-commits') {
    const message =
      baseResult.reason === 'shallow'
        ? '얕은 클론(shallow clone)에서는 기준 registry 와 브랜치 변경 범위를 확인할 수 없어 재키할 수 없다'
        : `기준 브랜치(${config.baseRef})를 찾을 수 없어 기준 registry 와 브랜치 변경 범위를 확인할 수 없어 재키할 수 없다`;
    return reject(io, message);
  }
  const baseKeys = new Set<string>();
  let changedFiles: readonly string[];
  if (baseResult.kind === 'found') {
    for (const text of baseResult.registries) {
      for (const key of keysOfRegistryText(text)) {
        baseKeys.add(key);
      }
    }
    if (baseKeys.has(oldKey)) {
      return reject(
        io,
        `기준 registry(${baseResult.ref})에 이미 존재하는 키 "${oldKey}" 은 재키할 수 없다`,
      );
    }
    const branchChanged = findBranchChangedFiles(baseOptions);
    if (branchChanged === null) {
      return reject(
        io,
        `기준 브랜치(${baseResult.ref})와의 공통 조상(merge-base)을 찾을 수 없어 재키할 수 없다`,
      );
    }
    changedFiles = branchChanged;
  } else {
    changedFiles = files.paths();
  }

  const dash = oldKey.indexOf('-');
  if (dash <= 0) {
    return reject(io, `기존 키 "${oldKey}" 에서 영역 코드를 읽을 수 없다`);
  }
  const oldDomain = oldKey.slice(0, dash);

  const usedKeys = new Set<string>([
    ...registry.policies.map((item) => item.key),
    ...registry.retired.map((item) => item.key),
    ...baseKeys,
    ...keysOfRegistryText(findBaseRefTipRegistry(baseOptions)),
  ]);

  let newKey: string;
  if (explicitNewKey === undefined) {
    const generated = nextPolicyKey(oldDomain, usedKeys);
    if (generated === null) {
      return reject(io, `영역 "${oldDomain}" 의 다음 정책 키 번호가 999 를 넘는다`);
    }
    newKey = generated;
  } else {
    if (!keyPattern.test(explicitNewKey)) {
      return reject(io, `새 키 "${explicitNewKey}" 는 <영역 코드>-<숫자 3자리> 형식이어야 한다`);
    }
    if (explicitNewKey === oldKey) {
      return reject(io, `새 키 "${explicitNewKey}" 는 기존 키와 달라야 한다`);
    }
    const newDomain = explicitNewKey.slice(0, explicitNewKey.indexOf('-'));
    if (newDomain !== oldDomain) {
      return reject(
        io,
        `새 키 "${explicitNewKey}" 의 영역 코드(${newDomain})가 기존 키의 영역 코드(${oldDomain})와 다르다`,
      );
    }
    if (usedKeys.has(explicitNewKey)) {
      return reject(io, `새 키 "${explicitNewKey}" 는 이미 사용 중이거나 은퇴한 키다`);
    }
    newKey = explicitNewKey;
  }

  const bodyPath = policy.path;
  const questionsPath = companionPath(bodyPath, 'questions');
  const decisionsPath = companionPath(bodyPath, 'decisions');

  const ov = overlay(files);
  ov.write(bodyPath, updatePolicyBodyMeta(ov.read(bodyPath), { key: newKey }));
  ov.write(questionsPath, updateCompanionKey(ov.read(questionsPath), oldKey, newKey));
  ov.write(decisionsPath, updateCompanionKey(ov.read(decisionsPath), oldKey, newKey));

  const changeData = toChangeJsonData(loadedChange.change);
  if (changeData.retires.some((item) => item.supersededBy === oldKey)) {
    const nextRetires = changeData.retires.map((item) =>
      item.supersededBy === oldKey ? { key: item.key, supersededBy: newKey } : item,
    );
    ov.write(
      loadedChange.folder.jsonPath,
      serializeChangeJson({
        ...changeData,
        retires: nextRetires,
      }),
    );
  }

  const classify = fileClassifier(config);
  const replacements = new Map([[oldKey, newKey]]);
  for (const filePath of changedFiles) {
    if (!ov.exists(filePath) || !classify.isReference(filePath)) continue;
    if (isBinaryOrNonUtf8File(root, filePath)) continue;
    const replaced = replaceReferencesInText(filePath, ov.read(filePath), replacements);
    if (replaced.count > 0) {
      ov.write(filePath, replaced.content);
    }
  }

  const modifiedPaths = new Set(ov.changes().modified);
  const nextRegistry = toRegistryData(registry);
  nextRegistry.policies = nextRegistry.policies.map((item, index) => {
    let next = index === policyIndex ? { ...item, key: newKey } : item;
    if (
      next.status !== '초안' &&
      modifiedPaths.has(next.path) &&
      files.exists(next.path) &&
      ov.exists(next.path)
    ) {
      const beforeHash = rulesHash(files.read(next.path));
      const afterHash = rulesHash(ov.read(next.path));
      if (beforeHash !== afterHash && next.rulesHash === beforeHash) {
        next = { ...next, rulesHash: afterHash };
      }
    }
    return next;
  });
  ov.write(REGISTRY_PATH, serializeRegistry(nextRegistry));

  commitOverlay(root, ov, { last: [REGISTRY_PATH] });
  io.stdout(`${newKey}\n`);
  return ExitCode.ok;
}
