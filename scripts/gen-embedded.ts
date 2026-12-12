import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { renderEmbedded } from './embedded-source.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
mkdirSync(`${root}src/embedded`, { recursive: true });
writeFileSync(`${root}src/embedded/files.ts`, renderEmbedded(root));
