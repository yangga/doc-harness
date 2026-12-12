import { HtmlRenderer, Parser } from 'commonmark';
import MarkdownIt from 'markdown-it';

import { rulesText } from '../../src/checks/lifecycle/rules-hash.ts';
import { maskFences, readMarkdown, sectionsOf } from '../../src/checks/markdown.ts';
import { REQUIRED, tokensOf } from './policy-body-gen.ts';

/**
 * The renderer oracles of S1 reviews 5 and 6: how two renderers (commonmark.js, and markdown-it,
 * the engine of the VS Code preview) read a policy body against how the checks and `rulesHash`
 * read it.
 */

/**
 * `html` without its comments as a browser reads them (HTML parsing, data state): `<!--` then
 * `>` or `->` is a whole comment; otherwise the comment ends at the first `-->` or `--!>`, or at
 * the end of the text.
 */
export function withoutComments(html: string): string {
  let out = '';
  let index = 0;
  for (;;) {
    const open = html.indexOf('<!--', index);
    if (open === -1) return out + html.slice(index);
    out += html.slice(index, open);
    const body = open + 4;
    if (html.startsWith('>', body)) index = body + 1;
    else if (html.startsWith('->', body)) index = body + 2;
    else {
      const ends = [html.indexOf('-->', body), html.indexOf('--!>', body)].filter((at) => at >= 0);
      if (ends.length === 0) return out;
      const end = Math.min(...ends);
      index = end + (html.startsWith('-->', end) ? 3 : 4);
    }
  }
}

export interface RenderedSection {
  readonly name: string;
  readonly tokens: Set<string>;
}

/** What a renderer makes of a document. */
export interface Rendering {
  /**
   * The `h2` sections: each heading's text (comments dropped) and the tokens of what follows it
   * up to the next `h2`, in text, code, code blocks (info string too), link and image targets
   * and titles, and raw HTML other than comments.
   */
  readonly sections: readonly RenderedSection[];
  /** Raw HTML (blocks and inline) that holds more than comments and blanks. */
  readonly html: readonly string[];
  /** The 1-based line where each heading (any level, ATX or setext) starts. */
  readonly headingLines: readonly number[];
  /** The HTML output with comments removed as a browser removes them. */
  readonly output: string;
}

export interface Renderer {
  readonly name: string;
  render(doc: string): Rendering;
}

/** Collects sections as a renderer walks its tree in document order. */
class SectionWriter {
  readonly sections: RenderedSection[] = [];
  readonly html: string[] = [];
  private current: Set<string> | undefined;
  private heading: string | undefined;

  openH2(): void {
    this.heading = '';
  }

  closeH2(): void {
    this.current = new Set<string>();
    this.sections.push({ name: this.heading ?? '', tokens: this.current });
    this.heading = undefined;
  }

  text(literal: string | null | undefined): void {
    if (this.heading !== undefined) this.heading += literal ?? '';
    else for (const token of tokensOf(literal ?? '')) this.current?.add(token);
  }

  /** Text that shows only in the body (an info string, a link target): none in a heading. */
  attribute(literal: string | null | undefined): void {
    if (this.heading === undefined) this.text(literal);
  }

  rawHtml(literal: string | null | undefined): void {
    const rest = withoutComments(literal ?? '');
    if (rest.trim() !== '') this.html.push(rest);
    this.text(rest);
  }
}

export const commonmarkRenderer: Renderer = {
  name: 'commonmark.js',
  render(doc) {
    const tree = new Parser().parse(doc);
    const writer = new SectionWriter();
    const headingLines: number[] = [];
    const walker = tree.walker();
    for (let event = walker.next(); event !== null; event = walker.next()) {
      const { node, entering } = event;
      if (node.type === 'heading') {
        if (entering) headingLines.push(node.sourcepos[0][0]);
        if (node.level === 2) {
          if (entering) writer.openH2();
          else writer.closeH2();
        }
        continue;
      }
      if (!entering) continue;
      switch (node.type) {
        case 'text':
        case 'code':
          writer.text(node.literal);
          break;
        case 'softbreak':
        case 'linebreak':
          writer.text(' ');
          break;
        case 'code_block':
          writer.text(node.literal);
          writer.attribute(node.info);
          break;
        case 'html_block':
        case 'html_inline':
          writer.rawHtml(node.literal);
          break;
        case 'link':
        case 'image':
          writer.attribute(node.destination);
          writer.attribute(node.title);
          break;
        default:
          break;
      }
    }
    const output = withoutComments(new HtmlRenderer().render(tree));
    return { sections: writer.sections, html: writer.html, headingLines, output };
  },
};

const markdownIt = new MarkdownIt({ html: true });

/** markdown-it 14 as the VS Code preview runs it: raw HTML on, tables and strikethrough on. */
export const markdownItRenderer: Renderer = {
  name: 'markdown-it',
  render(doc) {
    const tokens = markdownIt.parse(doc, {});
    const writer = new SectionWriter();
    const headingLines: number[] = [];
    for (const token of tokens) {
      switch (token.type) {
        case 'heading_open':
          headingLines.push((token.map?.[0] ?? -1) + 1);
          if (token.tag === 'h2') writer.openH2();
          break;
        case 'heading_close':
          if (token.tag === 'h2') writer.closeH2();
          break;
        case 'fence':
          writer.text(token.content);
          writer.attribute(token.info);
          break;
        case 'code_block':
          writer.text(token.content);
          break;
        case 'html_block':
          writer.rawHtml(token.content);
          break;
        case 'inline':
          for (const child of token.children ?? []) {
            switch (child.type) {
              case 'text':
              case 'code_inline':
                writer.text(child.content);
                break;
              case 'softbreak':
              case 'hardbreak':
                writer.text(' ');
                break;
              case 'html_inline':
                writer.rawHtml(child.content);
                break;
              case 'link_open':
                writer.attribute(child.attrGet('href'));
                writer.attribute(child.attrGet('title'));
                break;
              case 'image':
                // An image's alt text is in its children, which markdown-it renders flat.
                for (const alt of child.children ?? []) writer.text(alt.content);
                writer.attribute(child.attrGet('src'));
                writer.attribute(child.attrGet('title'));
                break;
              default:
                break;
            }
          }
          break;
        default:
          break;
      }
    }
    const output = withoutComments(markdownIt.renderer.render(tokens, markdownIt.options, {}));
    return { sections: writer.sections, html: writer.html, headingLines, output };
  },
};

export const RENDERERS: readonly Renderer[] = [commonmarkRenderer, markdownItRenderer];

export interface Mismatch {
  readonly seed: number;
  readonly renderer: string;
  /** What differs: `h2`, `hashed-not-shown`, `shown-not-hashed`, or an invariant. */
  readonly kinds: readonly string[];
  readonly h2: readonly string[];
  /** Tokens `rulesHash` hashes that the renderer does not show in its first `규칙` section. */
  readonly hashedNotShown: readonly string[];
  /** Tokens the renderer shows in its first `규칙` section that `rulesHash` does not hash. */
  readonly shownNotHashed: readonly string[];
  readonly doc: string;
}

/** How the checks read a document: what the oracle compares a rendering with. */
export interface CheckerView {
  readonly doc: string;
  /** A line of the document is marked as outside the policy-body subset. */
  readonly marked: boolean;
  /** The five required sections, in order and none empty (the token comparison runs). */
  readonly passesSections: boolean;
  /** The lines the checks read as an ATX heading at column 0, outside code. */
  readonly atxLines: ReadonlySet<number>;
  /** The tokens the checks removed as comments. */
  readonly removed: readonly string[];
  /** The tokens `rulesHash` hashes, when the sections pass. */
  readonly hashed: ReadonlySet<string>;
}

export function checkerView(doc: string): CheckerView {
  const lines = readMarkdown(doc);
  const marked = lines.some((line) => line.ambiguous !== undefined);
  const sections = sectionsOf(maskFences(lines));
  const passesSections =
    sections.length === REQUIRED.length &&
    sections.every((section, index) => section.name === REQUIRED[index]) &&
    sections.every((section) => section.body.length > 0);
  const atxLines = new Set(
    lines
      .filter((line) => line.code === undefined && /^#{1,6}(?:[ \t]|$)/.test(line.text))
      .map((line) => line.number),
  );
  const kept = new Set(tokensOf(lines.map((line) => line.text).join('\n')));
  const removed = tokensOf(doc).filter((token) => !kept.has(token));
  const hashed = new Set(passesSections ? tokensOf(rulesText(doc)) : []);
  return { doc, marked, passesSections, atxLines, removed, hashed };
}

/**
 * The three invariants of review 6 that hold on any unmarked document, whatever its sections and
 * tokens are for: (1) no raw HTML but comments, (2) every heading a renderer reads starts on a
 * line the checks read as an ATX heading at column 0, (3) no token the checks removed as a
 * comment shows in the renderer's output.
 */
export function invariantFailures(checks: CheckerView, view: Rendering): string[] {
  const failures: string[] = [];
  if (view.html.length > 0) failures.push('non-comment-html');
  if (view.headingLines.some((line) => !checks.atxLines.has(line))) {
    failures.push('heading-not-atx');
  }
  const shown = new Set(tokensOf(view.output));
  if (checks.removed.some((token) => shown.has(token))) failures.push('removed-comment-shown');
  return failures;
}

/**
 * How `renderer` and the checks differ on a document, read whatever its marks: the invariants,
 * and on a document whose sections pass, the `h2` sequence and the tokens of the first `규칙`
 * section.
 */
export function differenceOf(
  seed: number,
  checks: CheckerView | string,
  renderer: Renderer,
): Mismatch | undefined {
  const checker = typeof checks === 'string' ? checkerView(checks) : checks;
  const view = renderer.render(checker.doc);
  const kinds = invariantFailures(checker, view);
  const h2 = view.sections.map((section) => section.name);
  let hashedNotShown: string[] = [];
  let shownNotHashed: string[] = [];
  if (checker.passesSections) {
    const shown = view.sections.find((section) => section.name === '규칙')?.tokens;
    hashedNotShown = [...checker.hashed].filter((token) => shown?.has(token) !== true);
    shownNotHashed = [...(shown ?? [])].filter((token) => !checker.hashed.has(token));
    if (h2.join('\u0001') !== REQUIRED.join('\u0001')) kinds.push('h2');
    if (hashedNotShown.length > 0) kinds.push('hashed-not-shown');
    if (shownNotHashed.length > 0) kinds.push('shown-not-hashed');
  }
  return kinds.length === 0
    ? undefined
    : {
        seed,
        renderer: renderer.name,
        kinds,
        h2,
        hashedNotShown,
        shownNotHashed,
        doc: checker.doc,
      };
}

/** Whether the checks mark a line of `doc` as outside the policy-body subset. */
export function isMarked(doc: string): boolean {
  return readMarkdown(doc).some((line) => line.ambiguous !== undefined);
}
