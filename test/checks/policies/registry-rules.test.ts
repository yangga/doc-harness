import { describe, expect, it } from 'vitest';

import { checkPolicies } from '../../../src/checks/policies/index.ts';
import { policyFiles } from '../../../src/checks/policies/paths.ts';
import { checkRegistry, describePolicies } from '../../../src/checks/policies/registry-rules.ts';
import type { PolicyEntry, Registry } from '../../../src/checks/registry.ts';
import { memoryView } from '../../../src/fs/memory.ts';
import { overlay } from '../../../src/fs/overlay.ts';
import { sampleFiles } from '../../../src/selftest/sample.ts';
import { rulesOf, sampleRegistry, sampleView } from '../../helpers/checks.ts';

// Ported from dongalpi tooling/check-policies (checkRegistry). The registry is the sample's.
// Not ported: checks_superseded_by (superseded-by-invalid is replaced by retires-invalid).
// Expectations that changed carry the reason in the test name.

const registry = sampleRegistry();
const [first, second] = registry.policies;
if (first === undefined || second === undefined) throw new Error('the sample has two policies');
const GREET1_FILES = policyFiles(first.path);
const GREET2_FILES = [
  second.path,
  'docs/draft-policies/greeting/questions/greeting-ending.md',
  'docs/draft-policies/greeting/decisions/greeting-ending.md',
];

function run(change: Partial<Registry>, files = sampleView): ReturnType<typeof checkRegistry> {
  const changed: Registry = { ...registry, ...change };
  return checkRegistry(changed, describePolicies(changed), files);
}

const withPolicies = (...policies: PolicyEntry[]): Partial<Registry> => ({ policies });

function withoutFiles(...paths: string[]): ReturnType<typeof overlay> {
  const view = overlay(memoryView(sampleFiles));
  for (const path of paths) view.remove(path);
  return view;
}

describe('checkRegistry', () => {
  it('accepts_a_consistent_registry', () => {
    expect(run({})).toEqual([]);
  });

  it('accepts_an_empty_registry', () => {
    const files = withoutFiles(...GREET1_FILES, ...GREET2_FILES);
    expect(run({ domains: [], policies: [], retired: [] }, files)).toEqual([]);
  });

  it('flags_bad_domain_codes_and_names', () => {
    const domain = { code: 'quota', line: 3, name: 'x', folder: 'quota' };
    expect(rulesOf(run({ domains: [...registry.domains, domain] }))).toEqual(['domain-format']);
    expect(
      rulesOf(run({ domains: [...registry.domains, { ...domain, code: 'QUOTA', name: ' ' }] })),
    ).toEqual(['domain-format']);
    expect(rulesOf(run({ domains: [...registry.domains, { ...domain, code: 'TBD' }] }))).toEqual([
      'domain-format',
    ]);
  });

  it('flags_a_bad_domain_once_and_does_not_call_its_policies_unknown-domain', () => {
    const [domain] = registry.domains;
    if (domain === undefined) throw new Error('the sample has a domain');
    expect(rulesOf(run({ domains: [{ ...domain, name: '' }] }))).toEqual(['domain-format']);
  });

  it('flags_bad_keys_and_unknown_domains', () => {
    const problems = run(withPolicies({ ...first, key: 'GREET-1' }, second));
    expect(rulesOf(problems)).toEqual(['key-format']);
    expect(rulesOf(run(withPolicies({ ...first, key: 'INGEST-001' }, second)))).toEqual([
      'unknown-domain',
    ]);
  });

  it('requires_a_readable_file_name_instead_of_the_key', () => {
    for (const path of [
      'docs/policies/GREET-001.md',
      'docs/policies/daily-limit.md',
      'docs/policies/greeting/greet-001.md',
      'docs/policies/greeting/Daily_Limit.md',
      'docs/policies/Greeting/daily-limit.md',
      'docs/policies/_greeting/daily-limit.md',
      'docs/policies/questions/daily-limit.md',
      'docs/policies/greeting/questions/daily-limit.md',
      'docs/policies/a/b/daily-limit.md',
      'docs/daily-limit.md',
      'docs/policies/greeting/daily-limit.txt',
      'docs/draft-policies/decisions/daily-limit.md',
      'docs/draft-policies/greeting/greet-002.md',
    ]) {
      const problems = run(withPolicies({ ...first, path }, second));
      expect(
        problems.filter((problem) => problem.rule === 'path-format'),
        path,
      ).toHaveLength(1);
      expect(
        problems.filter((problem) => problem.rule === 'missing-file'),
        path,
      ).toEqual([]);
    }
  });

  it('flags_duplicate_keys_and_paths', () => {
    expect(rulesOf(run(withPolicies(first, second, first)))).toEqual([
      'duplicate-key',
      'duplicate-path',
    ]);
    expect(rulesOf(run(withPolicies(first, { ...second, path: first.path })))).toEqual([
      'duplicate-path',
      'unregistered-file',
      'unregistered-file',
      'unregistered-file',
    ]);
  });

  it('finds_a_duplicate_path_even_when_the_path_is_malformed_(reference_skipped_it)', () => {
    const path = 'docs/policies/greeting/greet-001.md';
    const problems = run(withPolicies({ ...first, path }, { ...second, path }));
    expect(rulesOf(problems.filter((problem) => problem.file.endsWith('registry.json')))).toEqual([
      'path-format',
      'path-format',
      'duplicate-path',
    ]);
  });

  it('takes_the_folder_from_the_domain_declaration_(reference_derived_it_from_the_first_policy)', () => {
    const elsewhere = { ...second, path: 'docs/draft-policies/hello/greeting-ending.md' };
    const problems = run(withPolicies(first, elsewhere));
    expect(
      problems
        .filter((problem) => problem.rule === 'domain-folder')
        .map((problem) => problem.message),
    ).toEqual(['GREET-002 는 greeting/ 안에 있어야 한다']);
  });

  it('flags_a_folder_that_two_domains_declare_at_the_later_domain', () => {
    const [domain] = registry.domains;
    if (domain === undefined) throw new Error('the sample has a domain');
    const problems = run({ domains: [domain, { ...domain, code: 'HELLO', line: 4 }] });
    expect(problems).toEqual([
      {
        file: 'docs/policies/registry.json',
        line: 4,
        rule: 'domain-folder',
        message: 'greeting/ 는 이미 GREET 정책의 폴더다. 다른 영역은 자기 폴더를 쓴다',
      },
    ]);
  });

  it('requires_the_body_open_questions_and_decisions_files', () => {
    const problems = run({}, withoutFiles(...GREET2_FILES));
    expect(rulesOf(problems)).toEqual(['missing-file', 'missing-file', 'missing-file']);
    expect(problems.map((problem) => problem.message)).toEqual(
      GREET2_FILES.map((file) => `${file} 가 없다`),
    );
  });

  it('flags_unregistered_bodies_and_companions', () => {
    for (const extra of [
      'docs/draft-policies/greeting/other-limit.md',
      'docs/draft-policies/greeting/questions/other-limit.md',
      'docs/policies/greeting/decisions/other-limit.md',
      'docs/policies/stray.md',
      'docs/policies/greeting/archive/old.md',
    ]) {
      const view = overlay(memoryView(sampleFiles));
      view.write(extra, '# x\n');
      expect(run({}, view).map(({ file, rule }) => [file, rule])).toEqual([
        [extra, 'unregistered-file'],
      ]);
    }
  });

  it('does_not_expect_the_files_of_a_policy_whose_path_is_malformed', () => {
    const problems = run(
      withPolicies(first, { ...second, path: 'docs/draft-policies/greeting/greet-002.md' }),
    );
    expect(problems.filter((problem) => problem.rule === 'unregistered-file')).toHaveLength(3);
  });

  it('flags_the_keys_of_retired_entries_with_the_line_of_the_entry', () => {
    const [gone] = registry.retired;
    if (gone === undefined) throw new Error('the sample has a retired policy');
    const problems = run({
      retired: [
        { ...gone, key: 'x', supersededBy: 'GREET-3' },
        { ...gone, supersededBy: 'GREET-001' },
      ],
    });
    expect(problems.map(({ line, rule }) => [line, rule])).toEqual([
      [10, 'key-format'],
      [10, 'key-format'],
    ]);
  });

  it('reports_the_line_of_the_entry_in_the_registry_text', () => {
    const problems = run(withPolicies(first, { ...second, path: 'docs/policies/GREET-002.md' }));
    expect(problems.find((problem) => problem.rule === 'path-format')?.line).toBe(7);
  });
});

describe('describePolicies', () => {
  it('records the usable domain, the path parts and the earlier entry with the same path', () => {
    const infos = describePolicies({
      ...registry,
      policies: [first, { ...second, path: first.path }, { ...second, key: 'x' }],
    });
    expect(
      infos.map((info) => [
        info.keyOk,
        info.domain?.code,
        info.parts?.folder,
        info.duplicateOf?.key,
      ]),
    ).toEqual([
      [true, 'GREET', 'greeting', undefined],
      [true, 'GREET', 'greeting', 'GREET-001'],
      [false, undefined, 'greeting', undefined],
    ]);
  });
});

describe('checkPolicies', () => {
  it('skips_the_content_rules_of_an_entry_with_a_bad_key_or_path_or_a_repeated_path', () => {
    const view = overlay(memoryView(sampleFiles));
    view.write(second.path, '');
    expect(rulesOf(checkPolicies(registry, view)).length).toBeGreaterThan(0);
    for (const bad of [
      { ...second, key: 'GREET-2' },
      { ...second, path: 'docs/draft-policies/greeting/greet-002.md' },
    ]) {
      const problems = checkPolicies({ ...registry, policies: [first, bad] }, view);
      expect(
        problems.filter(
          (problem) => problem.file === second.path && problem.rule !== 'unregistered-file',
        ),
      ).toEqual([]);
    }
    const repeated = checkPolicies(
      { ...registry, policies: [first, { ...second, path: first.path }] },
      view,
    );
    expect(repeated.filter((problem) => problem.file === first.path)).toEqual([]);
  });
});
