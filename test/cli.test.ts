import { describe, expect, it } from 'vitest';

import { dispatch, ExitCode, run } from '../src/cli.ts';
import { createIo } from './helpers/io.ts';

describe('dispatch', () => {
  it('returns the handler exit code and passes remaining args', async () => {
    const { io } = createIo();
    const seen: (readonly string[])[] = [];
    const table = {
      go: (args: readonly string[]) => {
        seen.push(args);
        return Promise.resolve(ExitCode.internal);
      },
    };
    expect(await dispatch(table, ['go', 'a', 'b'], io)).toBe(2);
    expect(seen).toEqual([['a', 'b']]);
    expect(await dispatch({ ok: () => Promise.resolve(ExitCode.violation) }, ['ok'], io)).toBe(1);
  });

  it('returns 2 with usage when no command is given', async () => {
    const { io, err } = createIo();
    expect(await dispatch({}, [], io)).toBe(2);
    expect(err()).toContain('usage');
  });

  it('returns 2 for an unknown command', async () => {
    const { io, err } = createIo();
    expect(await dispatch({}, ['foo'], io)).toBe(2);
    expect(err()).toContain("unknown command 'foo'");
  });

  it('does not resolve inherited properties as commands', async () => {
    const { io, err } = createIo();
    expect(await dispatch({}, ['toString'], io)).toBe(2);
    expect(err()).toContain('unknown command');
  });

  it('returns 2 with the message when a handler throws', async () => {
    const { io, err } = createIo();
    const table = { boom: () => Promise.reject(new Error('kaput')) };
    expect(await dispatch(table, ['boom'], io)).toBe(2);
    expect(err()).toContain('boom: kaput');
  });
});

describe('run', () => {
  it('runs rules from the real command table', async () => {
    const { io, out, err } = createIo();
    expect(await run(['rules'], io)).toBe(ExitCode.ok);
    expect(
      out()
        .split('\n')
        .filter((line) => line !== ''),
    ).toHaveLength(70);
    expect(err()).toBe('');
  });

  it('prints the build values for --version', async () => {
    const { io, out, err } = createIo();
    expect(await run(['--version'], io)).toBe(ExitCode.ok);
    expect(out()).toBe('0.0.0-dev 0.0.0-dev\n');
    expect(err()).toBe('');
    const extra = createIo();
    expect(await run(['--version', 'x'], extra.io)).toBe(ExitCode.internal);
    expect(extra.err()).toBe('usage: dh --version\n');
  });

  it('rejects an unknown command', async () => {
    const { io } = createIo();
    expect(await run(['foo'], io)).toBe(2);
  });

  it('dispatches hook from the real command table', async () => {
    const { io, out, err } = createIo();
    expect(await run(['hook'], io)).toBe(ExitCode.violation);
    expect(out()).toBe('');
    expect(err()).toContain('usage: dh hook');
  });

  it('dispatches upgrade from the real command table and validates usage', async () => {
    const { io, out, err } = createIo();
    expect(await run(['upgrade', '--unknown'], io)).toBe(ExitCode.internal);
    expect(out()).toBe('');
    expect(err()).toBe('usage: dh upgrade [<dir>] [--dry-run] [--allow-downgrade]\n');
  });
});
