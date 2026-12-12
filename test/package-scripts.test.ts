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
    ...['typecheck', 'lint', 'format:check', 'test', 'build', 'smoke', 'smoke:pack'].flatMap(
      (name) => (all[name] ?? `<no ${name}>`).split(' && ').filter((step) => step !== 'pnpm gen'),
    ),
  ];
  expect(steps).toEqual(expected);
});

it('declares installable CLI packaging metadata and lifecycle scripts', () => {
  const all = scripts();
  expect(all.postinstall).toBeUndefined();
  expect(all.prepare).toBe('node scripts/gen-embedded.ts');
  expect(all.prepack).toBe('node scripts/gen-embedded.ts && node scripts/build.ts');
  expect(all.prepublishOnly).toBe('pnpm check');

  if (typeof pkg !== 'object' || pkg === null) {
    throw new Error('package.json is not an object');
  }
  expect('private' in pkg ? pkg.private : undefined).toBeUndefined();
  expect('license' in pkg ? pkg.license : undefined).toBe('MIT');
  expect('bin' in pkg ? pkg.bin : undefined).toEqual({ 'doc-harness': 'dist/dh.mjs' });
  expect('files' in pkg ? pkg.files : undefined).toEqual(['dist/dh.mjs', 'README.md', 'LICENSE']);
  expect('publishConfig' in pkg ? pkg.publishConfig : undefined).toEqual({ access: 'public' });
});
