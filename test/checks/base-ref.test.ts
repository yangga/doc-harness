import { describe, expect, it } from 'vitest';

import { checkBaseRef } from '../../src/checks/base-ref.ts';

describe('checkBaseRef', () => {
  it('reports nothing unless the base registry is missing', () => {
    expect(checkBaseRef({ kind: 'none' }, 3)).toEqual([]);
    expect(checkBaseRef({ kind: 'found', ref: 'origin/main', registries: [null] }, 3)).toEqual([]);
  });

  it('lists the refs that were looked for, joined by ", "', () => {
    expect(
      checkBaseRef(
        { kind: 'missing', reason: 'ref-not-found', refs: ['origin/dev', 'origin/main', 'main'] },
        4,
      ),
    ).toEqual([
      {
        file: 'tooling/doc-harness/config.json',
        line: 4,
        rule: 'base-ref-missing',
        message:
          '기준 ref 를 찾지 못했다(찾아 본 것: origin/dev, origin/main, main). CI 에서는 checkout 에 fetch-depth: 0 이 필요하다',
      },
    ]);
  });

  it('names the ref of a shallow clone', () => {
    expect(
      checkBaseRef({ kind: 'missing', reason: 'shallow', refs: ['origin/main'] }, 1)[0]?.message,
    ).toBe(
      '얕은 클론이라 origin/main 와의 기준 커밋을 찾을 수 없다. CI 에서는 checkout 에 fetch-depth: 0 이 필요하다',
    );
  });
});
