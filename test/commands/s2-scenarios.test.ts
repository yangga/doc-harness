import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CONFIG_PATH, defaultConfig } from '../../src/checks/config.ts';
import { parseChangeJson } from '../../src/checks/lifecycle/change-json.ts';
import { rulesHash } from '../../src/checks/lifecycle/rules-hash.ts';
import { findReferences } from '../../src/checks/references.ts';
import { REGISTRY_PATH, readRegistry, type Registry } from '../../src/checks/registry.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { changeClose } from '../../src/commands/change-close.ts';
import {
  serializeRegistry,
  type PolicyData,
  type RegistryData,
} from '../../src/commands/serialize.ts';
import { commitOverlay } from '../../src/fs/commit.ts';
import { overlay } from '../../src/fs/overlay.ts';
import { diskView } from '../../src/fs/view.ts';
import {
  commitAll,
  git,
  initRepo,
  makeTempDir,
  removeDir,
  testEnv,
  writeFile,
} from '../helpers/git.ts';
import { createIo } from '../helpers/io.ts';

interface CliResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

function makeIo(cwd: string): { io: Io; out: () => string; err: () => string } {
  const handle = createIo();
  handle.io.cwd = cwd;
  handle.io.env = testEnv;
  return handle;
}

async function runCli(cwd: string, argv: readonly string[]): Promise<CliResult> {
  const { io, out, err } = makeIo(cwd);
  const code = await run(argv, io);
  return { code, out: out(), err: err() };
}

function hashSnapshot(dirRoot: string): Record<string, string> {
  const snapshot: Record<string, string> = {};
  const walk = (rel: string): void => {
    const dir = rel === '' ? dirRoot : join(dirRoot, rel);
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    if (rel !== '' && entries.length === 0) {
      snapshot[`${rel}/`] = '<empty-dir>';
      return;
    }
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(next);
      } else {
        snapshot[next] = createHash('sha256')
          .update(readFileSync(join(dirRoot, next)))
          .digest('hex');
      }
    }
  };
  walk('');
  return snapshot;
}

function gitStatus(dirRoot: string): string {
  return git(dirRoot, 'status', '--porcelain');
}

function readDisk(dirRoot: string, relPath: string): string {
  return readFileSync(join(dirRoot, relPath), 'utf8');
}

function readCurrentRegistry(dirRoot: string): Registry {
  const result = readRegistry(diskView(dirRoot, testEnv));
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.problem.message);
  }
  return result.registry;
}

function toRegistryData(registry: Registry): RegistryData {
  return {
    domains: registry.domains.map(({ code, name, folder }) => ({ code, name, folder })),
    policies: registry.policies.map(({ key, title, status, path, rulesHash: hash, change }) => ({
      key,
      title,
      status,
      path,
      ...(hash === undefined ? {} : { rulesHash: hash }),
      ...(change === undefined ? {} : { change }),
    })),
    retired: registry.retired.map(({ key, title, was, date, change, supersededBy }) => ({
      key,
      title,
      was,
      date,
      change,
      supersededBy,
    })),
  };
}

function initMinimalProject(dirRoot: string): void {
  writeFile(dirRoot, REGISTRY_PATH, serializeRegistry({ domains: [], policies: [], retired: [] }));
  writeFile(dirRoot, CONFIG_PATH, `${JSON.stringify(defaultConfig, null, 2)}\n`);
  commitAll(dirRoot, 'init empty project');
}

function fillChangeDocs(dirRoot: string, changeId: string, title: string): void {
  writeFile(
    dirRoot,
    `docs/changes/${changeId}/proposal.md`,
    [
      `# ${title}`,
      '',
      '## 배경',
      '',
      `${title} 작업을 진행한다.`,
      '',
      '## 변경 내용',
      '',
      '인증 정책을 추가하거나 갱신한다.',
      '',
      '## 범위 밖',
      '',
      '없음',
      '',
    ].join('\n'),
  );
  writeFile(
    dirRoot,
    `docs/changes/${changeId}/tasks.md`,
    [`# ${title} 할 일`, '', '- [x] 정책 문서와 구현을 맞춘다.', ''].join('\n'),
  );
}

function fillDraftPolicyBody(options: {
  root: string;
  path: string;
  key: string;
  title: string;
  domainCode: string;
  domainName: string;
  fileName: string;
  rules: string;
}): void {
  writeFile(
    options.root,
    options.path,
    [
      `# ${options.key}. ${options.title}`,
      '',
      `- 키: ${options.key}`,
      '- 상태: 초안',
      `- 영역: ${options.domainCode} (${options.domainName})`,
      `- 미결 질문: [미결 질문](questions/${options.fileName}.md)`,
      `- 결정 기록: [결정 기록](decisions/${options.fileName}.md)`,
      '',
      '## 목적',
      '',
      `${options.title} 규칙을 명확히 유지한다.`,
      '',
      '## 적용 범위',
      '',
      '- 대상: 인증 모듈',
      '- 제외: 없음',
      '',
      '## 규칙',
      '',
      options.rules,
      '',
      '## 근거',
      '',
      '보안 기준을 충족하기 위해 정했다.',
      '',
      '## 강제 수단',
      '',
      '| 규칙 | 수단 |',
      '| ---- | ---- |',
      '| 1 | 단위 테스트 |',
      '',
    ].join('\n'),
  );
}

async function createApprovedPolicy(options: {
  root: string;
  domainCode: string;
  domainName: string;
  folder: string;
  fileName: string;
  title: string;
  changeId: string;
  rules: string;
}): Promise<{ key: string; draftPath: string }> {
  const newRes = await runCli(options.root, [
    'policy',
    'new',
    options.domainCode,
    options.fileName,
    '--title',
    options.title,
    '--change',
    options.changeId,
  ]);
  expect(newRes.code).toBe(ExitCode.ok);
  const key = newRes.out.trim();
  const draftPath = `docs/draft-policies/${options.folder}/${options.fileName}.md`;

  fillDraftPolicyBody({
    root: options.root,
    path: draftPath,
    key,
    title: options.title,
    domainCode: options.domainCode,
    domainName: options.domainName,
    fileName: options.fileName,
    rules: options.rules,
  });

  const decideRes = await runCli(options.root, [
    'policy',
    'decide',
    key,
    '--decision',
    `${options.title} 규칙을 채택한다`,
    '--decider',
    '홍길동',
    '--reason',
    '팀 합의 완료',
    '--question',
    '1',
  ]);
  expect(decideRes.code).toBe(ExitCode.ok);

  const approveRes = await runCli(options.root, ['policy', 'approve', key]);
  expect(approveRes.code).toBe(ExitCode.ok);

  return { key, draftPath };
}

function writeCodeAndTestRefs(dirRoot: string, baseName: string, keys: readonly string[]): void {
  const refComment =
    keys.length === 0 ? '' : `// ${keys.map((key) => `policy:${key}`).join(' ')}\n`;
  writeFile(dirRoot, `src/${baseName}.ts`, `${refComment}export const ${baseName} = 1;\n`);
  writeFile(
    dirRoot,
    `src/${baseName}.test.ts`,
    `${refComment}import { ${baseName} } from './${baseName}.ts';\nif (${baseName} !== 1) throw new Error('fail');\n`,
  );
}

let root = '';

beforeEach(() => {
  root = makeTempDir();
  initRepo(root);
});

afterEach(() => {
  removeDir(root);
});

describe('S2 통합 검증 시나리오', () => {
  it('생성 직후 check --fast 통과: domain add -> change new -> policy new 직후 종료 코드 0, stderr 비어 있음', async () => {
    initMinimalProject(root);

    const domainRes = await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증']);
    expect(domainRes).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const changeRes = await runCli(root, [
      'change',
      'new',
      'login-policy',
      '--title',
      '로그인 정책',
    ]);
    expect(changeRes.code).toBe(ExitCode.ok);
    expect(changeRes.err).toBe('');
    const changeId = changeRes.out.trim();
    expect(changeId).toMatch(/^\d{4}-\d{2}-\d{2}-login-policy$/);

    const policyRes = await runCli(root, [
      'policy',
      'new',
      'AUTH',
      'session-timeout',
      '--title',
      '세션 만료',
      '--change',
      changeId,
    ]);
    expect(policyRes.code).toBe(ExitCode.ok);
    expect(policyRes.err).toBe('');
    expect(policyRes.out.trim()).toBe('AUTH-001');

    const checkRes = await runCli(root, ['check', '--fast']);
    expect(checkRes).toEqual({ code: ExitCode.ok, out: '', err: '' });
  });

  it('시나리오 (1): 초안 2개 중 1개만 구현 후 change close -> 1개 시행, 1개 은퇴, archive 이동, check --fast 및 --gate merge 통과', async () => {
    initMinimalProject(root);
    expect((await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증'])).code).toBe(
      ExitCode.ok,
    );
    commitAll(root, 'add auth domain');

    const changeRes = await runCli(root, ['change', 'new', 'auth-v1', '--title', '인증 정책 1차']);
    expect(changeRes.code).toBe(ExitCode.ok);
    const changeId = changeRes.out.trim();
    fillChangeDocs(root, changeId, '인증 정책 1차');

    const first = await createApprovedPolicy({
      root,
      domainCode: 'AUTH',
      domainName: '인증',
      folder: 'auth',
      fileName: 'session-timeout',
      title: '세션 만료',
      changeId,
      rules: '1. 세션은 30분 뒤 만료한다.',
    });
    writeCodeAndTestRefs(root, 'session', [first.key]);

    const secondRes = await runCli(root, [
      'policy',
      'new',
      'AUTH',
      'password-length',
      '--title',
      '비밀번호 길이',
      '--change',
      changeId,
    ]);
    expect(secondRes.code).toBe(ExitCode.ok);
    const secondKey = secondRes.out.trim();
    const decideSecond = await runCli(root, [
      'policy',
      'decide',
      secondKey,
      '--decision',
      '이번 변경에서는 구현하지 않고 보류한다',
      '--decider',
      '홍길동',
      '--reason',
      '우선순위 조정',
      '--question',
      '1',
    ]);
    expect(decideSecond.code).toBe(ExitCode.ok);

    const closeRes = await runCli(root, ['change', 'close', changeId]);
    expect(closeRes.code).toBe(ExitCode.ok);
    expect(closeRes.err).toBe('');

    const reg = readCurrentRegistry(root);
    expect(reg.policies).toHaveLength(1);
    expect(reg.policies[0]?.key).toBe(first.key);
    expect(reg.policies[0]?.status).toBe('시행');
    expect(reg.policies[0]?.path).toBe('docs/policies/auth/session-timeout.md');
    expect(reg.policies[0]?.change).toBeUndefined();

    expect(reg.retired).toHaveLength(1);
    expect(reg.retired[0]?.key).toBe(secondKey);
    expect(reg.retired[0]?.was).toBe('초안');
    expect(reg.retired[0]?.supersededBy).toBeNull();

    expect(existsSync(join(root, 'docs/policies/auth/session-timeout.md'))).toBe(true);
    expect(existsSync(join(root, 'docs/draft-policies/auth/session-timeout.md'))).toBe(false);
    expect(existsSync(join(root, 'docs/draft-policies/auth/password-length.md'))).toBe(false);
    expect(existsSync(join(root, `docs/changes/${changeId}`))).toBe(false);
    expect(existsSync(join(root, `docs/changes/archive/${changeId}/change.json`))).toBe(true);

    const archivedJson = parseChangeJson(
      readDisk(root, `docs/changes/archive/${changeId}/change.json`),
      changeId,
    );
    expect(archivedJson.ok).toBe(true);
    if (archivedJson.ok) {
      expect(archivedJson.change.result?.enforced.map((item) => item.key)).toEqual([first.key]);
      expect(archivedJson.change.result?.retired.map((item) => item.key)).toEqual([secondKey]);
    }

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
    expect(await runCli(root, ['check', '--fast', '--gate', 'merge'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('시나리오 (2): 시행 정책 대체(change retire --superseded-by) 시 참조 검증, 치환 및 다른 시행 정책 rulesHash 갱신', async () => {
    initMinimalProject(root);
    expect((await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증'])).code).toBe(
      ExitCode.ok,
    );

    const initChangeId = (
      await runCli(root, ['change', 'new', 'initial-auth', '--title', '초기 인증 정책'])
    ).out.trim();
    fillChangeDocs(root, initChangeId, '초기 인증 정책');

    const oldPolicy = await createApprovedPolicy({
      root,
      domainCode: 'AUTH',
      domainName: '인증',
      folder: 'auth',
      fileName: 'session-timeout',
      title: '세션 만료',
      changeId: initChangeId,
      rules: '1. 세션은 30분 뒤 만료한다.',
    });
    const peerPolicy = await createApprovedPolicy({
      root,
      domainCode: 'AUTH',
      domainName: '인증',
      folder: 'auth',
      fileName: 'token-refresh',
      title: '토큰 갱신',
      changeId: initChangeId,
      rules: `1. 갱신 주기는 policy:${oldPolicy.key} 기준의 절반으로 한다.`,
    });
    writeCodeAndTestRefs(root, 'session', [oldPolicy.key]);
    writeCodeAndTestRefs(root, 'refresh', [peerPolicy.key]);

    expect((await runCli(root, ['change', 'close', initChangeId])).code).toBe(ExitCode.ok);
    commitAll(root, 'enforce AUTH-001 and AUTH-002');

    const peerBeforeHash = readCurrentRegistry(root).policies.find(
      (entry) => entry.key === peerPolicy.key,
    )?.rulesHash;
    expect(peerBeforeHash).toBeDefined();

    const replaceChangeId = (
      await runCli(root, ['change', 'new', 'replace-session', '--title', '세션 만료 정책 대체'])
    ).out.trim();
    fillChangeDocs(root, replaceChangeId, '세션 만료 정책 대체');

    const newPolicy = await createApprovedPolicy({
      root,
      domainCode: 'AUTH',
      domainName: '인증',
      folder: 'auth',
      fileName: 'session-timeout-v2',
      title: '세션 만료 v2',
      changeId: replaceChangeId,
      rules: '1. 세션은 60분 뒤 만료한다.',
    });

    const retireRes = await runCli(root, [
      'change',
      'retire',
      replaceChangeId,
      oldPolicy.key,
      '--superseded-by',
      newPolicy.key,
    ]);
    expect(retireRes).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const beforeRejectHashes = hashSnapshot(root);
    const beforeRejectStatus = gitStatus(root);
    const rejectedClose = await runCli(root, ['change', 'close', replaceChangeId]);
    expect(rejectedClose.code).toBe(ExitCode.violation);
    expect(rejectedClose.out).toBe('');
    expect(hashSnapshot(root)).toEqual(beforeRejectHashes);
    expect(gitStatus(root)).toBe(beforeRejectStatus);

    writeCodeAndTestRefs(root, 'sessionV2', [newPolicy.key]);
    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });

    const closeRes = await runCli(root, ['change', 'close', replaceChangeId]);
    expect(closeRes.code).toBe(ExitCode.ok);
    expect(closeRes.err).toBe('');

    const refsAfter = findReferences(diskView(root, testEnv), defaultConfig);
    expect(refsAfter.filter((ref) => ref.value === oldPolicy.key)).toEqual([]);
    expect(refsAfter.some((ref) => ref.value === newPolicy.key)).toBe(true);

    const regAfter = readCurrentRegistry(root);
    const enforcedNew = regAfter.policies.find((entry) => entry.key === newPolicy.key);
    expect(enforcedNew?.status).toBe('시행');
    expect(enforcedNew?.path).toBe('docs/policies/auth/session-timeout-v2.md');

    const retiredOld = regAfter.retired.find((entry) => entry.key === oldPolicy.key);
    expect(retiredOld?.was).toBe('시행');
    expect(retiredOld?.supersededBy).toBe(newPolicy.key);

    const peerBodyAfter = readDisk(root, 'docs/policies/auth/token-refresh.md');
    expect(peerBodyAfter).toContain(`policy:${newPolicy.key}`);
    expect(peerBodyAfter).not.toContain(`policy:${oldPolicy.key}`);
    const peerAfterHash = regAfter.policies.find(
      (entry) => entry.key === peerPolicy.key,
    )?.rulesHash;
    expect(peerAfterHash).toBeDefined();
    expect(peerAfterHash).not.toBe(peerBeforeHash);
    expect(peerAfterHash).toBe(rulesHash(peerBodyAfter));

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('시나리오 (3): 대체 없는 은퇴(change retire) 시 참조가 남으면 거부, 지우면 통과', async () => {
    initMinimalProject(root);
    expect((await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증'])).code).toBe(
      ExitCode.ok,
    );

    const initChangeId = (
      await runCli(root, ['change', 'new', 'initial-auth', '--title', '초기 인증 정책'])
    ).out.trim();
    fillChangeDocs(root, initChangeId, '초기 인증 정책');
    const enforced = await createApprovedPolicy({
      root,
      domainCode: 'AUTH',
      domainName: '인증',
      folder: 'auth',
      fileName: 'legacy-token',
      title: '구형 토큰',
      changeId: initChangeId,
      rules: '1. 구형 토큰은 10분간 유효하다.',
    });
    writeCodeAndTestRefs(root, 'legacy', [enforced.key]);
    expect((await runCli(root, ['change', 'close', initChangeId])).code).toBe(ExitCode.ok);
    commitAll(root, 'enforce legacy policy');

    const retireChangeId = (
      await runCli(root, ['change', 'new', 'drop-legacy', '--title', '구형 토큰 폐지'])
    ).out.trim();
    fillChangeDocs(root, retireChangeId, '구형 토큰 폐지');
    expect((await runCli(root, ['change', 'retire', retireChangeId, enforced.key])).code).toBe(
      ExitCode.ok,
    );

    const beforeRejectHashes = hashSnapshot(root);
    const rejectedClose = await runCli(root, ['change', 'close', retireChangeId]);
    expect(rejectedClose.code).toBe(ExitCode.violation);
    expect(hashSnapshot(root)).toEqual(beforeRejectHashes);

    writeCodeAndTestRefs(root, 'legacy', []);

    const closeRes = await runCli(root, ['change', 'close', retireChangeId]);
    expect(closeRes.code).toBe(ExitCode.ok);
    expect(closeRes.err).toBe('');

    const regAfter = readCurrentRegistry(root);
    expect(regAfter.policies).toEqual([]);
    expect(regAfter.retired.find((entry) => entry.key === enforced.key)?.supersededBy).toBeNull();
    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  describe('시나리오 (4): 두 브랜치 키 충돌', () => {
    async function setupConflictingBranches(): Promise<{
      readonly changeA: string;
      readonly changeB: string;
      readonly sharedKey: string;
      readonly mainReg: Registry;
      readonly branch2Reg: Registry;
    }> {
      initMinimalProject(root);
      expect((await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증'])).code).toBe(
        ExitCode.ok,
      );
      commitAll(root, 'base main with domain');

      git(root, 'checkout', '-q', '-b', 'branch-1');
      const changeA = (
        await runCli(root, ['change', 'new', 'feature-a', '--title', '기능 A'])
      ).out.trim();
      fillChangeDocs(root, changeA, '기능 A');
      const policyA = await createApprovedPolicy({
        root,
        domainCode: 'AUTH',
        domainName: '인증',
        folder: 'auth',
        fileName: 'rule-a',
        title: '규칙 A',
        changeId: changeA,
        rules: '1. 기능 A는 토큰을 검증한다.',
      });
      writeCodeAndTestRefs(root, 'featureA', [policyA.key]);
      commitAll(root, 'branch-1 adds approved policy');

      git(root, 'checkout', '-q', '-b', 'branch-2', 'main');
      const changeB = (
        await runCli(root, ['change', 'new', 'feature-b', '--title', '기능 B'])
      ).out.trim();
      fillChangeDocs(root, changeB, '기능 B');
      const policyB = await createApprovedPolicy({
        root,
        domainCode: 'AUTH',
        domainName: '인증',
        folder: 'auth',
        fileName: 'rule-b',
        title: '규칙 B',
        changeId: changeB,
        rules: '1. 기능 B는 권한을 확인한다.',
      });
      writeCodeAndTestRefs(root, 'featureB', [policyB.key]);
      const branch2Reg = readCurrentRegistry(root);
      commitAll(root, 'branch-2 adds same key policy');

      expect(policyA.key).toBe('AUTH-001');
      expect(policyB.key).toBe('AUTH-001');

      git(root, 'checkout', '-q', 'main');
      git(root, 'merge', '-q', '--ff-only', 'branch-1');
      const mainReg = readCurrentRegistry(root);

      return { changeA, changeB, sharedKey: policyA.key, mainReg, branch2Reg };
    }

    it('브랜치 1 main 병합 -> 브랜치 2 policy rekey --change -> main 병합 -> check --fast 통과 및 브랜치 1 참조 유지', async () => {
      const { changeB, sharedKey, mainReg } = await setupConflictingBranches();

      git(root, 'checkout', '-q', 'branch-2');
      const rekeyRes = await runCli(root, ['policy', 'rekey', sharedKey, '--change', changeB]);
      expect(rekeyRes.code).toBe(ExitCode.ok);
      expect(rekeyRes.err).toBe('');
      const newKey = rekeyRes.out.trim();
      expect(newKey).toBe('AUTH-002');
      const rekeyedReg = readCurrentRegistry(root);
      commitAll(root, 'rekey branch-2');

      let mergeConflicted = false;
      try {
        git(root, 'merge', '-q', '--no-edit', 'main');
      } catch {
        mergeConflicted = true;
        const mergedPolicies: PolicyData[] = [
          ...toRegistryData(mainReg).policies,
          ...toRegistryData(rekeyedReg).policies,
        ];
        writeFile(
          root,
          REGISTRY_PATH,
          serializeRegistry({
            domains: toRegistryData(mainReg).domains,
            policies: mergedPolicies,
            retired: [],
          }),
        );
        commitAll(root, 'merge main into branch-2');
      }
      expect(mergeConflicted).toBe(true);

      git(root, 'checkout', '-q', 'main');
      git(root, 'merge', '-q', '--ff-only', 'branch-2');

      expect(await runCli(root, ['check', '--fast'])).toEqual({
        code: ExitCode.ok,
        out: '',
        err: '',
      });
      expect(readDisk(root, 'src/featureA.ts')).toContain(`policy:${sharedKey}`);
      expect(readDisk(root, 'src/featureA.test.ts')).toContain(`policy:${sharedKey}`);
      expect(readDisk(root, 'src/featureB.ts')).toContain(`policy:${newKey}`);
      expect(readDisk(root, 'src/featureB.test.ts')).toContain(`policy:${newKey}`);
      expect(readDisk(root, 'src/featureB.ts')).not.toContain(`policy:${sharedKey}`);
    });

    it('registry.json 에 같은 키 두 줄을 다 남겨 병합하면 check --fast 에서 duplicate-key 발생', async () => {
      const { mainReg, branch2Reg } = await setupConflictingBranches();

      git(root, 'checkout', '-q', 'branch-2');
      let mergeConflicted = false;
      try {
        git(root, 'merge', '-q', '--no-edit', 'main');
      } catch {
        mergeConflicted = true;
        const duplicatePolicies: PolicyData[] = [
          ...toRegistryData(mainReg).policies,
          ...toRegistryData(branch2Reg).policies,
        ];
        writeFile(
          root,
          REGISTRY_PATH,
          serializeRegistry({
            domains: toRegistryData(mainReg).domains,
            policies: duplicatePolicies,
            retired: [],
          }),
        );
        commitAll(root, 'merge main keeping duplicate key');
      }
      expect(mergeConflicted).toBe(true);

      const checkRes = await runCli(root, ['check', '--fast']);
      expect(checkRes.code).toBe(ExitCode.violation);
      expect(checkRes.err).toContain('duplicate-key');
    });
  });

  it('시나리오 (5): 승인 후 규칙 수정 -> policy-body-changed -> amend 해소, 참조 있는 승인 정책 reopen -> draft-reference -> approve 해소', async () => {
    initMinimalProject(root);
    expect((await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증'])).code).toBe(
      ExitCode.ok,
    );
    commitAll(root, 'add auth domain');

    const changeId = (
      await runCli(root, ['change', 'new', 'amend-reopen', '--title', '손질 및 재열기'])
    ).out.trim();
    fillChangeDocs(root, changeId, '손질 및 재열기');

    const policy = await createApprovedPolicy({
      root,
      domainCode: 'AUTH',
      domainName: '인증',
      folder: 'auth',
      fileName: 'session-timeout',
      title: '세션 만료',
      changeId,
      rules: '1. 세션은 30분 뒤 만료한다.',
    });

    const editedBody = readDisk(root, policy.draftPath).replace(
      '1. 세션은 30분 뒤 만료한다.',
      '1. 세션은 30분(1800초) 뒤 만료한다.',
    );
    writeFile(root, policy.draftPath, editedBody);

    const changedCheck = await runCli(root, ['check', '--fast']);
    expect(changedCheck.code).toBe(ExitCode.violation);
    expect(changedCheck.err).toContain('policy-body-changed');

    const amendRes = await runCli(root, [
      'policy',
      'amend',
      policy.key,
      '--decider',
      '홍길동',
      '--reason',
      '초 단위 명시',
    ]);
    expect(amendRes).toEqual({ code: ExitCode.ok, out: '', err: '' });
    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });

    writeCodeAndTestRefs(root, 'session', [policy.key]);
    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });

    expect(await runCli(root, ['policy', 'reopen', policy.key])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
    const draftRefCheck = await runCli(root, ['check', '--fast']);
    expect(draftRefCheck.code).toBe(ExitCode.violation);
    expect(draftRefCheck.err).toContain('draft-reference');

    expect(await runCli(root, ['policy', 'approve', policy.key])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  describe('시나리오 (6): 용어집의 초안 정책 링크 처리', () => {
    it('용어집이 승격될 초안 정책을 링크한 채 change close -> ../policies/... 로 링크 수정 후 check --fast 통과', async () => {
      initMinimalProject(root);
      expect((await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증'])).code).toBe(
        ExitCode.ok,
      );
      commitAll(root, 'add auth domain');

      const changeId = (
        await runCli(root, ['change', 'new', 'glossary-link', '--title', '용어집 링크 갱신'])
      ).out.trim();
      fillChangeDocs(root, changeId, '용어집 링크 갱신');

      const policy = await createApprovedPolicy({
        root,
        domainCode: 'AUTH',
        domainName: '인증',
        folder: 'auth',
        fileName: 'session-timeout',
        title: '세션 만료',
        changeId,
        rules: '1. 세션은 30분 뒤 만료한다.',
      });
      writeCodeAndTestRefs(root, 'session', [policy.key]);

      const glossaryPath = 'docs/glossary/auth.md';
      writeFile(
        root,
        glossaryPath,
        `${readDisk(root, glossaryPath).trimEnd()}\n| 세션 만료 | 없음 | [${policy.key}](../draft-policies/auth/session-timeout.md)에서 정한 유지 시간 | 없음 |\n`,
      );

      const closeRes = await runCli(root, ['change', 'close', changeId]);
      expect(closeRes.code).toBe(ExitCode.ok);
      expect(closeRes.err).toBe('');

      const updatedGlossary = readDisk(root, glossaryPath);
      expect(updatedGlossary).toContain('../policies/auth/session-timeout.md');
      expect(updatedGlossary).not.toContain('../draft-policies/auth/session-timeout.md');

      expect(await runCli(root, ['check', '--fast'])).toEqual({
        code: ExitCode.ok,
        out: '',
        err: '',
      });
    });

    it('용어집이 삭제될 초안 정책을 링크한 채 change close -> 거부(종료 코드 1, 디스크 무변경)', async () => {
      initMinimalProject(root);
      expect((await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증'])).code).toBe(
        ExitCode.ok,
      );
      commitAll(root, 'add auth domain');

      const changeId = (
        await runCli(root, ['change', 'new', 'glossary-deleted-link', '--title', '삭제 초안 링크'])
      ).out.trim();
      fillChangeDocs(root, changeId, '삭제 초안 링크');

      const key = (
        await runCli(root, [
          'policy',
          'new',
          'AUTH',
          'unused-rule',
          '--title',
          '미구현 규칙',
          '--change',
          changeId,
        ])
      ).out.trim();
      expect(
        (
          await runCli(root, [
            'policy',
            'decide',
            key,
            '--decision',
            '구현하지 않는다',
            '--decider',
            '홍길동',
            '--reason',
            '범위 축소',
            '--question',
            '1',
          ])
        ).code,
      ).toBe(ExitCode.ok);

      const glossaryPath = 'docs/glossary/auth.md';
      writeFile(
        root,
        glossaryPath,
        `${readDisk(root, glossaryPath).trimEnd()}\n| 미구현 규칙 | 없음 | [${key}](../draft-policies/auth/unused-rule.md) 참고 | 없음 |\n`,
      );

      const beforeHashes = hashSnapshot(root);
      const beforeStatus = gitStatus(root);

      const closeRes = await runCli(root, ['change', 'close', changeId]);
      expect(closeRes.code).toBe(ExitCode.violation);
      expect(closeRes.out).toBe('');
      expect(closeRes.err).toContain('삭제되는 파일로의 링크');
      expect(hashSnapshot(root)).toEqual(beforeHashes);
      expect(gitStatus(root)).toBe(beforeStatus);
    });
  });

  it('시나리오 (7): policy new -> policy drop --reason -> registry.json retired 줄 삭제 -> check --fast 에서 retired-missing 발생', async () => {
    initMinimalProject(root);
    expect((await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증'])).code).toBe(
      ExitCode.ok,
    );
    commitAll(root, 'add auth domain');

    const changeId = (
      await runCli(root, ['change', 'new', 'drop-check', '--title', '포기 검증'])
    ).out.trim();
    const key = (
      await runCli(root, [
        'policy',
        'new',
        'AUTH',
        'abandoned-rule',
        '--title',
        '포기할 규칙',
        '--change',
        changeId,
      ])
    ).out.trim();

    const dropRes = await runCli(root, ['policy', 'drop', key, '--reason', '요구사항 철회']);
    expect(dropRes).toEqual({ code: ExitCode.ok, out: '', err: '' });
    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });

    const regData = toRegistryData(readCurrentRegistry(root));
    writeFile(
      root,
      REGISTRY_PATH,
      serializeRegistry({
        ...regData,
        retired: regData.retired.filter((item) => item.key !== key),
      }),
    );

    const checkRes = await runCli(root, ['check', '--fast']);
    expect(checkRes.code).toBe(ExitCode.violation);
    expect(checkRes.err).toContain('retired-missing');
  });

  describe('change close 실패 주입 및 보관 id 재실행', () => {
    async function setupCloseableChange(): Promise<{ readonly changeId: string }> {
      initMinimalProject(root);
      expect((await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증'])).code).toBe(
        ExitCode.ok,
      );
      commitAll(root, 'add auth domain');

      const changeId = (
        await runCli(root, ['change', 'new', 'close-safety', '--title', '닫기 안전성 검증'])
      ).out.trim();
      fillChangeDocs(root, changeId, '닫기 안전성 검증');

      const policy = await createApprovedPolicy({
        root,
        domainCode: 'AUTH',
        domainName: '인증',
        folder: 'auth',
        fileName: 'session-timeout',
        title: '세션 만료',
        changeId,
        rules: '1. 세션은 30분 뒤 만료한다.',
      });
      writeCodeAndTestRefs(root, 'session', [policy.key]);

      return { changeId };
    }

    it('4단계 핵심 검사 실패 시 종료 코드 1, 전체 파일 해시 맵과 git status 불변', async () => {
      const { changeId } = await setupCloseableChange();
      writeFile(root, 'docs/broken.md', '# 깨진 문서\n\n[없음](missing-target.md)\n');

      const beforeHashes = hashSnapshot(root);
      const beforeStatus = gitStatus(root);

      const closeRes = await runCli(root, ['change', 'close', changeId]);
      expect(closeRes.code).toBe(ExitCode.violation);
      expect(closeRes.out).toBe('');
      expect(closeRes.err).toContain('broken-link');
      expect(hashSnapshot(root)).toEqual(beforeHashes);
      expect(gitStatus(root)).toBe(beforeStatus);
    });

    it('5단계 중간 파일 및 registry.json 쓰기 오류 주입 시 롤백·dh-backup-* 정리·기존 비-registry 파일 원복', async () => {
      const { changeId } = await setupCloseableChange();
      const glossaryPath = 'docs/glossary/auth.md';
      const beforeGlossary = `${readDisk(root, glossaryPath).trimEnd()}\n| 세션 만료 | 없음 | [AUTH-001](../draft-policies/auth/session-timeout.md) 참고 | 없음 |\n`;
      writeFile(root, glossaryPath, beforeGlossary);
      const beforeHashes = hashSnapshot(root);
      const beforeStatus = gitStatus(root);

      const failTargets = [
        join('docs', 'policies', 'auth', 'session-timeout.md'),
        join('docs', 'policies', 'registry.json'),
      ];

      for (const failSuffix of failTargets) {
        let injected = false;
        let backupDirSeen = '';
        const { io, out } = makeIo(root);
        expect(() =>
          changeClose([changeId], io, {
            fs: {
              mkdtempSync: (prefix) => {
                expect(prefix).toContain('dh-backup-');
                backupDirSeen = mkdtempSync(prefix);
                return backupDirSeen;
              },
              writeFileSync: (filePath, data, encoding) => {
                if (!injected && filePath.endsWith(failSuffix)) {
                  injected = true;
                  throw new Error(`write failed: ${failSuffix}`);
                }
                writeFileSync(filePath, data, encoding);
              },
            },
          }),
        ).toThrow(`write failed: ${failSuffix}`);
        expect(injected).toBe(true);
        expect(backupDirSeen).not.toBe('');
        expect(existsSync(backupDirSeen)).toBe(false);
        expect(readDisk(root, glossaryPath)).toBe(beforeGlossary);
        expect(out()).toBe('');
        expect(hashSnapshot(root)).toEqual(beforeHashes);
        expect(gitStatus(root)).toBe(beforeStatus);
      }
    });

    it('보관된 id 에 다시 change close 실행 시 종료 코드 1, 전체 파일 해시 맵과 git status 불변', async () => {
      const { changeId } = await setupCloseableChange();
      expect((await runCli(root, ['change', 'close', changeId])).code).toBe(ExitCode.ok);

      const afterCloseHashes = hashSnapshot(root);
      const afterCloseStatus = gitStatus(root);

      const retryRes = await runCli(root, ['change', 'close', changeId]);
      expect(retryRes.code).toBe(ExitCode.violation);
      expect(retryRes.out).toBe('');
      expect(retryRes.err).toContain('이미 보관되어 있다');
      expect(hashSnapshot(root)).toEqual(afterCloseHashes);
      expect(gitStatus(root)).toBe(afterCloseStatus);
    });
  });

  it('대소문자 충돌 안전 디스크 반영: overlay move(a.md -> A.md) 후 commitOverlay 시 A.md 내용과 실제 파일명 유지', () => {
    writeFile(root, 'a.md', 'case-safe content\n');
    commitAll(root, 'add lowercase file');

    const ov = overlay(diskView(root, testEnv));
    ov.move('a.md', 'A.md');
    commitOverlay(root, ov);

    const entries = readdirSync(root);
    expect(entries).toContain('A.md');
    expect(entries).not.toContain('a.md');
    expect(readDisk(root, 'A.md')).toBe('case-safe content\n');
  });
});
