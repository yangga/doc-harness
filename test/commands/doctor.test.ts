import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CLAUDE_ASK_LINE,
  CLAUDE_MD_PATH,
  CLAUDE_SETTINGS_PATH,
  CLAUDE_SKILLS_DIR,
  CODEX_HOOKS_PATH,
  GEMINI_SETTINGS_PATH,
  claudeHookCommand,
  claudeSkillLinkPath,
  claudeSkillLinkTarget,
  claudeSkillNames,
  codexHookCommand,
  geminiHookCommand,
  skillFilesFor,
} from '../../src/adapters/index.ts';
import { sourceCommit, version } from '../../src/build-info.ts';
import { CONFIG_PATH, defaultConfig } from '../../src/checks/config.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { decideSkillFixAction, runDoctor } from '../../src/commands/doctor.ts';
import {
  AGENTS_REQUIRED_MAP_LINKS,
  BUNDLE_DEST_PATH,
  MANIFEST_PATH,
  harnessOwnedFiles,
  serializeManifest,
  sha256Hex,
} from '../../src/commands/harness-files.ts';
import { formatProblems } from '../../src/output.ts';
import { commitAll, git, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const USAGE = 'usage: dh doctor [--fix] [--strict]\n';
const BUNDLE_CONTENT = '#!/usr/bin/env node\nexport const sentinel = "dh-bundle-v1";\n';
const GIT_HOOKS_WARNING_LINE =
  '.:1 doctor-git-hooks git 훅이 걸려 있지 않다(경고). lefthook 을 설치하고 lefthook install 을 실행한다\n';

interface CliResult {
  code: number;
  out: string;
  err: string;
}

let workspace = '';
let bundlePath = '';

async function runCli(
  cwd: string,
  argv: readonly string[],
  overrides?: { env?: Readonly<Record<string, string | undefined>>; bundlePath?: string },
): Promise<CliResult> {
  let out = '';
  let err = '';
  const io: Io = {
    cwd,
    env: overrides?.env ?? testEnv,
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    bundlePath: overrides?.bundlePath ?? bundlePath,
  };
  const code = await run(argv, io);
  return { code, out, err };
}

async function initProject(name = 'project'): Promise<string> {
  const dir = join(workspace, name);
  const res = await runCli(workspace, ['init', dir]);
  expect(res.code).toBe(ExitCode.ok);
  return dir;
}

function installFakeLefthookHooks(hooksDir: string): void {
  mkdirSync(hooksDir, { recursive: true });
  writeFileSync(join(hooksDir, 'pre-commit'), '#!/bin/sh\nlefthook run pre-commit "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(join(hooksDir, 'pre-push'), '#!/bin/sh\ncall_lefthook "run" "pre-push" "$@"\n', {
    mode: 0o755,
  });
}

beforeEach(() => {
  workspace = makeTempDir();
  bundlePath = join(workspace, 'source-dh.mjs');
  writeFileSync(bundlePath, BUNDLE_CONTENT, 'utf8');
});

afterEach(() => {
  removeDir(workspace);
});

describe('doctor command', () => {
  it('passes right after init with only a doctor-git-hooks warning, and fails under --strict', async () => {
    const project = await initProject();

    const direct = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(direct.hasError).toBe(false);
    expect(direct.hasWarning).toBe(true);
    expect(direct.problems).toEqual([
      {
        file: '.',
        line: 1,
        rule: 'doctor-git-hooks',
        message: 'git 훅이 걸려 있지 않다(경고). lefthook 을 설치하고 lefthook install 을 실행한다',
      },
    ]);
    expect(formatProblems(direct.problems)).toBe(GIT_HOOKS_WARNING_LINE);

    const cliOk = await runCli(project, ['doctor']);
    expect(cliOk).toEqual({
      code: ExitCode.ok,
      out: '',
      err: GIT_HOOKS_WARNING_LINE,
    });

    const cliStrict = await runCli(project, ['doctor', '--strict']);
    expect(cliStrict).toEqual({
      code: ExitCode.violation,
      out: '',
      err: GIT_HOOKS_WARNING_LINE,
    });
  });

  it('reports zero warnings when lefthook and both git hooks are installed, including in linked worktrees', async () => {
    const project = await initProject();
    commitAll(project, 'initial');

    const hooksDir = join(project, '.git', 'hooks');
    installFakeLefthookHooks(hooksDir);

    const mainResult = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => true,
    });
    expect(mainResult).toEqual({ problems: [], hasError: false, hasWarning: false });

    const worktreeDir = join(workspace, 'linked-worktree');
    git(project, 'worktree', 'add', '-b', 'feat-wt', worktreeDir);

    const worktreeResult = runDoctor({
      root: worktreeDir,
      env: testEnv,
      bundlePath,
      hasLefthook: () => true,
    });
    expect(worktreeResult).toEqual({ problems: [], hasError: false, hasWarning: false });

    writeFileSync(join(hooksDir, 'pre-push'), '#!/bin/sh\n# lefthook\necho noop\n', 'utf8');
    const commentOnlyResult = runDoctor({
      root: worktreeDir,
      env: testEnv,
      bundlePath,
      hasLefthook: () => true,
    });
    expect(commentOnlyResult.hasWarning).toBe(true);
    expect(commentOnlyResult.hasError).toBe(false);
  });

  it('checks doctor-node-version against major version 22', async () => {
    const project = await initProject();

    const oldNode = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      nodeVersion: 'v20.19.0',
      hasLefthook: () => false,
    });
    expect(oldNode.hasError).toBe(true);
    expect(oldNode.problems).toContainEqual({
      file: '.',
      line: 1,
      rule: 'doctor-node-version',
      message: 'Node v20.19.0 은 지원하지 않는다. Node 22 이상이 필요하다',
    });

    const supportedNode = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      nodeVersion: 'v22.0.0',
      hasLefthook: () => false,
    });
    expect(supportedNode.hasError).toBe(false);
    expect(supportedNode.problems.some((p) => p.rule === 'doctor-node-version')).toBe(false);
  });

  it('detects single-character skill modification and restores it with --fix', async () => {
    const project = await initProject();
    const skillPath = Object.keys(harnessOwnedFiles()).find((p) => p.startsWith('.agents/skills/'));
    expect(skillPath).toBeDefined();
    if (skillPath === undefined) return;

    const fullPath = join(project, skillPath);
    const original = readFileSync(fullPath, 'utf8');
    writeFileSync(fullPath, `${original}!`, 'utf8');

    const before = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(before.hasError).toBe(true);
    expect(before.problems).toContainEqual({
      file: skillPath,
      line: 1,
      rule: 'doctor-harness-file-changed',
      message: `${skillPath} 가 내장본과 다르다. dh doctor --fix 로 되돌린다`,
    });

    const fixed = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
    });
    expect(fixed.hasError).toBe(false);
    expect(readFileSync(fullPath, 'utf8')).toBe(original);
  });

  it('detects deleted skill and policy template files and restores them with --fix', async () => {
    const project = await initProject();
    const ownedPaths = Object.keys(harnessOwnedFiles());
    const skillPath = ownedPaths.find((p) => p.startsWith('.agents/skills/'));
    const templatePath = ownedPaths.find((p) => p.startsWith('docs/policies/_template/'));
    expect(skillPath).toBeDefined();
    expect(templatePath).toBeDefined();
    if (skillPath === undefined || templatePath === undefined) return;

    unlinkSync(join(project, skillPath));
    unlinkSync(join(project, templatePath));

    const before = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(before.hasError).toBe(true);
    expect(before.problems).toContainEqual({
      file: skillPath,
      line: 1,
      rule: 'doctor-harness-file-missing',
      message: `${skillPath} 가 없다. dh doctor --fix 로 되돌린다`,
    });
    expect(before.problems).toContainEqual({
      file: templatePath,
      line: 1,
      rule: 'doctor-harness-file-missing',
      message: `${templatePath} 가 없다. dh doctor --fix 로 되돌린다`,
    });

    const fixed = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
    });
    expect(fixed.hasError).toBe(false);
    expect(readFileSync(join(project, skillPath), 'utf8')).toBe(harnessOwnedFiles()[skillPath]);
    expect(readFileSync(join(project, templatePath), 'utf8')).toBe(
      harnessOwnedFiles()[templatePath],
    );
  });

  it('detects a symlinked skill file and replaces it with a regular file on --fix without modifying target', async () => {
    const project = await initProject();
    const skillPath = Object.keys(harnessOwnedFiles()).find((p) => p.startsWith('.agents/skills/'));
    expect(skillPath).toBeDefined();
    if (skillPath === undefined) return;

    const outsideDir = makeTempDir();
    try {
      const outsideTarget = join(outsideDir, 'outside.md');
      const expected = harnessOwnedFiles()[skillPath];
      expect(expected).toBeDefined();
      if (expected === undefined) return;
      writeFileSync(outsideTarget, expected, 'utf8');

      const skillFull = join(project, skillPath);
      unlinkSync(skillFull);
      symlinkSync(outsideTarget, skillFull);

      const before = runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        hasLefthook: () => false,
      });
      expect(before.hasError).toBe(true);
      expect(before.problems).toContainEqual({
        file: skillPath,
        line: 1,
        rule: 'doctor-harness-file-changed',
        message: `${skillPath} 가 내장본과 다르다. dh doctor --fix 로 되돌린다`,
      });

      const fixed = runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        fix: true,
        hasLefthook: () => false,
      });
      expect(fixed.hasError).toBe(false);
      expect(lstatSync(skillFull).isSymbolicLink()).toBe(false);
      expect(lstatSync(skillFull).isFile()).toBe(true);
      expect(readFileSync(skillFull, 'utf8')).toBe(expected);
      expect(readFileSync(outsideTarget, 'utf8')).toBe(expected);
    } finally {
      removeDir(outsideDir);
    }
  });

  it('refuses --fix when an ancestor directory is a symbolic link', async () => {
    const project = await initProject();
    const outsideDir = makeTempDir();
    try {
      const skillsDir = join(project, '.agents', 'skills');
      rmSync(skillsDir, { recursive: true, force: true });
      symlinkSync(outsideDir, skillsDir);

      const check = runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        hasLefthook: () => false,
      });
      expect(check.hasError).toBe(true);
      expect(check.problems.some((p) => p.rule === 'doctor-harness-file-changed')).toBe(true);

      expect(() =>
        runDoctor({
          root: project,
          env: testEnv,
          bundlePath,
          fix: true,
          hasLefthook: () => false,
        }),
      ).toThrow(/심볼릭 링크/);
    } finally {
      removeDir(outsideDir);
    }
  });

  it('detects bundle and manifest mismatch on bundle upgrade and fixes while preserving stack ts-pnpm', async () => {
    const project = await initProject();

    const oldBytes = readFileSync(bundlePath);
    writeFile(
      project,
      MANIFEST_PATH,
      serializeManifest({
        version,
        sourceCommit,
        stack: 'ts-pnpm',
        dhSha256: sha256Hex(oldBytes),
      }),
    );

    const newBundlePath = join(workspace, 'source-dh-v2.mjs');
    const newBundleContent = '#!/usr/bin/env node\nexport const sentinel = "dh-bundle-v2";\n';
    writeFileSync(newBundlePath, newBundleContent, 'utf8');
    const newBytes = Buffer.from(newBundleContent, 'utf8');
    const newBuildInfo = { version: '0.2.0', sourceCommit: 'abcdef1234567890' };

    const before = runDoctor({
      root: project,
      env: testEnv,
      bundlePath: newBundlePath,
      buildInfo: newBuildInfo,
      hasLefthook: () => false,
    });
    expect(before.hasError).toBe(true);
    expect(before.problems).toContainEqual({
      file: BUNDLE_DEST_PATH,
      line: 1,
      rule: 'doctor-harness-file-changed',
      message: `${BUNDLE_DEST_PATH} 가 내장본과 다르다. dh doctor --fix 로 되돌린다`,
    });
    expect(before.problems).toContainEqual({
      file: MANIFEST_PATH,
      line: 2,
      rule: 'doctor-harness-file-changed',
      message: 'manifest.json 의 version 가 실행 중인 번들과 다르다. dh doctor --fix 로 다시 쓴다',
    });
    expect(before.problems).toContainEqual({
      file: MANIFEST_PATH,
      line: 3,
      rule: 'doctor-harness-file-changed',
      message:
        'manifest.json 의 sourceCommit 가 실행 중인 번들과 다르다. dh doctor --fix 로 다시 쓴다',
    });
    expect(before.problems).toContainEqual({
      file: MANIFEST_PATH,
      line: 5,
      rule: 'doctor-harness-file-changed',
      message: 'manifest.json 의 dhSha256 가 실행 중인 번들과 다르다. dh doctor --fix 로 다시 쓴다',
    });

    const fixed = runDoctor({
      root: project,
      env: testEnv,
      bundlePath: newBundlePath,
      buildInfo: newBuildInfo,
      fix: true,
      hasLefthook: () => false,
    });
    expect(fixed.hasError).toBe(false);
    expect(readFileSync(join(project, BUNDLE_DEST_PATH))).toEqual(newBytes);
    if (process.platform !== 'win32') {
      expect(statSync(join(project, BUNDLE_DEST_PATH)).mode & 0o777).toBe(0o755);
    }
    expect(readFileSync(join(project, MANIFEST_PATH), 'utf8')).toBe(
      serializeManifest({
        version: newBuildInfo.version,
        sourceCommit: newBuildInfo.sourceCommit,
        stack: 'ts-pnpm',
        dhSha256: sha256Hex(newBytes),
      }),
    );
  });

  it('handles missing, malformed, non-object, and invalid-stack manifest.json and recovers with --fix', async () => {
    const project = await initProject();
    const manifestFull = join(project, MANIFEST_PATH);
    const expectedManifest = readFileSync(manifestFull, 'utf8');

    unlinkSync(manifestFull);
    const missing = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(missing.problems).toContainEqual({
      file: MANIFEST_PATH,
      line: 1,
      rule: 'doctor-harness-file-missing',
      message: `${MANIFEST_PATH} 가 없다. dh doctor --fix 로 되돌린다`,
    });

    writeFileSync(manifestFull, '{ broken json', 'utf8');
    const broken = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(broken.problems).toContainEqual({
      file: MANIFEST_PATH,
      line: 1,
      rule: 'doctor-harness-file-changed',
      message: `${MANIFEST_PATH} 가 내장본과 다르다. dh doctor --fix 로 되돌린다`,
    });

    writeFileSync(manifestFull, '[]\n', 'utf8');
    const nonObject = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(nonObject.problems).toContainEqual({
      file: MANIFEST_PATH,
      line: 1,
      rule: 'doctor-harness-file-changed',
      message: `${MANIFEST_PATH} 가 내장본과 다르다. dh doctor --fix 로 되돌린다`,
    });

    const bundleSha = sha256Hex(readFileSync(bundlePath));
    writeFileSync(
      manifestFull,
      `${JSON.stringify({ version, sourceCommit, stack: 'python', dhSha256: bundleSha }, null, 2)}\n`,
      'utf8',
    );
    const badStack = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(badStack.problems).toContainEqual({
      file: MANIFEST_PATH,
      line: 4,
      rule: 'doctor-harness-file-changed',
      message:
        'manifest.json 의 stack 이 올바르지 않다(none 또는 ts-pnpm). dh doctor --fix 로 다시 쓴다',
    });

    writeFileSync(
      manifestFull,
      `{\n  "version": "${version}",\n  "version": "${version}",\n  "sourceCommit": "${sourceCommit}",\n  "stack": "none",\n  "dhSha256": "${bundleSha}"\n}\n`,
      'utf8',
    );
    const dupKey = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(dupKey.problems).toContainEqual({
      file: MANIFEST_PATH,
      line: 3,
      rule: 'doctor-harness-file-changed',
      message: `${MANIFEST_PATH} 가 내장본과 다르다. dh doctor --fix 로 되돌린다`,
    });

    writeFileSync(
      manifestFull,
      `${JSON.stringify({ version, sourceCommit, stack: 'none', dhSha256: bundleSha, extra: 1 }, null, 2)}\n`,
      'utf8',
    );
    const extraKey = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(extraKey.problems).toContainEqual({
      file: MANIFEST_PATH,
      line: 6,
      rule: 'doctor-harness-file-changed',
      message: `${MANIFEST_PATH} 가 내장본과 다르다. dh doctor --fix 로 되돌린다`,
    });

    const fixed = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
    });
    expect(fixed.hasError).toBe(false);
    expect(readFileSync(manifestFull, 'utf8')).toBe(expectedManifest);
  });

  it('validates AGENTS.md presence, required sections, 5 map links, and exact 32768-byte limit', async () => {
    const project = await initProject();
    const agentsFull = join(project, 'AGENTS.md');
    const original = readFileSync(agentsFull, 'utf8');

    unlinkSync(agentsFull);
    const missingRes = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(missingRes.problems).toContainEqual({
      file: 'AGENTS.md',
      line: 1,
      rule: 'doctor-adapter-missing',
      message: 'AGENTS.md 에 필수 항목 파일 이 없다',
    });

    writeFileSync(
      agentsFull,
      original.replace('## 늘 지킬 것', '```md\n## 늘 지킬 것\n```'),
      'utf8',
    );
    const missingSection = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(missingSection.problems).toContainEqual({
      file: 'AGENTS.md',
      line: 1,
      rule: 'doctor-adapter-missing',
      message: 'AGENTS.md 에 필수 항목 ## 늘 지킬 것 이 없다',
    });

    const missingLinkTarget = AGENTS_REQUIRED_MAP_LINKS[2];
    writeFileSync(agentsFull, original.replace(missingLinkTarget, 'docs/other.md'), 'utf8');
    const missingLink = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(missingLink.problems).toContainEqual({
      file: 'AGENTS.md',
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `AGENTS.md 에 필수 항목 ${missingLinkTarget} 이 없다`,
    });

    const baseBytes = Buffer.byteLength(original, 'utf8');
    const exactLimit = `${original}${'a'.repeat(32768 - baseBytes)}`;
    expect(Buffer.byteLength(exactLimit, 'utf8')).toBe(32768);
    writeFileSync(agentsFull, exactLimit, 'utf8');
    const atLimit = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(atLimit.hasError).toBe(false);

    const overLimit = `${exactLimit}a`;
    expect(Buffer.byteLength(overLimit, 'utf8')).toBe(32769);
    writeFileSync(agentsFull, overLimit, 'utf8');
    const overLimitRes = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(overLimitRes.hasError).toBe(true);
    expect(overLimitRes.problems).toContainEqual({
      file: 'AGENTS.md',
      line: 1,
      rule: 'doctor-agents-size',
      message: 'AGENTS.md 가 32769 바이트다. 허용 한도 32768 바이트를 넘는다',
    });
  });

  it('validates lefthook.yml presence and pre-commit/pre-push check invocations', async () => {
    const project = await initProject();
    const lefthookFull = join(project, 'lefthook.yml');

    unlinkSync(lefthookFull);
    const missing = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(missing.problems).toContainEqual({
      file: 'lefthook.yml',
      line: 1,
      rule: 'doctor-adapter-missing',
      message: 'lefthook.yml 에 필수 항목 파일 이 없다',
    });

    writeFileSync(
      lefthookFull,
      [
        'pre-commit:',
        '  jobs:',
        '    - name: check-fast',
        '      # run: node tooling/doc-harness/dh.mjs check --fast',
        '      run: echo noop',
        'pre-push:',
        '  jobs:',
        '    - name: check',
        '      run: node tooling/doc-harness/dh.mjs check',
        '',
      ].join('\n'),
      'utf8',
    );
    const missingPreCommit = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(
      missingPreCommit.problems.filter(
        (p) => p.file === 'lefthook.yml' && p.rule === 'doctor-adapter-missing',
      ),
    ).toHaveLength(1);
    expect(missingPreCommit.problems.some((p) => p.message.includes('pre-commit'))).toBe(true);

    writeFileSync(
      lefthookFull,
      [
        'pre-commit:',
        '  jobs:',
        '    - name: check-fast',
        '      run: node tooling/doc-harness/dh.mjs check --fast',
        'pre-push:',
        '  jobs:',
        '    - name: check',
        '      run: node tooling/doc-harness/dh.mjs check --fast',
        '',
      ].join('\n'),
      'utf8',
    );
    const fastPrePush = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(
      fastPrePush.problems.filter(
        (p) => p.file === 'lefthook.yml' && p.rule === 'doctor-adapter-missing',
      ),
    ).toHaveLength(1);
    expect(fastPrePush.problems.some((p) => p.message.includes('pre-push'))).toBe(true);
  });

  it('validates .github/workflows/check.yml presence and check/gate jobs', async () => {
    const project = await initProject();
    const ciPath = '.github/workflows/check.yml';
    const ciFull = join(project, ciPath);

    unlinkSync(ciFull);
    const missing = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(missing.problems).toContainEqual({
      file: ciPath,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${ciPath} 에 필수 항목 파일 이 없다`,
    });

    writeFileSync(
      ciFull,
      [
        'name: check',
        'jobs:',
        '  check:',
        '    steps:',
        '      - run: node tooling/doc-harness/dh.mjs check --fast',
        '  gate:',
        '    steps:',
        '      - run: node tooling/doc-harness/dh.mjs check --fast --gate merge',
        '',
      ].join('\n'),
      'utf8',
    );
    const badCheckJob = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(
      badCheckJob.problems.filter((p) => p.file === ciPath && p.rule === 'doctor-adapter-missing'),
    ).toHaveLength(1);
    expect(badCheckJob.problems.some((p) => p.message.includes('jobs.check'))).toBe(true);

    writeFileSync(
      ciFull,
      [
        'name: check',
        'jobs:',
        '  check:',
        '    steps:',
        '      - run: node tooling/doc-harness/dh.mjs check',
        '  # gate:',
        '  #   steps:',
        '  #     - run: node tooling/doc-harness/dh.mjs check --fast --gate merge',
        '',
      ].join('\n'),
      'utf8',
    );
    const missingGateJob = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(
      missingGateJob.problems.filter(
        (p) => p.file === ciPath && p.rule === 'doctor-adapter-missing',
      ),
    ).toHaveLength(1);
    expect(missingGateJob.problems.some((p) => p.message.includes('jobs.gate'))).toBe(true);
  });

  it('validates tooling/doc-harness/config.json presence, schema, and rule weakening', async () => {
    const project = await initProject();
    const configFull = join(project, CONFIG_PATH);

    unlinkSync(configFull);
    const missing = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(missing.problems).toContainEqual({
      file: CONFIG_PATH,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${CONFIG_PATH} 에 필수 항목 파일 이 없다`,
    });

    writeFileSync(configFull, '{ invalid', 'utf8');
    const malformed = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(malformed.problems).toContainEqual({
      file: CONFIG_PATH,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${CONFIG_PATH} 에 필수 항목 유효한 설정 형식 이 없다`,
    });

    writeFileSync(
      configFull,
      `${JSON.stringify({ ...defaultConfig, testGlobs: ['**'] }, null, 2)}\n`,
      'utf8',
    );
    const weakened = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(weakened.problems).toContainEqual({
      file: CONFIG_PATH,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${CONFIG_PATH} 에 필수 항목 유효한 설정 형식 이 없다`,
    });
  });

  it('returns exit 2 for invalid CLI arguments or outside a git repository, and runs via CLI dispatch', async () => {
    const project = await initProject();

    const invalidArgs: readonly (readonly string[])[] = [
      ['doctor', '--bogus'],
      ['doctor', '-x'],
      ['doctor', 'extra'],
      ['doctor', '--fix', '--fix'],
      ['doctor', '--strict', '--strict'],
      ['doctor', '--'],
      ['doctor', '--', 'extra'],
    ];
    for (const argv of invalidArgs) {
      expect(await runCli(project, argv)).toEqual({
        code: ExitCode.internal,
        out: '',
        err: USAGE,
      });
    }

    const nonGitDir = join(workspace, 'not-a-git-repo');
    mkdirSync(nonGitDir);
    const nonGitRes = await runCli(nonGitDir, ['doctor']);
    expect(nonGitRes.code).toBe(ExitCode.internal);
    expect(nonGitRes.out).toBe('');
    expect(nonGitRes.err).toContain('doctor:');

    const skillPath = Object.keys(harnessOwnedFiles()).find((p) => p.startsWith('.agents/skills/'));
    expect(skillPath).toBeDefined();
    if (skillPath === undefined) return;
    unlinkSync(join(project, skillPath));

    const brokenRes = await runCli(project, ['doctor']);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain('doctor-harness-file-missing');

    const fixedRes = await runCli(project, ['doctor', '--fix']);
    expect(fixedRes.code).toBe(ExitCode.ok);
    expect(fixedRes.out).toBe('');
    expect(fixedRes.err).toBe(GIT_HOOKS_WARNING_LINE);
  });

  it('detects case-mismatched filenames and restores canonical casing for harness-owned files on --fix', async () => {
    const project = await initProject();
    const skillDir = join(project, '.agents', 'skills', 'dh-run');
    const skillCanonical = join(skillDir, 'SKILL.md');
    const skillLower = join(skillDir, 'skill.md');
    renameSync(skillCanonical, skillLower);
    writeFileSync(skillLower, 'modified-lower', 'utf8');

    const agentsLower = join(project, 'agents.md');
    renameSync(join(project, 'AGENTS.md'), agentsLower);

    const manifestDir = join(project, 'tooling', 'doc-harness');
    const manifestUpper = join(manifestDir, 'MANIFEST.JSON');
    renameSync(join(manifestDir, 'manifest.json'), manifestUpper);

    const before = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(before.hasError).toBe(true);
    expect(before.problems).toContainEqual({
      file: '.agents/skills/dh-run/SKILL.md',
      line: 1,
      rule: 'doctor-harness-file-missing',
      message: '.agents/skills/dh-run/SKILL.md 가 없다. dh doctor --fix 로 되돌린다',
    });
    expect(before.problems).toContainEqual({
      file: MANIFEST_PATH,
      line: 1,
      rule: 'doctor-harness-file-missing',
      message: `${MANIFEST_PATH} 가 없다. dh doctor --fix 로 되돌린다`,
    });
    expect(before.problems).toContainEqual({
      file: 'AGENTS.md',
      line: 1,
      rule: 'doctor-adapter-missing',
      message: 'AGENTS.md 에 필수 항목 파일 이 없다',
    });

    const fixed = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
    });
    expect(readdirSync(skillDir)).toEqual(['SKILL.md']);
    expect(readFileSync(skillCanonical, 'utf8')).toBe(
      harnessOwnedFiles()['.agents/skills/dh-run/SKILL.md'],
    );
    expect(readdirSync(manifestDir)).toContain('manifest.json');
    expect(readdirSync(manifestDir)).not.toContain('MANIFEST.JSON');
    expect(fixed.problems.filter((p) => p.rule.startsWith('doctor-harness-'))).toEqual([]);
    // Project-owned AGENTS.md is not auto-created by --fix.
    expect(fixed.problems).toContainEqual({
      file: 'AGENTS.md',
      line: 1,
      rule: 'doctor-adapter-missing',
      message: 'AGENTS.md 에 필수 항목 파일 이 없다',
    });
  });

  it('pre-validates all --fix targets before mutating any file on disk', async () => {
    const project = await initProject();
    const earlierSkillRel = '.agents/skills/dh-change/SKILL.md';
    const earlierSkillFull = join(project, earlierSkillRel);
    const outsideDir = makeTempDir();
    try {
      const outsideFile = join(outsideDir, 'outside.md');
      writeFileSync(outsideFile, 'outside-marker', 'utf8');
      unlinkSync(earlierSkillFull);
      symlinkSync(outsideFile, earlierSkillFull);

      // Corrupt a later target (manifest.json replaced with a directory)
      const manifestFull = join(project, MANIFEST_PATH);
      unlinkSync(manifestFull);
      mkdirSync(manifestFull);

      expect(() =>
        runDoctor({
          root: project,
          env: testEnv,
          bundlePath,
          fix: true,
          hasLefthook: () => false,
        }),
      ).toThrow(/디렉터리 또는 특수 파일/);

      // Earlier symlink must remain untouched!
      expect(lstatSync(earlierSkillFull).isSymbolicLink()).toBe(true);
      expect(readFileSync(outsideFile, 'utf8')).toBe('outside-marker');
      expect(
        readdirSync(join(project, '.agents', 'skills', 'dh-change')).filter((name) =>
          name.startsWith('.dh-tmp-'),
        ),
      ).toEqual([]);

      // Restore manifest.json and instead break a later ancestor with a symlink
      rmSync(manifestFull, { recursive: true, force: true });
      const laterSkillDir = join(project, '.agents', 'skills', 'dh-sync-docs');
      rmSync(laterSkillDir, { recursive: true, force: true });
      symlinkSync(outsideDir, laterSkillDir);

      expect(() =>
        runDoctor({
          root: project,
          env: testEnv,
          bundlePath,
          fix: true,
          hasLefthook: () => false,
        }),
      ).toThrow(/심볼릭 링크/);

      expect(lstatSync(earlierSkillFull).isSymbolicLink()).toBe(true);
    } finally {
      removeDir(outsideDir);
    }
  });

  it('rejects --fix before writing anything when an ancestor directory has mismatched casing', async () => {
    const project = await initProject();
    const modifiedSkill = join(project, '.agents', 'skills', 'dh-change', 'SKILL.md');
    writeFileSync(modifiedSkill, 'tampered', 'utf8');

    const laterDir = join(project, '.agents', 'skills', 'dh-sync-docs');
    const laterUpperDir = join(project, '.agents', 'skills', 'DH-SYNC-DOCS');
    renameSync(laterDir, laterUpperDir);

    expect(() =>
      runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        fix: true,
        hasLefthook: () => false,
      }),
    ).toThrow(/대소문자/);

    expect(readFileSync(modifiedSkill, 'utf8')).toBe('tampered');
  });

  it('normalizes root-relative, nested relative, and percent-encoded map links in AGENTS.md', async () => {
    const project = await initProject();
    const agentsFull = join(project, 'AGENTS.md');
    writeFileSync(
      agentsFull,
      [
        '# AGENTS.md',
        '',
        '## 늘 지킬 것',
        '',
        '- 규칙을 지킨다.',
        '',
        '## 문서 지도',
        '',
        '- [정책](/docs/policies/README.md)',
        '- [용어집](././docs/glossary/README.md#top)',
        '- [절차](docs/engineering/%77orkflow.md?plain=1)',
        '- [하네스](/docs/engineering/./harness.md)',
        '- [색인](./docs/README.md)',
        '- [외부](https://example.com/docs/README.md)',
        '',
      ].join('\n'),
      'utf8',
    );

    const res = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(res.hasError).toBe(false);
  });

  it('strictly parses YAML run scripts in lefthook.yml and check.yml, blocking bypasses and allowing subshells and block scalars', async () => {
    const project = await initProject();
    const lefthookFull = join(project, 'lefthook.yml');
    const ciFull = join(project, '.github/workflows/check.yml');

    const badLefthookCases: readonly string[] = [
      // echo quoted command bypass
      [
        'pre-commit:',
        '  jobs:',
        '    - run: echo "node tooling/doc-harness/dh.mjs check --fast"',
        'pre-push:',
        '  jobs:',
        '    - run: node tooling/doc-harness/dh.mjs check',
        '',
      ].join('\n'),
      // apostrophe before inline comment bypass
      [
        'pre-commit:',
        '  jobs:',
        "    - run: echo don't # node tooling/doc-harness/dh.mjs check --fast",
        'pre-push:',
        '  jobs:',
        '    - run: node tooling/doc-harness/dh.mjs check',
        '',
      ].join('\n'),
      // || true error suppression bypass
      [
        'pre-commit:',
        '  jobs:',
        '    - run: node tooling/doc-harness/dh.mjs check --fast',
        'pre-push:',
        '  jobs:',
        '    - run: node tooling/doc-harness/dh.mjs check || true',
        '',
      ].join('\n'),
      // subshell || true bypass
      [
        'pre-commit:',
        '  jobs:',
        '    - run: node tooling/doc-harness/dh.mjs check --fast',
        'pre-push:',
        '  jobs:',
        '    - run: (node tooling/doc-harness/dh.mjs check) || true',
        '',
      ].join('\n'),
      // disallowed --gate merge on pre-push
      [
        'pre-commit:',
        '  jobs:',
        '    - run: node tooling/doc-harness/dh.mjs check --fast',
        'pre-push:',
        '  jobs:',
        '    - run: node tooling/doc-harness/dh.mjs check --gate merge',
        '',
      ].join('\n'),
      // disallowed extra flag on pre-commit
      [
        'pre-commit:',
        '  jobs:',
        '    - run: node tooling/doc-harness/dh.mjs check --fast --gate merge',
        'pre-push:',
        '  jobs:',
        '    - run: node tooling/doc-harness/dh.mjs check',
        '',
      ].join('\n'),
    ];

    for (const yml of badLefthookCases) {
      writeFileSync(lefthookFull, yml, 'utf8');
      const res = runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        hasLefthook: () => false,
      });
      expect(
        res.problems.some((p) => p.file === 'lefthook.yml' && p.rule === 'doctor-adapter-missing'),
        yml,
      ).toBe(true);
    }

    // Valid subshells and block scalars in lefthook.yml
    writeFileSync(
      lefthookFull,
      [
        'pre-commit:',
        '  jobs:',
        '    - name: fast',
        '      run: |',
        '        # comment inside block scalar',
        '        (env -u GIT_DIR node tooling/doc-harness/dh.mjs check --fast)',
        'pre-push:',
        '  jobs:',
        '    - name: full',
        '      run: (node tooling/doc-harness/dh.mjs check)',
        '',
      ].join('\n'),
      'utf8',
    );

    // Spoofed env: in check.yml must fail
    writeFileSync(
      ciFull,
      [
        'name: check',
        'jobs:',
        '  check:',
        '    env:',
        '      CMD: node tooling/doc-harness/dh.mjs check',
        '      run: node tooling/doc-harness/dh.mjs check',
        '    steps:',
        '      - run: echo skip',
        '  gate:',
        '    steps:',
        '      - run: node tooling/doc-harness/dh.mjs check --fast --gate merge',
        '',
      ].join('\n'),
      'utf8',
    );
    const spoofedCi = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(
      spoofedCi.problems.some(
        (p) => p.file === '.github/workflows/check.yml' && p.message.includes('jobs.check'),
      ),
    ).toBe(true);

    // Valid subshell + folded block scalar + reversed gate flags in check.yml
    writeFileSync(
      ciFull,
      [
        'name: check',
        'jobs:',
        '  check:',
        '    steps:',
        '      - run: (node tooling/doc-harness/dh.mjs check)',
        '  gate:',
        '    steps:',
        '      - run: >-',
        '          node tooling/doc-harness/dh.mjs check',
        '          --gate merge --fast',
        '',
      ].join('\n'),
      'utf8',
    );
    const validBoth = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(validBoth.hasError).toBe(false);
  });

  it('requires executable bit and real lefthook command invocation in doctor-git-hooks', async () => {
    const project = await initProject();
    const hooksDir = join(project, '.git', 'hooks');
    installFakeLefthookHooks(hooksDir);

    if (process.platform !== 'win32') {
      chmodSync(join(hooksDir, 'pre-commit'), 0o644);
      const nonExec = runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        hasLefthook: () => true,
      });
      expect(nonExec.hasWarning).toBe(true);
      chmodSync(join(hooksDir, 'pre-commit'), 0o755);
    }

    // Inline comment mention must warn
    writeFileSync(join(hooksDir, 'pre-commit'), '#!/bin/sh\necho custom # not lefthook\n', {
      mode: 0o755,
    });
    chmodSync(join(hooksDir, 'pre-commit'), 0o755);
    expect(
      runDoctor({ root: project, env: testEnv, bundlePath, hasLefthook: () => true }).hasWarning,
    ).toBe(true);

    // Echo argument mention must warn
    writeFileSync(join(hooksDir, 'pre-commit'), '#!/bin/sh\necho "lefthook"\n', { mode: 0o755 });
    chmodSync(join(hooksDir, 'pre-commit'), 0o755);
    expect(
      runDoctor({ root: project, env: testEnv, bundlePath, hasLefthook: () => true }).hasWarning,
    ).toBe(true);

    // Uncalled function declaration must warn
    writeFileSync(
      join(hooksDir, 'pre-commit'),
      '#!/bin/sh\ncall_lefthook() {\n  echo nope\n}\necho done\n',
      { mode: 0o755 },
    );
    chmodSync(join(hooksDir, 'pre-commit'), 0o755);
    expect(
      runDoctor({ root: project, env: testEnv, bundlePath, hasLefthook: () => true }).hasWarning,
    ).toBe(true);

    // Real runner invocation (`npx lefthook`) passes
    writeFileSync(
      join(hooksDir, 'pre-commit'),
      '#!/bin/sh\nnpx --no-install lefthook run pre-commit\n',
      {
        mode: 0o755,
      },
    );
    chmodSync(join(hooksDir, 'pre-commit'), 0o755);
    expect(runDoctor({ root: project, env: testEnv, bundlePath, hasLefthook: () => true })).toEqual(
      { problems: [], hasError: false, hasWarning: false },
    );

    // `if ...; then exec /usr/local/bin/lefthook ...; fi` passes
    writeFileSync(
      join(hooksDir, 'pre-commit'),
      '#!/bin/sh\nif [ -n "$HOME" ]; then\n  exec /usr/local/bin/lefthook run pre-commit "$@"\nfi\n',
      { mode: 0o755 },
    );
    chmodSync(join(hooksDir, 'pre-commit'), 0o755);
    expect(runDoctor({ root: project, env: testEnv, bundlePath, hasLefthook: () => true })).toEqual(
      { problems: [], hasError: false, hasWarning: false },
    );
  });

  it('handles YAML quoted scalars, shell redirections, line continuations, env/exec/command prefixes, and piped/backgrounded bypasses', async () => {
    const project = await initProject();
    const lefthookFull = join(project, 'lefthook.yml');
    const ciFull = join(project, '.github/workflows/check.yml');

    writeFileSync(
      lefthookFull,
      [
        'pre-commit:',
        '  jobs:',
        "    - run: 'CI=false env --unset GIT_DIR -- node tooling/doc-harness/dh.mjs check --fast >/dev/null 2>&1'",
        'pre-push:',
        '  jobs:',
        '    - run: "exec command -- node \\"tooling/doc-harness/dh.mjs\\" check"',
        '',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      ciFull,
      [
        'name: check',
        'jobs:',
        '  check:',
        '    steps:',
        '      - run: |',
        '          node tooling/doc-harness/dh.mjs \\',
        '            check > /dev/null',
        '  gate:',
        '    steps:',
        '      - run: >',
        '          node',
        '          tooling/doc-harness/dh.mjs',
        '          check --fast --gate merge',
        '',
        '          echo done',
        '',
      ].join('\n'),
      'utf8',
    );
    expect(
      runDoctor({ root: project, env: testEnv, bundlePath, hasLefthook: () => false }).hasError,
    ).toBe(false);

    for (const badRun of [
      'node tooling/doc-harness/dh.mjs check | cat',
      'node tooling/doc-harness/dh.mjs check &',
      'false || node tooling/doc-harness/dh.mjs check',
      '! (node tooling/doc-harness/dh.mjs check)',
    ]) {
      writeFileSync(
        ciFull,
        [
          'name: check',
          'jobs:',
          '  check:',
          '    steps:',
          `      - run: ${badRun}`,
          '  gate:',
          '    steps:',
          '      - run: node tooling/doc-harness/dh.mjs check --fast --gate merge',
          '',
        ].join('\n'),
        'utf8',
      );
      const res = runDoctor({ root: project, env: testEnv, bundlePath, hasLefthook: () => false });
      expect(
        res.problems.some((p) => p.file === '.github/workflows/check.yml'),
        badRun,
      ).toBe(true);
    }
  });

  it('validates CLAUDE.md, .claude/settings.json, .codex/hooks.json, and .gemini/settings.json while allowing extra project settings', async () => {
    const project = await initProject();

    // Extra project content, settings, and hooks must not trigger false positives.
    writeFileSync(
      join(project, CLAUDE_MD_PATH),
      `# Project\n\n@AGENTS.md\n\n${CLAUDE_ASK_LINE}\n\nCustom guidance.\n`,
      'utf8',
    );
    const validClaudeSettingsJson = JSON.stringify(
      {
        permissions: { allow: ['Bash(pnpm test)'] },
        hooks: {
          PreToolUse: [
            {
              matcher: 'Edit|Write|MultiEdit|NotebookEdit',
              hooks: [{ type: 'command', command: claudeHookCommand('guard') }],
            },
          ],
          PostToolUse: [
            {
              matcher: 'Edit|Write|MultiEdit|NotebookEdit',
              hooks: [{ type: 'command', command: claudeHookCommand('after-edit') }],
            },
          ],
          Stop: [
            { hooks: [{ type: 'command', command: claudeHookCommand('stop') }] },
            { hooks: [{ type: 'command', command: 'echo custom-stop' }] },
          ],
        },
      },
      null,
      2,
    );
    writeFileSync(join(project, CLAUDE_SETTINGS_PATH), `${validClaudeSettingsJson}\n`, 'utf8');

    writeFileSync(
      join(project, CODEX_HOOKS_PATH),
      `${JSON.stringify(
        {
          extra: true,
          hooks: {
            PreToolUse: [
              {
                matcher: 'apply_patch|Edit|Write',
                hooks: [{ type: 'command', command: codexHookCommand('guard') }],
              },
            ],
            PostToolUse: [
              {
                matcher: 'apply_patch|Edit|Write',
                hooks: [{ type: 'command', command: codexHookCommand('after-edit') }],
              },
            ],
            Stop: [
              { hooks: [{ type: 'command', command: codexHookCommand('stop') }] },
              { hooks: [{ type: 'command', command: 'echo custom-codex-stop' }] },
            ],
          },
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    writeFileSync(
      join(project, GEMINI_SETTINGS_PATH),
      `${JSON.stringify(
        {
          theme: 'dark',
          context: { fileName: ['GEMINI.md', 'AGENTS.md', 'EXTRA.md'] },
          hooks: {
            BeforeTool: [
              {
                matcher: 'write_file|replace',
                hooks: [{ type: 'command', command: geminiHookCommand('guard') }],
              },
            ],
            AfterTool: [
              {
                matcher: 'write_file|replace',
                hooks: [{ type: 'command', command: geminiHookCommand('after-edit') }],
              },
            ],
            AfterAgent: [{ hooks: [{ type: 'command', command: geminiHookCommand('stop') }] }],
          },
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    const withExtras = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(withExtras.hasError).toBe(false);

    // Missing required content in each of the 4 adapter files.
    writeFileSync(join(project, CLAUDE_MD_PATH), '# Only title\n', 'utf8');
    writeFileSync(
      join(project, CLAUDE_SETTINGS_PATH),
      JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: 'Edit|Write',
              hooks: [{ type: 'command', command: claudeHookCommand('guard') }],
            },
          ],
          PostToolUse: [
            {
              matcher: 'Edit|Write|MultiEdit|NotebookEdit',
              hooks: [{ type: 'command', command: claudeHookCommand('after-edit') }],
            },
          ],
        },
      }),
      'utf8',
    );
    writeFileSync(
      join(project, CODEX_HOOKS_PATH),
      JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: 'Edit|Write',
              hooks: [{ type: 'command', command: codexHookCommand('guard') }],
            },
          ],
          Stop: [{ hooks: [{ type: 'command', command: codexHookCommand('stop') }] }],
        },
      }),
      'utf8',
    );
    writeFileSync(
      join(project, GEMINI_SETTINGS_PATH),
      JSON.stringify({
        context: { fileName: ['GEMINI.md'] },
        hooks: {
          BeforeTool: [
            {
              matcher: 'write_file',
              hooks: [{ type: 'command', command: geminiHookCommand('guard') }],
            },
          ],
          AfterTool: [
            {
              matcher: 'write_file|replace',
              hooks: [{ type: 'command', command: geminiHookCommand('after-edit') }],
            },
          ],
        },
      }),
      'utf8',
    );

    const missingContent = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(missingContent.hasError).toBe(true);
    expect(missingContent.problems).toContainEqual({
      file: CLAUDE_MD_PATH,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${CLAUDE_MD_PATH} 에 필수 항목 @AGENTS.md 이 없다`,
    });
    expect(missingContent.problems).toContainEqual({
      file: CLAUDE_MD_PATH,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${CLAUDE_MD_PATH} 에 필수 항목 ${CLAUDE_ASK_LINE} 이 없다`,
    });
    expect(missingContent.problems).toContainEqual({
      file: CLAUDE_SETTINGS_PATH,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${CLAUDE_SETTINGS_PATH} 에 필수 항목 hooks.PreToolUse (${claudeHookCommand('guard')}) 이 없다`,
    });
    expect(missingContent.problems).toContainEqual({
      file: CLAUDE_SETTINGS_PATH,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${CLAUDE_SETTINGS_PATH} 에 필수 항목 hooks.Stop (${claudeHookCommand('stop')}) 이 없다`,
    });
    expect(missingContent.problems).toContainEqual({
      file: CODEX_HOOKS_PATH,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${CODEX_HOOKS_PATH} 에 필수 항목 hooks.PreToolUse (${codexHookCommand('guard')}) 이 없다`,
    });
    expect(missingContent.problems).toContainEqual({
      file: CODEX_HOOKS_PATH,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${CODEX_HOOKS_PATH} 에 필수 항목 hooks.PostToolUse (${codexHookCommand('after-edit')}) 이 없다`,
    });
    expect(missingContent.problems).toContainEqual({
      file: GEMINI_SETTINGS_PATH,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${GEMINI_SETTINGS_PATH} 에 필수 항목 context.fileName (AGENTS.md) 이 없다`,
    });
    expect(missingContent.problems).toContainEqual({
      file: GEMINI_SETTINGS_PATH,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${GEMINI_SETTINGS_PATH} 에 필수 항목 hooks.BeforeTool (${geminiHookCommand('guard')}) 이 없다`,
    });
    expect(missingContent.problems).toContainEqual({
      file: GEMINI_SETTINGS_PATH,
      line: 1,
      rule: 'doctor-adapter-missing',
      message: `${GEMINI_SETTINGS_PATH} 에 필수 항목 hooks.AfterAgent (${geminiHookCommand('stop')}) 이 없다`,
    });

    // Invalid JSON in JSON adapters.
    writeFileSync(join(project, CLAUDE_SETTINGS_PATH), '{ broken', 'utf8');
    writeFileSync(join(project, CODEX_HOOKS_PATH), '[]\n', 'utf8');
    writeFileSync(join(project, GEMINI_SETTINGS_PATH), '"string"\n', 'utf8');
    const invalidJson = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    for (const relPath of [CLAUDE_SETTINGS_PATH, CODEX_HOOKS_PATH, GEMINI_SETTINGS_PATH]) {
      expect(invalidJson.problems).toContainEqual({
        file: relPath,
        line: 1,
        rule: 'doctor-adapter-missing',
        message: `${relPath} 에 필수 항목 유효한 JSON 객체 이 없다`,
      });
    }

    // Missing, case-mismatched, and symlinked adapter files.
    const outsideDir = makeTempDir();
    try {
      const outsideTarget = join(outsideDir, 'valid.json');
      writeFileSync(outsideTarget, validClaudeSettingsJson, 'utf8');

      unlinkSync(join(project, CLAUDE_MD_PATH));
      renameSync(join(project, CODEX_HOOKS_PATH), join(project, '.codex', 'HOOKS.JSON'));
      unlinkSync(join(project, CLAUDE_SETTINGS_PATH));
      symlinkSync(outsideTarget, join(project, CLAUDE_SETTINGS_PATH));
      unlinkSync(join(project, GEMINI_SETTINGS_PATH));

      const missingFiles = runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        hasLefthook: () => false,
      });
      for (const relPath of [
        CLAUDE_MD_PATH,
        CLAUDE_SETTINGS_PATH,
        CODEX_HOOKS_PATH,
        GEMINI_SETTINGS_PATH,
      ]) {
        expect(missingFiles.problems).toContainEqual({
          file: relPath,
          line: 1,
          rule: 'doctor-adapter-missing',
          message: `${relPath} 에 필수 항목 파일 이 없다`,
        });
      }
    } finally {
      removeDir(outsideDir);
    }
  });

  it('validates and fixes .claude/skills/dh-* across symlinks, missing entries, wrong targets, and copy-fallback (D11)', async () => {
    const project = await initProject();
    const skillNames = claudeSkillNames();
    const targetSkill = skillNames[0];
    expect(targetSkill).toBeDefined();
    if (targetSkill === undefined) return;

    const skillsDir = join(project, CLAUDE_SKILLS_DIR);
    const skillFull = join(skillsDir, targetSkill);
    const expectedProblem = {
      file: claudeSkillLinkPath(targetSkill),
      line: 1,
      rule: 'doctor-claude-skill-link',
      message: `${claudeSkillLinkPath(targetSkill)} 가 .agents/skills/${targetSkill} 으로 가는 링크(또는 내장본과 같은 복사본)가 아니다. dh doctor --fix 로 다시 만든다`,
    };

    // Trailing slash in valid relative symlink target still passes.
    unlinkSync(skillFull);
    symlinkSync(`${claudeSkillLinkTarget(targetSkill)}/`, skillFull, 'dir');
    expect(
      runDoctor({ root: project, env: testEnv, bundlePath, hasLefthook: () => false }).hasError,
    ).toBe(false);

    // Missing skill link fails and --fix restores relative symlink.
    unlinkSync(skillFull);
    const missingOne = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(missingOne.hasError).toBe(true);
    expect(missingOne.problems).toContainEqual(expectedProblem);

    const fixedMissing = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
    });
    expect(fixedMissing.hasError).toBe(false);
    expect(lstatSync(skillFull).isSymbolicLink()).toBe(true);
    expect(readlinkSync(skillFull)).toBe(claudeSkillLinkTarget(targetSkill));

    // Wrong-target symlink fails and --fix restores canonical relative symlink.
    unlinkSync(skillFull);
    symlinkSync(`../../.agents/skills/wrong-skill`, skillFull, 'dir');
    const wrongTarget = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(wrongTarget.problems).toContainEqual(expectedProblem);

    const fixedWrong = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
    });
    expect(fixedWrong.hasError).toBe(false);
    expect(lstatSync(skillFull).isSymbolicLink()).toBe(true);
    expect(readlinkSync(skillFull)).toBe(claudeSkillLinkTarget(targetSkill));

    // Wrong-target symlink with failing symlink() falls back to copy directory.
    unlinkSync(skillFull);
    symlinkSync(`../../.agents/skills/wrong-skill`, skillFull, 'dir');
    const failingWrongSymlink = vi.fn(() => {
      throw new Error('EPERM: symlink not permitted');
    });
    const fixedWrongFallback = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
      symlink: failingWrongSymlink,
    });
    expect(fixedWrongFallback.hasError).toBe(false);
    expect(failingWrongSymlink).toHaveBeenCalledTimes(1);
    expect(lstatSync(skillFull).isSymbolicLink()).toBe(false);
    expect(lstatSync(skillFull).isDirectory()).toBe(true);

    // Missing .claude/skills directory reports doctor-claude-skill-link for every skill and --fix falls back to copy when symlink throws.
    rmSync(skillsDir, { recursive: true, force: true });
    const missingDir = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(missingDir.problems.filter((p) => p.rule === 'doctor-claude-skill-link')).toHaveLength(
      skillNames.length,
    );

    const failingSymlink = vi.fn(() => {
      throw new Error('EPERM: symlink not permitted');
    });
    const fixedFallback = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
      symlink: failingSymlink,
    });
    expect(fixedFallback.hasError).toBe(false);
    expect(failingSymlink).toHaveBeenCalledTimes(skillNames.length);
    for (const name of skillNames) {
      const entryPath = join(skillsDir, name);
      expect(lstatSync(entryPath).isSymbolicLink()).toBe(false);
      expect(lstatSync(entryPath).isDirectory()).toBe(true);
      for (const [relFile, content] of Object.entries(skillFilesFor(name))) {
        expect(readFileSync(join(entryPath, relFile), 'utf8')).toBe(content);
      }
    }

    // Valid copy directory passes and stays copy mode on subsequent --fix without calling symlink.
    const spySymlink = vi.fn((target: string, path: string) => {
      symlinkSync(target, path, 'dir');
    });
    const recheckCopy = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
      symlink: spySymlink,
    });
    expect(recheckCopy.hasError).toBe(false);
    expect(spySymlink).not.toHaveBeenCalled();
    expect(lstatSync(skillFull).isDirectory()).toBe(true);
  });

  it('handles unfolded regular files (core.symlinks=false), modified copy dirs, and case variants in .claude/skills/dh-*', async () => {
    const project = await initProject();
    const skillName = 'dh-run';
    const skillsDir = join(project, CLAUDE_SKILLS_DIR);
    const skillFull = join(skillsDir, skillName);
    const expectedFiles = skillFilesFor(skillName);
    const expectedProblem = {
      file: claudeSkillLinkPath(skillName),
      line: 1,
      rule: 'doctor-claude-skill-link',
      message: `${claudeSkillLinkPath(skillName)} 가 .agents/skills/${skillName} 으로 가는 링크(또는 내장본과 같은 복사본)가 아니다. dh doctor --fix 로 다시 만든다`,
    };

    // 1. Unfolded symlink regular file (core.symlinks=false checkout):
    // fails doctor, and --fix replaces with copy dir WITHOUT attempting symlink.
    unlinkSync(skillFull);
    writeFileSync(skillFull, claudeSkillLinkTarget(skillName), 'utf8');
    const unfoldedCheck = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(unfoldedCheck.problems).toContainEqual(expectedProblem);

    const symlinkMock = vi.fn((target: string, path: string) => {
      symlinkSync(target, path, 'dir');
    });
    const fixedUnfolded = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
      symlink: symlinkMock,
    });
    expect(fixedUnfolded.hasError).toBe(false);
    expect(symlinkMock).not.toHaveBeenCalled();
    expect(lstatSync(skillFull).isSymbolicLink()).toBe(false);
    expect(lstatSync(skillFull).isDirectory()).toBe(true);
    for (const [relFile, content] of Object.entries(expectedFiles)) {
      expect(readFileSync(join(skillFull, relFile), 'utf8')).toBe(content);
    }

    // 2. Modified copy directory cases: changed content, extra file, extra empty dir, symlink inside, missing file.
    const checkAndFixCopy = (): void => {
      const broken = runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        hasLefthook: () => false,
      });
      expect(broken.problems).toContainEqual(expectedProblem);

      symlinkMock.mockClear();
      const fixed = runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        fix: true,
        hasLefthook: () => false,
        symlink: symlinkMock,
      });
      expect(fixed.hasError).toBe(false);
      expect(symlinkMock).not.toHaveBeenCalled();
      expect(lstatSync(skillFull).isSymbolicLink()).toBe(false);
      expect(lstatSync(skillFull).isDirectory()).toBe(true);
      expect(readdirSync(skillFull)).toEqual(Object.keys(expectedFiles));
    };

    // Changed content
    writeFileSync(join(skillFull, 'SKILL.md'), 'tampered', 'utf8');
    checkAndFixCopy();

    // Extra file
    writeFileSync(join(skillFull, 'EXTRA.md'), 'extra', 'utf8');
    checkAndFixCopy();

    // Extra empty directory and extra non-empty subdirectory
    mkdirSync(join(skillFull, 'empty-sub'));
    checkAndFixCopy();

    mkdirSync(join(skillFull, 'nested-sub'));
    writeFileSync(join(skillFull, 'nested-sub', 'extra.md'), 'extra', 'utf8');
    checkAndFixCopy();

    // Symlink inside copy directory
    symlinkSync(join(project, 'AGENTS.md'), join(skillFull, 'link.md'));
    checkAndFixCopy();

    // Missing file
    unlinkSync(join(skillFull, 'SKILL.md'));
    checkAndFixCopy();

    // Case-mismatched file inside copy directory
    renameSync(join(skillFull, 'SKILL.md'), join(skillFull, 'skill.md'));
    checkAndFixCopy();

    // 3. Case-variant copy directory (.claude/skills/DH-RUN) -> normalizes to dh-run copy dir.
    const upperPath = join(skillsDir, 'DH-RUN');
    renameSync(skillFull, upperPath);
    const upperCopyCheck = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(upperCopyCheck.problems).toContainEqual(expectedProblem);

    symlinkMock.mockClear();
    const fixedUpperCopy = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
      symlink: symlinkMock,
    });
    expect(fixedUpperCopy.hasError).toBe(false);
    expect(symlinkMock).not.toHaveBeenCalled();
    expect(readdirSync(skillsDir)).toContain(skillName);
    expect(readdirSync(skillsDir)).not.toContain('DH-RUN');
    expect(lstatSync(skillFull).isDirectory()).toBe(true);

    // 3b. Case-variant unfolded regular file (.claude/skills/DH-RUN) -> normalizes to dh-run copy dir without attempting symlink.
    rmSync(skillFull, { recursive: true, force: true });
    writeFileSync(upperPath, claudeSkillLinkTarget(skillName), 'utf8');
    const upperFileCheck = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(upperFileCheck.problems).toContainEqual(expectedProblem);

    symlinkMock.mockClear();
    const fixedUpperFile = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
      symlink: symlinkMock,
    });
    expect(fixedUpperFile.hasError).toBe(false);
    expect(symlinkMock).not.toHaveBeenCalled();
    expect(readdirSync(skillsDir)).toContain(skillName);
    expect(readdirSync(skillsDir)).not.toContain('DH-RUN');
    expect(lstatSync(skillFull).isDirectory()).toBe(true);

    // 4. Case-variant symlink (.claude/skills/DH-RUN) -> normalizes to dh-run symlink.
    rmSync(skillFull, { recursive: true, force: true });
    symlinkSync(claudeSkillLinkTarget(skillName), upperPath, 'dir');
    const upperSymlinkCheck = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(upperSymlinkCheck.problems).toContainEqual(expectedProblem);

    const fixedUpperSymlink = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
    });
    expect(fixedUpperSymlink.hasError).toBe(false);
    expect(readdirSync(skillsDir)).toContain(skillName);
    expect(readdirSync(skillsDir)).not.toContain('DH-RUN');
    expect(lstatSync(skillFull).isSymbolicLink()).toBe(true);
    expect(readlinkSync(skillFull)).toBe(claudeSkillLinkTarget(skillName));
  });

  it('rejects --fix before mutating any file when .claude or .claude/skills fails pre-validation', async () => {
    const project = await initProject();
    const tamperedSkill = join(project, '.agents', 'skills', 'dh-change', 'SKILL.md');
    writeFileSync(tamperedSkill, 'still-tampered', 'utf8');

    const outsideDir = makeTempDir();
    try {
      // .claude is a symlink
      const claudeDir = join(project, '.claude');
      rmSync(claudeDir, { recursive: true, force: true });
      symlinkSync(outsideDir, claudeDir);

      const checkSymlink = runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        hasLefthook: () => false,
      });
      expect(
        checkSymlink.problems.filter((p) => p.rule === 'doctor-claude-skill-link'),
      ).toHaveLength(claudeSkillNames().length);

      expect(() =>
        runDoctor({
          root: project,
          env: testEnv,
          bundlePath,
          fix: true,
          hasLefthook: () => false,
        }),
      ).toThrow(/심볼릭 링크/);
      expect(readFileSync(tamperedSkill, 'utf8')).toBe('still-tampered');

      // .CLAUDE case mismatch
      unlinkSync(claudeDir);
      mkdirSync(join(project, '.CLAUDE'));
      expect(() =>
        runDoctor({
          root: project,
          env: testEnv,
          bundlePath,
          fix: true,
          hasLefthook: () => false,
        }),
      ).toThrow(/대소문자/);
      expect(readFileSync(tamperedSkill, 'utf8')).toBe('still-tampered');

      // .claude/skills is a regular file
      rmSync(join(project, '.CLAUDE'), { recursive: true, force: true });
      mkdirSync(claudeDir);
      writeFileSync(join(claudeDir, 'skills'), 'not-a-dir', 'utf8');
      expect(() =>
        runDoctor({
          root: project,
          env: testEnv,
          bundlePath,
          fix: true,
          hasLefthook: () => false,
        }),
      ).toThrow(/디렉터리가 아니다/);
      expect(readFileSync(tamperedSkill, 'utf8')).toBe('still-tampered');

      // .claude/skills/dh-run entry resolving outside realRoot (regular file & directory) or special file (FIFO)
      unlinkSync(join(claudeDir, 'skills'));
      mkdirSync(join(claudeDir, 'skills'));
      const skillFull = join(claudeDir, 'skills', 'dh-run');

      writeFileSync(skillFull, 'unfolded', 'utf8');
      expect(() =>
        runDoctor({
          root: project,
          env: testEnv,
          bundlePath,
          fix: true,
          hasLefthook: () => false,
          realpath: (fullPath) =>
            fullPath === skillFull
              ? join(outsideDir, 'escaped-file')
              : realpathSync.native(fullPath),
        }),
      ).toThrow(/저장소 루트 밖/);
      expect(readFileSync(tamperedSkill, 'utf8')).toBe('still-tampered');

      unlinkSync(skillFull);
      mkdirSync(skillFull);
      expect(() =>
        runDoctor({
          root: project,
          env: testEnv,
          bundlePath,
          fix: true,
          hasLefthook: () => false,
          realpath: (fullPath) =>
            fullPath === skillFull
              ? join(outsideDir, 'escaped-dir')
              : realpathSync.native(fullPath),
        }),
      ).toThrow(/저장소 루트 밖/);
      expect(readFileSync(tamperedSkill, 'utf8')).toBe('still-tampered');

      if (process.platform !== 'win32') {
        rmSync(skillFull, { recursive: true, force: true });
        execFileSync('mkfifo', [skillFull]);
        expect(() =>
          runDoctor({
            root: project,
            env: testEnv,
            bundlePath,
            fix: true,
            hasLefthook: () => false,
          }),
        ).toThrow(/특수 파일/);
        expect(readFileSync(tamperedSkill, 'utf8')).toBe('still-tampered');
        unlinkSync(skillFull);
      }
    } finally {
      removeDir(outsideDir);
    }
  });

  it('normalizes backslash skill symlink targets only on win32 and detects/fixes coexisting case variants without replacing symlinks', async () => {
    const project = await initProject();
    const skillName = 'dh-run';
    const skillsDir = join(project, CLAUDE_SKILLS_DIR);
    const skillFull = join(skillsDir, skillName);

    // Backslash symlink target is invalid on POSIX and repaired by --fix, but valid on win32.
    unlinkSync(skillFull);
    symlinkSync(`..\\..\\.agents\\skills\\${skillName}`, skillFull, 'dir');

    const posixCheck = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
      platform: 'linux',
    });
    expect(posixCheck.hasError).toBe(true);
    expect(posixCheck.problems.some((p) => p.file === claudeSkillLinkPath(skillName))).toBe(true);

    const win32Check = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
      platform: 'win32',
    });
    expect(win32Check.hasError).toBe(false);

    const posixFixed = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
      platform: 'linux',
    });
    expect(posixFixed.hasError).toBe(false);
    expect(readlinkSync(skillFull)).toBe(claudeSkillLinkTarget(skillName));

    // Coexisting case variant (e.g. Linux ext4 dh-run + DH-RUN) is reported by checkClaudeSkillLinks.
    const coexistingCheck = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
      readdirSkills: (dirPath) => [...readdirSync(dirPath), 'DH-RUN'],
    });
    expect(coexistingCheck.hasError).toBe(true);
    expect(coexistingCheck.problems.some((p) => p.file === claudeSkillLinkPath(skillName))).toBe(
      true,
    );

    // decideSkillFixAction keeps symlink mode when existingKind === 'symlink' even if a copy-mode case variant coexists.
    expect(decideSkillFixAction('symlink', true, true, true)).toBe('symlink-or-copy');
    expect(decideSkillFixAction('symlink', false, true, true)).toBe('symlink-or-copy');
    expect(decideSkillFixAction('missing', false, true, true)).toBe('copy');
    expect(decideSkillFixAction('missing', false, true, false)).toBe('symlink-or-copy');
    expect(decideSkillFixAction('dir', true, true, false)).toBe('copy');
    expect(decideSkillFixAction('file', false, true, false)).toBe('copy');

    // Defensive branches in planClaudeSkillFixes: unreadable readdirSkills (null), vanished entry (lstatSafe === null), and missing .claude/skills dir.
    const unreadableFix = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
      readdirSkills: () => null,
    });
    expect(unreadableFix.hasError).toBe(true);

    const vanishedEntryFix = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
      readdirSkills: (dirPath) => [...readdirSync(dirPath), 'DH-RUN-NONEXISTENT-CASE'],
    });
    expect(vanishedEntryFix.hasError).toBe(false);

    // Phantom case variant with exact case-insensitive match that vanishes before lstatSafe (covers doctor.ts:1414 on case-insensitive FS too)
    unlinkSync(skillFull);
    let readdirCalls = 0;
    const vanishedCaseMatchFix = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
      readdirSkills: (dirPath) => {
        readdirCalls += 1;
        const entries = readdirSync(dirPath);
        return readdirCalls === 1 ? [...entries, 'DH-RUN'] : entries;
      },
    });
    expect(vanishedCaseMatchFix.hasError).toBe(false);
    expect(lstatSync(skillFull).isSymbolicLink()).toBe(true);

    // Missing .claude/skills directory is recreated cleanly on --fix (ancestor.exists === false)
    rmSync(skillsDir, { recursive: true, force: true });
    const recreatedSkills = runDoctor({
      root: project,
      env: testEnv,
      bundlePath,
      fix: true,
      hasLefthook: () => false,
    });
    expect(recreatedSkills.hasError).toBe(false);
    expect(lstatSync(skillFull).isSymbolicLink()).toBe(true);
  });

  it('rolls back and cleans up temporary paths when rename fails during applySkillCopyDir, applySkillFix, and writeAtomically', async () => {
    const project = await initProject();
    const skillName = 'dh-run';
    const skillsDir = join(project, CLAUDE_SKILLS_DIR);
    const skillFull = join(skillsDir, skillName);

    // 1. Existing copy dir: backup rename succeeds, replacement rename fails -> restores backup dir and removes tmpDir.
    unlinkSync(skillFull);
    mkdirSync(skillFull, { recursive: true });
    writeFileSync(join(skillFull, 'SKILL.md'), 'original-copy-content', 'utf8');

    expect(() =>
      runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        fix: true,
        hasLefthook: () => false,
        rename: (oldPath, newPath) => {
          if (oldPath.includes('.dh-tmp-skill-') && newPath === skillFull) {
            throw new Error('EACCES: simulated replace failure');
          }
          renameSync(oldPath, newPath);
        },
      }),
    ).toThrow(/simulated replace failure/);
    expect(readFileSync(join(skillFull, 'SKILL.md'), 'utf8')).toBe('original-copy-content');
    expect(readdirSync(skillsDir).some((name) => name.startsWith('.dh-tmp-'))).toBe(false);

    // 2. Existing copy dir: both replacement rename AND backup restore rename fail -> cleans up tmpDir and rethrows.
    expect(() =>
      runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        fix: true,
        hasLefthook: () => false,
        rename: (oldPath, newPath) => {
          if (oldPath.includes('.dh-tmp-skill-') && newPath === skillFull) {
            throw new Error('simulated replace failure 2');
          }
          if (oldPath.includes('.dh-tmp-old-') && newPath === skillFull) {
            throw new Error('simulated restore failure');
          }
          renameSync(oldPath, newPath);
        },
      }),
    ).toThrow(/simulated replace failure 2/);
    for (const entry of readdirSync(skillsDir)) {
      if (entry.startsWith('.dh-tmp-old-')) {
        rmSync(join(skillsDir, entry), { recursive: true, force: true });
      }
    }
    expect(readdirSync(skillsDir).some((name) => name.startsWith('.dh-tmp-skill-'))).toBe(false);

    // 3. applySkillFix when symlink succeeds but rename onto destPath fails -> cleans up tmpSymlink and rethrows.
    expect(() =>
      runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        fix: true,
        hasLefthook: () => false,
        rename: (oldPath, newPath) => {
          if (oldPath.includes('.dh-tmp-skill-') && newPath === skillFull) {
            throw new Error('EXDEV: simulated symlink rename failure');
          }
          renameSync(oldPath, newPath);
        },
      }),
    ).toThrow(/simulated symlink rename failure/);
    expect(readdirSync(skillsDir).some((name) => name.startsWith('.dh-tmp-'))).toBe(false);

    // 4. writeAtomically failure cleans up temp file and rethrows.
    const skillMdPath = join(project, '.agents', 'skills', 'dh-change', 'SKILL.md');
    writeFileSync(skillMdPath, 'tampered', 'utf8');
    expect(() =>
      runDoctor({
        root: project,
        env: testEnv,
        bundlePath,
        fix: true,
        hasLefthook: () => false,
        rename: (oldPath, newPath) => {
          if (newPath === skillMdPath) {
            throw new Error('EIO: simulated atomic write failure');
          }
          renameSync(oldPath, newPath);
        },
      }),
    ).toThrow(/simulated atomic write failure/);
    expect(
      readdirSync(join(project, '.agents', 'skills', 'dh-change')).some((name) =>
        name.startsWith('.dh-tmp-'),
      ),
    ).toBe(false);
  });
});
