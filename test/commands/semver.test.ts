import { describe, expect, it } from 'vitest';
import { compareSemver, parseSemver } from '../../src/commands/semver.ts';

describe('parseSemver', () => {
  it('parses normal versions and zero components', () => {
    expect(parseSemver('0.0.0')).toEqual({ major: 0, minor: 0, patch: 0, prerelease: [] });
    expect(parseSemver('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: [] });
    expect(parseSemver('10.20.30')).toEqual({ major: 10, minor: 20, patch: 30, prerelease: [] });
  });

  it('parses prerelease identifiers with numeric and alphanumeric tokens', () => {
    expect(parseSemver('1.0.0-0')).toEqual({ major: 1, minor: 0, patch: 0, prerelease: [0] });
    expect(parseSemver('1.0.0-alpha.1')).toEqual({
      major: 1,
      minor: 0,
      patch: 0,
      prerelease: ['alpha', 1],
    });
    expect(parseSemver('1.0.0-01a.0-1.--')).toEqual({
      major: 1,
      minor: 0,
      patch: 0,
      prerelease: ['01a', '0-1', '--'],
    });
    expect(parseSemver('0.0.0-dev')).toEqual({
      major: 0,
      minor: 0,
      patch: 0,
      prerelease: ['dev'],
    });
  });

  it('parses valid build metadata and ignores it in parsed fields', () => {
    expect(parseSemver('1.2.3+001')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: [] });
    expect(parseSemver('1.2.3-beta.2+exp.sha.5114f85')).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ['beta', 2],
    });
  });

  it('rejects invalid versions strictly', () => {
    const invalid = [
      '',
      '1',
      '1.2',
      '1.2.3.4',
      'v1.2.3',
      ' 1.2.3',
      '1.2.3 ',
      '1.2.3\n',
      '-1.2.3',
      '1.-2.3',
      '01.2.3',
      '1.02.3',
      '1.2.03',
      '1.0.0-',
      '1.0.0-.alpha',
      '1.0.0-alpha.',
      '1.0.0-alpha..1',
      '1.0.0-01',
      '1.0.0-00',
      '1.0.0-alpha_1',
      '1.0.0+',
      '1.0.0+.build',
      '1.0.0+build.',
      '1.0.0+build..1',
      '1.0.0+build_1',
      '1.0.0+a+b',
      '9007199254740992.0.0',
      '0.9007199254740992.0',
      '0.0.9007199254740992',
      '1.0.0-9007199254740992',
    ];
    for (const raw of invalid) {
      expect(parseSemver(raw), raw).toBeNull();
    }
  });
});

describe('compareSemver', () => {
  it('compares major, minor, and patch numerically including multi-digit numbers', () => {
    expect(compareSemver('0.2.0', '0.10.0')).toBe(-1);
    expect(compareSemver('0.10.0', '0.2.0')).toBe(1);
    expect(compareSemver('1.0.0', '2.0.0')).toBe(-1);
    expect(compareSemver('2.0.0', '1.9.9')).toBe(1);
    expect(compareSemver('1.2.3', '1.2.4')).toBe(-1);
    expect(compareSemver('1.2.4', '1.2.3')).toBe(1);
    expect(compareSemver('1.2.3', '1.2.3')).toBe(0);
  });

  it('orders prerelease and release versions per SemVer 2.0.0 precedence', () => {
    const ordered = [
      '1.0.0-1',
      '1.0.0-2',
      '1.0.0-11',
      '1.0.0-A',
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0-rc.1',
      '1.0.0',
    ];

    for (let i = 0; i < ordered.length; i += 1) {
      const current = ordered[i];
      if (current === undefined) continue;
      expect(compareSemver(current, current), `${current} == ${current}`).toBe(0);
      for (let j = i + 1; j < ordered.length; j += 1) {
        const higher = ordered[j];
        if (higher === undefined) continue;
        expect(compareSemver(current, higher), `${current} < ${higher}`).toBe(-1);
        expect(compareSemver(higher, current), `${higher} > ${current}`).toBe(1);
      }
    }
  });

  it('ignores build metadata during comparison', () => {
    expect(compareSemver('1.0.0+build.1', '1.0.0+build.2')).toBe(0);
    expect(compareSemver('1.0.0-alpha+001', '1.0.0-alpha+002')).toBe(0);
    expect(compareSemver('1.0.0-alpha+z', '1.0.0-beta+a')).toBe(-1);
  });

  it('excludes 0.0.0-dev and invalid versions from comparison', () => {
    expect(compareSemver('0.0.0-dev', '0.1.0')).toBeNull();
    expect(compareSemver('0.1.0', '0.0.0-dev')).toBeNull();
    expect(compareSemver('0.0.0-dev', '0.0.0-dev')).toBeNull();
    expect(compareSemver('invalid', '1.0.0')).toBeNull();
    expect(compareSemver('1.0.0', 'v1.0.0')).toBeNull();
  });
});
