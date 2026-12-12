import { describe, expect, it } from 'vitest';

import { memoryView } from '../../src/fs/memory.ts';
import type { Overlay } from '../../src/fs/overlay.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { CONFIG, REGISTRY, appendText, replaceText } from '../../src/selftest/edit.ts';
import { checkSample, ruleFiles } from '../helpers/checks.ts';

describe('runChecks', () => {
  it('finds no problem in the sample project', () => {
    expect(checkSample()).toEqual([]);
  });

  it('reports an unreadable registry once and runs no registry rule', () => {
    const problems = checkSample({
      edit: (project) => {
        project.write(REGISTRY, '[');
        project.write('docs/glossary/stray.md', '# x\n');
        project.write('docs/draft-policies/greeting/stray.md', '# x\n');
        project.write('src/other.ts', '// policy:GREET-009\n');
      },
    });
    expect(ruleFiles(problems)).toEqual([`registry-invalid@${REGISTRY}`]);
  });

  it('still finds a malformed reference when the registry is unreadable', () => {
    const problems = checkSample({
      edit: (project) => {
        project.remove(REGISTRY);
        project.write('src/other.ts', '// policy:x\n');
      },
    });
    expect(ruleFiles(problems)).toEqual([
      'malformed-reference@src/other.ts',
      `registry-invalid@${REGISTRY}`,
    ]);
  });

  it('skips the reference rules, and only them, when config.json is unusable', () => {
    const problems = checkSample({
      edit: (project) => {
        project.write(CONFIG, '{}x');
        project.write('src/other.ts', '// policy:x policy:GREET-009\n');
        project.write('docs/draft-policies/greeting/stray.md', '# x\n');
      },
    });
    expect(ruleFiles(problems)).toEqual([
      `config-invalid@${CONFIG}`,
      'unregistered-file@docs/draft-policies/greeting/stray.md',
    ]);
  });

  it('skips stale-code, and only it, when config.json is unusable', () => {
    const problems = checkSample({
      edit: (project) => {
        project.write(CONFIG, '{}x');
        replaceText(project, 'docs/glossary/greeting.md', '`greet`', '`farewell`');
        project.write('docs/notes.md', '인삿말\n');
      },
    });
    expect(ruleFiles(problems)).toEqual(['avoided-word@docs/notes.md', `config-invalid@${CONFIG}`]);
  });

  it('treats a retired key as a known key: only retired-reference reports it', () => {
    const problems = checkSample({
      edit: (project) => {
        project.write('src/other.ts', '// policy:GREET-003\n');
      },
    });
    expect(ruleFiles(problems)).toEqual(['retired-reference@src/other.ts']);
  });

  it('runs the change folder rules without a registry or a config', () => {
    const problems = checkSample({
      gate: true,
      edit: (project) => {
        project.remove(REGISTRY);
        project.write(CONFIG, '{');
      },
    });
    expect(ruleFiles(problems)).toEqual([
      `config-invalid@${CONFIG}`,
      'open-change-on-merge@docs/changes/2026-12-05-add-ending/change.json',
      `registry-invalid@${REGISTRY}`,
    ]);
  });
});

describe('policy-body-ambiguous (review R4-N2)', () => {
  const BODY = 'docs/draft-policies/greeting/greeting-ending.md';
  const ambiguous = (edit: (project: Overlay) => void): string[] =>
    checkSample({ edit })
      .filter((problem) => problem.rule === 'policy-body-ambiguous')
      .map((problem) => `${problem.file}:${String(problem.line)}`);
  const addHtml = (project: Overlay): void => {
    appendText(project, BODY, '\n<div>\n');
  };

  it('reports each line outside the subset of a 승인 body', () => {
    const problems = checkSample({ edit: addHtml });
    const line = memoryView(sampleFiles).read(BODY).split('\n').length + 1;
    expect(ruleFiles(problems)).toEqual([`policy-body-ambiguous@${BODY}`]);
    expect(ambiguous(addHtml)).toEqual([`${BODY}:${String(line)}`]);
  });

  it('skips a 초안 body and one whose path fails path-format', () => {
    expect(
      ambiguous((project) => {
        addHtml(project);
        replaceText(
          project,
          REGISTRY,
          '"status": "승인", "path": "docs/draft',
          '"status": "초안", "path": "docs/draft',
        );
      }),
    ).toEqual([]);
    expect(
      ambiguous((project) => {
        addHtml(project);
        replaceText(project, REGISTRY, 'greeting/greeting-ending.md', 'greeting/GreetingEnding.md');
      }),
    ).toEqual([]);
  });
});
