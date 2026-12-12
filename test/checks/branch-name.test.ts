import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';

import { describe, expect, it } from 'vitest';

import { isBaseRefName, isGitBranchName } from '../../src/checks/branch-name.ts';
import { testEnv } from '../helpers/git.ts';

const names = [
  'main',
  'feature/x',
  'release-1.0',
  'a/b/c',
  '한글/브랜치',
  'a.b',
  'v1.2.3',
  'x@y',
  'a@',
  '',
  '@',
  '@{',
  'a@{b',
  '@{-1}',
  '-x',
  'a b',
  'a\tb',
  'a\u007fb',
  'a\u0001b',
  'a~1',
  'a^',
  'a:b',
  'a?',
  'a*',
  'a[',
  'a\\b',
  'a..b',
  '..',
  '.hidden',
  'a/.hidden',
  'a.lock',
  'a.lock/b',
  'a/b.lock',
  'a.',
  'a/',
  '/a',
  'a//b',
  'HEAD',
  'origin/main',
  'refs/heads/main',
  'main~1',
  '.',
  '/',
  'a/.',
  'a.lock.b',
  'lock',
  '{x}',
  'a,b',
];

function gitAccepts(name: string): boolean {
  try {
    execFileSync('git', ['check-ref-format', '--branch', name], {
      cwd: tmpdir(),
      env: { ...testEnv },
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

describe('isGitBranchName', () => {
  it.each(names)('agrees with git check-ref-format --branch on %j', (name) => {
    expect(isGitBranchName(name)).toBe(gitAccepts(name));
  });
});

describe('isBaseRefName', () => {
  it('rejects what the base ref lookup would resolve to something else', () => {
    for (const name of ['HEAD', 'origin/main', 'refs/heads/main', 'x@y', 'main~1', '']) {
      expect(isBaseRefName(name), name).toBe(false);
    }
  });

  it('accepts plain branch names', () => {
    for (const name of ['main', 'develop', 'release/1.0', 'originx', 'heads/main']) {
      expect(isBaseRefName(name), name).toBe(true);
    }
  });
});
