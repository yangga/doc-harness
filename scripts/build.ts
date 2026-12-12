import { chmodSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { packageVersion } from './package-version.ts';
import { sourceCommit } from './source-commit.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const outfile = `${root}dist/dh.mjs`;

const injected = { version: packageVersion(root), sourceCommit: sourceCommit(root) };

await build({
  entryPoints: [`${root}src/main.ts`],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  charset: 'utf8',
  banner: { js: '#!/usr/bin/env node' },
  outfile,
  define: {
    __DH_VERSION__: JSON.stringify(injected.version),
    __DH_SOURCE_COMMIT__: JSON.stringify(injected.sourceCommit),
  },
});
chmodSync(outfile, 0o755);
// What the build injected, so the smoke step compares with it instead of recomputing later.
writeFileSync(`${root}dist/build-info.json`, `${JSON.stringify(injected, null, 2)}\n`);
