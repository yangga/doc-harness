import { describe, expect, it } from 'vitest';
import { GitError, toGitError } from '../../src/fs/git.ts';

function execError(fields: Record<string, unknown>): Error {
  return Object.assign(new Error('Command failed'), fields);
}

describe('toGitError', () => {
  it('quotes the last fatal: line, not a warning or hint before it', () => {
    const error = toGitError(
      execError({ status: 128, stderr: 'warning: a\nhint: b\nfatal: real reason\n' }),
      '/repo',
      ['rev-parse'],
    );
    expect(error).toBeInstanceOf(GitError);
    expect(error).toHaveProperty('status', 128);
    expect(error).toHaveProperty(
      'message',
      'git rev-parse failed in /repo (exit 128): fatal: real reason',
    );
  });

  it('falls back to the first stderr line, then to no detail', () => {
    expect(
      toGitError(execError({ status: 1, stderr: 'oops\nmore\n' }), '/r', ['x']),
    ).toHaveProperty('message', 'git x failed in /r (exit 1): oops');
    expect(
      toGitError(execError({ status: 1, stderr: Buffer.from('') }), '/r', ['x']),
    ).toHaveProperty('message', 'git x failed in /r (exit 1)');
  });

  it('keeps errors that are not an exit status as they are, even with status set', () => {
    // Node sets status 0 on ENOBUFS (output over maxBuffer); it must not read as "exit 0" or,
    // with status 1, as tryGit's "no such commit".
    for (const status of [0, 1]) {
      const enobufs = execError({ code: 'ENOBUFS', status });
      expect(toGitError(enobufs, '/r', ['ls-files'])).toBe(enobufs);
    }
    const killed = execError({ status: null, signal: 'SIGTERM' });
    expect(toGitError(killed, '/r', ['ls-files'])).toBe(killed);
    expect(toGitError('text', '/r', [])).toBe('text');
  });
});
