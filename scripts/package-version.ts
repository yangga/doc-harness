import { readFileSync } from 'node:fs';

export function packageVersion(root: string): string {
  const pkg: unknown = JSON.parse(readFileSync(`${root}package.json`, 'utf8'));
  if (
    typeof pkg !== 'object' ||
    pkg === null ||
    !('version' in pkg) ||
    typeof pkg.version !== 'string'
  ) {
    throw new Error('package.json has no version');
  }
  return pkg.version;
}
