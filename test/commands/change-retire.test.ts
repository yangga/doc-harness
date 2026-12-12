import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import {
  serializeChangeJson,
  serializeRegistry,
  type PolicyData,
  type RetiredData,
} from '../../src/commands/serialize.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const RETIRE_USAGE = 'usage: dh change retire <id> <KEY> [--superseded-by <KEY>]\n';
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

function writeTestRegistry(
  policies: readonly PolicyData[],
  retired: readonly RetiredData[] = [],
): void {
  writeFile(
    root,
    'docs/policies/registry.json',
    serializeRegistry({
      domains: [{ code: 'GREET', name: '인사말', folder: 'greeting' }],
      policies,
      retired,
    }),
  );
}

beforeEach(() => {
  root = makeTempDir();
  initRepo(root);
});

afterEach(() => {
  removeDir(root);
});

describe('change retire', () => {
  it('adds a retire entry with supersededBy null and passes check --fast', async () => {
    setupSampleProject();

    const res = await runCli(root, ['change', 'retire', '2026-12-05-add-ending', 'GREET-001']);
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });

    expect(readFileSync(join(root, 'docs/changes/2026-12-05-add-ending/change.json'), 'utf8')).toBe(
      [
        '{',
        '  "id": "2026-12-05-add-ending",',
        '  "title": "인사말 끝맺음 추가",',
        '  "createdAt": "2026-12-05",',
        '  "retires": [',
        '    { "key": "GREET-001", "supersededBy": null }',
        '  ],',
        '  "dropped": [],',
        '  "result": null',
        '}',
        '',
      ].join('\n'),
    );

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('adds a retire entry superseded by an approved policy in the same change and passes check --fast', async () => {
    setupSampleProject();

    const res = await runCli(root, [
      'change',
      'retire',
      '2026-12-05-add-ending',
      'GREET-001',
      '--superseded-by',
      'GREET-002',
    ]);
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });

    expect(readFileSync(join(root, 'docs/changes/2026-12-05-add-ending/change.json'), 'utf8')).toBe(
      [
        '{',
        '  "id": "2026-12-05-add-ending",',
        '  "title": "인사말 끝맺음 추가",',
        '  "createdAt": "2026-12-05",',
        '  "retires": [',
        '    { "key": "GREET-001", "supersededBy": "GREET-002" }',
        '  ],',
        '  "dropped": [],',
        '  "result": null',
        '}',
        '',
      ].join('\n'),
    );

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('adds a retire entry superseded by a draft policy in the same change', async () => {
    setupSampleProject();
    writeTestRegistry([
      {
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        path: 'docs/policies/greeting/greeting-format.md',
        rulesHash: SAMPLE_HASH,
      },
      {
        key: 'GREET-004',
        title: '새 인사말 초안',
        status: '초안',
        path: 'docs/draft-policies/greeting/new-greet.md',
        change: '2026-12-05-add-ending',
      },
    ]);

    const res = await runCli(root, [
      'change',
      'retire',
      '2026-12-05-add-ending',
      'GREET-001',
      '--superseded-by',
      'GREET-004',
    ]);
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });
    expect(
      readFileSync(join(root, 'docs/changes/2026-12-05-add-ending/change.json'), 'utf8'),
    ).toContain('{ "key": "GREET-001", "supersededBy": "GREET-004" }');
  });

  it('adds a retire entry superseded by another enforced policy and works from a subdirectory', async () => {
    setupSampleProject();
    writeTestRegistry([
      {
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        path: 'docs/policies/greeting/greeting-format.md',
        rulesHash: SAMPLE_HASH,
      },
      {
        key: 'GREET-005',
        title: '기존 다른 시행 정책',
        status: '시행',
        path: 'docs/policies/greeting/greeting-other.md',
        rulesHash: SAMPLE_HASH,
      },
    ]);

    const res = await runCli(join(root, 'docs/policies'), [
      'change',
      'retire',
      '--superseded-by',
      'GREET-005',
      '2026-12-05-add-ending',
      'GREET-001',
    ]);
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });
    expect(
      readFileSync(join(root, 'docs/changes/2026-12-05-add-ending/change.json'), 'utf8'),
    ).toContain('{ "key": "GREET-001", "supersededBy": "GREET-005" }');
  });

  it('appends to existing retires while preserving existing entries, dropped keys, and key order', async () => {
    setupSampleProject();
    writeOpenChange('2026-12-05-add-ending', '인사말 끝맺음 추가', '2026-12-05', {
      retires: [{ key: 'GREET-001', supersededBy: 'GREET-002' }],
      dropped: ['GREET-003'],
    });
    writeTestRegistry([
      {
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        path: 'docs/policies/greeting/greeting-format.md',
        rulesHash: SAMPLE_HASH,
      },
      {
        key: 'GREET-002',
        title: '인사말 끝맺음',
        status: '승인',
        path: 'docs/draft-policies/greeting/greeting-ending.md',
        rulesHash: SAMPLE_HASH,
        change: '2026-12-05-add-ending',
      },
      {
        key: 'GREET-004',
        title: '두 번째 시행 정책',
        status: '시행',
        path: 'docs/policies/greeting/second.md',
        rulesHash: SAMPLE_HASH,
      },
    ]);

    const res = await runCli(root, ['change', 'retire', '2026-12-05-add-ending', 'GREET-004']);
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });

    expect(readFileSync(join(root, 'docs/changes/2026-12-05-add-ending/change.json'), 'utf8')).toBe(
      [
        '{',
        '  "id": "2026-12-05-add-ending",',
        '  "title": "인사말 끝맺음 추가",',
        '  "createdAt": "2026-12-05",',
        '  "retires": [',
        '    { "key": "GREET-001", "supersededBy": "GREET-002" },',
        '    { "key": "GREET-004", "supersededBy": null }',
        '  ],',
        '  "dropped": ["GREET-003"],',
        '  "result": null',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('ignores unrelated broken open changes when checking duplicate retires across open changes', async () => {
    setupSampleProject();
    writeFile(root, 'docs/changes/2026-12-09-broken/change.json', '{ invalid\n');

    const res = await runCli(root, ['change', 'retire', '2026-12-05-add-ending', 'GREET-001']);
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });
  });

  it.each(['2026-12-99-missing', '', 'archive/2026-11-10-add-format'])(
    'rejects missing or non-open change id %j without modifying disk',
    async (id) => {
      setupSampleProject();
      const before = snapshotDir(root);

      const res = await runCli(root, ['change', 'retire', id, 'GREET-001']);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).not.toBe('');
      expect(snapshotDir(root)).toEqual(before);
    },
  );

  it('rejects archived change id without modifying disk', async () => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, ['change', 'retire', '2026-11-10-add-format', 'GREET-001']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('2026-11-10-add-format');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects open change with missing, malformed, or closed-result change.json without modifying disk', async () => {
    setupSampleProject();
    writeFile(root, 'docs/changes/2026-12-09-no-json/proposal.md', '# 누락\n');
    writeFile(root, 'docs/changes/2026-12-09-broken/change.json', '{ invalid\n');
    writeOpenChange('2026-12-09-closed-result', '닫힌 결과', '2026-12-09', {
      result: { closedAt: '2026-12-09', enforced: [], retired: [] },
    });
    const before = snapshotDir(root);

    for (const id of [
      '2026-12-09-no-json',
      '2026-12-09-broken',
      '2026-12-09-closed-result',
    ] as const) {
      const res = await runCli(root, ['change', 'retire', id, 'GREET-001']);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).not.toBe('');
      expect(snapshotDir(root)).toEqual(before);
    }
  });

  it('rejects when KEY is missing, draft, approved, or retired without modifying disk', async () => {
    setupSampleProject();
    writeTestRegistry(
      [
        {
          key: 'GREET-001',
          title: '인사말 형식',
          status: '시행',
          path: 'docs/policies/greeting/greeting-format.md',
          rulesHash: SAMPLE_HASH,
        },
        {
          key: 'GREET-002',
          title: '인사말 끝맺음',
          status: '승인',
          path: 'docs/draft-policies/greeting/greeting-ending.md',
          rulesHash: SAMPLE_HASH,
          change: '2026-12-05-add-ending',
        },
        {
          key: 'GREET-004',
          title: '초안 정책',
          status: '초안',
          path: 'docs/draft-policies/greeting/draft.md',
          change: '2026-12-05-add-ending',
        },
      ],
      [
        {
          key: 'GREET-003',
          title: '은퇴 정책',
          was: '초안',
          date: '2026-11-25',
          change: '2026-11-10-add-format',
          supersededBy: null,
        },
      ],
    );
    const before = snapshotDir(root);

    for (const key of ['GREET-999', 'GREET-004', 'GREET-002', 'GREET-003'] as const) {
      const res = await runCli(root, ['change', 'retire', '2026-12-05-add-ending', key]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain(key);
      expect(snapshotDir(root)).toEqual(before);
    }
  });

  it('rejects when KEY is already in the same change retires without modifying disk', async () => {
    setupSampleProject();
    writeOpenChange('2026-12-05-add-ending', '인사말 끝맺음 추가', '2026-12-05', {
      retires: [{ key: 'GREET-001', supersededBy: null }],
    });
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'change',
      'retire',
      '2026-12-05-add-ending',
      'GREET-001',
      '--superseded-by',
      'GREET-002',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('GREET-001');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when KEY is already in another open change retires without modifying disk', async () => {
    setupSampleProject();
    writeOpenChange('2026-12-09-other-change', '다른 열린 변경', '2026-12-09', {
      retires: [{ key: 'GREET-001', supersededBy: null }],
    });
    const before = snapshotDir(root);

    const res = await runCli(root, ['change', 'retire', '2026-12-05-add-ending', 'GREET-001']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('2026-12-09-other-change');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects self-superseding KEY (R-L11) without modifying disk', async () => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'change',
      'retire',
      '2026-12-05-add-ending',
      'GREET-001',
      '--superseded-by',
      'GREET-001',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('GREET-001');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects cyclic superseding or superseding by a key already in retires without modifying disk', async () => {
    setupSampleProject();
    writeTestRegistry([
      {
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        path: 'docs/policies/greeting/greeting-format.md',
        rulesHash: SAMPLE_HASH,
      },
      {
        key: 'GREET-002',
        title: '인사말 끝맺음',
        status: '시행',
        path: 'docs/policies/greeting/greeting-ending.md',
        rulesHash: SAMPLE_HASH,
      },
    ]);
    writeOpenChange('2026-12-05-add-ending', '인사말 끝맺음 추가', '2026-12-05', {
      retires: [{ key: 'GREET-001', supersededBy: 'GREET-002' }],
    });
    const before = snapshotDir(root);

    const cycleRes = await runCli(root, [
      'change',
      'retire',
      '2026-12-05-add-ending',
      'GREET-002',
      '--superseded-by',
      'GREET-001',
    ]);
    expect(cycleRes.code).toBe(ExitCode.violation);
    expect(cycleRes.out).toBe('');
    expect(cycleRes.err).toContain('GREET-002');
    expect(snapshotDir(root)).toEqual(before);

    const retireSuccessorRes = await runCli(root, [
      'change',
      'retire',
      '2026-12-05-add-ending',
      'GREET-002',
    ]);
    expect(retireSuccessorRes.code).toBe(ExitCode.violation);
    expect(retireSuccessorRes.out).toBe('');
    expect(snapshotDir(root)).toEqual(before);

    writeOpenChange('2026-12-05-add-ending', '인사말 끝맺음 추가', '2026-12-05', {
      retires: [{ key: 'GREET-001', supersededBy: null }],
    });
    const before2 = snapshotDir(root);
    const retiredSuccessorRes = await runCli(root, [
      'change',
      'retire',
      '2026-12-05-add-ending',
      'GREET-002',
      '--superseded-by',
      'GREET-001',
    ]);
    expect(retiredSuccessorRes.code).toBe(ExitCode.violation);
    expect(retiredSuccessorRes.out).toBe('');
    expect(retiredSuccessorRes.err).toContain('GREET-001');
    expect(snapshotDir(root)).toEqual(before2);
  });

  it('rejects supersededBy that is missing, retired, or belongs to another change without modifying disk', async () => {
    setupSampleProject();
    writeOpenChange('2026-12-09-other', '다른 변경', '2026-12-09');
    writeTestRegistry(
      [
        {
          key: 'GREET-001',
          title: '인사말 형식',
          status: '시행',
          path: 'docs/policies/greeting/greeting-format.md',
          rulesHash: SAMPLE_HASH,
        },
        {
          key: 'GREET-004',
          title: '다른 변경 초안',
          status: '초안',
          path: 'docs/draft-policies/greeting/other-draft.md',
          change: '2026-12-09-other',
        },
        {
          key: 'GREET-005',
          title: '다른 변경 승인',
          status: '승인',
          path: 'docs/draft-policies/greeting/other-approved.md',
          rulesHash: SAMPLE_HASH,
          change: '2026-12-09-other',
        },
      ],
      [
        {
          key: 'GREET-003',
          title: '은퇴 정책',
          was: '초안',
          date: '2026-11-25',
          change: '2026-11-10-add-format',
          supersededBy: null,
        },
      ],
    );
    const before = snapshotDir(root);

    for (const successor of ['GREET-999', 'GREET-004', 'GREET-005', 'GREET-003'] as const) {
      const res = await runCli(root, [
        'change',
        'retire',
        '2026-12-05-add-ending',
        'GREET-001',
        '--superseded-by',
        successor,
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain(successor);
      expect(snapshotDir(root)).toEqual(before);
    }
  });

  it('rejects when registry.json is missing or malformed without modifying disk', async () => {
    setupSampleProject();
    rmSync(join(root, 'docs/policies/registry.json'));
    const beforeMissing = snapshotDir(root);

    const missingRes = await runCli(root, [
      'change',
      'retire',
      '2026-12-05-add-ending',
      'GREET-001',
    ]);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeMissing);

    writeFile(root, 'docs/policies/registry.json', '{ broken\n');
    const beforeBroken = snapshotDir(root);

    const brokenRes = await runCli(root, [
      'change',
      'retire',
      '2026-12-05-add-ending',
      'GREET-001',
    ]);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeBroken);
  });

  it.each([
    [['change', 'retire']],
    [['change', 'retire', '2026-12-05-add-ending']],
    [['change', 'retire', '2026-12-05-add-ending', 'GREET-001', 'EXTRA']],
    [['change', 'retire', '2026-12-05-add-ending', 'GREET-001', '--superseded-by']],
    [
      [
        'change',
        'retire',
        '2026-12-05-add-ending',
        'GREET-001',
        '--superseded-by',
        'GREET-002',
        '--superseded-by',
        'GREET-002',
      ],
    ],
    [['change', 'retire', '2026-12-05-add-ending', 'GREET-001', '--unknown']],
    [['change', 'retire', '2026-12-05-add-ending', 'GREET-001', '-x']],
  ])('returns exit 2 with retire usage for invalid arguments %j', async (argv) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, argv);
    expect(res).toEqual({ code: ExitCode.internal, out: '', err: RETIRE_USAGE });
    expect(snapshotDir(root)).toEqual(before);
  });
});
