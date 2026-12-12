import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, format, getFileInfo, resolveConfig, type Options } from 'prettier';
import { afterEach, describe, expect, it } from 'vitest';

import { rulesHash } from '../../src/checks/lifecycle/rules-hash.ts';
import { ExitCode, run, type Io } from '../../src/cli.ts';
import { BUNDLE_DEST_PATH } from '../../src/commands/harness-files.ts';
import { makeTempDir, removeDir, testEnv } from '../helpers/git.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const stackDir = join(repoRoot, 'stacks/ts-pnpm');
const stackPrettierignorePath = join(stackDir, '.prettierignore');

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) removeDir(dir);
  }
});

async function loadPrettierConfig(dir: string): Promise<Options> {
  const configPath = join(dir, '.prettierrc.json');
  const config = await resolveConfig(join(dir, 'package.json'), {
    config: configPath,
    useCache: false,
  });
  if (config === null) {
    throw new Error(`Prettier 설정을 읽지 못했다: ${configPath}`);
  }
  return config;
}

async function initTsPnpmTempProject(): Promise<string> {
  const workspace = makeTempDir();
  tempDirs.push(workspace);
  const bundlePath = join(workspace, 'dh.mjs');
  writeFileSync(bundlePath, '#!/usr/bin/env node\nexport const sentinel = "dh-bundle";\n', 'utf8');
  const projectDir = join(workspace, 'project');

  let stderr = '';
  const io: Io = {
    cwd: workspace,
    env: testEnv,
    stdout: () => undefined,
    stderr: (text) => {
      stderr += text;
    },
    bundlePath,
  };
  const code = await run(['init', projectDir, '--stack', 'ts-pnpm'], io);
  expect(code, stderr).toBe(ExitCode.ok);
  return projectDir;
}

function listRegularFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    const dir = rel === '' ? root : join(root, rel);
    for (const entry of readdirSync(dir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (entry === '.git') continue;
      const next = rel === '' ? entry : `${rel}/${entry}`;
      const stat = lstatSync(join(root, next));
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        walk(next);
      } else if (stat.isFile()) {
        out.push(next);
      }
    }
  };
  walk('');
  return out;
}

describe('Prettier and rulesHash compatibility (ts-pnpm)', () => {
  it('keeps rulesHash stable for simple rules with numbered lists, trailing spaces, blank runs, and full-line comments', async () => {
    const config = await loadPrettierConfig(stackDir);
    const original = [
      '# GRE-001 인사 정책',
      '',
      '## 규칙',
      '',
      '1. 인사말은 비어 있지 않아야 한다. ',
      '',
      '',
      '<!-- 내부 검토용 메모 -->',
      '2. 호출 시 기본 언어는 한국어를 사용한다.\t',
      '',
      '## 배경',
      '',
      '테스트용 정책 본문이다.',
      '',
    ].join('\n');

    const formatted = await format(original, {
      ...config,
      filepath: 'docs/policies/greeting/sample.md',
    });

    expect(formatted).not.toBe(original);
    expect(rulesHash(formatted)).toBe(rulesHash(original));
  });

  it('changes rulesHash when Prettier pads compact GFM table columns in the rules section', async () => {
    const config = await loadPrettierConfig(stackDir);
    const original = [
      '# GRE-002 표 정책',
      '',
      '## 규칙',
      '',
      '| 조건 | 결과 |',
      '| --- | --- |',
      '| 아주 긴 조건 설명 텍스트 | 통과 |',
      '',
    ].join('\n');

    const formatted = await format(original, {
      ...config,
      filepath: 'docs/policies/greeting/table.md',
    });

    expect(formatted).not.toBe(original);
    expect(rulesHash(formatted)).not.toBe(rulesHash(original));
  });

  it('excludes policy and harness paths while keeping ts-pnpm project files checked in .prettierignore', async () => {
    const ignoreLines = readFileSync(stackPrettierignorePath, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim());
    expect(ignoreLines).toContain('/docs/policies');
    expect(ignoreLines).toContain('/docs/draft-policies');

    const projectDir = await initTsPnpmTempProject();
    const ignorePath = join(projectDir, '.prettierignore');

    const ignoredPaths = [
      'docs/policies/greeting/sample.md',
      'docs/policies/_template/policy.md',
      'docs/policies/registry.json',
      'docs/draft-policies/greeting/sample.md',
      'docs/changes/2026-12-12-sample/change.json',
      '.agents/skills/dh-run/SKILL.md',
      BUNDLE_DEST_PATH,
    ];
    for (const relPath of ignoredPaths) {
      const info = await getFileInfo(join(projectDir, relPath), { ignorePath });
      expect(info.ignored, `${relPath} should be ignored`).toBe(true);
    }

    const includedPaths = [
      'src/example.ts',
      'src/example.test.ts',
      'package.json',
      'tsconfig.json',
      'eslint.config.ts',
      'vitest.config.ts',
      'knip.json',
      '.dependency-cruiser.cjs',
      'lefthook.yml',
      '.github/workflows/check.yml',
    ];
    for (const relPath of includedPaths) {
      const info = await getFileInfo(join(projectDir, relPath), { ignorePath });
      expect(info.ignored, `${relPath} should not be ignored`).toBe(false);
    }
  });

  it('passes prettier.check for every non-ignored parseable file created by init --stack ts-pnpm', async () => {
    const projectDir = await initTsPnpmTempProject();
    const config = await loadPrettierConfig(projectDir);
    const ignorePath = join(projectDir, '.prettierignore');

    const checked: string[] = [];
    const failed: string[] = [];

    for (const relPath of listRegularFiles(projectDir)) {
      const fullPath = join(projectDir, relPath);
      const info = await getFileInfo(fullPath, { ignorePath });
      if (info.ignored || info.inferredParser === null) continue;
      checked.push(relPath);
      const content = readFileSync(fullPath, 'utf8');
      const ok = await check(content, { ...config, filepath: fullPath });
      if (!ok) failed.push(relPath);
    }

    expect(checked.length).toBeGreaterThan(0);
    expect(failed).toEqual([]);
  });
});
