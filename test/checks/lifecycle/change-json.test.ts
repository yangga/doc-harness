import { describe, expect, it } from 'vitest';

import { parseChangeJson } from '../../../src/checks/lifecycle/change-json.ts';

const ID = '2026-12-06-add-y';

function json(overrides: Record<string, unknown> = {}): string {
  const base: Record<string, unknown> = {
    id: ID,
    title: '제목',
    createdAt: '2026-12-06',
    retires: [],
    dropped: [],
    result: null,
    ...overrides,
  };
  return JSON.stringify(base, null, 2);
}

function fault(text: string): { line: number; reason: string } {
  const result = parseChangeJson(text, ID);
  if (result.ok) throw new Error('expected a fault');
  return { line: result.line, reason: result.reason };
}

describe('parseChangeJson', () => {
  it('reads an open change', () => {
    const result = parseChangeJson(
      json({ retires: [{ key: 'GREET-001', supersededBy: 'GREET-003' }], dropped: ['GREET-004'] }),
      ID,
    );
    expect(result.ok && result.change.retires).toEqual([
      { key: 'GREET-001', keyLine: 7, supersededBy: 'GREET-003', supersededByLine: 8 },
    ]);
    expect(result.ok && result.change.dropped).toEqual([{ key: 'GREET-004', line: 12 }]);
    expect(result.ok && result.change.result).toBeNull();
  });

  it('reads a result and the lines of its keys', () => {
    const result = parseChangeJson(
      json({ result: { closedAt: '2026-12-07', enforced: ['GREET-001'], retired: ['GREET-002'] } }),
      ID,
    );
    expect(result.ok && result.change.result).toEqual({
      closedAt: '2026-12-07',
      enforced: [{ key: 'GREET-001', line: 10 }],
      retired: [{ key: 'GREET-002', line: 13 }],
    });
  });

  it('accepts retires without a successor', () => {
    const result = parseChangeJson(
      json({ retires: [{ key: 'GREET-001', supersededBy: null }] }),
      ID,
    );
    expect(result.ok && result.change.retires[0]?.supersededBy).toBeNull();
  });

  it('reports JSON that does not parse, with its line', () => {
    expect(fault('{\n  "id": ')).toEqual({ line: 2, reason: 'JSON 이 아니다' });
  });

  it('reports a root that is not an object', () => {
    expect(fault('[]')).toEqual({ line: 1, reason: '최상위 가 객체가 아니다' });
  });

  it('reports a missing, unknown or repeated field', () => {
    expect(fault(json().replace('"result": null', '"results": null')).reason).toBe(
      '알 수 없는 필드 results 가 있다',
    );
    expect(fault(json().replace(/,\n {2}"result": null/, '')).reason).toBe('필드 result 가 없다');
    expect(fault(json({ extra: 1 })).reason).toBe('알 수 없는 필드 extra 가 있다');
    expect(fault(json().replace('"title"', '"id"')).reason).toBe('필드 id 가 두 번 나온다');
  });

  it('requires the field order of lifecycle.md, at the first misplaced key', () => {
    const text =
      '{\n  "title": "t",\n  "id": "x",\n  "createdAt": "d",\n  "retires": [],\n  "dropped": [],\n  "result": null\n}';
    expect(fault(text)).toEqual({
      line: 2,
      reason: '필드 순서는 id, title, createdAt, retires, dropped, result 여야 한다',
    });
  });

  it('requires id to equal the folder name', () => {
    expect(fault(json({ id: 'other' })).reason).toBe(`id 가 폴더 이름 "${ID}" 와 다르다`);
    expect(fault(json({ id: 5 })).reason).toContain('id 가 폴더 이름');
  });

  it('requires a non-blank title and a date', () => {
    expect(fault(json({ title: '  ' })).reason).toBe('title 이 비어 있지 않은 문자열이 아니다');
    expect(fault(json({ title: 3 })).reason).toBe('title 이 비어 있지 않은 문자열이 아니다');
    expect(fault(json({ createdAt: '12/06' }))).toEqual({
      line: 4,
      reason: 'createdAt 은 YYYY-MM-DD 형식이어야 한다',
    });
    expect(fault(json({ createdAt: 20261206 })).reason).toContain('createdAt');
  });

  it('checks retires: an array of { key, supersededBy } with key formats', () => {
    expect(fault(json({ retires: {} })).reason).toBe('retires 가 배열이 아니다');
    expect(fault(json({ retires: [1] })).reason).toBe('retires[0] 가 객체가 아니다');
    expect(fault(json({ retires: [{ key: 'GREET-001' }] })).reason).toBe(
      '필드 retires[0].supersededBy 가 없다',
    );
    expect(fault(json({ retires: [{ key: 'x', supersededBy: null }] })).reason).toBe(
      'retires[0].key 는 영역 코드-숫자 3자리 형식의 키여야 한다',
    );
    expect(fault(json({ retires: [{ key: 'GREET-001', supersededBy: 'y' }] })).reason).toBe(
      'retires[0].supersededBy 는 영역 코드-숫자 3자리 형식의 키여야 한다',
    );
    expect(fault(json({ retires: [{ supersededBy: null, key: 'GREET-001' }] })).reason).toContain(
      '필드 순서는 key, supersededBy',
    );
  });

  it('checks dropped: an array of keys', () => {
    expect(fault(json({ dropped: 'GREET-001' })).reason).toBe('dropped 가 배열이 아니다');
    expect(fault(json({ dropped: ['GREET-001', 'bad'] })).reason).toBe(
      'dropped[1] 는 영역 코드-숫자 3자리 형식의 키여야 한다',
    );
  });

  it('checks result: null or { closedAt, enforced, retired }', () => {
    expect(fault(json({ result: 'done' })).reason).toBe('result 가 객체가 아니다');
    expect(fault(json({ result: { closedAt: '2026-12-07', enforced: [] } })).reason).toBe(
      '필드 result.retired 가 없다',
    );
    expect(fault(json({ result: { closedAt: 'x', enforced: [], retired: [] } })).reason).toBe(
      'result.closedAt 은 YYYY-MM-DD 형식이어야 한다',
    );
    expect(
      fault(json({ result: { closedAt: '2026-12-07', enforced: ['z'], retired: [] } })).reason,
    ).toBe('result.enforced[0] 는 영역 코드-숫자 3자리 형식의 키여야 한다');
  });
});
