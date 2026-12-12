import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { rulesHash } from '../../src/checks/lifecycle/rules-hash.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { changeClose } from '../../src/commands/change-close.ts';
import {
  serializeChangeJson,
  serializeRegistry,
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

const CLOSE_USAGE = 'usage: dh change close <id> [--dry-run]\n';
const CHANGE_ID = '2026-12-05-add-ending';
const FIXED_NOW = new Date(2026, 11, 9, 12, 0, 0);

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

function hashSnapshot(dirRoot: string): Record<string, string> {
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
        const digest = createHash('sha256')
          .update(readFileSync(join(dirRoot, next)))
          .digest('hex');
        out[next] = digest;
      }
    }
  };
  walk('');
  return out;
}

function gitStatus(dirRoot: string): string {
  return git(dirRoot, 'status', '--porcelain');
}

let root = '';

function setupSampleProject(): void {
  for (const [path, content] of Object.entries(sampleFiles)) {
    writeFile(root, path, content);
  }
  commitAll(root, 'sample');
}

function policyBodyDoc(options: {
  key: string;
  title: string;
  status: '초안' | '승인' | '시행';
  fileName: string;
  rules: string;
  rationale?: string;
  approvalDate?: string;
  effectiveDate?: string;
}): string {
  const meta = [
    `- 키: ${options.key}`,
    `- 상태: ${options.status}`,
    '- 영역: GREET (인사말)',
    `- 미결 질문: [미결 질문](questions/${options.fileName})`,
    `- 결정 기록: [결정 기록](decisions/${options.fileName})`,
    ...(options.approvalDate === undefined ? [] : [`- 승인일: ${options.approvalDate}`]),
    ...(options.effectiveDate === undefined ? [] : [`- 시행일: ${options.effectiveDate}`]),
  ];
  return [
    `# ${options.key}. ${options.title}`,
    '',
    ...meta,
    '',
    '## 목적',
    '',
    `${options.title} 목적 설명.`,
    '',
    '## 적용 범위',
    '',
    '- 대상: 인사말 함수',
    '',
    '## 규칙',
    '',
    options.rules,
    '',
    '## 근거',
    '',
    options.rationale ?? '사람이 정했다.',
    '',
    '## 강제 수단',
    '',
    '| 규칙 | 수단 |',
    '| ---- | ---- |',
    '| 1 | 단위 테스트 |',
    '',
  ].join('\n');
}

function questionsDoc(key: string, title: string, fileName: string, body = '없음'): string {
  return [
    `# ${key} 미결 질문`,
    '',
    `- 정책: [${key}. ${title}](../${fileName})`,
    '',
    body,
    '',
  ].join('\n');
}

function decisionsDoc(
  key: string,
  title: string,
  fileName: string,
  rows: readonly string[] = ['| 2026-12-05 | 규칙 확정 | 홍길동 | 정책 합의 |'],
): string {
  return [
    `# ${key} 결정 기록`,
    '',
    `- 정책: [${key}. ${title}](../${fileName})`,
    '',
    '| 날짜 | 결정 | 결정자 | 근거 |',
    '| ---- | ---- | ------ | ---- |',
    ...rows,
    '',
  ].join('\n');
}

function writePolicyBundle(options: {
  rootDir: 'docs/policies' | 'docs/draft-policies';
  fileName: string;
  key: string;
  title: string;
  status: '초안' | '승인' | '시행';
  rules: string;
  rationale?: string;
  approvalDate?: string;
  effectiveDate?: string;
  questionsBody?: string;
}): { bodyPath: string; hash: string } {
  const bodyPath = `${options.rootDir}/greeting/${options.fileName}`;
  const body = policyBodyDoc({
    key: options.key,
    title: options.title,
    status: options.status,
    fileName: options.fileName,
    rules: options.rules,
    ...(options.rationale === undefined ? {} : { rationale: options.rationale }),
    ...(options.approvalDate === undefined ? {} : { approvalDate: options.approvalDate }),
    ...(options.effectiveDate === undefined ? {} : { effectiveDate: options.effectiveDate }),
  });
  writeFile(root, bodyPath, body);
  writeFile(
    root,
    `${options.rootDir}/greeting/questions/${options.fileName}`,
    questionsDoc(options.key, options.title, options.fileName, options.questionsBody),
  );
  writeFile(
    root,
    `${options.rootDir}/greeting/decisions/${options.fileName}`,
    decisionsDoc(options.key, options.title, options.fileName),
  );
  return { bodyPath, hash: rulesHash(body) };
}

function writeTestRegistry(
  policies: readonly PolicyData[],
  retired: readonly RetiredData[] = [
    {
      key: 'GREET-003',
      title: '인사말 길이 제한',
      was: '초안',
      date: '2026-11-25',
      change: '2026-11-10-add-format',
      supersededBy: null,
    },
  ],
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

function writeChangeJson(
  id: string,
  options?: {
    title?: string;
    createdAt?: string;
    retires?: readonly { key: string; supersededBy: string | null }[];
    dropped?: readonly string[];
    result?: { closedAt: string; enforced: readonly string[]; retired: readonly string[] } | null;
  },
): void {
  writeFile(
    root,
    `docs/changes/${id}/change.json`,
    serializeChangeJson({
      id,
      title: options?.title ?? '인사말 끝맺음 추가',
      createdAt: options?.createdAt ?? '2026-12-05',
      retires: options?.retires ?? [],
      dropped: options?.dropped ?? [],
      result: options?.result ?? null,
    }),
  );
}

function addGreet002Refs(): void {
  writeFile(
    root,
    'src/greet.ts',
    [
      '// policy:GREET-001 policy:GREET-002',
      'export function greet(name: string): string {',
      '  return `안녕하세요, ${name}님.`;',
      '}',
      '',
    ].join('\n'),
  );
  writeFile(
    root,
    'src/greet.test.ts',
    [
      "import { greet } from './greet.ts';",
      '',
      '// policy:GREET-001 policy:GREET-002',
      "if (greet('길동') !== '안녕하세요, 길동님.') throw new Error('greet');",
      '',
    ].join('\n'),
  );
}

beforeEach(() => {
  root = makeTempDir();
  initRepo(root);
});

afterEach(() => {
  removeDir(root);
});

describe('change close', () => {
  it('prints summary on --dry-run without modifying disk', async () => {
    setupSampleProject();
    addGreet002Refs();
    const beforeHashes = hashSnapshot(root);
    const beforeStatus = gitStatus(root);

    const res = await runCli(root, ['change', 'close', CHANGE_ID, '--dry-run']);
    expect(res.code).toBe(ExitCode.ok);
    expect(res.err).toBe('');
    expect(res.out).toContain(`dry-run: ${CHANGE_ID}`);
    expect(res.out).toContain('enforced:\n  GREET-002');
    expect(res.out).toContain('retired:\n  없음');
    expect(res.out).toContain('replaced:\n  없음');
    expect(res.out).toContain('rehashed:\n  없음');
    expect(hashSnapshot(root)).toEqual(beforeHashes);
    expect(gitStatus(root)).toBe(beforeStatus);
  });

  it('promotes qualified approved policies, retires unqualified draft/approved policies, records result with dropped keys, archives folder, and passes fast and merge-gate checks', async () => {
    setupSampleProject();
    addGreet002Refs();

    const draft = writePolicyBundle({
      rootDir: 'docs/draft-policies',
      fileName: 'greeting-tone.md',
      key: 'GREET-004',
      title: '인사말 말투',
      status: '초안',
      rules: '1. 인사말은 존댓말을 쓴다.',
      questionsBody: '없음',
    });
    const unimplementedApproved = writePolicyBundle({
      rootDir: 'docs/draft-policies',
      fileName: 'greeting-prefix.md',
      key: 'GREET-005',
      title: '인사말 머리말',
      status: '승인',
      rules: '1. 인사말 앞에 공백을 두지 않는다.',
      approvalDate: '2026-12-06',
    });
    const formatHash = rulesHash(
      readFileSync(join(root, 'docs/policies/greeting/greeting-format.md'), 'utf8'),
    );
    const endingHash = rulesHash(
      readFileSync(join(root, 'docs/draft-policies/greeting/greeting-ending.md'), 'utf8'),
    );

    writeTestRegistry(
      [
        {
          key: 'GREET-001',
          title: '인사말 형식',
          status: '시행',
          path: 'docs/policies/greeting/greeting-format.md',
          rulesHash: formatHash,
        },
        {
          key: 'GREET-002',
          title: '인사말 끝맺음',
          status: '승인',
          path: 'docs/draft-policies/greeting/greeting-ending.md',
          rulesHash: endingHash,
          change: CHANGE_ID,
        },
        {
          key: 'GREET-004',
          title: '인사말 말투',
          status: '초안',
          path: draft.bodyPath,
          change: CHANGE_ID,
        },
        {
          key: 'GREET-005',
          title: '인사말 머리말',
          status: '승인',
          path: unimplementedApproved.bodyPath,
          rulesHash: unimplementedApproved.hash,
          change: CHANGE_ID,
        },
      ],
      [
        {
          key: 'GREET-003',
          title: '인사말 길이 제한',
          was: '초안',
          date: '2026-11-25',
          change: '2026-11-10-add-format',
          supersededBy: null,
        },
        {
          key: 'GREET-006',
          title: '미리 포기한 정책',
          was: '초안',
          date: '2026-12-06',
          change: CHANGE_ID,
          supersededBy: null,
        },
      ],
    );
    writeChangeJson(CHANGE_ID, { dropped: ['GREET-006'] });

    const { io, out, err } = makeIo(root);
    const code = changeClose([CHANGE_ID], io, { now: FIXED_NOW });
    expect({ code, err: err() }).toEqual({ code: ExitCode.ok, err: '' });
    expect(out()).toContain('enforced:\n  GREET-002');
    expect(out()).toContain('retired:\n  GREET-004\n  GREET-005\n  GREET-006');

    expect(existsSync(join(root, 'docs/policies/greeting/greeting-ending.md'))).toBe(true);
    expect(existsSync(join(root, 'docs/policies/greeting/questions/greeting-ending.md'))).toBe(
      true,
    );
    expect(existsSync(join(root, 'docs/policies/greeting/decisions/greeting-ending.md'))).toBe(
      true,
    );
    expect(existsSync(join(root, 'docs/draft-policies/greeting/greeting-ending.md'))).toBe(false);
    expect(existsSync(join(root, 'docs/draft-policies/greeting/greeting-tone.md'))).toBe(false);
    expect(existsSync(join(root, 'docs/draft-policies/greeting/greeting-prefix.md'))).toBe(false);
    expect(existsSync(join(root, `docs/changes/${CHANGE_ID}`))).toBe(false);
    expect(existsSync(join(root, `docs/changes/archive/${CHANGE_ID}/change.json`))).toBe(true);

    const promotedBody = readFileSync(
      join(root, 'docs/policies/greeting/greeting-ending.md'),
      'utf8',
    );
    expect(promotedBody).toContain('- 상태: 시행\n');
    expect(promotedBody).toContain('- 승인일: 2026-12-05\n');
    expect(promotedBody).toContain('- 시행일: 2026-12-09\n');

    const archivedJson = readFileSync(
      join(root, `docs/changes/archive/${CHANGE_ID}/change.json`),
      'utf8',
    );
    expect(archivedJson).toContain('"closedAt": "2026-12-09"');
    expect(archivedJson).toContain('"enforced": ["GREET-002"]');
    expect(archivedJson).toContain('"retired": ["GREET-004", "GREET-005", "GREET-006"]');

    const registryText = readFileSync(join(root, 'docs/policies/registry.json'), 'utf8');
    expect(registryText).toContain(
      `{ "key": "GREET-002", "title": "인사말 끝맺음", "status": "시행", "path": "docs/policies/greeting/greeting-ending.md", "rulesHash": "${endingHash}" }`,
    );
    expect(registryText).toContain(
      `{ "key": "GREET-004", "title": "인사말 말투", "was": "초안", "date": "2026-12-09", "change": "${CHANGE_ID}", "supersededBy": null }`,
    );
    expect(registryText).toContain(
      `{ "key": "GREET-005", "title": "인사말 머리말", "was": "승인", "date": "2026-12-09", "change": "${CHANGE_ID}", "supersededBy": null }`,
    );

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

  it('handles retires with --superseded-by: replaces references outside code spans/blocks, rehashes affected policy rules, and passes checks', async () => {
    setupSampleProject();
    addGreet002Refs();

    const otherRuleRef = writePolicyBundle({
      rootDir: 'docs/policies',
      fileName: 'greeting-chain.md',
      key: 'GREET-004',
      title: '연계 규칙',
      status: '시행',
      rules: '1. 연계 인사말은 policy:GREET-001 규칙을 따른다.',
      approvalDate: '2026-11-20',
      effectiveDate: '2026-11-25',
    });
    const otherRationaleRef = writePolicyBundle({
      rootDir: 'docs/policies',
      fileName: 'greeting-note.md',
      key: 'GREET-005',
      title: '근거 참조 규칙',
      status: '시행',
      rules: '1. 인사말은 UTF-8 문자열로 반환한다.',
      rationale: '배경은 policy:GREET-001 을 참고한다.',
      approvalDate: '2026-11-20',
      effectiveDate: '2026-11-25',
    });

    writeFile(
      root,
      'src/greet.ts',
      [
        '// policy:GREET-001 policy:GREET-002 policy:GREET-004 policy:GREET-005',
        'export function greet(name: string): string {',
        '  return `안녕하세요, ${name}님.`;',
        '}',
        '',
      ].join('\n'),
    );
    writeFile(
      root,
      'src/greet.test.ts',
      [
        "import { greet } from './greet.ts';",
        '',
        '// policy:GREET-001 policy:GREET-002 policy:GREET-004 policy:GREET-005',
        "if (greet('길동') !== '안녕하세요, 길동님.') throw new Error('greet');",
        '',
      ].join('\n'),
    );
    writeFile(
      root,
      'docs/notes.md',
      [
        '# 메모',
        '',
        '본문 참조 policy:GREET-001 과 인라인 코드 `policy:GREET-001`.',
        '',
        '```ts',
        '// policy:GREET-001',
        '```',
        '',
      ].join('\n'),
    );
    writeFile(
      root,
      `docs/changes/${CHANGE_ID}/proposal.md`,
      ['# 인사말 끝맺음 추가', '', '변경 기록의 policy:GREET-001 은 그대로 둔다.', ''].join('\n'),
    );

    const formatHash = rulesHash(
      readFileSync(join(root, 'docs/policies/greeting/greeting-format.md'), 'utf8'),
    );
    const endingHash = rulesHash(
      readFileSync(join(root, 'docs/draft-policies/greeting/greeting-ending.md'), 'utf8'),
    );
    writeTestRegistry([
      {
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        path: 'docs/policies/greeting/greeting-format.md',
        rulesHash: formatHash,
      },
      {
        key: 'GREET-002',
        title: '인사말 끝맺음',
        status: '승인',
        path: 'docs/draft-policies/greeting/greeting-ending.md',
        rulesHash: endingHash,
        change: CHANGE_ID,
      },
      {
        key: 'GREET-004',
        title: '연계 규칙',
        status: '시행',
        path: otherRuleRef.bodyPath,
        rulesHash: otherRuleRef.hash,
      },
      {
        key: 'GREET-005',
        title: '근거 참조 규칙',
        status: '시행',
        path: otherRationaleRef.bodyPath,
        rulesHash: otherRationaleRef.hash,
      },
    ]);
    writeChangeJson(CHANGE_ID, {
      retires: [{ key: 'GREET-001', supersededBy: 'GREET-002' }],
    });

    const { io, out, err } = makeIo(root);
    const code = changeClose([CHANGE_ID], io, { now: FIXED_NOW });
    expect({ code, err: err() }).toEqual({ code: ExitCode.ok, err: '' });

    expect(out()).toContain('enforced:\n  GREET-002');
    expect(out()).toContain('retired:\n  GREET-001');
    expect(out()).toContain('replaced:');
    expect(out()).toContain('  src/greet.ts (1)');
    expect(out()).toContain('  src/greet.test.ts (1)');
    expect(out()).toContain('  docs/notes.md (1)');
    expect(out()).toContain('  docs/policies/greeting/greeting-chain.md (1)');
    expect(out()).toContain('  docs/policies/greeting/greeting-note.md (1)');
    expect(out()).toContain('rehashed:\n  GREET-004');
    expect(out()).not.toContain('  GREET-005');

    expect(existsSync(join(root, 'docs/policies/greeting/greeting-format.md'))).toBe(false);
    expect(existsSync(join(root, 'docs/policies/greeting/questions/greeting-format.md'))).toBe(
      false,
    );
    expect(existsSync(join(root, 'docs/policies/greeting/decisions/greeting-format.md'))).toBe(
      false,
    );

    expect(readFileSync(join(root, 'src/greet.ts'), 'utf8')).not.toContain('policy:GREET-001');
    expect(readFileSync(join(root, 'src/greet.test.ts'), 'utf8')).not.toContain('policy:GREET-001');

    const notes = readFileSync(join(root, 'docs/notes.md'), 'utf8');
    expect(notes).toContain('본문 참조 policy:GREET-002 과 인라인 코드 `policy:GREET-001`.');
    expect(notes).toContain('```ts\n// policy:GREET-001\n```');

    expect(
      readFileSync(join(root, `docs/changes/archive/${CHANGE_ID}/proposal.md`), 'utf8'),
    ).toContain('변경 기록의 policy:GREET-001 은 그대로 둔다.');

    const updatedChainBody = readFileSync(join(root, otherRuleRef.bodyPath), 'utf8');
    expect(updatedChainBody).toContain('policy:GREET-002 규칙을 따른다.');
    const newChainHash = rulesHash(updatedChainBody);
    expect(newChainHash).not.toBe(otherRuleRef.hash);

    const registryText = readFileSync(join(root, 'docs/policies/registry.json'), 'utf8');
    expect(registryText).toContain(`"key": "GREET-004"`);
    expect(registryText).toContain(`"rulesHash": "${newChainHash}"`);
    expect(registryText).toContain(
      `{ "key": "GREET-001", "title": "인사말 형식", "was": "시행", "date": "2026-12-09", "change": "${CHANGE_ID}", "supersededBy": "GREET-002" }`,
    );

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

  it('retires an enforced policy without successor when no references remain', async () => {
    setupSampleProject();
    writeFile(
      root,
      'src/greet.ts',
      [
        '// policy:GREET-002',
        'export function greet(name: string): string {',
        '  return `안녕하세요, ${name}님.`;',
        '}',
        '',
      ].join('\n'),
    );
    writeFile(
      root,
      'src/greet.test.ts',
      [
        "import { greet } from './greet.ts';",
        '',
        '// policy:GREET-002',
        "if (greet('길동') !== '안녕하세요, 길동님.') throw new Error('greet');",
        '',
      ].join('\n'),
    );
    writeChangeJson(CHANGE_ID, {
      retires: [{ key: 'GREET-001', supersededBy: null }],
    });

    const { io, out, err } = makeIo(root);
    const code = changeClose([CHANGE_ID], io, { now: FIXED_NOW });
    expect({ code, err: err() }).toEqual({ code: ExitCode.ok, err: '' });
    expect(out()).toContain('enforced:\n  GREET-002');
    expect(out()).toContain('retired:\n  GREET-001');
    expect(existsSync(join(root, 'docs/policies/greeting/greeting-format.md'))).toBe(false);
    expect(readFileSync(join(root, 'docs/policies/registry.json'), 'utf8')).toContain(
      `{ "key": "GREET-001", "title": "인사말 형식", "was": "시행", "date": "2026-12-09", "change": "${CHANGE_ID}", "supersededBy": null }`,
    );

    expect(await runCli(root, ['check', '--fast', '--gate', 'merge'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('rewrites relative links to and from moved policy files and archived change folders', async () => {
    setupSampleProject();
    addGreet002Refs();

    writeFile(
      root,
      'docs/glossary/greeting.md',
      [
        '# 용어집: 인사말',
        '',
        '- 영역: GREET (인사말)',
        '',
        '| 용어 | 코드 | 정의 | 쓰지 않는 말 |',
        '| ---- | ---- | ---- | ------------ |',
        '| 인사말 | `greet` | [끝맺음 정책](../draft-policies/greeting/greeting-ending.md)과 [변경 제안](../changes/2026-12-05-add-ending/proposal.md) 및 [변경 폴더](../changes/2026-12-05-add-ending/) 참고 | 인삿말 |',
        '',
      ].join('\n'),
    );
    writeFile(
      root,
      `docs/changes/${CHANGE_ID}/proposal.md`,
      [
        '# 인사말 끝맺음 추가',
        '',
        '## 배경',
        '',
        '기존 [형식 정책](../../policies/greeting/greeting-format.md)과 새 [끝맺음 정책](../../draft-policies/greeting/greeting-ending.md), 그리고 [할 일](tasks.md)을 참고한다.',
        '',
      ].join('\n'),
    );

    const endingPath = 'docs/draft-policies/greeting/greeting-ending.md';
    const updatedEnding = readFileSync(join(root, endingPath), 'utf8').replace(
      '마침표가 있는 문장이 읽기 쉽다고 사람이 정했다.',
      '마침표가 있는 문장이 읽기 쉽다고 사람이 정했다. [변경 제안](../../changes/2026-12-05-add-ending/proposal.md) 참고.',
    );
    writeFile(root, endingPath, updatedEnding);

    const { io, err } = makeIo(root);
    const code = changeClose([CHANGE_ID], io, { now: FIXED_NOW });
    expect({ code, err: err() }).toEqual({ code: ExitCode.ok, err: '' });

    const glossary = readFileSync(join(root, 'docs/glossary/greeting.md'), 'utf8');
    expect(glossary).toContain('[끝맺음 정책](../policies/greeting/greeting-ending.md)');
    expect(glossary).toContain(`[변경 제안](../changes/archive/${CHANGE_ID}/proposal.md)`);
    expect(glossary).toContain(`[변경 폴더](../changes/archive/${CHANGE_ID}/)`);

    const archivedProposal = readFileSync(
      join(root, `docs/changes/archive/${CHANGE_ID}/proposal.md`),
      'utf8',
    );
    expect(archivedProposal).toContain(
      '[형식 정책](../../../policies/greeting/greeting-format.md)',
    );
    expect(archivedProposal).toContain(
      '[끝맺음 정책](../../../policies/greeting/greeting-ending.md)',
    );
    expect(archivedProposal).toContain('[할 일](tasks.md)');

    const promotedEnding = readFileSync(
      join(root, 'docs/policies/greeting/greeting-ending.md'),
      'utf8',
    );
    expect(promotedEnding).toContain(`[변경 제안](../../changes/archive/${CHANGE_ID}/proposal.md)`);
    expect(promotedEnding).toContain('[미결 질문](questions/greeting-ending.md)');

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('rejects already archived, missing, and malformed changes without modifying disk', async () => {
    setupSampleProject();
    writeFile(root, 'docs/changes/2026-12-09-broken/change.json', '{ invalid\n');
    writeFile(root, 'docs/changes/2026-12-09-broken/proposal.md', '# 깨짐\n');
    writeFile(root, 'docs/changes/2026-12-09-broken/tasks.md', '# 할 일\n');
    writeFile(root, 'docs/changes/2026-12-09-broken/decisions.md', '없음\n');
    const beforeHashes = hashSnapshot(root);
    const beforeStatus = gitStatus(root);

    const archivedRes = await runCli(root, ['change', 'close', '2026-11-10-add-format']);
    expect(archivedRes.code).toBe(ExitCode.violation);
    expect(archivedRes.out).toBe('');
    expect(archivedRes.err).toContain('2026-11-10-add-format');

    const missingRes = await runCli(root, ['change', 'close', '2026-12-99-missing']);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain('2026-12-99-missing');

    const brokenRes = await runCli(root, ['change', 'close', '2026-12-09-broken']);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).not.toBe('');

    expect(hashSnapshot(root)).toEqual(beforeHashes);
    expect(gitStatus(root)).toBe(beforeStatus);
  });

  it('rejects when a draft policy still has open questions and guides to dh policy drop', async () => {
    setupSampleProject();
    addGreet002Refs();

    const draft = writePolicyBundle({
      rootDir: 'docs/draft-policies',
      fileName: 'greeting-open-q.md',
      key: 'GREET-004',
      title: '미결 초안',
      status: '초안',
      rules: '1. 초안 규칙.',
      questionsBody: [
        '| 번호 | 질문 | 선택지 | 추천 |',
        '| ---- | ---- | ------ | ---- |',
        '| 1 | 어떤 형식을 쓸까? | A, B | A |',
      ].join('\n'),
    });
    const formatHash = rulesHash(
      readFileSync(join(root, 'docs/policies/greeting/greeting-format.md'), 'utf8'),
    );
    const endingHash = rulesHash(
      readFileSync(join(root, 'docs/draft-policies/greeting/greeting-ending.md'), 'utf8'),
    );
    writeTestRegistry([
      {
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        path: 'docs/policies/greeting/greeting-format.md',
        rulesHash: formatHash,
      },
      {
        key: 'GREET-002',
        title: '인사말 끝맺음',
        status: '승인',
        path: 'docs/draft-policies/greeting/greeting-ending.md',
        rulesHash: endingHash,
        change: CHANGE_ID,
      },
      {
        key: 'GREET-004',
        title: '미결 초안',
        status: '초안',
        path: draft.bodyPath,
        change: CHANGE_ID,
      },
    ]);
    const beforeHashes = hashSnapshot(root);
    const beforeStatus = gitStatus(root);

    const res = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('GREET-004');
    expect(res.err).toContain('dh policy drop');
    expect(hashSnapshot(root)).toEqual(beforeHashes);
    expect(gitStatus(root)).toBe(beforeStatus);
  });

  it('rejects {{ placeholders outside code blocks in proposal.md and tasks.md while allowing {{ inside fenced code blocks', async () => {
    setupSampleProject();
    addGreet002Refs();

    writeFile(
      root,
      `docs/changes/${CHANGE_ID}/proposal.md`,
      [
        '# 인사말 끝맺음 추가',
        '',
        '```md',
        '{{코드 블록 안은 허용}}',
        '```',
        '',
        '{{남은 배경}}',
        '',
      ].join('\n'),
    );
    writeFile(
      root,
      `docs/changes/${CHANGE_ID}/tasks.md`,
      ['# 인사말 끝맺음 추가 할 일', '', '- [ ] {{남은 할 일}}', ''].join('\n'),
    );
    const beforeHashes = hashSnapshot(root);
    const beforeStatus = gitStatus(root);

    const rejected = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(rejected.code).toBe(ExitCode.violation);
    expect(rejected.out).toBe('');
    expect(rejected.err).toContain(`docs/changes/${CHANGE_ID}/proposal.md:7`);
    expect(rejected.err).not.toContain(`docs/changes/${CHANGE_ID}/proposal.md:4`);
    expect(rejected.err).toContain(`docs/changes/${CHANGE_ID}/tasks.md:3`);
    expect(hashSnapshot(root)).toEqual(beforeHashes);
    expect(gitStatus(root)).toBe(beforeStatus);

    writeFile(
      root,
      `docs/changes/${CHANGE_ID}/proposal.md`,
      ['# 인사말 끝맺음 추가', '', '```md', '{{코드 블록 안은 허용}}', '```', '', '완료.', ''].join(
        '\n',
      ),
    );
    writeFile(
      root,
      `docs/changes/${CHANGE_ID}/tasks.md`,
      ['# 인사말 끝맺음 추가 할 일', '', '- [x] 완료', ''].join('\n'),
    );

    const allowed = await runCli(root, ['change', 'close', CHANGE_ID, '--dry-run']);
    expect(allowed.code).toBe(ExitCode.ok);
    expect(allowed.err).toBe('');
  });

  it('rejects promotion target path collisions (R-L12) with exit 1, prints every conflicting path, and guides to rename files instead of rekey', async () => {
    setupSampleProject();
    addGreet002Refs();

    writeFile(root, 'docs/policies/greeting/greeting-ending.md', '# 기존 충돌 본문\n');
    writeFile(root, 'docs/policies/greeting/questions/greeting-ending.md', '# 기존 충돌 질문\n');
    writeFile(root, 'docs/policies/greeting/decisions/greeting-ending.md', '# 기존 충돌 결정\n');

    const formatHash = rulesHash(
      readFileSync(join(root, 'docs/policies/greeting/greeting-format.md'), 'utf8'),
    );
    const endingHash = rulesHash(
      readFileSync(join(root, 'docs/draft-policies/greeting/greeting-ending.md'), 'utf8'),
    );
    writeTestRegistry([
      {
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        path: 'docs/policies/greeting/greeting-format.md',
        rulesHash: formatHash,
      },
      {
        key: 'GREET-002',
        title: '인사말 끝맺음',
        status: '승인',
        path: 'docs/draft-policies/greeting/greeting-ending.md',
        rulesHash: endingHash,
        change: CHANGE_ID,
      },
      {
        key: 'GREET-004',
        title: '먼저 시행된 같은 이름 정책',
        status: '시행',
        path: 'docs/policies/greeting/greeting-ending.md',
        rulesHash: formatHash,
      },
    ]);
    const beforeHashes = hashSnapshot(root);
    const beforeStatus = gitStatus(root);

    const res = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('docs/policies/greeting/greeting-ending.md');
    expect(res.err).toContain('docs/policies/greeting/questions/greeting-ending.md');
    expect(res.err).toContain('docs/policies/greeting/decisions/greeting-ending.md');
    expect(res.err).toContain('dh policy rekey');
    expect(res.err).toContain('registry.json');
    expect(hashSnapshot(root)).toEqual(beforeHashes);
    expect(gitStatus(root)).toBe(beforeStatus);
  });

  it('rejects in step 3 when supersededBy policy fails promotion (does not inherit old key references before replacement)', async () => {
    setupSampleProject();
    writeChangeJson(CHANGE_ID, {
      retires: [{ key: 'GREET-001', supersededBy: 'GREET-002' }],
    });
    const beforeHashes = hashSnapshot(root);
    const beforeStatus = gitStatus(root);

    const res = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('GREET-001');
    expect(res.err).toContain('GREET-002');
    expect(hashSnapshot(root)).toEqual(beforeHashes);
    expect(gitStatus(root)).toBe(beforeStatus);
  });

  it('rejects in step 3 when references to a retired key without successor remain', async () => {
    setupSampleProject();
    addGreet002Refs();
    writeChangeJson(CHANGE_ID, {
      retires: [{ key: 'GREET-001', supersededBy: null }],
    });
    const beforeHashes = hashSnapshot(root);
    const beforeStatus = gitStatus(root);

    const res = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('src/greet.ts:1');
    expect(res.err).toContain('src/greet.test.ts:3');
    expect(res.err).toContain('GREET-001');
    expect(hashSnapshot(root)).toEqual(beforeHashes);
    expect(gitStatus(root)).toBe(beforeStatus);
  });

  it('rejects in step 3 when links to deleted policy files remain', async () => {
    setupSampleProject();
    writeFile(
      root,
      'docs/glossary/greeting.md',
      [
        '# 용어집: 인사말',
        '',
        '- 영역: GREET (인사말)',
        '',
        '| 용어 | 코드 | 정의 | 쓰지 않는 말 |',
        '| ---- | ---- | ---- | ------------ |',
        '| 인사말 | `greet` | [삭제될 초안](../draft-policies/greeting/greeting-ending.md?plain=1#top) 과 [외부](https://example.com) 및 [내부](#용어집-인사말) 참고 | 인삿말 |',
        '',
      ].join('\n'),
    );
    const beforeHashes = hashSnapshot(root);
    const beforeStatus = gitStatus(root);

    const res = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('docs/glossary/greeting.md:7');
    expect(res.err).toContain('../draft-policies/greeting/greeting-ending.md?plain=1#top');
    expect(hashSnapshot(root)).toEqual(beforeHashes);
    expect(gitStatus(root)).toBe(beforeStatus);
  });

  it('rejects missing proposal.md/tasks.md, missing draft questions file, invalid retires entries, and invalid promotion sources without modifying disk', async () => {
    setupSampleProject();
    addGreet002Refs();

    rmSync(join(root, `docs/changes/${CHANGE_ID}/proposal.md`));
    const beforeMissingProposal = hashSnapshot(root);
    const missingProposalRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(missingProposalRes.code).toBe(ExitCode.violation);
    expect(missingProposalRes.err).toContain(`docs/changes/${CHANGE_ID}/proposal.md`);
    expect(hashSnapshot(root)).toEqual(beforeMissingProposal);

    writeFile(root, `docs/changes/${CHANGE_ID}/proposal.md`, '# 인사말 끝맺음 추가\n');
    const draft = writePolicyBundle({
      rootDir: 'docs/draft-policies',
      fileName: 'greeting-no-q.md',
      key: 'GREET-004',
      title: '질문 누락 초안',
      status: '초안',
      rules: '1. 초안 규칙.',
    });
    rmSync(join(root, 'docs/draft-policies/greeting/questions/greeting-no-q.md'));
    const formatHash = rulesHash(
      readFileSync(join(root, 'docs/policies/greeting/greeting-format.md'), 'utf8'),
    );
    const endingHash = rulesHash(
      readFileSync(join(root, 'docs/draft-policies/greeting/greeting-ending.md'), 'utf8'),
    );
    writeTestRegistry([
      {
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        path: 'docs/policies/greeting/greeting-format.md',
        rulesHash: formatHash,
      },
      {
        key: 'GREET-002',
        title: '인사말 끝맺음',
        status: '승인',
        path: 'docs/draft-policies/greeting/greeting-ending.md',
        rulesHash: endingHash,
        change: CHANGE_ID,
      },
      {
        key: 'GREET-004',
        title: '질문 누락 초안',
        status: '초안',
        path: draft.bodyPath,
        change: CHANGE_ID,
      },
    ]);
    const missingQRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(missingQRes.code).toBe(ExitCode.violation);
    expect(missingQRes.err).toContain('GREET-004');
    expect(missingQRes.err).toContain('dh policy drop');

    writeTestRegistry([
      {
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        path: 'docs/policies/greeting/greeting-format.md',
        rulesHash: formatHash,
      },
      {
        key: 'GREET-002',
        title: '인사말 끝맺음',
        status: '승인',
        path: 'docs/draft-policies/greeting/greeting-ending.md',
        rulesHash: endingHash,
        change: CHANGE_ID,
      },
    ]);
    writeChangeJson(CHANGE_ID, {
      retires: [
        { key: 'GREET-001', supersededBy: null },
        { key: 'GREET-001', supersededBy: null },
        { key: 'GREET-999', supersededBy: null },
      ],
    });
    const badRetiresRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(badRetiresRes.code).toBe(ExitCode.violation);
    expect(badRetiresRes.err).toContain('GREET-001');
    expect(badRetiresRes.err).toContain('GREET-999');

    writeChangeJson(CHANGE_ID);
    rmSync(join(root, 'docs/draft-policies/greeting/decisions/greeting-ending.md'));
    const missingDecisionRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(missingDecisionRes.code).toBe(ExitCode.violation);
    expect(missingDecisionRes.err).toContain('decisions/greeting-ending.md');

    writeTestRegistry([
      {
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        path: 'docs/policies/greeting/greeting-format.md',
        rulesHash: formatHash,
      },
      {
        key: 'GREET-002',
        title: '인사말 끝맺음',
        status: '승인',
        path: 'docs/policies/greeting/greeting-ending.md',
        rulesHash: endingHash,
        change: CHANGE_ID,
      },
    ]);
    const wrongRootRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(wrongRootRes.code).toBe(ExitCode.violation);
    expect(wrongRootRes.err).toContain('docs/draft-policies/');
  });

  it('rejects duplicate promotion targets within the same change and handles no-commit repos', async () => {
    for (const [path, content] of Object.entries(sampleFiles)) {
      writeFile(root, path, content);
    }
    addGreet002Refs();
    const formatHash = rulesHash(
      readFileSync(join(root, 'docs/policies/greeting/greeting-format.md'), 'utf8'),
    );
    const endingHash = rulesHash(
      readFileSync(join(root, 'docs/draft-policies/greeting/greeting-ending.md'), 'utf8'),
    );
    writeFile(
      root,
      'src/greet.ts',
      [
        '// policy:GREET-001 policy:GREET-002 policy:GREET-004',
        'export function greet(name: string): string {',
        '  return `안녕하세요, ${name}님.`;',
        '}',
        '',
      ].join('\n'),
    );
    writeFile(
      root,
      'src/greet.test.ts',
      [
        "import { greet } from './greet.ts';",
        '',
        '// policy:GREET-001 policy:GREET-002 policy:GREET-004',
        "if (greet('길동') !== '안녕하세요, 길동님.') throw new Error('greet');",
        '',
      ].join('\n'),
    );
    writeTestRegistry([
      {
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        path: 'docs/policies/greeting/greeting-format.md',
        rulesHash: formatHash,
      },
      {
        key: 'GREET-002',
        title: '인사말 끝맺음',
        status: '승인',
        path: 'docs/draft-policies/greeting/greeting-ending.md',
        rulesHash: endingHash,
        change: CHANGE_ID,
      },
      {
        key: 'GREET-004',
        title: '중복 대상 경로',
        status: '승인',
        path: 'docs/draft-policies/greeting/greeting-ending.md',
        rulesHash: endingHash,
        change: CHANGE_ID,
      },
    ]);
    const beforeHashes = hashSnapshot(root);

    const dupRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(dupRes.code).toBe(ExitCode.violation);
    expect(dupRes.err).toContain('docs/policies/greeting/greeting-ending.md');
    expect(dupRes.err).toContain('dh policy rekey');
    expect(hashSnapshot(root)).toEqual(beforeHashes);

    writeTestRegistry([
      {
        key: 'GREET-001',
        title: '인사말 형식',
        status: '시행',
        path: 'docs/policies/greeting/greeting-format.md',
        rulesHash: formatHash,
      },
      {
        key: 'GREET-002',
        title: '인사말 끝맺음',
        status: '승인',
        path: 'docs/draft-policies/greeting/greeting-ending.md',
        rulesHash: endingHash,
        change: CHANGE_ID,
      },
    ]);
    addGreet002Refs();
    const noCommitRes = await runCli(root, ['change', 'close', CHANGE_ID, '--dry-run']);
    expect(noCommitRes.code).toBe(ExitCode.ok);
    expect(noCommitRes.out).toContain(`dry-run: ${CHANGE_ID}`);
  });

  it('rejects in step 4 when overlay core checks fail without modifying disk or git status', async () => {
    setupSampleProject();
    addGreet002Refs();
    writeFile(root, 'docs/broken.md', '# 깨진 문서\n\n[없음](does-not-exist.md)\n');
    const beforeHashes = hashSnapshot(root);
    const beforeStatus = gitStatus(root);

    const res = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('broken-link');
    expect(res.err).toContain('docs/broken.md:3');
    expect(hashSnapshot(root)).toEqual(beforeHashes);
    expect(gitStatus(root)).toBe(beforeStatus);
  });

  it('rolls back completely including non-registry edits and cleans up dh-backup-* on step 5 failure', () => {
    setupSampleProject();
    addGreet002Refs();
    const glossaryPath = 'docs/glossary/greeting.md';
    const originalGlossary = `${readFileSync(join(root, glossaryPath), 'utf8').trimEnd()}\n| 끝맺음 | 없음 | [GREET-002](../draft-policies/greeting/greeting-ending.md) 참고 | 없음 |\n`;
    writeFile(root, glossaryPath, originalGlossary);
    const beforeHashes = hashSnapshot(root);
    const beforeStatus = gitStatus(root);

    const failTargets = [
      join('docs', 'policies', 'greeting', 'greeting-ending.md'),
      join('docs', 'policies', 'registry.json'),
    ];

    for (const failSuffix of failTargets) {
      let failedOnce = false;
      let backupDirSeen = '';
      const { io, out } = makeIo(root);
      expect(() =>
        changeClose([CHANGE_ID], io, {
          now: FIXED_NOW,
          fs: {
            mkdtempSync: (prefix) => {
              expect(prefix).toContain('dh-backup-');
              backupDirSeen = mkdtempSync(prefix);
              return backupDirSeen;
            },
            writeFileSync: (filePath, data, encoding) => {
              if (!failedOnce && filePath.endsWith(failSuffix)) {
                failedOnce = true;
                throw new Error(`injected write failure: ${failSuffix}`);
              }
              writeFileSync(filePath, data, encoding);
            },
          },
        }),
      ).toThrow(`injected write failure: ${failSuffix}`);
      expect(failedOnce).toBe(true);
      expect(backupDirSeen).not.toBe('');
      expect(existsSync(backupDirSeen)).toBe(false);
      expect(readFileSync(join(root, glossaryPath), 'utf8')).toBe(originalGlossary);
      expect(out()).toBe('');
      expect(hashSnapshot(root)).toEqual(beforeHashes);
      expect(gitStatus(root)).toBe(beforeStatus);
    }
  });

  it('does not overwrite tampered rulesHash when rewriting links or references outside ## 규칙', async () => {
    setupSampleProject();
    addGreet002Refs();
    const greet001Path = 'docs/policies/greeting/greeting-format.md';
    const tampered001 = readFileSync(join(root, greet001Path), 'utf8')
      .replace('1. 인사말은 `안녕하세요, <이름>님.` 형식이다.', '1. 무단 변조된 규칙.')
      .replace(
        '제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.',
        '관련 초안 [GREET-002](../../draft-policies/greeting/greeting-ending.md) 참고.',
      );
    writeFile(root, greet001Path, tampered001);
    const beforeHashes = hashSnapshot(root);

    const res = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('policy-body-changed');
    expect(hashSnapshot(root)).toEqual(beforeHashes);
  });

  it('rejects R-L12 and archive conflicts (case variant, gitignored, empty dir, parent file, broken symlink, archive file) with exit 1', async () => {
    // 1. Case-insensitive collision (GREETING-ENDING.MD)
    setupSampleProject();
    addGreet002Refs();
    writeFile(root, 'docs/policies/greeting/GREETING-ENDING.MD', '# uppercase\n');
    const caseRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(caseRes.code).toBe(ExitCode.violation);
    expect(caseRes.err).toContain('docs/policies/greeting/greeting-ending.md');
    rmSync(join(root, 'docs/policies/greeting/GREETING-ENDING.MD'));

    // 2. .gitignore file at target path
    writeFile(root, '.gitignore', 'docs/policies/greeting/greeting-ending.md\n');
    writeFile(root, 'docs/policies/greeting/greeting-ending.md', '# ignored\n');
    const ignRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(ignRes.code).toBe(ExitCode.violation);
    expect(ignRes.err).toContain('docs/policies/greeting/greeting-ending.md');
    rmSync(join(root, 'docs/policies/greeting/greeting-ending.md'));
    rmSync(join(root, '.gitignore'));

    // 3. Empty directory at target path
    mkdirSync(join(root, 'docs/policies/greeting/greeting-ending.md'), { recursive: true });
    const dirRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(dirRes.code).toBe(ExitCode.violation);
    expect(dirRes.err).toContain('docs/policies/greeting/greeting-ending.md');
    rmSync(join(root, 'docs/policies/greeting/greeting-ending.md'), {
      recursive: true,
      force: true,
    });

    // 4. Broken symlink at target path (must NOT create outside file)
    const outsideDir = makeTempDir();
    try {
      const outsideTarget = join(outsideDir, 'escaped-policy.md');
      symlinkSync(outsideTarget, join(root, 'docs/policies/greeting/greeting-ending.md'));
      const symRes = await runCli(root, ['change', 'close', CHANGE_ID]);
      expect(symRes.code).toBe(ExitCode.violation);
      expect(symRes.err).toContain('docs/policies/greeting/greeting-ending.md');
      expect(existsSync(outsideTarget)).toBe(false);
      rmSync(join(root, 'docs/policies/greeting/greeting-ending.md'));
    } finally {
      removeDir(outsideDir);
    }

    // 5. archive/<id> is an existing regular file
    writeFile(root, `docs/changes/archive/${CHANGE_ID}`, 'blocking file\n');
    const archiveFileRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(archiveFileRes.code).toBe(ExitCode.violation);
    expect(archiveFileRes.err).toContain(`docs/changes/archive/${CHANGE_ID}`);
    rmSync(join(root, `docs/changes/archive/${CHANGE_ID}`));

    // 6. Parent path (questions) is a file instead of directory
    rmSync(join(root, 'docs/policies/greeting/questions'), { recursive: true, force: true });
    writeFile(root, 'docs/policies/greeting/questions', 'file blocking dir\n');
    const parentFileRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(parentFileRes.code).toBe(ExitCode.violation);
    expect(parentFileRes.err).toContain('docs/policies/greeting/questions/greeting-ending.md');
    rmSync(join(root, 'docs/policies/greeting/questions'));

    // 7. Intermediate directory case mismatch on disk (Questions/ vs questions/)
    mkdirSync(join(root, 'docs/policies/greeting/Questions'), { recursive: true });
    const dirCaseRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(dirCaseRes.code).toBe(ExitCode.violation);
    expect(dirCaseRes.err).toContain('docs/policies/greeting/questions/greeting-ending.md');
  });

  it('rejects archive and promotion when an ancestor directory has a case mismatch on disk', async () => {
    setupSampleProject();
    addGreet002Refs();
    rmSync(join(root, 'docs/changes/archive'), { recursive: true, force: true });
    mkdirSync(join(root, 'docs/changes/Archive'), { recursive: true });
    const beforeArchiveHashes = hashSnapshot(root);
    const archiveCaseRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(archiveCaseRes.code).toBe(ExitCode.violation);
    expect(archiveCaseRes.err).toContain(`docs/changes/archive/${CHANGE_ID}`);
    expect(hashSnapshot(root)).toEqual(beforeArchiveHashes);
  });

  it('rejects in step 1 when open change decisions.md is missing, malformed, or has an AI decider', async () => {
    setupSampleProject();
    addGreet002Refs();
    const decisionsPath = `docs/changes/${CHANGE_ID}/decisions.md`;

    rmSync(join(root, decisionsPath));
    const missingRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.err).toContain(decisionsPath);

    writeFile(root, decisionsPath, '잘못된 형식\n');
    const malformedRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(malformedRes.code).toBe(ExitCode.violation);
    expect(malformedRes.err).toContain('change-invalid');

    writeFile(
      root,
      decisionsPath,
      [
        '| 날짜 | 결정 | 결정자 | 근거 |',
        '| ---- | ---- | ------ | ---- |',
        '| 2026-12-09 | 자동 결정 | Claude | 임의 판단 |',
        '',
      ].join('\n'),
    );
    const agentRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(agentRes.code).toBe(ExitCode.violation);
    expect(agentRes.err).toContain('change-invalid');
    expect(agentRes.err).toContain('AI 에이전트');
  });

  it('skips binary and non-UTF-8 files during reference replacement without corrupting bytes', async () => {
    setupSampleProject();
    addGreet002Refs();
    writeChangeJson(CHANGE_ID, {
      retires: [{ key: 'GREET-001', supersededBy: 'GREET-002' }],
    });
    const nulBytes = Buffer.from('// policy:GREET-001\0binary\n', 'utf8');
    const badUtf8Bytes = Buffer.concat([
      Buffer.from([0xff, 0xfe, 0x80]),
      Buffer.from('// policy:GREET-001\n', 'utf8'),
    ]);
    writeFileSync(join(root, 'src/nul.ts'), nulBytes);
    writeFileSync(join(root, 'src/bad-utf8.ts'), badUtf8Bytes);

    // Binary/non-UTF-8 files are skipped rather than rewritten with U+FFFD, so their bytes stay intact
    // and step 4 reports the untouched retired-reference instead of corrupting the binary files.
    const res = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.err).toContain('retired-reference');
    expect(readFileSync(join(root, 'src/nul.ts'))).toEqual(nulBytes);
    expect(readFileSync(join(root, 'src/bad-utf8.ts'))).toEqual(badUtf8Bytes);
  });

  it('rejects when retires references a missing or non-enforced policy or when registry/config is invalid', async () => {
    setupSampleProject();
    addGreet002Refs();
    writeChangeJson(CHANGE_ID, {
      retires: [{ key: 'GREET-002', supersededBy: null }],
    });
    const beforeRetireHashes = hashSnapshot(root);
    const retireRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(retireRes.code).toBe(ExitCode.violation);
    expect(retireRes.err).toContain('GREET-002');
    expect(hashSnapshot(root)).toEqual(beforeRetireHashes);

    rmSync(join(root, 'docs/policies/registry.json'));
    const missingRegRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(missingRegRes.code).toBe(ExitCode.violation);
    expect(missingRegRes.err).toContain('registry-invalid');

    writeFile(root, 'tooling/doc-harness/config.json', '{ broken\n');
    writeTestRegistry([]);
    const brokenCfgRes = await runCli(root, ['change', 'close', CHANGE_ID]);
    expect(brokenCfgRes.code).toBe(ExitCode.violation);
    expect(brokenCfgRes.err).toContain('config-invalid');
  });

  it.each([
    [['change', 'close']],
    [['change', 'close', CHANGE_ID, 'extra']],
    [['change', 'close', CHANGE_ID, '--unknown']],
    [['change', 'close', CHANGE_ID, '-x']],
    [['change', 'close', CHANGE_ID, '--dry-run', '--dry-run']],
  ])('returns exit 2 with close usage for invalid arguments %j', async (argv) => {
    setupSampleProject();
    const beforeHashes = hashSnapshot(root);
    const beforeStatus = gitStatus(root);

    const res = await runCli(root, argv);
    expect(res).toEqual({ code: ExitCode.internal, out: '', err: CLOSE_USAGE });
    expect(hashSnapshot(root)).toEqual(beforeHashes);
    expect(gitStatus(root)).toBe(beforeStatus);
  });
});
