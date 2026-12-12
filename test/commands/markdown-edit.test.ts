import { describe, expect, it } from 'vitest';

import { checkDocLinks } from '../../src/checks/doc-links/index.ts';
import {
  appendChangeDecisionRow,
  appendPolicyDecisionRow,
  removeQuestionRow,
  replaceReferencesInText,
  rewriteRelativeLinks,
  updateCompanionKey,
  updatePolicyBodyMeta,
} from '../../src/commands/markdown-edit.ts';
import { memoryView } from '../../src/fs/memory.ts';

const POLICY_DECISIONS_EMPTY = `# GREET-001 결정 기록

<!-- 사용자가 내린 결정만 적는다. -->

- 정책: [GREET-001. 인사말 형식](../greeting-format.md)

| 날짜 | 결정 | 결정자 | 근거 |
| ---- | ---- | ------ | ---- |
`;

const POLICY_QUESTIONS_TWO = `# GREET-001 미결 질문

- 정책: [GREET-001. 인사말 형식](../greeting-format.md)

| 번호 | 질문 | 선택지 | 추천 |
| ---- | ---- | ------ | ---- |
| 1 | 첫 질문 | A, B | A |
| 2 | 둘째 질문 | C, D | C |
`;

const POLICY_BODY_DRAFT = `# GREET-001. 인사말 형식

- 키: GREET-001
- 상태: 초안
- 영역: GREET (인사말)
- 미결 질문: [미결 질문](questions/greeting-format.md)
- 결정 기록: [결정 기록](decisions/greeting-format.md)

## 목적

- 상태: 본문 안의 줄은 건드리지 않는다
`;

describe('appendPolicyDecisionRow', () => {
  it('appends after delimiter row when table has no rows, then after last row', () => {
    const once = appendPolicyDecisionRow(POLICY_DECISIONS_EMPTY, [
      '2026-12-06',
      '마침표 사용',
      '홍길동',
      '가독성',
    ]);
    expect(once).toBe(`${POLICY_DECISIONS_EMPTY}| 2026-12-06 | 마침표 사용 | 홍길동 | 가독성 |\n`);

    const twice = appendPolicyDecisionRow(once ?? '', [
      '2026-12-07',
      '규칙 손질',
      '김철수',
      '오타',
    ]);
    expect(twice).toBe(
      `${POLICY_DECISIONS_EMPTY}| 2026-12-06 | 마침표 사용 | 홍길동 | 가독성 |\n| 2026-12-07 | 규칙 손질 | 김철수 | 오타 |\n`,
    );
  });

  it('preserves trailing comments and missing trailing newline', () => {
    const content = `${POLICY_DECISIONS_EMPTY.trimEnd()}\n\n<!-- 끝 주석 -->`;
    const updated = appendPolicyDecisionRow(content, ['2026-12-06', '결정', '홍길동', '근거']);
    expect(updated).toBe(
      `${POLICY_DECISIONS_EMPTY}| 2026-12-06 | 결정 | 홍길동 | 근거 |\n\n<!-- 끝 주석 -->`,
    );
  });

  it('returns null on invalid or trailing-content decision files', () => {
    expect(
      appendPolicyDecisionRow('# GREET-001 결정 기록\n\n없음\n', ['2026-12-06', 'a', 'b', 'c']),
    ).toBeNull();
    expect(
      appendPolicyDecisionRow(`${POLICY_DECISIONS_EMPTY}\n여분 문장\n`, [
        '2026-12-06',
        'a',
        'b',
        'c',
      ]),
    ).toBeNull();
  });
});

describe('appendChangeDecisionRow', () => {
  it('replaces 없음 with a table and appends subsequent rows', () => {
    const initial = '<!-- 안내 주석 -->\n\n없음\n';
    const first = appendChangeDecisionRow(initial, [
      '2026-12-06',
      'GREET-002 포기',
      '사용자',
      '불필요',
    ]);
    expect(first).toBe(
      '<!-- 안내 주석 -->\n\n| 날짜 | 결정 | 결정자 | 근거 |\n| ---- | ---- | ------ | ---- |\n| 2026-12-06 | GREET-002 포기 | 사용자 | 불필요 |\n',
    );

    const second = appendChangeDecisionRow(first ?? '', [
      '2026-12-07',
      '추가 결정',
      '홍길동',
      '이유',
    ]);
    expect(second).toBe(
      '<!-- 안내 주석 -->\n\n| 날짜 | 결정 | 결정자 | 근거 |\n| ---- | ---- | ------ | ---- |\n| 2026-12-06 | GREET-002 포기 | 사용자 | 불필요 |\n| 2026-12-07 | 추가 결정 | 홍길동 | 이유 |\n',
    );
  });

  it('appends to a header-only table and rejects invalid bodies', () => {
    const headerOnly = '| 날짜 | 결정 | 결정자 | 근거 |\n| ---- | ---- | ------ | ---- |\n';
    expect(appendChangeDecisionRow(headerOnly, ['2026-12-06', '결정', '홍길동', '근거'])).toBe(
      `${headerOnly}| 2026-12-06 | 결정 | 홍길동 | 근거 |\n`,
    );
    expect(appendChangeDecisionRow('잘못된 내용\n', ['2026-12-06', 'a', 'b', 'c'])).toBeNull();
    expect(
      appendChangeDecisionRow(`${headerOnly}\n여분\n`, ['2026-12-06', 'a', 'b', 'c']),
    ).toBeNull();
  });
});

describe('removeQuestionRow', () => {
  it('removes a single row and replaces the table with 없음 when last row is removed', () => {
    const first = removeQuestionRow(POLICY_QUESTIONS_TWO, '1');
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.remaining).toBe(1);
      expect(first.content).not.toContain('첫 질문');
      expect(first.content).toContain('둘째 질문');

      const second = removeQuestionRow(first.content, '2');
      expect(second).toEqual({
        ok: true,
        remaining: 0,
        content:
          '# GREET-001 미결 질문\n\n- 정책: [GREET-001. 인사말 형식](../greeting-format.md)\n\n없음\n',
      });
    }
  });

  it('fails when body is 없음, table is invalid, or question number is missing', () => {
    expect(
      removeQuestionRow(
        '# GREET-001 미결 질문\n\n- 정책: [GREET-001. 제목](../a.md)\n\n없음\n',
        '1',
      ).ok,
    ).toBe(false);
    expect(removeQuestionRow('# GREET-001 미결 질문\n\n잘못된 본문\n', '1').ok).toBe(false);
    expect(removeQuestionRow(`${POLICY_QUESTIONS_TWO}\n여분\n`, '1').ok).toBe(false);
    expect(removeQuestionRow(POLICY_QUESTIONS_TWO, '99').ok).toBe(false);
  });
});

describe('updatePolicyBodyMeta', () => {
  it('updates key, status, approvalDate, and effectiveDate in order', () => {
    const approved = updatePolicyBodyMeta(POLICY_BODY_DRAFT, {
      status: '승인',
      approvalDate: '2026-12-05',
    });
    expect(approved).toContain('- 상태: 승인\n');
    expect(approved).toContain(
      '- 결정 기록: [결정 기록](decisions/greeting-format.md)\n- 승인일: 2026-12-05\n',
    );
    expect(approved).toContain('- 상태: 본문 안의 줄은 건드리지 않는다');

    const enforced = updatePolicyBodyMeta(approved, {
      status: '시행',
      effectiveDate: '2026-12-06',
    });
    expect(enforced).toContain('- 상태: 시행\n');
    expect(enforced).toContain('- 승인일: 2026-12-05\n- 시행일: 2026-12-06\n');

    const updatedDates = updatePolicyBodyMeta(enforced, {
      key: 'GREET-010',
      approvalDate: '2026-12-01',
      effectiveDate: '2026-12-02',
    });
    expect(updatedDates).toContain('# GREET-010. 인사말 형식\n');
    expect(updatedDates).toContain('- 키: GREET-010\n');
    expect(updatedDates).toContain('- 승인일: 2026-12-01\n- 시행일: 2026-12-02\n');

    const reopened = updatePolicyBodyMeta(updatedDates, {
      status: '초안',
      approvalDate: null,
      effectiveDate: null,
    });
    expect(reopened).toContain('- 상태: 초안\n');
    expect(reopened).not.toContain('- 승인일:');
    expect(reopened).not.toContain('- 시행일:');
  });

  it('handles missing anchor lines, comments, and deleting absent dates safely', () => {
    const minimal = '# GREET-001. 제목\n\n<!--\n- 키: FAKE\n-->\n- 키: GREET-001\n';
    const updated = updatePolicyBodyMeta(minimal, {
      key: 'GREET-002',
      approvalDate: null,
      effectiveDate: '2026-12-06',
    });
    expect(updated).toContain('<!--\n- 키: FAKE\n-->');
    expect(updated).toContain('- 키: GREET-002\n- 시행일: 2026-12-06\n');

    const withDecision = '# GREET-001. 제목\n\n- 결정 기록: [결정 기록](decisions/a.md)\n';
    expect(updatePolicyBodyMeta(withDecision, { effectiveDate: '2026-12-06' })).toContain(
      '- 결정 기록: [결정 기록](decisions/a.md)\n- 시행일: 2026-12-06\n',
    );
    expect(updatePolicyBodyMeta(withDecision, { effectiveDate: null })).toBe(withDecision);

    const noDecision = '# GREET-001. 제목\n\n- 키: GREET-001\n';
    expect(updatePolicyBodyMeta(noDecision, { approvalDate: '2026-12-05' })).toBe(
      '# GREET-001. 제목\n\n- 키: GREET-001\n- 승인일: 2026-12-05\n',
    );
  });
});

describe('updateCompanionKey', () => {
  it('updates title and policy meta link for questions and decisions files', () => {
    const q = updateCompanionKey(POLICY_QUESTIONS_TWO, 'GREET-001', 'GREET-009');
    expect(q).toContain('# GREET-009 미결 질문\n');
    expect(q).toContain('- 정책: [GREET-009. 인사말 형식](../greeting-format.md)\n');

    const d = updateCompanionKey(POLICY_DECISIONS_EMPTY, 'GREET-001', 'GREET-009');
    expect(d).toContain('# GREET-009 결정 기록\n');
    expect(d).toContain('- 정책: [GREET-009. 인사말 형식](../greeting-format.md)\n');
  });

  it('leaves non-matching keys untouched', () => {
    expect(updateCompanionKey(POLICY_QUESTIONS_TWO, 'OTHER-001', 'OTHER-002')).toBe(
      POLICY_QUESTIONS_TWO,
    );
  });
});

describe('replaceReferencesInText', () => {
  const map = new Map([
    ['GREET-001', 'GREET-010'],
    ['SAME-001', 'SAME-001'],
  ]);

  it('replaces all word-bounded references in non-Markdown files', () => {
    const src =
      '// policy:GREET-001 and policy:OTHER-001 and xpolicy:GREET-001 and policy:SAME-001\n';
    expect(replaceReferencesInText('src/greet.ts', src, map)).toEqual({
      content:
        '// policy:GREET-010 and policy:OTHER-001 and xpolicy:GREET-001 and policy:SAME-001\n',
      count: 1,
    });
    expect(replaceReferencesInText('src/greet.ts', src, new Map())).toEqual({
      content: src,
      count: 0,
    });
  });

  it('skips fences, code spans, and HTML comments in Markdown while replacing prose', () => {
    const md = [
      'prose policy:GREET-001 here',
      '`policy:GREET-001` and `` `policy:GREET-001` `` and policy:GREET-001',
      '\\`policy:GREET-001`',
      '\\\\`policy:GREET-001`',
      '`unclosed policy:GREET-001',
      'before <!-- policy:GREET-001 --> after policy:GREET-001',
      'unclosed <!-- policy:GREET-001',
      '\\<!-- policy:GREET-001 -->',
      '<!--',
      'multi-line policy:GREET-001',
      '--> after-multi policy:GREET-001',
      '  <!--',
      'dedented policy:GREET-001',
      '  -->',
      '<!--',
      'eof-unclosed policy:GREET-001',
      '```ts',
      '// policy:GREET-001',
      '```',
      '~~~',
      'policy:GREET-001',
      '~~~',
      '',
    ].join('\n');

    const result = replaceReferencesInText('docs/note.md', md, map);
    expect(result.count).toBe(10);
    expect(result.content).toBe(
      [
        'prose policy:GREET-010 here',
        '`policy:GREET-001` and `` `policy:GREET-001` `` and policy:GREET-010',
        '\\`policy:GREET-010`',
        '\\\\`policy:GREET-001`',
        '`unclosed policy:GREET-010',
        'before <!-- policy:GREET-001 --> after policy:GREET-010',
        'unclosed <!-- policy:GREET-010',
        '\\<!-- policy:GREET-010 -->',
        '<!--',
        'multi-line policy:GREET-001',
        '--> after-multi policy:GREET-010',
        '  <!--',
        'dedented policy:GREET-010',
        '  -->',
        '<!--',
        'eof-unclosed policy:GREET-010',
        '```ts',
        '// policy:GREET-001',
        '```',
        '~~~',
        'policy:GREET-001',
        '~~~',
        '',
      ].join('\n'),
    );
  });

  it('preserves CRLF, CR, and empty Markdown content', () => {
    expect(replaceReferencesInText('docs/a.md', '', map)).toEqual({ content: '', count: 0 });
    expect(
      replaceReferencesInText('docs/a.md', 'a policy:GREET-001\r\nb policy:GREET-001\rc', map),
    ).toEqual({
      content: 'a policy:GREET-010\r\nb policy:GREET-010\rc',
      count: 2,
    });
  });

  it('matches findReferences word boundaries across code spans and HTML comments', () => {
    const md = [
      'foo`code`policy:GREET-001',
      'bar<!-- c -->policy:GREET-001',
      'policy:GREET-001<!-- c -->0',
      'policy:GREET-001`code`0',
      '`code`policy:GREET-001',
      'policy:GREET-001<!-- c --> suffix',
      '<!-- c -->policy:GREET-001 and policy:GREET-001',
      '',
    ].join('\n');

    const result = replaceReferencesInText('docs/boundary.md', md, map);
    expect(result.count).toBe(4);
    expect(result.content).toBe(
      [
        'foo`code`policy:GREET-001',
        'bar<!-- c -->policy:GREET-001',
        'policy:GREET-001<!-- c -->0',
        'policy:GREET-001`code`0',
        '`code`policy:GREET-010',
        'policy:GREET-010<!-- c --> suffix',
        '<!-- c -->policy:GREET-010 and policy:GREET-010',
        '',
      ].join('\n'),
    );
  });
});

describe('rewriteRelativeLinks', () => {
  it('rewrites links from an unmoved doc to moved targets', () => {
    const moved = new Map([
      ['docs/draft-policies/greeting/x.md', 'docs/policies/greeting/x.md'],
      ['docs/changes/2026-12-05-a', 'docs/changes/archive/2026-12-05-a'],
      ['docs/draft-policies/greeting/img.png', 'docs/policies/greeting/img.png'],
    ]);
    const content = [
      '[policy](draft-policies/greeting/x.md?plain=1#규칙 "제목")',
      "[root](/docs/draft-policies/greeting/x.md '타이틀')",
      '[dir](changes/2026-12-05-a/)',
      '![pic](draft-policies/greeting/img.png)',
      '[keep](./engineering/workflow.md)',
      '[ext](https://example.com/a.md)',
      '[mail](mailto:a@b.com)',
      '[proto](//example.com/a)',
      '[anchor](#section)',
      '[outside](../../../../etc/passwd)',
      '',
    ].join('\n');

    const result = rewriteRelativeLinks(content, 'docs/README.md', 'docs/README.md', (p) =>
      moved.get(p),
    );
    expect(result.count).toBe(4);
    expect(result.content).toBe(
      [
        '[policy](policies/greeting/x.md?plain=1#규칙 "제목")',
        "[root](/docs/policies/greeting/x.md '타이틀')",
        '[dir](changes/archive/2026-12-05-a/)',
        '![pic](policies/greeting/img.png)',
        '[keep](./engineering/workflow.md)',
        '[ext](https://example.com/a.md)',
        '[mail](mailto:a@b.com)',
        '[proto](//example.com/a)',
        '[anchor](#section)',
        '[outside](../../../../etc/passwd)',
        '',
      ].join('\n'),
    );
  });

  it('rewrites links inside a moved doc for both unmoved and moved targets', () => {
    const moved = new Map([
      ['docs/changes/2026-12-05-a/tasks.md', 'docs/changes/archive/2026-12-05-a/tasks.md'],
      ['docs/draft-policies/greeting/x.md', 'docs/policies/greeting/x.md'],
    ]);
    const content = [
      '[tasks](tasks.md)',
      '[promoted](../../draft-policies/greeting/x.md)',
      '[existing](../../policies/greeting/old.md)',
      '[root](/docs/policies/greeting/old.md)',
      '',
    ].join('\n');

    const result = rewriteRelativeLinks(
      content,
      'docs/changes/2026-12-05-a/proposal.md',
      'docs/changes/archive/2026-12-05-a/proposal.md',
      (p) => moved.get(p),
    );
    expect(result.count).toBe(2);
    expect(result.content).toBe(
      [
        '[tasks](tasks.md)',
        '[promoted](../../../policies/greeting/x.md)',
        '[existing](../../../policies/greeting/old.md)',
        '[root](/docs/policies/greeting/old.md)',
        '',
      ].join('\n'),
    );
  });

  it('handles parallel moves, root/self directories, angle brackets, code spans in labels, and nested images', () => {
    const moved = new Map([
      ['docs/draft-policies/g/questions/x.md', 'docs/policies/g/questions/x.md'],
      ['docs/draft-policies/g/a b.md', 'docs/policies/g/a b.md'],
      ['docs/draft-policies/g/a%zz.md', 'docs/policies/g/a%zz.md'],
      ['docs/draft-policies/g/pic.png', 'docs/policies/g/pic.png'],
      ['docs/draft-policies/g', 'docs/policies/g'],
      ['docs/root-target', '.'],
    ]);
    expect(
      rewriteRelativeLinks(
        '[q](questions/x.md)',
        'docs/draft-policies/g/x.md',
        'docs/policies/g/x.md',
        (p) => moved.get(p),
      ),
    ).toEqual({ content: '[q](questions/x.md)', count: 0 });

    const complex = [
      '[`code`](draft-policies/g/a%20b.md)',
      '[angled](<draft-policies/g/a b.md>)',
      '[a \\[b\\]](draft-policies/g/a%20b.md)',
      '[![alt](draft-policies/g/pic.png)](draft-policies/g/a%20b.md)',
      '[self](draft-policies/g/)',
      '[root](/docs/root-target)',
      '[bad](draft-policies/g/a%zz.md)',
      '[unclosed [inner](draft-policies/g/a%20b.md)',
      '[a `b](draft-policies/g/a%20b.md) and [broken](not closed',
      '',
    ].join('\n');
    const result = rewriteRelativeLinks(complex, 'docs/README.md', 'docs/README.md', (p) =>
      moved.get(p),
    );
    expect(result.count).toBe(10);
    expect(result.content).toBe(
      [
        '[`code`](policies/g/a%20b.md)',
        '[angled](<policies/g/a b.md>)',
        '[a \\[b\\]](policies/g/a%20b.md)',
        '[![alt](policies/g/pic.png)](policies/g/a%20b.md)',
        '[self](policies/g/)',
        '[root](/)',
        '[bad](policies/g/a%25zz.md)',
        '[unclosed [inner](policies/g/a%20b.md)',
        '[a `b](policies/g/a%20b.md) and [broken](not closed',
        '',
      ].join('\n'),
    );

    const selfDir = rewriteRelativeLinks('[here](old/)', 'docs/a.md', 'docs/a.md', (p) =>
      p === 'docs/old' ? 'docs' : undefined,
    );
    expect(selfDir).toEqual({ content: '[here](./)', count: 1 });
  });

  it('skips fences, code spans, HTML comments, and escaped brackets', () => {
    const moved = new Map([['docs/old.md', 'docs/new.md']]);
    const content = [
      '`[code](old.md)` and `unclosed [ok](old.md)',
      '\\[escaped](old.md) and \\\\[real](old.md)',
      '<!-- [inline-comment](old.md) --> [after](old.md)',
      'unclosed <!-- [after-unclosed](old.md)',
      '[a <!-- c --> b](old.md) and [a <!-- unclosed](old.md)',
      '<!--',
      '[multi-comment](old.md)',
      '--> [after-multi](old.md)',
      '```md',
      '[fenced](old.md)',
      '```',
      '',
    ].join('\n');

    const result = rewriteRelativeLinks(content, 'docs/README.md', 'docs/README.md', (p) =>
      moved.get(p),
    );
    expect(result.count).toBe(7);
    expect(result.content).toBe(
      [
        '`[code](old.md)` and `unclosed [ok](new.md)',
        '\\[escaped](old.md) and \\\\[real](new.md)',
        '<!-- [inline-comment](old.md) --> [after](new.md)',
        'unclosed <!-- [after-unclosed](new.md)',
        '[a <!-- c --> b](new.md) and [a <!-- unclosed](new.md)',
        '<!--',
        '[multi-comment](old.md)',
        '--> [after-multi](new.md)',
        '```md',
        '[fenced](old.md)',
        '```',
        '',
      ].join('\n'),
    );
    expect(rewriteRelativeLinks('', 'docs/a.md', 'docs/b.md', () => undefined)).toEqual({
      content: '',
      count: 0,
    });
  });

  it('percent-encodes special URI characters per segment for normal and angled links', () => {
    const content = [
      '[hash](../../../notes/c%23guide.md#sec)',
      '[query](../../../notes/what%3F.md?v=1)',
      '[parens](../../../notes/a%20%281%29.md)',
      '[pct](../../../notes/100%2520.md)',
      '[tab](../../../notes/a%09b.md)',
      '[nbsp](../../../notes/a%C2%A0b.md)',
      '[ideographic](../../../notes/a%E3%80%80b.md)',
      '[angled](<../../../notes/a%3Cb%3Ec%23d%3Fe%25f.md#top>)',
      '',
    ].join('\n');

    const result = rewriteRelativeLinks(
      content,
      'docs/draft-policies/g/questions/p.md',
      'docs/policies/g/p.md',
      (p) => p,
    );
    expect(result.count).toBe(8);
    expect(result.content).toBe(
      [
        '[hash](../../notes/c%23guide.md#sec)',
        '[query](../../notes/what%3F.md?v=1)',
        '[parens](../../notes/a%20%281%29.md)',
        '[pct](../../notes/100%2520.md)',
        '[tab](../../notes/a%09b.md)',
        '[nbsp](../../notes/a%C2%A0b.md)',
        '[ideographic](../../notes/a%E3%80%80b.md)',
        '[angled](<../../notes/a%3Cb%3Ec%23d%3Fe%25f.md#top>)',
        '',
      ].join('\n'),
    );

    const view = memoryView({
      'docs/policies/g/p.md': result.content,
      'docs/notes/c#guide.md': '# sec\n',
      'docs/notes/what?.md': '# what\n',
      'docs/notes/a (1).md': '# parens\n',
      'docs/notes/100%20.md': '# pct\n',
      'docs/notes/a\tb.md': '# tab\n',
      'docs/notes/a\u00a0b.md': '# nbsp\n',
      'docs/notes/a\u3000b.md': '# ideographic\n',
      'docs/notes/a<b>c#d?e%f.md': '# top\n',
    });
    expect(checkDocLinks(view)).toEqual([]);
  });
});
