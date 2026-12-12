import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { todayDate } from '../../src/commands/input.ts';
import { policyDecide } from '../../src/commands/policy.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const DECIDE_USAGE =
  'usage: dh policy decide <KEY> --decision <text> --decider <name> --reason <text> [--question <number>]\n';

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

function runDecideDirect(cwd: string, args: readonly string[], now?: Date): Result {
  const { io, out, err } = makeIo(cwd);
  const code = policyDecide(args, io, now);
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

async function createDraftPolicy(name = 'greeting-tone', title = '인사말 말투'): Promise<string> {
  const res = await runCli(root, [
    'policy',
    'new',
    'GREET',
    name,
    '--title',
    title,
    '--change',
    '2026-12-05-add-ending',
  ]);
  expect(res.code).toBe(ExitCode.ok);
  return res.out.trim();
}

beforeEach(() => {
  root = makeTempDir();
  initRepo(root);
});

afterEach(() => {
  removeDir(root);
});

describe('policy decide', () => {
  it('appends rows to a draft policy decision table (empty then subsequent) and allows backslashes without touching body, questions, or registry', async () => {
    setupSampleProject();
    const key = await createDraftPolicy();
    const bodyPath = 'docs/draft-policies/greeting/greeting-tone.md';
    const questionsPath = 'docs/draft-policies/greeting/questions/greeting-tone.md';
    const decisionsPath = 'docs/draft-policies/greeting/decisions/greeting-tone.md';
    const registryPath = 'docs/policies/registry.json';

    const beforeBody = readFileSync(join(root, bodyPath), 'utf8');
    const beforeQuestions = readFileSync(join(root, questionsPath), 'utf8');
    const beforeRegistry = readFileSync(join(root, registryPath), 'utf8');

    const first = runDecideDirect(
      root,
      [
        key,
        '--decision',
        '경로 구분자 \\ 를 그대로 허용한다',
        '--decider',
        '김오너',
        '--reason',
        '윈도우 경로 C:\\logs\\app 을 설명에 쓴다',
      ],
      new Date(2026, 11, 9),
    );
    expect(first).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const afterFirst = readFileSync(join(root, decisionsPath), 'utf8');
    expect(afterFirst).toContain(
      '| 2026-12-09 | 경로 구분자 \\ 를 그대로 허용한다 | 김오너 | 윈도우 경로 C:\\logs\\app 을 설명에 쓴다 |\n',
    );

    const second = await runCli(join(root, 'docs/policies'), [
      'policy',
      'decide',
      key,
      '--decision',
      '존댓말로 통일한다',
      '--decider',
      '이팀장',
      '--reason',
      '안내 문구 톤을 맞춘다',
    ]);
    expect(second).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const afterSecond = readFileSync(join(root, decisionsPath), 'utf8');
    const today = todayDate();
    const firstRow =
      '| 2026-12-09 | 경로 구분자 \\ 를 그대로 허용한다 | 김오너 | 윈도우 경로 C:\\logs\\app 을 설명에 쓴다 |';
    const secondRow = `| ${today} | 존댓말로 통일한다 | 이팀장 | 안내 문구 톤을 맞춘다 |`;
    expect(afterSecond.indexOf(firstRow)).toBeGreaterThan(-1);
    expect(afterSecond.indexOf(secondRow)).toBeGreaterThan(afterSecond.indexOf(firstRow));

    expect(readFileSync(join(root, bodyPath), 'utf8')).toBe(beforeBody);
    expect(readFileSync(join(root, questionsPath), 'utf8')).toBe(beforeQuestions);
    expect(readFileSync(join(root, registryPath), 'utf8')).toBe(beforeRegistry);

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('appends a decision row to an approved policy without changing body, rulesHash, or registry and passes check --fast', async () => {
    setupSampleProject();
    const bodyPath = 'docs/draft-policies/greeting/greeting-ending.md';
    const questionsPath = 'docs/draft-policies/greeting/questions/greeting-ending.md';
    const decisionsPath = 'docs/draft-policies/greeting/decisions/greeting-ending.md';
    const registryPath = 'docs/policies/registry.json';

    const beforeBody = readFileSync(join(root, bodyPath), 'utf8');
    const beforeQuestions = readFileSync(join(root, questionsPath), 'utf8');
    const beforeRegistry = readFileSync(join(root, registryPath), 'utf8');

    const res = runDecideDirect(
      root,
      [
        'GREET-002',
        '--decision',
        '느낌표는 예외로 두지 않는다',
        '--decider',
        '홍길동',
        '--reason',
        '일관된 마침표 규칙을 유지한다',
      ],
      new Date(2026, 11, 9),
    );
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const decisions = readFileSync(join(root, decisionsPath), 'utf8');
    expect(decisions).toContain(
      '| 2026-12-05 | 마침표로 끝낸다     | 홍길동 | 문장 형식을 통일한다.    |',
    );
    expect(decisions).toContain(
      '| 2026-12-09 | 느낌표는 예외로 두지 않는다 | 홍길동 | 일관된 마침표 규칙을 유지한다 |\n',
    );
    expect(readFileSync(join(root, bodyPath), 'utf8')).toBe(beforeBody);
    expect(readFileSync(join(root, questionsPath), 'utf8')).toBe(beforeQuestions);
    expect(readFileSync(join(root, registryPath), 'utf8')).toBe(beforeRegistry);

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('removes one of two questions with --question and keeps the remaining 1-row table, then turns the last question into 없음', async () => {
    setupSampleProject();
    const key = await createDraftPolicy();
    const questionsPath = 'docs/draft-policies/greeting/questions/greeting-tone.md';
    const decisionsPath = 'docs/draft-policies/greeting/decisions/greeting-tone.md';

    writeFile(
      root,
      questionsPath,
      [
        `# ${key} 미결 질문`,
        '',
        `- 정책: [${key}. 인사말 말투](../greeting-tone.md)`,
        '',
        '| 번호 | 질문 | 선택지 | 추천 |',
        '| ---- | ---- | ------ | ---- |',
        '| 1 | 존댓말을 쓸까? | 해요체, 하십시오체 | 해요체 |',
        '| 2 | 이모지를 허용할까? | 허용, 금지 | 금지 |',
        '',
      ].join('\n'),
    );

    const first = runDecideDirect(
      root,
      [
        key,
        '--decision',
        '해요체를 쓴다',
        '--decider',
        '김오너',
        '--reason',
        '부드러운 안내를 위해',
        '--question',
        '1',
      ],
      new Date(2026, 11, 9),
    );
    expect(first).toEqual({ code: ExitCode.ok, out: '', err: '' });

    expect(readFileSync(join(root, questionsPath), 'utf8')).toBe(
      [
        `# ${key} 미결 질문`,
        '',
        `- 정책: [${key}. 인사말 말투](../greeting-tone.md)`,
        '',
        '| 번호 | 질문 | 선택지 | 추천 |',
        '| ---- | ---- | ------ | ---- |',
        '| 2 | 이모지를 허용할까? | 허용, 금지 | 금지 |',
        '',
      ].join('\n'),
    );
    expect(readFileSync(join(root, decisionsPath), 'utf8')).toContain(
      '| 2026-12-09 | 해요체를 쓴다 | 김오너 | 부드러운 안내를 위해 |\n',
    );
    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });

    const second = runDecideDirect(
      root,
      [
        key,
        '--decision',
        '이모지를 금지한다',
        '--decider',
        '김오너',
        '--reason',
        '로그 가독성을 위해',
        '--question',
        '2',
      ],
      new Date(2026, 11, 9),
    );
    expect(second).toEqual({ code: ExitCode.ok, out: '', err: '' });

    expect(readFileSync(join(root, questionsPath), 'utf8')).toBe(
      [
        `# ${key} 미결 질문`,
        '',
        `- 정책: [${key}. 인사말 말투](../greeting-tone.md)`,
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

  it('replaces a single remaining question with 없음 when removed with --question 1 and passes check --fast', async () => {
    setupSampleProject();
    const key = await createDraftPolicy();
    const questionsPath = 'docs/draft-policies/greeting/questions/greeting-tone.md';

    writeFile(
      root,
      questionsPath,
      [
        `# ${key} 미결 질문`,
        '',
        `- 정책: [${key}. 인사말 말투](../greeting-tone.md)`,
        '',
        '| 번호 | 질문 | 선택지 | 추천 |',
        '| ---- | ---- | ------ | ---- |',
        '| 1 | 마침표 뒤에 공백을 둘까? | 둔다, 안 둔다 | 안 둔다 |',
        '',
      ].join('\n'),
    );

    const res = await runCli(root, [
      'policy',
      'decide',
      key,
      '--decision',
      '마침표 뒤에 공백을 두지 않는다',
      '--decider',
      '김오너',
      '--reason',
      '줄 끝 공백 규칙과 맞춘다',
      '--question',
      '1',
    ]);
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });

    expect(readFileSync(join(root, questionsPath), 'utf8')).toBe(
      [
        `# ${key} 미결 질문`,
        '',
        `- 정책: [${key}. 인사말 말투](../greeting-tone.md)`,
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

  it('rejects active (시행) policy without modifying disk and guides toward amend or replacement', async () => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'decide',
      'GREET-001',
      '--decision',
      '결정 내용',
      '--decider',
      '홍길동',
      '--reason',
      '결정 근거',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('시행');
    expect(res.err).toContain('policy amend');
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each(['GREET-999', 'GREET-003'])(
    'rejects missing or retired key %s without modifying disk',
    async (key) => {
      setupSampleProject();
      const before = snapshotDir(root);

      const res = await runCli(root, [
        'policy',
        'decide',
        key,
        '--decision',
        '결정 내용',
        '--decider',
        '홍길동',
        '--reason',
        '결정 근거',
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain(key);
      expect(snapshotDir(root)).toEqual(before);
    },
  );

  it.each([
    'Claude',
    '클로드',
    'GPT',
    'ChatGPT-5',
    'codex',
    'gemini',
    '제미나이',
    'AI',
    '에이전트',
    'coding agent',
    'assistant',
    'GitHub Copilot',
    'LLM',
  ])('rejects agent decider %j without modifying disk', async (decider) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'decide',
      'GREET-002',
      '--decision',
      '결정 내용',
      '--decider',
      decider,
      '--reason',
      '결정 근거',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(decider);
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
    '파이프 | 기호',
  ])(
    'rejects invalid table cell %j for --decision, --decider, and --reason without modifying disk',
    async (badValue) => {
      setupSampleProject();
      const before = snapshotDir(root);

      for (const flag of ['--decision', '--decider', '--reason'] as const) {
        const res = await runCli(root, [
          'policy',
          'decide',
          'GREET-002',
          '--decision',
          flag === '--decision' ? badValue : '유효한 결정',
          '--decider',
          flag === '--decider' ? badValue : '홍길동',
          '--reason',
          flag === '--reason' ? badValue : '유효한 근거',
        ]);
        expect(res.code).toBe(ExitCode.violation);
        expect(res.out).toBe('');
        expect(res.err).toContain(flag);
        expect(snapshotDir(root)).toEqual(before);
      }
    },
  );

  it('rejects missing question number, 없음 questions file, broken questions table, missing questions file, and blank/padded --question without modifying disk', async () => {
    setupSampleProject();
    const key = await createDraftPolicy();
    const questionsPath = 'docs/draft-policies/greeting/questions/greeting-tone.md';

    for (const badQuestion of ['', '   ', ' 1', '1 ']) {
      const before = snapshotDir(root);
      const res = await runCli(root, [
        'policy',
        'decide',
        key,
        '--decision',
        '유효한 결정',
        '--decider',
        '홍길동',
        '--reason',
        '유효한 근거',
        '--question',
        badQuestion,
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain('--question');
      expect(snapshotDir(root)).toEqual(before);
    }

    const beforeMissingNum = snapshotDir(root);
    const missingNum = await runCli(root, [
      'policy',
      'decide',
      key,
      '--decision',
      '유효한 결정',
      '--decider',
      '홍길동',
      '--reason',
      '유효한 근거',
      '--question',
      '99',
    ]);
    expect(missingNum.code).toBe(ExitCode.violation);
    expect(missingNum.out).toBe('');
    expect(missingNum.err).toContain('99');
    expect(snapshotDir(root)).toEqual(beforeMissingNum);

    const beforeNone = snapshotDir(root);
    const noneRes = await runCli(root, [
      'policy',
      'decide',
      'GREET-002',
      '--decision',
      '유효한 결정',
      '--decider',
      '홍길동',
      '--reason',
      '유효한 근거',
      '--question',
      '1',
    ]);
    expect(noneRes.code).toBe(ExitCode.violation);
    expect(noneRes.out).toBe('');
    expect(noneRes.err).not.toBe('');
    expect(snapshotDir(root)).toEqual(beforeNone);

    writeFile(
      root,
      questionsPath,
      [
        `# ${key} 미결 질문`,
        '',
        `- 정책: [${key}. 인사말 말투](../greeting-tone.md)`,
        '',
        '| 번호 | 잘못된열 | 선택지 | 추천 |',
        '| ---- | -------- | ------ | ---- |',
        '| 1 | 질문 | A | A |',
        '',
      ].join('\n'),
    );
    const beforeBroken = snapshotDir(root);
    const brokenRes = await runCli(root, [
      'policy',
      'decide',
      key,
      '--decision',
      '유효한 결정',
      '--decider',
      '홍길동',
      '--reason',
      '유효한 근거',
      '--question',
      '1',
    ]);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain(questionsPath);
    expect(snapshotDir(root)).toEqual(beforeBroken);

    rmSync(join(root, questionsPath));
    const beforeMissingFile = snapshotDir(root);
    const missingFileRes = await runCli(root, [
      'policy',
      'decide',
      key,
      '--decision',
      '유효한 결정',
      '--decider',
      '홍길동',
      '--reason',
      '유효한 근거',
      '--question',
      '1',
    ]);
    expect(missingFileRes.code).toBe(ExitCode.violation);
    expect(missingFileRes.out).toBe('');
    expect(missingFileRes.err).toContain(questionsPath);
    expect(snapshotDir(root)).toEqual(beforeMissingFile);
  });

  it('rejects missing or malformed decisions file without modifying disk', async () => {
    setupSampleProject();
    const decisionsPath = 'docs/draft-policies/greeting/decisions/greeting-ending.md';

    writeFile(
      root,
      decisionsPath,
      [
        '# GREET-002 결정 기록',
        '',
        '- 정책: [GREET-002. 인사말 끝맺음](../greeting-ending.md)',
        '',
        '없음',
        '',
      ].join('\n'),
    );
    const beforeNoneTable = snapshotDir(root);
    const noneTableRes = await runCli(root, [
      'policy',
      'decide',
      'GREET-002',
      '--decision',
      '결정 내용',
      '--decider',
      '홍길동',
      '--reason',
      '근거',
    ]);
    expect(noneTableRes.code).toBe(ExitCode.violation);
    expect(noneTableRes.out).toBe('');
    expect(noneTableRes.err).toContain(decisionsPath);
    expect(snapshotDir(root)).toEqual(beforeNoneTable);

    writeFile(
      root,
      decisionsPath,
      [
        '# GREET-002 결정 기록',
        '',
        '- 정책: [GREET-002. 인사말 끝맺음](../greeting-ending.md)',
        '',
        '| 날짜 | 결정 | 결정자 | 근거 |',
        '| ---- | ---- | ------ | ---- |',
        '| 2026-12-05 | 마침표 | 홍길동 | 통일 |',
        '',
        '표 뒤의 추가 문장',
        '',
      ].join('\n'),
    );
    const beforeTrailing = snapshotDir(root);
    const trailingRes = await runCli(root, [
      'policy',
      'decide',
      'GREET-002',
      '--decision',
      '결정 내용',
      '--decider',
      '홍길동',
      '--reason',
      '근거',
    ]);
    expect(trailingRes.code).toBe(ExitCode.violation);
    expect(trailingRes.out).toBe('');
    expect(trailingRes.err).toContain(decisionsPath);
    expect(snapshotDir(root)).toEqual(beforeTrailing);

    rmSync(join(root, decisionsPath));
    const beforeMissing = snapshotDir(root);
    const missingRes = await runCli(root, [
      'policy',
      'decide',
      'GREET-002',
      '--decision',
      '결정 내용',
      '--decider',
      '홍길동',
      '--reason',
      '근거',
    ]);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain(decisionsPath);
    expect(snapshotDir(root)).toEqual(beforeMissing);
  });

  it('rejects when registry.json is missing or malformed without modifying disk', async () => {
    setupSampleProject();
    rmSync(join(root, 'docs/policies/registry.json'));
    const beforeMissing = snapshotDir(root);

    const missingRes = await runCli(root, [
      'policy',
      'decide',
      'GREET-002',
      '--decision',
      '결정 내용',
      '--decider',
      '홍길동',
      '--reason',
      '근거',
    ]);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeMissing);

    writeFile(root, 'docs/policies/registry.json', '{ broken\n');
    const beforeBroken = snapshotDir(root);

    const brokenRes = await runCli(root, [
      'policy',
      'decide',
      'GREET-002',
      '--decision',
      '결정 내용',
      '--decider',
      '홍길동',
      '--reason',
      '근거',
    ]);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeBroken);
  });

  it.each([
    [['policy', 'decide']],
    [['policy', 'decide', 'GREET-002']],
    [['policy', 'decide', 'GREET-002', '--decision', '결정', '--decider', '홍길동']],
    [['policy', 'decide', 'GREET-002', '--decision', '결정', '--reason', '근거']],
    [['policy', 'decide', 'GREET-002', '--decider', '홍길동', '--reason', '근거']],
    [
      [
        'policy',
        'decide',
        'GREET-002',
        'extra',
        '--decision',
        '결정',
        '--decider',
        '홍길동',
        '--reason',
        '근거',
      ],
    ],
    [['policy', 'decide', 'GREET-002', '--decision', '결정', '--decider', '홍길동', '--reason']],
    [
      [
        'policy',
        'decide',
        'GREET-002',
        '--decision',
        '결정',
        '--decider',
        '홍길동',
        '--reason',
        '근거',
        '--question',
      ],
    ],
    [
      [
        'policy',
        'decide',
        'GREET-002',
        '--decision',
        '결정1',
        '--decision',
        '결정2',
        '--decider',
        '홍길동',
        '--reason',
        '근거',
      ],
    ],
    [
      [
        'policy',
        'decide',
        'GREET-002',
        '--decision',
        '결정',
        '--decider',
        '홍길동',
        '--decider',
        '김철수',
        '--reason',
        '근거',
      ],
    ],
    [
      [
        'policy',
        'decide',
        'GREET-002',
        '--decision',
        '결정',
        '--decider',
        '홍길동',
        '--reason',
        '근거1',
        '--reason',
        '근거2',
      ],
    ],
    [
      [
        'policy',
        'decide',
        'GREET-002',
        '--decision',
        '결정',
        '--decider',
        '홍길동',
        '--reason',
        '근거',
        '--question',
        '1',
        '--question',
        '2',
      ],
    ],
    [
      [
        'policy',
        'decide',
        'GREET-002',
        '--decision',
        '결정',
        '--decider',
        '홍길동',
        '--reason',
        '근거',
        '--unknown',
      ],
    ],
    [
      [
        'policy',
        'decide',
        'GREET-002',
        '--decision',
        '결정',
        '--decider',
        '홍길동',
        '--reason',
        '근거',
        '-x',
      ],
    ],
  ])('returns exit 2 with policy decide usage for invalid arguments %j', async (argv) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, argv);
    expect(res).toEqual({ code: ExitCode.internal, out: '', err: DECIDE_USAGE });
    expect(snapshotDir(root)).toEqual(before);
  });
});
