import { describe, expect, it } from 'vitest';

import type { GlossaryFile } from '../../../src/checks/glossary/parse.ts';
import { checkStaleCodes } from '../../../src/checks/glossary/stale-code.ts';
import { defaultConfig } from '../../../src/checks/config.ts';
import { memoryView } from '../../../src/fs/memory.ts';

const config = { ...defaultConfig, referenceExtensions: ['ts', 'py', 'md'] };

function glossaryOf(...codes: string[]): GlossaryFile {
  return {
    path: 'docs/glossary/a.md',
    domain: undefined,
    terms: [{ line: 7, term: '가', codes, avoid: [] }],
  };
}

function stale(files: Record<string, string>, ...codes: string[]): string[] {
  return checkStaleCodes([glossaryOf(...codes)], memoryView(files), config).map(
    ({ message }) => message,
  );
}

describe('checkStaleCodes', () => {
  it('finds_an_identifier_as_a_whole_word_in_a_code_file', () => {
    expect(stale({ 'src/a.ts': 'export const OrderId = 1;' }, 'OrderId')).toEqual([]);
    expect(stale({ 'lib/a.py': 'def order_total(): pass' }, 'order_total')).toEqual([]);
    expect(stale({ 'src/a.ts': 'x.OrderId, `${OrderId}`' }, 'OrderId')).toEqual([]);
  });

  it('does_not_find_a_part_of_a_longer_word', () => {
    const message = '코드 OrderId 가 어느 코드 파일에도 없다. 이름을 바꾸거나 코드 칸에서 지운다';
    expect(
      stale(
        { 'src/a.ts': 'const OrderIds = 1; const MyOrderId = 2; const OrderId2 = 3;' },
        'OrderId',
      ),
    ).toEqual([message]);
    expect(stale({ 'src/a.ts': 'const 1OrderId = 1;' }, 'OrderId')).toEqual([message]);
  });

  it('ignores_codes_that_are_not_identifier_shaped', () => {
    expect(stale({ 'src/a.ts': '' }, 'Order.total', 'a-b', '한글', '1abc')).toEqual([]);
  });

  it('counts_only_non_test_code_files', () => {
    const outside: Record<string, string>[] = [
      { 'src/a.test.ts': 'Gone' },
      { 'tests/a.ts': 'Gone' },
      { 'docs/a.md': 'Gone' },
      { 'README.md': 'Gone' },
      { 'src/a.txt': 'Gone' },
      { 'docs/changes/archive/x/a.ts': 'Gone' },
      { 'tooling/doc-harness/a.ts': 'Gone' },
      { '.claude/skills/a.ts': 'Gone' },
    ];
    for (const files of outside) {
      expect(stale(files, 'Gone')).toHaveLength(1);
    }
    expect(stale({ 'src/a.ts': 'Gone' }, 'Gone')).toEqual([]);
  });

  it('reports_on_the_row_of_the_glossary_file', () => {
    expect(checkStaleCodes([glossaryOf('Gone')], memoryView({}), config)).toEqual([
      expect.objectContaining({ file: 'docs/glossary/a.md', line: 7, rule: 'stale-code' }),
    ]);
  });
});
