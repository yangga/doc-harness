import { expect, it } from 'vitest';

import { sourceCommit, version } from '../src/build-info.ts';

it('falls back to 0.0.0-dev without injected defines', () => {
  expect(version).toBe('0.0.0-dev');
  expect(sourceCommit).toBe('0.0.0-dev');
});
