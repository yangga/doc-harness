import { posix } from 'node:path';

import type { FileView } from '../../fs/view.ts';
import type { Problem } from '../../output.ts';
import { headingAnchors, linksOf, readMarkdown } from '../markdown.ts';
import { extensionOf, isExcludedPath } from '../references.ts';

const scheme = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/** The Markdown files whose links are checked. */
export function isDocLinkFile(path: string): boolean {
  if (extensionOf(path) !== 'md' || isExcludedPath(path)) return false;
  return (
    path.startsWith('docs/') ||
    path.startsWith('.agents/skills/') ||
    ['README.md', 'AGENTS.md', 'CLAUDE.md'].includes(path)
  );
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * The repository path a link written in `file` points at, or undefined when it leaves the
 * repository. `/x` is relative to the repository root, as on GitHub.
 */
export function resolveLink(file: string, path: string): string | undefined {
  const joined = path.startsWith('/')
    ? posix.normalize(path.slice(1))
    : posix.join(posix.dirname(file), path);
  const resolved = posix.normalize(joined).replace(/(?<=.)\/$/, '');
  return resolved === '..' || resolved.startsWith('../') ? undefined : resolved;
}

/** Every folder that holds a file, at any depth; the repository root is `.`. */
function directoriesOf(paths: readonly string[]): ReadonlySet<string> {
  const directories = new Set(['.']);
  for (const path of paths) {
    for (let dir = posix.dirname(path); !directories.has(dir); dir = posix.dirname(dir)) {
      directories.add(dir);
    }
  }
  return directories;
}

/** broken-link and broken-anchor over the Markdown files of `files`. */
export function checkDocLinks(files: FileView, targetFiles?: ReadonlySet<string>): Problem[] {
  const directories = directoriesOf(files.paths());
  const anchorCache = new Map<string, ReadonlySet<string>>();
  const anchorsOf = (path: string): ReadonlySet<string> => {
    const cached = anchorCache.get(path) ?? headingAnchors(readMarkdown(files.read(path)));
    anchorCache.set(path, cached);
    return cached;
  };
  const problems: Problem[] = [];
  for (const file of files
    .paths()
    .filter(
      (path) => isDocLinkFile(path) && (targetFiles === undefined || targetFiles.has(path)),
    )) {
    for (const { line, target } of linksOf(readMarkdown(files.read(file)))) {
      if (scheme.test(target)) continue;
      const hash = target.indexOf('#');
      const beforeHash = hash === -1 ? target : target.slice(0, hash);
      // The query (`t.md?plain=1`) does not name a file; GitHub serves the path without it.
      const query = beforeHash.indexOf('?');
      const path = query === -1 ? beforeHash : beforeHash.slice(0, query);
      const anchor = hash === -1 ? '' : decode(target.slice(hash + 1)).toLowerCase();
      const resolved = path === '' ? file : resolveLink(file, decode(path));
      if (resolved === undefined || !(files.exists(resolved) || directories.has(resolved))) {
        problems.push({ file, line, rule: 'broken-link', message: `링크 대상 ${target} 이 없다` });
      } else if (
        anchor !== '' &&
        files.exists(resolved) &&
        extensionOf(resolved) === 'md' &&
        !anchorsOf(resolved).has(anchor)
      ) {
        problems.push({
          file,
          line,
          rule: 'broken-anchor',
          message: `링크 ${target} 의 앵커가 대상 문서에 없다`,
        });
      }
    }
  }
  return problems;
}
