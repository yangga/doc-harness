import { describe, expect, it } from 'vitest';

import {
  checkDecisions,
  checkPolicyBody,
  checkQuestions,
  decisionTableOf,
  humanDecisionRows,
  isAgentDecider,
  isNone,
  questionTableOf,
} from '../../../src/checks/policies/docs.ts';
import { splitLines } from '../../../src/checks/markdown.ts';
import {
  decisionTable,
  questionTable,
  rulesOf,
  samplePolicy,
  sub,
  withBody,
} from '../../helpers/checks.ts';

// Ported from dongalpi tooling/check-policies (checkPolicyDoc, checkQuestionsDoc, checkDecisionsDoc).
// The reference fixtures (QUOTA policies) are the sample project's GREET-001 (시행) and GREET-002
// (승인) here. Not ported: checks_the_superseded_by_meta (the `대체` meta and 폐기 are gone).
// Expectations that changed carry the reason in the test name.

const active = samplePolicy('GREET-001');
const approved = samplePolicy('GREET-002');
const draft = { ...approved.entry, status: '초안' as const };
const draftBody = sub(
  sub(approved.body, '- 상태: 승인', '- 상태: 초안'),
  '- 승인일: 2026-12-05\n',
  '',
);

const checkActive = (body: string): string[] =>
  rulesOf(checkPolicyBody(active.entry, active.domain, body));
const checkApproved = (body: string): string[] =>
  rulesOf(checkPolicyBody(approved.entry, approved.domain, body));

describe('checkPolicyBody', () => {
  it('accepts_a_complete_active_policy_and_a_complete_approved_one', () => {
    expect(checkPolicyBody(active.entry, active.domain, active.body)).toEqual([]);
    expect(checkPolicyBody(approved.entry, approved.domain, approved.body)).toEqual([]);
  });

  it('ignores_html_comments_left_from_the_template', () => {
    const text = '포털 정책.';
    expect(
      checkActive(
        sub(
          active.body,
          '제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.',
          `<!-- {{근거}} TODO -->\n${text}`,
        ),
      ),
    ).toEqual([]);
    expect(
      checkActive(
        sub(active.body, '제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.', '<!-- 근거 -->'),
      ),
    ).toEqual(['empty-section']);
  });

  it('accepts_a_draft_without_승인일_(the_reference_draft_was_complete)', () => {
    expect(checkPolicyBody(draft, approved.domain, draftBody)).toEqual([]);
  });

  it('allows_placeholders_and_empty_sections_in_a_draft_(reference_flagged_placeholders_in_any_status)', () => {
    const rough = sub(
      sub(draftBody, '1. 인사말은 마침표로 끝난다.', '{{규칙}}'),
      '마침표가 있는 문장이 읽기 쉽다고 사람이 정했다.',
      '',
    );
    expect(checkPolicyBody(draft, approved.domain, rough)).toEqual([]);
    expect(checkPolicyBody(draft, approved.domain, `${draftBody}\n## 미결 질문\n`)).toHaveLength(1);
  });

  it('keeps_open_questions_and_decisions_out_of_the_body', () => {
    expect(checkActive(`${active.body}\n## 미결 질문\n\n없음\n`)).toEqual(['separated-section']);
    expect(checkActive(`${active.body}\n## 결정 기록\n\n없음\n`)).toEqual(['separated-section']);
    expect(
      checkActive(
        sub(
          active.body,
          '제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.',
          decisionTable('| 2026-11-10 | 500회 | 사용자 | 포털 |'),
        ),
      ),
    ).toEqual(['separated-section']);
    expect(
      checkActive(
        sub(
          active.body,
          '1. 인사말은',
          `${questionTable('| 1 | 몇 회? | 500 | 500 |')}\n\n1. 인사말은`,
        ),
      ),
    ).toEqual(['separated-section']);
  });

  it('catches_open_questions_and_decisions_in_other_shapes', () => {
    const withExtra = (extra: string): string[] => checkActive(`${active.body}\n${extra}\n`);
    expect(withExtra('### 미결 질문\n\n없음')).toEqual(['separated-section']);
    expect(withExtra('## 결정 기록과 근거\n\n없음')).toEqual(['separated-section']);
    expect(withExtra('번호 | 질문 | 선택지 | 추천\n--- | --- | --- | ---')).toEqual([
      'separated-section',
    ]);
    expect(
      withExtra('| 날짜 | 결정 | 결정자 | 근거 | 비고 |\n| --- | --- | --- | --- | --- |'),
    ).toEqual(['separated-section']);
  });

  it('ignores_examples_in_code_blocks', () => {
    const example = '```md\n## 미결 질문\n\n| 날짜 | 결정 | 결정자 | 근거 |\n```';
    expect(checkActive(`${active.body}\n${example}\n`)).toEqual([]);
  });

  it('flags_title_and_meta_mismatches', () => {
    expect(checkActive(sub(active.body, '# GREET-001. 인사말 형식', '# 일일 한도'))).toEqual([
      'title-mismatch',
    ]);
    const wrong = [
      ['- 키: GREET-001', '- 키: GREET-009'],
      ['- 상태: 시행', '- 상태: 초안'],
      ['- 영역: GREET (인사말)', '- 영역: GREET'],
      [
        '- 미결 질문: [미결 질문](questions/greeting-format.md)',
        '- 미결 질문: questions/greeting-format.md',
      ],
      [
        '- 결정 기록: [결정 기록](decisions/greeting-format.md)',
        '- 결정 기록: [결정 기록](decisions/x.md)',
      ],
    ] as const;
    expect(
      checkActive(wrong.reduce((text, [from, to]) => sub(text, from, to), active.body)),
    ).toEqual(Array.from({ length: 5 }, () => 'meta-mismatch'));
    const missing = wrong.reduce((text, [from]) => sub(text, `${from}\n`, ''), active.body);
    expect(checkActive(missing)).toEqual(Array.from({ length: 5 }, () => 'missing-meta'));
  });

  it('skips_the_영역_line_when_the_domain_is_unusable', () => {
    expect(
      rulesOf(
        checkPolicyBody(
          active.entry,
          undefined,
          sub(active.body, '- 영역: GREET (인사말)', '- 영역: x'),
        ),
      ),
    ).toEqual([]);
  });

  it('flags_a_document_without_title_or_sections', () => {
    const metaOnly = active.body.slice(active.body.indexOf('- 키'), active.body.indexOf('## 목적'));
    expect(checkActive(metaOnly)).toEqual([
      'title-mismatch',
      ...Array.from({ length: 5 }, () => 'missing-section'),
    ]);
  });

  it('requires_an_effective_date_and_an_approval_date_on_active_policies', () => {
    expect(checkActive(sub(active.body, '- 시행일: 2026-11-25\n', ''))).toEqual(['effective-date']);
    expect(checkActive(sub(active.body, '2026-11-25', '11월 25일'))).toEqual(['effective-date']);
    expect(checkActive(sub(active.body, '- 승인일: 2026-11-20\n', ''))).toEqual(['missing-meta']);
    expect(checkActive(sub(active.body, '2026-11-20', '11월 20일'))).toEqual(['missing-meta']);
  });

  it('leaves_a_missing_승인일_of_an_approved_policy_to_approved-incomplete', () => {
    expect(checkApproved(sub(approved.body, '- 승인일: 2026-12-05\n', ''))).toEqual([]);
  });

  it('flags_missing_empty_and_misordered_sections', () => {
    const without = (name: string): string =>
      sub(active.body, `## ${name}\n\n제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.\n\n`, '');
    expect(checkActive(without('근거'))).toEqual(['missing-section']);
    expect(
      checkActive(sub(active.body, '제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.', '')),
    ).toEqual(['empty-section']);
    const swapped = sub(
      sub(sub(active.body, '## 목적', '## 임시'), '## 적용 범위', '## 목적'),
      '## 임시',
      '## 적용 범위',
    );
    expect(checkActive(swapped)).toEqual(['section-order']);
  });

  it('flags_a_duplicated_required_section_at_its_second_heading_(review_H1)', () => {
    const extra = '## 규칙\n\n2. 인사말 끝에 이모지를 붙인다.\n';
    const lineOf = (body: string, text: string, from = 0): number =>
      body.slice(0, body.indexOf(text, from)).split('\n').length;
    const appended = `${active.body}\n${extra}`;
    expect(checkPolicyBody(active.entry, active.domain, appended)).toEqual([
      {
        file: active.entry.path,
        line: lineOf(appended, '## 규칙', appended.indexOf('## 규칙') + 1),
        rule: 'section-order',
        message: '절은 목적, 적용 범위, 규칙, 근거, 강제 수단 순서여야 한다',
      },
    ]);
    const between = sub(active.body, '## 강제 수단', `${extra}\n## 강제 수단`);
    expect(checkActive(between)).toEqual(['section-order']);
    const swapped = sub(
      sub(sub(appended, '## 목적', '## 임시'), '## 적용 범위', '## 목적'),
      '## 임시',
      '## 적용 범위',
    );
    expect(
      checkPolicyBody(active.entry, active.domain, swapped).map(({ rule, line }) => [rule, line]),
    ).toEqual([['section-order', lineOf(swapped, '## 적용 범위')]]);
    expect(checkApproved(`${approved.body}\n## 목적\n\n다른 목적.\n`)).toEqual(['section-order']);
  });

  it('flags_a_section_that_is_not_one_of_the_five_at_its_heading_(review_N-H2)', () => {
    const lineOf = (body: string, text: string): number =>
      body.slice(0, body.lastIndexOf(text)).split('\n').length;
    const cases: readonly (readonly [string, string])[] = [
      ['## 규칙\u00a0', '규칙\\u00a0'],
      ['## 규칙\u3000', '규칙\\u3000'],
      ['## 추가 절\u2003', '추가 절\\u2003'],
      ['## 참고', '참고'],
      ['## \u200b', '\\u200b'],
      ['## \u00a0', '\\u00a0'],
      ['## \ufeff참고', '\\ufeff참고'],
      ['## a"b\\c', 'a\\"b\\\\c'],
      ['## a\u0000\u001f\u007f\u009f\u2028\u2029b', 'a\\u0000\\u001f\\u007f\\u009f\\u2028\\u2029b'],
      ['## \u{e0020}', '\\u{e0020}'],
    ];
    for (const [heading, escaped] of cases) {
      const appended = `${active.body}\n${heading}\n\n2. 인사말 끝에 이모지를 붙인다.\n`;
      expect(
        checkPolicyBody(active.entry, active.domain, appended).map(({ rule, line, message }) => [
          rule,
          line,
          message,
        ]),
      ).toEqual([
        [
          'section-order',
          lineOf(appended, heading),
          `절 "## ${escaped}" 은 정책 본문에 쓸 수 없다(하위 내용은 ###)`,
        ],
      ]);
    }
    const inside = sub(active.body, '## 근거', '## \u200b\n\n2. 숨긴 규칙.\n\n## 근거');
    expect(
      checkPolicyBody(active.entry, active.domain, inside).map(({ rule, message }) => [
        rule,
        message,
      ]),
    ).toEqual([['section-order', '절 "## \\u200b" 은 정책 본문에 쓸 수 없다(하위 내용은 ###)']]);
    // The earliest of a misplaced required section and an unknown one is reported with its own message.
    const swapped = sub(
      sub(sub(`${active.body}\n## 참고\n\n글.\n`, '## 목적', '## 임시'), '## 적용 범위', '## 목적'),
      '## 임시',
      '## 적용 범위',
    );
    const at = (body: string): unknown[] =>
      checkPolicyBody(active.entry, active.domain, body).map(({ rule, line, message }) => [
        rule,
        line,
        message,
      ]);
    expect(at(swapped)).toEqual([
      [
        'section-order',
        lineOf(swapped, '## 적용 범위'),
        '절은 목적, 적용 범위, 규칙, 근거, 강제 수단 순서여야 한다',
      ],
    ]);
    const early = sub(swapped, '## 적용 범위', '## 기타\n\n글.\n\n## 적용 범위');
    expect(at(early)).toEqual([
      [
        'section-order',
        lineOf(early, '## 기타'),
        '절 "## 기타" 은 정책 본문에 쓸 수 없다(하위 내용은 ###)',
      ],
    ]);
    // 미결 질문 and 결정 기록 sections are separated-section's, not section-order's.
    expect(checkActive(`${active.body}\n## 미결 질문\n\n없음\n`)).toEqual(['separated-section']);
    // A 초안 may hold any section.
    expect(
      rulesOf(checkPolicyBody(draft, approved.domain, `${draftBody}\n## 참고\n\n글.\n`)),
    ).toEqual([]);
  });

  it('judges_the_first_of_duplicated_sections_for_emptiness_as_rulesHash_reads_the_first_(review_H1)', () => {
    const rule = '1. 인사말은 `안녕하세요, <이름>님.` 형식이다.';
    const moved = `${sub(active.body, `${rule}\n`, '')}\n## 규칙\n\n${rule}\n`;
    expect(checkActive(moved)).toEqual(['empty-section', 'section-order']);
  });

  it('reports_a_duplicate_even_when_another_section_is_missing_(review_H1)', () => {
    const noReason = sub(
      active.body,
      '## 근거\n\n제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.\n\n',
      '',
    );
    expect(checkActive(`${noReason}\n## 규칙\n\n2. 더한다.\n\n## 규칙\n\n3. 더한다.\n`)).toEqual([
      'missing-section',
      'section-order',
    ]);
    // `## 임시` is not a required section either (review N-H2).
    expect(checkActive(sub(noReason, '## 목적', '## 임시'))).toEqual([
      'missing-section',
      'missing-section',
      'section-order',
    ]);
  });

  it('counts_a_code_block_as_content_of_its_section', () => {
    expect(
      checkActive(
        sub(active.body, '제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.', '```\nx\n```'),
      ),
    ).toEqual([]);
  });

  it('flags_placeholders_in_approved_and_active_policies_(reference_flagged_every_status)', () => {
    expect(
      checkActive(
        sub(active.body, '제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.', '{{근거}}'),
      ),
    ).toEqual(['placeholder-left']);
    expect(
      checkActive(
        sub(active.body, '제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.', 'TODO 확인'),
      ),
    ).toEqual(['placeholder-left']);
    expect(
      checkApproved(sub(approved.body, '마침표가 있는 문장이 읽기 쉽다고 사람이 정했다.', 'TBD')),
    ).toEqual(['placeholder-left']);
  });

  it('flags_a_placeholder_between_code_spans_that_hold_comment_markers_(review_M1)', () => {
    expect(
      checkActive(
        sub(
          active.body,
          '제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.',
          '주석은 `<!--` 로 연다.\n\nTODO 근거를 쓴다.\n\n주석은 `-->` 로 닫는다.',
        ),
      ),
    ).toEqual(['placeholder-left']);
  });

  it('ignores_placeholders_in_code_blocks_of_the_body', () => {
    expect(checkActive(`${active.body}\n\`\`\`\n{{x}} TODO\n\`\`\`\n`)).toEqual([]);
  });
});

describe('checkQuestions', () => {
  const asDraft = draft;
  const check = (entry: typeof active.entry, text: string): string[] =>
    rulesOf(checkQuestions(entry, text));
  const questions = (body: string): string => withBody(active.questions, body);
  const draftQuestions = (body: string): string => withBody(approved.questions, body);

  it('accepts_none_or_a_table_of_open_questions_on_a_draft', () => {
    expect(checkQuestions(asDraft, approved.questions)).toEqual([]);
    expect(
      checkQuestions(
        asDraft,
        withBody(approved.questions, questionTable('| 1 | 몇 회? | 500, 1000 | 500 |')),
      ),
    ).toEqual([]);
  });

  it('reports_against_the_questions_file', () => {
    const [problem] = checkQuestions(
      active.entry,
      sub(active.questions, '# GREET-001 미결 질문', '# 질문'),
    );
    expect(problem?.file).toBe('docs/policies/greeting/questions/greeting-format.md');
  });

  it('checks_the_title_and_the_link_back_to_the_policy', () => {
    expect(check(active.entry, sub(active.questions, '# GREET-001 미결 질문', '# 질문'))).toEqual([
      'title-mismatch',
    ]);
    expect(
      check(
        active.entry,
        sub(active.questions, '[GREET-001. 인사말 형식](../greeting-format.md)', 'GREET-001'),
      ),
    ).toEqual(['meta-mismatch']);
    expect(
      check(
        active.entry,
        sub(active.questions, '- 정책: [GREET-001. 인사말 형식](../greeting-format.md)\n\n', ''),
      ),
    ).toEqual(['missing-meta']);
  });

  it('requires_none_or_a_complete_table', () => {
    expect(check(active.entry, questions(''))).toEqual(['questions-table']);
    expect(check(active.entry, questions('몇 회로 할지 모른다.'))).toEqual(['questions-table']);
    expect(check(asDraft, draftQuestions(questionTable()))).toEqual(['questions-table']);
    expect(check(asDraft, draftQuestions(questionTable('| 1 | 몇 회? |')))).toEqual([
      'question-row-invalid',
    ]);
    expect(check(asDraft, draftQuestions(questionTable('| 1 | 몇 회? | a | b | c |')))).toEqual([
      'question-row-invalid',
    ]);
    expect(
      check(asDraft, draftQuestions(`${questionTable('| 1 | 몇 회? | a | b |')}\n\n참고`)),
    ).toEqual(['questions-table']);
    expect(check(asDraft, draftQuestions('| 번호 | 질문 |\n| --- | --- |\n| 1 | a |'))).toEqual([
      'questions-table',
    ]);
  });

  it('reads_meta_only_under_the_title', () => {
    expect(check(active.entry, questions('없음\n\n- 1번: 한도는 몇 회?'))).toEqual([
      'questions-table',
    ]);
  });

  it('blocks_open_questions_on_active_policies', () => {
    expect(check(active.entry, questions(questionTable('| 1 | 몇 회? | 500 | 500 |')))).toEqual([
      'open-questions-in-active',
    ]);
  });

  it('flags_placeholders_from_승인_on_but_not_in_a_draft_(reference_flagged_a_draft)', () => {
    const text = withBody(approved.questions, questionTable('| 1 | TBD | A, B | A |'));
    expect(check(approved.entry, text)).toEqual(['placeholder-left']);
    expect(check(asDraft, text)).toEqual([]);
  });
});

describe('checkDecisions', () => {
  const check = (entry: typeof active.entry, body: string): string[] =>
    rulesOf(
      checkDecisions(
        entry,
        withBody(entry === active.entry ? active.decisions : approved.decisions, body),
      ),
    );
  const checkActiveBody = (body: string): string[] => check(active.entry, body);
  const row = '| 2026-11-10 | 500회 | 사용자 | 포털 |';

  it('accepts_a_decision_table', () => {
    expect(checkActiveBody(decisionTable(row))).toEqual([]);
    expect(check(draft, decisionTable())).toEqual([]);
  });

  it('reports_against_the_decisions_file', () => {
    const [problem] = checkDecisions(active.entry, withBody(active.decisions, decisionTable()));
    expect(problem?.file).toBe('docs/policies/greeting/decisions/greeting-format.md');
  });

  it('checks_the_title_and_the_link_back_to_the_policy', () => {
    expect(
      rulesOf(
        checkDecisions(active.entry, sub(active.decisions, '# GREET-001 결정 기록', '# 기록')),
      ),
    ).toEqual(['title-mismatch']);
    expect(
      rulesOf(
        checkDecisions(
          active.entry,
          sub(active.decisions, '- 정책: [GREET-001. 인사말 형식](../greeting-format.md)\n\n', ''),
        ),
      ),
    ).toEqual(['missing-meta']);
  });

  it('requires_a_decision_on_active_policies', () => {
    expect(checkActiveBody(decisionTable())).toEqual(['no-decision-in-active']);
  });

  it('validates_decision_rows_and_does_not_count_a_malformed_one_as_a_human_decision_(review_M5;_reference_gave_only_decision-row-invalid)', () => {
    const malformed = [
      '| 어제 | 500회 | 사용자 | 포털 |',
      '| 2026-11-10 | 500회 | 사용자 |  |',
      '| 2026-11-10 | 500회 |',
      '| 2026-11-10 | 500회 | 사용자 | 포털 | 덧붙임 |',
    ];
    for (const bad of malformed) {
      expect(checkActiveBody(decisionTable(bad)), bad).toEqual([
        'decision-row-invalid',
        'no-decision-in-active',
      ]);
      expect(checkActiveBody(decisionTable(row, bad)), bad).toEqual(['decision-row-invalid']);
    }
  });

  it('flags_an_agent_decider_and_also_no-decision-in-active_when_it_is_the_only_row_(reference_gave_only_decider-is-agent)', () => {
    expect(checkActiveBody(decisionTable('| 2026-11-10 | 500회 | Claude | 추정 |'))).toEqual([
      'decider-is-agent',
      'no-decision-in-active',
    ]);
    expect(checkActiveBody(decisionTable('| 2026-11-10 | 500회 | 클로드 | 추정 |'))).toEqual([
      'decider-is-agent',
      'no-decision-in-active',
    ]);
    expect(checkActiveBody(decisionTable('| 2026-11-10 | a \\| b | Claude | 포털 |'))).toEqual([
      'decider-is-agent',
      'no-decision-in-active',
    ]);
    expect(checkActiveBody(decisionTable(row, '| 2026-11-10 | 500회 | Claude | 추정 |'))).toEqual([
      'decider-is-agent',
    ]);
  });

  it('requires_the_decision_table_columns_and_nothing_after_the_table', () => {
    expect(checkActiveBody('| 날짜 | 내용 |\n| --- | --- |\n| 2026-11-10 | 500회 |')).toEqual([
      'decision-table',
    ]);
    expect(checkActiveBody('사용자가 500회로 정했다.')).toEqual(['decision-table']);
    expect(checkActiveBody('')).toEqual(['decision-table']);
    expect(checkActiveBody(`${decisionTable(row)}\n\n참고: 포털 공지.`)).toEqual([
      'decision-table',
    ]);
    expect(checkActiveBody(`${decisionTable(row)}\n\n- 메모: Claude가 결정`)).toEqual([
      'decision-table',
    ]);
  });

  it('allows_an_agent_name_inside_the_reason_or_decision_(only_the_decider_counts)', () => {
    expect(
      checkActiveBody(decisionTable('| 2026-11-10 | Claude 가 제안 | 홍길동 | gpt 비교 |')),
    ).toEqual([]);
  });
});

describe('table helpers', () => {
  it('recognises the decision and question tables by their columns', () => {
    const lines = splitLines(decisionTable('| 2026-11-10 | a | b | c |'));
    expect(decisionTableOf(lines)?.rows).toHaveLength(1);
    expect(questionTableOf(lines)).toBeUndefined();
    expect(questionTableOf(splitLines(questionTable()))?.rows).toEqual([]);
    expect(decisionTableOf(splitLines('plain'))).toBeUndefined();
  });

  it('knows 없음 and human decision rows', () => {
    expect(isNone(splitLines('없음'))).toBe(true);
    expect(isNone(splitLines('없음\n없음'))).toBe(false);
    expect(isNone([])).toBe(false);
    const table = decisionTableOf(
      splitLines(
        decisionTable(
          '| 2026-11-10 | a | Claude | r |',
          '| 2026-11-10 | a | 홍길동 | r |',
          '| 2026-11-10 | a |',
          '| 2026-11-10 | a |  | r |',
          '| 11월 10일 | a | 김철수 | r |',
          '| 2026-11-10 | a | 이영희 | r | x |',
        ),
      ),
    );
    // Review M5: a malformed row (no decider, missing cells, no date) is not a human decision.
    expect(table === undefined ? [] : humanDecisionRows(table).map((r) => r.cells[2])).toEqual([
      '홍길동',
    ]);
  });

  it.each([
    'Claude',
    '클로드',
    'AI',
    'ChatGPT',
    'codex',
    'Copilot',
    'gemini',
    '제미나이',
    'LLM',
    'my agent',
    '에이전트',
  ])('treats %s as an agent', (name) => {
    expect(isAgentDecider(name)).toBe(true);
  });

  it.each(['홍길동', 'Maria', 'Kim', 'Aiden'])('treats %s as a person', (name) => {
    expect(isAgentDecider(name)).toBe(false);
  });
});
