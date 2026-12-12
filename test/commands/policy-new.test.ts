import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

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
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const POLICY_USAGE = 'usage: dh policy <new|decide|approve|reopen|drop|amend|rekey> ...\n';
const NEW_USAGE = 'usage: dh policy new <DOMAIN> <name> --title <title> --change <id>\n';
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

function writeTestRegistry(
  domains: readonly DomainData[],
  policies: readonly PolicyData[] = [],
  retired: readonly RetiredData[] = [],
): void {
  writeFile(root, 'docs/policies/registry.json', serializeRegistry({ domains, policies, retired }));
}

function writeOpenChange(
  id: string,
  title: string,
  createdAt: string,
  options?: {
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
      retires: [],
      dropped: [],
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

describe('policy new', () => {
  it('issues 001 for the first policy in a domain, creates 3 rendered files, updates registry sorted, and passes check --fast after domain add and change new', async () => {
    setupSampleProject();

    expect(await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });

    const changeRes = await runCli(root, ['change', 'new', 'token-policy', '--title', '토큰 정책']);
    expect(changeRes.code).toBe(ExitCode.ok);
    expect(changeRes.err).toBe('');
    const changeId = changeRes.out.trim();

    const policyRes = await runCli(join(root, 'docs/policies'), [
      'policy',
      'new',
      'AUTH',
      'token-expiry',
      '--title',
      '토큰 만료 규칙',
      '--change',
      changeId,
    ]);
    expect(policyRes).toEqual({ code: ExitCode.ok, out: 'AUTH-001\n', err: '' });

    const body = readFileSync(join(root, 'docs/draft-policies/auth/token-expiry.md'), 'utf8');
    expect(body).toContain('# AUTH-001. 토큰 만료 규칙\n');
    expect(body).toContain('- 키: AUTH-001\n');
    expect(body).toContain('- 상태: 초안\n');
    expect(body).toContain('- 영역: AUTH (인증)\n');
    expect(body).toContain('- 미결 질문: [미결 질문](questions/token-expiry.md)\n');
    expect(body).toContain('- 결정 기록: [결정 기록](decisions/token-expiry.md)\n');
    expect(body).toContain('1. {{규칙}}\n');

    const questions = readFileSync(
      join(root, 'docs/draft-policies/auth/questions/token-expiry.md'),
      'utf8',
    );
    expect(questions).toContain('# AUTH-001 미결 질문\n');
    expect(questions).toContain('- 정책: [AUTH-001. 토큰 만료 규칙](../token-expiry.md)\n');

    const decisions = readFileSync(
      join(root, 'docs/draft-policies/auth/decisions/token-expiry.md'),
      'utf8',
    );
    expect(decisions).toContain('# AUTH-001 결정 기록\n');
    expect(decisions).toContain('- 정책: [AUTH-001. 토큰 만료 규칙](../token-expiry.md)\n');

    const registryText = readFileSync(join(root, 'docs/policies/registry.json'), 'utf8');
    const authIdx = registryText.indexOf('"key": "AUTH-001"');
    const greetIdx = registryText.indexOf('"key": "GREET-001"');
    expect(authIdx).toBeGreaterThan(-1);
    expect(greetIdx).toBeGreaterThan(authIdx);
    expect(registryText).toContain(
      `{ "key": "AUTH-001", "title": "토큰 만료 규칙", "status": "초안", "path": "docs/draft-policies/auth/token-expiry.md", "change": "${changeId}" }`,
    );

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('skips retired keys and allocates max(policies, retired) + 1', async () => {
    setupSampleProject();

    const res = await runCli(root, [
      'policy',
      'new',
      'GREET',
      'greeting-tone',
      '--title',
      '인사말 말투',
      '--change',
      '2026-12-05-add-ending',
    ]);
    expect(res).toEqual({ code: ExitCode.ok, out: 'GREET-004\n', err: '' });
    expect(
      readFileSync(join(root, 'docs/draft-policies/greeting/greeting-tone.md'), 'utf8'),
    ).toContain('# GREET-004. 인사말 말투\n');
    expect(readFileSync(join(root, 'docs/policies/registry.json'), 'utf8')).toContain(
      '{ "key": "GREET-004", "title": "인사말 말투", "status": "초안", "path": "docs/draft-policies/greeting/greeting-tone.md", "change": "2026-12-05-add-ending" }',
    );

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('safely substitutes regex replacement tokens like $&, $1, $$ in title and domain name', async () => {
    setupSampleProject();
    writeTestRegistry(
      [{ code: 'GREET', name: '인사말 $& $$ $1', folder: 'greeting' }],
      [
        {
          key: 'GREET-001',
          title: '인사말 형식',
          status: '시행',
          path: 'docs/policies/greeting/greeting-format.md',
          rulesHash: SAMPLE_HASH,
        },
      ],
    );

    const specialTitle = "비용 $& $$ $1 $' 규칙";
    const res = await runCli(root, [
      'policy',
      'new',
      'GREET',
      'special-chars',
      '--title',
      specialTitle,
      '--change',
      '2026-12-05-add-ending',
    ]);
    expect(res).toEqual({ code: ExitCode.ok, out: 'GREET-002\n', err: '' });

    const body = readFileSync(join(root, 'docs/draft-policies/greeting/special-chars.md'), 'utf8');
    expect(body).toContain(`# GREET-002. ${specialTitle}\n`);
    expect(body).toContain('- 영역: GREET (인사말 $& $$ $1)\n');
    expect(
      readFileSync(join(root, 'docs/draft-policies/greeting/questions/special-chars.md'), 'utf8'),
    ).toContain(`- 정책: [GREET-002. ${specialTitle}](../special-chars.md)\n`);
    expect(
      readFileSync(join(root, 'docs/draft-policies/greeting/decisions/special-chars.md'), 'utf8'),
    ).toContain(`- 정책: [GREET-002. ${specialTitle}](../special-chars.md)\n`);
  });

  it('rejects missing or unusable domain without modifying disk', async () => {
    setupSampleProject();
    writeTestRegistry([
      { code: 'GREET', name: '인사말', folder: 'greeting' },
      { code: 'BAD', name: '', folder: 'bad' },
      { code: 'TODO', name: '자리표시자', folder: 'todo' },
      { code: 'QUES', name: '질문폴더', folder: 'questions' },
      { code: 'DECS', name: '결정폴더', folder: 'decisions' },
      { code: 'CAPS', name: '대문자폴더', folder: 'BadFolder' },
    ]);
    const before = snapshotDir(root);

    for (const domainCode of ['MISSING', 'BAD', 'TODO', 'QUES', 'DECS', 'CAPS'] as const) {
      const res = await runCli(root, [
        'policy',
        'new',
        domainCode,
        'valid-name',
        '--title',
        '유효한 제목',
        '--change',
        '2026-12-05-add-ending',
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain(domainCode);
      expect(snapshotDir(root)).toEqual(before);
    }
  });

  it('rejects non-open changes (missing, archived, missing change.json, malformed change.json, non-null result, bad folder name) without modifying disk', async () => {
    setupSampleProject();
    writeFile(root, 'docs/changes/2026-12-09-no-json/proposal.md', '# 누락\n');
    writeFile(root, 'docs/changes/2026-12-09-broken/change.json', '{ invalid\n');
    writeOpenChange('2026-12-09-closed-result', '닫힌 결과', '2026-12-09', {
      result: { closedAt: '2026-12-09', enforced: [], retired: [] },
    });
    writeOpenChange('not-a-change-id', '잘못된 폴더', '2026-12-09');
    const before = snapshotDir(root);

    for (const changeId of [
      '2026-12-99-missing',
      '',
      '2026-11-10-add-format',
      '2026-12-09-no-json',
      '2026-12-09-broken',
      '2026-12-09-closed-result',
      'not-a-change-id',
    ] as const) {
      const res = await runCli(root, [
        'policy',
        'new',
        'GREET',
        'valid-name',
        '--title',
        '유효한 제목',
        '--change',
        changeId,
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).not.toBe('');
      expect(snapshotDir(root)).toEqual(before);
    }
  });

  it.each([
    '',
    'Upper-Case',
    'snake_case',
    'has space',
    'a/b',
    '-leading',
    'trailing-',
    'double--dash',
    'greet-001',
    'ab-999',
    'abcdefgh-000',
    'readme',
  ])('rejects invalid policy file name %j without modifying disk', async (name) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'new',
      '--title',
      '유효한 제목',
      '--change',
      '2026-12-05-add-ending',
      '--',
      'GREET',
      name,
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).not.toBe('');
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    '',
    '   ',
    ' 앞공백',
    '뒤공백 ',
    '제어\n문자',
    '제어\t문자',
    '제어\x7f문자',
    '중괄호 {{열기',
    '중괄호 닫기}}',
    '주석 <!--열기',
    '주석 닫기-->',
    '할일 TODO 남김',
    '미정 TBD 남김',
    '대괄호 [열기',
    '대괄호 닫기]',
    '파이프 | 기호',
    '백슬래시 \\ 기호',
    '길이 < 10',
    '문자 ` 하나',
    '줄\u2028구분',
    '제어\u0085문자',
  ])('rejects invalid --title %j without modifying disk', async (title) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'new',
      'GREET',
      'valid-name',
      '--title',
      title,
      '--change',
      '2026-12-05-add-ending',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('--title');
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    'docs/draft-policies/greeting/clash.md',
    'docs/draft-policies/greeting/questions/clash.md',
    'docs/draft-policies/greeting/decisions/clash.md',
    'docs/policies/greeting/clash.md',
    'docs/policies/greeting/questions/clash.md',
    'docs/policies/greeting/decisions/clash.md',
  ])('rejects existing file collision at %s without modifying disk', async (existingPath) => {
    setupSampleProject();
    writeFile(root, existingPath, '# existing\n');
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'new',
      'GREET',
      'clash',
      '--title',
      '충돌 제목',
      '--change',
      '2026-12-05-add-ending',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(existingPath);
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects gitignored file collision on disk without modifying disk', async () => {
    setupSampleProject();
    writeFile(root, '.gitignore', 'docs/draft-policies/greeting/ignored-name.md\n');
    writeFile(root, 'docs/draft-policies/greeting/ignored-name.md', '# ignored\n');
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'new',
      'GREET',
      'ignored-name',
      '--title',
      '무시된 파일 충돌',
      '--change',
      '2026-12-05-add-ending',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('docs/draft-policies/greeting/ignored-name.md');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects broken symlink, directory symlink, empty dir, and case-variant collisions without writing outside', async () => {
    setupSampleProject();
    const outsideDir = makeTempDir();
    try {
      const danglingOut = join(outsideDir, 'dangling-policy.md');
      mkdirSync(join(root, 'docs/draft-policies/greeting'), { recursive: true });
      symlinkSync(danglingOut, join(root, 'docs/draft-policies/greeting/dangling.md'));

      const danglingRes = await runCli(root, [
        'policy',
        'new',
        'GREET',
        'dangling',
        '--title',
        '깨진 링크',
        '--change',
        '2026-12-05-add-ending',
      ]);
      expect(danglingRes.code).toBe(ExitCode.violation);
      expect(existsSync(danglingOut)).toBe(false);

      writeFile(root, 'docs/policies/greeting/CASE-CLASH.md', '# existing\n');
      const caseRes = await runCli(root, [
        'policy',
        'new',
        'GREET',
        'case-clash',
        '--title',
        '대소문자 충돌',
        '--change',
        '2026-12-05-add-ending',
      ]);
      expect(caseRes.code).toBe(ExitCode.violation);

      mkdirSync(join(root, 'docs/draft-policies/greeting/dir-clash.md'), { recursive: true });
      const dirRes = await runCli(root, [
        'policy',
        'new',
        'GREET',
        'dir-clash',
        '--title',
        '디렉터리 충돌',
        '--change',
        '2026-12-05-add-ending',
      ]);
      expect(dirRes.code).toBe(ExitCode.violation);

      writeTestRegistry([
        { code: 'GREET', name: '인사말', folder: 'greeting' },
        { code: 'SYMD', name: '심볼릭', folder: 'symdir' },
      ]);
      symlinkSync(outsideDir, join(root, 'docs/draft-policies/symdir'));
      const symDirRes = await runCli(root, [
        'policy',
        'new',
        'SYMD',
        'escape',
        '--title',
        '디렉터리 링크',
        '--change',
        '2026-12-05-add-ending',
      ]);
      expect(symDirRes.code).toBe(ExitCode.violation);
      expect(existsSync(join(outsideDir, 'escape.md'))).toBe(false);
    } finally {
      removeDir(outsideDir);
    }
  });

  it.each(['docs/draft-policies/greeting/reg-clash.md', 'docs/policies/greeting/reg-clash.md'])(
    'rejects registry.policies path collision for %s without modifying disk',
    async (regPath) => {
      setupSampleProject();
      writeTestRegistry(
        [{ code: 'GREET', name: '인사말', folder: 'greeting' }],
        [
          {
            key: 'GREET-001',
            title: '등록만 된 정책',
            status: regPath.startsWith('docs/policies/') ? '시행' : '초안',
            path: regPath,
            ...(regPath.startsWith('docs/policies/')
              ? { rulesHash: SAMPLE_HASH }
              : { change: '2026-12-05-add-ending' }),
          },
        ],
      );
      const before = snapshotDir(root);

      const res = await runCli(root, [
        'policy',
        'new',
        'GREET',
        'reg-clash',
        '--title',
        '레지스트리 경로 충돌',
        '--change',
        '2026-12-05-add-ending',
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain(regPath);
      expect(snapshotDir(root)).toEqual(before);
    },
  );

  it('rejects when next key number exceeds 999 from policies or retired (R-M2) without modifying disk', async () => {
    setupSampleProject();

    writeTestRegistry(
      [{ code: 'GREET', name: '인사말', folder: 'greeting' }],
      [
        {
          key: 'GREET-999',
          title: '마지막 번호 정책',
          status: '시행',
          path: 'docs/policies/greeting/greeting-format.md',
          rulesHash: SAMPLE_HASH,
        },
      ],
    );
    const beforePolicies = snapshotDir(root);

    const resPolicies = await runCli(root, [
      'policy',
      'new',
      'GREET',
      'overflow-from-policies',
      '--title',
      '번호 초과',
      '--change',
      '2026-12-05-add-ending',
    ]);
    expect(resPolicies.code).toBe(ExitCode.violation);
    expect(resPolicies.out).toBe('');
    expect(resPolicies.err).toContain('999');
    expect(snapshotDir(root)).toEqual(beforePolicies);

    writeTestRegistry(
      [{ code: 'GREET', name: '인사말', folder: 'greeting' }],
      [],
      [
        {
          key: 'GREET-999',
          title: '은퇴된 마지막 번호',
          was: '초안',
          date: '2026-11-25',
          change: '2026-11-10-add-format',
          supersededBy: null,
        },
      ],
    );
    const beforeRetired = snapshotDir(root);

    const resRetired = await runCli(root, [
      'policy',
      'new',
      'GREET',
      'overflow-from-retired',
      '--title',
      '번호 초과',
      '--change',
      '2026-12-05-add-ending',
    ]);
    expect(resRetired.code).toBe(ExitCode.violation);
    expect(resRetired.out).toBe('');
    expect(resRetired.err).toContain('999');
    expect(snapshotDir(root)).toEqual(beforeRetired);
  });

  it('rejects when registry.json is missing or malformed without modifying disk', async () => {
    setupSampleProject();
    rmSync(join(root, 'docs/policies/registry.json'));
    const beforeMissing = snapshotDir(root);

    const missingRes = await runCli(root, [
      'policy',
      'new',
      'GREET',
      'some-policy',
      '--title',
      '제목',
      '--change',
      '2026-12-05-add-ending',
    ]);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeMissing);

    writeFile(root, 'docs/policies/registry.json', '{ broken\n');
    const beforeBroken = snapshotDir(root);

    const brokenRes = await runCli(root, [
      'policy',
      'new',
      'GREET',
      'some-policy',
      '--title',
      '제목',
      '--change',
      '2026-12-05-add-ending',
    ]);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeBroken);
  });

  it.each([[['policy']], [['policy', 'unknown']]])(
    'returns exit 2 with policy usage for missing or unknown subcommand %j',
    async (argv) => {
      setupSampleProject();
      const before = snapshotDir(root);

      const res = await runCli(root, argv);
      expect(res).toEqual({ code: ExitCode.internal, out: '', err: POLICY_USAGE });
      expect(snapshotDir(root)).toEqual(before);
    },
  );

  it.each([
    [['policy', 'new']],
    [['policy', 'new', 'GREET']],
    [['policy', 'new', 'GREET', 'name']],
    [['policy', 'new', 'GREET', 'name', '--title', '제목']],
    [['policy', 'new', 'GREET', 'name', '--change', '2026-12-05-add-ending']],
    [
      [
        'policy',
        'new',
        'GREET',
        'name',
        'extra',
        '--title',
        '제목',
        '--change',
        '2026-12-05-add-ending',
      ],
    ],
    [
      [
        'policy',
        'new',
        'GREET',
        'name',
        '--title',
        '제목',
        '--title',
        '중복',
        '--change',
        '2026-12-05-add-ending',
      ],
    ],
    [
      [
        'policy',
        'new',
        'GREET',
        'name',
        '--title',
        '제목',
        '--change',
        '2026-12-05-add-ending',
        '--change',
        '2026-12-05-add-ending',
      ],
    ],
    [['policy', 'new', 'GREET', 'name', '--title', '제목', '--change']],
    [
      [
        'policy',
        'new',
        'GREET',
        'name',
        '--title',
        '제목',
        '--change',
        '2026-12-05-add-ending',
        '--unknown',
      ],
    ],
    [
      [
        'policy',
        'new',
        'GREET',
        'name',
        '--title',
        '제목',
        '--change',
        '2026-12-05-add-ending',
        '-x',
      ],
    ],
  ])('returns exit 2 with policy new usage for invalid arguments %j', async (argv) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, argv);
    expect(res).toEqual({ code: ExitCode.internal, out: '', err: NEW_USAGE });
    expect(snapshotDir(root)).toEqual(before);
  });
});
