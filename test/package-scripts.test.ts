import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const pkg: unknown = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function scripts(): Record<string, string> {
  if (typeof pkg === 'object' && pkg !== null && 'scripts' in pkg) {
    const value = pkg.scripts;
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      );
    }
  }
  throw new Error('package.json has no scripts');
}

// `check` lists the tool commands itself so that `pnpm gen` runs once; package.json cannot carry
// a comment saying so. This keeps its flags from drifting away from the single-step scripts.
it('runs the same commands in check as the single-step scripts, in order', () => {
  const all = scripts();
  const steps = (all.check ?? '').split(' && ');
  const expected = [
    'pnpm gen',
    ...['typecheck', 'lint', 'format:check', 'test', 'build', 'smoke'].flatMap((name) =>
      (all[name] ?? `<no ${name}>`).split(' && ').filter((step) => step !== 'pnpm gen'),
    ),
  ];
  expect(steps).toEqual(expected);
});
