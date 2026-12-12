import type { Problem } from '../output.ts';
import { CONFIG_PATH } from './config.ts';
import type { BaseRegistryInput } from './input.ts';

const advice = 'CI 에서는 checkout 에 fetch-depth: 0 이 필요하다';

/** `base-ref-missing` when the base registry could not be fetched; `line` is the line of `baseRef`. */
export function checkBaseRef(baseRegistry: BaseRegistryInput, line: number): Problem[] {
  if (baseRegistry.kind !== 'missing') return [];
  const refs = baseRegistry.refs.join(', ');
  const message =
    baseRegistry.reason === 'ref-not-found'
      ? `기준 ref 를 찾지 못했다(찾아 본 것: ${refs}). ${advice}`
      : `얕은 클론이라 ${refs} 와의 기준 커밋을 찾을 수 없다. ${advice}`;
  return [{ file: CONFIG_PATH, line, rule: 'base-ref-missing', message }];
}
