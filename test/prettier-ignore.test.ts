import { fileURLToPath } from 'node:url';
import { getFileInfo } from 'prettier';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const ignorePath = `${root}.prettierignore`;

async function ignored(path: string): Promise<boolean> {
  return (await getFileInfo(`${root}${path}`, { ignorePath })).ignored;
}

// Review M4: an unanchored `selftest` also skipped src/selftest and test/selftest.
it('leaves only the top-level selftest sample out of the format check', async () => {
  expect(await ignored('selftest/project/src/greet.ts')).toBe(true);
  expect(await ignored('src/selftest/cases.ts')).toBe(false);
  expect(await ignored('test/selftest/run.test.ts')).toBe(false);
});
