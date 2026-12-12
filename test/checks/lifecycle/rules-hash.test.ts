import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { rulesHash, rulesHeadingLine } from '../../../src/checks/lifecycle/rules-hash.ts';
import { checkPolicyBody } from '../../../src/checks/policies/docs.ts';
import { samplePolicy } from '../../helpers/checks.ts';

const sha = (text: string): string =>
  `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

const body = (rules: string, after = '## 근거\n\n이유\n'): string =>
  `# K\n\n## 목적\n\n목적\n\n## 규칙\n${rules}\n${after}`;

describe('rulesHash', () => {
  it('matches the hashes recorded in the sample registry', () => {
    for (const key of ['GREET-001', 'GREET-002']) {
      const { entry, body: text } = samplePolicy(key);
      expect(rulesHash(text)).toBe(entry.rulesHash);
    }
  });

  it('hashes the section lines joined by LF, without leading or trailing blank lines', () => {
    expect(rulesHash(body('\n\n1. 가\n2. 나\n\n'))).toBe(sha('1. 가\n2. 나'));
  });

  it('gives the same hash for CRLF and CR line ends', () => {
    const lf = rulesHash(body('1. 가\n\n2. 나'));
    expect(rulesHash(body('1. 가\n\n2. 나').replace(/\n/g, '\r\n'))).toBe(lf);
    expect(rulesHash(body('1. 가\n\n2. 나').replace(/\n/g, '\r'))).toBe(lf);
  });

  it('ignores HTML comments: a line that holds only a comment disappears', () => {
    const plain = rulesHash(body('1. 가\n2. 나'));
    expect(rulesHash(body('<!-- 메모 -->\n1. 가\n<!-- 둘\n줄 -->\n2. 나'))).toBe(plain);
    expect(rulesHash(body('1. 가 <!-- 메모 -->\n2. 나'))).toBe(sha('1. 가\n2. 나'));
    expect(rulesHash(body('1. 가\n\n<!-- 메모 -->\n\n2. 나'))).toBe(sha('1. 가\n\n2. 나'));
  });

  it('keeps_comment_markers_in_code_spans_so_a_changed_rule_changes_the_hash_(review_M1)', () => {
    const policy = (word: string): string =>
      body(
        `1. HTML 주석 \`<!--\` 를 쓰지 않는다.\n2. 인사말 끝 느낌표는 ${word}한다.`,
        '## 근거\n\n주석은 `-->` 로 닫는다.\n',
      );
    expect(rulesHash(policy('허용'))).not.toBe(rulesHash(policy('금지')));
    expect(rulesHash(policy('허용'))).toBe(
      sha('1. HTML 주석 `<!--` 를 쓰지 않는다.\n2. 인사말 끝 느낌표는 허용한다.'),
    );
  });

  it('keeps_comments_inside_code_blocks_as_part_of_the_rules_(review_M1)', () => {
    const example = (text: string): string =>
      body(`1. 예시:\n\n\`\`\`html\n<!-- ${text} -->\n\`\`\``);
    expect(rulesHash(example('가'))).not.toBe(rulesHash(example('나')));
    expect(rulesHash(example('가'))).toBe(sha('1. 예시:\n\n```html\n<!-- 가 -->\n```'));
  });

  it('keeps_comments_inside_a_fence_indented_under_a_list_item_(review_M6)', () => {
    const example = (text: string): string =>
      body(`- 가\n  - 나\n\n    \`\`\`html\n    <!-- ${text} -->\n    \`\`\``);
    expect(rulesHash(example('가'))).not.toBe(rulesHash(example('나')));
  });

  it('does_not_end_the_section_at_a_##_line_after_a_fence_line_with_an_info_string_(review_M6)', () => {
    const fenced = body('1. 가\n\n```\n```md\n## 예시\n```\n\n2. 나');
    expect(rulesHash(fenced)).toBe(sha('1. 가\n\n```\n```md\n## 예시\n```\n\n2. 나'));
  });

  it('ignores trailing whitespace but not leading whitespace or inner spaces', () => {
    const plain = rulesHash(body('1. 가\n2. 나'));
    expect(rulesHash(body('1. 가 \t\n2. 나   '))).toBe(plain);
    expect(rulesHash(body('1. 가\n 2. 나'))).not.toBe(plain);
    expect(rulesHash(body('1.  가\n2. 나'))).not.toBe(plain);
  });

  it('collapses runs of blank lines to one', () => {
    expect(rulesHash(body('1. 가\n\n\n\n2. 나'))).toBe(rulesHash(body('1. 가\n \n\n2. 나')));
    expect(rulesHash(body('1. 가\n\n2. 나'))).toBe(sha('1. 가\n\n2. 나'));
  });

  it('runs to the end of the file when 규칙 is the last section', () => {
    expect(rulesHash('# K\n\n## 규칙\n\n1. 가\n')).toBe(sha('1. 가'));
    expect(rulesHash('# K\n\n## 규칙\n\n1. 가')).toBe(sha('1. 가'));
  });

  it('does not end the section at a ## line inside a code fence', () => {
    const fenced = body('1. 가\n\n```md\n## 예시\n```\n\n2. 나');
    expect(rulesHash(fenced)).toBe(sha('1. 가\n\n```md\n## 예시\n```\n\n2. 나'));
  });

  it('ends the section at the next ## heading but not at ###', () => {
    expect(rulesHash(body('1. 가\n### 하위\n2. 나'))).toBe(sha('1. 가\n### 하위\n2. 나'));
    expect(rulesHash(body('1. 가', '## 근거\n다른 글'))).toBe(sha('1. 가'));
  });

  it('is unaffected by the other sections and the title', () => {
    expect(rulesHash(body('1. 가'))).toBe(rulesHash('# 다른\n\n## 규칙\n1. 가\n## 끝\n'));
  });

  it('sees no heading inside a comment or a fence, so such a body hashes the empty text', () => {
    expect(rulesHash('# K\n\n<!-- ## 규칙 -->\n1. 가\n')).toBe(sha(''));
    expect(rulesHash('# K\n\n```\n## 규칙\n1. 가\n```\n')).toBe(sha(''));
  });

  it('hashes the empty text for a body without the section and for an empty section', () => {
    expect(rulesHash('# K\n')).toBe(sha(''));
    expect(rulesHash('## 규칙\n\n\n## 근거\n')).toBe(sha(''));
  });
});

describe('rulesHeadingLine', () => {
  it('is the line of the first ## 규칙 heading, counting comment lines', () => {
    expect(rulesHeadingLine('# K\n<!-- a\nb -->\n## 규칙\n1. 가\n')).toBe(4);
  });

  it('is undefined without the heading', () => {
    expect(rulesHeadingLine('# K\n')).toBeUndefined();
  });
});

// A change to an approved 규칙 section must show: either section-order flags the body or the
// hash moves (re-review R-H1, R-H2, R-M2). The sample's GREET-001 is approved with its hash.
describe('a changed 규칙 section cannot hide from both section-order and rulesHash', () => {
  const active = samplePolicy('GREET-001');
  const rule = '1. 인사말은 `안녕하세요, <이름>님.` 형식이다.';
  /** The body with the last copy of the rule (the real 규칙 section) changed. */
  const changed = (body: string): string => {
    const at = body.lastIndexOf(rule);
    return `${body.slice(0, at)}1. 인사말은 아무 형식이나 쓴다.${body.slice(at + rule.length)}`;
  };
  const caught = (body: string): boolean =>
    checkPolicyBody(active.entry, active.domain, body).some(
      ({ rule: id }) => id === 'section-order',
    ) || rulesHash(body) !== active.entry.rulesHash;

  it('reads_a_lone_CR_as_a_line_break_like_rulesHash_does_(review_R-H1)', () => {
    const fake = active.body.replace('- 제외: 없음\n', `- 제외: 없음\r## 규칙\r\r${rule}\n`);
    expect(fake).not.toBe(active.body);
    expect(caught(changed(fake))).toBe(true);
    expect(caught(changed(active.body))).toBe(true);
  });

  it('ends_a_deeply_indented_fence_at_a_heading_less_indented_than_it_(review_R-H2)', () => {
    const extra = '## 규칙\n\n2. 인사말 끝에 이모지를 붙인다.\n';
    for (const opener of ['\n        ```\n', '\n문단.\n    ```\n', '\n- 목록\n    ```\n']) {
      expect(caught(`${active.body}${opener}${extra}`)).toBe(true);
    }
  });

  it('does_not_hash_away_a_rule_after_a_mid_line_comment_opener_(review_R-M2)', () => {
    const policy = (word: string): string =>
      active.body
        .replace(rule, `1. 주석은 <!-- 로 연다.\n2. 인사말 끝 느낌표는 ${word}한다.`)
        .replace('제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.', '주석은 --> 로 닫는다.');
    expect(rulesHash(policy('허용'))).not.toBe(rulesHash(policy('금지')));
    expect(rulesHash(policy('허용'))).toBe(
      sha('1. 주석은 <!-- 로 연다.\n2. 인사말 끝 느낌표는 허용한다.'),
    );
  });
});

describe('rulesHash comments and fences (re-review)', () => {
  it('ignores_a_multi_line_comment_with_a_blank_line_inside_(review_R-M1)', () => {
    expect(rulesHash(body('1. 가\n<!-- a\n\nb -->\n2. 나'))).toBe(sha('1. 가\n2. 나'));
    expect(rulesHash(body('1. 가\n\n<!-- a\n\n\nb -->\n\n2. 나'))).toBe(sha('1. 가\n\n2. 나'));
  });

  it('does_not_close_a_fence_with_a_line_indented_four_more_than_its_opener_(review_R-H2)', () => {
    const example = (link: string): string =>
      body(`1. 예시:\n\n\`\`\`md\n- 목록\n\n    \`\`\`js\n    x\n    \`\`\`\n\`\`\`\n\n2. ${link}`);
    expect(rulesHash(example('<!-- a -->가'))).toBe(rulesHash(example('가')));
  });
});

describe('rulesHash headings and input (third review)', () => {
  it('does_not_read_##_followed_only_by_blanks_as_a_heading_(review_F1)', () => {
    for (const blankHeading of ['##  ', '## \t', '##\t\t']) {
      const text = body(`1. a\n${blankHeading}\n2. b`);
      expect(rulesHash(text)).toBe(sha('1. a\n##\n2. b'));
      expect(rulesHash(text.replace('2. b', '2. c'))).not.toBe(rulesHash(text));
    }
    // Adding trailing blanks to a line never moves the hash, a bare `##` line included.
    expect(rulesHash(body('1. a\n## \n2. b'))).toBe(rulesHash(body('1. a\n##\n2. b')));
  });

  it('reads_a_##_heading_on_the_line_with_comments_removed_(review_F2)', () => {
    expect(rulesHash('## 규칙\n1. 가\n<!-->## 근거\n2. 나')).toBe(sha('1. 가'));
    expect(rulesHash('<!-- x -->## 규칙\n1. 가\n')).toBe(sha('1. 가'));
    expect(rulesHash('## 규칙<!-- x -->\n1. 가\n')).toBe(sha('1. 가'));
  });

  it('takes_the_decoded_text_as_it_is:_no_BOM_removal_and_no_normalization_(review_F5)', () => {
    expect(rulesHash('﻿## 규칙\n1. 가\n')).toBe(sha(''));
    expect(rulesHash('## 규칙'.normalize('NFD'))).toBe(sha(''));
    expect(rulesHash('## 규칙\n1. 가�\n')).toBe(sha('1. 가�'));
  });
});

describe('rulesHash (fourth review)', () => {
  it('ends_the_section_at_a_heading_whose_name_holds_U+2028_(review_R4-H3)', () => {
    expect(rulesHash('## 규칙\n\n1. a\n\n## 근거\u2028\n\n2. b\n')).toBe(sha('1. a'));
    expect(rulesHash('## 규칙\n\n1. a\n\n```\u2028\n## 근거\n```\n')).toBe(
      sha('1. a\n\n```\u2028\n## 근거\n```'),
    );
  });
});
