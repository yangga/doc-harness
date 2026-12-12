import { describe, expect, it } from 'vitest';

import { splitLines } from '../../../src/checks/markdown.ts';
import { parseFrontmatter } from '../../../src/checks/skills/frontmatter.ts';

const parse = (text: string): ReturnType<typeof parseFrontmatter> =>
  parseFrontmatter(splitLines(text));

describe('parseFrontmatter', () => {
  it('reads key: value lines with their line numbers and the closing line', () => {
    const result = parse(
      '---\nname: dh-check\ndescription:   긴 설명: 콜론이 있어도 된다  \n---\n본문\n',
    );
    expect(result?.end).toBe(4);
    expect(result?.fields.get('name')).toEqual({ value: 'dh-check', line: 2 });
    expect(result?.fields.get('description')).toEqual({
      value: '긴 설명: 콜론이 있어도 된다',
      line: 3,
    });
  });

  it('removes matching quotes only', () => {
    const fields = parse('---\na: "x"\nb: \'y\'\nc: "z\nd: "\n---\n')?.fields;
    expect([...(fields?.values() ?? [])].map((field) => field.value)).toEqual([
      'x',
      'y',
      '"z',
      '"',
    ]);
  });

  it('ignores lines that are not fields and keeps an empty value', () => {
    const result = parse('---\n# note\n  indented: x\nname:\n---\n');
    expect([...(result?.fields.keys() ?? [])]).toEqual(['name']);
    expect(result?.fields.get('name')?.value).toBe('');
  });

  it('reads CRLF files', () => {
    expect(parse('---\r\nname: a\r\n---\r\n')?.fields.get('name')?.value).toBe('a');
  });

  it('is undefined without an opening or closing line', () => {
    expect(parse('')).toBeUndefined();
    expect(parse('# 제목\n---\nname: a\n---\n')).toBeUndefined();
    expect(parse('---\nname: a\n')).toBeUndefined();
  });
});
