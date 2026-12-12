import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { sourceCommit, version } from '../../src/build-info.ts';
import { CONFIG_PATH, defaultConfig, type Config } from '../../src/checks/config.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import {
  BUNDLE_DEST_PATH,
  GITIGNORE_END_MARKER,
  GITIGNORE_START_MARKER,
  MANIFEST_PATH,
  TS_PNPM_CHECKS,
  TS_PNPM_PROTECTED_PATHS,
  harnessOwnedFiles,
  stackTemplateFiles,
} from '../../src/commands/harness-files.ts';
import { commitAll, git, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const GIT_HOOKS_WARNING_LINE =
  '.:1 doctor-git-hooks git 훅이 걸려 있지 않다(경고). lefthook 을 설치하고 lefthook install 을 실행한다\n';
const LIFECYCLE_TIMEOUT_MS = 20_000;

interface CliResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

function buildTestEnv(): Readonly<Record<string, string | undefined>> {
  const nodeBinDir = dirname(process.execPath);
  const existingPath = testEnv.PATH ?? '';
  const pathValue = existingPath === '' ? nodeBinDir : `${nodeBinDir}:${existingPath}`;
  return { ...testEnv, PATH: pathValue };
}

function readJsonObject(fullPath: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(fullPath, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Expected JSON object in ${fullPath}`);
  }
  return Object.fromEntries(Object.entries(parsed));
}

describe('ts-pnpm stack S6 lifecycle integration', () => {
  let workspace = '';
  let sourceBundlePath = '';
  const cliEnv = buildTestEnv();

  async function runCli(
    cwd: string,
    argv: readonly string[],
    bundlePath: string = sourceBundlePath,
  ): Promise<CliResult> {
    let out = '';
    let err = '';
    const io: Io = {
      cwd,
      env: cliEnv,
      stdout: (text) => {
        out += text;
      },
      stderr: (text) => {
        err += text;
      },
      bundlePath,
    };
    const code = await run(argv, io);
    return { code, out, err };
  }

  beforeAll(async () => {
    workspace = makeTempDir();
    sourceBundlePath = join(workspace, 'source-dh.mjs');
    await build({
      entryPoints: [join(process.cwd(), 'src/main.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      charset: 'utf8',
      banner: { js: '#!/usr/bin/env node' },
      outfile: sourceBundlePath,
      define: {
        __DH_VERSION__: JSON.stringify(version),
        __DH_SOURCE_COMMIT__: JSON.stringify(sourceCommit),
      },
    });
    chmodSync(sourceBundlePath, 0o755);
  }, LIFECYCLE_TIMEOUT_MS);

  afterAll(() => {
    if (workspace !== '') {
      removeDir(workspace);
    }
  });

  it(
    'runs init --stack ts-pnpm through doctor recovery, policy lifecycle, ts-missing-term glossary gate, change close, and full check',
    async () => {
      const projectDir = join(workspace, 'ts-pnpm-lifecycle');
      mkdirSync(projectDir);

      // 1. init --stack ts-pnpm 및 manifest/config/.gitignore/스택 템플릿 검증
      const initRes = await runCli(workspace, ['init', projectDir, '--stack', 'ts-pnpm']);
      expect(initRes.code, initRes.err).toBe(ExitCode.ok);
      expect(initRes.err).toBe('');

      const manifest = readJsonObject(join(projectDir, MANIFEST_PATH));
      expect(manifest.stack).toBe('ts-pnpm');

      const initialConfig = readJsonObject(join(projectDir, CONFIG_PATH));
      expect(initialConfig.protectedPaths).toEqual([...TS_PNPM_PROTECTED_PATHS]);
      expect(initialConfig.protectedPaths).toHaveLength(8);
      expect(initialConfig.checks).toEqual([...TS_PNPM_CHECKS]);
      expect(TS_PNPM_CHECKS.filter((check) => check.fast).map((check) => check.name)).toEqual([
        'typecheck',
        'lint',
        'deps',
        'glossary',
      ]);
      expect(TS_PNPM_CHECKS.filter((check) => !check.fast).map((check) => check.name)).toEqual([
        'format',
        'knip',
        'type-coverage',
        'test',
      ]);

      const gitignore = readFileSync(join(projectDir, '.gitignore'), 'utf8');
      expect(gitignore).toContain(GITIGNORE_START_MARKER);
      expect(gitignore).toContain(GITIGNORE_END_MARKER);
      expect(gitignore).toContain('.claude/settings.local.json\n');
      expect(gitignore).toContain('node_modules\n');
      expect(gitignore).toContain('coverage\n');
      expect(gitignore).toContain('dist\n');

      const expectedStackTemplates = Object.keys(stackTemplateFiles('ts-pnpm'));
      expect(expectedStackTemplates).toHaveLength(11);
      for (const relPath of expectedStackTemplates) {
        expect(existsSync(join(projectDir, relPath)), `${relPath} should exist`).toBe(true);
      }
      const ciWorkflow = readFileSync(join(projectDir, '.github/workflows/check.yml'), 'utf8');
      expect(ciWorkflow).toContain('pnpm/action-setup@v4');
      expect(ciWorkflow).toContain('pnpm install --frozen-lockfile');

      const installedBundle = join(projectDir, BUNDLE_DEST_PATH);

      // 2. doctor 통과 -> 스킬 변조 후 실패 -> doctor --fix 복구 및 manifest stack 보존
      const initialDoctor = await runCli(projectDir, ['doctor'], installedBundle);
      expect(initialDoctor).toEqual({
        code: ExitCode.ok,
        out: '',
        err: GIT_HOOKS_WARNING_LINE,
      });

      const skillRelPath = '.agents/skills/dh-run/SKILL.md';
      const expectedSkill = harnessOwnedFiles()[skillRelPath];
      expect(expectedSkill).toBeDefined();
      if (expectedSkill === undefined) return;
      writeFileSync(join(projectDir, skillRelPath), `${expectedSkill}!`, 'utf8');

      const tamperedDoctor = await runCli(projectDir, ['doctor'], installedBundle);
      expect(tamperedDoctor.code).toBe(ExitCode.violation);
      expect(tamperedDoctor.out).toBe('');
      expect(tamperedDoctor.err).toContain(`${skillRelPath}:1 doctor-harness-file-changed`);

      const fixedDoctor = await runCli(projectDir, ['doctor', '--fix'], installedBundle);
      expect(fixedDoctor).toEqual({
        code: ExitCode.ok,
        out: '',
        err: GIT_HOOKS_WARNING_LINE,
      });
      expect(readFileSync(join(projectDir, skillRelPath), 'utf8')).toBe(expectedSkill);
      expect(readJsonObject(join(projectDir, MANIFEST_PATH)).stack).toBe('ts-pnpm');

      // 3. 초기 main 커밋 후 기능 브랜치 생성
      commitAll(projectDir, 'chore: initialize doc-harness with ts-pnpm');
      git(projectDir, 'switch', '-q', '-c', 'feat/greeting');

      // 4. domain add -> change new -> policy new
      const domainRes = await runCli(
        projectDir,
        ['domain', 'add', 'GREET', 'greeting', '--name', '인사말'],
        installedBundle,
      );
      expect(domainRes.code, domainRes.err).toBe(ExitCode.ok);

      const changeRes = await runCli(
        projectDir,
        ['change', 'new', 'add-greeting', '--title', '인사말 정책 추가'],
        installedBundle,
      );
      expect(changeRes.code, changeRes.err).toBe(ExitCode.ok);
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
        installedBundle,
      );
      expect(policyRes.code, policyRes.err).toBe(ExitCode.ok);
      expect(policyRes.out.trim()).toBe('GREET-001');

      // 5. AI 결정자(Claude) 거부 -> 사람 결정자(홍길동) 통과 -> 본문/변경 작성 -> policy approve
      const aiDecideRes = await runCli(
        projectDir,
        [
          'policy',
          'decide',
          'GREET-001',
          '--decision',
          '인사말은 안녕으로 시작한다',
          '--decider',
          'Claude',
          '--reason',
          '자동 결정 시도',
          '--question',
          '1',
        ],
        installedBundle,
      );
      expect(aiDecideRes.code).toBe(ExitCode.violation);
      expect(aiDecideRes.out).toBe('');
      expect(aiDecideRes.err).toContain('Claude');

      const humanDecideRes = await runCli(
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
        installedBundle,
      );
      expect(humanDecideRes.code, humanDecideRes.err).toBe(ExitCode.ok);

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
          '사용자에게 반환하는 인사말 결과 객체의 메시지 접두사 형식을 고정한다.',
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
          'GREET-001 정책을 추가하고 GreetingResult 타입과 greet 함수를 구현한다.',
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
        ['# 인사말 정책 추가 할 일', '', '- [x] 인사말 정책과 구현, 용어집을 맞춘다.', ''].join(
          '\n',
        ),
      );

      const approveRes = await runCli(
        projectDir,
        ['policy', 'approve', 'GREET-001'],
        installedBundle,
      );
      expect(approveRes.code, approveRes.err).toBe(ExitCode.ok);

      // 6. 구현 파일(src/greet.ts) 및 테스트 파일(src/greet.test.ts) 작성
      writeFile(
        projectDir,
        'src/greet.ts',
        [
          '// policy:GREET-001',
          'export interface GreetingResult {',
          '  readonly message: string;',
          '}',
          '',
          'export function greet(name: string): GreetingResult {',
          '  return { message: `안녕, ${name}` };',
          '}',
          '',
        ].join('\n'),
      );
      writeFile(
        projectDir,
        'src/greet.test.ts',
        [
          '// policy:GREET-001',
          "import { greet } from './greet.ts';",
          '',
          "export const sampleGreeting = greet('세계');",
          '',
        ].join('\n'),
      );

      // 7. 용어집 미등록 상태에서 dh stack ts-pnpm glossary 실행 -> ts-missing-term 실패
      const glossaryFailRes = await runCli(
        projectDir,
        ['stack', 'ts-pnpm', 'glossary'],
        installedBundle,
      );
      expect(glossaryFailRes.code).toBe(ExitCode.violation);
      expect(glossaryFailRes.out).toBe('');
      expect(glossaryFailRes.err).toBe(
        'src/greet.ts:2 ts-missing-term 내보낸 타입 GreetingResult 이 docs/glossary/ 용어집의 코드 칸에 없다. 용어를 추가하거나 코드 칸에 적는다\n',
      );

      // 오프라인/무-pnpm install 환경이므로 원본 config.json 8개 검증 이후 glossary 체크만 남겨
      // check --fast / check 가 실제 번들 dh.mjs 의 glossary 명령을 호출하도록 구성한다.
      const glossaryCheck = TS_PNPM_CHECKS.find((check) => check.name === 'glossary');
      expect(glossaryCheck).toBeDefined();
      if (glossaryCheck === undefined) return;
      const offlineConfig: Config = {
        ...defaultConfig,
        protectedPaths: [...TS_PNPM_PROTECTED_PATHS],
        checks: [glossaryCheck],
      };
      writeFile(projectDir, CONFIG_PATH, `${JSON.stringify(offlineConfig, null, 2)}\n`);

      const checkFastMissingTerm = await runCli(projectDir, ['check', '--fast'], installedBundle);
      expect(checkFastMissingTerm.code).toBe(ExitCode.violation);
      expect(checkFastMissingTerm.out).toBe('');
      expect(checkFastMissingTerm.err).toContain('dh: check "glossary" failed (exit 1)\n');
      expect(checkFastMissingTerm.err).toContain('src/greet.ts:2 ts-missing-term');

      // 8. docs/glossary/greeting.md 에 GreetingResult 등록 -> glossary 통과
      writeFile(
        projectDir,
        'docs/glossary/greeting.md',
        [
          '# 용어집: 인사말',
          '',
          '- 영역: GREET (인사말)',
          '',
          '| 용어 | 코드 | 정의 | 쓰지 않는 말 |',
          '| ---- | ---- | ---- | ------------ |',
          '| 인사말 결과 | `GreetingResult` | 인사말 생성 함수가 반환하는 결과 객체 | 없음 |',
          '',
        ].join('\n'),
      );

      const glossaryPassRes = await runCli(
        projectDir,
        ['stack', 'ts-pnpm', 'glossary'],
        installedBundle,
      );
      expect(glossaryPassRes).toEqual({
        code: ExitCode.ok,
        out: '',
        err: '',
      });

      // 9. 닫기 전 check --fast --gate merge -> open-change-on-merge 실패
      const preCloseGateRes = await runCli(
        projectDir,
        ['check', '--fast', '--gate', 'merge'],
        installedBundle,
      );
      expect(preCloseGateRes.code).toBe(ExitCode.violation);
      expect(preCloseGateRes.out).toBe('');
      expect(preCloseGateRes.err).toContain(
        `docs/changes/${changeId}/change.json:1 open-change-on-merge`,
      );
      expect(preCloseGateRes.err).not.toContain('ts-missing-term');

      // 10. change close <id> -> 시행 승격 및 archive 보관 확인
      const closeRes = await runCli(projectDir, ['change', 'close', changeId], installedBundle);
      expect(closeRes.code, closeRes.err).toBe(ExitCode.ok);

      const promotedPolicyPath = join(projectDir, 'docs/policies/greeting/greeting-format.md');
      expect(existsSync(promotedPolicyPath)).toBe(true);
      expect(readFileSync(promotedPolicyPath, 'utf8')).toContain('- 상태: 시행\n');
      expect(existsSync(join(projectDir, 'docs/draft-policies/greeting/greeting-format.md'))).toBe(
        false,
      );

      const archivedChangeJsonPath = join(
        projectDir,
        `docs/changes/archive/${changeId}/change.json`,
      );
      expect(existsSync(archivedChangeJsonPath)).toBe(true);
      expect(existsSync(join(projectDir, `docs/changes/${changeId}/change.json`))).toBe(false);

      const archivedChange = readJsonObject(archivedChangeJsonPath);
      expect(archivedChange.result).toMatchObject({
        enforced: ['GREET-001'],
        retired: [],
      });

      const registry = readJsonObject(join(projectDir, 'docs/policies/registry.json'));
      expect(registry.policies).toEqual([
        expect.objectContaining({
          key: 'GREET-001',
          status: '시행',
          path: 'docs/policies/greeting/greeting-format.md',
        }),
      ]);

      // 11. 닫은 뒤 전체 check (핵심 + doctor + selftest + glossary) 및 check --fast --gate merge 모두 통과
      const fullCheckRes = await runCli(projectDir, ['check'], installedBundle);
      expect(fullCheckRes).toEqual({
        code: ExitCode.ok,
        out: '',
        err: GIT_HOOKS_WARNING_LINE,
      });

      const postCloseGateRes = await runCli(
        projectDir,
        ['check', '--fast', '--gate', 'merge'],
        installedBundle,
      );
      expect(postCloseGateRes).toEqual({
        code: ExitCode.ok,
        out: '',
        err: '',
      });
    },
    LIFECYCLE_TIMEOUT_MS,
  );
});
