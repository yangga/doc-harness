import { describe, expect, it } from 'vitest';

import { defaultConfig, type Config } from '../../src/checks/config.ts';
import { checkReferenceKeys } from '../../src/checks/policies/reference-rules.ts';
import {
  extensionOf,
  fileClassifier,
  findReferences,
  isExcludedPath,
} from '../../src/checks/references.ts';
import { memoryView } from '../../src/fs/memory.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { rulesOf, sampleRegistry } from '../helpers/checks.ts';

// Ported from dongalpi tooling/check-policies (isReferenceScanned, checkReferences).
// Not ported: the inactive-reference cases (draft-reference and retired-reference are item 2) and
// names_the_replacement_of_a_retired_policy.

const config: Config = { ...defaultConfig, referenceExtensions: ['ts', 'md', 'json'] };
const registry = sampleRegistry();

const references = (files: Record<string, string>): ReturnType<typeof findReferences> =>
  findReferences(memoryView(files), config);

describe('extensionOf', () => {
  it('is the lower-case text after the last dot of the file name', () => {
    expect(extensionOf('a/b.c/d.TS')).toBe('ts');
    expect(extensionOf('a.b/Makefile')).toBe('');
    expect(extensionOf('a.test.ts')).toBe('ts');
  });
});

describe('isExcludedPath', () => {
  it('knows the paths layout.md leaves out', () => {
    for (const path of [
      'docs/changes/archive/2026-01-01-x/proposal.md',
      'docs/policies/_template/policy.md',
      '.claude/skills/dh-run/SKILL.md',
      'tooling/doc-harness/config.json',
    ]) {
      expect(isExcludedPath(path), path).toBe(true);
    }
    expect(isExcludedPath('docs/changes/2026-01-01-x/proposal.md')).toBe(false);
    expect(isExcludedPath('src/tooling/doc-harness/a.ts')).toBe(false);
  });
});

describe('fileClassifier', () => {
  const classify = fileClassifier(config);

  it('scans_source_and_docs_but_not_excluded_paths_or_other_extensions', () => {
    expect(classify.isReference('src/greet.ts')).toBe(true);
    expect(classify.isReference('docs/operations/cost.md')).toBe(true);
    expect(classify.isReference('CLAUDE.md')).toBe(true);
    expect(classify.isReference('docs/changes/archive/x/proposal.md')).toBe(false);
    expect(classify.isReference('pnpm-lock.yaml')).toBe(false);
    expect(classify.isReference('Makefile')).toBe(false);
    expect(classify.isReference('docs/screenshots/a.png')).toBe(false);
  });

  it('never scans the registry, which is data (reference scanned any listed extension)', () => {
    expect(classify.isReference('docs/policies/registry.json')).toBe(false);
    expect(classify.isReference('docs/policies/other.json')).toBe(true);
  });

  it('classifies tests and code', () => {
    expect(classify.isTest('src/greet.test.ts')).toBe(true);
    expect(classify.isTest('test/a.ts')).toBe(true);
    expect(classify.isTest('src/greet.ts')).toBe(false);
    expect(classify.isTest('src/greet.test.py')).toBe(false);
    expect(classify.isCode('src/greet.ts')).toBe(true);
    expect(classify.isCode('src/greet.test.ts')).toBe(false);
    expect(classify.isCode('docs/x.json')).toBe(false);
    expect(classify.isCode('README.md')).toBe(false);
    expect(classify.isCode('data.json')).toBe(true);
    expect(classify.isCode('Makefile')).toBe(false);
  });

  it('uses the configured extensions and globs', () => {
    const custom = fileClassifier({
      ...config,
      referenceExtensions: ['go'],
      testGlobs: ['**/*_check.go'],
    });
    expect(custom.isReference('a.go')).toBe(true);
    expect(custom.isReference('a.ts')).toBe(false);
    expect(custom.isTest('x/a_check.go')).toBe(true);
    expect(custom.isTest('x/a.test.go')).toBe(false);
  });
});

describe('findReferences', () => {
  it('finds policy: references with their lines', () => {
    expect(
      references({ 'a.ts': '// ok policy:GREET-001\n\n// policy:GREET-009 and policy:greet-1' }),
    ).toEqual([
      { file: 'a.ts', line: 1, value: 'GREET-001' },
      { file: 'a.ts', line: 3, value: 'GREET-009' },
      { file: 'a.ts', line: 3, value: 'greet-1' },
    ]);
  });

  it('needs a word boundary before policy:', () => {
    expect(
      references({ 'a.ts': 'xpolicy:GREET-001 _policy:GREET-001 (policy:GREET-001)' }),
    ).toHaveLength(1);
  });

  it('ignores_code_spans_comments_and_fences_in_markdown_only', () => {
    const markdown = [
      '`policy:A-009`',
      '```',
      'policy:A-009',
      '```',
      '<!-- policy:A-009 -->',
      'policy:GREET-001',
    ].join('\n');
    expect(references({ 'docs/x.md': markdown }).map((r) => [r.line, r.value])).toEqual([
      [6, 'GREET-001'],
    ]);
    expect(references({ 'a.ts': '`policy:A-009`' })).toHaveLength(1);
  });

  it('finds_a_reference_between_code_spans_that_hold_comment_markers_(review_M1)', () => {
    expect(references({ 'docs/x.md': '`<!--` policy:BAD `-->`' })).toEqual([
      { file: 'docs/x.md', line: 1, value: 'BAD' },
    ]);
  });

  it('ignores_a_reference_in_a_fence_indented_under_a_list_item_(review_M6)', () => {
    const markdown = '- 예시\n  - 하위\n\n    ```\n    policy:FAKE-001\n    ```\n';
    expect(references({ 'docs/x.md': markdown })).toEqual([]);
  });

  it('skips the registry, excluded paths and other extensions', () => {
    expect(
      references({
        'docs/policies/registry.json': '"policy:GREET-001"',
        'docs/changes/archive/x/a.md': 'policy:GREET-001',
        'docs/policies/_template/p.md': 'policy:GREET-001',
        'a.txt': 'policy:GREET-001',
        'data.json': 'policy:GREET-001',
      }),
    ).toEqual([{ file: 'data.json', line: 1, value: 'GREET-001' }]);
  });

  it('finds the two references of the sample', () => {
    expect(
      findReferences(memoryView(sampleFiles), {
        ...defaultConfig,
        referenceExtensions: ['ts', 'md'],
      }).map((r) => [r.file, r.value]),
    ).toEqual([
      ['src/greet.test.ts', 'GREET-001'],
      ['src/greet.ts', 'GREET-001'],
    ]);
  });
});

describe('checkReferenceKeys', () => {
  const refs = (...values: string[]): ReturnType<typeof findReferences> =>
    values.map((value, index) => ({ file: 'a.ts', line: index + 1, value }));

  it('accepts_references_to_known_keys_of_any_status_and_retired_keys', () => {
    expect(checkReferenceKeys(refs('GREET-001', 'GREET-002', 'GREET-003'), registry)).toEqual([]);
  });

  it('flags_unknown_and_malformed_references_with_lines', () => {
    const problems = checkReferenceKeys(refs('GREET-001', 'GREET-009', 'quota-1'), registry);
    expect(problems.map(({ file, line, rule }) => [file, line, rule])).toEqual([
      ['a.ts', 2, 'unknown-reference'],
      ['a.ts', 3, 'malformed-reference'],
    ]);
    expect(problems[0]?.message).toBe('GREET-009 는 docs/policies/registry.json 에 없다');
    expect(problems[1]?.message).toBe('"policy:quota-1" 은 policy:GREET-001 같은 정책 키가 아니다');
  });

  it('judges_only_the_form_without_a_readable_registry', () => {
    expect(rulesOf(checkReferenceKeys(refs('GREET-009', 'x'), null))).toEqual([
      'malformed-reference',
    ]);
  });
});
