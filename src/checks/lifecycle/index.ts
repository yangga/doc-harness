import type { Problem } from '../../output.ts';
import type { CheckInput } from '../input.ts';
import { describePolicies } from '../policies/registry-rules.ts';
import { fileClassifier, type Reference } from '../references.ts';
import type { Registry } from '../registry.ts';
import { checkOpenChanges, readChanges, type ReadChange } from './change-folder.ts';
import { checkPolicyLifecycle } from './policy-rules.ts';
import { checkLifecycleReferences } from './reference-rules.ts';
import {
  checkKeysDropped,
  checkRetiredKeyReused,
  checkRetiredMissing,
  checkRetires,
} from './registry-rules.ts';

/** The keys that open changes retire: they are exempt from the enforced-without-* rules. */
function retiredByOpenChanges(changes: readonly ReadChange[]): ReadonlySet<string> {
  return new Set(
    changes.flatMap(({ folder, change }) =>
      folder.archived ? [] : (change?.retires ?? []).map((item) => item.key),
    ),
  );
}

/**
 * The 14 lifecycle rules. `registry` is null when registry.json cannot be read, `references`
 * null when config.json is unusable; the rules that need them are skipped. The change folder
 * rules need neither.
 */
export function checkLifecycle(
  input: CheckInput,
  registry: Registry | null,
  references: readonly Reference[] | null,
): Problem[] {
  const { files, config, gate, baseRegistry } = input;
  const { changes, problems } = readChanges(files);
  if (gate) problems.push(...checkOpenChanges(changes));
  if (registry === null) return problems;

  const infos = describePolicies(registry);
  problems.push(
    ...checkPolicyLifecycle(infos, files),
    ...checkRetiredKeyReused(registry),
    ...checkKeysDropped(registry, baseRegistry),
    ...checkRetiredMissing(registry, changes),
    ...checkRetires(registry, changes),
  );
  if (config.config !== null && references !== null) {
    problems.push(
      ...checkLifecycleReferences(
        registry,
        infos,
        references,
        fileClassifier(config.config),
        retiredByOpenChanges(changes),
      ),
    );
  }
  return problems;
}
