import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { rulesHash } from '../../src/checks/lifecycle/rules-hash.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { todayDate } from '../../src/commands/input.ts';
import { policyAmend } from '../../src/commands/policy.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const AMEND_USAGE = 'usage: dh policy amend <KEY> --decider <name> --reason <text>\n';
const REGISTRY_PATH = 'docs/policies/registry.json';
const ACTIVE_KEY = 'GREET-001';
const ACTIVE_BODY_PATH = 'docs/policies/greeting/greeting-format.md';
const ACTIVE_QUESTIONS_PATH = 'docs/policies/greeting/questions/greeting-format.md';
const ACTIVE_DECISIONS_PATH = 'docs/policies/greeting/decisions/greeting-format.md';
const APPROVED_KEY = 'GREET-002';
const APPROVED_BODY_PATH = 'docs/draft-policies/greeting/greeting-ending.md';
const APPROVED_QUESTIONS_PATH = 'docs/draft-policies/greeting/questions/greeting-ending.md';
const APPROVED_DECISIONS_PATH = 'docs/draft-policies/greeting/decisions/greeting-ending.md';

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

function runAmendDirect(cwd: string, args: readonly string[], now?: Date): Result {
  const { io, out, err } = makeIo(cwd);
  const code = policyAmend(args, io, now);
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

function approvedBody(rulesContent: string): string {
  return [
    '# GREET-002. 인사말 끝맺음',
    '',
    '- 키: GREET-002',
    '- 상태: 승인',
    '- 영역: GREET (인사말)',
    '- 미결 질문: [미결 질문](questions/greeting-ending.md)',
    '- 결정 기록: [결정 기록](decisions/greeting-ending.md)',
    '- 승인일: 2026-12-05',
    '',
    '## 목적',
    '',
    '인사말이 문장으로 끝나도록 맺음 형식을 정한다.',
    '',
    '## 적용 범위',
    '',
    '- 대상: 인사말을 만드는 함수',
    '- 제외: 없음',
    '',
    '## 규칙',
    '',
    rulesContent,
    '',
    '## 근거',
    '',
    '마침표가 있는 문장이 읽기 쉽다고 사람이 정했다.',
    '',
    '## 강제 수단',
    '',
    '| 규칙 | 수단                      |',
    '| ---- | ------------------------- |',
    '| 1    | 단위 테스트(`pnpm test`)  |',
    '',
  ].join('\n');
}

function activeBody(rulesContent: string): string {
  return [
    '# GREET-001. 인사말 형식',
    '',
    '- 키: GREET-001',
    '- 상태: 시행',
    '- 영역: GREET (인사말)',
    '- 미결 질문: [미결 질문](questions/greeting-format.md)',
    '- 결정 기록: [결정 기록](decisions/greeting-format.md)',
    '- 승인일: 2026-11-20',
    '- 시행일: 2026-11-25',
    '',
    '## 목적',
    '',
    '사용자에게 돌려주는 인사말의 형식을 하나로 맞춘다.',
    '',
    '## 적용 범위',
    '',
    '- 대상: 이름을 받아 인사말을 만드는 함수',
    '- 제외: 없음',
    '',
    '## 규칙',
    '',
    rulesContent,
    '',
    '## 근거',
    '',
    '제품 전체에서 같은 말투를 쓰기 위해 사람이 정했다.',
    '',
    '## 강제 수단',
    '',
    '| 규칙 | 수단                      |',
    '| ---- | ------------------------- |',
    '| 1    | 단위 테스트(`pnpm test`)  |',
    '',
  ].join('\n');
}

function editApprovedRules(rulesContent = '1. 인사말은 항상 마침표로 끝난다.'): string {
  const next = approvedBody(rulesContent);
  writeFile(root, APPROVED_BODY_PATH, next);
  return next;
}

function editActiveRules(
  rulesContent = '1. 인사말은 반드시 `안녕하세요, <이름>님.` 형식을 따른다.',
): string {
  const next = activeBody(rulesContent);
  writeFile(root, ACTIVE_BODY_PATH, next);
  return next;
}

beforeEach(() => {
  root = makeTempDir();
  initRepo(root);
});

afterEach(() => {
  removeDir(root);
});

describe('policy amend', () => {
  it('amends an approved policy after rules edit, appends a decision row, updates rulesHash, and clears policy-body-changed', async () => {
    setupSampleProject();
    const updatedBody = editApprovedRules();
    const beforeQuestions = readFileSync(join(root, APPROVED_QUESTIONS_PATH), 'utf8');

    const checkBefore = await runCli(root, ['check', '--fast']);
    expect(checkBefore.code).toBe(ExitCode.violation);
    expect(checkBefore.out).toBe('');
    expect(checkBefore.err).toContain('policy-body-changed');
    expect(checkBefore.err).toContain(APPROVED_BODY_PATH);

    const res = runAmendDirect(
      root,
      [APPROVED_KEY, '--decider', '홍길동', '--reason', '표현을 더 명확하게 다듬음'],
      new Date(2026, 11, 9),
    );
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const decisions = readFileSync(join(root, APPROVED_DECISIONS_PATH), 'utf8');
    expect(decisions).toContain(
      '| 2026-12-05 | 마침표로 끝낸다     | 홍길동 | 문장 형식을 통일한다.    |',
    );
    expect(decisions).toContain(
      '| 2026-12-09 | 규칙 절 손질 | 홍길동 | 표현을 더 명확하게 다듬음 |\n',
    );

    const expectedHash = rulesHash(updatedBody);
    const registryText = readFileSync(join(root, REGISTRY_PATH), 'utf8');
    expect(registryText).toContain(
      `{ "key": "${APPROVED_KEY}", "title": "인사말 끝맺음", "status": "승인", "path": "${APPROVED_BODY_PATH}", "rulesHash": "${expectedHash}", "change": "2026-12-05-add-ending" }`,
    );
    expect(readFileSync(join(root, APPROVED_BODY_PATH), 'utf8')).toBe(updatedBody);
    expect(readFileSync(join(root, APPROVED_QUESTIONS_PATH), 'utf8')).toBe(beforeQuestions);

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('amends an active (시행) policy via CLI from a subdirectory using todayDate() and passes check --fast', async () => {
    setupSampleProject();
    const updatedBody = editActiveRules();
    const beforeQuestions = readFileSync(join(root, ACTIVE_QUESTIONS_PATH), 'utf8');

    const checkBefore = await runCli(root, ['check', '--fast']);
    expect(checkBefore.code).toBe(ExitCode.violation);
    expect(checkBefore.out).toBe('');
    expect(checkBefore.err).toContain('policy-body-changed');
    expect(checkBefore.err).toContain(ACTIVE_BODY_PATH);

    const res = await runCli(join(root, 'docs/policies'), [
      'policy',
      'amend',
      ACTIVE_KEY,
      '--decider',
      '김오너',
      '--reason',
      '오타를 바로잡고 문장을 다듬음',
    ]);
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const today = todayDate();
    const decisions = readFileSync(join(root, ACTIVE_DECISIONS_PATH), 'utf8');
    expect(decisions).toContain(
      `| ${today} | 규칙 절 손질 | 김오너 | 오타를 바로잡고 문장을 다듬음 |\n`,
    );

    const expectedHash = rulesHash(updatedBody);
    const registryText = readFileSync(join(root, REGISTRY_PATH), 'utf8');
    expect(registryText).toContain(
      `{ "key": "${ACTIVE_KEY}", "title": "인사말 형식", "status": "시행", "path": "${ACTIVE_BODY_PATH}", "rulesHash": "${expectedHash}" }`,
    );
    expect(readFileSync(join(root, ACTIVE_BODY_PATH), 'utf8')).toBe(updatedBody);
    expect(readFileSync(join(root, ACTIVE_QUESTIONS_PATH), 'utf8')).toBe(beforeQuestions);

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it.each([
    ['GREET-999', 'missing'],
    ['GREET-003', 'retired'],
  ])('rejects %s (%s) key without modifying disk', async (key) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'amend',
      key,
      '--decider',
      '홍길동',
      '--reason',
      '문구 손질',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(key);
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects a draft (초안) policy without modifying disk', async () => {
    setupSampleProject();
    const created = await runCli(root, [
      'policy',
      'new',
      'GREET',
      'greeting-tone',
      '--title',
      '인사말 말투',
      '--change',
      '2026-12-05-add-ending',
    ]);
    expect(created.code).toBe(ExitCode.ok);
    const draftKey = created.out.trim();
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'amend',
      draftKey,
      '--decider',
      '홍길동',
      '--reason',
      '문구 손질',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(draftKey);
    expect(res.err).toContain('초안');
    expect(snapshotDir(root)).toEqual(before);
  });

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
    editApprovedRules();
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'amend',
      APPROVED_KEY,
      '--decider',
      decider,
      '--reason',
      '문구 손질',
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
    'rejects invalid table cell %j for --decider and --reason without modifying disk',
    async (badValue) => {
      setupSampleProject();
      editApprovedRules();
      const before = snapshotDir(root);

      for (const flag of ['--decider', '--reason'] as const) {
        const res = await runCli(root, [
          'policy',
          'amend',
          APPROVED_KEY,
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

  it.each([APPROVED_BODY_PATH, APPROVED_DECISIONS_PATH])(
    'rejects when %s is missing without modifying disk',
    async (missingPath) => {
      setupSampleProject();
      editApprovedRules();
      rmSync(join(root, missingPath));
      const before = snapshotDir(root);

      const res = await runCli(root, [
        'policy',
        'amend',
        APPROVED_KEY,
        '--decider',
        '홍길동',
        '--reason',
        '문구 손질',
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain(missingPath);
      expect(snapshotDir(root)).toEqual(before);
    },
  );

  it.each([
    [
      'non-table body',
      [
        '# GREET-002 결정 기록',
        '',
        '- 정책: [GREET-002. 인사말 끝맺음](../greeting-ending.md)',
        '',
        '없음',
        '',
      ].join('\n'),
    ],
    [
      'wrong header columns',
      [
        '# GREET-002 결정 기록',
        '',
        '- 정책: [GREET-002. 인사말 끝맺음](../greeting-ending.md)',
        '',
        '| 날짜 | 잘못된열 | 결정자 | 근거 |',
        '| ---- | -------- | ------ | ---- |',
        '| 2026-12-05 | 마침표 | 홍길동 | 통일 |',
        '',
      ].join('\n'),
    ],
    [
      'trailing prose after table',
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
    ],
  ])('rejects malformed decisions file (%s) without modifying disk', async (_label, content) => {
    setupSampleProject();
    editApprovedRules();
    writeFile(root, APPROVED_DECISIONS_PATH, content);
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'amend',
      APPROVED_KEY,
      '--decider',
      '홍길동',
      '--reason',
      '문구 손질',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(APPROVED_DECISIONS_PATH);
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    ['no change at all', undefined],
    [
      'full-line comment added inside rules section',
      '<!-- 편집 메모 -->\n1. 인사말은 마침표로 끝난다.',
    ],
    [
      'only trailing spaces and blank lines changed in rules section',
      '\n1. 인사말은 마침표로 끝난다.   \n\n',
    ],
  ])(
    'rejects when rulesHash is unchanged (%s) without modifying disk',
    async (_label, rulesContent) => {
      setupSampleProject();
      if (rulesContent !== undefined) editApprovedRules(rulesContent);
      const before = snapshotDir(root);

      const res = await runCli(root, [
        'policy',
        'amend',
        APPROVED_KEY,
        '--decider',
        '홍길동',
        '--reason',
        '문구 손질',
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain(APPROVED_KEY);
      expect(snapshotDir(root)).toEqual(before);
    },
  );

  it.each([
    ['raw HTML <script>', '1. 경고 태그 <script>alert(1)</script> 를 쓰지 않는다.'],
    ['mid-line comment', '1. 인사말은 항상 마침표로 끝난다 <!-- 메모 -->.'],
    ['setext underline', '인사말 맺음 규칙\n---'],
    ['indented fence', '  ```txt\n  예시\n```'],
    ['fence after list marker', '- ```txt\n  예시\n  ```'],
    ['indented ATX heading', '1. 인사말은 항상 마침표로 끝난다.\n  ### 들여 쓴 제목'],
  ])(
    'rejects R4-M2 policy-body-ambiguous (%s) without modifying disk',
    async (_label, rulesContent) => {
      setupSampleProject();
      editApprovedRules(rulesContent);
      const before = snapshotDir(root);

      const res = await runCli(root, [
        'policy',
        'amend',
        APPROVED_KEY,
        '--decider',
        '홍길동',
        '--reason',
        '문구 손질',
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain('policy-body-ambiguous');
      expect(snapshotDir(root)).toEqual(before);
    },
  );

  it.each([
    [
      'out-of-order sections',
      [
        '## 목적',
        '목적 설명.',
        '## 규칙',
        '1. 인사말은 항상 마침표로 끝난다.',
        '## 적용 범위',
        '적용 범위 설명.',
        '## 근거',
        '근거 설명.',
        '## 강제 수단',
        '단위 테스트로 확인한다.',
      ],
    ],
    [
      'duplicate ## 규칙 section',
      [
        '## 목적',
        '목적 설명.',
        '## 적용 범위',
        '적용 범위 설명.',
        '## 규칙',
        '1. 인사말은 항상 마침표로 끝난다.',
        '## 규칙',
        '2. 중복 규칙.',
        '## 근거',
        '근거 설명.',
        '## 강제 수단',
        '단위 테스트로 확인한다.',
      ],
    ],
    [
      'non-required ## section',
      [
        '## 목적',
        '목적 설명.',
        '## 적용 범위',
        '적용 범위 설명.',
        '## 규칙',
        '1. 인사말은 항상 마침표로 끝난다.',
        '## 부록',
        '부가 설명.',
        '## 근거',
        '근거 설명.',
        '## 강제 수단',
        '단위 테스트로 확인한다.',
      ],
    ],
  ])('rejects R4-M2 section-order (%s) without modifying disk', async (_label, sectionLines) => {
    setupSampleProject();
    writeFile(
      root,
      APPROVED_BODY_PATH,
      [
        '# GREET-002. 인사말 끝맺음',
        '',
        '- 키: GREET-002',
        '- 상태: 승인',
        '- 영역: GREET (인사말)',
        '- 미결 질문: [미결 질문](questions/greeting-ending.md)',
        '- 결정 기록: [결정 기록](decisions/greeting-ending.md)',
        '- 승인일: 2026-12-05',
        '',
        ...sectionLines,
        '',
      ].join('\n'),
    );
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'amend',
      APPROVED_KEY,
      '--decider',
      '홍길동',
      '--reason',
      '문구 손질',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('section-order');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects R4-M2 missing-section without modifying disk', async () => {
    setupSampleProject();
    writeFile(
      root,
      APPROVED_BODY_PATH,
      [
        '# GREET-002. 인사말 끝맺음',
        '',
        '- 키: GREET-002',
        '- 상태: 승인',
        '- 영역: GREET (인사말)',
        '- 미결 질문: [미결 질문](questions/greeting-ending.md)',
        '- 결정 기록: [결정 기록](decisions/greeting-ending.md)',
        '- 승인일: 2026-12-05',
        '',
        '## 목적',
        '',
        '목적 설명.',
        '',
        '## 적용 범위',
        '',
        '적용 범위 설명.',
        '',
        '## 규칙',
        '',
        '1. 인사말은 항상 마침표로 끝난다.',
        '',
        '## 근거',
        '',
        '근거 설명.',
        '',
      ].join('\n'),
    );
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'amend',
      APPROVED_KEY,
      '--decider',
      '홍길동',
      '--reason',
      '문구 손질',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('missing-section');
    expect(res.err).toContain('강제 수단');
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    ['blank section', ''],
    ['comment-only section', '<!-- 내용 비움 -->'],
  ])('rejects R4-M2 empty-section (%s) without modifying disk', async (_label, rulesContent) => {
    setupSampleProject();
    editApprovedRules(rulesContent);
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'amend',
      APPROVED_KEY,
      '--decider',
      '홍길동',
      '--reason',
      '문구 손질',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('empty-section');
    expect(res.err).toContain('규칙');
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    ['{{', '1. 인사말은 {{구두점}} 으로 끝난다.'],
    ['TODO', '1. 인사말은 TODO 마침표로 끝난다.'],
    ['TBD', '1. 인사말은 TBD 마침표로 끝난다.'],
  ])('rejects R4-M2 placeholder-left (%s) without modifying disk', async (_label, rulesContent) => {
    setupSampleProject();
    editApprovedRules(rulesContent);
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'amend',
      APPROVED_KEY,
      '--decider',
      '홍길동',
      '--reason',
      '문구 손질',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('placeholder-left');
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    ['## 미결 질문 heading', '1. 인사말은 항상 마침표로 끝난다.\n\n## 미결 질문\n\n없음'],
    ['### 결정 기록 heading', '1. 인사말은 항상 마침표로 끝난다.\n\n### 결정 기록\n\n없음'],
    [
      'questions table header',
      '1. 인사말은 항상 마침표로 끝난다.\n\n| 번호 | 질문 | 선택지 | 추천 |\n| ---- | ---- | ------ | ---- |',
    ],
    [
      'decisions table header',
      '1. 인사말은 항상 마침표로 끝난다.\n\n| 날짜 | 결정 | 결정자 | 근거 |\n| ---- | ---- | ------ | ---- |',
    ],
  ])(
    'rejects R4-M2 separated-section (%s) without modifying disk',
    async (_label, rulesContent) => {
      setupSampleProject();
      editApprovedRules(rulesContent);
      const before = snapshotDir(root);

      const res = await runCli(root, [
        'policy',
        'amend',
        APPROVED_KEY,
        '--decider',
        '홍길동',
        '--reason',
        '문구 손질',
      ]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain('separated-section');
      expect(snapshotDir(root)).toEqual(before);
    },
  );

  it('outputs all R4-M2 blocking violations at once without modifying disk', async () => {
    setupSampleProject();
    writeFile(
      root,
      ACTIVE_BODY_PATH,
      [
        '# GREET-001. 인사말 형식',
        '',
        '- 키: GREET-001',
        '- 상태: 시행',
        '- 영역: GREET (인사말)',
        '- 미결 질문: [미결 질문](questions/greeting-format.md)',
        '- 결정 기록: [결정 기록](decisions/greeting-format.md)',
        '- 승인일: 2026-11-20',
        '- 시행일: 2026-11-25',
        '',
        '## 목적',
        '',
        '<!-- 빈 절 -->',
        '',
        '## 적용 범위',
        '',
        '범위 TODO 설명.',
        '',
        '## 규칙',
        '',
        '1. <script>bad</script> 인사말 규칙.',
        '',
        '### 결정 기록',
        '',
        '본문에 넣은 결정 기록.',
        '',
        '## 비필수 절',
        '',
        '추가 내용.',
        '',
        '## 근거',
        '',
        '근거 내용.',
        '',
      ].join('\n'),
    );
    const before = snapshotDir(root);

    const res = await runCli(root, [
      'policy',
      'amend',
      ACTIVE_KEY,
      '--decider',
      '김오너',
      '--reason',
      '문구 손질',
    ]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(`${ACTIVE_BODY_PATH}:`);
    expect(res.err).toContain('empty-section');
    expect(res.err).toContain('placeholder-left');
    expect(res.err).toContain('policy-body-ambiguous');
    expect(res.err).toContain('separated-section');
    expect(res.err).toContain('section-order');
    expect(res.err).toContain('missing-section');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when registry.json is missing or malformed without modifying disk', async () => {
    setupSampleProject();
    editApprovedRules();
    rmSync(join(root, REGISTRY_PATH));
    const beforeMissing = snapshotDir(root);

    const missingRes = await runCli(root, [
      'policy',
      'amend',
      APPROVED_KEY,
      '--decider',
      '홍길동',
      '--reason',
      '문구 손질',
    ]);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeMissing);

    writeFile(root, REGISTRY_PATH, '{ broken\n');
    const beforeBroken = snapshotDir(root);

    const brokenRes = await runCli(root, [
      'policy',
      'amend',
      APPROVED_KEY,
      '--decider',
      '홍길동',
      '--reason',
      '문구 손질',
    ]);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeBroken);
  });

  it.each([
    [['policy', 'amend']],
    [['policy', 'amend', APPROVED_KEY]],
    [['policy', 'amend', APPROVED_KEY, '--decider', '홍길동']],
    [['policy', 'amend', APPROVED_KEY, '--reason', '근거']],
    [['policy', 'amend', APPROVED_KEY, 'extra', '--decider', '홍길동', '--reason', '근거']],
    [['policy', 'amend', APPROVED_KEY, '--decider', '홍길동', '--reason']],
    [['policy', 'amend', APPROVED_KEY, '--decider']],
    [
      [
        'policy',
        'amend',
        APPROVED_KEY,
        '--decider',
        '홍길동',
        '--decider',
        '김오너',
        '--reason',
        '근거',
      ],
    ],
    [
      [
        'policy',
        'amend',
        APPROVED_KEY,
        '--decider',
        '홍길동',
        '--reason',
        '근거1',
        '--reason',
        '근거2',
      ],
    ],
    [['policy', 'amend', APPROVED_KEY, '--decider', '홍길동', '--reason', '근거', '--unknown']],
    [['policy', 'amend', APPROVED_KEY, '--decider', '홍길동', '--reason', '근거', '-x']],
  ])('returns exit 2 with amend usage for invalid arguments %j', async (argv) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, argv);
    expect(res).toEqual({ code: ExitCode.internal, out: '', err: AMEND_USAGE });
    expect(snapshotDir(root)).toEqual(before);
  });
});
