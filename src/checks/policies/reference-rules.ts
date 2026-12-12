import type { Problem } from '../../output.ts';
import { keyPattern } from '../patterns.ts';
import type { Reference } from '../references.ts';
import { REGISTRY_PATH, type Registry } from '../registry.ts';

/**
 * malformed-reference and unknown-reference. Retired keys are known here: the retired-reference
 * rule of the lifecycle checks tells them apart. Without a readable registry only the malformed
 * ones can be told.
 */
export function checkReferenceKeys(
  references: readonly Reference[],
  registry: Registry | null,
): Problem[] {
  const known = new Set(
    registry === null ? [] : [...registry.policies, ...registry.retired].map((entry) => entry.key),
  );
  const problems: Problem[] = [];
  for (const { file, line, value } of references) {
    if (!keyPattern.test(value)) {
      problems.push({
        file,
        line,
        rule: 'malformed-reference',
        message: `"policy:${value}" 은 policy:GREET-001 같은 정책 키가 아니다`,
      });
    } else if (registry !== null && !known.has(value)) {
      problems.push({
        file,
        line,
        rule: 'unknown-reference',
        message: `${value} 는 ${REGISTRY_PATH} 에 없다`,
      });
    }
  }
  return problems;
}
