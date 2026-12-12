import { posix } from 'node:path';

import { resolveLink } from '../checks/doc-links/index.ts';
import {
  indentOf,
  isBlank,
  maskFences,
  metaBlock,
  metaOf,
  readMarkdown,
  splitLines,
  titleOf,
} from '../checks/markdown.ts';
import { referencePattern } from '../checks/patterns.ts';
import { decisionTableOf, isNone, questionTableOf } from '../checks/policies/docs.ts';
import { extensionOf } from '../checks/references.ts';
import type { PolicyStatus } from '../checks/registry.ts';
import { formatTableRow } from './input.ts';

const escapable = /^[!-/:-@[-`{-~]$/;
const externalScheme = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const linkDestTail = /\((\s*)(<[^>]*>|[^)\s]+)((?:\s+(?:"[^"]*"|'[^']*'))?\s*)\)/y;

interface RawLine {
  readonly text: string;
  readonly eol: string;
}

function splitPreservingEol(content: string): readonly RawLine[] {
  const result: RawLine[] = [];
  let start = 0;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charAt(i);
    if (ch === '\r') {
      const eol = content.charAt(i + 1) === '\n' ? '\r\n' : '\r';
      result.push({ text: content.slice(start, i), eol });
      i += eol.length - 1;
      start = i + 1;
    } else if (ch === '\n') {
      result.push({ text: content.slice(start, i), eol: '\n' });
      start = i + 1;
    }
  }
  if (start < content.length) {
    result.push({ text: content.slice(start), eol: '' });
  }
  return result;
}

function toMutableLines(content: string): { lines: string[]; trailingNewline: boolean } {
  const trailingNewline = content.endsWith('\n') || content.endsWith('\r');
  const lines = splitLines(content).map((line) => line.text);
  return { lines, trailingNewline };
}

function joinLines(lines: readonly string[], trailingNewline: boolean): string {
  return lines.join('\n') + (trailingNewline ? '\n' : '');
}

function backtickRun(text: string, start: number): number {
  let index = start;
  while (index < text.length && text.charAt(index) === '`') index += 1;
  return index - start;
}

function codeSpanEnd(text: string, start: number, length: number): number | undefined {
  let index = start + length;
  while (index < text.length) {
    const next = text.indexOf('`', index);
    if (next === -1) return undefined;
    const run = backtickRun(text, next);
    if (run === length) return next + run;
    index = next + run;
  }
  return undefined;
}

function findMultiLineCommentClose(
  rawLines: readonly RawLine[],
  first: number,
  start: number,
  indent: number,
): { readonly line: number; readonly column: number } | undefined {
  const firstLine = rawLines[first];
  const same = firstLine !== undefined ? firstLine.text.indexOf('-->', start + 2) : -1;
  if (same !== -1) return { line: first, column: same + 3 };
  for (const [offset, rawLine] of rawLines.slice(first + 1).entries()) {
    const { text } = rawLine;
    if (indent > 0 && !isBlank(text) && indentOf(text) < indent) return undefined;
    const close = text.indexOf('-->');
    if (close !== -1) return { line: first + 1 + offset, column: close + 3 };
  }
  return undefined;
}

function mapMarkdownLines(content: string, transformLine: (text: string) => string): string {
  if (content === '') return '';
  const rawLines = splitPreservingEol(content);
  const mdLines = readMarkdown(content);
  let out = '';
  let skipUntil = 0;

  for (const [index, rawLine] of rawLines.entries()) {
    if (index < skipUntil) continue;
    if (mdLines[index]?.code !== undefined) {
      out += rawLine.text + rawLine.eol;
      continue;
    }

    const lead = rawLine.text.length - rawLine.text.replace(/^[ \t]*/, '').length;
    if (rawLine.text.startsWith('<!--', lead)) {
      const close = findMultiLineCommentClose(rawLines, index, lead, indentOf(rawLine.text));
      if (close !== undefined && close.line > index) {
        out += rawLine.text + rawLine.eol;
        for (const midLine of rawLines.slice(index + 1, close.line)) {
          out += midLine.text + midLine.eol;
        }
        const endLine = rawLines[close.line];
        if (endLine !== undefined) {
          out += endLine.text.slice(0, close.column);
          out += transformLine(endLine.text.slice(close.column));
          out += endLine.eol;
        }
        skipUntil = close.line + 1;
        continue;
      }
    }

    out += transformLine(rawLine.text) + rawLine.eol;
  }

  return out;
}

interface LineSegment {
  readonly kind: 'prose' | 'skip';
  readonly text: string;
}

function splitProseSegments(text: string): readonly LineSegment[] {
  const segments: LineSegment[] = [];
  let column = 0;
  let proseStart = 0;

  const flush = (end: number): void => {
    if (end > proseStart) segments.push({ kind: 'prose', text: text.slice(proseStart, end) });
    proseStart = end;
  };

  while (column < text.length) {
    if (text.startsWith('<!--', column)) {
      const close = text.indexOf('-->', column + 2);
      if (close !== -1) {
        flush(column);
        segments.push({ kind: 'skip', text: text.slice(column, close + 3) });
        column = close + 3;
        proseStart = column;
        continue;
      }
      column += 4;
      continue;
    }

    if (text.charAt(column) === '\\' && escapable.test(text.charAt(column + 1))) {
      column += 2;
      continue;
    }

    const run = backtickRun(text, column);
    if (run > 0) {
      const end = codeSpanEnd(text, column, run);
      if (end !== undefined) {
        flush(column);
        segments.push({ kind: 'skip', text: text.slice(column, end) });
        column = end;
        proseStart = column;
      } else {
        column += run;
      }
      continue;
    }

    column += 1;
  }

  flush(text.length);
  return segments;
}

function replaceReferencesInMarkdownLine(
  text: string,
  replacements: ReadonlyMap<string, string>,
  onReplace: () => void,
): string {
  const segments = splitProseSegments(text);
  const proseSpans: {
    readonly segmentIndex: number;
    readonly start: number;
    readonly end: number;
  }[] = [];
  let joinedProse = '';
  for (const [index, segment] of segments.entries()) {
    if (segment.kind !== 'prose') continue;
    const start = joinedProse.length;
    joinedProse += segment.text;
    proseSpans.push({ segmentIndex: index, start, end: joinedProse.length });
  }
  if (proseSpans.length === 0) return text;

  const editsBySegment = new Map<
    number,
    { readonly start: number; readonly end: number; readonly replacement: string }[]
  >();
  for (const match of joinedProse.matchAll(referencePattern)) {
    const key = match[1];
    const matchStart = match.index;
    if (key === undefined) continue;
    const next = replacements.get(key);
    if (next === undefined || next === key) continue;
    const matchEnd = matchStart + match[0].length;
    const span = proseSpans.find((item) => matchStart >= item.start && matchEnd <= item.end);
    if (span === undefined) continue;
    const list = editsBySegment.get(span.segmentIndex) ?? [];
    list.push({
      start: matchStart - span.start,
      end: matchEnd - span.start,
      replacement: `policy:${next}`,
    });
    editsBySegment.set(span.segmentIndex, list);
    onReplace();
  }

  if (editsBySegment.size === 0) return text;

  let out = '';
  for (const [index, segment] of segments.entries()) {
    const edits = editsBySegment.get(index);
    if (edits === undefined) {
      out += segment.text;
      continue;
    }
    let cursor = 0;
    for (const edit of edits) {
      out += segment.text.slice(cursor, edit.start) + edit.replacement;
      cursor = edit.end;
    }
    out += segment.text.slice(cursor);
  }
  return out;
}

export function appendPolicyDecisionRow(
  content: string,
  row: readonly [string, string, string, string],
): string | null {
  const { body } = metaBlock(readMarkdown(content));
  const [, delimiter] = body;
  const table = decisionTableOf(body);
  if (table === undefined || table.trailing.length > 0 || delimiter === undefined) return null;
  const afterLine = table.rows.at(-1)?.number ?? delimiter.number;
  const { lines, trailingNewline } = toMutableLines(content);
  lines.splice(afterLine, 0, formatTableRow(row));
  return joinLines(lines, trailingNewline);
}

export function appendChangeDecisionRow(
  content: string,
  row: readonly [string, string, string, string],
): string | null {
  const body = readMarkdown(content)
    .filter((line) => line.text.trim() !== '')
    .map((line) => ({ ...line, text: line.text.trim() }));
  const { lines, trailingNewline } = toMutableLines(content);
  const [first, second] = body;
  if (isNone(body) && first !== undefined) {
    lines.splice(
      first.number - 1,
      1,
      '| 날짜 | 결정 | 결정자 | 근거 |',
      '| ---- | ---- | ------ | ---- |',
      formatTableRow(row),
    );
    return joinLines(lines, trailingNewline);
  }
  const table = decisionTableOf(body);
  if (table === undefined || table.trailing.length > 0 || second === undefined) return null;
  const afterLine = table.rows.at(-1)?.number ?? second.number;
  lines.splice(afterLine, 0, formatTableRow(row));
  return joinLines(lines, trailingNewline);
}

export type RemoveQuestionResult =
  | { readonly ok: true; readonly content: string; readonly remaining: number }
  | { readonly ok: false; readonly reason: string };

export function removeQuestionRow(content: string, questionNumber: string): RemoveQuestionResult {
  const { body } = metaBlock(readMarkdown(content));
  if (isNone(body)) {
    return { ok: false, reason: `질문 번호 "${questionNumber}" 을(를) 찾을 수 없다` };
  }
  const [header] = body;
  const table = questionTableOf(body);
  if (table === undefined || table.trailing.length > 0 || header === undefined) {
    return { ok: false, reason: '미결 질문 표 형식이 올바르지 않다' };
  }
  const matched = table.rows.find((row) => row.cells[0] === questionNumber);
  if (matched === undefined) {
    return { ok: false, reason: `질문 번호 "${questionNumber}" 을(를) 찾을 수 없다` };
  }
  const { lines, trailingNewline } = toMutableLines(content);
  const remaining = table.rows.length - 1;
  if (remaining === 0) {
    lines.splice(header.number - 1, matched.number - header.number + 1, '없음');
  } else {
    lines.splice(matched.number - 1, 1);
  }
  return { ok: true, content: joinLines(lines, trailingNewline), remaining };
}

export interface PolicyBodyMetaUpdates {
  readonly key?: string;
  readonly status?: PolicyStatus;
  readonly approvalDate?: string | null;
  readonly effectiveDate?: string | null;
}

function findMetaLineIndex(
  lines: readonly string[],
  commented: readonly boolean[],
  limit: number,
  name: string,
): number {
  for (const [i, text] of lines.slice(0, limit).entries()) {
    if (commented[i] === true) continue;
    const found = metaOf({ number: i + 1, text });
    if (found?.name === name) return i;
  }
  return -1;
}

function lastMetaLineIndex(
  lines: readonly string[],
  commented: readonly boolean[],
  limit: number,
): number {
  let last = -1;
  for (const [i, text] of lines.slice(0, limit).entries()) {
    if (commented[i] === true) continue;
    if (metaOf({ number: i + 1, text }) !== undefined) last = i;
  }
  return last;
}

export function updatePolicyBodyMeta(content: string, updates: PolicyBodyMetaUpdates): string {
  const mdLines = maskFences(readMarkdown(content));
  const title = titleOf(mdLines);
  const firstSection = mdLines.find((line) => line.text.startsWith('## '));
  const { lines, trailingNewline } = toMutableLines(content);
  const commented = mdLines.map((line) => line.commented && line.text.trim() === '');
  let limit = firstSection === undefined ? lines.length : firstSection.number - 1;

  if (updates.key !== undefined) {
    const newKey = updates.key;
    if (title !== undefined) {
      const titleText = lines[title.number - 1];
      if (titleText !== undefined) {
        lines[title.number - 1] = titleText.replace(/^#\s+\S+\.\s+/, () => `# ${newKey}. `);
      }
    }
    const keyIndex = findMetaLineIndex(lines, commented, limit, '키');
    if (keyIndex !== -1) lines[keyIndex] = `- 키: ${newKey}`;
  }

  if (updates.status !== undefined) {
    const statusIndex = findMetaLineIndex(lines, commented, limit, '상태');
    if (statusIndex !== -1) lines[statusIndex] = `- 상태: ${updates.status}`;
  }

  if (updates.approvalDate !== undefined) {
    const existing = findMetaLineIndex(lines, commented, limit, '승인일');
    if (updates.approvalDate === null) {
      if (existing !== -1) {
        lines.splice(existing, 1);
        commented.splice(existing, 1);
        limit -= 1;
      }
    } else if (existing !== -1) {
      lines[existing] = `- 승인일: ${updates.approvalDate}`;
    } else {
      const anchor = findMetaLineIndex(lines, commented, limit, '결정 기록');
      const insertAt = anchor !== -1 ? anchor + 1 : lastMetaLineIndex(lines, commented, limit) + 1;
      lines.splice(insertAt, 0, `- 승인일: ${updates.approvalDate}`);
      commented.splice(insertAt, 0, false);
      limit += 1;
    }
  }

  if (updates.effectiveDate !== undefined) {
    const existing = findMetaLineIndex(lines, commented, limit, '시행일');
    if (updates.effectiveDate === null) {
      if (existing !== -1) {
        lines.splice(existing, 1);
        commented.splice(existing, 1);
      }
    } else if (existing !== -1) {
      lines[existing] = `- 시행일: ${updates.effectiveDate}`;
    } else {
      const approved = findMetaLineIndex(lines, commented, limit, '승인일');
      const decision = findMetaLineIndex(lines, commented, limit, '결정 기록');
      const insertAt =
        approved !== -1
          ? approved + 1
          : decision !== -1
            ? decision + 1
            : lastMetaLineIndex(lines, commented, limit) + 1;
      lines.splice(insertAt, 0, `- 시행일: ${updates.effectiveDate}`);
      commented.splice(insertAt, 0, false);
    }
  }

  return joinLines(lines, trailingNewline);
}

export function updateCompanionKey(content: string, oldKey: string, newKey: string): string {
  const mdLines = readMarkdown(content);
  const title = titleOf(mdLines);
  const { meta } = metaBlock(mdLines);
  const { lines, trailingNewline } = toMutableLines(content);

  if (title !== undefined) {
    const titleText = lines[title.number - 1];
    const prefix = `# ${oldKey} `;
    if (titleText?.startsWith(prefix) === true) {
      const suffix = titleText.slice(prefix.length);
      if (suffix.trim() === '미결 질문' || suffix.trim() === '결정 기록') {
        lines[title.number - 1] = `# ${newKey} ${suffix}`;
      }
    }
  }

  const policyMeta = meta.get('정책');
  if (policyMeta !== undefined) {
    const metaText = lines[policyMeta.number - 1];
    if (metaText !== undefined) {
      const match = /^(- 정책:\s*)\[/.exec(metaText);
      if (match?.[1] !== undefined) {
        const afterBracket = metaText.slice(match[0].length);
        const keyPrefix = `${oldKey}. `;
        if (afterBracket.startsWith(keyPrefix)) {
          lines[policyMeta.number - 1] =
            `${match[1]}[${newKey}. ${afterBracket.slice(keyPrefix.length)}`;
        }
      }
    }
  }

  return joinLines(lines, trailingNewline);
}

export function replaceReferencesInText(
  path: string,
  content: string,
  replacements: ReadonlyMap<string, string>,
): { readonly content: string; readonly count: number } {
  if (replacements.size === 0) return { content, count: 0 };
  let count = 0;
  const replaceChunk = (chunk: string): string =>
    chunk.replace(referencePattern, (match, key: string) => {
      const next = replacements.get(key);
      if (next === undefined || next === key) return match;
      count += 1;
      return `policy:${next}`;
    });

  const updated =
    extensionOf(path) === 'md'
      ? mapMarkdownLines(content, (line) =>
          replaceReferencesInMarkdownLine(line, replacements, () => {
            count += 1;
          }),
        )
      : replaceChunk(content);
  return { content: updated, count };
}

function decodeUri(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function findMatchingBracket(text: string, openIndex: number): number {
  let depth = 1;
  let i = openIndex + 1;
  while (i < text.length) {
    if (text.startsWith('<!--', i)) {
      const close = text.indexOf('-->', i + 2);
      if (close !== -1) {
        i = close + 3;
        continue;
      }
      i += 4;
      continue;
    }
    if (text.charAt(i) === '\\' && escapable.test(text.charAt(i + 1))) {
      i += 2;
      continue;
    }
    const run = backtickRun(text, i);
    if (run > 0) {
      const end = codeSpanEnd(text, i, run);
      i = end ?? i + run;
      continue;
    }
    const ch = text.charAt(i);
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

const utf8Encoder = new TextEncoder();

function encodePathSegment(segment: string, angled: boolean): string {
  const pattern = angled ? /[%#?<>]/g : /[%#?()\s]/g;
  return segment.replace(pattern, (char) =>
    Array.from(
      utf8Encoder.encode(char),
      (byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`,
    ).join(''),
  );
}

function rewriteTarget(
  rawTarget: string,
  docOldPath: string,
  docNewPath: string,
  resolveTarget: (resolvedOldPath: string) => string | undefined,
): string | undefined {
  const angled = rawTarget.startsWith('<') && rawTarget.endsWith('>');
  const target = angled ? rawTarget.slice(1, -1) : rawTarget;
  if (externalScheme.test(target)) return undefined;

  const hash = target.indexOf('#');
  const beforeHash = hash === -1 ? target : target.slice(0, hash);
  const hashPart = hash === -1 ? '' : target.slice(hash);
  const query = beforeHash.indexOf('?');
  const pathPart = query === -1 ? beforeHash : beforeHash.slice(0, query);
  const queryPart = query === -1 ? '' : beforeHash.slice(query);
  if (pathPart === '') return undefined;

  const decodedPath = decodeUri(pathPart);
  const resolvedOld = resolveLink(docOldPath, decodedPath);
  if (resolvedOld === undefined) return undefined;

  const targetNew = resolveTarget(resolvedOld) ?? resolvedOld;
  if (resolveLink(docNewPath, decodedPath) === targetNew) return undefined;

  const hadTrailingSlash = pathPart.endsWith('/');
  let newPath: string;
  if (pathPart.startsWith('/')) {
    newPath = targetNew === '.' ? '/' : `/${targetNew}`;
  } else {
    newPath = posix.relative(posix.dirname(docNewPath), targetNew);
    if (newPath === '') newPath = '.';
  }
  if (hadTrailingSlash && !newPath.endsWith('/')) {
    newPath = `${newPath}/`;
  }
  newPath = newPath
    .split('/')
    .map((segment) => encodePathSegment(segment, angled))
    .join('/');

  const newTarget = `${newPath}${queryPart}${hashPart}`;
  return angled ? `<${newTarget}>` : newTarget;
}

function rewriteInlineLinksInSegment(
  text: string,
  docOldPath: string,
  docNewPath: string,
  resolveTarget: (resolvedOldPath: string) => string | undefined,
  onRewrite: () => void,
): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('<!--', i)) {
      const close = text.indexOf('-->', i + 2);
      if (close !== -1) {
        out += text.slice(i, close + 3);
        i = close + 3;
        continue;
      }
      out += '<!--';
      i += 4;
      continue;
    }
    if (text.charAt(i) === '\\' && escapable.test(text.charAt(i + 1))) {
      out += text.slice(i, i + 2);
      i += 2;
      continue;
    }
    const run = backtickRun(text, i);
    if (run > 0) {
      const end = codeSpanEnd(text, i, run);
      const next = end ?? i + run;
      out += text.slice(i, next);
      i = next;
      continue;
    }
    const isImage = text.charAt(i) === '!' && text.charAt(i + 1) === '[';
    const isLink = text.charAt(i) === '[';
    if (isImage || isLink) {
      const openBracket = isImage ? i + 1 : i;
      const closeBracket = findMatchingBracket(text, openBracket);
      if (closeBracket !== -1 && text.charAt(closeBracket + 1) === '(') {
        linkDestTail.lastIndex = closeBracket + 1;
        const match = linkDestTail.exec(text);
        if (match?.[1] !== undefined && match[2] !== undefined && match[3] !== undefined) {
          const endIndex = linkDestTail.lastIndex;
          const [, leading, rawTarget, trailing] = match;
          const inner = rewriteInlineLinksInSegment(
            text.slice(openBracket + 1, closeBracket),
            docOldPath,
            docNewPath,
            resolveTarget,
            onRewrite,
          );
          const nextTarget = rewriteTarget(rawTarget, docOldPath, docNewPath, resolveTarget);
          if (nextTarget !== undefined) onRewrite();
          const prefix = isImage ? '![' : '[';
          out += `${prefix}${inner}](${leading}${nextTarget ?? rawTarget}${trailing})`;
          i = endIndex;
          continue;
        }
      }
    }
    out += text.charAt(i);
    i += 1;
  }
  return out;
}

export function rewriteRelativeLinks(
  content: string,
  docOldPath: string,
  docNewPath: string,
  resolveTarget: (resolvedOldPath: string) => string | undefined,
): { readonly content: string; readonly count: number } {
  let count = 0;
  const updated = mapMarkdownLines(content, (line) =>
    rewriteInlineLinksInSegment(line, docOldPath, docNewPath, resolveTarget, () => {
      count += 1;
    }),
  );
  return { content: updated, count };
}
