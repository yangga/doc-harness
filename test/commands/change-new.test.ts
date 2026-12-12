import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { changeNew } from '../../src/commands/change.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const CHANGE_USAGE = 'usage: dh change <new|status|retire|close> ...\n';
const NEW_USAGE = 'usage: dh change new <slug> --title <title>\n';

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

function snapshotDir(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string): void => {
    const dir = rel === '' ? root : join(root, rel);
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
        out[next] = readFileSync(join(root, next), 'utf8');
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

beforeEach(() => {
  root = makeTempDir();
  initRepo(root);
});

afterEach(() => {
  vi.useRealTimers();
  removeDir(root);
});

describe('change new', () => {
  it('creates 4 template files, prints the change id, and passes check --fast', async () => {
    setupSampleProject();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 9, 14, 30, 0));

    const res = await runCli(root, ['change', 'new', 'add-auth', '--title', '인증 정책 추가']);
    expect(res).toEqual({ code: ExitCode.ok, out: '2026-12-09-add-auth\n', err: '' });

    const dir = 'docs/changes/2026-12-09-add-auth';
    expect(readFileSync(join(root, dir, 'change.json'), 'utf8')).toBe(
      [
        '{',
        '  "id": "2026-12-09-add-auth",',
        '  "title": "인증 정책 추가",',
        '  "createdAt": "2026-12-09",',
        '  "retires": [],',
        '  "dropped": [],',
        '  "result": null',
        '}',
        '',
      ].join('\n'),
    );

    expect(readFileSync(join(root, dir, 'proposal.md'), 'utf8')).toBe(
      [
        '# 인증 정책 추가',
        '',
        '## 배경',
        '',
        '{{왜 이 변경이 필요한가.}}',
        '',
        '## 변경 내용',
        '',
        '{{무엇을 바꾸는가. 영향받는 정책과 영역.}}',
        '',
        '## 범위 밖',
        '',
        '{{이 변경에서 하지 않는 것. 없으면 "없음"}}',
        '',
      ].join('\n'),
    );

    expect(readFileSync(join(root, dir, 'tasks.md'), 'utf8')).toBe(
      ['# 인증 정책 추가 할 일', '', '- [ ] {{할 일}}', ''].join('\n'),
    );

    expect(readFileSync(join(root, dir, 'decisions.md'), 'utf8')).toBe(
      [
        '<!-- 정책에 붙지 않는 결정만 적는다. 없으면 "없음". 있으면 "없음" 대신 | 날짜 | 결정 | 결정자 | 근거 | 표를 쓴다. 결정자는 사람이다. -->',
        '',
        '없음',
        '',
      ].join('\n'),
    );

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('safely substitutes regex replacement patterns and JSON quotes in --title', async () => {
    setupSampleProject();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 0, 5, 0, 5, 0));

    const title = '가격 $& $$ $\' $1 "할인"';
    const res = await runCli(root, ['change', 'new', 'price-rule', '--title', title]);
    expect(res).toEqual({ code: ExitCode.ok, out: '2026-01-05-price-rule\n', err: '' });

    const dir = 'docs/changes/2026-01-05-price-rule';
    expect(readFileSync(join(root, dir, 'change.json'), 'utf8')).toBe(
      [
        '{',
        '  "id": "2026-01-05-price-rule",',
        `  "title": ${JSON.stringify(title)},`,
        '  "createdAt": "2026-01-05",',
        '  "retires": [],',
        '  "dropped": [],',
        '  "result": null',
        '}',
        '',
      ].join('\n'),
    );
    expect(readFileSync(join(root, dir, 'proposal.md'), 'utf8')).toContain(`# ${title}\n`);
    expect(readFileSync(join(root, dir, 'tasks.md'), 'utf8')).toContain(`# ${title} 할 일\n`);

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('accepts --title before slug, runs from a subdirectory, and supports explicit Date in changeNew', () => {
    setupSampleProject();
    writeFile(root, 'docs/changes/2026-03-04-add-auth-extra/change.json', '{}');

    const { io, out, err } = makeIo(join(root, 'docs/policies'));
    const code = changeNew(['--title', '인증', 'add-auth'], io, new Date(2026, 2, 4, 23, 59, 59));
    expect({ code, out: out(), err: err() }).toEqual({
      code: ExitCode.ok,
      out: '2026-03-04-add-auth\n',
      err: '',
    });
    expect(
      readFileSync(join(root, 'docs/changes/2026-03-04-add-auth/change.json'), 'utf8'),
    ).toContain('"createdAt": "2026-03-04"');
  });

  it.each([
    '',
    'Add-Auth',
    'add_auth',
    'add-auth-',
    'add--auth',
    'add/auth',
    'add.auth',
    '한글',
    'add auth',
  ])('rejects non-kebab slug %j without modifying disk', async (slug) => {
    setupSampleProject();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0));
    const before = snapshotDir(root);

    const res = await runCli(root, ['change', 'new', slug, '--title', '인증 추가']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).not.toBe('');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects leading-hyphen slug passed after -- without modifying disk', async () => {
    setupSampleProject();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0));
    const before = snapshotDir(root);

    const res = await runCli(root, ['change', 'new', '--title', '인증 추가', '--', '-add-auth']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).not.toBe('');
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    '',
    '   ',
    ' 제목',
    '제목 ',
    '제목\n줄바꿈',
    '제목\r복귀',
    '제목\t탭',
    '제목\x00널',
    '제목\x7f삭제',
    '제목 {{var',
    '제목 var}}',
    '제목 <!-- 주석',
    '제목 주석 -->',
    'TODO 제목',
    '제목 TBD',
    '제목[1',
    '제목]1',
    '제목|내용',
    '제목\\경로',
    '길이 < 10',
    '문자 ` 하나',
    '줄\u2028구분',
    '제어\u0085문자',
  ])('rejects invalid --title %j without modifying disk', async (title) => {
    setupSampleProject();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0));
    const before = snapshotDir(root);

    const res = await runCli(root, ['change', 'new', 'add-auth', '--title', title]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('--title');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when docs/changes/<id> already exists with files without modifying disk', async () => {
    setupSampleProject();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 5, 12, 0, 0));
    const before = snapshotDir(root);

    const res = await runCli(root, ['change', 'new', 'add-ending', '--title', '중복 변경']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('2026-12-05-add-ending');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when docs/changes/<id> already exists as an empty directory on disk', async () => {
    setupSampleProject();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0));
    mkdirSync(join(root, 'docs/changes/2026-12-09-empty-dir'), { recursive: true });
    const before = snapshotDir(root);

    const res = await runCli(root, ['change', 'new', 'empty-dir', '--title', '빈 폴더 충돌']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('2026-12-09-empty-dir');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when docs/changes/archive/<id> already exists with files without modifying disk', async () => {
    setupSampleProject();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 10, 12, 0, 0));
    const before = snapshotDir(root);

    const res = await runCli(root, ['change', 'new', 'add-format', '--title', '보관 충돌']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('2026-11-10-add-format');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when docs/changes/archive/<id> already exists as an empty directory on disk', async () => {
    setupSampleProject();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0));
    mkdirSync(join(root, 'docs/changes/archive/2026-12-09-archived-empty'), { recursive: true });
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'change',
      'new',
      'archived-empty',
      '--title',
      '보관 빈 폴더 충돌',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('2026-12-09-archived-empty');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects broken symlink and symlinked docs/changes directory without writing outside', async () => {
    setupSampleProject();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0));

    const outsideDir = makeTempDir();
    try {
      const danglingTarget = join(outsideDir, 'dangling-change');
      symlinkSync(danglingTarget, join(root, 'docs/changes/2026-12-09-dangling'));
      const danglingRes = await runCli(root, ['change', 'new', 'dangling', '--title', '깨진 링크']);
      expect(danglingRes.code).toBe(ExitCode.violation);
      expect(existsSync(danglingTarget)).toBe(false);

      rmSync(join(root, 'docs/changes'), { recursive: true, force: true });
      symlinkSync(outsideDir, join(root, 'docs/changes'));
      const symDirRes = await runCli(root, ['change', 'new', 'escape', '--title', '링크 탈출']);
      expect(symDirRes.code).toBe(ExitCode.violation);
      expect(existsSync(join(outsideDir, '2026-12-09-escape'))).toBe(false);
    } finally {
      removeDir(outsideDir);
    }
  });

  it.each([[['change']], [['change', 'unknown']], [['change', '--help']]])(
    'returns exit 2 with change usage for missing or unknown subcommand %j',
    async (argv) => {
      setupSampleProject();
      const before = snapshotDir(root);

      const res = await runCli(root, argv);
      expect(res).toEqual({ code: ExitCode.internal, out: '', err: CHANGE_USAGE });
      expect(snapshotDir(root)).toEqual(before);
    },
  );

  it.each([
    [['change', 'new']],
    [['change', 'new', '--title', '제목']],
    [['change', 'new', 'slug-a', 'slug-b', '--title', '제목']],
    [['change', 'new', 'add-auth']],
    [['change', 'new', 'add-auth', '--title']],
    [['change', 'new', 'add-auth', '--title', '제목1', '--title', '제목2']],
    [['change', 'new', 'add-auth', '--title', '제목', '--bogus']],
    [['change', 'new', 'add-auth', '--title', '제목', '-x']],
  ])('returns exit 2 with new usage for invalid arguments %j', async (argv) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, argv);
    expect(res).toEqual({ code: ExitCode.internal, out: '', err: NEW_USAGE });
    expect(snapshotDir(root)).toEqual(before);
  });
});
