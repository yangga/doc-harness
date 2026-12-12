import { createHash } from 'node:crypto';

import {
  isBlank,
  readMarkdown,
  sectionHeadingOf,
  type Line,
  type MarkdownLine,
} from '../markdown.ts';

interface RulesSection {
  /** The `## 규칙` heading line, when the body has one. */
  readonly heading: Line | undefined;
  /**
   * The lines after it up to the next `## ` heading outside a code fence, or the end of the
   * file, with HTML comments outside code removed and the lines that held only comment left out.
   */
  readonly lines: readonly Line[];
}

const isHeading = (line: MarkdownLine): boolean =>
  line.code === undefined && sectionHeadingOf(line.text) !== undefined;

function locateRules(content: string): RulesSection {
  const lines = readMarkdown(content);
  const start = lines.findIndex(
    (line) => line.code === undefined && sectionHeadingOf(line.text) === '규칙',
  );
  if (start === -1) return { heading: undefined, lines: [] };
  let end = start + 1;
  for (; end < lines.length; end += 1) {
    const line = lines[end];
    if (line === undefined || isHeading(line)) break;
  }
  const kept = lines
    .slice(start + 1, end)
    .filter((line) => !(line.commented && isBlank(line.text)));
  return { heading: lines[start], lines: kept };
}

/** The line of the `## 규칙` heading of a policy body, or undefined. */
export function rulesHeadingLine(body: string): number | undefined {
  return locateRules(body).heading?.number;
}

/**
 * The text `rulesHash` hashes (lifecycle.md, `rulesHash`): the section after `## 규칙` as
 * `readMarkdown` reads it (HTML comments outside code blocks and code spans removed; a line that
 * held only comment disappears, a blank line inside a multi-line comment too), trailing spaces and
 * tabs stripped, blank runs collapsed to one and leading and trailing blank lines dropped, joined
 * with `\n`. A body without the section gives the empty text.
 */
export function rulesText(body: string): string {
  const kept: string[] = [];
  for (const { text } of locateRules(body).lines) {
    const line = text.replace(/[ \t]+$/, '');
    if (line !== '' || (kept.length > 0 && kept.at(-1) !== '')) kept.push(line);
  }
  if (kept.at(-1) === '') kept.pop();
  return kept.join('\n');
}

/**
 * The `rulesHash` of a policy body (lifecycle.md, `rulesHash`): `sha256:` and the lower-case hex
 * SHA-256 of the UTF-8 bytes of `rulesText`. Frozen (2026-12-07, owner): the result does not change.
 */
export function rulesHash(body: string): string {
  return `sha256:${createHash('sha256').update(rulesText(body), 'utf8').digest('hex')}`;
}
