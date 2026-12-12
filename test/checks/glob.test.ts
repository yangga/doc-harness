import { describe, expect, it } from 'vitest';

import { defaultConfig } from '../../src/checks/config.ts';
import { globToRegExp } from '../../src/checks/glob.ts';

const matches = (glob: string, path: string): boolean => globToRegExp(glob).test(path);

describe('globToRegExp', () => {
  it('lets * stay inside one path segment', () => {
    expect(matches('src/*.ts', 'src/a.ts')).toBe(true);
    expect(matches('src/*.ts', 'src/x/a.ts')).toBe(false);
  });

  it('lets **/ match zero or more directories', () => {
    expect(matches('**/*.test.*', 'a.test.ts')).toBe(true);
    expect(matches('**/*.test.*', 'src/deep/a.test.ts')).toBe(true);
    expect(matches('**/*.test.*', 'a.ts')).toBe(false);
  });

  it('lets ** match across segments', () => {
    expect(matches('docs/**', 'docs/a/b.md')).toBe(true);
    expect(matches('**', 'any/thing')).toBe(true);
    expect(matches('a**b', 'a/x/b')).toBe(true);
  });

  it('expands {a,b}, also nested', () => {
    expect(matches('**/{test,tests}/**', 'x/tests/a.ts')).toBe(true);
    expect(matches('**/{test,tests}/**', 'x/other/a.ts')).toBe(false);
    expect(matches('f.{a,{b,c}}', 'f.c')).toBe(true);
    expect(matches('f.{a,{b,c}}', 'f.d')).toBe(false);
  });

  it('takes an unmatched brace and regex characters literally', () => {
    expect(matches('a{b', 'a{b')).toBe(true);
    expect(matches('a}b', 'a}b')).toBe(true);
    expect(matches('a,b', 'a,b')).toBe(true);
    expect(matches('a.b+c(1)', 'a.b+c(1)')).toBe(true);
    expect(matches('a.b', 'axb')).toBe(false);
  });

  it('expresses the default testGlobs', () => {
    const isTest = (path: string): boolean =>
      defaultConfig.testGlobs.some((glob) => matches(glob, path));
    for (const path of [
      'a.test.ts',
      'x/a.spec.js',
      'x/a_test.go',
      'x/test_a.py',
      'test/a.ts',
      'a/__tests__/b.ts',
    ]) {
      expect(isTest(path)).toBe(true);
    }
    for (const path of ['src/a.ts', 'src/testing.ts', 'docs/x.md', 'contest/a.ts']) {
      expect(isTest(path)).toBe(false);
    }
  });
});
