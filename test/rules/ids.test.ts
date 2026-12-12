import { describe, expect, it } from 'vitest';

import {
  checkRules,
  doctorItems,
  glossaryRules,
  lifecycleRules,
  otherRules,
  policyRules,
} from '../../src/rules/ids.ts';

const all = [...checkRules, ...doctorItems];

describe('rule ids', () => {
  it('registers 63 check rules and 7 doctor items', () => {
    expect(checkRules).toHaveLength(63);
    expect(doctorItems).toHaveLength(7);
  });

  it('has the planned group sizes', () => {
    expect([
      policyRules.length,
      lifecycleRules.length,
      glossaryRules.length,
      otherRules.length,
      doctorItems.length,
    ]).toEqual([28, 15, 14, 6, 7]);
  });

  it('has unique kebab-case ids and non-empty descriptions', () => {
    const ids = all.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of all) {
      expect(rule.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
      expect(rule.description.length).toBeGreaterThan(0);
    }
  });

  it('prefixes only doctor items with doctor-', () => {
    expect(doctorItems.every((item) => item.id.startsWith('doctor-'))).toBe(true);
    expect(checkRules.some((rule) => rule.id.startsWith('doctor-'))).toBe(false);
  });
});
