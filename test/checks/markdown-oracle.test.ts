import { describe, expect, it } from 'vitest';

import { ORACLE_PARTS, expectOracleAgrees } from '../helpers/oracle-run.ts';
import { RENDERERS, differenceOf, isMarked, withoutComments } from '../helpers/renderer-oracle.ts';

/**
 * The renderer oracles (S1 reviews 5 and 6): commonmark.js and markdown-it. The property run is
 * in `../helpers/oracle-run.ts`; its seeds are split over this file and `markdown-oracle-2`,
 * `markdown-oracle-3` beside it, which vitest runs side by side.
 */
describe('renderer oracles (reviews 5 and 6)', () => {
  it('reads_unmarked_bodies_as_both_renderers_do_(part_1_of_3)', () => {
    expectOracleAgrees(0, ORACLE_PARTS);
  }, 600_000);
});

/** A policy body whose `## 규칙` section is `rules`, with optional lines before `## 규칙`. */
const body = (rules: string, after = '', beforeRules = ''): string =>
  `# X\n\n## 목적\n\n가\n\n## 적용 범위\n\n가\n${beforeRules}\n## 규칙\n\n${rules}\n\n## 근거\n\nZQ90QZ\n\n## 강제 수단\n\nZQ91QZ\n${after}`;

/** The reproductions of reviews 5 to 10, each with the renderers that tell it apart. */
const REPRODUCTIONS: readonly (readonly [string, string, readonly string[]])[] = [
  // Review 5.
  [
    'R5-B1 <script\\f>',
    body('1. ZQ1QZ\n\n<script\f>\n```\n</script>'),
    ['commonmark.js', 'markdown-it'],
  ],
  ['R5-B1 <pre\\f>', body('1. ZQ1QZ\n\n<pre\f>\n```\n</pre>'), ['commonmark.js', 'markdown-it']],
  [
    'R5-B1 <style U+3000>',
    body('1. ZQ1QZ\n\n<style\u3000>\n```\n</style>'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R5-B2 indented code',
    body('1. ZQ1QZ:\n\n       ZQ2QZ <!-- ZQ3QZ --> ZQ4QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R5-B2 after a marker',
    body('-     ZQ1QZ <!-- ZQ2QZ --> ZQ3QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R5-B3 code span over lines',
    body('1. ZQ1QZ `ZQ2QZ\n   ZQ3QZ <!-- ZQ4QZ --> ` ZQ5QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R5-B4 setext in a quote',
    body('1. ZQ1QZ\n\n> 규칙\n> ---\n\nZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R5-B4 setext in a list item',
    body('1. ZQ1QZ\n\n1. 규칙\n\t---\n\n1. ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R5-B4 setext with 4 columns',
    body('1. ZQ1QZ\n\n- 규칙\n    -\n\n1. ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R5-M1 link reference definition',
    body('1. ZQ1QZ\n\n[ZQ2QZ]: <> "ZQ3QZ"'),
    ['commonmark.js', 'markdown-it'],
  ],
  ['R5-M1 footnote definition', body('1. ZQ1QZ\n\n[^1]: ZQ2QZ'), ['commonmark.js', 'markdown-it']],
  [
    'R5-M1 fence under a paragraph',
    body('ZQ1QZ\n    ~~~\n    <!-- ZQ2QZ -->\n    ~~~'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R5-L4 heading all comment',
    body('1. ZQ1QZ\n\n## <!-- 규칙 -->\n\n2. ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R5-L5 U+2029 in an info string',
    body('1. ZQ1QZ\n\n```\u2029`\nZQ2QZ <!-- ZQ3QZ -->\n```'),
    ['commonmark.js'],
  ],
  // Review 6.
  [
    'R6-B1 comment in a link destination',
    body('2. ZQ1QZ [ZQ2QZ](a<!--b) ZQ3QZ -->ZQ4QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R6-B1 comment in a link title',
    body('2. ZQ1QZ [ZQ2QZ](u "<!--") ZQ3QZ -->'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R6-B1 title on the next line',
    body('2. ZQ1QZ [ZQ2QZ](u\n   "<!--") ZQ3QZ -->'),
    ['commonmark.js', 'markdown-it'],
  ],
  ['R6-B1 image', body('2. ZQ1QZ ![ZQ2QZ](a<!--b) ZQ3QZ -->'), ['commonmark.js', 'markdown-it']],
  [
    'R6-B2 nested list',
    body('-     - ZQ1QZ <!-- ZQ2QZ --> ZQ3QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R6-B2 nested quote',
    body('>     > ZQ1QZ <!-- ZQ2QZ --> ZQ3QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R6-B2 quote and tab',
    body('>\t  > ZQ1QZ <!-- ZQ2QZ --> ZQ3QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R6-B2 ordered',
    body('2.      3. ZQ1QZ <!-- ZQ2QZ --> ZQ3QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R6-B3 ](<details>',
    body('가 ](<details>\n\n1. ZQ1QZ', '\n가 ](</details>\n\n### 규칙\n\nZQ2QZ\n'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R6-B3 [x](<script>',
    body('[x](<script>\n```\n[x](</script>\n\n1. ZQ1QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  ['R6-B4 --->', body('2. ZQ1QZ <!-- ZQ2QZ ---> ZQ3QZ'), ['markdown-it']],
  [
    'R6-M1 * then setext',
    body('1. ZQ1QZ\n\n규칙\n*\n---\n\n2. ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R6-M1 1) then setext',
    body('1. ZQ1QZ\n\n규칙\n1)\n---\n\n2. ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R6-M1 indented > then setext',
    body('1. ZQ1QZ\n\n규칙\n    >\n---\n\n2. ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  ['R6-M3 multi-line label', body('1. ZQ1QZ\n\n[\n2. ZQ2QZ\n]: /u'), ['commonmark.js']],
  [
    'R6-M3 label in a quote',
    body('1. ZQ1QZ\n\n> [ZQ2QZ\n> ZQ3QZ]: /u'),
    ['commonmark.js', 'markdown-it'],
  ],
  // Found while fixing review 6.
  [
    'backtick in a link destination',
    body('1. ZQ1QZ [a](x`) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'backtick in a link title',
    body('1. ZQ1QZ [a](u "`") <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    '--!> ends a comment in a browser',
    body('1. ZQ1QZ\n\n<!-- ZQ2QZ --!> ZQ3QZ -->'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'indented comment over a blank line',
    body('1. ZQ1QZ\n\n- x\n  <!-- ZQ2QZ\n\n  ZQ3QZ -->'),
    ['markdown-it'],
  ],
  ['autolink a renderer refuses', body('1. ZQ1QZ <javascript:x`> `<b>` ZQ2QZ'), ['markdown-it']],
  // Review 7.
  [
    'R7-H1 autolink destination',
    body('1. ZQ1QZ [a](<https://e.com> "`") <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R7-H1 e-mail destination, title in single quotes',
    body("1. ZQ1QZ [a](<ZQ3QZ@e.com> '`') <b> ` ZQ2QZ"),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R7-H1 title on the next line',
    body('1. ZQ1QZ [a](<https://e.com>\n"`") <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R7-H2 ]( at the ] that ends a tail',
    body('1. ZQ1QZ [z[a](b ](x`) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R7-H2 after a title',
    body('1. ZQ1QZ [z[a](u "t"](x`) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R7-H3 | in a code span in a table',
    body('| a | b |\n| - | - |\n| `x | <b> | y` | ZQ1QZ |'),
    ['markdown-it'],
  ],
  [
    'R7-H3 a comment in a table code span',
    body('| a | b |\n| - | - |\n| ZQ1QZ `|<!-- ZQ2QZ -->` | c |'),
    ['markdown-it'],
  ],
  ['R7-H3 | in a code span in a table header', body('`<b>|` ZQ1QZ\n-|-\nZQ2QZ|c'), ['markdown-it']],
  [
    'R7-H3 table in a list item',
    body('- | a | b |\n  | - | - |\n  | `x | <b> | y` | ZQ1QZ |'),
    ['markdown-it'],
  ],
  [
    'a comment read as a table header (review 7 oracle, seed 316260)',
    body('1. ZQ1QZ\n\n<!-- ZQ2QZ |\n---\nZQ3QZ\n-->'),
    ['markdown-it'],
  ],
  [
    'a fence read as a table header (review 7 oracle)',
    body('1. ZQ1QZ\n\n```a|b\n-|-\n<!-- ZQ2QZ -->\n```'),
    ['markdown-it'],
  ],
  // Review 7 (R7-M2): inputs that tell the checks from a mutant of them.
  [
    'parentheses in a link destination',
    body('1. ZQ1QZ [a](u(v)x`) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    '--!> on the dashes after the opener',
    body('1. ZQ1QZ\n\n<!----!> ZQ2QZ -->'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    '--!> one character after the opener',
    body('1. ZQ1QZ\n\n<!--x--!> ZQ2QZ -->'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'a label over lines longer than 20 characters',
    body(`1. ZQ1QZ\n\n[ZQ2QZ ${'가'.repeat(40)}\nZQ3QZ]: /u`),
    ['commonmark.js', 'markdown-it'],
  ],
  // Review 8: a `](` met while a link tail is open (R8-H1), a destination ended by a line break
  // (R8-H2).
  [
    'R8-H1 ]( in a double-quoted title',
    body('1. ZQ1QZ [x](u "a [y](u "z`") <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H1 ]( in a single-quoted title',
    body("1. ZQ1QZ [x](u 'a [y](u 'z`') <b> ` ZQ2QZ"),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H1 a destination in a title',
    body('1. ZQ1QZ [x](u "[y](v"z "`") <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H1 ]( on the next line of a title',
    body('1. ZQ1QZ [x](u "a\n[y](u "z`") <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H1 ( in a parenthesized title',
    body('1. ZQ1QZ [a](u (x ( [b](v "y) ) `" ) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H1 a control character in a destination',
    body('1. ZQ1QZ [a](u\u000b \'z [b](v "\' ) `" ) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H1 \\ and a blank in a destination',
    body('1. ZQ1QZ [a](u\\ \'z [b](v "\' ) `" ) <b> ` ZQ2QZ'),
    ['markdown-it'],
  ],
  [
    'R8-H1 a tab before a title',
    body('1. ZQ1QZ [a](u\t\'z [b](v "\' ) `" ) <b> ` ZQ2QZ'),
    ['commonmark.js'],
  ],
  [
    'R8-H1 33 parentheses',
    body(`1. ZQ1QZ [a](${'('.repeat(33)}x${')'.repeat(33)} 'z [b](v "' ) \`" ) <b> \` ZQ2QZ`),
    ['markdown-it'],
  ],
  [
    'R8-H1 a title over a cell border',
    body('| 가 | 나 |\n| - | - |\n| [a](u \'x | [b](v "\' ) `" ) <b> ` ZQ2QZ |'),
    ['markdown-it'],
  ],
  [
    'R8-H1 a list item on the next line',
    body('ZQ1QZ [a](u \'z\n- [b](v "\' ) `" ) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H1 a heading on the next line',
    body('ZQ1QZ [a](u \'z\n### [b](v "\' ) `" ) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H1 a thematic break on the next line',
    body('ZQ1QZ [a](u \'z\n***\n[b](v "\' ) `" ) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H1 a quote on the next line',
    body('ZQ1QZ [a](u \'z\n> [b](v "\' ) `" ) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H1 an ordered item on the next line',
    body('ZQ1QZ [a](u \'z\n1. [b](v "\' ) `" ) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H1 a comment in the second title',
    body('ZQ1QZ [a](u \'z\n- [b](v "\' ) `" ) <!-- ZQ3QZ --> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H2 a title in double quotes below a destination',
    body('1. ZQ1QZ [a](u\n"x) `") <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H2 a title in single quotes below a destination',
    body("1. ZQ1QZ [a](u\n'x) `') <b> ` ZQ2QZ"),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H2 in a list item',
    body('- ZQ1QZ [a](https://e.com\n  "x) `") <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H2 in a quote after a tab',
    body("> ZQ1QZ [a](u\n>\t'x) `') <b> ` ZQ2QZ"),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R8-H2 a comment after the title',
    body('1. ZQ1QZ [a](u\n"x) `") <!-- ZQ3QZ --> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  // Review 9: markdown-it reads a `\` in a destination as escaping a line break or a tab after it
  // (R9-H1); a link a renderer keeps in a title, a `](` in a destination (R9-M2: mutants W5, W7,
  // W11).
  [
    'R9-H1 \\ and a line break in a destination',
    body('1. ZQ1QZ [a](https://e.com/u\\\nx`) <b> ` ZQ2QZ'),
    ['markdown-it'],
  ],
  [
    'R9-H1 \\ and a tab in a destination',
    body('1. ZQ1QZ [a](u\\\tx`) <b> ` ZQ2QZ'),
    ['markdown-it'],
  ],
  [
    'R9-H1 \\ and a line break before a destination',
    body('1. ZQ1QZ [a](\\\nx`) <b> ` ZQ2QZ'),
    ['markdown-it'],
  ],
  [
    'R9-H1 \\ and a tab after blanks before a destination',
    body('1. ZQ1QZ [a]( \\\tx`) <b> ` ZQ2QZ'),
    ['markdown-it'],
  ],
  [
    'R9-H1 \\ and a line break in parentheses',
    body('1. ZQ1QZ [a](u(v\\\nx)`) <b> ` ZQ2QZ'),
    ['markdown-it'],
  ],
  ['R9-H1 image', body('1. ZQ1QZ ![a](u\\\nx`) <b> ` ZQ2QZ'), ['markdown-it']],
  ['R9-H1 in a list item', body('- ZQ1QZ [a](u\\\n  x`) <b> ` ZQ2QZ'), ['markdown-it']],
  [
    'R9-H1 a comment after the destination',
    body('1. ZQ1QZ [a](u\\\nx`) <!-- ZQ3QZ --> ` ZQ2QZ'),
    ['markdown-it'],
  ],
  [
    'R9-M2 a whole link in a double-quoted title',
    body('1. ZQ1QZ [x](u "a [y](v) `") <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R9-M2 a whole link in a single-quoted title',
    body("1. ZQ1QZ [x](u 'a [y](v) `') <b> ` ZQ2QZ"),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R9-M2 ]( in a destination',
    body('1. ZQ1QZ [a](u[y]( x`) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R9-M2 ]( in a destination before a title',
    body('1. ZQ1QZ [a](u[y](v "`") <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  [
    'R9-M2 ]( where a destination starts',
    body('1. ZQ1QZ [a]( [y]( x`) <b> ` ZQ2QZ'),
    ['commonmark.js', 'markdown-it'],
  ],
  // Review 10: a backtick fence shape with a closed backtick run after U+2028/U+2029 (R10-H1).
  [
    'R10-H1 U+2028 closed backtick fence swaps rules and injects style',
    body(
      '1. ZQ1QZ',
      '\n```\n<style>pre{display:none}</style>\n## 규칙\n\n1. ZQ2QZ\n',
      '\n```\u2028```\n',
    ),
    ['commonmark.js'],
  ],
  [
    'R10-H1 U+2029 closed backtick fence swaps rules and injects script',
    body('1. ZQ1QZ', '\n```\n<script>alert(1)</script>\n## 규칙\n\n1. ZQ2QZ\n', '\n```\u2029```\n'),
    ['commonmark.js'],
  ],
  [
    'R10-H1 indented (1 space) closed backtick fence with U+2028',
    body('1. ZQ1QZ', '\n```\n<style>x</style>\n## 규칙\n\n1. ZQ2QZ\n', '\n ```\u2028```\n'),
    ['commonmark.js'],
  ],
  [
    'R10-H1 indented (3 spaces) closed backtick fence with U+2029',
    body('1. ZQ1QZ', '\n```\n<style>x</style>\n## 규칙\n\n1. ZQ2QZ\n', '\n   ```\u2029```\n'),
    ['commonmark.js'],
  ],
  [
    'R10-H1 four-backtick closed fence with U+2028',
    body('1. ZQ1QZ', '\n````\n<style>x</style>\n## 규칙\n\n1. ZQ2QZ\n', '\n````\u2028````\n'),
    ['commonmark.js'],
  ],
  [
    'R10-H1 language info string closed backtick fence with U+2028',
    body('1. ZQ1QZ', '\n```\n<style>x</style>\n## 규칙\n\n1. ZQ2QZ\n', '\n```js\u2028```\n'),
    ['commonmark.js'],
  ],
  [
    'R10-H1 U+2028 closed backtick fence exposes removed comment',
    body('1. ZQ1QZ\n<!-- ZQ2QZ -->', '', '\n```\u2028```\n'),
    ['commonmark.js'],
  ],
  [
    'R10-H1 bullet list item closed backtick fence exposes removed comment',
    body('1. ZQ1QZ\n\n- ```\u2028```\n  <!-- ZQ2QZ -->'),
    ['commonmark.js'],
  ],
  [
    'R10-H1 ordered list item closed backtick fence exposes removed comment',
    body('1. ZQ1QZ\n\n1. ```\u2029```\n   <!-- ZQ2QZ -->'),
    ['commonmark.js'],
  ],
];

/** Reproductions no oracle renderer tells apart (GitHub's cmark-gfm may; not checked). */
const UNVERIFIED: readonly (readonly [string, string])[] = [
  ['R6-B4 -- inside a comment', body('2. ZQ1QZ <!-- ZQ2QZ -- x --> ZQ3QZ')],
  // Review 7 nit: no renderer hides it, but the subset has no autolink markdown-it refuses.
  ['a javascript: autolink', body('1. ZQ1QZ <javascript:ZQ2QZ>')],
  ['a data: autolink', body('1. ZQ1QZ <DATA:ZQ2QZ>')],
  // Review 7 (R7-L1 aside): `\\|` splits a cell in GFM.
  ['\\\\| in a table code span', body('| a | b |\n| - | - |\n| `x \\\\| y` | ZQ1QZ |')],
  // Review 10 (R10-H1): inside a quote without another marked line, closing the quote ends the fence.
  ['R10-H1 closed backtick fence shape in a quote', body('1. ZQ1QZ\n\n> ```\u2028```\n> ZQ2QZ')],
];

/**
 * Bodies inside the subset that the checks must leave unmarked (review 7, R7-M2): the link tail
 * ends at a blank line, a fence, a line-head comment; a `|` in a code span counts only in a table
 * row and only unescaped; an autolink outside a link destination stays allowed.
 */
const SUBSET: readonly (readonly [string, string])[] = [
  ['a link tail ended by a blank line', body('1. ZQ1QZ [x](u (ZQ2QZ\n\n`ZQ3QZ` ZQ4QZ')],
  ['a link tail ended by a fence', body('1. ZQ1QZ [x](u (ZQ2QZ\n```\nZQ3QZ\n```\n`ZQ4QZ`')],
  [
    'a link tail ended by a line-head comment',
    body('1. ZQ1QZ [x](u (ZQ2QZ\n<!-- ZQ3QZ -->\n`ZQ4QZ` ZQ5QZ'),
  ],
  [
    'a link tail ended by a line-head comment, an autolink after it',
    body('1. ZQ1QZ [x](\n<!-- ZQ3QZ -->\n<https://e.com/ZQ4QZ>'),
  ],
  ['an autolink after a link', body('1. ZQ1QZ [x](u) <https://e.com/ZQ2QZ>')],
  ['an escaped | in a table code span', body('| a | b |\n| - | - |\n| `ZQ1QZ \\| x` | ZQ2QZ |')],
  ['a code span with | outside a table', body('1. `ZQ1QZ | x` ZQ2QZ\n\n| a | b |\n| - | - |')],
  [
    'a code span with | after a table and a blank line',
    body('| a | b |\n| - | - |\n| ZQ1QZ | c |\n\n`ZQ2QZ | x` ZQ3QZ'),
  ],
  ['a code span with | above a setext underline', body('`ZQ1QZ | x` ZQ2QZ\n\n---\n\nZQ3QZ')],
  // Review 8: links one after another, and a destination and a title on lines of their own.
  ['two links and a code span', body('1. ZQ1QZ [a](u "t") [b](v "w") `ZQ2QZ`')],
  ['a destination and a title on lines of their own', body('1. ZQ1QZ [a](\nu\n"t") `ZQ2QZ`')],
  ['a word below a destination', body('1. ZQ1QZ [a](u\nZQ2QZ `ZQ3QZ`')],
  // Review 9: a `\` that escapes something, or stands before a space, or in a title.
  ['a \\ before a line break in a title', body('1. ZQ1QZ [a](u "x\\\nZQ2QZ") `ZQ3QZ`')],
  ['a \\ before a tab in a title', body('1. ZQ1QZ [a](u "x\\\tZQ2QZ") `ZQ3QZ`')],
  ['a \\ before a blank in a destination', body('1. ZQ1QZ [a](u\\ "ZQ2QZ") `ZQ3QZ`')],
  ['an escaped \\ before a line break', body('1. ZQ1QZ [a](u\\\\\n"ZQ2QZ") `ZQ3QZ`')],
  ['a \\ before a letter in a destination', body('1. ZQ1QZ [a](u\\x) `ZQ3QZ`')],
  // Review 10: a backtick before U+2028, fewer than 3 backticks, or a mid-line code span.
  ['backtick before U+2028 in a code span', body('1. ZQ1QZ\n\n```a`\u2028```')],
  ['two backticks with U+2028', body('1. ZQ1QZ\n\n``\u2028``')],
  ['closed backtick code span with U+2028 mid-line', body('1. ZQ1QZ ```\u2028```')],
];

describe('renderer oracle fixed cases (reviews 5 to 10)', () => {
  it.each(REPRODUCTIONS)('finds_%s_and_the_checks_mark_it', (_name, doc, tellApart) => {
    const differing = RENDERERS.filter((renderer) => differenceOf(0, doc, renderer) !== undefined);
    expect(differing.map((renderer) => renderer.name)).toEqual(tellApart);
    expect(isMarked(doc)).toBe(true);
  });

  it.each(UNVERIFIED)('marks_%s', (_name, doc) => {
    expect(isMarked(doc)).toBe(true);
  });

  it.each(SUBSET)('leaves_%s_unmarked_and_agrees', (_name, doc) => {
    expect(isMarked(doc)).toBe(false);
    for (const renderer of RENDERERS) expect(differenceOf(0, doc, renderer)).toBeUndefined();
  });

  it('agrees_on_a_body_inside_the_subset', () => {
    const doc = body(
      '1. ZQ1QZ `ZQ2QZ` [ZQ3QZ](u "ZQ4QZ") <https://e.com/ZQ5QZ>\n\n<!-- ZQ6QZ -->\n\n```\nZQ7QZ <b>\n```',
    );
    expect(isMarked(doc)).toBe(false);
    for (const renderer of RENDERERS) expect(differenceOf(0, doc, renderer)).toBeUndefined();
  });

  it('removes_comments_as_a_browser_does', () => {
    expect(withoutComments('a<!-->b<!--->c<!---->d<!-- x --!>e<!-- y -->f<!-- z')).toBe('abcdef');
    expect(withoutComments('a<!-- ---> b')).toBe('a b');
  });
});
