import { describe, expect, it } from 'vitest';

import { dispatch, ExitCode } from '../../src/cli.ts';
import { rulesCommand } from '../../src/commands/rules.ts';
import { checkRules, doctorItems } from '../../src/rules/ids.ts';
import { createIo } from '../helpers/io.ts';

describe('rules command', () => {
  it('prints 63 core lines then 7 doctor lines and exits 0', async () => {
    const { io, out, err } = createIo();
    expect(await dispatch({ rules: rulesCommand }, ['rules'], io)).toBe(ExitCode.ok);
    const text = out();
    expect(text.endsWith('\n')).toBe(true);
    const lines = text.slice(0, -1).split('\n');
    expect(lines).toHaveLength(70);
    expect(lines.map((line) => line.split('\t')[0])).toEqual(
      [...checkRules, ...doctorItems].map((rule) => rule.id),
    );
    expect(lines.every((line) => /^[a-z-]+\t\S/.test(line))).toBe(true);
    expect(lines.slice(63).every((line) => line.startsWith('doctor-'))).toBe(true);
    expect(err()).toBe('');
  });

  it('rejects extra arguments with usage and exit 2', async () => {
    const { io, out, err } = createIo();
    expect(await dispatch({ rules: rulesCommand }, ['rules', '--bogus'], io)).toBe(
      ExitCode.internal,
    );
    expect(out()).toBe('');
    expect(err()).toBe('usage: dh rules\n');
  });
});
