import { describe, expect, it } from 'vitest';

import {
  agentDeciderPattern,
  datePattern,
  isDomainCode,
  kebabPattern,
  keyPattern,
  placeholderPattern,
  referencePattern,
} from '../../src/checks/patterns.ts';

describe('isDomainCode', () => {
  it.each(['GREET', 'AB', 'ABCDEFGH', 'TODOX', 'XTBD'])('accepts %s', (code) => {
    expect(isDomainCode(code)).toBe(true);
  });

  it.each(['TODO', 'TBD', 'greet', 'Greet', 'A', 'ABCDEFGHI', 'AB1', '', 'AB\n'])(
    'rejects %j',
    (code) => {
      expect(isDomainCode(code)).toBe(false);
    },
  );
});

describe('shared patterns', () => {
  it('match their formats', () => {
    expect(keyPattern.test('GREET-001')).toBe(true);
    expect(keyPattern.test('GREET-01')).toBe(false);
    expect(kebabPattern.test('hello-world')).toBe(true);
    expect(kebabPattern.test('Hello')).toBe(false);
    expect(datePattern.test('2026-12-06')).toBe(true);
    expect(datePattern.test('2026-1-6')).toBe(false);
    expect(placeholderPattern.test('TODO-001')).toBe(true);
    expect(placeholderPattern.test('TODOX')).toBe(false);
    expect(agentDeciderPattern.test('Claude')).toBe(true);
    expect(agentDeciderPattern.test('홍길동')).toBe(false);
    expect(
      [...'policy:GREET-001 and policy:AB-002'.matchAll(referencePattern)].map((m) => m[1]),
    ).toEqual(['GREET-001', 'AB-002']);
  });
});
