import { describe, expect, it } from 'vitest';

import { memoryView } from '../../src/fs/memory.ts';
import { overlay, type Overlay } from '../../src/fs/overlay.ts';
import { checkRules } from '../../src/rules/ids.ts';
import { selftestCases, type SelftestCase } from '../../src/selftest/cases.ts';
import { CONFIG, REGISTRY, editConfig } from '../../src/selftest/edit.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { formatSelftest, runBundleLayer, runProjectLayer } from '../../src/selftest/run.ts';

function project(edit?: (files: Overlay) => void): ReturnType<typeof overlay> {
  const files = overlay(memoryView(sampleFiles));
  edit?.(files);
  return files;
}

const probe = 'unknown-reference@__dh_selftest__/probe.ts';

describe('bundle layer', () => {
  it('passes every case and covers every rule', () => {
    const lines = runBundleLayer();
    expect(lines.filter((entry) => !entry.pass)).toEqual([]);
    expect(lines).toHaveLength(selftestCases.length + checkRules.length);
    expect(lines.find((entry) => entry.pass && entry.expected === '-')?.name).toBeDefined();
  });

  it('gives a wrong expectation a FAIL line in the rule@file notation', () => {
    const wrong: SelftestCase = {
      name: 'wrong',
      edit: (files) => {
        files.remove('docs/glossary/greeting.md');
      },
      expected: [
        { rule: 'b-rule', file: 'b.md' },
        { rule: 'a-rule', file: 'a.md' },
      ],
    };
    const [line] = runBundleLayer([wrong]);
    expect(line).toMatchObject({ pass: false, name: 'wrong' });
    expect(line?.expected).toBe('a-rule@a.md,b-rule@b.md');
    expect(line?.actual).toMatch(/^[a-z-]+@\S+(,[a-z-]+@\S+)*$/);
  });

  it('fails the coverage of every rule that no case expects', () => {
    const baseline: SelftestCase = { name: 'baseline', expected: [] };
    const lines = runBundleLayer([baseline]);
    expect(lines[0]).toEqual({ pass: true, name: 'baseline', expected: '-', actual: '-' });
    const coverage = lines.slice(1);
    expect(coverage).toHaveLength(checkRules.length);
    expect(coverage.every((entry) => !entry.pass && entry.actual === '-')).toBe(true);
    expect(coverage[0]).toEqual({
      pass: false,
      name: `coverage:${checkRules[0].id}`,
      expected: checkRules[0].id,
      actual: '-',
    });
  });
});

describe('formatSelftest', () => {
  it('prints one line per result and the totals', () => {
    expect(
      formatSelftest([
        { pass: true, name: 'a', expected: '-', actual: '-' },
        { pass: false, name: 'b', expected: 'x@y', actual: '-' },
      ]),
    ).toBe(
      'PASS a expected=- actual=-\nFAIL b expected=x@y actual=-\nselftest: 1 passed, 1 failed\n',
    );
  });
});

describe('project layer', () => {
  it('passes the three probes on the sample project', () => {
    const lines = runProjectLayer(project());
    expect(lines.map((entry) => entry.name)).toEqual([
      'project:unknown-reference',
      'project:draft-reference',
      'project:retired-key-reused',
    ]);
    expect(lines.filter((entry) => !entry.pass)).toEqual([]);
    expect(lines[0]).toMatchObject({ expected: probe, actual: probe });
  });

  it('works on a project without domains and keys, with another extension', () => {
    const files = project((p) => {
      p.write(REGISTRY, '{ "domains": {}, "policies": [], "retired": [] }\n');
      editConfig(p, '"ts"', '"sh"');
    });
    expect(runProjectLayer(files).map((entry) => entry.pass)).toEqual([true, true, true]);
    expect(runProjectLayer(files)[0]?.expected).toBe('unknown-reference@__dh_selftest__/probe.sh');
  });

  it('picks synthetic keys that collide with none of the project', () => {
    const files = project((p) => {
      const text = p.read(REGISTRY);
      p.write(
        REGISTRY,
        text.replace(
          '"policies": [',
          '"policies": [ { "key": "SELFTEST-001", "title": "t", "status": "초안", "path": "docs/draft-policies/greeting/x.md" },',
        ),
      );
    });
    expect(runProjectLayer(files).filter((entry) => !entry.pass)).toEqual([]);
  });

  it('fails the setup when the config is unreadable', () => {
    const lines = runProjectLayer(
      project((p) => {
        p.remove(CONFIG);
      }),
    );
    expect(lines).toEqual([
      { pass: false, name: 'project:setup', expected: '-', actual: `config-invalid@${CONFIG}` },
    ]);
  });

  it('fails the setup when referenceExtensions has no non-md value', () => {
    const lines = runProjectLayer(
      project((p) => {
        editConfig(p, '"ts"', '"md"');
      }),
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ pass: false, name: 'project:setup' });
    expect(lines[0]?.actual).toContain('config-invalid@');
  });

  it('fails the setup when the registry is unreadable', () => {
    const lines = runProjectLayer(
      project((p) => {
        p.write(REGISTRY, '{');
      }),
    );
    expect(lines).toEqual([
      { pass: false, name: 'project:setup', expected: '-', actual: `registry-invalid@${REGISTRY}` },
    ]);
  });
});
