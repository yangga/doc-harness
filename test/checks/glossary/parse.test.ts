import { describe, expect, it } from 'vitest';

import {
  glossaryName,
  isGlossaryFile,
  parseCodes,
  parseGlossaryFile,
} from '../../../src/checks/glossary/parse.ts';
import type { DomainEntry } from '../../../src/checks/registry.ts';
import { rulesOf } from '../../helpers/checks.ts';

const quota: DomainEntry = { code: 'QUOTA', line: 3, name: '호출 한도', folder: 'call-limits' };
const sched: DomainEntry = { code: 'SCHED', line: 4, name: '스케줄·작업', folder: 'schedule' };
const domains = [sched, quota];
const path = 'docs/glossary/call-limits.md';

/** A glossary file of the QUOTA domain with the given parts (or the default ones). */
export function glossary(
  parts: { title?: string; meta?: string; header?: string; rows?: readonly string[] } = {},
): string {
  return [
    parts.title ?? '# 용어집: 호출 한도',
    '',
    parts.meta ?? '- 영역: QUOTA (호출 한도)',
    '',
    parts.header ?? '| 용어 | 코드 | 정의 | 쓰지 않는 말 |',
    '| --- | --- | --- | --- |',
    ...(parts.rows ?? [
      '| 한도 그룹 | `QuotaGroupId`, `quota_groups` | 하루 호출 수를 함께 세는 묶음 | 쿼터 그룹, quota bucket |',
    ]),
    '',
  ].join('\n');
}

function problemsOf(content: string, filePath = path): string[] {
  return rulesOf(parseGlossaryFile(filePath, content, domains).problems);
}

describe('isGlossaryFile', () => {
  it('selects_domain_files_only', () => {
    expect(isGlossaryFile('docs/glossary/call-limits.md')).toBe(true);
    expect(isGlossaryFile('docs/glossary/README.md')).toBe(false);
    expect(isGlossaryFile('docs/glossary/sub/a.md')).toBe(false);
    expect(isGlossaryFile('docs/glossary/a.json')).toBe(false);
    expect(isGlossaryFile('docs/policies/a.md')).toBe(false);
    expect(glossaryName('docs/glossary/call-limits.md')).toBe('call-limits');
  });
});

describe('parseCodes', () => {
  it('reads_none_and_comma_separated_backticked_values', () => {
    expect(parseCodes('없음')).toEqual([]);
    expect(parseCodes('`a`, `Order.total`')).toEqual(['a', 'Order.total']);
  });

  it('rejects_everything_else', () => {
    for (const cell of ['a', '`a` b', '`a`,', '``', '` `', '`a,b`', '`a`, 없음']) {
      expect(parseCodes(cell)).toBeUndefined();
    }
  });
});

describe('parseGlossaryFile', () => {
  it('parses_terms_codes_and_avoided_words', () => {
    const { file, problems } = parseGlossaryFile(path, glossary(), domains);
    expect(problems).toEqual([]);
    expect(file.domain).toBe(quota);
    expect(file.terms).toEqual([
      {
        line: 7,
        term: '한도 그룹',
        codes: ['QuotaGroupId', 'quota_groups'],
        avoid: ['쿼터 그룹', 'quota bucket'],
      },
    ]);
  });

  it('accepts_none_for_codes_and_avoided_words', () => {
    const { file, problems } = parseGlossaryFile(
      path,
      glossary({ rows: ['| 리셋 시각 | 없음 | 하루 한도가 다시 차는 시각 | 없음 |'] }),
      domains,
    );
    expect(problems).toEqual([]);
    expect(file.terms[0]?.codes).toEqual([]);
    expect(file.terms[0]?.avoid).toEqual([]);
  });

  it('accepts_zero_term_rows', () => {
    expect(problemsOf(glossary({ rows: [] }))).toEqual([]);
  });

  it('requires_a_kebab_case_file_name', () => {
    for (const bad of ['docs/glossary/QUOTA.md', 'docs/glossary/call_limits.md']) {
      expect(problemsOf(glossary(), bad)).toEqual(['glossary-file-name']);
    }
  });

  it('checks_title_and_domain', () => {
    expect(problemsOf(glossary({ title: '# 호출 한도' }))).toEqual(['glossary-title']);
    expect(problemsOf(glossary({ meta: '- 영역: ZZZ (없는 영역)' }))).toEqual(['glossary-domain']);
    expect(problemsOf(glossary({ meta: '- 영역: QUOTA (한도)' }))).toEqual(['glossary-domain']);
    expect(problemsOf(glossary({ meta: '' }))).toEqual(['glossary-domain']);
  });

  it('matches_domain_meta_with_unicode_line_separators_using_s_flag', () => {
    const lsepDomain: DomainEntry = {
      code: 'LSEP',
      line: 5,
      name: '인사\u2028말',
      folder: 'lsep',
    };
    const { file, problems } = parseGlossaryFile(
      'docs/glossary/lsep.md',
      glossary({
        title: '# 용어집: 인사\u2028말',
        meta: '- 영역: LSEP (인사\u2028말)',
      }),
      [lsepDomain],
    );
    expect(problems).toEqual([]);
    expect(file.domain).toBe(lsepDomain);
  });

  it('puts_the_domain_problem_on_its_line_or_line_one', () => {
    const lines = (content: string): number[] =>
      parseGlossaryFile(path, content, domains).problems.map(({ line }) => line);
    expect(lines(glossary({ meta: '- 영역: QUOTA (한도)' }))).toEqual([3]);
    expect(lines(glossary({ meta: '' }))).toEqual([1]);
  });

  it('judges_the_title_by_the_name_the_domain_code_names', () => {
    const wrongName = glossary({ meta: '- 영역: QUOTA (한도)' });
    expect(parseGlossaryFile(path, wrongName, domains).problems).toEqual([
      expect.objectContaining({ rule: 'glossary-domain' }),
    ]);
    const unknown = glossary({ title: '# 용어집: 그 밖', meta: '- 영역: ZZZ (그 밖)' });
    expect(problemsOf(unknown)).toEqual(['glossary-domain']);
    const noTitle = parseGlossaryFile(
      path,
      glossary({ title: '', meta: '- 영역: ZZZ (그 밖)' }),
      domains,
    );
    expect(noTitle.problems.map(({ rule, message }) => [rule, message])).toContainEqual([
      'glossary-title',
      '첫 제목은 "# 용어집: <영역 이름>" 이어야 한다',
    ]);
  });

  it('requires_the_term_table', () => {
    expect(problemsOf(glossary({ header: '| 용어 | 정의 |' }))).toEqual(['glossary-table']);
    const noDelimiter =
      '# 용어집: 호출 한도\n\n- 영역: QUOTA (호출 한도)\n\n| 용어 | 코드 | 정의 | 쓰지 않는 말 |\n';
    expect(parseGlossaryFile(path, noDelimiter, domains).problems).toEqual([
      expect.objectContaining({ rule: 'glossary-table', line: 5 }),
    ]);
  });

  it('validates_rows', () => {
    const check = (row: string): string[] => problemsOf(glossary({ rows: [row] }));
    expect(check('| 한도 그룹 |  | 묶음 | 없음 |')).toEqual(['glossary-row-invalid']);
    expect(check('| 한도 그룹 | `QuotaGroupId` |  | 없음 |')).toEqual(['glossary-row-invalid']);
    expect(check('| 한도 그룹 | `QuotaGroupId` | 묶음 |')).toEqual(['glossary-row-invalid']);
    expect(check('| 한도 그룹 | QuotaGroupId | 묶음 | 없음 |')).toEqual(['glossary-code-format']);
    expect(check('| 한도 그룹 | `QuotaGroupId` QuotaGroup | 묶음 | 없음 |')).toEqual([
      'glossary-code-format',
    ]);
  });

  it('keeps_escaped_pipes_inside_a_cell', () => {
    const { file, problems } = parseGlossaryFile(
      path,
      glossary({ rows: ['| 범위 키 | 없음 | `<번호>\\|<조건>` 꼴의 키다. | 매물 |'] }),
      domains,
    );
    expect(problems).toEqual([]);
    expect(file.terms[0]?.avoid).toEqual(['매물']);
  });

  it('allows_one_term_table_only', () => {
    const second = `${glossary()}\n설명 문단.\n\n| 냉각 | \`GhostType\` | 쉼 | 쿨다운 |\n`;
    expect(parseGlossaryFile(path, second, domains).problems).toEqual([
      expect.objectContaining({ rule: 'glossary-table', line: 11 }),
    ]);
    const afterBlank = `${glossary()}\n| 냉각 | 없음 | 쉼 | 없음 |\n`;
    expect(problemsOf(afterBlank)).toEqual(['glossary-table']);
  });

  it('skips_example_tables_in_code_blocks_and_comments', () => {
    const example = [
      '```md',
      '| 용어 | 코드 | 정의 | 쓰지 않는 말 |',
      '| --- | --- | --- | --- |',
      '| 예시 | 없음 | 예 | 없음 |',
      '```',
      '<!-- | 주석 | 없음 | 예 | 없음 | -->',
      '',
    ].join('\n');
    const { file, problems } = parseGlossaryFile(path, `${example}${glossary()}`, domains);
    expect(problems).toEqual([]);
    expect(file.terms.map(({ term }) => term)).toEqual(['한도 그룹']);
  });

  it('drops_malformed_rows_from_the_terms', () => {
    const { file } = parseGlossaryFile(
      path,
      glossary({ rows: ['| a | x | b | 없음 |', '| c | 없음 | d | 없음 |'] }),
      domains,
    );
    expect(file.terms.map(({ term }) => term)).toEqual(['c']);
  });
});
