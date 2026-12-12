export interface Line {
  readonly number: number;
  readonly text: string;
}

export interface Section {
  readonly name: string;
  readonly line: number;
  /** Non-blank lines of the section body, trimmed. */
  readonly body: readonly Line[];
}

export interface MetaLine extends Line {
  readonly value: string;
}

export interface Table {
  readonly header: readonly string[];
  readonly rows: readonly (Line & { readonly cells: readonly string[] })[];
  /** Lines after the table ends. */
  readonly trailing: readonly Line[];
}

export interface Link {
  readonly line: number;
  readonly target: string;
}

/**
 * A line as the checks read it (`readMarkdown`): HTML comments outside code blanked, the
 * fenced code blocks marked.
 */
export interface MarkdownLine extends Line {
  /** `fence`: a line that opens or closes a fenced code block. `inside`: a line inside one. */
  readonly code: 'fence' | 'inside' | undefined;
  /** Part of the line was inside an HTML comment (also a blank line inside a multi-line one). */
  readonly commented: boolean;
  /**
   * Why the line is outside the Markdown subset whose reading the checks and a renderer share
   * (rules.md, 공통 규칙, 정책 본문의 Markdown 부분집합). One reason per line, the first of
   * `fence`, `comment`, `html`, `heading` that applies.
   * - `fence`: the line ends a fence opened with indentation without closing it, closes a fence
   *   at another indentation than its opener, opens one after a list or quote marker, opens one
   *   indented four columns or more right under a paragraph line, opens one with `|` right above a
   *   table delimiter row, or starts a backtick fence shape with a backtick after U+2028 or U+2029
   *   (at the line head or after a list or quote marker).
   * - `comment`: a comment that is not a whole-line comment (one opened at the line head, 0-3
   *   columns in, with nothing but blanks and comments after its `-->`), a `<!--` outside code
   *   read as text (no `-->` closes it where the checks look), a comment on a line a renderer may
   *   read as indented code (indented four columns or more, or five or more after any list or
   *   quote marker), text after the `-->` of a comment that started the line, a comment a browser
   *   ends early at `--!>`, an indented line-head comment over a blank line, a line-head comment
   *   with `|` right above a table delimiter row, a backtick run outside code that no run on its
   *   line closes (a renderer may close it on a later line and show a comment as code), a backtick
   *   or nested `](` inside a link destination or title, a bare `\` before a tab or line end in a
   *   link destination, an unescaped `|` inside a code span in a GFM table row (the table splits
   *   the cell there), or a link reference or footnote definition (its label may run over lines).
   * - `html`: a raw `<` outside code and comments that does not start an autolink (an HTML tag,
   *   an HTML block start, a `<…>` link destination even when an autolink, or a bare `<`).
   * - `heading`: a line a renderer may read as a heading but the checks do not: an indented ATX
   *   heading, one after a list or quote marker, an ATX heading with no name (comments removed),
   *   a setext underline (also indented or after list or quote markers).
   */
  readonly ambiguous: Ambiguity | undefined;
}

export type Ambiguity = 'fence' | 'comment' | 'html' | 'heading';

const AMBIGUITY_ORDER: readonly Ambiguity[] = ['fence', 'comment', 'html', 'heading'];

// The `s` flag: U+2028 and U+2029 stay inside a line (only CR and LF end one), and `.` must
// match them as it matches any other character (rules.md, 공통 규칙).
const fenceLine = /^[ \t]*(`{3,}|~{3,})(.*)$/s;
/**
 * A backtick fence shape with U+2028 or U+2029 before a backtick in its info string (reviews
 * R5-L5, R10-H1): `fenceOpenerOf` rejects it, while commonmark.js's `reCodeFence` lacks `/s`, so
 * `.*` stops at U+2028/U+2029 and reads it as a fence opener even when the backticks close on the
 * same line. Written without nested quantifiers so it runs in linear time.
 */
const u2028BacktickFence = /^[ \t]*`{3,}[^`\u2028\u2029]*[\u2028\u2029][^`]*`/;
/** List item and block quote markers at the start of a line, one or more, without the blanks after the last. */
const containerMarkers = /^(?:[ \t]*(?:>|[-+*](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$)))+/;
/** List item and block quote markers at the start of a line, one or more. */
const containerPrefix = new RegExp(`${containerMarkers.source}[ \\t]*`);
/** One list item or block quote marker after blanks. */
const containerMarker = /^[ \t]*(?:>|[-+*](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$))/;
/** One list item or block quote marker where it stands (`lastIndex`), without blanks before it. */
const markerHere = /(?:>|[-+*](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$))/y;
/** An ATX heading after its indentation: 1-6 `#` and a blank or the end of the line. */
const atxHeading = /^#{1,6}(?:[ \t]|$)/;
/**
 * A link reference definition (or a GitHub footnote definition) after its indentation and list or
 * quote markers: `[label]:`. A renderer shows none of it where it stands (review R5-M1).
 */
const linkDefinition = /^\[(?:[^\\\]]|\\.)+\]:/s;
/** The most characters a link label may hold (CommonMark). */
const LABEL_LIMIT = 999;

/**
 * Whether `rest` (a line after its indentation and list or quote markers) starts a link reference
 * definition whose label runs over lines (review R6-M3): a `[` no unescaped `]` closes on its
 * line, whose label closes on a later line of the same paragraph with `]:` (no `[` inside, no
 * blank line, at most 999 characters).
 */
function opensMultiLineLabel(rest: string, below: readonly string[], from: number): boolean {
  if (!rest.startsWith('[')) return false;
  let seen = 0;
  let text = rest;
  let index = 1;
  let line = from;
  for (;;) {
    for (; index < text.length; index += 1) {
      const char = text.charAt(index);
      seen += 1;
      if (seen > LABEL_LIMIT) return false;
      if (char === '\\') index += 1;
      else if (char === '[') return false;
      else if (char === ']') return line !== from && text.charAt(index + 1) === ':';
    }
    line += 1;
    const next = below[line];
    if (next === undefined || isBlank(next)) return false;
    text = next;
    index = 0;
  }
}

/** A setext heading underline after its indentation and list or quote markers. */
const setextUnderline = /^(?:=+|-+)[ \t]*$/;
/**
 * An autolink at a `<` that every renderer reads alike (owner decision 2026-12-08: the one raw `<`
 * a policy body may use outside code): `<scheme:…>` or `<local@domain>` (CommonMark), without a
 * scheme markdown-it refuses (`javascript:`, `vbscript:`, `file:`, `data:`; it then reads the
 * text inside as Markdown) and without a backtick, bracket or backslash inside (inline syntax that
 * would then pair otherwise). The characters after the scheme are printable ASCII other than those
 * and `<`, `>`, or non-ASCII (CommonMark: no ASCII control character or space).
 */
const safeAutolink =
  /<(?:(?!(?:javascript|vbscript|file|data):)[A-Za-z][A-Za-z0-9+.-]{1,31}:[!-;=?-Z^_a-~\u0080-\uffff]*|[A-Za-z0-9.!#$%&'*+/=?^_{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>/iy;
const delimiterRow = /^\|[\s:|-]+\|$/;
/** ASCII punctuation: what a backslash escapes outside code (CommonMark). */
const escapable = /^[!-/:-@[-`{-~]$/;

/** Whether a line is blank: nothing but spaces and tabs (rules.md, 공통 규칙). */
export function isBlank(text: string): boolean {
  return /^[ \t]*$/.test(text);
}

/** The indentation of a line in columns: a space is one, a tab moves to the next multiple of 4. */
export function indentOf(text: string): number {
  let column = 0;
  for (const char of text) {
    if (char === ' ') column += 1;
    else if (char === '\t') column += 4 - (column % 4);
    else break;
  }
  return column;
}

/**
 * Whether a renderer may read `text` as an indented code block (reviews R5-B2, R6-B2): indented
 * four columns or more, or followed by five columns or more of blanks after any of its list or
 * quote markers (a marker takes one blank, four more open indented code, and what follows is code
 * however many markers it holds). One pass over the line (review R7-M1).
 *
 * Since the owner decision of 2026-12-08 a comment after a marker is a mid-line comment and gets
 * `comment` anyway, so only the indentation decides a mark now; the markers are still read as a
 * guard should that rule change (review R7 nit).
 */
function mayBeIndentedCode(text: string): boolean {
  let index = 0;
  let column = 0;
  const skipBlanks = (): void => {
    for (; index < text.length; index += 1) {
      const char = text.charAt(index);
      if (char === ' ') column += 1;
      else if (char === '\t') column += 4 - (column % 4);
      else return;
    }
  };
  skipBlanks();
  if (column >= 4) return true;
  for (;;) {
    markerHere.lastIndex = index;
    const marker = markerHere.exec(text)?.[0];
    if (marker === undefined) return false;
    index += marker.length;
    column += marker.length;
    const end = column;
    skipBlanks();
    if (index < text.length && column - end >= 5) return true;
  }
}

/** `text` after its indentation and its list and quote markers, each marker stripped in turn until `stop` holds. */
function afterContainers(text: string, stop: (rest: string) => boolean): string {
  let rest = text.replace(/^[ \t]*/, '');
  for (;;) {
    if (stop(rest)) return rest;
    const marker = containerMarker.exec(rest)?.[0];
    if (marker === undefined) return rest;
    rest = rest.slice(marker.length).replace(/^[ \t]*/, '');
  }
}

/**
 * Whether a renderer may read `line` as paragraph text that a line below continues: outside code,
 * not blank (comments removed), no ATX heading, and not quote markers alone indented less than
 * four columns (an empty quote line ends a paragraph). List markers alone count as text: an empty
 * list item cannot interrupt a paragraph, so a renderer reads `*` or `1)` under a paragraph line
 * as more of it (review R6-M1). So does a `>` indented four columns or more.
 */
function isParagraphText(line: MarkdownLine | undefined): boolean {
  return (
    line !== undefined &&
    line.code === undefined &&
    !isBlank(line.text) &&
    !(indentOf(line.text) < 4 && /^[ \t]*>(?:[ \t]*>)*[ \t]*$/.test(line.text)) &&
    !/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line.text)
  );
}

interface Fence {
  readonly marker: string;
  readonly indent: number;
}

/**
 * The fence a line opens, at any indentation (a fence inside a list item is still code;
 * rules.md, 공통 규칙). A backtick fence may not have a backtick in its info string.
 */
function fenceOpenerOf(text: string): Fence | undefined {
  const match = fenceLine.exec(text);
  const marker = match?.[1];
  if (marker === undefined) return undefined;
  if (marker.startsWith('`') && (match?.[2] ?? '').includes('`')) return undefined;
  return { marker, indent: indentOf(text) };
}

/**
 * Whether `text` closes `fence`: the same character, at least as long, nothing but blanks after
 * it, and indented at most 3 columns more than the opener. Below a fence opened at 4 columns or
 * more it may not be indented less than the opener either (such a line ends the fence and is
 * read anew; see `endsFence`).
 */
function closesFence(text: string, fence: Fence): boolean {
  const match = fenceLine.exec(text);
  const marker = match?.[1];
  const indent = indentOf(text);
  return (
    marker?.startsWith(fence.marker.charAt(0)) === true &&
    marker.length >= fence.marker.length &&
    isBlank(match?.[2] ?? '') &&
    indent <= fence.indent + 3 &&
    (fence.indent <= 3 || indent >= fence.indent)
  );
}

/** Whether `text` ends a fence opened with indentation without closing it: a non-blank line indented less. */
function endsFence(text: string, fence: Fence): boolean {
  return fence.indent > 0 && !isBlank(text) && indentOf(text) < fence.indent;
}

/** Where the code span opened by the backtick run at `start` (of `length`) ends, or undefined when the run is literal. */
function codeSpanEnd(text: string, start: number, length: number, end: number): number | undefined {
  let index = start + length;
  while (index < end) {
    const next = text.indexOf('`', index);
    if (next === -1 || next >= end) return undefined;
    const runEnd = next + backtickRun(text, next, end);
    if (runEnd - next === length) return runEnd;
    index = runEnd;
  }
  return undefined;
}

function backtickRun(text: string, start: number, end: number): number {
  let index = start;
  while (index < end && text.charAt(index) === '`') index += 1;
  return index - start;
}

/**
 * The end of the inline token at `index` of `text` that is not a comment: a backslash escape
 * (two characters), a code span, a literal backtick run, or one character.
 */
function inlineTokenEnd(text: string, index: number): number {
  if (text.charAt(index) === '\\' && escapable.test(text.charAt(index + 1))) return index + 2;
  const run = backtickRun(text, index, text.length);
  if (run === 0) return index + 1;
  return codeSpanEnd(text, index, run, text.length) ?? index + run;
}

/** Numbered lines; `\r\n`, `\r` and `\n` each end a line. A final line break does not make an extra empty line. */
export function splitLines(content: string): readonly Line[] {
  const texts = content.split(/\r\n|\r|\n/);
  if (texts.length > 1 && texts.at(-1) === '') texts.pop();
  return texts.map((text, index) => ({ number: index + 1, text }));
}

/**
 * Where the multi-line comment opened by `<!--` at column `start` of line `first` (the line's
 * first non-blank text, indented `indent` columns) closes: the line and the column after its
 * `-->`. The `-->` may share the dashes of `<!--`. Below a comment opened with indentation, a
 * non-blank line indented less ends the search, as it ends an indented fence. Undefined when there
 * is no such `-->`: then the `<!--` is literal text.
 */
function commentClose(
  texts: readonly string[],
  closeLines: readonly number[],
  leastIndent: (from: number, to: number) => number,
  first: number,
  start: number,
  indent: number,
): { line: number; column: number } | undefined {
  const same = (texts[first] ?? '').indexOf('-->', start + 2);
  if (same !== -1) return { line: first, column: same + 3 };
  const line = closeLines[first + 1] ?? -1;
  if (line === -1) return undefined;
  if (indent > 0 && leastIndent(first + 1, line) < indent) return undefined;
  return { line, column: (texts[line] ?? '').indexOf('-->') + 3 };
}

/** A larger indentation than any line has: what a blank line counts as in `leastIndentOf`. */
const BLANK_INDENT = 0x7fffffff;

/**
 * The least indentation of the non-blank lines from `from` to `to` (both included), or
 * `BLANK_INDENT` when all are blank. A sparse table built on the first call answers each query in
 * constant time, so a document of many indented comment openers is read in O(n log n), not O(n²)
 * (S1 3rd review N-L1).
 */
function leastIndentOf(texts: readonly string[]): (from: number, to: number) => number {
  const levels: Int32Array[] = [];
  return (from, to) => {
    if (levels.length === 0) {
      const base = Int32Array.from(texts, (text) =>
        isBlank(text) ? BLANK_INDENT : indentOf(text),
      );
      levels.push(base);
      for (let width = 1; width * 2 <= texts.length; width *= 2) {
        const below = levels[levels.length - 1] ?? base;
        const level = new Int32Array(texts.length - width * 2 + 1);
        for (let index = 0; index < level.length; index += 1) {
          level[index] = Math.min(
            below[index] ?? BLANK_INDENT,
            below[index + width] ?? BLANK_INDENT,
          );
        }
        levels.push(level);
      }
    }
    const depth = Math.floor(Math.log2(to - from + 1));
    const level = levels[depth];
    return Math.min(level?.[from] ?? BLANK_INDENT, level?.[to - 2 ** depth + 1] ?? BLANK_INDENT);
  };
}

/**
 * Where a link destination and title stand after `](` (review R6 follow-up): a renderer reads them
 * before any code span, so a backtick there opens no code span to it though it does to the checks.
 * `dest0`: blanks before the destination; `dest`: the destination (`depth` open parentheses);
 * `between`: blanks after it; `title`: a title until `closer`; `after`: blanks after the title.
 */
interface LinkTail {
  phase: 'dest0' | 'dest' | 'between' | 'title' | 'after';
  depth: number;
  closer: string;
}

/**
 * Whether `text` is a GFM table delimiter row after its indentation and list or quote markers (as
 * markdown-it reads one, more loosely): `|`, `-`, `:` and blanks only, starting with one of the
 * three, with a `-` in it.
 */
function isTableDelimiter(text: string | undefined): boolean {
  if (text === undefined) return false;
  const rest = afterContainers(text, () => false);
  return /^[|:-][ \t|:-]*$/.test(rest) && rest.includes('-');
}

/**
 * Whether a GFM table splits a cell at a `|` in `code` (the inside of a code span): one not after
 * an odd number of backslashes (markdown-it keeps a `|` after any backslash in its cell; this
 * marks `\\|` too).
 */
function splitsCell(code: string): boolean {
  let backslashes = 0;
  for (const char of code) {
    if (char === '|' && backslashes % 2 === 0) return true;
    backslashes = char === '\\' ? backslashes + 1 : 0;
  }
  return false;
}

/**
 * Moves `tail` over one inline token (`token`, outside code, not a comment, no backtick); returns
 * false when the link ends there or a renderer gives up on it.
 */
function followLinkTail(tail: LinkTail, token: string): boolean {
  const char = token.length === 1 ? token : '';
  const blank = char === ' ' || char === '\t';
  switch (tail.phase) {
    case 'dest0':
      if (blank) return true;
      if (char === '<' || char === ')') return false;
      tail.phase = 'dest';
      return followLinkTail(tail, token);
    case 'dest':
      if (blank) tail.phase = 'between';
      else if (char === '(') tail.depth += 1;
      else if (char === ')') {
        if (tail.depth === 0) return false;
        tail.depth -= 1;
      }
      return true;
    case 'between':
      if (blank) return true;
      if (char === '"' || char === "'" || char === '(') {
        tail.phase = 'title';
        tail.closer = char === '(' ? ')' : char;
        return true;
      }
      return false;
    case 'title':
      if (char === tail.closer) tail.phase = 'after';
      return true;
    case 'after':
      return blank;
  }
}

/**
 * Whether a browser ends the comment opened at `start` of line `first` before the checks do: at a
 * `--!>` before its `-->` (HTML parsing; the opener's own dashes do not count). Each line is
 * searched only within the comment, so the comments of a line are read in linear time (review
 * R7-M1).
 */
function closesEarly(
  texts: readonly string[],
  first: number,
  start: number,
  close: { line: number; column: number },
): boolean {
  for (let line = first; line <= close.line; line += 1) {
    const text = texts[line] ?? '';
    const from = line === first ? start + 4 : 0;
    const to = line === close.line ? close.column : text.length;
    if (text.slice(from, to).includes('--!>')) return true;
  }
  return false;
}

/**
 * Where a comment opened by `<!--` in the middle of a line closes: only on the same line. Once a
 * search finds no `-->`, no later one on that line does, so the searches of a line take linear
 * time however many openers it holds (review R7-M1).
 */
function sameLineCloser(): (
  text: string,
  line: number,
  start: number,
) => { line: number; column: number } | undefined {
  let none = { line: -1, from: 0 };
  return (text, line, start) => {
    if (line === none.line && start + 2 >= none.from) return undefined;
    const at = text.indexOf('-->', start + 2);
    if (at !== -1) return { line, column: at + 3 };
    none = { line, from: start + 2 };
    return undefined;
  };
}

/**
 * Marks a prose line whose block structure a renderer may read otherwise (rules.md, 정책 본문의
 * Markdown 부분집합), judged on the line before comments are removed: a heading other than an ATX
 * heading at column 0 with a name, a fence opened after a list or quote marker, a backtick fence
 * shape with a backtick after U+2028/U+2029, a link reference definition, a setext underline below
 * a paragraph line (`previous`).
 */
function markStructure(
  texts: readonly string[],
  index: number,
  previous: MarkdownLine | undefined,
  mark: (why: Ambiguity) => void,
): void {
  const raw = texts[index] ?? '';
  const prefix = containerPrefix.exec(raw)?.[0];
  if (prefix === undefined) {
    if (u2028BacktickFence.test(raw)) mark('fence');
    // An ATX heading counts only at column 0 and with a name.
    const indented = indentOf(raw) > 0 && atxHeading.test(raw.replace(/^[ \t]+/, ''));
    if (indented || /^#{1,6}[ \t]*$/.test(raw)) mark('heading');
  } else {
    const rest = raw.slice(prefix.length);
    if (fenceOpenerOf(rest) !== undefined || u2028BacktickFence.test(rest)) mark('fence');
    if (atxHeading.test(rest)) mark('heading');
  }
  const label = afterContainers(raw, (rest) => rest.startsWith('['));
  if (linkDefinition.test(label) || opensMultiLineLabel(label, texts, index)) {
    mark('comment');
  }
  // A setext underline: also indented or after list or quote markers, as inside a list item or a
  // quote (review R5-B4), below a line with text after its markers.
  if (
    setextUnderline.test(afterContainers(raw, (rest) => setextUnderline.test(rest))) &&
    isParagraphText(previous)
  ) {
    mark('heading');
  }
}

/**
 * Reads a Markdown document as every check does (rules.md, 공통 규칙): lines split at `\r\n`,
 * `\r` and `\n`; fenced code blocks marked; HTML comments outside code blanked with line numbers
 * kept. Reading from the top, whatever starts first wins: `<!--` inside a fenced code block or a
 * code span opens no comment, and a fence or backtick inside a comment opens no code.
 */
export function readMarkdown(content: string): readonly MarkdownLine[] {
  const texts = splitLines(content).map((line) => line.text);
  // closeLines[i]: the first line at or after i that holds `-->`, or -1.
  const closeLines: number[] = new Array<number>(texts.length + 1).fill(-1);
  for (let index = texts.length - 1; index >= 0; index -= 1) {
    closeLines[index] = (texts[index] ?? '').includes('-->')
      ? index
      : (closeLines[index + 1] ?? -1);
  }
  const leastIndent = leastIndentOf(texts);
  // blanksBefore[i]: how many of the lines before line i are blank.
  const blanksBefore: number[] = [0];
  for (const text of texts) blanksBefore.push((blanksBefore.at(-1) ?? 0) + (isBlank(text) ? 1 : 0));
  const out: MarkdownLine[] = [];
  // ambiguous[i]: why a renderer may read line i otherwise (set before the line is pushed).
  const ambiguous = new Map<number, Ambiguity>();
  const mark = (line: number, why: Ambiguity): void => {
    const had = ambiguous.get(line);
    if (had === undefined || AMBIGUITY_ORDER.indexOf(why) < AMBIGUITY_ORDER.indexOf(had)) {
      ambiguous.set(line, why);
    }
  };
  const push = (
    index: number,
    text: string,
    code: MarkdownLine['code'],
    commented = false,
  ): void => {
    out.push({ number: index + 1, text, code, commented, ambiguous: ambiguous.get(index) });
  };
  const sameLineClose = sameLineCloser();
  let fence: Fence | undefined;
  // The link destination and title being read after a `](`, over lines of one paragraph.
  let tail: LinkTail | undefined;
  // Whether the line is a row of a GFM table (header, delimiter or body row), as far as a renderer
  // may read one: from a line with a `|` above a delimiter row to a blank line (blank after its
  // list or quote markers too) or a fence.
  let table = false;
  let index = 0;
  while (index < texts.length) {
    const raw = texts[index] ?? '';
    if (isBlank(raw)) tail = undefined;
    // A line break ends a link destination: it is a blank to a renderer (review R8-H2).
    else if (tail?.phase === 'dest') tail.phase = 'between';
    // markdown-it tries a table before a fence, an HTML block or a heading, so a line with a `|`
    // right above a delimiter row is a table header there whatever else it opens (oracle, review 7).
    const header = raw.includes('|') && isTableDelimiter(texts[index + 1]);
    if (fence !== undefined) {
      if (closesFence(raw, fence)) {
        if (indentOf(raw) !== fence.indent) mark(index, 'fence');
        fence = undefined;
        push(index, raw, 'fence');
        index += 1;
        continue;
      }
      if (!endsFence(raw, fence)) {
        push(index, raw, 'inside');
        index += 1;
        continue;
      }
      // The fence ends before this line, which is read anew below.
      mark(index, 'fence');
    }
    fence = fenceOpenerOf(raw);
    if (fence !== undefined) {
      tail = undefined;
      table = false;
      if (header) mark(index, 'fence');
      // Right under a paragraph line a renderer reads a fence indented four columns or more as
      // text of that paragraph, comments hidden (review R5-M1).
      if (fence.indent >= 4 && isParagraphText(out.at(-1))) {
        mark(index, 'fence');
      }
      push(index, raw, 'fence');
      index += 1;
      continue;
    }
    // A prose line; a comment opened at its start may run over the lines below it.
    markStructure(texts, index, out.at(-1), (why) => {
      mark(index, why);
    });
    let line = index;
    let text = raw;
    let column = 0;
    let written = '';
    let commented = false;
    const lead = raw.length - raw.replace(/^[ \t]*/, '').length;
    // Where the text after a comment that started the line begins (on its closing line).
    let afterHead: number | undefined;
    // A link tail goes on over a line's indentation and list or quote markers.
    const content = afterContainers(raw, () => false);
    const tailFrom = raw.length - content.length;
    if (isBlank(content)) table = false;
    else if (header) {
      table = true;
      // A `## ` heading there is a section only to the checks, and `section-order` finds it.
      if (/^[ \t]*<!--/.test(raw)) mark(index, 'comment');
    }
    // Whether the line may be indented code, read once for all its comments (review R7-M1).
    let indentedCode: boolean | undefined;
    while (column < text.length) {
      if (text.startsWith('<!--', column)) {
        const head = column === lead && line === index;
        const close = head
          ? commentClose(texts, closeLines, leastIndent, line, column, indentOf(raw))
          : sameLineClose(text, line, column);
        // Only a whole-line comment may stand in a policy body: one opened at the line head, with
        // nothing but blanks and comments after its `-->` (owner decision 2026-12-08). A comment
        // in the middle of a line is read otherwise by some renderer (reviews R6-B1, R6-B4).
        if (close === undefined || (!head && afterHead === undefined)) mark(line, 'comment');
        if (close !== undefined) {
          commented = true;
          // A comment on a line a renderer may read as indented code shows there (review R5-B2).
          if (line === index && (indentedCode ??= mayBeIndentedCode(raw))) mark(line, 'comment');
          // A browser ends a comment at `--!>` and shows what follows (review R6 follow-up).
          if (closesEarly(texts, line, column, close)) mark(line, 'comment');
          // markdown-it ends an HTML block inside a list item at a blank line, so an indented
          // comment over one shows what follows that line (renderer oracle, review 6).
          const blanks = (blanksBefore[close.line] ?? 0) - (blanksBefore[line + 1] ?? 0);
          if (head && indentOf(raw) > 0 && blanks > 0) mark(line, 'comment');
          // A comment at the line head ends the paragraph, and any link in it, for a renderer.
          if (head) tail = undefined;
          for (; line < close.line; line += 1) {
            push(line, written, undefined, true);
            written = '';
          }
          if (head) afterHead = written.length;
          text = texts[line] ?? '';
          column = close.column;
          continue;
        }
      } else if (text.charAt(column) === '<') {
        // Outside code a policy body uses no raw `<` but an autolink (owner decision 2026-12-08),
        // and none where a link destination starts: a renderer reads `<…>` there as the
        // destination and a title after it, before any code span (review R7-H1).
        safeAutolink.lastIndex = column;
        if (tail?.phase === 'dest0' || !safeAutolink.test(text)) mark(line, 'html');
      }
      const run = backtickRun(text, column, text.length);
      let next: number;
      if (run === 0) {
        next = inlineTokenEnd(text, column);
        const token = text.slice(column, next);
        if (tail !== undefined && (line !== index || column >= tailFrom)) {
          if (!followLinkTail(tail, token)) tail = undefined;
          // markdown-it reads a `\` in a destination as escaping any character after it, a tab
          // or a line break too, and goes on with the destination where the checks end it
          // (review R9-H1): a `\` with nothing to escape before a tab or the line end is marked.
          else if (
            tail.phase === 'dest' &&
            token === '\\' &&
            (next === text.length || text.charAt(next) === '\t')
          ) {
            mark(line, 'comment');
          }
        }
        // A `](` opens a tail, also at the `]` that ended one (review R7-H2). One met while a tail
        // is open is marked: a renderer may give up on the first link where the checks go on (a
        // title it cannot read, a cell border, a new block on the next line) and read the second
        // as the link, its title taking in a backtick the checks pair (review R8-H1).
        if (token === ']' && text.startsWith('(', next)) {
          if (tail === undefined) {
            tail = { phase: 'dest0', depth: 0, closer: '' };
            next += 1;
          } else mark(line, 'comment');
        }
      } else {
        // A run no run on its line closes is text here; a renderer may close it on a later line
        // and show the comments in between as code (review R5-B3).
        const end = codeSpanEnd(text, column, run, text.length);
        if (end === undefined) mark(line, 'comment');
        // A GFM table splits its cells at a `|` inside a code span too, so a renderer shows what
        // the checks read as code there (review R7-H3).
        else if (table && splitsCell(text.slice(column + run, end - run))) mark(line, 'comment');
        // A renderer reads a backtick in a link destination or title as part of it.
        if (tail !== undefined) {
          mark(line, 'comment');
          tail = undefined;
        }
        next = end ?? column + run;
      }
      written += text.slice(column, next);
      column = next;
    }
    if (afterHead !== undefined && !isBlank(written.slice(afterHead))) mark(line, 'comment');
    // A heading whose name is all comment is an empty heading to a renderer (review R5-L4). Since
    // the owner decision of 2026-12-08 its comment is a mid-line comment and gets `comment` first;
    // this stays as a guard should that rule change (review R7 nit).
    if (commented && /^[ \t]*#{1,6}[ \t]*$/.test(written)) mark(line, 'heading');
    push(line, written, undefined, commented);
    index = line + 1;
  }
  return out;
}

/**
 * Lines with the inside of fenced code blocks masked: examples there are neither headings nor
 * tables, but they still count as content of their section.
 */
export function maskFences(lines: readonly MarkdownLine[]): readonly MarkdownLine[] {
  return lines.map((line) => (line.code === 'inside' ? { ...line, text: '`' } : line));
}

/** Lines outside fenced code blocks, fence lines dropped. */
export function outsideFences(lines: readonly MarkdownLine[]): readonly MarkdownLine[] {
  return lines.filter((line) => line.code === undefined);
}

/** `text` without its code spans, read as `readMarkdown` reads them (backslash escapes kept). */
function withoutCodeSpans(text: string): string {
  let kept = '';
  let index = 0;
  while (index < text.length) {
    const next = inlineTokenEnd(text, index);
    const run = backtickRun(text, index, text.length);
    if (run === 0 || codeSpanEnd(text, index, run, text.length) === undefined) {
      kept += text.slice(index, next);
    }
    index = next;
  }
  return kept;
}

/** Lines outside fenced code blocks with code spans removed. */
export function proseLines(lines: readonly MarkdownLine[]): readonly MarkdownLine[] {
  return outsideFences(lines).map((line) => ({
    ...line,
    text: withoutCodeSpans(line.text),
  }));
}

/** Prose lines with link targets removed too: what a reader reads as sentences. */
export function sentenceLines(lines: readonly MarkdownLine[]): readonly MarkdownLine[] {
  return proseLines(lines).map((line) => ({
    ...line,
    text: line.text.replace(/\]\([^)]*\)/g, ']'),
  }));
}

/**
 * The name of a `## ` heading line, or undefined: `##`, one or more spaces or tabs, then a name
 * that starts with a character other than a space or a tab (trailing spaces and tabs dropped).
 * Only spaces and tabs are blanks here (rules.md, 공통 규칙): NBSP, U+3000 and U+FEFF are
 * characters, so `\s` would be wrong. `##` followed by blanks only is no heading.
 */
export function sectionHeadingOf(text: string): string | undefined {
  return /^##[ \t]+([^ \t].*?)[ \t]*$/s.exec(text)?.[1];
}

/** `## ` sections; a heading in the lines starts a section, blank lines are not body. */
export function sectionsOf(lines: readonly Line[]): readonly Section[] {
  const sections: { name: string; line: number; body: Line[] }[] = [];
  for (const line of lines) {
    const heading = sectionHeadingOf(line.text);
    if (heading !== undefined) {
      sections.push({ name: heading, line: line.number, body: [] });
    } else if (line.text.trim() !== '') {
      sections.at(-1)?.body.push({ number: line.number, text: line.text.trim() });
    }
  }
  return sections;
}

/** The first `# ` heading line. */
export function titleOf(lines: readonly Line[]): Line | undefined {
  return lines.find((line) => line.text.startsWith('# '));
}

/** Cells of a table row with or without outer pipes; `\|` stays inside its cell. */
export function splitCells(text: string): readonly string[] {
  return text
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

/** A table whose header row names open questions (질문 and 추천) or decisions (결정자). */
export function isSeparatedTableHeader(text: string): '미결 질문' | '결정 기록' | undefined {
  if (!text.includes('|')) return undefined;
  const cells = splitCells(text.trim());
  if (cells.includes('질문') && cells.includes('추천')) return '미결 질문';
  return cells.includes('결정자') ? '결정 기록' : undefined;
}

/** The table at the start of `body` (trimmed non-blank lines), or undefined when it is not a table. */
export function tableOf(body: readonly Line[]): Table | undefined {
  const [first, second, ...rest] = body;
  if (first?.text.startsWith('|') !== true) return undefined;
  if (second === undefined || !delimiterRow.test(second.text)) return undefined;
  const rows: (Line & { cells: readonly string[] })[] = [];
  let index = 0;
  for (; index < rest.length; index += 1) {
    const line = rest[index];
    if (line?.text.startsWith('|') !== true) break;
    rows.push({ ...line, cells: splitCells(line.text) });
  }
  return { header: splitCells(first.text), rows, trailing: rest.slice(index) };
}

export function sameColumns(
  header: readonly string[] | undefined,
  columns: readonly string[],
): boolean {
  return header?.join('|') === columns.join('|');
}

/** `- 이름: 값` of a line, or undefined. */
export function metaOf(line: Line): { name: string; value: string } | undefined {
  const match = /^- ([^:]+):\s*(.*)$/s.exec(line.text);
  return match?.[1] === undefined || match[2] === undefined
    ? undefined
    : { name: match[1].trim(), value: match[2].trim() };
}

/** The `- 이름: 값` lines between the title and the first `## ` heading. */
export function metaBefore(lines: readonly Line[]): ReadonlyMap<string, MetaLine> {
  const meta = new Map<string, MetaLine>();
  for (const line of lines) {
    if (line.text.startsWith('## ')) break;
    const found = metaOf(line);
    if (found !== undefined) meta.set(found.name, { ...line, value: found.value });
  }
  return meta;
}

/**
 * The `- 이름: 값` block right under the title (blank lines allowed) and the non-blank, trimmed
 * lines after it.
 */
export function metaBlock(lines: readonly Line[]): {
  meta: ReadonlyMap<string, MetaLine>;
  body: readonly Line[];
} {
  const meta = new Map<string, MetaLine>();
  const title = titleOf(lines);
  let start = title === undefined ? 0 : lines.indexOf(title) + 1;
  for (; start < lines.length; start += 1) {
    const line = lines[start];
    if (line === undefined) break;
    if (line.text.trim() === '') continue;
    const found = metaOf(line);
    if (found === undefined) break;
    meta.set(found.name, { ...line, value: found.value });
  }
  const body = lines
    .slice(start)
    .filter((line) => line.text.trim() !== '')
    .map((line) => ({ ...line, text: line.text.trim() }));
  return { meta, body };
}

const linkPattern = /!?\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;

/** Inline links outside code blocks and code spans. */
export function linksOf(lines: readonly MarkdownLine[]): readonly Link[] {
  return proseLines(lines).flatMap((line) =>
    [...line.text.matchAll(linkPattern)].flatMap((match) => {
      const raw = match[1];
      if (raw === undefined) return [];
      const target = raw.startsWith('<') ? raw.slice(1, -1) : raw;
      return [{ line: line.number, target }];
    }),
  );
}

/** GitHub heading anchors of a document: lower case, punctuation removed, spaces to `-`, repeats get `-1`, `-2`. */
export function headingAnchors(lines: readonly MarkdownLine[]): ReadonlySet<string> {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  for (const line of outsideFences(lines)) {
    const heading = /^ {0,3}#{1,6}\s+(.+?)(?:\s+#+)?\s*$/s.exec(line.text)?.[1];
    if (heading === undefined) continue;
    const base = heading
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]*>/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, '')
      .replace(/ /g, '-');
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${String(count)}`);
  }
  return anchors;
}
