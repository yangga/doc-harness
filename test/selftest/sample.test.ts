import { describe, expect, it } from 'vitest';

import { embeddedFiles } from '../../src/embedded/files.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';

describe('sampleFiles', () => {
  it('is the embedded selftest/project tree without its prefix', () => {
    const embedded = Object.keys(embeddedFiles).filter((path) =>
      path.startsWith('selftest/project/'),
    );
    expect(embedded.length).toBeGreaterThan(0);
    expect(Object.keys(sampleFiles).sort()).toEqual(
      embedded.map((path) => path.slice('selftest/project/'.length)).sort(),
    );
    expect(sampleFiles['docs/policies/registry.json']).toBe(
      embeddedFiles['selftest/project/docs/policies/registry.json'],
    );
  });

  it('holds the project the brief describes', () => {
    expect(Object.keys(sampleFiles).sort()).toEqual([
      '.agents/skills/dh-check/SKILL.md',
      'docs/changes/2026-12-05-add-ending/change.json',
      'docs/changes/2026-12-05-add-ending/decisions.md',
      'docs/changes/2026-12-05-add-ending/proposal.md',
      'docs/changes/2026-12-05-add-ending/tasks.md',
      'docs/changes/archive/2026-11-10-add-format/change.json',
      'docs/changes/archive/2026-11-10-add-format/decisions.md',
      'docs/changes/archive/2026-11-10-add-format/proposal.md',
      'docs/changes/archive/2026-11-10-add-format/tasks.md',
      'docs/draft-policies/greeting/decisions/greeting-ending.md',
      'docs/draft-policies/greeting/greeting-ending.md',
      'docs/draft-policies/greeting/questions/greeting-ending.md',
      'docs/glossary/greeting.md',
      'docs/policies/greeting/decisions/greeting-format.md',
      'docs/policies/greeting/greeting-format.md',
      'docs/policies/greeting/questions/greeting-format.md',
      'docs/policies/registry.json',
      'src/greet.test.ts',
      'src/greet.ts',
      'tooling/doc-harness/config.json',
    ]);
  });
});
