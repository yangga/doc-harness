import type { FileView } from '../../fs/view.ts';
import type { Problem } from '../../output.ts';
import { keyPattern } from '../patterns.ts';
import {
  REGISTRY_PATH,
  isUsableDomain,
  type DomainEntry,
  type PolicyEntry,
  type Registry,
} from '../registry.ts';
import { isPolicyFile, partsOfPath, policyFiles, type PolicyPathParts } from './paths.ts';

/** A registry policy entry with what the other rules need to know about it. */
export interface PolicyInfo {
  readonly entry: PolicyEntry;
  /** The entry's key has the key format. */
  readonly keyOk: boolean;
  /** The domain of the key when it is declared and passes `domain-format`. */
  readonly domain: DomainEntry | undefined;
  /** Set when the path has the path format. */
  readonly parts: PolicyPathParts | undefined;
  /** The earlier entry with the same path. Only the first entry for a path has its files checked. */
  readonly duplicateOf: PolicyEntry | undefined;
}

/** The text before the `-` of a key. */
function domainOfKey(key: string): string {
  return key.slice(0, key.indexOf('-'));
}

function problem(line: number, rule: string, message: string): Problem {
  return { file: REGISTRY_PATH, line, rule, message };
}

/**
 * Describes each policy entry. Skip rules of rules.md (공통 규칙) hang on these fields: a bad key
 * has no domain and no files to check, a bad path has no folder and no files, a domain that fails
 * domain-format is not looked up.
 */
export function describePolicies(registry: Registry): readonly PolicyInfo[] {
  const usable = new Map(
    registry.domains.filter(isUsableDomain).map((domain) => [domain.code, domain]),
  );
  const firstForPath = new Map<string, PolicyEntry>();
  return registry.policies.map((entry) => {
    const keyOk = keyPattern.test(entry.key);
    const duplicateOf = firstForPath.get(entry.path);
    if (duplicateOf === undefined) firstForPath.set(entry.path, entry);
    return {
      entry,
      keyOk,
      domain: keyOk ? usable.get(domainOfKey(entry.key)) : undefined,
      parts: partsOfPath(entry.path),
      duplicateOf,
    };
  });
}

function checkDomains(registry: Registry): Problem[] {
  const problems: Problem[] = [];
  const folderOwner = new Map<string, DomainEntry>();
  for (const domain of registry.domains) {
    if (!isUsableDomain(domain)) {
      problems.push(
        problem(
          domain.line,
          'domain-format',
          `영역 "${domain.code}" 는 대문자 2~8자 코드(TODO·TBD 제외), 비어 있지 않은 name, 소문자 kebab-case folder 를 가져야 한다`,
        ),
      );
      continue;
    }
    const owner = folderOwner.get(domain.folder);
    if (owner === undefined) {
      folderOwner.set(domain.folder, domain);
    } else {
      problems.push(
        problem(
          domain.line,
          'domain-folder',
          `${domain.folder}/ 는 이미 ${owner.code} 정책의 폴더다. 다른 영역은 자기 폴더를 쓴다`,
        ),
      );
    }
  }
  return problems;
}

function keyFormatProblem(line: number, key: string): Problem {
  return problem(
    line,
    'key-format',
    `키 "${key}" 는 영역 코드-숫자 3자리 형식이어야 한다(예: GREET-001)`,
  );
}

function checkEntry(
  { entry, keyOk, domain, parts, duplicateOf }: PolicyInfo,
  declared: ReadonlySet<string>,
  seenKeys: ReadonlySet<string>,
): Problem[] {
  const problems: Problem[] = [];
  if (seenKeys.has(entry.key)) {
    problems.push(
      problem(entry.line, 'duplicate-key', `키 ${entry.key} 가 registry 에 두 번 이상 등록됐다`),
    );
  }
  if (!keyOk) {
    problems.push(keyFormatProblem(entry.line, entry.key));
  } else if (!declared.has(domainOfKey(entry.key))) {
    problems.push(
      problem(
        entry.line,
        'unknown-domain',
        `${entry.key} 의 영역 ${domainOfKey(entry.key)} 가 registry 의 domains 에 없다. 영역은 dh domain add 로 더한다`,
      ),
    );
  }
  if (parts === undefined) {
    problems.push(
      problem(
        entry.line,
        'path-format',
        `${entry.key} 의 경로는 docs/policies/ 또는 docs/draft-policies/ 아래 영역 폴더/읽을 수 있는 kebab 이름.md 여야 하고 키를 이름으로 쓰면 안 된다`,
      ),
    );
  } else if (domain !== undefined && parts.folder !== domain.folder) {
    problems.push(
      problem(entry.line, 'domain-folder', `${entry.key} 는 ${domain.folder}/ 안에 있어야 한다`),
    );
  }
  if (duplicateOf !== undefined) {
    problems.push(
      problem(
        entry.line,
        'duplicate-path',
        `${entry.key} 와 ${duplicateOf.key} 가 같은 경로 ${entry.path} 를 쓴다`,
      ),
    );
  }
  return problems;
}

/**
 * The rules that read registry.json (domain-format ... duplicate-path), plus missing-file and
 * unregistered-file, which also list the files.
 */
export function checkRegistry(
  registry: Registry,
  infos: readonly PolicyInfo[],
  files: FileView,
): Problem[] {
  const problems = checkDomains(registry);
  // A domain that fails domain-format is declared, so its policies are not unknown-domain.
  const declared = new Set(registry.domains.map((domain) => domain.code));
  const seenKeys = new Set<string>();
  const expected = new Set<string>();
  for (const info of infos) {
    problems.push(...checkEntry(info, declared, seenKeys));
    seenKeys.add(info.entry.key);
    if (info.parts === undefined || info.duplicateOf !== undefined) continue;
    for (const file of policyFiles(info.entry.path)) {
      expected.add(file);
      if (info.keyOk && !files.exists(file)) {
        problems.push(problem(info.entry.line, 'missing-file', `${file} 가 없다`));
      }
    }
  }
  for (const entry of registry.retired) {
    for (const key of [entry.key, entry.supersededBy]) {
      if (key !== null && !keyPattern.test(key)) problems.push(keyFormatProblem(entry.line, key));
    }
  }
  for (const file of files.paths()) {
    if (isPolicyFile(file) && !expected.has(file)) {
      problems.push({
        file,
        line: 1,
        rule: 'unregistered-file',
        message: `${file} 는 registry.json 에 등록된 정책의 본문, 미결 질문, 결정 기록이 아니다`,
      });
    }
  }
  return problems;
}
