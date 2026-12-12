import { describe, expect, it } from 'vitest';

import {
  REGISTRY_PATH,
  isPolicyStatus,
  isUsableDomain,
  readRegistry,
  type DomainEntry,
} from '../../src/checks/registry.ts';
import { memoryView } from '../../src/fs/memory.ts';
import { sampleView } from '../helpers/checks.ts';

const read = (text: string | undefined): ReturnType<typeof readRegistry> =>
  readRegistry(memoryView(text === undefined ? {} : { [REGISTRY_PATH]: text }));

function reasonOf(text: string | undefined): { line: number; reason: string } {
  const result = read(text);
  if (result.ok) throw new Error('expected registry-invalid');
  expect(result.problem.rule).toBe('registry-invalid');
  expect(result.problem.file).toBe(REGISTRY_PATH);
  return {
    line: result.problem.line,
    reason: result.problem.message.replace('registry.json 을 읽을 수 없다: ', ''),
  };
}

const policy = (extra: string): string =>
  `{ "domains": {}, "policies": [\n{ "key": "A-001", "title": "t", "status": "초안", "path": "p"${extra} }\n], "retired": [] }`;
const retired = (extra: string): string =>
  `{ "domains": {}, "policies": [], "retired": [\n{ "key": "A-001", "title": "t", "was": "초안", "date": "2026-01-02", "change": "2026-01-02-x", "supersededBy": null${extra} }\n] }`;

describe('readRegistry', () => {
  it('reads the sample with the line of every entry', () => {
    const result = readRegistry(sampleView);
    if (!result.ok) throw new Error(result.problem.message);
    const { domains, policies, retired: gone } = result.registry;
    expect(domains).toEqual([{ code: 'GREET', line: 3, name: '인사말', folder: 'greeting' }]);
    expect(policies.map((entry) => [entry.key, entry.line, entry.status, entry.change])).toEqual([
      ['GREET-001', 6, '시행', undefined],
      ['GREET-002', 7, '승인', '2026-12-05-add-ending'],
    ]);
    expect(policies[0]?.rulesHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(gone).toEqual([
      {
        key: 'GREET-003',
        title: '인사말 길이 제한',
        was: '초안',
        date: '2026-11-25',
        change: '2026-11-10-add-format',
        supersededBy: null,
        line: 10,
      },
    ]);
  });

  it('accepts an empty registry and entries that need no optional field', () => {
    expect(read('{ "domains": {}, "policies": [], "retired": [] }').ok).toBe(true);
    expect(read(policy('')).ok).toBe(true);
    expect(read(retired('')).ok).toBe(true);
    expect(read(retired('').replace('null', '"B-001"')).ok).toBe(true);
  });

  it('ignores fields it does not know', () => {
    expect(read(policy(', "note": 1')).ok).toBe(true);
  });

  it.each([
    [undefined, 1, '파일이 없다'],
    ['{ "domains": ', 1, 'JSON 이 아니다'],
    [
      '{\n"domains": {},\n"policies": [],\n<<<<<<< HEAD\n"retired": [] }',
      4,
      'git 충돌 표식이 남아 있다',
    ],
    ['{\n=======\n}', 2, 'git 충돌 표식이 남아 있다'],
    ['[]', 1, 'registry 가 객체가 아니다'],
    ['{ "policies": [], "retired": [] }', 1, 'domains 가 없다'],
    ['{ "domains": [], "policies": [], "retired": [] }', 1, 'domains 가 객체가 아니다'],
    ['{ "domains": {}, "retired": [] }', 1, 'policies 가 없다'],
    ['{ "domains": {}, "policies": {}, "retired": [] }', 1, 'policies 가 배열이 아니다'],
    ['{ "domains": {}, "policies": [], "retired": "x" }', 1, 'retired 가 배열이 아니다'],
    ['{ "domains": {}, "policies": [1], "retired": [] }', 1, 'policies[0] 가 객체가 아니다'],
    [policy('').replace('"key": "A-001", ', ''), 2, 'policies[0].key 가 없다'],
    [policy('').replace('"A-001"', '1'), 2, 'policies[0].key 가 문자열이 아니다'],
    [policy('').replace('"t"', '""'), 2, 'policies[0].title 이 비었다'],
    [
      policy('').replace('"초안"', '"폐기"'),
      2,
      'policies[0].status 는 초안, 승인, 시행 중 하나여야 한다',
    ],
    [policy('').replace('"초안"', '2'), 2, 'policies[0].status 가 문자열이 아니다'],
    [
      policy('').replace('"초안"', '"초안"').replace(', "status": "초안"', ''),
      2,
      'policies[0].status 가 없다',
    ],
    [
      policy(', "rulesHash": "sha256:AB"'),
      2,
      'policies[0].rulesHash 는 sha256:<소문자 16진수 64자> 형식이어야 한다',
    ],
    [policy(', "rulesHash": null'), 2, 'policies[0].rulesHash 가 문자열이 아니다'],
    [policy(', "change": "x"'), 2, 'policies[0].change 는 YYYY-MM-DD-<slug> 형식이어야 한다'],
    [retired('').replace('"was": "초안", ', ''), 2, 'retired[0].was 가 없다'],
    [
      retired('').replace('"초안"', '"x"'),
      2,
      'retired[0].was 는 초안, 승인, 시행 중 하나여야 한다',
    ],
    [retired('').replace('2026-01-02"', 'x"'), 2, 'retired[0].date 는 YYYY-MM-DD 형식이어야 한다'],
    [
      retired('').replace('2026-01-02-x', 'x'),
      2,
      'retired[0].change 는 YYYY-MM-DD-<slug> 형식이어야 한다',
    ],
    [retired('').replace(', "supersededBy": null', ''), 2, 'retired[0].supersededBy 가 없다'],
    [retired('').replace('null', '1'), 2, 'retired[0].supersededBy 가 문자열도 null 도 아니다'],
  ])('is unreadable: %j', (text, line, reason) => {
    expect(reasonOf(text)).toEqual({ line, reason });
  });

  it('leaves the value of a domain to domain-format, however wrong', () => {
    const result = read(
      '{ "domains": { "a": 1, "B": { "name": 1 }, "C": null }, "policies": [], "retired": [] }',
    );
    expect(
      result.ok &&
        result.registry.domains.map((domain) => [domain.code, domain.name, domain.folder]),
    ).toEqual([
      ['a', '', ''],
      ['B', '', ''],
      ['C', '', ''],
    ]);
  });
});

describe('isUsableDomain', () => {
  const domain = (over: Partial<DomainEntry>): DomainEntry => ({
    code: 'GREET',
    line: 1,
    name: '인사말',
    folder: 'greeting',
    ...over,
  });

  it('accepts a code, a name and a kebab-case folder', () => {
    expect(isUsableDomain(domain({}))).toBe(true);
  });

  it.each([
    { code: 'greet' },
    { code: 'TODO' },
    { code: 'TBD' },
    { name: '' },
    { name: ' ' },
    { folder: '' },
    { folder: 'Greeting' },
    { folder: 'questions' },
    { folder: 'decisions' },
  ])('rejects %j', (over) => {
    expect(isUsableDomain(domain(over))).toBe(false);
  });
});

describe('isPolicyStatus', () => {
  it('knows three states and no 폐기', () => {
    expect(['초안', '승인', '시행'].every(isPolicyStatus)).toBe(true);
    expect(isPolicyStatus('폐기')).toBe(false);
    expect(isPolicyStatus(undefined)).toBe(false);
  });
});
