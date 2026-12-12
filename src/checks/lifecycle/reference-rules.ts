import type { Problem } from '../../output.ts';
import type { PolicyInfo } from '../policies/registry-rules.ts';
import type { FileClassifier, Reference } from '../references.ts';
import { REGISTRY_PATH, type Registry } from '../registry.ts';

/**
 * `enforced-without-code-ref`, `enforced-without-test-ref`, `draft-reference` and
 * `retired-reference`. `exempt` holds the keys that an open change retires: they need no
 * reference any more. A retired key is told apart before `unknown-reference` would see it
 * (that rule counts retired keys as known), and only a key that is not also in `policies` is
 * retired.
 */
export function checkLifecycleReferences(
  registry: Registry,
  infos: readonly PolicyInfo[],
  references: readonly Reference[],
  classify: FileClassifier,
  exempt: ReadonlySet<string>,
): Problem[] {
  const problems: Problem[] = [];
  const statusOf = new Map<string, string>();
  for (const { entry } of infos) {
    if (!statusOf.has(entry.key)) statusOf.set(entry.key, entry.status);
  }
  const retiredBy = new Map<string, string | null>();
  for (const entry of registry.retired) {
    if (!retiredBy.has(entry.key)) retiredBy.set(entry.key, entry.supersededBy);
  }

  for (const { file, line, value } of references) {
    const status = statusOf.get(value);
    if (status === '초안' && !file.startsWith('docs/')) {
      problems.push({
        file,
        line,
        rule: 'draft-reference',
        message: `${value} 는 초안이다. docs/ 밖에서는 승인·시행 정책만 참조할 수 있다`,
      });
    } else if (status === undefined && retiredBy.has(value)) {
      const successor = retiredBy.get(value);
      problems.push({
        file,
        line,
        rule: 'retired-reference',
        message:
          successor === null || successor === undefined
            ? `${value} 는 은퇴했다`
            : `${value} 는 은퇴했다. policy:${successor} 를 쓴다`,
      });
    }
  }

  for (const { entry, keyOk } of infos) {
    if (!keyOk || entry.status !== '시행' || exempt.has(entry.key)) continue;
    const files = references.filter(({ value }) => value === entry.key).map(({ file }) => file);
    const missing = (rule: string, found: boolean, what: string, where: string): void => {
      if (found) return;
      problems.push({
        file: REGISTRY_PATH,
        line: entry.line,
        rule,
        message: `시행 정책 ${entry.key} 를 참조하는 ${what}가 없다. ${where}에 policy:${entry.key} 를 단다`,
      });
    };
    missing(
      'enforced-without-code-ref',
      files.some((file) => classify.isCode(file)),
      '코드',
      '구현 코드',
    );
    missing(
      'enforced-without-test-ref',
      files.some((file) => classify.isTest(file)),
      '테스트',
      '테스트',
    );
  }
  return problems;
}
