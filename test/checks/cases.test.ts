import { describe, expect, it } from 'vitest';

import { checkRules } from '../../src/rules/ids.ts';
import { selftestCases } from '../../src/selftest/cases.ts';
import { checkSample, ruleFiles } from '../helpers/checks.ts';

describe('selftest cases', () => {
  it.each(selftestCases.map((testCase) => [testCase.name, testCase] as const))(
    '%s',
    (_name, testCase) => {
      expect(ruleFiles(checkSample(testCase))).toEqual(
        testCase.expected.map(({ rule, file }) => `${rule}@${file}`).sort(),
      );
    },
  );

  it('has unique names', () => {
    const names = selftestCases.map((testCase) => testCase.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('has a failure case for every check rule', () => {
    const covered = new Set(
      selftestCases.flatMap((testCase) => testCase.expected.map(({ rule }) => rule)),
    );
    expect(checkRules).toHaveLength(63);
    expect(checkRules.map(({ id }) => id).filter((id) => !covered.has(id))).toEqual([]);
  });
});
