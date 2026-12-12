import { embeddedFiles } from '../embedded/files.ts';

const prefix = 'selftest/project/';

/** The built-in sample project: embedded `selftest/project/**` without the prefix. */
export const sampleFiles: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(embeddedFiles)
    .filter(([path]) => path.startsWith(prefix))
    .map(([path, content]) => [path.slice(prefix.length), content]),
);
