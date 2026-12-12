import { describe, expect, it } from 'vitest';

import { checkDocLinks, isDocLinkFile, resolveLink } from '../../../src/checks/doc-links/index.ts';
import { memoryView } from '../../../src/fs/memory.ts';

function broken(files: Record<string, string>): string[] {
  return checkDocLinks(memoryView(files)).map(
    ({ file, line, rule, message }) => `${file}:${String(line)} ${rule} ${message}`,
  );
}

describe('isDocLinkFile', () => {
  it('takes docs, the root guides and agent skills, minus the excluded paths', () => {
    expect(isDocLinkFile('docs/a/b.md')).toBe(true);
    expect(isDocLinkFile('README.md')).toBe(true);
    expect(isDocLinkFile('AGENTS.md')).toBe(true);
    expect(isDocLinkFile('CLAUDE.md')).toBe(true);
    expect(isDocLinkFile('.agents/skills/x/SKILL.md')).toBe(true);
    expect(isDocLinkFile('docs/changes/archive/a/b.md')).toBe(false);
    expect(isDocLinkFile('docs/policies/_template/policy.md')).toBe(false);
    expect(isDocLinkFile('.claude/skills/x/SKILL.md')).toBe(false);
    expect(isDocLinkFile('tooling/doc-harness/a.md')).toBe(false);
    expect(isDocLinkFile('docs/a.json')).toBe(false);
    expect(isDocLinkFile('src/a.md')).toBe(false);
    expect(isDocLinkFile('sub/README.md')).toBe(false);
  });
});

describe('resolveLink', () => {
  it('resolves against the linking file, root-absolute paths against the root, and rejects escapes', () => {
    expect(resolveLink('docs/a/b.md', '../c.md')).toBe('docs/c.md');
    expect(resolveLink('README.md', 'docs/')).toBe('docs');
    expect(resolveLink('docs/a.md', '.')).toBe('docs');
    expect(resolveLink('README.md', '.')).toBe('.');
    expect(resolveLink('docs/a.md', '/docs/b.md')).toBe('docs/b.md');
    expect(resolveLink('README.md', '../x.md')).toBeUndefined();
    expect(resolveLink('docs/a.md', '../..')).toBeUndefined();
    expect(resolveLink('docs/a.md', '../../x.md')).toBeUndefined();
  });
});

describe('checkDocLinks', () => {
  it('reports_missing_relative_file', () => {
    expect(broken({ 'docs/a.md': '# A\n\n[x](missing.md)\n' })).toEqual([
      'docs/a.md:3 broken-link 링크 대상 missing.md 이 없다',
    ]);
  });

  it('reports_missing_heading_anchor', () => {
    expect(
      broken({
        'docs/a.md': '[ok](other.md#있는-제목)\n[x](other.md#없는-제목)\n',
        'docs/other.md': '# 있는 제목\n',
      }),
    ).toEqual(['docs/a.md:2 broken-anchor 링크 other.md#없는-제목 의 앵커가 대상 문서에 없다']);
  });

  it('ignores_external_and_code_blocks', () => {
    expect(
      broken({
        'docs/a.md': [
          '[e](https://example.com/x) [h](http://example.com/y) [p](//example.com/z)',
          '```',
          '[x](missing.md)',
          '```',
          'inline `[x](missing.md)` code',
          '<!-- [x](missing.md) -->',
          '',
        ].join('\n'),
      }),
    ).toEqual([]);
  });

  it('ignores_a_link_in_a_fence_indented_under_a_list_item_(review_M6)', () => {
    expect(
      broken({ 'docs/a.md': '- 예시\n  - 하위\n\n    ```md\n    [예시](missing.md)\n    ```\n' }),
    ).toEqual([]);
  });

  it('checks_same_file_anchors_duplicates_and_directories', () => {
    expect(
      broken({
        'docs/a.md': [
          '# Title',
          '## Dup',
          '## Dup',
          '[a](#dup-1) [b](#nope) [c](.) [d](<a.md#title> "t") [e](mailto:x@y.z) [i](a.md#title \'t\')',
          '~~~',
          '[x](missing.md)',
          '~~~',
          '[f](a.md#%ED%95%9C) [g](a.md#bad%) [h](a.md)',
          '',
        ].join('\n'),
      }),
    ).toEqual([
      'docs/a.md:4 broken-anchor 링크 #nope 의 앵커가 대상 문서에 없다',
      'docs/a.md:8 broken-anchor 링크 a.md#%ED%95%9C 의 앵커가 대상 문서에 없다',
      'docs/a.md:8 broken-anchor 링크 a.md#bad% 의 앵커가 대상 문서에 없다',
    ]);
  });

  it('keeps_inline_code_in_heading_anchor', () => {
    expect(broken({ 'docs/a.md': '## Using `pnpm test`\n\n[ok](#using-pnpm-test)\n' })).toEqual([]);
  });

  it('drops_link_and_html_markup_from_heading_anchor', () => {
    expect(
      broken({
        'docs/a.md': '# top\n## See [the guide](#top) <b>now</b>\n\n[ok](#see-the-guide-now)\n',
      }),
    ).toEqual([]);
  });

  it('suffixes_duplicate_korean_headings', () => {
    expect(
      broken({
        'docs/a.md':
          '## 시작 하기\n## 시작 하기\n\n[a](#시작-하기) [b](#시작-하기-1) [c](#시작-하기-2)\n',
      }),
    ).toEqual(['docs/a.md:4 broken-anchor 링크 #시작-하기-2 의 앵커가 대상 문서에 없다']);
  });

  it('reads_a_percent_encoded_path_and_anchor', () => {
    expect(
      broken({
        'docs/a.md': '[a](%ED%95%9C.md#%ED%95%9C) [b](%ED%95%9C.md#%EB%8B%A4)\n',
        'docs/한.md': '# 한\n',
      }),
    ).toEqual(['docs/a.md:1 broken-anchor 링크 %ED%95%9C.md#%EB%8B%A4 의 앵커가 대상 문서에 없다']);
  });

  it('accepts_a_folder_link_with_or_without_a_slash_and_ignores_its_anchor', () => {
    expect(
      broken({
        'README.md': '[a](docs) [b](docs/) [c](docs/#x) [d](nope/)\n',
        'docs/a.md': '# A\n',
      }),
    ).toEqual(['README.md:1 broken-link 링크 대상 nope/ 이 없다']);
  });

  it('checks_images_like_links_but_not_reference_definitions', () => {
    expect(broken({ 'README.md': '![i](img/a.png)\n[ref]: missing.md\n' })).toEqual([
      'README.md:1 broken-link 링크 대상 img/a.png 이 없다',
    ]);
  });

  it('treats_a_link_that_leaves_the_repository_as_broken_even_if_the_name_exists', () => {
    expect(broken({ 'README.md': '[a](../README.md)\n', 'docs/x.md': '' })).toEqual([
      'README.md:1 broken-link 링크 대상 ../README.md 이 없다',
    ]);
  });

  it('resolves_a_leading_slash_against_the_root', () => {
    expect(broken({ 'docs/a/b.md': '[a](/docs/c.md) [b](/nope.md)\n', 'docs/c.md': '' })).toEqual([
      'docs/a/b.md:1 broken-link 링크 대상 /nope.md 이 없다',
    ]);
  });

  it('does_not_check_the_anchor_of_a_non_markdown_target', () => {
    expect(broken({ 'README.md': '[a](src/a.ts#L10)\n', 'src/a.ts': '' })).toEqual([]);
  });

  it('does_not_check_links_in_files_outside_the_target_set', () => {
    expect(
      broken({
        'docs/changes/archive/x/a.md': '[a](missing.md)\n',
        'src/a.md': '[a](missing.md)\n',
        'docs/a.txt': '[a](missing.md)\n',
      }),
    ).toEqual([]);
  });

  it('drops_the_query_before_resolving_the_path_(review_M3)', () => {
    expect(
      broken({
        'docs/a.md':
          '# A\n\n[a](t.md?plain=1) [b](t.md?plain=1#중복) [c](?x#a) [d](t.md?plain=1#없음) [e](nope.md?x) [f](t.md#중복?x)\n',
        'docs/t.md': '## 중복\n',
      }),
    ).toEqual([
      'docs/a.md:3 broken-anchor 링크 t.md?plain=1#없음 의 앵커가 대상 문서에 없다',
      'docs/a.md:3 broken-link 링크 대상 nope.md?x 이 없다',
      'docs/a.md:3 broken-anchor 링크 t.md#중복?x 의 앵커가 대상 문서에 없다',
    ]);
  });

  it('reports_a_missing_target_once_even_when_it_has_an_anchor', () => {
    expect(broken({ 'README.md': '[a](missing.md#x)\n' })).toEqual([
      'README.md:1 broken-link 링크 대상 missing.md#x 이 없다',
    ]);
  });
});
