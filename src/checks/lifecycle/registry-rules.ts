import { memoryView } from '../../fs/memory.ts';
import type { Problem } from '../../output.ts';
import type { BaseRegistryInput } from '../input.ts';
import { REGISTRY_PATH, readRegistry, type Registry } from '../registry.ts';
import type { ReadChange } from './change-folder.ts';

function registryProblem(line: number, rule: string, message: string): Problem {
  return { file: REGISTRY_PATH, line, rule, message };
}

/** `retired-key-reused`: a key that is in `policies` may not also be in `retired`. */
export function checkRetiredKeyReused(registry: Registry): Problem[] {
  const retired = new Set(registry.retired.map((entry) => entry.key));
  return registry.policies
    .filter((entry) => retired.has(entry.key))
    .map((entry) =>
      registryProblem(
        entry.line,
        'retired-key-reused',
        `키 ${entry.key} 는 은퇴한 키라 다시 쓸 수 없다`,
      ),
    );
}

/**
 * `registry-key-dropped`: against each base registry text (null is an empty registry), a key
 * retired there must still be retired and a key registered there must still be in `policies` or
 * `retired`. A base registry that cannot be read is skipped. The same message is given once.
 */
export function checkKeysDropped(registry: Registry, base: BaseRegistryInput): Problem[] {
  if (base.kind !== 'found') return [];
  const retired = new Set(registry.retired.map((entry) => entry.key));
  const known = new Set([...registry.policies.map((entry) => entry.key), ...retired]);
  const messages = new Set<string>();
  for (const text of base.registries) {
    const result = text === null ? undefined : readRegistry(memoryView({ [REGISTRY_PATH]: text }));
    if (result?.ok !== true) continue;
    for (const { key } of result.registry.retired) {
      if (!retired.has(key)) {
        messages.add(`기준 registry(${base.ref})의 은퇴 키 ${key} 가 retired 에서 사라졌다`);
      }
    }
    for (const { key } of result.registry.policies) {
      if (!known.has(key)) {
        messages.add(`기준 registry(${base.ref})의 키 ${key} 가 policies 와 retired 어디에도 없다`);
      }
    }
  }
  return [...messages].map((message) => registryProblem(1, 'registry-key-dropped', message));
}

/** `retired-missing`: keys a change records as retired must be in the registry's `retired`. */
export function checkRetiredMissing(registry: Registry, changes: readonly ReadChange[]): Problem[] {
  const retired = new Set(registry.retired.map((entry) => entry.key));
  return changes.flatMap(({ folder, change }) => {
    const recorded = folder.archived ? change?.result?.retired : change?.dropped;
    return (recorded ?? [])
      .filter(({ key }) => !retired.has(key))
      .map(({ key, line }) => ({
        file: folder.jsonPath,
        line,
        rule: 'retired-missing',
        message: `변경 ${folder.name} 에 기록된 은퇴 키 ${key} 가 registry 의 retired 에 없다`,
      }));
  });
}

/** `retires-invalid`: what an open change retires and what it names as successor. */
export function checkRetires(registry: Registry, changes: readonly ReadChange[]): Problem[] {
  const enforced = new Set(
    registry.policies.filter((entry) => entry.status === '시행').map((entry) => entry.key),
  );
  return changes.flatMap(({ folder, change }) => {
    if (folder.archived || change === undefined) return [];
    const owned = new Set(
      registry.policies
        .filter((entry) => entry.status !== '시행' && entry.change === folder.name)
        .map((entry) => entry.key),
    );
    const problems: Problem[] = [];
    const report = (line: number, message: string): void => {
      problems.push({ file: folder.jsonPath, line, rule: 'retires-invalid', message });
    };
    for (const item of change.retires) {
      if (!enforced.has(item.key)) {
        report(
          item.keyLine,
          `변경 ${folder.name} 의 retires 가 가리키는 ${item.key} 는 시행 정책이 아니다`,
        );
      }
      const successor = item.supersededBy;
      if (
        successor !== null &&
        (successor === item.key || !(owned.has(successor) || enforced.has(successor)))
      ) {
        report(
          item.supersededByLine,
          `변경 ${folder.name} 의 supersededBy ${successor} 는 이 변경의 초안·승인 정책이나 기존 시행 정책이어야 한다`,
        );
      }
    }
    return problems;
  });
}
