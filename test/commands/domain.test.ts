import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const USAGE = 'usage: dh domain add <CODE> <folder> --name <name>\n';
const REGISTRY_PATH = 'docs/policies/registry.json';

interface Result {
  code: number;
  out: string;
  err: string;
}

async function runCli(cwd: string, argv: readonly string[]): Promise<Result> {
  let out = '';
  let err = '';
  const io: Io = {
    cwd,
    env: testEnv,
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    bundlePath: '/tmp/dh.mjs',
  };
  const code = await run(argv, io);
  return { code, out, err };
}

function snapshotDir(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string): void => {
    const dir = rel === '' ? root : join(root, rel);
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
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
  removeDir(root);
});

describe('domain add', () => {
  it('adds a domain, writes its glossary template, sorts registry domains, and passes check --fast', async () => {
    setupSampleProject();

    const added = await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증']);
    expect(added).toEqual({ code: ExitCode.ok, out: '', err: '' });

    expect(readFileSync(join(root, 'docs/glossary/auth.md'), 'utf8')).toBe(
      [
        '# 용어집: 인증',
        '',
        '- 영역: AUTH (인증)',
        '',
        '| 용어 | 코드 | 정의 | 쓰지 않는 말 |',
        '| ---- | ---- | ---- | ------------ |',
        '',
      ].join('\n'),
    );

    const registryText = readFileSync(join(root, REGISTRY_PATH), 'utf8');
    expect(registryText).toContain(
      [
        '  "domains": {',
        '    "AUTH": { "name": "인증", "folder": "auth" },',
        '    "GREET": { "name": "인사말", "folder": "greeting" }',
        '  },',
      ].join('\n'),
    );

    const checked = await runCli(root, ['check', '--fast']);
    expect(checked).toEqual({ code: ExitCode.ok, out: '', err: '' });
  });

  it('accepts --name before positional args and works from a subdirectory', async () => {
    setupSampleProject();

    const added = await runCli(join(root, 'docs/policies'), [
      'domain',
      'add',
      '--name',
      '주문 흐름',
      'ORDER',
      'order-flow',
    ]);
    expect(added).toEqual({ code: ExitCode.ok, out: '', err: '' });

    expect(readFileSync(join(root, 'docs/glossary/order-flow.md'), 'utf8')).toContain(
      '# 용어집: 주문 흐름\n\n- 영역: ORDER (주문 흐름)\n',
    );

    const registryText = readFileSync(join(root, REGISTRY_PATH), 'utf8');
    expect(registryText).toContain(
      [
        '  "domains": {',
        '    "GREET": { "name": "인사말", "folder": "greeting" },',
        '    "ORDER": { "name": "주문 흐름", "folder": "order-flow" }',
        '  },',
      ].join('\n'),
    );

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it.each(['A', 'ABCDEFGHI', 'auth', 'Auth', 'A1', 'AU-TH', 'TODO', 'TBD'])(
    'rejects invalid domain code %j without modifying disk',
    async (code) => {
      setupSampleProject();
      const before = snapshotDir(root);

      const res = await runCli(root, ['domain', 'add', code, 'auth', '--name', '인증']);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).not.toBe('');
      expect(snapshotDir(root)).toEqual(before);
    },
  );

  it.each(['Auth', 'auth_v1', 'auth-', 'a--b', 'a/b', '한글', 'questions', 'decisions', 'readme'])(
    'rejects invalid or reserved folder %j without modifying disk',
    async (folder) => {
      setupSampleProject();
      const before = snapshotDir(root);

      const res = await runCli(root, ['domain', 'add', 'AUTH', folder, '--name', '인증']);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).not.toBe('');
      expect(snapshotDir(root)).toEqual(before);
    },
  );

  it('rejects duplicate domain code without modifying disk', async () => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, ['domain', 'add', 'GREET', 'greet-new', '--name', '새 인사']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('GREET');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects duplicate domain folder without modifying disk', async () => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, ['domain', 'add', 'AUTH', 'greeting', '--name', '인증']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('greeting');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when docs/glossary/<folder>.md already exists without modifying disk', async () => {
    setupSampleProject();
    writeFile(root, 'docs/glossary/auth.md', '# 기존 파일\n');
    const before = snapshotDir(root);

    const res = await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('docs/glossary/auth.md');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when docs/glossary/<folder>.md collides with case variant, gitignored file, directory, or symlinks', async () => {
    setupSampleProject();
    writeFile(root, 'docs/glossary/AUTH.md', '# 대문자 파일\n');
    const caseRes = await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증']);
    expect(caseRes.code).toBe(ExitCode.violation);
    expect(caseRes.out).toBe('');
    expect(readFileSync(join(root, 'docs/glossary/AUTH.md'), 'utf8')).toBe('# 대문자 파일\n');

    writeFile(root, '.gitignore', 'docs/glossary/ign.md\n');
    writeFile(root, 'docs/glossary/ign.md', '# 무시 파일\n');
    const ignRes = await runCli(root, ['domain', 'add', 'IGN', 'ign', '--name', '무시']);
    expect(ignRes.code).toBe(ExitCode.violation);
    expect(readFileSync(join(root, 'docs/glossary/ign.md'), 'utf8')).toBe('# 무시 파일\n');

    mkdirSync(join(root, 'docs/glossary/dirclash.md'), { recursive: true });
    const dirRes = await runCli(root, ['domain', 'add', 'DIRC', 'dirclash', '--name', '디렉터리']);
    expect(dirRes.code).toBe(ExitCode.violation);

    const outsideDir = makeTempDir();
    try {
      const liveTarget = join(outsideDir, 'live.md');
      writeFileSync(liveTarget, 'outside-live');
      const danglingTarget = join(outsideDir, 'dangling.md');
      symlinkSync(liveTarget, join(root, 'docs/glossary/symdom.md'));
      symlinkSync(danglingTarget, join(root, 'docs/glossary/dangledom.md'));

      const liveRes = await runCli(root, ['domain', 'add', 'SYMD', 'symdom', '--name', '심볼릭']);
      expect(liveRes.code).toBe(ExitCode.violation);
      expect(readFileSync(liveTarget, 'utf8')).toBe('outside-live');

      const danglingRes = await runCli(root, [
        'domain',
        'add',
        'DANG',
        'dangledom',
        '--name',
        '깨진링크',
      ]);
      expect(danglingRes.code).toBe(ExitCode.violation);
      expect(existsSync(danglingTarget)).toBe(false);
    } finally {
      removeDir(outsideDir);
    }
  });

  it.each([
    '',
    '   ',
    ' 인증',
    '인증 ',
    '인증\n줄바꿈',
    '인증\u0085제어',
    '인증\u2028줄구분',
    '인증\u2029문단구분',
    '{{인증}}',
    'TODO 인증',
    'TBD',
    '인증[1]',
    '인증]1',
    '인증|권한',
    '인증\\경로',
    'A < B',
    '인증 `코드`',
  ])('rejects invalid --name %j without modifying disk', async (name) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', name]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('--name');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when registry.json is missing without modifying disk', async () => {
    setupSampleProject();
    unlinkSync(join(root, REGISTRY_PATH));
    const before = snapshotDir(root);

    const res = await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when registry.json is broken without modifying disk', async () => {
    setupSampleProject();
    writeFile(root, REGISTRY_PATH, '{');
    const before = snapshotDir(root);

    const res = await runCli(root, ['domain', 'add', 'AUTH', 'auth', '--name', '인증']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    [['domain']],
    [['domain', 'list']],
    [['domain', 'add']],
    [['domain', 'add', 'AUTH', '--name', '인증']],
    [['domain', 'add', 'AUTH', 'auth', 'extra', '--name', '인증']],
    [['domain', 'add', 'AUTH', 'auth']],
    [['domain', 'add', 'AUTH', 'auth', '--name']],
    [['domain', 'add', 'AUTH', 'auth', '--name', '인증', '--name', '권한']],
    [['domain', 'add', 'AUTH', 'auth', '--name', '인증', '--bogus']],
    [['domain', 'add', 'AUTH', 'auth', '--name', '인증', '-x']],
  ])('returns exit 2 with usage for invalid arguments %j', async (argv) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, argv);
    expect(res).toEqual({ code: ExitCode.internal, out: '', err: USAGE });
    expect(snapshotDir(root)).toEqual(before);
  });
});
