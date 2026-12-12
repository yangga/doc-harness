import { describe, expect, it } from 'vitest';

import {
  checkAvoidedWords,
  isProseFile,
  wordPattern,
} from '../../../src/checks/glossary/avoided-word.ts';
import type { GlossaryFile } from '../../../src/checks/glossary/parse.ts';
import type { Problem } from '../../../src/output.ts';
import { memoryView } from '../../../src/fs/memory.ts';
import { rulesOf } from '../../helpers/checks.ts';

function glossaryOf(...rows: readonly [string, string[]][]): GlossaryFile {
  return {
    path: 'docs/glossary/call-limits.md',
    domain: undefined,
    terms: rows.map(([term, avoid], index) => ({ line: 7 + index, term, codes: [], avoid })),
  };
}

const quota = glossaryOf(['한도 그룹', ['쿼터 그룹', 'quota bucket']]);

function check(content: string, glossary: GlossaryFile = quota, path = 'docs/a.md'): Problem[] {
  return checkAvoidedWords([glossary], memoryView({ [path]: content }));
}

describe('isProseFile', () => {
  it('scans_docs_and_the_agent_files_but_not_the_excluded_folders', () => {
    for (const path of ['docs/a.md', 'docs/policies/x/y.md', 'AGENTS.md', 'CLAUDE.md']) {
      expect(isProseFile(path)).toBe(true);
    }
    expect(isProseFile('docs/glossary/sub/a.md')).toBe(false);
    expect(isProseFile('docs/glossary/call-limits.md')).toBe(false);
    expect(isProseFile('docs/glossary/README.md')).toBe(false);
    expect(isProseFile('docs/changes/archive/x/proposal.md')).toBe(false);
    expect(isProseFile('docs/policies/_template/policy.md')).toBe(false);
    expect(isProseFile('README.md')).toBe(false);
    expect(isProseFile('src/a.md.ts')).toBe(false);
    expect(isProseFile('docs/a.txt')).toBe(false);
  });
});

describe('wordPattern', () => {
  const matches = (word: string, text: string): boolean => wordPattern(word).test(text);

  it('matches_korean_words_alone_with_particles_or_with_하다_되다_endings', () => {
    for (const text of [
      '작업을 게시한다.',
      '게시에서는',
      '게시, 발행',
      '(게시)',
      '게시',
      '게시된 글',
      '게시되다',
    ]) {
      expect(matches('게시', text)).toBe(true);
    }
    for (const text of ['게시판', '게시물을 본다', '새게시', '3게시', '_게시']) {
      expect(matches('게시', text)).toBe(false);
    }
  });

  it('matches_latin_words_followed_by_a_korean_particle_but_not_latin_text', () => {
    expect(matches('quota bucket', 'quota bucket을 센다')).toBe(true);
    expect(matches('quota bucket', 'A Quota Bucket here.')).toBe(true);
    expect(matches('quota bucket', 'quota buckets')).toBe(false);
    expect(matches('quota bucket', 'quota bucket_2')).toBe(false);
    expect(matches('v2', 'xv2')).toBe(false);
    expect(matches('v2', 'v22')).toBe(false);
  });

  it('escapes_regex_characters_in_the_word', () => {
    expect(matches('a.b (c)', 'a.b (c)')).toBe(true);
    expect(matches('a.b', 'axb')).toBe(false);
  });
});

describe('checkAvoidedWords', () => {
  it('flags_avoided_words_with_the_glossary_file_and_the_preferred_term', () => {
    expect(check('# 제목\n\n쿼터 그룹마다 센다.\n')).toEqual([
      {
        file: 'docs/a.md',
        line: 3,
        rule: 'avoided-word',
        message:
          '"쿼터 그룹" 는 docs/glossary/call-limits.md 에서 쓰지 않는 말이다. "한도 그룹" 로 쓴다',
      },
    ]);
  });

  it('matches_korean_words_with_particles_but_not_inside_other_words', () => {
    expect(rulesOf(check('쿼터 그룹을 센다.'))).toEqual(['avoided-word']);
    expect(check('새쿼터 그룹')).toEqual([]);
  });

  it('reports_each_line_and_each_word_once_per_line', () => {
    const problems = check('쿼터 그룹 쿼터 그룹\nok\nquota bucket 과 쿼터 그룹');
    expect(problems.map(({ line }) => line)).toEqual([1, 3, 3]);
  });

  it('skips_html_comments_code_spans_fences_and_link_targets', () => {
    const content = [
      '<!-- 쿼터 그룹 -->',
      '<!--',
      '쿼터 그룹',
      '-->',
      '`쿼터 그룹`',
      '```',
      '쿼터 그룹',
      '```',
      '[한도](quota-bucket.md#quota-bucket)',
      '![quota bucket](a.png)',
    ].join('\n');
    expect(rulesOf(check(content))).toEqual(['avoided-word']);
    expect(check(content.split('\n').slice(0, 9).join('\n'))).toEqual([]);
  });

  it('keeps_the_link_text', () => {
    expect(rulesOf(check('[쿼터 그룹](a.md)'))).toEqual(['avoided-word']);
  });

  it('reads_only_prose_files', () => {
    expect(check('쿼터 그룹', quota, 'docs/glossary/call-limits.md')).toEqual([]);
    expect(check('쿼터 그룹', quota, 'src/a.ts')).toEqual([]);
    expect(rulesOf(check('쿼터 그룹', quota, 'CLAUDE.md'))).toEqual(['avoided-word']);
  });

  it('finds_nothing_when_no_word_is_avoided', () => {
    expect(check('쿼터 그룹', glossaryOf(['한도', []]))).toEqual([]);
  });
});
