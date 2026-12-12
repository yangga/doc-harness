import { describe, expect, it } from 'vitest';

import { parseChangeJson } from '../../src/checks/lifecycle/change-json.ts';
import {
  formatTableRow,
  parseOptions,
  renderChangeJsonTemplate,
  renderMarkdownTemplate,
  todayDate,
  validateCommonText,
  validateTableCell,
  validateTitleOrName,
} from '../../src/commands/input.ts';
import { embeddedFiles } from '../../src/embedded/files.ts';

describe('validateCommonText', () => {
  it('accepts normal Korean/ASCII text and non-placeholder substrings', () => {
    expect(validateCommonText('제목', '인사말 형식')).toBeUndefined();
    expect(validateCommonText('제목', 'todo list and TODOList and TBD1')).toBeUndefined();
    expect(validateCommonText('제목', 'single {brace} and <tag> and a-b')).toBeUndefined();
  });

  it('rejects empty and whitespace-only values', () => {
    expect(validateCommonText('제목', '')).toBeDefined();
    expect(validateCommonText('제목', '   ')).toBeDefined();
    expect(validateCommonText('제목', '\t\n')).toBeDefined();
  });

  it('rejects leading or trailing whitespace', () => {
    expect(validateCommonText('제목', ' 앞공백')).toBeDefined();
    expect(validateCommonText('제목', '뒤공백 ')).toBeDefined();
    expect(validateCommonText('제목', '\u00a0nb')).toBeDefined();
  });

  it('rejects ASCII/C1 control characters and Unicode line separators (U+2028, U+2029)', () => {
    expect(validateCommonText('제목', '첫줄\n둘째줄')).toBeDefined();
    expect(validateCommonText('제목', '첫줄\r둘째줄')).toBeDefined();
    expect(validateCommonText('제목', '탭\t포함')).toBeDefined();
    expect(validateCommonText('제목', '널\x00포함')).toBeDefined();
    expect(validateCommonText('제목', '제어\x1f포함')).toBeDefined();
    expect(validateCommonText('제목', '삭제\x7f포함')).toBeDefined();
    expect(validateCommonText('제목', 'C1\u0080포함')).toBeDefined();
    expect(validateCommonText('제목', 'NEL\u0085포함')).toBeDefined();
    expect(validateCommonText('제목', 'C1끝\u009f포함')).toBeDefined();
    expect(validateCommonText('제목', '줄\u2028구분')).toBeDefined();
    expect(validateCommonText('제목', '문단\u2029구분')).toBeDefined();
  });

  it('rejects {{, }}, <!--, --> and TODO/TBD placeholders', () => {
    expect(validateCommonText('제목', '값 {{KEY}}')).toBeDefined();
    expect(validateCommonText('제목', '값 }}')).toBeDefined();
    expect(validateCommonText('제목', '값 <!-- 주석')).toBeDefined();
    expect(validateCommonText('제목', '값 -->')).toBeDefined();
    expect(validateCommonText('제목', 'TODO 정리')).toBeDefined();
    expect(validateCommonText('제목', '미정 TBD')).toBeDefined();
  });

  it('rejects malformed policy: references in prose while allowing valid keys and code spans', () => {
    expect(validateCommonText('제목', 'policy:bad')).toBeDefined();
    expect(validateCommonText('제목', '설명 policy:greet-001 포함')).toBeDefined();
    expect(validateCommonText('제목', '```policy:bad')).toBeDefined();
    expect(validateCommonText('제목', 'policy:GREET-001 관련')).toBeUndefined();
    expect(validateCommonText('제목', 'mypolicy:bad 허용')).toBeUndefined();
    expect(validateCommonText('제목', '`policy:bad` 코드 스팬')).toBeUndefined();
  });
});

describe('validateTitleOrName', () => {
  it('accepts valid titles and rejects common violations plus [, ], |, \\, <, `', () => {
    expect(validateTitleOrName('--title', '인사말 끝맺음 (규칙 1)')).toBeUndefined();
    expect(validateTitleOrName('--title', '')).toBeDefined();
    expect(validateTitleOrName('--title', '제목 [1]')).toBeDefined();
    expect(validateTitleOrName('--title', '제목 ]')).toBeDefined();
    expect(validateTitleOrName('--title', '제목 | 부제')).toBeDefined();
    expect(validateTitleOrName('--title', '경로\\이름')).toBeDefined();
    expect(validateTitleOrName('--title', '길이 < 10')).toBeDefined();
    expect(validateTitleOrName('--title', '문자 ` 하나')).toBeDefined();
    expect(validateTitleOrName('--title', 'policy:bad 제목')).toBeDefined();
    expect(validateTitleOrName('--title', 'policy:GREET-001 제목')).toBeUndefined();
  });
});

describe('validateTableCell', () => {
  it('allows backslash and brackets, rejects pipe and common violations', () => {
    expect(validateTableCell('--reason', '경로 a\\b [참고]')).toBeUndefined();
    expect(validateTableCell('--reason', 'policy:GREET-001 대체')).toBeUndefined();
    expect(validateTableCell('--reason', '`policy:bad` 예시')).toBeUndefined();
    expect(validateTableCell('--reason', '   ')).toBeDefined();
    expect(validateTableCell('--reason', 'a | b')).toBeDefined();
    expect(validateTableCell('--reason', 'policy:bad 근거')).toBeDefined();
  });
});

describe('formatTableRow', () => {
  it('joins cells with spaced pipes', () => {
    expect(formatTableRow(['2026-12-06', '결정', '홍길동', '근거'])).toBe(
      '| 2026-12-06 | 결정 | 홍길동 | 근거 |',
    );
  });
});

describe('renderMarkdownTemplate', () => {
  it('substitutes uppercase variables safely without interpreting $ patterns', () => {
    const template = '# {{KEY}}. {{TITLE}}\n{{UNKNOWN}}\n{{질문}}\n';
    const rendered = renderMarkdownTemplate(template, {
      KEY: 'GREET-001',
      TITLE: '가격 $& $1 $$ $`',
    });
    expect(rendered).toBe('# GREET-001. 가격 $& $1 $$ $`\n{{UNKNOWN}}\n{{질문}}\n');
  });

  it('ignores inherited prototype properties', () => {
    expect(renderMarkdownTemplate('{{CONSTRUCTOR}}', {})).toBe('{{CONSTRUCTOR}}');
  });
});

describe('renderChangeJsonTemplate', () => {
  it('renders embedded change.json template and escapes special characters', () => {
    const template = embeddedFiles['templates/change/change.json'];
    expect(template).toBeDefined();
    const rendered = renderChangeJsonTemplate(template ?? '', {
      ID: '2026-12-06-add-x',
      TITLE: '제목 "인용" \\ $& $1',
      CREATED_AT: '2026-12-06',
    });
    const parsed = parseChangeJson(rendered, '2026-12-06-add-x');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.change.title).toBe('제목 "인용" \\ $& $1');
      expect(parsed.change.createdAt).toBe('2026-12-06');
    }
  });

  it('substitutes nested arrays and result objects', () => {
    const template = JSON.stringify({
      id: '{{ID}}',
      title: '{{TITLE}}',
      createdAt: '{{DATE}}',
      retires: [{ key: '{{OLD}}', supersededBy: null }],
      dropped: ['{{DROP}}'],
      result: { closedAt: '{{DATE}}', enforced: ['{{NEW}}'], retired: ['{{OLD}}'] },
    });
    const rendered = renderChangeJsonTemplate(template, {
      ID: '2026-12-06-a',
      TITLE: 't',
      DATE: '2026-12-06',
      OLD: 'GREET-001',
      NEW: 'GREET-002',
      DROP: 'GREET-003',
    });
    const parsed = parseChangeJson(rendered, '2026-12-06-a');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.change.retires[0]?.key).toBe('GREET-001');
      expect(parsed.change.retires[0]?.supersededBy).toBeNull();
      expect(parsed.change.dropped[0]?.key).toBe('GREET-003');
      expect(parsed.change.result?.enforced[0]?.key).toBe('GREET-002');
    }
  });

  it('throws on invalid template shapes', () => {
    expect(() => renderChangeJsonTemplate('[]', {})).toThrow('invalid change.json template');
    expect(() =>
      renderChangeJsonTemplate(
        JSON.stringify({
          id: 1,
          title: 't',
          createdAt: 'd',
          retires: [],
          dropped: [],
          result: null,
        }),
        {},
      ),
    ).toThrow('invalid change.json template');
    expect(() =>
      renderChangeJsonTemplate(
        JSON.stringify({
          id: 'a',
          title: 't',
          createdAt: 'd',
          retires: 'bad',
          dropped: [],
          result: null,
        }),
        {},
      ),
    ).toThrow('invalid change.json template');
    expect(() =>
      renderChangeJsonTemplate(
        JSON.stringify({
          id: 'a',
          title: 't',
          createdAt: 'd',
          retires: [1],
          dropped: [],
          result: null,
        }),
        {},
      ),
    ).toThrow('invalid change.json template');
    expect(() =>
      renderChangeJsonTemplate(
        JSON.stringify({
          id: 'a',
          title: 't',
          createdAt: 'd',
          retires: [{ key: 1, supersededBy: null }],
          dropped: [],
          result: null,
        }),
        {},
      ),
    ).toThrow('invalid change.json template');
    expect(() =>
      renderChangeJsonTemplate(
        JSON.stringify({
          id: 'a',
          title: 't',
          createdAt: 'd',
          retires: [{ key: 'A', supersededBy: 1 }],
          dropped: [],
          result: null,
        }),
        {},
      ),
    ).toThrow('invalid change.json template');
    expect(() =>
      renderChangeJsonTemplate(
        JSON.stringify({
          id: 'a',
          title: 't',
          createdAt: 'd',
          retires: [],
          dropped: 'bad',
          result: null,
        }),
        {},
      ),
    ).toThrow('invalid change.json template');
    expect(() =>
      renderChangeJsonTemplate(
        JSON.stringify({
          id: 'a',
          title: 't',
          createdAt: 'd',
          retires: [],
          dropped: [1],
          result: null,
        }),
        {},
      ),
    ).toThrow('invalid change.json template');
    expect(() =>
      renderChangeJsonTemplate(
        JSON.stringify({
          id: 'a',
          title: 't',
          createdAt: 'd',
          retires: [],
          dropped: [],
          result: 'bad',
        }),
        {},
      ),
    ).toThrow('invalid change.json template');
    expect(() =>
      renderChangeJsonTemplate(
        JSON.stringify({
          id: 'a',
          title: 't',
          createdAt: 'd',
          retires: [],
          dropped: [],
          result: { closedAt: 1, enforced: [], retired: [] },
        }),
        {},
      ),
    ).toThrow('invalid change.json template');
  });
});

describe('todayDate', () => {
  it('formats local calendar date as YYYY-MM-DD', () => {
    expect(todayDate(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(todayDate(new Date(2026, 11, 25))).toBe('2026-12-25');
    expect(todayDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('parseOptions', () => {
  it('parses positionals, value options, and flags in any order', () => {
    const parsed = parseOptions(
      ['--title', '인사말', 'GREET', '--dry-run', 'greeting', '--change', '2026-12-06-a'],
      { valueOptions: ['--title', '--change'], flagOptions: ['--dry-run'] },
    );
    expect(parsed).toEqual({
      positionals: ['GREET', 'greeting'],
      values: { '--title': '인사말', '--change': '2026-12-06-a' },
      flags: new Set(['--dry-run']),
    });
  });

  it('takes the next argument verbatim as option value even when it looks like an option', () => {
    const parsed = parseOptions(['--title', '--weird', '--reason', '--', '-'], {
      valueOptions: ['--title', '--reason'],
    });
    expect(parsed).toEqual({
      positionals: ['-'],
      values: { '--title': '--weird', '--reason': '--' },
      flags: new Set(),
    });
  });

  it('treats everything after -- as positionals', () => {
    const parsed = parseOptions(['a', '--', '--not-opt', '-x'], {
      valueOptions: ['--title'],
    });
    expect(parsed).toEqual({
      positionals: ['a', '--not-opt', '-x'],
      values: {},
      flags: new Set(),
    });
  });

  it('returns null on missing value, duplicate option/flag, or unknown option', () => {
    expect(parseOptions(['--title'], { valueOptions: ['--title'] })).toBeNull();
    expect(
      parseOptions(['--title', 'a', '--title', 'b'], { valueOptions: ['--title'] }),
    ).toBeNull();
    expect(parseOptions(['--dry-run', '--dry-run'], { flagOptions: ['--dry-run'] })).toBeNull();
    expect(parseOptions(['--unknown'], { valueOptions: ['--title'] })).toBeNull();
    expect(parseOptions(['-x'], {})).toBeNull();
    expect(parseOptions(['--title=abc'], { valueOptions: ['--title'] })).toBeNull();
  });
});
