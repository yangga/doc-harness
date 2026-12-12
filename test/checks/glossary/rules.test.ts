import { describe, expect, it } from 'vitest';

import type { GlossaryFile, GlossaryTerm } from '../../../src/checks/glossary/parse.ts';
import { checkDomainFiles, checkTerms } from '../../../src/checks/glossary/rules.ts';
import type { DomainEntry } from '../../../src/checks/registry.ts';

const quota: DomainEntry = { code: 'QUOTA', line: 3, name: '호출 한도', folder: 'call-limits' };
const sched: DomainEntry = { code: 'SCHED', line: 4, name: '스케줄·작업', folder: 'schedule' };

const term = (
  name: string,
  codes: string[] = [],
  avoid: string[] = [],
  line = 7,
): GlossaryTerm => ({
  line,
  term: name,
  codes,
  avoid,
});
const file = (
  path: string,
  domain: DomainEntry | undefined,
  ...terms: GlossaryTerm[]
): GlossaryFile => ({ path, domain, terms });

describe('checkDomainFiles', () => {
  const quotaFile = file('docs/glossary/call-limits.md', quota);
  const schedFile = file('docs/glossary/schedule.md', sched);

  it('accepts_one_file_per_domain_named_after_its_folder', () => {
    expect(checkDomainFiles([quotaFile, schedFile], [quota, sched])).toEqual([]);
  });

  it('names_each_glossary_file_after_its_domain_folder', () => {
    const misnamed = file('docs/glossary/limits.md', quota);
    expect(checkDomainFiles([misnamed, schedFile], [quota, sched])).toEqual([
      {
        file: 'docs/glossary/limits.md',
        line: 1,
        rule: 'glossary-domain-folder',
        message:
          'QUOTA 영역의 폴더는 call-limits 이므로 파일 이름을 docs/glossary/call-limits.md 로 한다',
      },
    ]);
  });

  it('skips_a_file_with_no_domain', () => {
    expect(checkDomainFiles([file('docs/glossary/x.md', undefined)], [])).toEqual([]);
  });

  it('reports_every_file_after_the_first_of_a_domain', () => {
    const again = file('docs/glossary/call-limits-2.md', quota);
    const third = file('docs/glossary/call-limits-3.md', quota);
    const problems = checkDomainFiles([quotaFile, again, third, schedFile], [quota, sched]);
    expect(problems.filter(({ rule }) => rule === 'glossary-domain-duplicate')).toEqual([
      expect.objectContaining({
        file: 'docs/glossary/call-limits-2.md',
        message:
          'QUOTA 영역에는 이미 docs/glossary/call-limits.md 가 있다. 영역마다 용어집 파일은 하나다',
      }),
      expect.objectContaining({ file: 'docs/glossary/call-limits-3.md' }),
    ]);
  });

  it('reports_a_domain_without_a_file_on_its_registry_line', () => {
    expect(checkDomainFiles([quotaFile], [quota, sched])).toEqual([
      {
        file: 'docs/policies/registry.json',
        line: 4,
        rule: 'glossary-domain-missing',
        message: '영역 SCHED (스케줄·작업) 의 용어집 파일이 docs/glossary/ 에 없다',
      },
    ]);
  });
});

describe('checkTerms', () => {
  it('accepts_distinct_terms_and_codes', () => {
    const files = [
      file('docs/glossary/a.md', quota, term('가', ['x'], ['나쁜말'])),
      file('docs/glossary/b.md', sched, term('나', ['y'])),
    ];
    expect(checkTerms(files)).toEqual([]);
  });

  it('reports_the_second_and_later_term_with_the_first_file', () => {
    const files = [
      file('docs/glossary/a.md', quota, term('가')),
      file('docs/glossary/b.md', sched, term('나'), term('가', [], [], 9), term('가', [], [], 10)),
    ];
    expect(checkTerms(files)).toEqual([
      {
        file: 'docs/glossary/b.md',
        line: 9,
        rule: 'duplicate-term',
        message: '"가" 는 이미 docs/glossary/a.md 에 정의되어 있다',
      },
      expect.objectContaining({ line: 10, rule: 'duplicate-term' }),
    ]);
  });

  it('reports_a_code_used_by_a_second_term', () => {
    const files = [
      file('docs/glossary/a.md', quota, term('가', ['x'])),
      file('docs/glossary/b.md', sched, term('나', ['x'], [], 8)),
    ];
    expect(checkTerms(files)).toEqual([
      {
        file: 'docs/glossary/b.md',
        line: 8,
        rule: 'duplicate-code',
        message: '코드 x 는 이미 "가" (docs/glossary/a.md) 의 코드다',
      },
    ]);
  });

  it('reports_an_avoided_word_that_is_a_term_in_any_file', () => {
    const files = [
      file('docs/glossary/a.md', quota, term('가', [], ['나', '다'])),
      file('docs/glossary/b.md', sched, term('나')),
    ];
    expect(checkTerms(files)).toEqual([
      {
        file: 'docs/glossary/a.md',
        line: 7,
        rule: 'avoid-is-term',
        message: '"나" 는 "가" 의 쓰지 않는 말이지만 그 자체가 용어다',
      },
    ]);
  });
});
