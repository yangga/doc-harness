import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { rulesHash } from '../../src/checks/lifecycle/rules-hash.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import {
  serializeChangeJson,
  serializeRegistry,
  type DomainData,
  type PolicyData,
  type RetiredData,
} from '../../src/commands/serialize.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import {
  commitAll,
  git,
  initRepo,
  makeTempDir,
  removeDir,
  testEnv,
  writeFile,
} from '../helpers/git.ts';

const REKEY_USAGE = 'usage: dh policy rekey <OLD> [<NEW>] --change <id>\n';
const REGISTRY_PATH = 'docs/policies/registry.json';
const CONFIG_PATH = 'tooling/doc-harness/config.json';
const GREET_DOMAIN: DomainData = { code: 'GREET', name: '인사말', folder: 'greeting' };
const AUTH_DOMAIN: DomainData = { code: 'AUTH', name: '인증', folder: 'auth' };
const GREET_001: PolicyData = {
  key: 'GREET-001',
  title: '인사말 형식',
  status: '시행',
  path: 'docs/policies/greeting/greeting-format.md',
  rulesHash: 'sha256:d5d6b2dac473034d11730f3cb6ec6f4016384590d81dcd83916adb4a1b568fab',
};

interface Result {
  code: number;
  out: string;
  err: string;
}

function makeIo(
  cwd: string,
  env: Readonly<Record<string, string | undefined>> = testEnv,
): { io: Io; out: () => string; err: () => string } {
  let stdout = '';
  let stderr = '';
  const io: Io = {
    cwd,
    env,
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    bundlePath: '/tmp/dh.mjs',
  };
  return { io, out: () => stdout, err: () => stderr };
}

async function runCli(
  cwd: string,
  argv: readonly string[],
  env?: Readonly<Record<string, string | undefined>>,
): Promise<Result> {
  const { io, out, err } = makeIo(cwd, env);
  const code = await run(argv, io);
  return { code, out: out(), err: err() };
}

function snapshotDir(dirRoot: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string): void => {
    const dir = rel === '' ? dirRoot : join(dirRoot, rel);
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    if (rel !== '' && entries.length === 0) {
      out[`${rel}/`] = '<empty-dir>';
      return;
    }
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(next);
      } else {
        out[next] = readFileSync(join(dirRoot, next), 'utf8');
      }
    }
  };
  walk('');
  return out;
}

function readDisk(dirRoot: string, rel: string): string {
  return readFileSync(join(dirRoot, rel), 'utf8');
}

function policyBodyDoc(options: {
  key: string;
  title: string;
  status: '초안' | '승인' | '시행';
  fileName: string;
  rules: string;
  approvalDate?: string;
  effectiveDate?: string;
  rationale?: string;
}): string {
  const lines = [
    `# ${options.key}. ${options.title}`,
    '',
    `- 키: ${options.key}`,
    `- 상태: ${options.status}`,
    '- 영역: GREET (인사말)',
    `- 미결 질문: [미결 질문](questions/${options.fileName}.md)`,
    `- 결정 기록: [결정 기록](decisions/${options.fileName}.md)`,
  ];
  if (options.approvalDate !== undefined) {
    lines.push(`- 승인일: ${options.approvalDate}`);
  }
  if (options.effectiveDate !== undefined) {
    lines.push(`- 시행일: ${options.effectiveDate}`);
  }
  lines.push(
    '',
    '## 목적',
    '',
    `${options.title}을 정한다.`,
    '',
    '## 적용 범위',
    '',
    '- 대상: 인사말 생성 함수',
    '- 제외: 없음',
    '',
    '## 규칙',
    '',
    options.rules,
    '',
    '## 근거',
    '',
    options.rationale ?? '일관된 동작을 위해 사람이 정했다.',
    '',
    '## 강제 수단',
    '',
    '- 단위 테스트',
    '- `node tooling/doc-harness/dh.mjs check`',
    '',
  );
  return lines.join('\n');
}

function questionsDoc(key: string, title: string, fileName: string, body = '없음'): string {
  return [
    `# ${key} 미결 질문`,
    '',
    `- 정책: [${key}. ${title}](../${fileName}.md)`,
    '',
    body,
    '',
  ].join('\n');
}

function decisionsDoc(key: string, title: string, fileName: string, row?: string): string {
  const lines = [
    `# ${key} 결정 기록`,
    '',
    `- 정책: [${key}. ${title}](../${fileName}.md)`,
    '',
    '| 날짜 | 결정 | 결정자 | 근거 |',
    '| --- | --- | --- | --- |',
  ];
  if (row !== undefined) lines.push(row);
  lines.push('');
  return lines.join('\n');
}

let root = '';

function setupBaseMain(options?: {
  domains?: readonly DomainData[];
  policies?: readonly PolicyData[];
  retired?: readonly RetiredData[];
}): void {
  for (const [path, content] of Object.entries(sampleFiles)) {
    if (
      path.startsWith('docs/draft-policies/') ||
      path.startsWith('docs/changes/2026-12-05-add-ending/') ||
      path.startsWith('docs/changes/archive/2026-11-10-add-format/')
    ) {
      continue;
    }
    writeFile(root, path, content);
  }
  writeFile(
    root,
    REGISTRY_PATH,
    serializeRegistry({
      domains: options?.domains ?? [GREET_DOMAIN],
      policies: options?.policies ?? [GREET_001],
      retired: options?.retired ?? [],
    }),
  );
  commitAll(root, 'base main');
}

function writeOpenChange(
  id: string,
  title: string,
  options?: {
    retires?: readonly { key: string; supersededBy: string | null }[];
    dropped?: readonly string[];
    archived?: boolean;
    proposal?: string;
  },
): void {
  const dir = options?.archived === true ? `docs/changes/archive/${id}` : `docs/changes/${id}`;
  writeFile(
    root,
    `${dir}/change.json`,
    serializeChangeJson({
      id,
      title,
      createdAt: '2026-12-06',
      retires: options?.retires ?? [],
      dropped: options?.dropped ?? [],
      result:
        options?.archived === true ? { closedAt: '2026-12-06', enforced: [], retired: [] } : null,
    }),
  );
  writeFile(root, `${dir}/proposal.md`, options?.proposal ?? `# ${title}\n`);
  writeFile(root, `${dir}/tasks.md`, `# ${title} 할 일\n`);
  writeFile(root, `${dir}/decisions.md`, '없음\n');
}

function writeDraftPolicyFiles(options: {
  key: string;
  title: string;
  status: '초안' | '승인';
  fileName: string;
  rules: string;
  approvalDate?: string;
  rationale?: string;
  decisionRow?: string;
}): string {
  const body = policyBodyDoc(options);
  const bodyPath = `docs/draft-policies/greeting/${options.fileName}.md`;
  writeFile(root, bodyPath, body);
  writeFile(
    root,
    `docs/draft-policies/greeting/questions/${options.fileName}.md`,
    questionsDoc(options.key, options.title, options.fileName),
  );
  writeFile(
    root,
    `docs/draft-policies/greeting/decisions/${options.fileName}.md`,
    decisionsDoc(
      options.key,
      options.title,
      options.fileName,
      options.decisionRow ?? '| 2026-12-06 | 규칙을 확정한다 | 홍길동 | 검토 완료 |',
    ),
  );
  return body;
}

beforeEach(() => {
  root = makeTempDir();
  initRepo(root);
});

afterEach(() => {
  removeDir(root);
});

describe('dh policy rekey', () => {
  describe('정상 동작', () => {
    it('<NEW> 생략 시 로컬과 기준 브랜치 tip 의 최댓값 + 1 을 자동 발급하고 stdout 으로 출력한다', async () => {
      setupBaseMain();

      git(root, 'checkout', '-q', '-b', 'branch-1');
      writeOpenChange('2026-12-06-change-a', '변경 A');
      writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '알파 규칙',
        status: '초안',
        fileName: 'alpha-rule',
        rules: '1. 알파 규칙을 따른다.',
      });
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '알파 규칙',
              status: '초안',
              path: 'docs/draft-policies/greeting/alpha-rule.md',
              change: '2026-12-06-change-a',
            },
          ],
          retired: [
            {
              key: 'GREET-005',
              title: '은퇴 규칙',
              was: '초안',
              date: '2026-12-06',
              change: '2026-12-06-change-a',
              supersededBy: null,
            },
          ],
        }),
      );
      commitAll(root, 'branch-1');

      git(root, 'checkout', '-q', 'main');
      git(root, 'merge', '-q', '--ff-only', 'branch-1');

      git(root, 'checkout', '-q', '-b', 'branch-2', 'HEAD~1');
      const changeId = '2026-12-06-change-b';
      writeOpenChange(changeId, '변경 B');
      writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '베타 규칙',
        status: '초안',
        fileName: 'beta-rule',
        rules: '1. 베타 규칙을 따른다.',
      });
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '베타 규칙',
              status: '초안',
              path: 'docs/draft-policies/greeting/beta-rule.md',
              change: changeId,
            },
          ],
          retired: [
            {
              key: 'GREET-004',
              title: '로컬 은퇴 규칙',
              was: '초안',
              date: '2026-12-06',
              change: changeId,
              supersededBy: null,
            },
          ],
        }),
      );
      commitAll(root, 'branch-2');

      const res = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(res.code).toBe(ExitCode.ok);
      expect(res.out).toBe('GREET-006\n');
      expect(res.err).toBe('');

      const registry = readDisk(root, REGISTRY_PATH);
      const greet006Line = registry.split('\n').find((line) => line.includes('"key": "GREET-006"'));
      expect(greet006Line).toBeDefined();
      expect(greet006Line).not.toContain('"rulesHash"');
      expect(registry).not.toContain('"key": "GREET-002"');
      expect(readDisk(root, 'docs/draft-policies/greeting/beta-rule.md')).toContain(
        '# GREET-006. 베타 규칙',
      );
      expect(readDisk(root, 'docs/draft-policies/greeting/beta-rule.md')).toContain(
        '- 키: GREET-006',
      );
      expect(readDisk(root, 'docs/draft-policies/greeting/questions/beta-rule.md')).toContain(
        '# GREET-006 미결 질문',
      );
      expect(readDisk(root, 'docs/draft-policies/greeting/questions/beta-rule.md')).toContain(
        '- 정책: [GREET-006. 베타 규칙](../beta-rule.md)',
      );
      expect(readDisk(root, 'docs/draft-policies/greeting/decisions/beta-rule.md')).toContain(
        '# GREET-006 결정 기록',
      );
      expect(readDisk(root, 'docs/draft-policies/greeting/decisions/beta-rule.md')).toContain(
        '- 정책: [GREET-006. 베타 규칙](../beta-rule.md)',
      );
    });

    it('<NEW> 명시 시 지정한 키로 바꾸고 초안 정책의 change.json 과 참조를 갱신한다', async () => {
      setupBaseMain();
      git(root, 'checkout', '-q', '-b', 'feature/draft-rekey');

      const changeId = '2026-12-06-draft-rekey';
      writeOpenChange(changeId, '초안 재키', {
        retires: [
          { key: 'GREET-001', supersededBy: 'GREET-002' },
          { key: 'GREET-099', supersededBy: null },
        ],
        proposal: [
          '# 초안 재키',
          '',
          '본문 참조 policy:GREET-002 는 바뀐다.',
          '인라인 코드 `policy:GREET-002` 는 유지된다.',
          '<!-- policy:GREET-002 주석도 유지된다 -->',
          '',
          '```ts',
          '// policy:GREET-002 코드 블록도 유지된다',
          '```',
          '',
        ].join('\n'),
      });
      writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '새 인사말',
        status: '초안',
        fileName: 'new-greeting',
        rules: '1. 새 인사말 규칙을 따른다.',
      });
      writeFile(root, 'src/new-greeting.ts', '// policy:GREET-002\nexport const x = 1;\n');
      writeFile(
        root,
        'src/new-greeting.test.ts',
        '// policy:GREET-002\nimport { x } from "./new-greeting";\nvoid x;\n',
      );
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '새 인사말',
              status: '초안',
              path: 'docs/draft-policies/greeting/new-greeting.md',
              change: changeId,
            },
          ],
          retired: [],
        }),
      );

      const res = await runCli(root, [
        'policy',
        'rekey',
        'GREET-002',
        'GREET-010',
        '--change',
        changeId,
      ]);
      expect(res.code).toBe(ExitCode.ok);
      expect(res.out).toBe('GREET-010\n');
      expect(res.err).toBe('');

      expect(readDisk(root, `docs/changes/${changeId}/change.json`)).toContain(
        '{ "key": "GREET-001", "supersededBy": "GREET-010" }',
      );
      expect(readDisk(root, `docs/changes/${changeId}/change.json`)).toContain(
        '{ "key": "GREET-099", "supersededBy": null }',
      );
      expect(readDisk(root, 'src/new-greeting.ts')).toContain('// policy:GREET-010');
      expect(readDisk(root, 'src/new-greeting.test.ts')).toContain('// policy:GREET-010');

      const proposal = readDisk(root, `docs/changes/${changeId}/proposal.md`);
      expect(proposal).toContain('본문 참조 policy:GREET-010 는 바뀐다.');
      expect(proposal).toContain('인라인 코드 `policy:GREET-002` 는 유지된다.');
      expect(proposal).toContain('<!-- policy:GREET-002 주석도 유지된다 -->');
      expect(proposal).toContain('// policy:GREET-002 코드 블록도 유지된다');
    });

    it('승인 정책 재키 시 본인과 다른 승인·시행 정책의 rulesHash 를 다시 계산한다', async () => {
      setupBaseMain();
      git(root, 'checkout', '-q', '-b', 'feature/approved-rekey');

      const changeId = '2026-12-06-approved-rekey';
      writeOpenChange(changeId, '승인 재키', {
        retires: [{ key: 'GREET-001', supersededBy: 'GREET-002' }],
      });

      const selfBody = writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '자기 참조 정책',
        status: '승인',
        fileName: 'self-ref',
        approvalDate: '2026-12-06',
        rules: '1. policy:GREET-002 의 세칙을 따른다.\n2. 코드 스팬 `policy:GREET-002` 는 그대로.',
      });
      const siblingBody = writeDraftPolicyFiles({
        key: 'GREET-003',
        title: '연관 승인 정책',
        status: '승인',
        fileName: 'sibling-ref',
        approvalDate: '2026-12-06',
        rules: '1. policy:GREET-002 이후에 적용한다.',
      });
      const updatedEnforcedBody = policyBodyDoc({
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        fileName: 'greeting-format',
        approvalDate: '2026-11-15',
        effectiveDate: '2026-11-20',
        rules: '1. 인사말은 policy:GREET-002 와 함께 적용한다.',
      });
      writeFile(root, 'docs/policies/greeting/greeting-format.md', updatedEnforcedBody);

      const initialSelfHash = rulesHash(selfBody);
      const initialSiblingHash = rulesHash(siblingBody);
      const initialEnforcedHash = rulesHash(updatedEnforcedBody);
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            { ...GREET_001, rulesHash: initialEnforcedHash },
            {
              key: 'GREET-002',
              title: '자기 참조 정책',
              status: '승인',
              path: 'docs/draft-policies/greeting/self-ref.md',
              rulesHash: initialSelfHash,
              change: changeId,
            },
            {
              key: 'GREET-003',
              title: '연관 승인 정책',
              status: '승인',
              path: 'docs/draft-policies/greeting/sibling-ref.md',
              rulesHash: initialSiblingHash,
              change: changeId,
            },
          ],
          retired: [],
        }),
      );
      commitAll(root, 'branch policies');

      const res = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(res.code).toBe(ExitCode.ok);
      expect(res.out).toBe('GREET-004\n');
      expect(res.err).toBe('');

      const nextSelfBody = readDisk(root, 'docs/draft-policies/greeting/self-ref.md');
      const nextSiblingBody = readDisk(root, 'docs/draft-policies/greeting/sibling-ref.md');
      const nextEnforcedBody = readDisk(root, 'docs/policies/greeting/greeting-format.md');

      expect(nextSelfBody).toContain('1. policy:GREET-004 의 세칙을 따른다.');
      expect(nextSelfBody).toContain('`policy:GREET-002`');
      expect(nextSiblingBody).toContain('1. policy:GREET-004 이후에 적용한다.');
      expect(nextEnforcedBody).toContain('1. 인사말은 policy:GREET-004 와 함께 적용한다.');

      const registryText = readDisk(root, REGISTRY_PATH);
      expect(rulesHash(nextSelfBody)).not.toBe(initialSelfHash);
      expect(rulesHash(nextSiblingBody)).not.toBe(initialSiblingHash);
      expect(rulesHash(nextEnforcedBody)).not.toBe(initialEnforcedHash);
      expect(registryText).toContain(`"key": "GREET-004"`);
      expect(registryText).toContain(`"rulesHash": "${rulesHash(nextSelfBody)}"`);
      expect(registryText).toContain(`"rulesHash": "${rulesHash(nextSiblingBody)}"`);
      expect(registryText).toContain(`"rulesHash": "${rulesHash(nextEnforcedBody)}"`);
    });

    it('시나리오 (4): 병렬 브랜치 키 충돌을 rekey 로 해소하고 main 병합 뒤 check --fast 가 통과한다', async () => {
      setupBaseMain();

      git(root, 'checkout', '-q', '-b', 'branch-1');
      const change1 = '2026-12-06-branch-one';
      writeOpenChange(change1, '브랜치 1 변경');
      const body1 = writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '알파 인사말',
        status: '승인',
        fileName: 'alpha-greeting',
        approvalDate: '2026-12-06',
        rules: '1. 알파 인사말은 느낌표로 끝낸다.',
      });
      writeFile(
        root,
        'src/alpha.ts',
        '// policy:GREET-002\nexport function alpha(): string { return "hi!"; }\n',
      );
      writeFile(
        root,
        'src/alpha.test.ts',
        '// policy:GREET-002\nimport { alpha } from "./alpha";\nvoid alpha();\n',
      );
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '알파 인사말',
              status: '승인',
              path: 'docs/draft-policies/greeting/alpha-greeting.md',
              rulesHash: rulesHash(body1),
              change: change1,
            },
          ],
          retired: [],
        }),
      );
      commitAll(root, 'branch-1 adds GREET-002');

      git(root, 'checkout', '-q', '-b', 'branch-2', 'main');
      const change2 = '2026-12-06-branch-two';
      writeOpenChange(change2, '브랜치 2 변경');
      const body2 = writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '베타 인사말',
        status: '승인',
        fileName: 'beta-greeting',
        approvalDate: '2026-12-06',
        rules: '1. 베타 인사말은 마침표로 끝낸다.',
      });
      writeFile(
        root,
        'src/beta.ts',
        '// policy:GREET-002\nexport function beta(): string { return "hello."; }\n',
      );
      writeFile(
        root,
        'src/beta.test.ts',
        '// policy:GREET-002\nimport { beta } from "./beta";\nvoid beta();\n',
      );
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '베타 인사말',
              status: '승인',
              path: 'docs/draft-policies/greeting/beta-greeting.md',
              rulesHash: rulesHash(body2),
              change: change2,
            },
          ],
          retired: [],
        }),
      );
      commitAll(root, 'branch-2 adds GREET-002');

      git(root, 'checkout', '-q', 'main');
      git(root, 'merge', '-q', '--no-ff', 'branch-1', '-m', 'merge branch-1');

      git(root, 'checkout', '-q', 'branch-2');
      const rekeyRes = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', change2]);
      expect(rekeyRes.code).toBe(ExitCode.ok);
      expect(rekeyRes.out).toBe('GREET-003\n');
      expect(rekeyRes.err).toBe('');
      commitAll(root, 'branch-2 rekey GREET-002 to GREET-003');

      let mergeConflicted = false;
      try {
        git(root, 'merge', '-q', '--no-edit', 'main');
      } catch {
        mergeConflicted = true;
        const mergedRegistry = serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '알파 인사말',
              status: '승인',
              path: 'docs/draft-policies/greeting/alpha-greeting.md',
              rulesHash: rulesHash(body1),
              change: change1,
            },
            {
              key: 'GREET-003',
              title: '베타 인사말',
              status: '승인',
              path: 'docs/draft-policies/greeting/beta-greeting.md',
              rulesHash: rulesHash(body2),
              change: change2,
            },
          ],
          retired: [],
        });
        writeFile(root, REGISTRY_PATH, mergedRegistry);
        commitAll(root, 'merge main after rekey');
      }
      expect(mergeConflicted).toBe(true);

      expect(readDisk(root, 'src/alpha.ts')).toContain('// policy:GREET-002');
      expect(readDisk(root, 'src/alpha.test.ts')).toContain('// policy:GREET-002');
      expect(readDisk(root, 'docs/draft-policies/greeting/alpha-greeting.md')).toContain(
        '# GREET-002. 알파 인사말',
      );
      expect(readDisk(root, 'src/beta.ts')).toContain('// policy:GREET-003');
      expect(readDisk(root, 'src/beta.test.ts')).toContain('// policy:GREET-003');
      expect(readDisk(root, 'docs/draft-policies/greeting/beta-greeting.md')).toContain(
        '# GREET-003. 베타 인사말',
      );

      const checkRes = await runCli(root, ['check', '--fast']);
      expect(checkRes.err).toBe('');
      expect(checkRes.out).toBe('');
      expect(checkRes.code).toBe(ExitCode.ok);
    });

    it('기준 ref 에서 바꾸지 않은 파일 안의 policy:<OLD> 는 건드리지 않는다', async () => {
      setupBaseMain();
      writeFile(root, 'src/preexisting.ts', '// policy:GREET-002\nexport const keep = true;\n');
      commitAll(root, 'add preexisting file on main');

      git(root, 'checkout', '-q', '-b', 'feature/branch-scope');
      const changeId = '2026-12-06-branch-scope';
      writeOpenChange(changeId, '범위 확인');
      writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '범위 정책',
        status: '초안',
        fileName: 'scope-rule',
        rules: '1. 범위 규칙.',
      });
      writeFile(root, 'src/branch-file.ts', '// policy:GREET-002\nexport const moved = true;\n');
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '범위 정책',
              status: '초안',
              path: 'docs/draft-policies/greeting/scope-rule.md',
              change: changeId,
            },
          ],
          retired: [],
        }),
      );
      commitAll(root, 'branch work');

      const res = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(res.code).toBe(ExitCode.ok);
      expect(res.out).toBe('GREET-003\n');
      expect(readDisk(root, 'src/branch-file.ts')).toContain('// policy:GREET-003');
      expect(readDisk(root, 'src/preexisting.ts')).toBe(
        '// policy:GREET-002\nexport const keep = true;\n',
      );
    });

    it('커밋이 아직 없는 저장소(no-commits)에서는 전체 파일 목록으로 폴백해 참조를 치환한다', async () => {
      for (const [p, c] of Object.entries(sampleFiles)) writeFile(root, p, c);
      writeFile(root, 'src/fallback.ts', '// policy:GREET-002\nexport const ok = true;\n');

      const res = await runCli(root, [
        'policy',
        'rekey',
        'GREET-002',
        '--change',
        '2026-12-05-add-ending',
      ]);
      expect(res.code).toBe(ExitCode.ok);
      expect(res.out).toBe('GREET-004\n');
      expect(readDisk(root, 'src/fallback.ts')).toContain('// policy:GREET-004');
    });
  });

  describe('거부 조건 (종료 코드 1, 디스크 무변경)', () => {
    function setupBranchDraft(options?: {
      changeId?: string;
      status?: '초안' | '승인';
      key?: string;
      extraPolicies?: readonly PolicyData[];
      retired?: readonly RetiredData[];
      domains?: readonly DomainData[];
    }): string {
      setupBaseMain({ domains: options?.domains });
      git(root, 'checkout', '-q', '-b', 'feature/reject-case');
      const changeId = options?.changeId ?? '2026-12-06-reject';
      const key = options?.key ?? 'GREET-002';
      const status = options?.status ?? '초안';
      writeOpenChange(changeId, '거부 테스트');
      const body = writeDraftPolicyFiles({
        key,
        title: '테스트 규칙',
        status,
        fileName: 'test-rule',
        approvalDate: status === '승인' ? '2026-12-06' : undefined,
        rules: '1. 테스트 규칙.',
      });
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: options?.domains ?? [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key,
              title: '테스트 규칙',
              status,
              path: 'docs/draft-policies/greeting/test-rule.md',
              ...(status === '승인' ? { rulesHash: rulesHash(body) } : {}),
              change: changeId,
            },
            ...(options?.extraPolicies ?? []),
          ],
          retired: options?.retired ?? [],
        }),
      );
      return changeId;
    }

    it('존재하지 않는 키를 거부한다', async () => {
      const changeId = setupBranchDraft();
      const before = snapshotDir(root);
      const res = await runCli(root, ['policy', 'rekey', 'GREET-099', '--change', changeId]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain('GREET-099');
      expect(snapshotDir(root)).toEqual(before);
    });

    it('시행 정책을 거부한다', async () => {
      const changeId = setupBranchDraft();
      const before = snapshotDir(root);
      const res = await runCli(root, ['policy', 'rekey', 'GREET-001', '--change', changeId]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain('시행');
      expect(snapshotDir(root)).toEqual(before);
    });

    it('다른 변경에 속한 정책을 거부한다', async () => {
      setupBranchDraft({ changeId: '2026-12-06-owner' });
      writeOpenChange('2026-12-06-other', '다른 변경');
      const before = snapshotDir(root);
      const res = await runCli(root, [
        'policy',
        'rekey',
        'GREET-002',
        '--change',
        '2026-12-06-other',
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain('2026-12-06-other');
      expect(snapshotDir(root)).toEqual(before);
    });

    it('기준 registry(merge-base) policies 에 이미 있는 키를 거부한다', async () => {
      const changeId = '2026-12-06-in-base';
      setupBaseMain();
      writeOpenChange(changeId, '기준에 있는 초안');
      writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '기준 초안',
        status: '초안',
        fileName: 'base-draft',
        rules: '1. 기준에 이미 존재.',
      });
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '기준 초안',
              status: '초안',
              path: 'docs/draft-policies/greeting/base-draft.md',
              change: changeId,
            },
          ],
          retired: [],
        }),
      );
      commitAll(root, 'base has GREET-002');
      git(root, 'checkout', '-q', '-b', 'feature/from-base');

      const before = snapshotDir(root);
      const res = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain('기준 registry');
      expect(snapshotDir(root)).toEqual(before);
    });

    it('기준 브랜치 위에서 HEAD 에 이미 커밋된 키를 거부한다', async () => {
      const changeId = '2026-12-06-on-main';
      setupBaseMain();
      writeOpenChange(changeId, 'main 위 커밋');
      writeDraftPolicyFiles({
        key: 'GREET-002',
        title: 'main 초안',
        status: '초안',
        fileName: 'main-draft',
        rules: '1. main 에 커밋됨.',
      });
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: 'main 초안',
              status: '초안',
              path: 'docs/draft-policies/greeting/main-draft.md',
              change: changeId,
            },
          ],
          retired: [],
        }),
      );
      commitAll(root, 'commit draft directly on main');

      const before = snapshotDir(root);
      const res = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain('기준 registry');
      expect(snapshotDir(root)).toEqual(before);
    });

    it('기준 registry(merge-base) retired 에 이미 있는 키를 거부한다', async () => {
      setupBaseMain({
        retired: [
          {
            key: 'GREET-002',
            title: '기준 은퇴 키',
            was: '초안',
            date: '2026-12-01',
            change: '2026-12-01-old',
            supersededBy: null,
          },
        ],
      });
      git(root, 'checkout', '-q', '-b', 'feature/reuse-base-retired');
      const changeId = '2026-12-06-reuse';
      writeOpenChange(changeId, '재사용 시도');
      writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '재사용',
        status: '초안',
        fileName: 'reuse-rule',
        rules: '1. 재사용.',
      });
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '재사용',
              status: '초안',
              path: 'docs/draft-policies/greeting/reuse-rule.md',
              change: changeId,
            },
          ],
          retired: [
            {
              key: 'GREET-002',
              title: '기준 은퇴 키',
              was: '초안',
              date: '2026-12-01',
              change: '2026-12-01-old',
              supersededBy: null,
            },
          ],
        }),
      );

      const before = snapshotDir(root);
      const res = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain('기준 registry');
      expect(snapshotDir(root)).toEqual(before);
    });

    it('열려 있지 않은 --change(없음 또는 보관됨)를 거부한다', async () => {
      setupBranchDraft();
      writeOpenChange('2026-12-01-archived', '보관 변경', { archived: true });
      const before = snapshotDir(root);

      const missing = await runCli(root, [
        'policy',
        'rekey',
        'GREET-002',
        '--change',
        '2026-12-06-nope',
      ]);
      expect(missing.code).toBe(ExitCode.violation);
      expect(missing.out).toBe('');
      expect(missing.err).not.toBe('');
      expect(snapshotDir(root)).toEqual(before);

      const archived = await runCli(root, [
        'policy',
        'rekey',
        'GREET-002',
        '--change',
        '2026-12-01-archived',
      ]);
      expect(archived.code).toBe(ExitCode.violation);
      expect(archived.out).toBe('');
      expect(archived.err).not.toBe('');
      expect(snapshotDir(root)).toEqual(before);
    });

    it.each([
      ['본문', 'docs/draft-policies/greeting/test-rule.md'],
      ['미결 질문', 'docs/draft-policies/greeting/questions/test-rule.md'],
      ['결정 기록', 'docs/draft-policies/greeting/decisions/test-rule.md'],
    ])('3파일 중 %s 파일이 누락되면 거부한다', async (_label, missingPath) => {
      const changeId = setupBranchDraft();
      rmSync(join(root, missingPath));
      const before = snapshotDir(root);

      const res = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain(missingPath);
      expect(snapshotDir(root)).toEqual(before);
    });

    it.each(['greet-003', 'GREET-3', 'GREET-1000', 'G-003', 'INVALID'])(
      '잘못된 <NEW> 형식 "%s" 을 거부한다',
      async (badKey) => {
        const changeId = setupBranchDraft();
        const before = snapshotDir(root);
        const res = await runCli(root, [
          'policy',
          'rekey',
          'GREET-002',
          badKey,
          '--change',
          changeId,
        ]);
        expect(res.code).toBe(ExitCode.violation);
        expect(res.out).toBe('');
        expect(res.err).toContain(badKey);
        expect(snapshotDir(root)).toEqual(before);
      },
    );

    it('<NEW> === <OLD> 를 거부한다', async () => {
      const changeId = setupBranchDraft();
      const before = snapshotDir(root);
      const res = await runCli(root, [
        'policy',
        'rekey',
        'GREET-002',
        'GREET-002',
        '--change',
        changeId,
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain('GREET-002');
      expect(snapshotDir(root)).toEqual(before);
    });

    it('다른 영역 코드의 <NEW> 를 거부한다', async () => {
      const changeId = setupBranchDraft({ domains: [GREET_DOMAIN, AUTH_DOMAIN] });
      const before = snapshotDir(root);
      const res = await runCli(root, [
        'policy',
        'rekey',
        'GREET-002',
        'AUTH-001',
        '--change',
        changeId,
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain('영역 코드');
      expect(snapshotDir(root)).toEqual(before);
    });

    it('로컬 policies 나 retired 에 이미 있는 <NEW> 를 거부한다', async () => {
      const changeId = setupBranchDraft({
        retired: [
          {
            key: 'GREET-005',
            title: '은퇴 정책',
            was: '초안',
            date: '2026-12-06',
            change: '2026-12-06-reject',
            supersededBy: null,
          },
        ],
      });
      const before = snapshotDir(root);

      const usedInPolicies = await runCli(root, [
        'policy',
        'rekey',
        'GREET-002',
        'GREET-001',
        '--change',
        changeId,
      ]);
      expect(usedInPolicies.code).toBe(ExitCode.violation);
      expect(usedInPolicies.out).toBe('');
      expect(usedInPolicies.err).toContain('GREET-001');
      expect(snapshotDir(root)).toEqual(before);

      const usedInRetired = await runCli(root, [
        'policy',
        'rekey',
        'GREET-002',
        'GREET-005',
        '--change',
        changeId,
      ]);
      expect(usedInRetired.code).toBe(ExitCode.violation);
      expect(usedInRetired.out).toBe('');
      expect(usedInRetired.err).toContain('GREET-005');
      expect(snapshotDir(root)).toEqual(before);
    });

    it('기준 브랜치 tip 의 policies 나 retired 에 이미 있는 <NEW> 를 거부한다', async () => {
      setupBaseMain();
      git(root, 'checkout', '-q', '-b', 'branch-1');
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-003',
              title: 'tip 정책',
              status: '초안',
              path: 'docs/draft-policies/greeting/tip-policy.md',
              change: '2026-12-06-tip',
            },
          ],
          retired: [
            {
              key: 'GREET-004',
              title: 'tip 은퇴',
              was: '초안',
              date: '2026-12-06',
              change: '2026-12-06-tip',
              supersededBy: null,
            },
          ],
        }),
      );
      commitAll(root, 'tip adds 003 and retires 004');
      git(root, 'checkout', '-q', 'main');
      git(root, 'merge', '-q', '--ff-only', 'branch-1');

      git(root, 'checkout', '-q', '-b', 'branch-2', 'HEAD~1');
      const changeId = '2026-12-06-b2';
      writeOpenChange(changeId, '브랜치 2');
      writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '로컬 정책',
        status: '초안',
        fileName: 'local-rule',
        rules: '1. 로컬 규칙.',
      });
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '로컬 정책',
              status: '초안',
              path: 'docs/draft-policies/greeting/local-rule.md',
              change: changeId,
            },
          ],
          retired: [],
        }),
      );
      const before = snapshotDir(root);

      const collideTipPolicy = await runCli(root, [
        'policy',
        'rekey',
        'GREET-002',
        'GREET-003',
        '--change',
        changeId,
      ]);
      expect(collideTipPolicy.code).toBe(ExitCode.violation);
      expect(collideTipPolicy.out).toBe('');
      expect(collideTipPolicy.err).toContain('GREET-003');
      expect(snapshotDir(root)).toEqual(before);

      const collideTipRetired = await runCli(root, [
        'policy',
        'rekey',
        'GREET-002',
        'GREET-004',
        '--change',
        changeId,
      ]);
      expect(collideTipRetired.code).toBe(ExitCode.violation);
      expect(collideTipRetired.out).toBe('');
      expect(collideTipRetired.err).toContain('GREET-004');
      expect(snapshotDir(root)).toEqual(before);
    });

    it('자동 발급 시 번호가 999 를 넘으면 거부한다', async () => {
      const changeId = setupBranchDraft({
        retired: [
          {
            key: 'GREET-999',
            title: '마지막 번호',
            was: '초안',
            date: '2026-12-06',
            change: '2026-12-06-reject',
            supersededBy: null,
          },
        ],
      });
      const before = snapshotDir(root);
      const res = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain('999');
      expect(snapshotDir(root)).toEqual(before);
    });

    it('registry.json 이 없거나 깨졌으면 거부한다', async () => {
      const changeId = setupBranchDraft();
      rmSync(join(root, REGISTRY_PATH));
      const beforeMissing = snapshotDir(root);
      const missing = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(missing.code).toBe(ExitCode.violation);
      expect(missing.err).toContain('registry-invalid');
      expect(snapshotDir(root)).toEqual(beforeMissing);

      writeFile(root, REGISTRY_PATH, '{broken json');
      const beforeBroken = snapshotDir(root);
      const broken = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(broken.code).toBe(ExitCode.violation);
      expect(broken.err).toContain('registry-invalid');
      expect(snapshotDir(root)).toEqual(beforeBroken);
    });

    it('config.json 이 없거나 깨졌으면 거부한다', async () => {
      const changeId = setupBranchDraft();
      rmSync(join(root, CONFIG_PATH));
      const beforeMissing = snapshotDir(root);
      const missing = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(missing.code).toBe(ExitCode.violation);
      expect(missing.err).toContain('config-invalid');
      expect(snapshotDir(root)).toEqual(beforeMissing);

      writeFile(root, CONFIG_PATH, '{broken json');
      const beforeBroken = snapshotDir(root);
      const broken = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(broken.code).toBe(ExitCode.violation);
      expect(broken.err).toContain('config-invalid');
      expect(snapshotDir(root)).toEqual(beforeBroken);
    });

    it('사전 변조된 승인 정책이나 규칙 절 밖만 수정된 정책의 rulesHash 를 덮어쓰지 않는다', async () => {
      setupBaseMain();
      git(root, 'checkout', '-q', '-b', 'feature/tampered-rekey');
      const changeId = '2026-12-06-tampered';
      writeOpenChange(changeId, '사전 변조 테스트');

      const originalBody = writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '변조 대상',
        status: '승인',
        fileName: 'tampered-rule',
        rules: '1. 원래 규칙.',
      });
      const originalHash = rulesHash(originalBody);
      const tamperedBody = originalBody.replace('1. 원래 규칙.', '1. 무단 변조된 규칙.');
      writeFile(root, 'docs/draft-policies/greeting/tampered-rule.md', tamperedBody);

      const otherOriginal = readDisk(root, 'docs/policies/greeting/greeting-format.md');
      const otherTampered = otherOriginal
        .replace('1. 인사말은 `안녕하세요, <이름>님.` 형식이다.', '1. 무단 변조된 시행 규칙.')
        .replace(
          '제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.',
          '참고 policy:GREET-002 근거.',
        );
      writeFile(root, 'docs/policies/greeting/greeting-format.md', otherTampered);

      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '변조 대상',
              status: '승인',
              path: 'docs/draft-policies/greeting/tampered-rule.md',
              rulesHash: originalHash,
              change: changeId,
            },
          ],
          retired: [],
        }),
      );
      commitAll(root, 'tampered policies');

      const rekeyRes = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(rekeyRes.code).toBe(ExitCode.ok);
      expect(rekeyRes.out).toBe('GREET-003\n');

      const regText = readDisk(root, REGISTRY_PATH);
      expect(regText).toContain(`"rulesHash": "${originalHash}"`);
      expect(regText).toContain(`"rulesHash": "${GREET_001.rulesHash ?? ''}"`);

      const checkRes = await runCli(root, ['check', '--fast']);
      expect(checkRes.code).toBe(ExitCode.violation);
      expect(checkRes.err).toContain('policy-body-changed');
    });

    it('얕은 클론(단일 브랜치 포함), 로컬·CI 기준 ref 누락, merge-base 없는 고아 브랜치에서 rekey 를 거부한다', async () => {
      setupBaseMain();
      const changeId = '2026-12-06-shallow';
      writeOpenChange(changeId, '얕은 클론 테스트');
      writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '기준 브랜치 초안',
        status: '초안',
        fileName: 'shallow-rule',
        rules: '1. 얕은 클론 규칙.',
      });
      writeFile(root, 'src/other.ts', '// policy:GREET-002\nexport const other = 1;\n');
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '기준 브랜치 초안',
              status: '초안',
              path: 'docs/draft-policies/greeting/shallow-rule.md',
              change: changeId,
            },
          ],
          retired: [],
        }),
      );
      commitAll(root, 'commit with GREET-002 on main');

      git(root, 'checkout', '-q', '-b', 'feature/single-branch');
      writeFile(root, 'src/feature-only.ts', 'export const featureOnly = true;\n');
      commitAll(root, 'feature commit');
      git(root, 'checkout', '-q', 'main');

      const shallowDir = makeTempDir();
      try {
        const cloneRoot = join(shallowDir, 'clone');
        git(shallowDir, 'clone', '-q', '--depth=1', `file://${root}`, cloneRoot);
        const beforeOther = readDisk(cloneRoot, 'src/other.ts');

        const localShallow = await runCli(cloneRoot, [
          'policy',
          'rekey',
          'GREET-002',
          '--change',
          changeId,
        ]);
        expect(localShallow.code).toBe(ExitCode.violation);
        expect(localShallow.err).toContain('얕은 클론');
        expect(readDisk(cloneRoot, 'src/other.ts')).toBe(beforeOther);

        const ciShallow = await runCli(
          cloneRoot,
          ['policy', 'rekey', 'GREET-002', '--change', changeId],
          { ...testEnv, CI: 'true' },
        );
        expect(ciShallow.code).toBe(ExitCode.violation);
        expect(ciShallow.err).toContain('얕은 클론');

        // Single-branch shallow clone (--depth=1 --branch feature): origin/main is absent
        const singleBranchRoot = join(shallowDir, 'single-branch-clone');
        git(
          shallowDir,
          'clone',
          '-q',
          '--depth=1',
          '--branch',
          'feature/single-branch',
          `file://${root}`,
          singleBranchRoot,
        );
        const beforeSingle = snapshotDir(singleBranchRoot);
        const singleLocal = await runCli(singleBranchRoot, [
          'policy',
          'rekey',
          'GREET-002',
          'GREET-009',
          '--change',
          changeId,
        ]);
        expect(singleLocal.code).toBe(ExitCode.violation);
        expect(singleLocal.out).toBe('');
        expect(singleLocal.err).toContain('기준 브랜치');
        expect(snapshotDir(singleBranchRoot)).toEqual(beforeSingle);

        const singleCi = await runCli(
          singleBranchRoot,
          ['policy', 'rekey', 'GREET-002', 'GREET-009', '--change', changeId],
          { ...testEnv, CI: 'true' },
        );
        expect(singleCi.code).toBe(ExitCode.violation);
        expect(singleCi.err).toContain('기준 브랜치');
        expect(snapshotDir(singleBranchRoot)).toEqual(beforeSingle);
      } finally {
        removeDir(shallowDir);
      }

      // Local and CI ref-not-found rejection
      const noRefDir = makeTempDir();
      try {
        const repoDir = join(noRefDir, 'repo');
        mkdirSync(repoDir);
        initRepo(repoDir);
        for (const [p, c] of Object.entries(sampleFiles)) writeFile(repoDir, p, c);
        commitAll(repoDir, 'init');
        git(repoDir, 'branch', '-m', 'main', 'develop');
        const beforeNoRef = snapshotDir(repoDir);

        const localMissing = await runCli(repoDir, [
          'policy',
          'rekey',
          'GREET-002',
          '--change',
          '2026-12-05-add-ending',
        ]);
        expect(localMissing.code).toBe(ExitCode.violation);
        expect(localMissing.out).toBe('');
        expect(localMissing.err).toContain('기준 브랜치');
        expect(snapshotDir(repoDir)).toEqual(beforeNoRef);

        const ciMissing = await runCli(
          repoDir,
          ['policy', 'rekey', 'GREET-002', '--change', '2026-12-05-add-ending'],
          { ...testEnv, CI: 'true' },
        );
        expect(ciMissing.code).toBe(ExitCode.violation);
        expect(ciMissing.err).toContain('기준 브랜치');
        expect(snapshotDir(repoDir)).toEqual(beforeNoRef);
      } finally {
        removeDir(noRefDir);
      }

      // Unrelated history (base ref exists, merge-base missing) rejection
      git(root, 'checkout', '-q', '--orphan', 'orphan-branch');
      commitAll(root, 'orphan root');
      const orphanRes = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(orphanRes.code).toBe(ExitCode.violation);
      expect(orphanRes.err).toContain('merge-base');
    });

    it('바이너리(NUL 바이트) 및 비-UTF-8 파일은 손상시키지 않고 건너뛴다', async () => {
      setupBaseMain();
      git(root, 'checkout', '-q', '-b', 'feature/binary-skip');
      const changeId = '2026-12-06-binary';
      writeOpenChange(changeId, '바이너리 건너뛰기');
      writeDraftPolicyFiles({
        key: 'GREET-002',
        title: '바이너리 테스트',
        status: '초안',
        fileName: 'binary-rule',
        rules: '1. 바이너리 테스트.',
      });
      writeFile(
        root,
        REGISTRY_PATH,
        serializeRegistry({
          domains: [GREET_DOMAIN],
          policies: [
            GREET_001,
            {
              key: 'GREET-002',
              title: '바이너리 테스트',
              status: '초안',
              path: 'docs/draft-policies/greeting/binary-rule.md',
              change: changeId,
            },
          ],
          retired: [],
        }),
      );
      const nulBytes = Buffer.from('// policy:GREET-002\0binary\n', 'utf8');
      const badUtf8Bytes = Buffer.concat([
        Buffer.from([0xff, 0xfe, 0x80]),
        Buffer.from('// policy:GREET-002\n', 'utf8'),
      ]);
      mkdirSync(join(root, 'src'), { recursive: true });
      writeFileSync(join(root, 'src/nul.ts'), nulBytes);
      writeFileSync(join(root, 'src/invalid-utf8.ts'), badUtf8Bytes);
      writeFile(root, 'src/text.ts', '// policy:GREET-002\nexport const x = 1;\n');
      commitAll(root, 'add binary and text files');

      const res = await runCli(root, ['policy', 'rekey', 'GREET-002', '--change', changeId]);
      expect(res.code).toBe(ExitCode.ok);
      expect(res.out).toBe('GREET-003\n');
      expect(readFileSync(join(root, 'src/nul.ts'))).toEqual(nulBytes);
      expect(readFileSync(join(root, 'src/invalid-utf8.ts'))).toEqual(badUtf8Bytes);
      expect(readDisk(root, 'src/text.ts')).toContain('policy:GREET-003');
    });
  });

  describe('사용법 오류 (종료 코드 2)', () => {
    it.each([
      ['인자 0개', ['policy', 'rekey', '--change', '2026-12-06-a']],
      [
        '인자 3개 이상',
        ['policy', 'rekey', 'GREET-002', 'GREET-003', 'EXTRA', '--change', '2026-12-06-a'],
      ],
      ['--change 누락', ['policy', 'rekey', 'GREET-002']],
      ['--change 값 누락', ['policy', 'rekey', 'GREET-002', '--change']],
      [
        '--change 중복',
        ['policy', 'rekey', 'GREET-002', '--change', '2026-12-06-a', '--change', '2026-12-06-b'],
      ],
      ['알 수 없는 긴 옵션', ['policy', 'rekey', 'GREET-002', '--change', '2026-12-06-a', '--foo']],
      ['알 수 없는 짧은 옵션', ['policy', 'rekey', 'GREET-002', '--change', '2026-12-06-a', '-x']],
    ])('%s 이면 사용법을 stderr 로 내고 종료 코드 2 를 반환한다', async (_label, argv) => {
      setupBaseMain();
      const before = snapshotDir(root);
      const res = await runCli(root, argv);
      expect(res.code).toBe(ExitCode.internal);
      expect(res.out).toBe('');
      expect(res.err).toBe(REKEY_USAGE);
      expect(snapshotDir(root)).toEqual(before);
    });
  });
});
