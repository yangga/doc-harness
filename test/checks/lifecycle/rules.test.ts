import { describe, expect, it } from 'vitest';

import { readChanges } from '../../../src/checks/lifecycle/change-folder.ts';
import {
  checkKeysDropped,
  checkRetiredKeyReused,
  checkRetiredMissing,
  checkRetires,
} from '../../../src/checks/lifecycle/registry-rules.ts';
import { checkLifecycleReferences } from '../../../src/checks/lifecycle/reference-rules.ts';
import { describePolicies } from '../../../src/checks/policies/registry-rules.ts';
import { defaultConfig } from '../../../src/checks/config.ts';
import { fileClassifier, type Reference } from '../../../src/checks/references.ts';
import type { Registry } from '../../../src/checks/registry.ts';
import { sampleRegistry, sampleView } from '../../helpers/checks.ts';

const registry = sampleRegistry();
const { changes } = readChanges(sampleView);

const [retiredEntry, policyEntry] = [registry.retired[0], registry.policies[0]];
if (retiredEntry === undefined || policyEntry === undefined) throw new Error('the sample has both');

describe('checkKeysDropped', () => {
  const base = (...registries: (string | null)[]): Parameters<typeof checkKeysDropped>[1] => ({
    kind: 'found',
    ref: 'origin/main',
    registries,
  });
  const baseText = (retiredKey: string): string =>
    JSON.stringify({
      domains: {},
      policies: [],
      retired: [
        {
          key: retiredKey,
          title: 't',
          was: '초안',
          date: '2026-11-25',
          change: '2026-11-10-a',
          supersededBy: null,
        },
      ],
    });

  it('runs only against a found base', () => {
    expect(checkKeysDropped(registry, { kind: 'none' })).toEqual([]);
    expect(checkKeysDropped(registry, { kind: 'missing', reason: 'shallow', refs: [] })).toEqual(
      [],
    );
  });

  it('judges each base text, treats null as empty and skips one that cannot be read', () => {
    const problems = checkKeysDropped(registry, base(null, '{', baseText('GREET-007')));
    expect(problems.map(({ line, message }) => [line, message])).toEqual([
      [1, '기준 registry(origin/main)의 은퇴 키 GREET-007 가 retired 에서 사라졌다'],
    ]);
  });

  it('reports one message per key and base ref even when two bases agree', () => {
    expect(
      checkKeysDropped(registry, base(baseText('GREET-007'), baseText('GREET-007'))),
    ).toHaveLength(1);
  });
});

describe('checkRetiredKeyReused', () => {
  it('gives the line of the policies entry', () => {
    const reused: Registry = { ...registry, retired: [{ ...retiredEntry, key: 'GREET-002' }] };
    expect(checkRetiredKeyReused(reused).map(({ line }) => line)).toEqual([7]);
    expect(checkRetiredKeyReused(registry)).toEqual([]);
  });
});

describe('checkRetiredMissing and checkRetires', () => {
  it('pass on the sample', () => {
    expect(checkRetiredMissing(registry, changes)).toEqual([]);
    expect(checkRetires(registry, changes)).toEqual([]);
  });

  it('report each archived result.retired key that is not retired', () => {
    const none: Registry = { ...registry, retired: [] };
    expect(checkRetiredMissing(none, changes).map(({ message }) => message)).toEqual([
      '변경 2026-11-10-add-format 에 기록된 은퇴 키 GREET-003 가 registry 의 retired 에 없다',
    ]);
  });
});

describe('checkLifecycleReferences', () => {
  const classify = fileClassifier(defaultConfig);
  const infos = describePolicies(registry);
  const ref = (file: string, value: string): Reference => ({ file, line: 1, value });
  const run = (references: Reference[], exempt: string[] = []): string[] =>
    checkLifecycleReferences(registry, infos, references, classify, new Set(exempt)).map(
      ({ rule, file }) => `${rule}@${file}`,
    );

  it('wants a code and a test reference for a 시행 policy, from files of the right kind', () => {
    expect(run([])).toEqual([
      'enforced-without-code-ref@docs/policies/registry.json',
      'enforced-without-test-ref@docs/policies/registry.json',
    ]);
    expect(run([ref('src/a.ts', 'GREET-001'), ref('src/a.test.ts', 'GREET-001')])).toEqual([]);
    expect(run([ref('src/a.test.ts', 'GREET-001')])).toEqual([
      'enforced-without-code-ref@docs/policies/registry.json',
    ]);
    expect(run([ref('tests/a.ts', 'GREET-001'), ref('docs/a.md', 'GREET-001')])).toEqual([
      'enforced-without-code-ref@docs/policies/registry.json',
    ]);
  });

  it('exempts the keys an open change retires', () => {
    expect(run([], ['GREET-001'])).toEqual([]);
  });

  it('allows a 승인 policy anywhere, a 초안 one only inside docs/', () => {
    const drafted: Registry = {
      ...registry,
      policies: registry.policies.map((entry) =>
        entry.key === 'GREET-002' ? { ...entry, status: '초안' } : entry,
      ),
    };
    const problems = (file: string): string[] =>
      checkLifecycleReferences(
        drafted,
        describePolicies(drafted),
        [ref(file, 'GREET-002'), ref('src/a.ts', 'GREET-001'), ref('src/a.test.ts', 'GREET-001')],
        classify,
        new Set(),
      ).map(({ rule }) => rule);
    expect(problems('docs/a.md')).toEqual([]);
    expect(problems('README.md')).toEqual(['draft-reference']);
    expect(problems('src/b.ts')).toEqual(['draft-reference']);
  });

  it('does not call a key retired when it is also in policies, and names the successor', () => {
    const both: Registry = {
      ...registry,
      retired: [{ ...retiredEntry, key: 'GREET-002', supersededBy: 'GREET-001' }],
    };
    const code = [ref('src/a.ts', 'GREET-001'), ref('src/a.test.ts', 'GREET-001')];
    expect(
      checkLifecycleReferences(
        both,
        describePolicies(both),
        [...code, ref('src/b.ts', 'GREET-002')],
        classify,
        new Set(),
      ),
    ).toEqual([]);
    const gone: Registry = { ...both, policies: [policyEntry] };
    expect(
      checkLifecycleReferences(
        gone,
        describePolicies(gone),
        [...code, ref('src/b.ts', 'GREET-002')],
        classify,
        new Set(),
      ).map(({ message }) => message),
    ).toEqual(['GREET-002 는 은퇴했다. policy:GREET-001 를 쓴다']);
  });
});
