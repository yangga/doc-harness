import type { FileView } from '../fs/view.ts';
import type { Config } from './config.ts';
import { globToRegExp } from './glob.ts';
import { proseLines, readMarkdown, splitLines, type Line } from './markdown.ts';
import { referencePattern } from './patterns.ts';
import { REGISTRY_PATH } from './registry.ts';

/** Paths layout.md leaves out of reference, link, change and stale-code checks. */
const excludedPrefixes = [
  'docs/changes/archive/',
  'docs/policies/_template/',
  '.claude/skills/',
  'tooling/doc-harness/',
];

export function isExcludedPath(path: string): boolean {
  return excludedPrefixes.some((prefix) => path.startsWith(prefix));
}

export function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

export interface FileClassifier {
  /** A file `policy:KEY` is searched in. */
  isReference(path: string): boolean;
  isTest(path: string): boolean;
  /** A reference file that is not Markdown, not a test and not under docs/. */
  isCode(path: string): boolean;
}

/** The registry is data, not a place that refers to policies, so it is never a reference file. */
export function fileClassifier(config: Config): FileClassifier {
  const extensions = new Set(config.referenceExtensions);
  const testGlobs = config.testGlobs.map(globToRegExp);
  const isReference = (path: string): boolean =>
    extensions.has(extensionOf(path)) && !isExcludedPath(path) && path !== REGISTRY_PATH;
  const isTest = (path: string): boolean =>
    isReference(path) && testGlobs.some((glob) => glob.test(path));
  return {
    isReference,
    isTest,
    isCode: (path) =>
      isReference(path) && extensionOf(path) !== 'md' && !isTest(path) && !path.startsWith('docs/'),
  };
}

export interface Reference {
  readonly file: string;
  readonly line: number;
  /** The text after `policy:`. */
  readonly value: string;
}

/** The lines of a reference file whose `policy:` counts: Markdown minus comments, code blocks and code spans. */
function referenceLines(path: string, content: string): readonly Line[] {
  return extensionOf(path) === 'md' ? proseLines(readMarkdown(content)) : splitLines(content);
}

/** Every `policy:VALUE` in the reference files of `files`. */
export function findReferences(files: FileView, config: Config): readonly Reference[] {
  const classify = fileClassifier(config);
  const references: Reference[] = [];
  for (const file of files.paths().filter((path) => classify.isReference(path))) {
    for (const line of referenceLines(file, files.read(file))) {
      for (const match of line.text.matchAll(referencePattern)) {
        const value = match[1];
        if (value !== undefined) references.push({ file, line: line.number, value });
      }
    }
  }
  return references;
}
