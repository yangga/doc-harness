import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { serializeChangeJson, serializeRegistry } from '../../src/commands/serialize.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const STATUS_USAGE = 'usage: dh change status [<id>]\n';
const SAMPLE_HASH = `sha256:${'a'.repeat(64)}`;

interface Result {
  code: number;
  out: string;
  err: string;
}

function makeIo(cwd: string): { io: Io; out: () => string; err: () => string } {
  let stdout = '';
  let stderr = '';
  const io: Io = {
    cwd,
    env: testEnv,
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

async function runCli(cwd: string, argv: readonly string[]): Promise<Result> {
  const { io, out, err } = makeIo(cwd);
  const code = await run(argv, io);
  return { code, out: out(), err: err() };
}

let root = '';

function setupSampleProject(): void {
  for (const [path, content] of Object.entries(sampleFiles)) {
    writeFile(root, path, content);
  }
  commitAll(root, 'sample');
}

function writeOpenChange(
  id: string,
  title: string,
  createdAt: string,
  options?: {
    retires?: readonly { key: string; supersededBy: string | null }[];
    dropped?: readonly string[];
    result?: { closedAt: string; enforced: readonly string[]; retired: readonly string[] } | null;
  },
): void {
  const dir = `docs/changes/${id}`;
  writeFile(
    root,
    `${dir}/change.json`,
    serializeChangeJson({
      id,
      title,
      createdAt,
      retires: options?.retires ?? [],
      dropped: options?.dropped ?? [],
      result: options?.result ?? null,
    }),
  );
  writeFile(root, `${dir}/proposal.md`, `# ${title}\n`);
  writeFile(root, `${dir}/tasks.md`, `# ${title} 할 일\n`);
  writeFile(root, `${dir}/decisions.md`, '없음\n');
}

beforeEach(() => {
  root = makeTempDir();
  initRepo(root);
});

afterEach(() => {
  removeDir(root);
});

describe('change status', () => {
  it('prints empty message when no open changes exist including when only archived changes exist', async () => {
    setupSampleProject();
    rmSync(join(root, 'docs/changes/2026-12-05-add-ending'), { recursive: true, force: true });

    expect(await runCli(root, ['change', 'status'])).toEqual({
      code: ExitCode.ok,
      out: '열린 변경이 없다\n',
      err: '',
    });

    rmSync(join(root, 'docs/changes'), { recursive: true, force: true });

    expect(await runCli(root, ['change', 'status'])).toEqual({
      code: ExitCode.ok,
      out: '열린 변경이 없다\n',
      err: '',
    });
  });

  it('lists multiple open changes sorted by id in code unit order and excludes archived ones', async () => {
    setupSampleProject();
    writeOpenChange('2026-12-09-zebra', '마지막 변경', '2026-12-09');
    writeOpenChange('2026-12-01-alpha', '첫 번째 변경', '2026-12-01');
    writeOpenChange('2026-12-05-add-a', '같은 날 앞선 변경', '2026-12-05');

    const res = await runCli(root, ['change', 'status']);
    expect(res).toEqual({
      code: ExitCode.ok,
      out: [
        '2026-12-01-alpha\t첫 번째 변경',
        '2026-12-05-add-a\t같은 날 앞선 변경',
        '2026-12-05-add-ending\t인사말 끝맺음 추가',
        '2026-12-09-zebra\t마지막 변경',
        '',
      ].join('\n'),
      err: '',
    });
  });

  it('prints detail for a specific open change with sorted policies, retires, and dropped', async () => {
    setupSampleProject();
    writeOpenChange('2026-12-09-auth-overhaul', '인증 개편', '2026-12-09', {
      retires: [
        { key: 'AUTH-001', supersededBy: 'AUTH-002' },
        { key: 'GREET-001', supersededBy: null },
      ],
      dropped: ['AUTH-004', 'GREET-005'],
    });
    writeOpenChange('2026-12-09-other', '다른 변경', '2026-12-09');
    writeFile(
      root,
      'docs/policies/registry.json',
      serializeRegistry({
        domains: [
          { code: 'AUTH', name: '인증', folder: 'auth' },
          { code: 'GREET', name: '인사말', folder: 'greeting' },
        ],
        policies: [
          {
            key: 'GREET-001',
            title: '인사말 형식',
            status: '시행',
            path: 'docs/policies/greeting/greeting-format.md',
            rulesHash: SAMPLE_HASH,
          },
          {
            key: 'AUTH-001',
            title: '기존 인증',
            status: '시행',
            path: 'docs/policies/auth/old-auth.md',
            rulesHash: SAMPLE_HASH,
          },
          {
            key: 'GREET-002',
            title: '끝인사 추가',
            status: '승인',
            path: 'docs/draft-policies/greeting/greeting-ending.md',
            rulesHash: SAMPLE_HASH,
            change: '2026-12-09-auth-overhaul',
          },
          {
            key: 'AUTH-003',
            title: '세션 만료',
            status: '초안',
            path: 'docs/draft-policies/auth/session-expiry.md',
            change: '2026-12-09-auth-overhaul',
          },
          {
            key: 'AUTH-002',
            title: '토큰 서명',
            status: '승인',
            path: 'docs/draft-policies/auth/token-sign.md',
            rulesHash: SAMPLE_HASH,
            change: '2026-12-09-auth-overhaul',
          },
          {
            key: 'AUTH-005',
            title: '다른 변경 정책',
            status: '초안',
            path: 'docs/draft-policies/auth/other.md',
            change: '2026-12-09-other',
          },
        ],
        retired: [],
      }),
    );

    const res = await runCli(join(root, 'docs/policies'), [
      'change',
      'status',
      '--',
      '2026-12-09-auth-overhaul',
    ]);
    expect(res).toEqual({
      code: ExitCode.ok,
      out: [
        'id: 2026-12-09-auth-overhaul',
        'title: 인증 개편',
        'createdAt: 2026-12-09',
        'policies:',
        '  AUTH-002 (승인) 토큰 서명',
        '  AUTH-003 (초안) 세션 만료',
        '  GREET-002 (승인) 끝인사 추가',
        'retires:',
        '  AUTH-001 -> AUTH-002',
        '  GREET-001 -> 없음',
        'dropped:',
        '  AUTH-004',
        '  GREET-005',
        '',
      ].join('\n'),
      err: '',
    });
  });

  it('prints 없음 for each empty section when querying a specific open change', async () => {
    setupSampleProject();
    writeOpenChange('2026-12-09-empty-change', '빈 변경', '2026-12-09');

    const res = await runCli(root, ['change', 'status', '2026-12-09-empty-change']);
    expect(res).toEqual({
      code: ExitCode.ok,
      out: [
        'id: 2026-12-09-empty-change',
        'title: 빈 변경',
        'createdAt: 2026-12-09',
        'policies:',
        '  없음',
        'retires:',
        '  없음',
        'dropped:',
        '  없음',
        '',
      ].join('\n'),
      err: '',
    });
  });

  it.each(['2026-12-99-missing', '', 'archive/2026-11-10-add-format', '../2026-12-05-add-ending'])(
    'rejects missing or non-open change id %j with exit 1',
    async (id) => {
      setupSampleProject();

      const res = await runCli(root, ['change', 'status', id]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).not.toBe('');
    },
  );

  it('rejects archived change id with exit 1', async () => {
    setupSampleProject();

    const res = await runCli(root, ['change', 'status', '2026-11-10-add-format']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('2026-11-10-add-format');
  });

  it('rejects when an open change is missing change.json in list and detail modes', async () => {
    setupSampleProject();
    writeFile(root, 'docs/changes/2026-12-09-no-json/proposal.md', '# 누락\n');

    const listRes = await runCli(root, ['change', 'status']);
    expect(listRes.code).toBe(ExitCode.violation);
    expect(listRes.out).toBe('');
    expect(listRes.err).toContain('docs/changes/2026-12-09-no-json/change.json');

    const detailRes = await runCli(root, ['change', 'status', '2026-12-09-no-json']);
    expect(detailRes.code).toBe(ExitCode.violation);
    expect(detailRes.out).toBe('');
    expect(detailRes.err).toContain('docs/changes/2026-12-09-no-json/change.json');
  });

  it('rejects when an open change has malformed change.json in list and detail modes', async () => {
    setupSampleProject();
    writeFile(root, 'docs/changes/2026-12-09-broken/change.json', '{ invalid json\n');

    const listRes = await runCli(root, ['change', 'status']);
    expect(listRes.code).toBe(ExitCode.violation);
    expect(listRes.out).toBe('');
    expect(listRes.err).toContain('docs/changes/2026-12-09-broken/change.json');

    const detailRes = await runCli(root, ['change', 'status', '2026-12-09-broken']);
    expect(detailRes.code).toBe(ExitCode.violation);
    expect(detailRes.out).toBe('');
    expect(detailRes.err).toContain('docs/changes/2026-12-09-broken/change.json');
  });

  it('rejects when an open change has non-null result in list and detail modes', async () => {
    setupSampleProject();
    writeOpenChange('2026-12-09-closed-result', '닫힌 결과', '2026-12-09', {
      result: { closedAt: '2026-12-09', enforced: [], retired: [] },
    });

    const listRes = await runCli(root, ['change', 'status']);
    expect(listRes.code).toBe(ExitCode.violation);
    expect(listRes.out).toBe('');
    expect(listRes.err).toContain('result');

    const detailRes = await runCli(root, ['change', 'status', '2026-12-09-closed-result']);
    expect(detailRes.code).toBe(ExitCode.violation);
    expect(detailRes.out).toBe('');
    expect(detailRes.err).toContain('result');
  });

  it('rejects when registry.json is missing or invalid in detail mode', async () => {
    setupSampleProject();
    rmSync(join(root, 'docs/policies/registry.json'));

    const missingRes = await runCli(root, ['change', 'status', '2026-12-05-add-ending']);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain('registry-invalid');

    writeFile(root, 'docs/policies/registry.json', '{ broken\n');

    const brokenRes = await runCli(root, ['change', 'status', '2026-12-05-add-ending']);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain('registry-invalid');
  });

  it.each([
    [['change', 'status', 'id-a', 'id-b']],
    [['change', 'status', '--unknown']],
    [['change', 'status', '-x']],
    [['change', 'status', '2026-12-05-add-ending', '--json']],
  ])('returns exit 2 with status usage for invalid arguments %j', async (argv) => {
    setupSampleProject();

    const res = await runCli(root, argv);
    expect(res).toEqual({ code: ExitCode.internal, out: '', err: STATUS_USAGE });
  });
});
