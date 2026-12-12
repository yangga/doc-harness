import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { rulesHash } from '../../src/checks/lifecycle/rules-hash.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { todayDate } from '../../src/commands/input.ts';
import { policyApprove } from '../../src/commands/policy.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const APPROVE_USAGE = 'usage: dh policy approve <KEY>\n';
const CHANGE_ID = '2026-12-05-add-ending';
const DRAFT_NAME = 'greeting-tone';
const DRAFT_TITLE = '인사말 말투';
const BODY_PATH = `docs/draft-policies/greeting/${DRAFT_NAME}.md`;
const QUESTIONS_PATH = `docs/draft-policies/greeting/questions/${DRAFT_NAME}.md`;
const DECISIONS_PATH = `docs/draft-policies/greeting/decisions/${DRAFT_NAME}.md`;
const REGISTRY_PATH = 'docs/policies/registry.json';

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

function runApproveDirect(cwd: string, args: readonly string[], now?: Date): Result {
  const { io, out, err } = makeIo(cwd);
  const code = policyApprove(args, io, now);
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

function validBody(
  key: string,
  title = DRAFT_TITLE,
  rulesBody = '1. 인사말은 정중하게 쓴다.',
): string {
  return [
    `# ${key}. ${title}`,
    '',
    `- 키: ${key}`,
    '- 상태: 초안',
    '- 영역: GREET (인사말)',
    `- 미결 질문: [미결 질문](questions/${DRAFT_NAME}.md)`,
    `- 결정 기록: [결정 기록](decisions/${DRAFT_NAME}.md)`,
    '',
    '## 목적',
    '',
    '인사말 말투를 일관되게 유지한다.',
    '',
    '## 적용 범위',
    '',
    '모든 사용자 대상 인사말 출력에 적용한다.',
    '',
    '## 규칙',
    '',
    rulesBody,
    '',
    '## 근거',
    '',
    '톤이 달라지면 사용자가 혼란을 느낀다.',
    '',
    '## 강제 수단',
    '',
    '코드 리뷰와 인사말 단위 테스트로 확인한다.',
    '',
  ].join('\n');
}

function validQuestions(key: string, body = '없음', title = DRAFT_TITLE): string {
  return [
    `# ${key} 미결 질문`,
    '',
    `- 정책: [${key}. ${title}](../${DRAFT_NAME}.md)`,
    '',
    body,
    '',
  ].join('\n');
}

function validDecisions(
  key: string,
  rows: readonly string[] = [
    '| 2026-12-08 | 정중한 말투를 사용한다 | 김오너 | 서비스 톤을 통일한다 |',
  ],
  title = DRAFT_TITLE,
): string {
  return [
    `# ${key} 결정 기록`,
    '',
    `- 정책: [${key}. ${title}](../${DRAFT_NAME}.md)`,
    '',
    '| 날짜 | 결정 | 결정자 | 근거 |',
    '| ---- | ---- | ------ | ---- |',
    ...rows,
    '',
  ].join('\n');
}

async function createReadyDraft(): Promise<string> {
  const res = await runCli(root, [
    'policy',
    'new',
    'GREET',
    DRAFT_NAME,
    '--title',
    DRAFT_TITLE,
    '--change',
    CHANGE_ID,
  ]);
  expect(res.code).toBe(ExitCode.ok);
  const key = res.out.trim();
  writeFile(root, BODY_PATH, validBody(key));
  writeFile(root, QUESTIONS_PATH, validQuestions(key));
  writeFile(root, DECISIONS_PATH, validDecisions(key));
  return key;
}

beforeEach(() => {
  root = makeTempDir();
  initRepo(root);
});

afterEach(() => {
  removeDir(root);
});

describe('policy approve', () => {
  it('transitions a ready draft policy to 승인, records approval date and rulesHash, preserves change, and passes check --fast', async () => {
    setupSampleProject();
    const key = await createReadyDraft();

    const res = runApproveDirect(root, [key], new Date(2026, 11, 9));
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const updatedBody = readFileSync(join(root, BODY_PATH), 'utf8');
    expect(updatedBody).toContain('- 상태: 승인\n');
    expect(updatedBody).toContain('- 승인일: 2026-12-09\n');
    expect(updatedBody).not.toContain('- 상태: 초안\n');

    const expectedHash = rulesHash(updatedBody);
    const registryText = readFileSync(join(root, REGISTRY_PATH), 'utf8');
    expect(registryText).toContain(
      `{ "key": "${key}", "title": "${DRAFT_TITLE}", "status": "승인", "path": "${BODY_PATH}", "rulesHash": "${expectedHash}", "change": "${CHANGE_ID}" }`,
    );

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('works via CLI from a subdirectory using todayDate()', async () => {
    setupSampleProject();
    const key = await createReadyDraft();

    const res = await runCli(join(root, 'docs/policies'), ['policy', 'approve', key]);
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const updatedBody = readFileSync(join(root, BODY_PATH), 'utf8');
    expect(updatedBody).toContain('- 상태: 승인\n');
    expect(updatedBody).toContain(`- 승인일: ${todayDate()}\n`);

    const expectedHash = rulesHash(updatedBody);
    const registryText = readFileSync(join(root, REGISTRY_PATH), 'utf8');
    expect(registryText).toContain(`"rulesHash": "${expectedHash}"`);
    expect(registryText).toContain(`"change": "${CHANGE_ID}"`);

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it.each([
    ['GREET-999', 'missing'],
    ['GREET-002', '승인'],
    ['GREET-001', '시행'],
    ['GREET-003', 'retired'],
  ])('rejects key %s (%s) without modifying disk', async (key) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'approve', key]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(key);
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([BODY_PATH, QUESTIONS_PATH, DECISIONS_PATH])(
    'rejects when policy file %s is missing without modifying disk',
    async (missingPath) => {
      setupSampleProject();
      const key = await createReadyDraft();
      rmSync(join(root, missingPath));
      const before = snapshotDir(root);

      const res = await runCli(root, ['policy', 'approve', key]);
      expect(res.code).toBe(ExitCode.violation);
      expect(res.out).toBe('');
      expect(res.err).toContain(missingPath);
      expect(snapshotDir(root)).toEqual(before);
    },
  );

  it.each([
    [
      'question table remaining',
      [
        '| 번호 | 질문 | 선택지 | 추천 |',
        '| ---- | ---- | ------ | ---- |',
        '| 1 | 말투를 어떻게 할까? | 해요체, 하십시오체 | 해요체 |',
      ].join('\n'),
    ],
    ['empty body', ''],
    ['broken text', '질문이 정리되지 않았다.'],
  ])('rejects questions file with %s without modifying disk', async (_label, body) => {
    setupSampleProject();
    const key = await createReadyDraft();
    writeFile(root, QUESTIONS_PATH, validQuestions(key, body));
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'approve', key]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(QUESTIONS_PATH);
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    ['0 decision rows', validDecisions('KEY', [])],
    [
      'agent decider rows only',
      validDecisions('KEY', [
        '| 2026-12-08 | 정중한 말투를 사용한다 | Claude | 서비스 톤을 통일한다 |',
        '| 2026-12-08 | 마침표를 붙인다 | GPT-5 | 가독성을 높인다 |',
      ]),
    ],
    [
      'malformed decision rows only (M5)',
      validDecisions('KEY', [
        '| 2026/12/08 | 잘못된 날짜 형식 | 김오너 | 근거 |',
        '| 2026-12-08 |  | 김오너 | 결정이 비었음 |',
        '| 2026-12-08 | 결정만 있음 | 김오너 |  |',
        '| 2026-12-08 | 열 부족 | 김오너 |',
      ]),
    ],
    [
      'non-table decisions body',
      [
        '# KEY 결정 기록',
        '',
        `- 정책: [KEY. ${DRAFT_TITLE}](../${DRAFT_NAME}.md)`,
        '',
        '없음',
        '',
      ].join('\n'),
    ],
  ])('rejects decisions file with %s without modifying disk', async (_label, template) => {
    setupSampleProject();
    const key = await createReadyDraft();
    writeFile(root, DECISIONS_PATH, template.replaceAll('KEY', key));
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'approve', key]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(DECISIONS_PATH);
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    ['body {{', 'body', '1. {{규칙}} 을 채운다.'],
    ['body TODO', 'body', '1. TODO 나중에 정한다.'],
    ['body TBD', 'body', '1. TBD 추후 확정.'],
    ['questions file', 'questions', 'TODO'],
    ['decisions file', 'decisions', 'TBD'],
  ])('rejects placeholder-left in %s without modifying disk', async (_label, target, value) => {
    setupSampleProject();
    const key = await createReadyDraft();
    if (target === 'body') {
      writeFile(root, BODY_PATH, validBody(key, DRAFT_TITLE, value));
    } else if (target === 'questions') {
      writeFile(
        root,
        QUESTIONS_PATH,
        [
          `# ${key} 미결 질문 ${value}`,
          '',
          `- 정책: [${key}. ${DRAFT_TITLE}](../${DRAFT_NAME}.md)`,
          '',
          '없음',
          '',
        ].join('\n'),
      );
    } else {
      writeFile(
        root,
        DECISIONS_PATH,
        validDecisions(key, [`| 2026-12-08 | ${value} 추후 정리 | 김오너 | 근거 |`]),
      );
    }
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'approve', key]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('placeholder-left');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects missing-section without modifying disk', async () => {
    setupSampleProject();
    const key = await createReadyDraft();
    writeFile(
      root,
      BODY_PATH,
      [
        `# ${key}. ${DRAFT_TITLE}`,
        '',
        `- 키: ${key}`,
        '- 상태: 초안',
        '- 영역: GREET (인사말)',
        `- 미결 질문: [미결 질문](questions/${DRAFT_NAME}.md)`,
        `- 결정 기록: [결정 기록](decisions/${DRAFT_NAME}.md)`,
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
        '1. 규칙 내용.',
        '',
        '## 근거',
        '',
        '근거 내용.',
        '',
      ].join('\n'),
    );
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'approve', key]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('missing-section');
    expect(res.err).toContain('강제 수단');
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    ['blank section', ''],
    ['comment-only section', '<!-- 내용 작성 예정 -->'],
  ])('rejects empty-section (%s) without modifying disk', async (_label, rulesContent) => {
    setupSampleProject();
    const key = await createReadyDraft();
    writeFile(root, BODY_PATH, validBody(key, DRAFT_TITLE, rulesContent));
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'approve', key]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('empty-section');
    expect(res.err).toContain('규칙');
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    [
      'out-of-order sections',
      [
        '## 목적',
        '목적 내용.',
        '## 규칙',
        '1. 규칙 내용.',
        '## 적용 범위',
        '적용 범위 내용.',
        '## 근거',
        '근거 내용.',
        '## 강제 수단',
        '강제 수단 내용.',
      ],
    ],
    [
      'duplicate required section',
      [
        '## 목적',
        '목적 내용.',
        '## 적용 범위',
        '적용 범위 내용.',
        '## 규칙',
        '1. 첫 규칙.',
        '## 규칙',
        '2. 중복 규칙.',
        '## 근거',
        '근거 내용.',
        '## 강제 수단',
        '강제 수단 내용.',
      ],
    ],
    [
      'non-required ## section',
      [
        '## 목적',
        '목적 내용.',
        '## 적용 범위',
        '적용 범위 내용.',
        '## 규칙',
        '1. 규칙 내용.',
        '## 부록',
        '추가 내용.',
        '## 근거',
        '근거 내용.',
        '## 강제 수단',
        '강제 수단 내용.',
      ],
    ],
  ])('rejects section-order (%s) without modifying disk', async (_label, sectionLines) => {
    setupSampleProject();
    const key = await createReadyDraft();
    writeFile(
      root,
      BODY_PATH,
      [
        `# ${key}. ${DRAFT_TITLE}`,
        '',
        `- 키: ${key}`,
        '- 상태: 초안',
        '- 영역: GREET (인사말)',
        `- 미결 질문: [미결 질문](questions/${DRAFT_NAME}.md)`,
        `- 결정 기록: [결정 기록](decisions/${DRAFT_NAME}.md)`,
        '',
        ...sectionLines,
        '',
      ].join('\n'),
    );
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'approve', key]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('section-order');
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    ['raw HTML <script>', '1. 경고 태그 <script>alert(1)</script> 를 쓰지 않는다.'],
    ['mid-line comment', '1. 정중한 말투를 쓴다 <!-- 메모 -->.'],
    ['indented ATX heading', '  ### 들여 쓴 제목'],
    ['setext underline', '규칙 요약\n---'],
    ['fence after list marker', '- ```txt\n  예시\n  ```'],
  ])('rejects policy-body-ambiguous (%s) without modifying disk', async (_label, rulesContent) => {
    setupSampleProject();
    const key = await createReadyDraft();
    writeFile(root, BODY_PATH, validBody(key, DRAFT_TITLE, rulesContent));
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'approve', key]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('policy-body-ambiguous');
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    ['## 미결 질문 heading', '1. 규칙 내용.\n\n## 미결 질문\n\n없음'],
    ['## 결정 기록 heading', '1. 규칙 내용.\n\n## 결정 기록\n\n없음'],
    [
      'separated decision table',
      '1. 규칙 내용.\n\n| 날짜 | 결정 | 결정자 | 근거 |\n| --- | --- | --- | --- |',
    ],
  ])('rejects separated-section (%s) without modifying disk', async (_label, rulesContent) => {
    setupSampleProject();
    const key = await createReadyDraft();
    writeFile(root, BODY_PATH, validBody(key, DRAFT_TITLE, rulesContent));
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'approve', key]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('separated-section');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('outputs all blocking violations across body, questions, and decisions at once without modifying disk', async () => {
    setupSampleProject();
    const key = await createReadyDraft();
    writeFile(
      root,
      BODY_PATH,
      [
        `# ${key}. ${DRAFT_TITLE}`,
        '',
        `- 키: ${key}`,
        '- 상태: 초안',
        '- 영역: GREET (인사말)',
        `- 미결 질문: [미결 질문](questions/${DRAFT_NAME}.md)`,
        `- 결정 기록: [결정 기록](decisions/${DRAFT_NAME}.md)`,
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
        '1. <script>bad</script> 규칙.',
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
    writeFile(
      root,
      QUESTIONS_PATH,
      [
        `# ${key} 미결 질문 TBD`,
        '',
        `- 정책: [${key}. ${DRAFT_TITLE}](../${DRAFT_NAME}.md)`,
        '',
        '없음',
        '',
      ].join('\n'),
    );
    writeFile(
      root,
      DECISIONS_PATH,
      validDecisions(key, ['| 2026-12-08 | {{결정}} 기록 | 김오너 | 근거 |']),
    );
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'approve', key]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(`${BODY_PATH}:`);
    expect(res.err).toContain(`${QUESTIONS_PATH}:1 placeholder-left`);
    expect(res.err).toContain(`${DECISIONS_PATH}:7 placeholder-left`);
    expect(res.err).toContain('empty-section');
    expect(res.err).toContain('missing-section');
    expect(res.err).toContain('section-order');
    expect(res.err).toContain('policy-body-ambiguous');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when registry.json is missing or malformed without modifying disk', async () => {
    setupSampleProject();
    const key = await createReadyDraft();
    rmSync(join(root, REGISTRY_PATH));
    const beforeMissing = snapshotDir(root);

    const missingRes = await runCli(root, ['policy', 'approve', key]);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeMissing);

    writeFile(root, REGISTRY_PATH, '{ broken\n');
    const beforeBroken = snapshotDir(root);

    const brokenRes = await runCli(root, ['policy', 'approve', key]);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeBroken);
  });

  it.each([
    [['policy', 'approve']],
    [['policy', 'approve', 'GREET-004', 'extra']],
    [['policy', 'approve', 'GREET-004', '--unknown']],
    [['policy', 'approve', '--unknown', 'GREET-004']],
    [['policy', 'approve', '-x', 'GREET-004']],
  ])('returns exit 2 with approve usage for invalid arguments %j', async (argv) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, argv);
    expect(res).toEqual({ code: ExitCode.internal, out: '', err: APPROVE_USAGE });
    expect(snapshotDir(root)).toEqual(before);
  });
});
