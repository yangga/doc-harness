import { describe, expect, it } from 'vitest';

import { CONFIG_PATH, defaultConfig, loadConfig } from '../../src/checks/config.ts';
import { runChecks } from '../../src/checks/index.ts';
import {
  AGENTS_REQUIRED_MAP_LINKS,
  AGENTS_REQUIRED_SECTIONS,
  GITIGNORE_END_MARKER,
  GITIGNORE_START_MARKER,
  TS_PNPM_CHECKS,
  TS_PNPM_PROTECTED_PATHS,
  gitignoreBlock,
  harnessOwnedFiles,
  projectTemplateFiles,
  stackConfig,
  stackTemplateFiles,
} from '../../src/commands/harness-files.ts';
import { serializeRegistry } from '../../src/commands/serialize.ts';
import { embeddedFiles } from '../../src/embedded/files.ts';
import { memoryView } from '../../src/fs/memory.ts';

const skillNames = [
  'dh-change',
  'dh-check',
  'dh-close',
  'dh-decide',
  'dh-implement',
  'dh-run',
  'dh-sync-docs',
];

const projectTemplatePaths = [
  'templates/project/.gitattributes',
  'templates/project/.github/workflows/check.yml',
  'templates/project/.gitignore',
  'templates/project/AGENTS.md',
  'templates/project/docs/README.md',
  'templates/project/docs/changes/.gitkeep',
  'templates/project/docs/draft-policies/.gitkeep',
  'templates/project/docs/engineering/harness.md',
  'templates/project/docs/engineering/workflow.md',
  'templates/project/docs/glossary/README.md',
  'templates/project/docs/policies/README.md',
  'templates/project/docs/policies/registry.json',
  'templates/project/lefthook.yml',
];

const templatePaths = [
  'templates/change/change.json',
  'templates/change/decisions.md',
  'templates/change/proposal.md',
  'templates/change/tasks.md',
  'templates/glossary/glossary.md',
  'templates/policy/decisions/policy.md',
  'templates/policy/policy.md',
  'templates/policy/questions/policy.md',
  ...projectTemplatePaths,
].sort();

const tsPnpmStackPaths = [
  'stacks/ts-pnpm/.dependency-cruiser.cjs',
  'stacks/ts-pnpm/.github/workflows/check.yml',
  'stacks/ts-pnpm/.prettierignore',
  'stacks/ts-pnpm/.prettierrc.json',
  'stacks/ts-pnpm/eslint.config.ts',
  'stacks/ts-pnpm/knip.json',
  'stacks/ts-pnpm/package.json',
  'stacks/ts-pnpm/src/example.test.ts',
  'stacks/ts-pnpm/src/example.ts',
  'stacks/ts-pnpm/tsconfig.json',
  'stacks/ts-pnpm/vitest.config.ts',
];

const paths = Object.keys(embeddedFiles);

describe('embedded skills and templates', () => {
  it('embeds exactly the seven skills', () => {
    expect(paths.filter((path) => path.startsWith('skills/')).sort()).toEqual(
      skillNames.map((name) => `skills/${name}/SKILL.md`),
    );
  });

  it('embeds all 21 templates including the 13 project templates', () => {
    expect(paths.filter((path) => path.startsWith('templates/')).sort()).toEqual(templatePaths);
  });

  it.each(skillNames)(
    '%s has LF endings, single trailing newline, matching name, a description of 1-1024 codepoints and a non-empty body',
    (name) => {
      const text = embeddedFiles[`skills/${name}/SKILL.md`] ?? '';
      expect(text.includes('\r'), `${name} must use LF line endings`).toBe(false);
      expect(text.endsWith('\n'), `${name} must end with a newline`).toBe(true);
      expect(text.endsWith('\n\n'), `${name} must not have extra trailing newlines`).toBe(false);
      const match = /^---\nname: (.+)\ndescription: (.+)\n---\n\n([\s\S]+)\n$/.exec(text);
      expect(match).not.toBeNull();
      expect(match?.[1]).toBe(name);
      const descLen = Array.from(match?.[2] ?? '').length;
      expect(descLen).toBeGreaterThanOrEqual(1);
      expect(descLen).toBeLessThanOrEqual(1024);
      expect(match?.[3]?.trim().length).toBeGreaterThan(0);
    },
  );
});

describe('project templates', () => {
  it('contains no template variables or forbidden project/agent terms', () => {
    const forbidden = ['{{', '}}', 'dongalpi', 'pnpm', 'AskUserQuestion'];
    for (const path of projectTemplatePaths) {
      const content = embeddedFiles[path] ?? '';
      expect(content.includes('\r'), `${path} must use LF line endings`).toBe(false);
      if (path.endsWith('.gitkeep')) {
        expect(content, `${path} must be empty`).toBe('');
      } else {
        expect(content.endsWith('\n'), `${path} must end with a single newline`).toBe(true);
        expect(content.endsWith('\n\n'), `${path} must not have extra trailing newlines`).toBe(
          false,
        );
      }
      for (const word of forbidden) {
        expect(content.includes(word), `${path} must not contain "${word}"`).toBe(false);
      }
    }
  });

  it('keeps AGENTS.md within 32 KiB with required sections, map links and ask phrase', () => {
    const agents = embeddedFiles['templates/project/AGENTS.md'] ?? '';
    expect(Buffer.byteLength(agents, 'utf8')).toBeLessThanOrEqual(32768);
    for (const section of AGENTS_REQUIRED_SECTIONS) {
      expect(agents).toContain(`## ${section}`);
    }
    for (const link of AGENTS_REQUIRED_MAP_LINKS) {
      expect(agents).toContain(`(${link})`);
    }
    expect(agents).toContain('진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다');
  });

  it('documents all five known limitations in harness.md', () => {
    const harness = embeddedFiles['templates/project/docs/engineering/harness.md'] ?? '';
    expect(harness).toContain('작업 트리');
    expect(harness).toContain('셸');
    expect(harness).toContain('의도적 변조');
    expect(harness).toContain('기준 브랜치');
    expect(harness).toContain('decider-is-agent');
  });

  it('matches serialized empty registry byte-for-byte', () => {
    expect(embeddedFiles['templates/project/docs/policies/registry.json']).toBe(
      serializeRegistry({ domains: [], policies: [], retired: [] }),
    );
  });

  it('maps harnessOwnedFiles, projectTemplateFiles and gitignoreBlock', () => {
    const owned = harnessOwnedFiles();
    const expectedOwned = [
      ...skillNames.map((name) => `.agents/skills/${name}/SKILL.md`),
      'docs/policies/_template/decisions/policy.md',
      'docs/policies/_template/policy.md',
      'docs/policies/_template/questions/policy.md',
    ].sort();
    expect(Object.keys(owned)).toEqual(expectedOwned);

    const project = projectTemplateFiles();
    expect(Object.keys(project)).toEqual(
      projectTemplatePaths
        .filter((path) => path !== 'templates/project/.gitignore')
        .map((path) => path.slice('templates/project/'.length))
        .sort(),
    );

    const block = gitignoreBlock();
    expect(block).toBe(
      `${GITIGNORE_START_MARKER}\n.claude/settings.local.json\n${GITIGNORE_END_MARKER}\n`,
    );
  });

  it('passes all core checks with zero problems on the initial template set', () => {
    const files = memoryView({
      ...projectTemplateFiles(),
      ...harnessOwnedFiles(),
      [CONFIG_PATH]: `${JSON.stringify(defaultConfig, null, 2)}\n`,
    });
    const config = loadConfig(files);
    expect(config.problems).toEqual([]);
    expect(runChecks({ files, baseRegistry: { kind: 'none' }, gate: false, config })).toEqual([]);
  });
});

describe('ts-pnpm stack templates', () => {
  it('embeds all 11 ts-pnpm stack files with LF, single trailing newline, and no template variables', () => {
    expect(paths.filter((path) => path.startsWith('stacks/')).sort()).toEqual(tsPnpmStackPaths);

    for (const path of tsPnpmStackPaths) {
      const content = embeddedFiles[path] ?? '';
      expect(content.includes('\r'), `${path} must use LF line endings`).toBe(false);
      expect(content.endsWith('\n'), `${path} must end with a single newline`).toBe(true);
      expect(content.endsWith('\n\n'), `${path} must not have extra trailing newlines`).toBe(false);
      expect(content.includes('{{'), `${path} must not contain "{{"`).toBe(false);
      expect(content.includes('}}'), `${path} must not contain "}}"`).toBe(false);
    }
  });

  it('locks core safety guardrails across ts-pnpm stack templates', () => {
    const parseJsonRecord = (raw: string | undefined): Record<string, unknown> => {
      const parsed: unknown = JSON.parse(raw ?? '{}');
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('Expected JSON object');
      }
      return Object.fromEntries(Object.entries(parsed));
    };

    const tsconfig = parseJsonRecord(embeddedFiles['stacks/ts-pnpm/tsconfig.json']);
    expect(tsconfig.compilerOptions).toMatchObject({
      strict: true,
      noUncheckedIndexedAccess: true,
      noImplicitOverride: true,
      noFallthroughCasesInSwitch: true,
      verbatimModuleSyntax: true,
      erasableSyntaxOnly: true,
      noEmit: true,
    });

    const pkg = parseJsonRecord(embeddedFiles['stacks/ts-pnpm/package.json']);
    expect(pkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
    expect(pkg.scripts).toMatchObject({
      typecheck: 'tsc --noEmit',
      lint: 'eslint --max-warnings 0 .',
      format: 'prettier --write .',
      'format:check': 'prettier --check .',
      deps: 'depcruise src --config .dependency-cruiser.cjs',
      knip: 'knip',
      'type-coverage': 'type-coverage --strict --at-least 100 -p tsconfig.json',
      test: 'vitest run --coverage',
      glossary: 'node tooling/doc-harness/dh.mjs stack ts-pnpm glossary',
      'stack:selftest': 'node tooling/doc-harness/dh.mjs stack ts-pnpm selftest',
    });

    const eslintConfig = embeddedFiles['stacks/ts-pnpm/eslint.config.ts'] ?? '';
    expect(eslintConfig).toContain('configs.strictTypeChecked');
    expect(eslintConfig).toContain('configs.stylisticTypeChecked');
    expect(eslintConfig).toContain("'tooling/doc-harness'");
    expect(eslintConfig).toContain("'@typescript-eslint/no-explicit-any': 'error'");
    expect(eslintConfig).toContain(
      "'@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }]",
    );
    expect(eslintConfig).toContain("'@typescript-eslint/no-non-null-assertion': 'error'");
    expect(eslintConfig).toContain("'@typescript-eslint/ban-ts-comment':");
    expect(eslintConfig).toContain("'ts-ignore': true");
    expect(eslintConfig).toContain("'ts-nocheck': true");
    expect(eslintConfig).toContain("'@typescript-eslint/strict-boolean-expressions': 'error'");
    expect(eslintConfig).toContain("'@typescript-eslint/explicit-module-boundary-types': 'error'");
    expect(eslintConfig).toContain("'no-console': 'error'");

    const vitestConfig = embeddedFiles['stacks/ts-pnpm/vitest.config.ts'] ?? '';
    expect(vitestConfig).toContain('branches: 90');
    expect(vitestConfig).toContain('functions: 90');
    expect(vitestConfig).toContain('lines: 90');
    expect(vitestConfig).toContain('statements: 90');

    const knipConfig = parseJsonRecord(embeddedFiles['stacks/ts-pnpm/knip.json']);
    expect(knipConfig.entry).toEqual(['*.config.ts']);
    expect(knipConfig.project).toEqual(['src/**/*.{ts,tsx,mts,cts}']);
    expect(knipConfig.ignore).toEqual(['tooling/doc-harness/**']);

    const prettierIgnoreLines = (embeddedFiles['stacks/ts-pnpm/.prettierignore'] ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');
    for (const required of [
      '/docs/policies',
      '/docs/draft-policies',
      '/docs/changes',
      '*.md',
      '/tooling/doc-harness',
      '/.agents/skills',
      '/.claude',
      '/.codex',
      '/.gemini',
    ]) {
      expect(prettierIgnoreLines, `.prettierignore must exclude ${required}`).toContain(required);
    }

    const ciWorkflow = embeddedFiles['stacks/ts-pnpm/.github/workflows/check.yml'] ?? '';
    const checkJobStart = ciWorkflow.indexOf('  check:');
    const gateJobStart = ciWorkflow.indexOf('  gate:');
    expect(checkJobStart).toBeGreaterThan(-1);
    expect(gateJobStart).toBeGreaterThan(checkJobStart);
    const checkJob = ciWorkflow.slice(checkJobStart, gateJobStart);
    const gateJob = ciWorkflow.slice(gateJobStart);
    for (const job of [checkJob, gateJob]) {
      expect(job).toContain('uses: pnpm/action-setup@v4');
      expect(job).toContain('uses: actions/setup-node@v4');
      expect(job).toContain('cache: pnpm');
      expect(job).toContain('run: pnpm install --frozen-lockfile');
    }
    expect(checkJob).toContain('run: node tooling/doc-harness/dh.mjs check\n');
    expect(gateJob).toContain('run: node tooling/doc-harness/dh.mjs check --fast --gate merge\n');
  });

  it('maps stackTemplateFiles, stackConfig, and gitignoreBlock for none and ts-pnpm', () => {
    expect(stackTemplateFiles('none')).toEqual({});

    const tsFiles = stackTemplateFiles('ts-pnpm');
    const expectedKeys = tsPnpmStackPaths
      .map((path) => path.slice('stacks/ts-pnpm/'.length))
      .sort();
    expect(Object.keys(tsFiles)).toEqual(expectedKeys);
    for (const relPath of expectedKeys) {
      expect(tsFiles[relPath]).toBe(embeddedFiles[`stacks/ts-pnpm/${relPath}`]);
    }

    expect(stackConfig('none')).toEqual(defaultConfig);
    expect(stackConfig('ts-pnpm')).toEqual({
      ...defaultConfig,
      protectedPaths: [...TS_PNPM_PROTECTED_PATHS],
      checks: [...TS_PNPM_CHECKS],
    });

    expect(gitignoreBlock('none')).toBe(gitignoreBlock());
    expect(gitignoreBlock('ts-pnpm')).toBe(
      `${GITIGNORE_START_MARKER}\n.claude/settings.local.json\nnode_modules\ncoverage\ndist\n${GITIGNORE_END_MARKER}\n`,
    );

    const files = memoryView({
      ...projectTemplateFiles(),
      ...harnessOwnedFiles(),
      ...tsFiles,
      [CONFIG_PATH]: `${JSON.stringify(stackConfig('ts-pnpm'), null, 2)}\n`,
    });
    const loaded = loadConfig(files);
    expect(loaded.problems).toEqual([]);
    expect(
      runChecks({ files, baseRegistry: { kind: 'none' }, gate: false, config: loaded }),
    ).toEqual([]);
  });
});
