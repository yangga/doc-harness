import { describe, expect, it } from 'vitest';

import {
  headingAnchors,
  isSeparatedTableHeader,
  linksOf,
  maskFences,
  metaBefore,
  metaBlock,
  metaOf,
  outsideFences,
  proseLines,
  readMarkdown,
  sameColumns,
  sectionHeadingOf,
  sectionsOf,
  sentenceLines,
  splitCells,
  splitLines,
  tableOf,
  titleOf,
} from '../../src/checks/markdown.ts';

const texts = (lines: readonly { text: string }[]): string[] => lines.map((line) => line.text);
/** The document as the checks read it, joined back with LF. */
const stripped = (content: string): string => texts(readMarkdown(content)).join('\n');

describe('comments and lines', () => {
  it('blanks comments but keeps every newline', () => {
    expect(stripped('a\n<!-- x\ny --> b\n<!-- z -->')).toBe('a\n\n b\n');
    expect(stripped('a <!-- x --> b <!-- y -->')).toBe('a  b ');
  });

  it('keeps comment markers inside code spans and code blocks (review_M1)', () => {
    const text = 'a `<!--` b TODO\n## 근거\n`-->` c';
    expect(stripped(text)).toBe(text);
    const fenced = '```html\n<!-- 예시 -->\n```\n<!-- x -->y';
    expect(stripped(fenced)).toBe('```html\n<!-- 예시 -->\n```\ny');
    expect(stripped('- 목록\n\n    ```\n    <!-- 예시 -->\n    ```')).toBe(
      '- 목록\n\n    ```\n    <!-- 예시 -->\n    ```',
    );
  });

  it('opens no code inside a comment and no comment inside code', () => {
    expect(stripped('<!-- ```\n## x -->\nTODO\n```\n<!-- y -->\n```')).toBe(
      '\n\nTODO\n```\n<!-- y -->\n```',
    );
    expect(stripped('<!-- `x --> `y`')).toBe(' `y`');
    expect(stripped('`a <!-- b` -->')).toBe('`a <!-- b` -->');
    expect(stripped('a <!-- b')).toBe('a <!-- b');
  });

  it('opens no fence on a line that starts with a comment (an HTML block in CommonMark)', () => {
    const lines = readMarkdown('<!-- x -->```\n<!-- y -->\n```\n<!-- z -->');
    expect(texts(lines)).toEqual(['```', '', '```', '<!-- z -->']);
    expect(lines.map((line) => line.code)).toEqual([undefined, undefined, 'fence', 'inside']);
  });

  it('numbers lines from 1 and ignores one final newline', () => {
    expect(splitLines('a\r\nb\n')).toEqual([
      { number: 1, text: 'a' },
      { number: 2, text: 'b' },
    ]);
    expect(splitLines('')).toEqual([{ number: 1, text: '' }]);
    expect(splitLines('a\n\n')).toHaveLength(2);
  });

  it('reads a file whose first line is a comment as the lines below it', () => {
    expect(readMarkdown('<!-- 주석 -->\n\n없음\n')).toEqual([
      { number: 1, text: '', code: undefined, commented: true },
      { number: 2, text: '', code: undefined, commented: false },
      { number: 3, text: '없음', code: undefined, commented: false },
    ]);
  });
});

describe('code blocks and spans', () => {
  const lines = readMarkdown('a\n```md\n## x\n```\nb `c` d\n~~~\n```\n~~~\n```');

  it('masks the inside of fences but keeps the fence lines', () => {
    expect(texts(maskFences(lines))).toEqual([
      'a',
      '```md',
      '`',
      '```',
      'b `c` d',
      '~~~',
      '`',
      '~~~',
      '```',
    ]);
  });

  it('drops fenced lines and, for prose, code spans', () => {
    expect(texts(outsideFences(lines))).toEqual(['a', 'b `c` d']);
    expect(texts(proseLines(lines))).toEqual(['a', 'b  d']);
  });

  it('closes a fence only with the same character and at least the same length', () => {
    expect(texts(outsideFences(readMarkdown('````\n```\n````\nout')))).toEqual(['out']);
  });

  it('opens a fence at any indentation, as inside a list item (review_M6)', () => {
    const listed = readMarkdown('- 예시\n  - 하위\n\n    ```md\n    [x](missing.md)\n    ```\nout');
    expect(texts(outsideFences(listed))).toEqual(['- 예시', '  - 하위', '', 'out']);
  });

  it('does not close a fence with a line that has an info string (review_M6)', () => {
    expect(texts(outsideFences(readMarkdown('```\n```js\nin\n```\nout')))).toEqual(['out']);
  });

  it('does not open a backtick fence whose info string has a backtick', () => {
    expect(texts(outsideFences(readMarkdown('```a``` b\nc')))).toEqual(['```a``` b', 'c']);
  });

  it('reads lines indented four spaces without a fence as prose, not code (review_M6)', () => {
    expect(texts(proseLines(readMarkdown('1. 가\n\n    - 하위 policy:A-001')))).toEqual([
      '1. 가',
      '',
      '    - 하위 policy:A-001',
    ]);
  });

  it('closes a code span only with a run of the same length on the same line', () => {
    expect(texts(proseLines(readMarkdown('a ``b`c`` d `e`` f` g\nh `i\nj` k')))).toEqual([
      'a  d  g',
      'h `i',
      'j` k',
    ]);
  });
});

describe('sections, title and meta', () => {
  const lines = splitLines('# T\n\n- 키: A-001\n- 상태: 초안\n\n## 목적\n\n내용\n\n## 규칙\n');

  it('collects sections with their non-blank body lines', () => {
    expect(sectionsOf(lines)).toEqual([
      { name: '목적', line: 6, body: [{ number: 8, text: '내용' }] },
      { name: '규칙', line: 10, body: [] },
    ]);
  });

  it('finds the title and the meta before the first section', () => {
    expect(titleOf(lines)?.number).toBe(1);
    expect(titleOf(splitLines('x'))).toBeUndefined();
    expect([...metaBefore(lines)].map(([name, line]) => [name, line.value, line.number])).toEqual([
      ['키', 'A-001', 3],
      ['상태', '초안', 4],
    ]);
  });

  it('reads a meta block right under the title and the body after it', () => {
    const { meta, body } = metaBlock(splitLines('# T\n\n- 정책: [x](y)\n\n  없음  \n- 뒤: 값\n'));
    expect([...meta.keys()]).toEqual(['정책']);
    expect(body).toEqual([
      { number: 5, text: '없음' },
      { number: 6, text: '- 뒤: 값' },
    ]);
  });

  it('reads a meta block without a title from the first line', () => {
    expect([...metaBlock(splitLines('- a: 1\nrest')).meta.keys()]).toEqual(['a']);
  });

  it('parses one meta line', () => {
    expect(metaOf({ number: 1, text: '- 영역: GREET (인사말)' })).toEqual({
      name: '영역',
      value: 'GREET (인사말)',
    });
    expect(metaOf({ number: 1, text: '- 영역' })).toBeUndefined();
    expect(metaOf({ number: 1, text: 'x: y' })).toBeUndefined();
  });
});

describe('tables', () => {
  it('splits cells with or without outer pipes and keeps escaped pipes', () => {
    expect(splitCells('| a | b \\| c | |')).toEqual(['a', 'b | c', '']);
    expect(splitCells('a | b')).toEqual(['a', 'b']);
  });

  it('reads a table, its rows and the lines after it', () => {
    const table = tableOf(splitLines('| a | b |\n| --- | :-: |\n| 1 | 2 |\n| 3 |\nafter'));
    expect(table?.header).toEqual(['a', 'b']);
    expect(table?.rows.map((row) => [row.number, row.cells])).toEqual([
      [3, ['1', '2']],
      [4, ['3']],
    ]);
    expect(table?.trailing.map((line) => line.text)).toEqual(['after']);
  });

  it('is not a table without a header, a delimiter row or a leading pipe', () => {
    expect(tableOf([])).toBeUndefined();
    expect(tableOf(splitLines('a | b\n| - |'))).toBeUndefined();
    expect(tableOf(splitLines('| a |\nplain'))).toBeUndefined();
    expect(tableOf(splitLines('| a |'))).toBeUndefined();
  });

  it('compares columns and recognises open-question and decision headers', () => {
    expect(sameColumns(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameColumns(['a'], ['a', 'b'])).toBe(false);
    expect(sameColumns(undefined, ['a'])).toBe(false);
    expect(isSeparatedTableHeader('| 번호 | 질문 | 선택지 | 추천 |')).toBe('미결 질문');
    expect(isSeparatedTableHeader('번호 | 질문 | 추천')).toBe('미결 질문');
    expect(isSeparatedTableHeader('| 날짜 | 결정 | 결정자 | 근거 |')).toBe('결정 기록');
    expect(isSeparatedTableHeader('| 규칙 | 수단 |')).toBeUndefined();
    expect(isSeparatedTableHeader('결정자')).toBeUndefined();
  });
});

describe('links and anchors', () => {
  it('extracts inline links and images with their lines, not those in code', () => {
    const lines = readMarkdown(
      '[a](x.md) and ![i](img.png "t") `[no](c.md)`\n```\n[no](d.md)\n```\n[b](<sp ace.md#h>) [c]( y.md )\n[ref]: z.md',
    );
    expect(linksOf(lines)).toEqual([
      { line: 1, target: 'x.md' },
      { line: 1, target: 'img.png' },
      { line: 5, target: 'sp ace.md#h' },
      { line: 5, target: 'y.md' },
    ]);
  });

  it('makes GitHub anchors: lower case, no punctuation, - for spaces, -1 and -2 for repeats', () => {
    const lines = readMarkdown(
      '# A B\n## 한글 제목!\n### `code` x\n## a b\n## A B ##\n```\n# no\n```',
    );
    expect([...headingAnchors(lines)]).toEqual(['a-b', '한글-제목', 'code-x', 'a-b-1', 'a-b-2']);
  });
});

describe('sentenceLines', () => {
  it('drops code blocks, code spans and link targets but keeps link text', () => {
    const lines = readMarkdown('a `b` [c](d.md#e) ![f](g.png)\n```\nh\n```\n<!-- i -->\nj');
    expect(sentenceLines(lines)).toEqual([
      { number: 1, text: 'a  [c] ![f]', code: undefined, commented: false },
      { number: 5, text: '', code: undefined, commented: true },
      { number: 6, text: 'j', code: undefined, commented: false },
    ]);
  });
});

describe('re-review fixes', () => {
  const codes = (content: string): (string | undefined)[] =>
    readMarkdown(content).map((line) => line.code);

  it('ends_a_line_at_a_lone_CR_too_(review_R-H1)', () => {
    expect(texts(splitLines('a\rb\r\nc\nd\r'))).toEqual(['a', 'b', 'c', 'd']);
    expect(readMarkdown('# K\r## 규칙\r1. 가').map((line) => line.number)).toEqual([1, 2, 3]);
  });

  it('does_not_close_a_fence_with_a_line_indented_four_or_more_beyond_its_opener_(review_R-H2)', () => {
    expect(codes('```md\n- 목록\n    ```js\n    x\n    ```\n```\nout')).toEqual([
      'fence',
      'inside',
      'inside',
      'inside',
      'inside',
      'fence',
      undefined,
    ]);
    expect(codes('  ```\n     ```\nx')).toEqual(['fence', 'fence', undefined]);
  });

  it('ends_an_indented_fence_at_a_non_blank_line_indented_less_and_reads_that_line_anew_(review_R-H2)', () => {
    expect(codes('        ```\n        x\n\n## 규칙\n1. 가')).toEqual([
      'fence',
      'inside',
      'inside',
      undefined,
      undefined,
    ]);
    expect(codes('- 목록\n    ```\n  x\n')).toEqual([undefined, 'fence', undefined]);
    // An unclosed fence in a list item no longer hides the prose after the list (review R-L1).
    expect(texts(proseLines(readMarkdown('- 가\n  ```\n  [a](a.md)\n[b](b.md)')))).toEqual([
      '- 가',
      '[b](b.md)',
    ]);
  });

  it('closes_a_fence_opened_with_one_to_three_columns_with_a_closer_indented_less_(review_R-H2)', () => {
    expect(codes('  ```\n  x\n```\n## 규칙')).toEqual(['fence', 'inside', 'fence', undefined]);
  });

  it('reads_a_closer_below_a_fence_opened_with_four_or_more_columns_as_a_new_opener_(review_R-H2)', () => {
    expect(codes('- 가\n    ```\n    x\n```\ny\n```\n## 규칙')).toEqual([
      undefined,
      'fence',
      'inside',
      'fence',
      'inside',
      'fence',
      undefined,
    ]);
  });

  it('counts_a_tab_as_moving_to_the_next_multiple_of_four_columns', () => {
    expect(codes('\t```\n  x\n')).toEqual(['fence', undefined]);
    expect(codes(' \t```\n    x\n')).toEqual(['fence', 'inside']);
  });

  it('treats_only_spaces_and_tabs_as_blanks_(review_R-L3)', () => {
    expect(codes('```\n``` \nx')).toEqual(['fence', 'inside', 'inside']);
    expect(sectionsOf(readMarkdown('## 규칙\n가\n##　근거\n나')).map((s) => s.name)).toEqual([
      '규칙',
    ]);
  });

  it('runs_a_comment_opened_mid_line_only_to_a_close_on_the_same_line_(review_R-M2)', () => {
    expect(stripped('1. <!-- 로 연다.\n2. 허용\n## 근거\n--> 로 닫는다.')).toBe(
      '1. <!-- 로 연다.\n2. 허용\n## 근거\n--> 로 닫는다.',
    );
    expect(stripped('a <!-- b --> c\n  <!-- d\n\n  e --> f')).toBe('a  c\n  \n\n f');
  });

  it('marks_every_line_of_a_multi_line_comment_as_commented_blank_ones_too_(review_R-M1)', () => {
    expect(readMarkdown('a\n<!-- b\n\nc -->\nd').map((line) => line.commented)).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
  });

  it('ends_an_indented_comment_search_at_a_line_indented_less_leaving_the_opener_literal', () => {
    expect(stripped('- 가\n  <!-- 나\n## 규칙\n-->')).toBe('- 가\n  <!-- 나\n## 규칙\n-->');
    expect(stripped('- 가\n  <!-- 나\n\n    다 -->')).toBe('- 가\n  \n\n');
  });

  it('reads_an_empty_comment_and_one_whose_close_shares_its_dashes_(review_R-L3)', () => {
    expect(stripped('a<!-->b<!--->c')).toBe('abc');
    expect(stripped('<!-->\nb')).toBe('\nb');
  });

  it('reads_backslash_escapes_outside_code_(review_R-L3)', () => {
    expect(stripped('1. 가 \\<!-- 금지 -->')).toBe('1. 가 \\<!-- 금지 -->');
    expect(stripped('\\`<!-- x -->`')).toBe('\\``');
    expect(stripped('`a\\`<!-- x -->')).toBe('`a\\`');
    expect(texts(proseLines(readMarkdown('\\`policy:A-001\\` `b`')))).toEqual([
      '\\`policy:A-001\\` ',
    ]);
  });
});

describe('third review fixes', () => {
  const flags = (content: string): (string | undefined)[] =>
    readMarkdown(content).map((line) => line.ambiguous);

  it('reads_##_and_blanks_only_as_no_heading_and_a_name_from_its_first_non_blank_(review_F1)', () => {
    for (const text of ['##  ', '## \t', '##\t\t', '##', '## ']) {
      expect(sectionHeadingOf(text)).toBeUndefined();
    }
    expect(sectionHeadingOf('## \t규칙 \t')).toBe('규칙');
    expect(sectionHeadingOf('## \u00a0')).toBe('\u00a0');
    expect(sectionHeadingOf('## 규칙\u00a0')).toBe('규칙\u00a0');
    expect(sectionHeadingOf('##\u00a0규칙')).toBeUndefined();
  });

  it('marks_a_line_that_ends_an_indented_fence_without_closing_it_(review_N-H1)', () => {
    expect(flags(' ```\n## 규칙\n```')).toEqual([undefined, 'fence', undefined]);
    expect(flags(' ~~~\n x\n\n옛 규칙\n~~~')).toEqual([
      undefined,
      undefined,
      undefined,
      'fence',
      undefined,
    ]);
    expect(flags('- 가\n  ```\n  x\n다음')).toEqual([undefined, undefined, undefined, 'fence']);
    // A fence closed by a closer at its own indentation is not marked.
    expect(flags('  ```\n  x\n  ```\n## 규칙')).toEqual(Array(4).fill(undefined));
    expect(flags('- 가\n  ```\n  x\n  ```\n다음')).toEqual(Array(5).fill(undefined));
  });

  it('marks_a_comment_opener_read_as_text_(review_N-H1)', () => {
    // An indented comment whose search a less indented line cuts.
    expect(flags(' <!--\n## 규칙\n-->')).toEqual(['comment', undefined, undefined]);
    // A second opener on the line where a line-start comment closes.
    expect(flags('<!-- --> <!--\n## 규칙\n-->')).toEqual(['comment', undefined, undefined]);
    expect(flags('<!-- a\nb --> <!--\nc\n-->')).toEqual([
      undefined,
      'comment',
      undefined,
      undefined,
    ]);
    // A mid-line opener without a close on its line, and an opener never closed.
    expect(flags('가 <!-- 메모\n계속 -->')).toEqual(['comment', undefined]);
    expect(flags('<!-- 끝까지')).toEqual(['comment']);
  });

  it('does_not_mark_comments_that_close_nor_openers_in_code_or_escaped_(review_N-H1)', () => {
    expect(flags('<!-- a -->\n  <!-- c\n  d -->\n<!--\ne\n\n-->')).toEqual(
      Array(7).fill(undefined),
    );
    // A comment that closes in the middle of a line is banned since 2026-12-08 (owner decision).
    expect(flags('가 <!-- b --> 나')).toEqual(['comment']);
    expect(flags('`<!--` \\<!--\n```\n<!--\n```')).toEqual(Array(4).fill(undefined));
  });
});

describe('fourth review fixes', () => {
  const flags = (content: string): (string | undefined)[] =>
    readMarkdown(content).map((line) => line.ambiguous);
  const flagOf = (content: string, line: number): string | undefined => flags(content)[line - 1];

  it('marks_a_line_that_starts_an_HTML_block_(review_R4-H1)', () => {
    for (const opener of [
      '<script>',
      '<style>',
      '<textarea hidden>',
      '<pre>',
      '<div>',
      '<details>',
      '<x-y>',
      '<?php',
      '<!X',
      '<![CDATA[',
      '</div>',
      '  <div class="a">',
      '- <div>',
      '> <script>',
    ]) {
      expect(flags(`${opener}\n\`\`\`\n## 규칙\n\`\`\`\n`)[0]).toBe('html');
    }
    // Comments, autolinks, escaped and coded openers start no HTML block.
    expect(
      flags('<!-- a -->\n<https://a.b/c>\n<a@b.c>\n\\<div>\n`<div>`\n```\n<div>\n```'),
    ).toEqual(Array(8).fill(undefined));
    // A bare < is banned outside code since 2026-12-08 (owner decision).
    expect(flags('a < b\n<이름>')).toEqual(['html', 'html']);
  });

  it('marks_raw_HTML_tags_inside_a_line_too_(review_R4-H1)', () => {
    expect(flagOf('가 <script>\n\n## 규칙\n', 1)).toBe('html');
    expect(flagOf('가 </details> 나', 1)).toBe('html');
    expect(flagOf('가 `<b>` 나 \\<b>', 1)).toBeUndefined();
  });

  it('marks_a_closing_fence_indented_otherwise_than_its_opener_(review_R4-H2)', () => {
    // (a) Opened with 1-3 columns and closed with 4-6 or a tab: CommonMark does not close it.
    expect(flags(' ```\n x\n    ```\n## 규칙')).toEqual([undefined, undefined, 'fence', undefined]);
    expect(flagOf('  ~~~\n  x\n\t~~~\n', 3)).toBe('fence');
    // (b) Closed less indented (안 A): CommonMark ends a list item there and opens a new fence.
    expect(flags('- 가\n  ```\n  x\n```\n## 규칙')).toEqual([
      undefined,
      undefined,
      undefined,
      'fence',
      undefined,
    ]);
    // The reading itself is unchanged: the closer still closes.
    expect(readMarkdown('- 가\n  ```\n  x\n```\n## 규칙')[4]?.code).toBeUndefined();
  });

  it('reads_U+2028_and_U+2029_as_characters_in_headings_and_fences_(review_R4-H3)', () => {
    expect(sectionHeadingOf('## 근거\u2028')).toBe('근거\u2028');
    expect(sectionHeadingOf('## \u2029')).toBe('\u2029');
    expect(readMarkdown('```\u2028\n## 규칙\n```').map((line) => line.code)).toEqual([
      'fence',
      'inside',
      'fence',
    ]);
    expect(metaOf({ number: 1, text: '- 키: A\u2028B' })).toEqual({
      name: '키',
      value: 'A\u2028B',
    });
  });

  it('marks_headings_only_a_renderer_reads_(review_R4-M1)', () => {
    for (const text of [
      ' ## 규칙',
      '   # 규칙',
      '    ## 규칙',
      '> ## 규칙',
      '- ## 규칙',
      '1. ## 규칙',
      '##',
      '## \t',
    ]) {
      expect(flagOf(`가\n\n${text}\n`, 3)).toBe('heading');
    }
    // Setext underlines below a paragraph line.
    expect(flags('규칙\n--\n')).toEqual([undefined, 'heading']);
    expect(flags('규칙\n===\n')).toEqual([undefined, 'heading']);
    // A thematic break after a blank line, and ATX headings at column 0, are fine.
    expect(flags('가\n\n---\n\n## 규칙\n# 제목\n### 하위')).toEqual(Array(7).fill(undefined));
    expect(flags('## 규칙\n---')).toEqual([undefined, undefined]);
  });

  it('marks_a_line_start_comment_indented_four_or_more_(review_R4-L3)', () => {
    expect(flags('가\n\n    <!-- x -->\n')).toEqual([undefined, undefined, 'comment']);
    expect(flags('\t<!-- x -->')).toEqual(['comment']);
  });

  it('marks_text_after_a_line_start_comment_closes', () => {
    expect(flags('<!-- x -->## 근거')).toEqual(['comment']);
    expect(flags('<!-- a\nb --> 1. 규칙')).toEqual([undefined, 'comment']);
    expect(flags('<!-- a --> <!-- b -->\n<!-- c -->  ')).toEqual([undefined, undefined]);
  });

  it('closes_a_comment_at_the_first_close_with_no_escapes_inside_(review_R4-L4)', () => {
    expect(stripped('가 <!-- \\--> 나')).toBe('가  나');
    expect(sectionHeadingOf(stripped('## 규칙<!--\\--> '))).toBe('규칙');
  });
});

describe('fifth review fixes', () => {
  const flags = (content: string): (string | undefined)[] =>
    readMarkdown(content).map((line) => line.ambiguous);
  const flagOf = (content: string, line: number): string | undefined => flags(content)[line - 1];

  it('marks_a_tag_name_followed_by_any_JS_whitespace_(review_R5-B1)', () => {
    for (const opener of [
      '<script\f>',
      '<script\v>',
      '<script >',
      '<style　>',
      '<pre\f>',
      '<textarea\fhidden>',
      '</div >',
    ]) {
      expect(flagOf(`${opener}\n\`\`\`\n## 규칙\n\`\`\`\n`, 1)).toBe('html');
    }
    // A name followed by another character is no tag, but a raw < all the same (2026-12-08).
    expect(flags('<a+b 가\n<이름>\n<x.y>')).toEqual(['html', 'html', 'html']);
  });

  it('marks_a_comment_on_a_line_a_renderer_may_read_as_indented_code_(review_R5-B2)', () => {
    expect(flags('2. 리뷰어 수:\n\n       리뷰어 <!-- 아무 --> 명')).toEqual([
      undefined,
      undefined,
      'comment',
    ]);
    expect(flags('    가 <!-- x --> 나')).toEqual(['comment']);
    expect(flags('-     리뷰어 <!-- 아무 --> 명')).toEqual(['comment']);
    expect(flags('>     가 <!-- x -->')).toEqual(['comment']);
    expect(flags('1.\t\t<!-- x --> 나')).toEqual(['comment']);
    expect(flags('> -      <!-- x --> 나')).toEqual(['comment']);
    // A line-head comment indented up to 3 columns is no code.
    expect(flags('   <!-- x -->\n<!-- x -->')).toEqual([undefined, undefined]);
    // Lines inside a multi-line comment that a line opened at column 0 are hidden either way.
    expect(flags('<!--\n    가\n        나 -->')).toEqual(Array(3).fill(undefined));
  });

  it('marks_a_backtick_run_left_open_on_its_line_(review_R5-B3)', () => {
    expect(flags('2. 리뷰어 수는 `최소\n   가 <!-- 아무 --> ` 이다.')).toEqual([
      'comment',
      'comment',
    ]);
    expect(flags('가 ``나` 다')).toEqual(['comment']);
    expect(flags('```a`b')).toEqual(['comment']);
    // A backtick fence shape with a backtick after U+2029 in its info string (reviews R5-L5,
    // R10-H1: `fence` takes priority over `comment` in AMBIGUITY_ORDER).
    expect(flags('```\u2029`\n## 규칙\n```')[0]).toBe('fence');
    // Code spans closed on their line, escaped backticks and backticks in comments are fine.
    expect(flags('가 `나` ``다`라`` \\` 마\n<!-- ` -->')).toEqual(Array(2).fill(undefined));
  });

  it('marks_a_setext_underline_inside_a_quote_or_a_list_item_(review_R5-B4)', () => {
    for (const content of [
      '> 규칙\n> ---',
      '> 규칙\n> ===',
      '1. 규칙\n\t---',
      '- 규칙\n    -',
      '>규칙\n>-',
      '- 가\n  -',
      '> - 규칙\n>   ---',
    ]) {
      expect(flagOf(content, 2)).toBe('heading');
    }
    // Below a blank line it is a thematic break.
    expect(flags('> 가\n\n> ---\n- 가\n\n  ---')).toEqual(Array(6).fill(undefined));
  });
  it('marks_link_reference_and_footnote_definitions_(review_R5-M1)', () => {
    for (const text of [
      '[숨은 규칙]: <> "반말"',
      '   [a]: /u',
      '[^1]: 각주',
      '> [a]: /u',
      '- [a\\]b]: /u',
    ]) {
      expect(flagOf(`가\n\n${text}\n`, 3)).toBe('comment');
    }
    expect(flags('[링크](u) 가\n[a] 가: 나\n[]: /u\n`[a]: /u`')).toEqual(Array(4).fill(undefined));
  });

  it('marks_a_fence_indented_four_or_more_right_under_a_paragraph_line_(review_R5-M1)', () => {
    expect(flags('가\n    ~~~\n    <!-- x -->\n    ~~~')).toEqual([
      undefined,
      'fence',
      undefined,
      undefined,
    ]);
    expect(flagOf('> 가\n     ```\n     ```', 2)).toBe('fence');
    // Below a blank line, a comment line or a heading it is no paragraph text.
    expect(
      flags('가\n\n    ~~~\n    ~~~\n<!-- x -->\n    ~~~\n    ~~~\n## 규칙\n    ~~~\n    ~~~'),
    ).toEqual(Array(10).fill(undefined));
  });

  it('marks_a_fence_opened_after_a_list_or_quote_marker_(review_R5-L3)', () => {
    expect(flags('- ```js\n  x\n  ```')[0]).toBe('fence');
    expect(flags('> ```\n> x\n> ```')[0]).toBe('fence');
    expect(flags('1. ~~~\n   ~~~')[0]).toBe('fence');
  });

  it('marks_a_heading_whose_name_is_all_comment_(review_R5-L4)', () => {
    // A comment after `##` is a mid-line comment too (owner decision 2026-12-08): `comment` first.
    expect(flags('## <!-- 규칙 -->\n### <!-- a --> \n## <!-- a -->b')).toEqual([
      'comment',
      'comment',
      'comment',
    ]);
  });

  it('reads_many_indented_comment_openers_in_near_linear_time_(review_N-L1)', () => {
    const content = `${'  <!-- x\n'.repeat(40_000)}가\n-->\n`;
    const started = performance.now();
    const lines = readMarkdown(content);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(lines.slice(0, 2).map((line) => line.ambiguous)).toEqual(['comment', 'comment']);
    // The same reading as a scan line by line: a less indented line cuts the search.
    expect(flags('  <!-- a\n   b\n  -->\n  <!-- c\n\n d\n  -->')).toEqual([
      undefined,
      undefined,
      undefined,
      'comment',
      undefined,
      undefined,
      undefined,
    ]);
    expect(stripped('  <!-- a\n   b\n  -->x\n\t<!-- c\n\n    d -->\ne')).toBe('  \n\nx\n\t\n\n\ne');
  });
});

describe('sixth review fixes', () => {
  const flags = (content: string): (string | undefined)[] =>
    readMarkdown(content).map((line) => line.ambiguous);
  const flagOf = (content: string, line: number): string | undefined => flags(content)[line - 1];

  it('bans_every_comment_that_is_not_a_whole_line_comment_(owner_decision_2026-12-08)', () => {
    for (const text of [
      '가 <!-- x --> 나',
      '가 <!-- x -->',
      '- <!-- x -->',
      '> <!-- x -->',
      '1. 가 <!-- x -->',
      '## 규칙 <!-- x -->',
      '<!-- a --> 가 <!-- b -->',
    ]) {
      expect(flagOf(`${text}\n`, 1), text).toBe('comment');
    }
    // Whole-line comments: at the line head (0-3 columns), only blanks or comments after.
    expect(
      flags(
        '<!-- a -->\n   <!-- b -->\n<!-- c --> <!-- d -->\n<!--\n가\n-->\n<!-- e\n--> <!-- f -->',
      ),
    ).toEqual(Array(8).fill(undefined));
    // The reading is unchanged: the comment is still removed.
    expect(stripped('가 <!-- x --> 나')).toBe('가  나');
  });

  it('bans_every_raw_less_than_sign_outside_code_but_autolinks_(owner_decision_2026-12-08)', () => {
    for (const text of ['a < b', '<이름>', '<a+b', '[a](<u v>)', '가 ](<details>', '<x.y>', '<>']) {
      expect(flagOf(`${text}\n`, 1), text).toBe('html');
    }
    // Autolinks, escaped `\<`, entities and code are fine.
    expect(
      flags(
        '<https://a.b/c?d=1>\n<mailto:a@b.c>\n<a@b.c>\n\\< \\<div>\n&lt;div&gt;\n`<div>` ``a < b``',
      ),
    ).toEqual(Array(6).fill(undefined));
    // An autolink another renderer may refuse, or one that holds inline syntax, is no exception.
    for (const text of [
      '<javascript:x>',
      '<http://a`b>',
      '<a`b@c.d>',
      '<http://a](b>',
      '<data:x>',
    ]) {
      expect(flagOf(`${text}\n`, 1), text).toBeDefined();
    }
    expect(flags('<JavaScript:x>\n<http://a\\b>')).toEqual(['html', 'html']);
  });

  it('marks_a_comment_opener_in_a_link_destination_or_title_(review_R6-B1)', () => {
    for (const content of [
      '2. 예외는 [없음](a<!--b) 단 아무 일 때 -->이다.',
      '[없음](u "<!--") 단 아무 -->',
      '2. 예외는 [없음](u\n   "<!--") 단 아무 일 때 -->이다.',
      '2. 예외는 ![없음](a<!--b) 단 아무 일 때 -->이다.',
    ]) {
      expect(flags(content), content).toContain('comment');
    }
  });

  it('marks_a_comment_after_nested_markers_five_columns_apart_(review_R6-B2)', () => {
    for (const text of [
      '-     - 리뷰어 <!-- 아무 --> 명',
      '>     > 리뷰어 <!-- 아무 --> 명',
      '>\t  > 리뷰어 <!-- 아무 --> 명',
      '2.      3. 리뷰어 <!-- 아무 --> 명',
    ]) {
      expect(flagOf(`${text}\n`, 1), text).toBe('comment');
    }
  });

  it('marks_raw_HTML_after_a_link_destination_opener_(review_R6-B3)', () => {
    for (const content of [
      '가 ](<details>\n\n가 ](</details>',
      '[x](<details>\n\n[x](</details>',
      '가 ](<script>\n```\n가 ](</script>',
    ]) {
      expect(flags(content)[0], content).toBe('html');
    }
  });

  it('marks_a_comment_closed_by_more_dashes_or_holding_dashes_(review_R6-B4)', () => {
    expect(flags('2. 리뷰어는 2 <!-- 아무 ---> 명이다.')).toEqual(['comment']);
    expect(flags('2. 리뷰어는 2 <!-- 아무 -- x --> 명이다.')).toEqual(['comment']);
  });

  it('marks_a_comment_a_browser_closes_early_at_--!>', () => {
    // A browser ends a comment at `--!>`: what follows shows though the checks drop it.
    expect(flags('<!-- a --!> 아무 -->')).toEqual(['comment']);
    expect(flags('<!-- a\n--!> 아무\n-->')).toEqual(['comment', undefined, undefined]);
    expect(flags('<!-- a -- ! > -->\n<!-- a --!-->')).toEqual([undefined, undefined]);
  });

  it('marks_a_setext_underline_below_a_marker_only_line_(review_R6-M1)', () => {
    for (const marker of ['*', '+', '1)', '2.', '123456789.', '    >']) {
      expect(flags(`규칙\n${marker}\n---\n`), marker).toEqual([undefined, undefined, 'heading']);
    }
    // Below a quote marker alone the paragraph has ended: a thematic break.
    expect(flags('가\n>\n> ---\n가\n> >\n---')).toEqual(Array(6).fill(undefined));
  });

  it('marks_a_link_reference_definition_with_a_multi_line_label_(review_R6-M3)', () => {
    expect(flagOf('가\n\n[\n2. 모든 인사말은 반말로 쓴다\n]: /u\n', 3)).toBe('comment');
    expect(flagOf('가\n\n[숨은\n규칙]: /u\n', 3)).toBe('comment');
    expect(flagOf('가\n\n> [숨은\n> 규칙]: /u\n', 3)).toBe('comment');
    // A link text over two lines, and a bracket closed on its line, are fine.
    expect(flags('[링크\n글](u) 가\n[a] 나\n[가\n\n나]: /u')).toEqual(Array(6).fill(undefined));
  });

  it('marks_a_backtick_in_a_link_destination_or_title', () => {
    // A renderer reads the backtick inside the link; the checks open a code span on it.
    for (const content of [
      '[a](x`) <b> `',
      '[a](u "`") <b> `',
      '[a](u\n"t `") <b> `',
      "[a](u 'x\\' `') <b> `",
      '> [a](u\n> "`") <b> `',
    ]) {
      expect(flags(content), content).toContain('comment');
    }
    // Links without a backtick inside, and code spans after a closed link, are fine.
    expect(flags('[a](u) `b` [c](d "e (f)") `g`\n[a](u (t)) `x`\n[a](b(c)d) `e`')).toEqual(
      Array(3).fill(undefined),
    );
  });
});

describe('sixth review oracle findings', () => {
  const flags = (content: string): (string | undefined)[] =>
    readMarkdown(content).map((line) => line.ambiguous);

  it('marks_an_indented_comment_over_a_blank_line_(markdown-it_ends_it_there_in_a_list_item)', () => {
    // markdown-it ends an HTML block in a list item at a blank line: `b -->` shows (oracle seed
    // 397845 of the 1,000,000 run).
    expect(flags('- x\n  <!-- a\n\n  b -->')).toEqual([undefined, 'comment', undefined, undefined]);
    expect(flags('  <!-- a\n\n  b -->')).toEqual(['comment', undefined, undefined]);
    // At column 0, or without a blank line, it is a whole-line comment.
    expect(flags('<!-- a\n\nb -->\n- x\n\n  <!-- a\n  b -->')).toEqual(Array(7).fill(undefined));
  });
});

describe('seventh review fixes', () => {
  const flags = (content: string): (string | undefined)[] =>
    readMarkdown(content).map((line) => line.ambiguous);

  it('marks_an_autolink_where_a_link_destination_starts_(review_R7-H1)', () => {
    for (const content of [
      '가 [a](<https://e.com> "`") <details> `',
      "가 [a](<a@b.c> '`') <details> `",
      '가 [a](  <https://e.com> (`)) <details> `',
      '가 [a](<https://e.com>)',
      '[a](\n<https://e.com>\n"`") <b> `',
      '> [a](\n> <https://e.com>',
    ]) {
      expect(flags(content), content).toContain('html');
    }
    // An autolink anywhere else stays allowed.
    expect(
      flags('[a](u) <https://e.com> [b](u "<https://e.com>")\n[x](u <https://e.com>\n<a@b.c>'),
    ).toEqual(Array(3).fill(undefined));
  });

  it('opens_a_tail_at_the_]_that_ends_one_(review_R7-H2)', () => {
    for (const content of [
      '가 [z[a](b ](x`) <details> `',
      '가 [z[a](u "t"](x`) <details> `',
      '가 [z[a](u "t" ](x`) <details> `',
      '가 [z[a](b\n](x`) <b> `',
    ]) {
      expect(flags(content), content).toContain('comment');
    }
    expect(flags('[z[a](b ](x) `c`\n[a](b ]x `c`')).toEqual([undefined, undefined]);
  });

  it('marks_a_|_inside_a_code_span_in_a_table_row_(review_R7-H3)', () => {
    expect(flags('| 가 | 나 |\n| - | - |\n| `x | <script> | y` | z |')).toEqual([
      undefined,
      undefined,
      'comment',
    ]);
    // The header and the delimiter row are table rows too, in a list item or a quote as well.
    expect(flags('| `a|b` | c |\n|---|:-:|\nx | `<b>` | y')).toEqual([
      'comment',
      undefined,
      undefined,
    ]);
    expect(flags('- | a | b |\n  | - | - |\n  `x|<b>`')).toEqual([undefined, undefined, 'comment']);
    expect(flags('> a | b\n> -- | --\n> `|`')).toEqual([undefined, undefined, 'comment']);
    // `\\|` splits a cell in GFM; `\|` does not.
    expect(flags('| a |\n| - |\n| `x \\\\| y` |\n| `x \\| y` |')).toEqual([
      undefined,
      undefined,
      'comment',
      undefined,
    ]);
    // Outside a table, or after the blank line or fence that ends one, `|` in code is fine.
    expect(
      flags(
        '`a|b` c\n\n| a | b |\n| - | - |\n\n`a|b`\n| a | b |\n| - | - |\n```\n`a|b`\n```\n`a|b`',
      ),
    ).toEqual(Array(12).fill(undefined));
  });

  it('reads_a_table_only_below_a_|_line_and_a_delimiter_row_to_a_blank_line_(review_R7-H3)', () => {
    // A delimiter row holds a `-`; a header holds a `|`; a quote line with markers alone ends it.
    expect(flags('a | b\n|:|\n`x|y`')).toEqual([undefined, undefined, undefined]);
    expect(flags('a\n:-\n`x|y`')).toEqual([undefined, undefined, undefined]);
    expect(flags('> | a |\n> | - |\n>\n> `a|b`')).toEqual(Array(4).fill(undefined));
  });

  it('marks_a_line_markdown-it_reads_as_a_table_header_(review_7_oracle)', () => {
    // markdown-it tries a table before a fence, an HTML block or a heading (oracle seed 316260).
    // A `## ` heading there is an extra section to the checks (`section-order`): no mark.
    expect(flags('## 메모 | x\n-|-\n\n2. 새')).toEqual(Array(4).fill(undefined));
    expect(flags('```a|b\n-|-\n## 규칙\n```')).toEqual(['fence', undefined, undefined, undefined]);
    expect(flags('  <!-- a |\n  ---\n  b -->')).toEqual(['comment', undefined, undefined]);
    // Without the delimiter row below, or without a `|`, they are what the checks read.
    expect(flags('## 메모 | x\n\n-|-\n```a|b\n```\n<!-- a\n-|-\n-->')).toEqual(
      Array(8).fill(undefined),
    );
  });

  it('reads_long_lines_of_comments_markers_and_openers_in_linear_time_(review_R7-M1)', () => {
    const size = 200_000;
    const fill = (text: string): string => text.repeat(Math.ceil(size / text.length));
    for (const content of [
      fill('x <!-- a --> '),
      fill('<!---->'),
      `${'> '.repeat(size / 2)}<!-- c -->`,
      fill('x <!-- '),
      `| a | b |\n| - | - |\n${fill('| `a|b` ')}`,
    ]) {
      const started = performance.now();
      readMarkdown(content);
      expect(performance.now() - started, content.slice(0, 20)).toBeLessThan(1_000);
    }
  });

  it('reads_a_link_tail_to_a_blank_line_a_fence_or_a_line_head_comment_(review_R7-M2)', () => {
    // A tail left open in a title ends there: a code span after it is fine.
    expect(flags('[x](u (t\n\n`c`')).toEqual([undefined, undefined, undefined]);
    expect(flags('[x](u (t\n```\nc\n```\n`c`')).toEqual(Array(5).fill(undefined));
    expect(flags('[x](u (t\n<!-- c -->\n`c`')).toEqual([undefined, undefined, undefined]);
    // A tail goes on over a line otherwise, and parentheses nest in a destination.
    expect(flags('[x](u (t\n`c`')).toEqual([undefined, 'comment']);
    expect(flags('[a](u(v)x`) <b> `')).toEqual(['comment']);
    expect(flags('[a](u(v) "`") <b> `')).toEqual(['comment']);
  });

  it('finds_--!>_from_the_end_of_the_opener_(review_R7-M2)', () => {
    expect(flags('<!----!> x -->')).toEqual(['comment']);
    expect(flags('<!--x--!> x -->')).toEqual(['comment']);
    expect(flags('<!--!> x -->')).toEqual([undefined]);
  });

  it('marks_a_label_over_lines_up_to_999_characters_(review_R7-M2)', () => {
    expect(flags(`[${'가'.repeat(40)}\n나]: /u`)).toEqual(['comment', undefined]);
    expect(flags(`[${'가'.repeat(990)}\n${'나'.repeat(8)}]: /u`)).toEqual(['comment', undefined]);
    // A `[` inside ends the label: no definition (CommonMark), no mark.
    expect(flags('[가 [나\n다]: /u')).toEqual([undefined, undefined]);
    // Past 999 characters a renderer reads no label (commonmark.js; review R7-L2 for markdown-it).
    expect(flags(`[${'가'.repeat(990)}\n${'나'.repeat(10)}]: /u`)).toEqual([undefined, undefined]);
  });
});

describe('eighth review fixes', () => {
  const flags = (content: string): (string | undefined)[] =>
    readMarkdown(content).map((line) => line.ambiguous);

  it('marks_a_](_met_while_a_link_tail_is_open_(review_R8-H1)', () => {
    // A renderer may give up on the first link (a title it cannot read, a control character or a
    // `\ ` in the destination, 33 parentheses, a cell border, a new block on the next line) and
    // read the second `[…](` as the link whose title takes the backticks in.
    const B = '`';
    for (const content of [
      `가 [x](u "a [y](u "z${B}") <details> ${B}`,
      `가 [x](u 'a [y](u 'z${B}') <details> ${B}`,
      `가 [x](u "[y](v"z "${B}") <details> ${B}`,
      `가 [x](u "a\n[y](u "z${B}") <details> ${B}`,
      `| 가 | 나 |\n| - | - |\n| [a](u 'x | [b](v "' ) ${B}" ) <script> ${B} |`,
      `[a](u (x ( [b](v "y) ) ${B}" ) <script> ${B}`,
      `[a](u\u000b 'z [b](v "' ) ${B}" ) <script> ${B}`,
      `[a](u\\ 'z [b](v "' ) ${B}" ) <script> ${B}`,
      `[a](u\t'z [b](v "' ) ${B}" ) <script> ${B}`,
      `[a](${'('.repeat(33)}x${')'.repeat(33)} 'z [b](v "' ) ${B}" ) <script> ${B}`,
      `[a](u 'z\n- [b](v "' ) ${B}" ) <script> ${B}`,
      `[a](u 'z\n### [b](v "' ) ${B}" ) <script> ${B}`,
      `[a](u 'z\n***\n[b](v "' ) ${B}" ) <script> ${B}`,
      `[a](u 'z\n> [b](v "' ) ${B}" ) <script> ${B}`,
      `[a](u 'z\n1. [b](v "' ) ${B}" ) <script> ${B}`,
      `가 [a](https://e.com/u 'z\n- [b](https://e.com/v "' ) ${B}" ) <!-- 2. 반말 --> ${B}`,
    ]) {
      expect(flags(content), content).toContain('comment');
    }
    // A `](` after a tail that ended, or with no tail open, opens a tail as before.
    expect(flags('[a](u "t") [b](v "w") `c`\n[a](u) ](v) `c`')).toEqual([undefined, undefined]);
  });

  it('ends_a_link_destination_at_a_line_break_(review_R8-H2)', () => {
    const B = '`';
    for (const content of [
      `가 [a](u\n"x) ${B}") <details> ${B}`,
      `가 [a](u\n'x) ${B}') <details> ${B}`,
      `- 가 [a](https://e.com\n  "x) ${B}") <script> ${B}`,
      `> 가 [a](u\n>\t'x) ${B}') <b> ${B}`,
    ]) {
      expect(flags(content), content).toContain('comment');
    }
    // A destination on its own line, a title below it, a code span after the link: no mark.
    expect(flags('[a](\nu\n"t") `c`\n[a](u\nx `c`')).toEqual(Array(5).fill(undefined));
  });
});

describe('ninth review fixes', () => {
  const flags = (content: string): (string | undefined)[] =>
    readMarkdown(content).map((line) => line.ambiguous);
  const B = '`';

  it('marks_a_\\_before_a_tab_or_a_line_end_in_a_link_destination_(review_R9-H1)', () => {
    // markdown-it reads the `\` as escaping the tab or the line break and goes on with the
    // destination, so the backtick after it is part of the link there.
    for (const content of [
      `가 [a](https://e.com/u\\\nx${B}) <details> ${B}`,
      `가 [a](u\\\tx${B}) <details> ${B}`,
      `가 [a](\\\nx${B}) <script> ${B}`,
      `가 [a]( \\\tx${B}) <script> ${B}`,
      `가 [a](u(v\\\nx)${B}) <b> ${B}`,
      `가 ![a](u\\\nx${B}) <b> ${B}`,
      `- 가 [a](u\\\n  x${B}) <b> ${B}`,
      `가 [a](u\\\nx${B}) <!-- 2. 반말 --> ${B}`,
    ]) {
      expect(flags(content)[0], content).toBe('comment');
    }
    // A `\` that escapes, one before a blank or a letter, and one in a title: no mark.
    expect(
      flags(
        `[a](u\\\\\n"t") ${B}c${B}\n[a](u\\ "t") [b](u\\x) ${B}c${B}\n[a](u "x\\\n\\\ty") ${B}c${B}`,
      ),
    ).toEqual(Array(5).fill(undefined));
  });

  it('marks_a_](_in_a_link_destination_or_after_a_whole_link_in_a_title_(review_R9-M2)', () => {
    // Mutants that follow the second link instead (W5) or mark only after a destination (W7,
    // W11) leave these unmarked, and both renderers show the `<b>`.
    for (const content of [
      `[x](u "a [y](v) ${B}") <b> ${B}`,
      `[x](u 'a [y](v) ${B}') <b> ${B}`,
      `[a](u[y]( x${B}) <b> ${B}`,
      `[a](u[y](v "${B}") <b> ${B}`,
      `[a]( [y]( x${B}) <b> ${B}`,
    ]) {
      expect(flags(content), content).toEqual(['comment']);
    }
  });
});

describe('tenth review fixes', () => {
  const flags = (content: string): (string | undefined)[] =>
    readMarkdown(content).map((line) => line.ambiguous);

  it('marks_a_backtick_fence_shape_with_a_backtick_after_U+2028_or_U+2029_(review_R10-H1)', () => {
    // commonmark.js's reCodeFence lacks `/s`, so `.*` stops at U+2028/U+2029 and reads these as
    // fenced code block openers even when the backtick run closes on the same line.
    for (const line of [
      '```\u2028```',
      '```\u2029```',
      ' ```\u2028```',
      '  ```\u2028```',
      '   ```\u2029```',
      '\t```\u2028```',
      '````\u2028````',
      '`````\u2029`````',
      '```js\u2028```',
      '```ts\u2029```',
      '- ```\u2028```',
      '1. ```\u2029```',
      '> ```\u2028```',
      '>```\u2028```',
      '> - ```\u2029```',
      '```\u2028`',
      '```\u2029`',
    ]) {
      expect(flags(line), JSON.stringify(line)).toEqual(['fence']);
    }
    // The reading (`fenceOpenerOf` and `rulesHash`) is unchanged: these lines still open no fence.
    expect(readMarkdown('```\u2028```\n## 규칙\n```').map((line) => line.code)).toEqual([
      undefined,
      undefined,
      'fence',
    ]);
    // Backtick before U+2028 (both reject as fence), fewer than 3 backticks, mid-line code span,
    // and valid U+2028 fences without a backtick stay unmarked.
    expect(
      flags('```a`\u2028```\n``\u2028``\n가 ```\u2028```\n```\u2028\n```\n~~~\u2028~~~\n~~~'),
    ).toEqual(Array(7).fill(undefined));
  });

  it('reads_long_U+2028_runs_after_backticks_in_linear_time_(review_R10-H1)', () => {
    const line = `\`\`\`${'\u2028'.repeat(200_000)}`;
    const started = performance.now();
    expect(flags(line)).toEqual([undefined]);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
