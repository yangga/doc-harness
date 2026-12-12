import { describe, expect, it } from 'vitest';

import {
  companionPath,
  fileNameOf,
  isPolicyFile,
  partsOfPath,
  policyFiles,
} from '../../../src/checks/policies/paths.ts';

// Ported from dongalpi tooling/check-policies (companion paths, isPolicyFile).

describe('partsOfPath', () => {
  it('reads the root, folder and name of both policy roots', () => {
    expect(partsOfPath('docs/policies/greeting/greeting-format.md')).toEqual({
      root: 'docs/policies',
      folder: 'greeting',
      name: 'greeting-format',
    });
    expect(partsOfPath('docs/draft-policies/greeting/x.md')?.root).toBe('docs/draft-policies');
  });

  it.each([
    'docs/policies/greet-001.md',
    'docs/other/greeting/x.md',
    'docs/policies/greeting/greet-001.md',
    'docs/policies/greeting/X.md',
    'docs/policies/questions/x.md',
    'docs/policies/decisions/x.md',
    'docs/policies/greeting/questions/x.md',
    'docs/policies/greeting/x.txt',
  ])('rejects %s', (path) => {
    expect(partsOfPath(path)).toBeUndefined();
  });
});

describe('companion paths', () => {
  it('keeps_the_body_file_name_in_separate_directories', () => {
    const body = 'docs/policies/greeting/greeting-format.md';
    expect(companionPath(body, 'questions')).toBe(
      'docs/policies/greeting/questions/greeting-format.md',
    );
    expect(companionPath(body, 'decisions')).toBe(
      'docs/policies/greeting/decisions/greeting-format.md',
    );
    expect(policyFiles(body)).toEqual([
      body,
      'docs/policies/greeting/questions/greeting-format.md',
      'docs/policies/greeting/decisions/greeting-format.md',
    ]);
    expect(fileNameOf(body)).toBe('greeting-format.md');
  });
});

describe('isPolicyFile', () => {
  it('selects_bodies_open_questions_and_decisions_in_both_roots', () => {
    expect(isPolicyFile('docs/policies/greeting/greeting-format.md')).toBe(true);
    expect(isPolicyFile('docs/policies/greeting/questions/greeting-format.md')).toBe(true);
    expect(isPolicyFile('docs/draft-policies/greeting/decisions/greeting-ending.md')).toBe(true);
  });

  it('skips_readme_templates_and_other_files', () => {
    expect(isPolicyFile('docs/policies/README.md')).toBe(false);
    expect(isPolicyFile('docs/draft-policies/README.md')).toBe(false);
    expect(isPolicyFile('docs/policies/_template/policy.md')).toBe(false);
    expect(isPolicyFile('docs/policies/_template/questions/policy.md')).toBe(false);
    expect(isPolicyFile('docs/policies/registry.json')).toBe(false);
    expect(isPolicyFile('docs/glossary/greeting.md')).toBe(false);
    expect(isPolicyFile('docs/policiesx/a.md')).toBe(false);
  });

  it('selects_every_other_markdown_file_so_misplaced_ones_are_reported', () => {
    expect(isPolicyFile('docs/policies/stray.md')).toBe(true);
    expect(isPolicyFile('docs/policies/greeting/questions/sub/a.md')).toBe(true);
    expect(isPolicyFile('docs/policies/questions/a.md')).toBe(true);
  });
});
