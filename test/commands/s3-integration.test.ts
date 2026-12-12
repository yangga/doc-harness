import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CONFIG_PATH, defaultConfig, type ProjectCheck } from '../../src/checks/config.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import {
  BUNDLE_DEST_PATH,
  GITIGNORE_END_MARKER,
  GITIGNORE_START_MARKER,
  MANIFEST_PATH,
  gitignoreBlock,
  harnessOwnedFiles,
  projectTemplateFiles,
  sha256Hex,
} from '../../src/commands/harness-files.ts';
import {
  commitAll,
  git,
  initRepo,
  makeTempDir,
  removeDir,
  testEnv,
  writeFile,
} from '../helpers/git.ts';

const BUNDLE_V1_CONTENT = '#!/usr/bin/env node\nexport const sentinel = "dh-s3-v1";\n';
const BUNDLE_V2_CONTENT = '#!/usr/bin/env node\nexport const sentinel = "dh-s3-v2";\n';
const GIT_HOOKS_WARNING_LINE =
  '.:1 doctor-git-hooks git 훅이 걸려 있지 않다(경고). lefthook 을 설치하고 lefthook install 을 실행한다\n';
const NO_COMMITS_SKIP_LINE = 'dh: base registry comparison skipped (no-commits)\n';
const FULL_CHECK_TIMEOUT_MS = 20_000;

interface CliResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

let workspace = '';
let sourceBundlePath = '';

async function runCli(
  cwd: string,
  argv: readonly string[],
  overrides?: {
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly bundlePath?: string;
  },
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
    bundlePath: overrides?.bundlePath ?? sourceBundlePath,
  };
  const code = await run(argv, io);
  return { code, out, err };
}

function hashDirectorySnapshot(
  dirRoot: string,
  options?: { readonly includeGit?: boolean },
): Record<string, string> {
  const includeGit = options?.includeGit === true;
  const snapshot: Record<string, string> = {};
  const walk = (rel: string): void => {
    const dir = rel === '' ? dirRoot : join(dirRoot, rel);
    const entries = readdirSync(dir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (rel !== '' && entries.length === 0) {
      snapshot[`${rel}/`] = '<empty-dir>';
      return;
    }
    for (const entry of entries) {
      if (!includeGit && entry === '.git') continue;
      const next = rel === '' ? entry : `${rel}/${entry}`;
      const fullPath = join(dirRoot, next);
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        snapshot[next] = '<symlink>';
      } else if (stat.isDirectory()) {
        walk(next);
      } else {
        snapshot[next] = createHash('sha256').update(readFileSync(fullPath)).digest('hex');
      }
    }
  };
  walk('');
  return snapshot;
}

function writeConfigChecks(projectRoot: string, checks: readonly ProjectCheck[]): void {
  writeFile(projectRoot, CONFIG_PATH, `${JSON.stringify({ ...defaultConfig, checks }, null, 2)}\n`);
}

beforeEach(() => {
  workspace = makeTempDir();
  sourceBundlePath = join(workspace, 'source-dh.mjs');
  writeFileSync(sourceBundlePath, BUNDLE_V1_CONTENT, 'utf8');
});

afterEach(() => {
  removeDir(workspace);
});

describe('S3 integration and acceptance criteria', () => {
  it(
    '1. passes init -> doctor -> check on an empty directory with only the git-hooks warning and empty stdout',
    async () => {
      const projectDir = join(workspace, 'empty-project');
      mkdirSync(projectDir);

      const initRes = await runCli(workspace, ['init', projectDir]);
      expect(initRes.code).toBe(ExitCode.ok);
      expect(initRes.err).toBe('');

      const installedBundle = join(projectDir, BUNDLE_DEST_PATH);
      const doctorRes = await runCli(projectDir, ['doctor'], { bundlePath: installedBundle });
      expect(doctorRes).toEqual({
        code: ExitCode.ok,
        out: '',
        err: GIT_HOOKS_WARNING_LINE,
      });

      const preCommitCheck = await runCli(projectDir, ['check'], { bundlePath: installedBundle });
      expect(preCommitCheck).toEqual({
        code: ExitCode.ok,
        out: '',
        err: `${NO_COMMITS_SKIP_LINE}${GIT_HOOKS_WARNING_LINE}`,
      });

      commitAll(projectDir, 'chore: initialize doc-harness');

      const checkRes = await runCli(projectDir, ['check'], { bundlePath: installedBundle });
      expect(checkRes).toEqual({
        code: ExitCode.ok,
        out: '',
        err: GIT_HOOKS_WARNING_LINE,
      });
    },
    FULL_CHECK_TIMEOUT_MS,
  );

  it(
    '2. succeeds with existing README.md, LICENSE, and .gitignore while preserving content and appending the marker block',
    async () => {
      const projectDir = join(workspace, 'existing-meta');
      mkdirSync(projectDir);
      const readme = '# Sample Project\n';
      const license = 'MIT License\n';
      const existingGitignore = 'node_modules/\ndist/\n';

      writeFile(projectDir, 'README.md', readme);
      writeFile(projectDir, 'LICENSE', license);
      writeFile(projectDir, '.gitignore', existingGitignore);

      const initRes = await runCli(workspace, ['init', projectDir]);
      expect(initRes.code).toBe(ExitCode.ok);
      expect(initRes.err).toBe('');

      expect(readFileSync(join(projectDir, 'README.md'), 'utf8')).toBe(readme);
      expect(readFileSync(join(projectDir, 'LICENSE'), 'utf8')).toBe(license);

      const mergedGitignore = readFileSync(join(projectDir, '.gitignore'), 'utf8');
      expect(mergedGitignore).toBe(`${existingGitignore}\n${gitignoreBlock()}`);
      expect(mergedGitignore.startsWith(existingGitignore)).toBe(true);
      expect(mergedGitignore).toContain(GITIGNORE_START_MARKER);
      expect(mergedGitignore).toContain(GITIGNORE_END_MARKER);

      commitAll(projectDir, 'chore: initialize doc-harness');
      const installedBundle = join(projectDir, BUNDLE_DEST_PATH);
      expect(await runCli(projectDir, ['check'], { bundlePath: installedBundle })).toEqual({
        code: ExitCode.ok,
        out: '',
        err: GIT_HOOKS_WARNING_LINE,
      });
    },
    FULL_CHECK_TIMEOUT_MS,
  );

  it('3. fails with exit 1 on existing AGENTS.md, reports the conflict on stderr, and leaves disk untouched', async () => {
    const projectDir = join(workspace, 'conflict-agents');
    mkdirSync(projectDir);
    writeFile(projectDir, 'AGENTS.md', '# Custom Agents\n');
    writeFile(projectDir, 'README.md', '# Existing Readme\n');

    const before = hashDirectorySnapshot(projectDir, { includeGit: true });

    const initRes = await runCli(workspace, ['init', projectDir]);
    expect(initRes.code).toBe(ExitCode.violation);
    expect(initRes.out).toBe('');
    expect(initRes.err).toContain('AGENTS.md');

    expect(hashDirectorySnapshot(projectDir, { includeGit: true })).toEqual(before);
    expect(existsSync(join(projectDir, '.git'))).toBe(false);
  });

  it('4. rejects init inside a subdirectory of another git repository without modifying disk', async () => {
    const outerRepo = join(workspace, 'outer-repo');
    mkdirSync(outerRepo);
    initRepo(outerRepo);
    writeFile(outerRepo, 'README.md', '# Outer Repo\n');
    commitAll(outerRepo, 'outer init');

    const existingSubdir = join(outerRepo, 'packages', 'child');
    mkdirSync(existingSubdir, { recursive: true });
    const missingSubdir = join(outerRepo, 'packages', 'new-child');

    const before = hashDirectorySnapshot(outerRepo);

    const existingRes = await runCli(workspace, ['init', existingSubdir]);
    expect(existingRes.code).toBe(ExitCode.violation);
    expect(existingRes.out).toBe('');
    expect(existingRes.err).toContain('하위 디렉터리');
    expect(existsSync(join(existingSubdir, '.git'))).toBe(false);
    expect(hashDirectorySnapshot(outerRepo)).toEqual(before);

    const missingRes = await runCli(workspace, ['init', missingSubdir]);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain('하위 디렉터리');
    expect(existsSync(missingSubdir)).toBe(false);
    expect(hashDirectorySnapshot(outerRepo)).toEqual(before);
    expect(git(outerRepo, 'status', '--porcelain')).toBe('');
  });

  it('5. detects a one-character change in .agents/skills/dh-run/SKILL.md via doctor and recovers via doctor --fix', async () => {
    const projectDir = join(workspace, 'skill-drift');
    mkdirSync(projectDir);
    expect((await runCli(workspace, ['init', projectDir])).code).toBe(ExitCode.ok);

    const installedBundle = join(projectDir, BUNDLE_DEST_PATH);
    const skillRelPath = '.agents/skills/dh-run/SKILL.md';
    const expectedSkill = harnessOwnedFiles()[skillRelPath];
    expect(expectedSkill).toBeDefined();
    if (expectedSkill === undefined) return;

    const skillFullPath = join(projectDir, skillRelPath);
    writeFileSync(skillFullPath, `${expectedSkill}!`, 'utf8');

    const failedDoctor = await runCli(projectDir, ['doctor'], { bundlePath: installedBundle });
    expect(failedDoctor.code).toBe(ExitCode.violation);
    expect(failedDoctor.out).toBe('');
    expect(failedDoctor.err).toContain(
      `${skillRelPath}:1 doctor-harness-file-changed ${skillRelPath} 가 내장본과 다르다. dh doctor --fix 로 되돌린다\n`,
    );

    const fixRes = await runCli(projectDir, ['doctor', '--fix'], { bundlePath: installedBundle });
    expect(fixRes).toEqual({
      code: ExitCode.ok,
      out: '',
      err: GIT_HOOKS_WARNING_LINE,
    });
    expect(readFileSync(skillFullPath, 'utf8')).toBe(expectedSkill);

    const passedDoctor = await runCli(projectDir, ['doctor'], { bundlePath: installedBundle });
    expect(passedDoctor).toEqual({
      code: ExitCode.ok,
      out: '',
      err: GIT_HOOKS_WARNING_LINE,
    });
  });

  it('6. leaves no substitution variables in project templates while preserving {{...}} in installed docs/policies/_template/**', async () => {
    const embeddedProjectTemplates = projectTemplateFiles();
    expect(Object.keys(embeddedProjectTemplates).length).toBeGreaterThan(0);
    for (const [relPath, content] of Object.entries(embeddedProjectTemplates)) {
      expect(content, `templates/project/${relPath} must not contain '{{'`).not.toContain('{{');
      expect(content, `templates/project/${relPath} must not contain '}}'`).not.toContain('}}');
    }
    expect(gitignoreBlock()).not.toContain('{{');
    expect(gitignoreBlock()).not.toContain('}}');

    const projectDir = join(workspace, 'template-vars');
    mkdirSync(projectDir);
    expect((await runCli(workspace, ['init', projectDir])).code).toBe(ExitCode.ok);

    for (const relPath of [...Object.keys(embeddedProjectTemplates), '.gitignore']) {
      const installed = readFileSync(join(projectDir, relPath), 'utf8');
      expect(installed, `${relPath} must not contain '{{'`).not.toContain('{{');
      expect(installed, `${relPath} must not contain '}}'`).not.toContain('}}');
    }

    const expectedPolicyTemplates = Object.entries(harnessOwnedFiles()).filter(([path]) =>
      path.startsWith('docs/policies/_template/'),
    );
    expect(expectedPolicyTemplates.map(([path]) => path)).toEqual([
      'docs/policies/_template/decisions/policy.md',
      'docs/policies/_template/policy.md',
      'docs/policies/_template/questions/policy.md',
    ]);

    for (const [relPath, expectedContent] of expectedPolicyTemplates) {
      const installed = readFileSync(join(projectDir, relPath), 'utf8');
      expect(installed).toBe(expectedContent);
      expect(installed).toContain('{{KEY}}');
      expect(installed).toContain('{{TITLE}}');
    }
    expect(readFileSync(join(projectDir, 'docs/policies/_template/policy.md'), 'utf8')).toContain(
      '{{규칙}}',
    );
    expect(
      readFileSync(join(projectDir, 'docs/policies/_template/questions/policy.md'), 'utf8'),
    ).toContain('{{질문}}');
  });

  it(
    '7a. evaluates failing config.checks with fast: false (skipped in --fast, fails in full check)',
    async () => {
      const projectDir = join(workspace, 'checks-fast-false');
      mkdirSync(projectDir);
      expect((await runCli(workspace, ['init', projectDir])).code).toBe(ExitCode.ok);
      commitAll(projectDir, 'chore: initialize doc-harness');
      const installedBundle = join(projectDir, BUNDLE_DEST_PATH);

      writeConfigChecks(projectDir, [
        { name: 'slow-only', run: 'echo slow-failure && exit 1', fast: false },
      ]);

      expect(
        await runCli(projectDir, ['check', '--fast'], { bundlePath: installedBundle }),
      ).toEqual({
        code: ExitCode.ok,
        out: '',
        err: '',
      });

      const slowFull = await runCli(projectDir, ['check'], { bundlePath: installedBundle });
      expect(slowFull.code).toBe(ExitCode.violation);
      expect(slowFull.out).toBe('');
      expect(slowFull.err).toContain('dh: check "slow-only" failed (exit 1)\nslow-failure\n');
    },
    FULL_CHECK_TIMEOUT_MS,
  );

  it(
    '7b. evaluates failing config.checks with fast: true (fails in both --fast and full check)',
    async () => {
      const projectDir = join(workspace, 'checks-fast-true');
      mkdirSync(projectDir);
      expect((await runCli(workspace, ['init', projectDir])).code).toBe(ExitCode.ok);
      commitAll(projectDir, 'chore: initialize doc-harness');
      const installedBundle = join(projectDir, BUNDLE_DEST_PATH);

      writeConfigChecks(projectDir, [
        { name: 'fast-and-full', run: 'echo fast-failure && exit 1', fast: true },
      ]);

      const fastRun = await runCli(projectDir, ['check', '--fast'], {
        bundlePath: installedBundle,
      });
      expect(fastRun).toEqual({
        code: ExitCode.violation,
        out: '',
        err: 'dh: check "fast-and-full" failed (exit 1)\nfast-failure\n',
      });

      const fullRun = await runCli(projectDir, ['check'], { bundlePath: installedBundle });
      expect(fullRun.code).toBe(ExitCode.violation);
      expect(fullRun.out).toBe('');
      expect(fullRun.err).toContain('dh: check "fast-and-full" failed (exit 1)\nfast-failure\n');
    },
    FULL_CHECK_TIMEOUT_MS,
  );

  it(
    '8. runs full S2+S3 workflow from init to change close and verifies bundle replacement with doctor --fix',
    async () => {
      const projectDir = join(workspace, 's2-s3-flow');
      mkdirSync(projectDir);
      expect((await runCli(workspace, ['init', projectDir])).code).toBe(ExitCode.ok);
      commitAll(projectDir, 'chore: initialize doc-harness');
      git(projectDir, 'switch', '-q', '-c', 'feat/greeting');

      const installedBundle = join(projectDir, BUNDLE_DEST_PATH);

      const domainRes = await runCli(
        projectDir,
        ['domain', 'add', 'GREET', 'greeting', '--name', '인사말'],
        { bundlePath: installedBundle },
      );
      expect(domainRes.code).toBe(ExitCode.ok);

      const changeRes = await runCli(
        projectDir,
        ['change', 'new', 'add-greeting', '--title', '인사말 정책 추가'],
        { bundlePath: installedBundle },
      );
      expect(changeRes.code).toBe(ExitCode.ok);
      const changeId = changeRes.out.trim();
      expect(changeId).toMatch(/^\d{4}-\d{2}-\d{2}-add-greeting$/);

      const policyRes = await runCli(
        projectDir,
        [
          'policy',
          'new',
          'GREET',
          'greeting-format',
          '--title',
          '인사말 형식',
          '--change',
          changeId,
        ],
        { bundlePath: installedBundle },
      );
      expect(policyRes.code).toBe(ExitCode.ok);
      expect(policyRes.out.trim()).toBe('GREET-001');

      const draftCheckFast = await runCli(projectDir, ['check', '--fast'], {
        bundlePath: installedBundle,
      });
      expect(draftCheckFast).toEqual({
        code: ExitCode.ok,
        out: '',
        err: '',
      });

      const decideRes = await runCli(
        projectDir,
        [
          'policy',
          'decide',
          'GREET-001',
          '--decision',
          '인사말은 안녕으로 시작한다',
          '--decider',
          '홍길동',
          '--reason',
          '응답 형식을 일관되게 유지한다',
          '--question',
          '1',
        ],
        { bundlePath: installedBundle },
      );
      expect(decideRes.code).toBe(ExitCode.ok);

      writeFile(
        projectDir,
        'docs/draft-policies/greeting/greeting-format.md',
        [
          '# GREET-001. 인사말 형식',
          '',
          '- 키: GREET-001',
          '- 상태: 초안',
          '- 영역: GREET (인사말)',
          '- 미결 질문: [미결 질문](questions/greeting-format.md)',
          '- 결정 기록: [결정 기록](decisions/greeting-format.md)',
          '',
          '## 목적',
          '',
          '사용자에게 반환하는 인사말 문자열의 접두사 형식을 고정한다.',
          '',
          '## 적용 범위',
          '',
          '- 대상: 인사말 생성 함수',
          '- 제외: 없음',
          '',
          '## 규칙',
          '',
          '1. 인사말 문자열은 "안녕, " 으로 시작하고 뒤에 이름을 붙인다.',
          '',
          '## 근거',
          '',
          '결정 기록의 합의에 따라 단일 인사말 형식을 사용한다.',
          '',
          '## 강제 수단',
          '',
          '| 규칙 | 수단 |',
          '| ---- | ---- |',
          '| 1 | 단위 테스트 |',
          '',
        ].join('\n'),
      );

      writeFile(
        projectDir,
        `docs/changes/${changeId}/proposal.md`,
        [
          '# 인사말 정책 추가',
          '',
          '## 배경',
          '',
          '인사말 형식을 정책으로 고정한다.',
          '',
          '## 변경 내용',
          '',
          'GREET-001 정책을 추가하고 구현한다.',
          '',
          '## 범위 밖',
          '',
          '없음',
          '',
        ].join('\n'),
      );
      writeFile(
        projectDir,
        `docs/changes/${changeId}/tasks.md`,
        ['# 인사말 정책 추가 할 일', '', '- [x] 인사말 정책과 구현을 맞춘다.', ''].join('\n'),
      );

      const approveRes = await runCli(projectDir, ['policy', 'approve', 'GREET-001'], {
        bundlePath: installedBundle,
      });
      expect(approveRes.code).toBe(ExitCode.ok);

      writeFile(
        projectDir,
        'src/greet.ts',
        '// policy:GREET-001\nexport function greet(name: string): string {\n  return `안녕, ${name}`;\n}\n',
      );
      writeFile(
        projectDir,
        'src/greet.test.ts',
        '// policy:GREET-001\nexport const verified = true;\n',
      );

      const closeRes = await runCli(projectDir, ['change', 'close', changeId], {
        bundlePath: installedBundle,
      });
      expect(closeRes.code).toBe(ExitCode.ok);
      expect(existsSync(join(projectDir, 'docs/policies/greeting/greeting-format.md'))).toBe(true);
      expect(existsSync(join(projectDir, `docs/changes/archive/${changeId}/change.json`))).toBe(
        true,
      );

      const fullCheck = await runCli(projectDir, ['check'], { bundlePath: installedBundle });
      expect(fullCheck).toEqual({
        code: ExitCode.ok,
        out: '',
        err: GIT_HOOKS_WARNING_LINE,
      });

      const mergeGateCheck = await runCli(projectDir, ['check', '--fast', '--gate', 'merge'], {
        bundlePath: installedBundle,
      });
      expect(mergeGateCheck).toEqual({
        code: ExitCode.ok,
        out: '',
        err: '',
      });

      writeFileSync(installedBundle, BUNDLE_V2_CONTENT, { mode: 0o755 });

      const upgradedDoctorFail = await runCli(projectDir, ['doctor'], {
        bundlePath: installedBundle,
      });
      expect(upgradedDoctorFail.code).toBe(ExitCode.violation);
      expect(upgradedDoctorFail.out).toBe('');
      expect(upgradedDoctorFail.err).toMatch(
        new RegExp(
          `${MANIFEST_PATH}:\\d+ doctor-harness-file-changed manifest\\.json 의 dhSha256 가 실행 중인 번들과 다르다\\. dh doctor --fix 로 다시 쓴다\\n`,
        ),
      );

      const upgradedFix = await runCli(projectDir, ['doctor', '--fix'], {
        bundlePath: installedBundle,
      });
      expect(upgradedFix).toEqual({
        code: ExitCode.ok,
        out: '',
        err: GIT_HOOKS_WARNING_LINE,
      });
      expect(readFileSync(join(projectDir, MANIFEST_PATH), 'utf8')).toContain(
        sha256Hex(Buffer.from(BUNDLE_V2_CONTENT, 'utf8')),
      );

      const upgradedDoctorPass = await runCli(projectDir, ['doctor'], {
        bundlePath: installedBundle,
      });
      expect(upgradedDoctorPass).toEqual({
        code: ExitCode.ok,
        out: '',
        err: GIT_HOOKS_WARNING_LINE,
      });
    },
    FULL_CHECK_TIMEOUT_MS,
  );
});
