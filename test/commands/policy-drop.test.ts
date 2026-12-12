import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { policyDrop } from '../../src/commands/policy.ts';
import {
  serializeChangeJson,
  serializeRegistry,
  type PolicyData,
  type RetiredData,
} from '../../src/commands/serialize.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const DROP_USAGE = 'usage: dh policy drop <KEY> --reason <text>\n';
const CHANGE_ID = '2026-12-05-add-ending';
const CHANGE_DIR = `docs/changes/${CHANGE_ID}`;
const CHANGE_JSON_PATH = `${CHANGE_DIR}/change.json`;
const CHANGE_DECISIONS_PATH = `${CHANGE_DIR}/decisions.md`;
const APPROVED_KEY = 'GREET-002';
const APPROVED_BODY_PATH = 'docs/draft-policies/greeting/greeting-ending.md';
const APPROVED_QUESTIONS_PATH = 'docs/draft-policies/greeting/questions/greeting-ending.md';
const APPROVED_DECISIONS_PATH = 'docs/draft-policies/greeting/decisions/greeting-ending.md';
const REGISTRY_PATH = 'docs/policies/registry.json';
const CONFIG_PATH = 'tooling/doc-harness/config.json';
const FIXED_NOW = new Date(2026, 11, 9, 12, 0, 0);
const FIXED_TODAY = '2026-12-09';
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

function runDropDirect(cwd: string, args: readonly string[], now: Date = FIXED_NOW): Result {
  const { io, out, err } = makeIo(cwd);
  const code = policyDrop(args, io, now);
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
    decisions?: string;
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
  writeFile(root, `${dir}/decisions.md`, options?.decisions ?? '없음\n');
}

function writeTestRegistry(
  policies: readonly PolicyData[],
  retired: readonly RetiredData[] = [],
): void {
  writeFile(
    root,
    REGISTRY_PATH,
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

describe('policy drop', () => {
  it('drops a 초안 policy, removes its 3 files, updates registry/change.json/decisions.md from 없음, and passes check --fast', async () => {
    setupSampleProject();
    const newRes = await runCli(root, [
      'policy',
      'new',
      'GREET',
      'greeting-tone',
      '--title',
      '인사말 말투',
      '--change',
      CHANGE_ID,
    ]);
    expect(newRes.code).toBe(ExitCode.ok);
    const draftKey = newRes.out.trim();
    expect(draftKey).toBe('GREET-004');

    const draftBody = 'docs/draft-policies/greeting/greeting-tone.md';
    const draftQuestions = 'docs/draft-policies/greeting/questions/greeting-tone.md';
    const draftDecisions = 'docs/draft-policies/greeting/decisions/greeting-tone.md';

    const dropRes = runDropDirect(root, [draftKey, '--reason', '범위 축소로 구현하지 않음']);
    expect(dropRes).toEqual({ code: ExitCode.ok, out: '', err: '' });

    expect(existsSync(join(root, draftBody))).toBe(false);
    expect(existsSync(join(root, draftQuestions))).toBe(false);
    expect(existsSync(join(root, draftDecisions))).toBe(false);

    const registryText = readFileSync(join(root, REGISTRY_PATH), 'utf8');
    expect(registryText).not.toContain(`"key": "${draftKey}", "title": "인사말 말투", "status":`);
    expect(registryText).toContain(
      `{ "key": "${draftKey}", "title": "인사말 말투", "was": "초안", "date": "${FIXED_TODAY}", "change": "${CHANGE_ID}", "supersededBy": null }`,
    );

    expect(readFileSync(join(root, CHANGE_JSON_PATH), 'utf8')).toBe(
      [
        '{',
        `  "id": "${CHANGE_ID}",`,
        '  "title": "인사말 끝맺음 추가",',
        '  "createdAt": "2026-12-05",',
        '  "retires": [],',
        `  "dropped": ["${draftKey}"],`,
        '  "result": null',
        '}',
        '',
      ].join('\n'),
    );

    const decisionsText = readFileSync(join(root, CHANGE_DECISIONS_PATH), 'utf8');
    expect(decisionsText).not.toContain('\n없음\n');
    expect(decisionsText).toContain('| 날짜 | 결정 | 결정자 | 근거 |\n');
    expect(decisionsText).toContain('| ---- | ---- | ------ | ---- |\n');
    expect(decisionsText).toContain(
      `| ${FIXED_TODAY} | ${draftKey} 포기 | 사용자 | 범위 축소로 구현하지 않음 |\n`,
    );

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('drops an 승인 policy, appends to an existing decisions.md table, works from a subdirectory, and passes check --fast', async () => {
    setupSampleProject();
    writeFile(
      root,
      CHANGE_DECISIONS_PATH,
      [
        '| 날짜       | 결정          | 결정자 | 근거         |',
        '| ---------- | ------------- | ------ | ------------ |',
        '| 2026-12-05 | 초기 방향 합의 | 홍길동 | 요구사항 반영 |',
        '',
      ].join('\n'),
    );

    const dropRes = runDropDirect(join(root, 'docs/policies'), [
      '--reason',
      '기존 정책으로 충분함',
      APPROVED_KEY,
    ]);
    expect(dropRes).toEqual({ code: ExitCode.ok, out: '', err: '' });

    expect(existsSync(join(root, APPROVED_BODY_PATH))).toBe(false);
    expect(existsSync(join(root, APPROVED_QUESTIONS_PATH))).toBe(false);
    expect(existsSync(join(root, APPROVED_DECISIONS_PATH))).toBe(false);

    const registryText = readFileSync(join(root, REGISTRY_PATH), 'utf8');
    expect(registryText).not.toContain(
      `"key": "${APPROVED_KEY}", "title": "인사말 끝맺음", "status":`,
    );
    expect(registryText).toContain(
      `{ "key": "${APPROVED_KEY}", "title": "인사말 끝맺음", "was": "승인", "date": "${FIXED_TODAY}", "change": "${CHANGE_ID}", "supersededBy": null }`,
    );

    expect(readFileSync(join(root, CHANGE_JSON_PATH), 'utf8')).toContain(
      `"dropped": ["${APPROVED_KEY}"]`,
    );

    expect(readFileSync(join(root, CHANGE_DECISIONS_PATH), 'utf8')).toBe(
      [
        '| 날짜       | 결정          | 결정자 | 근거         |',
        '| ---------- | ------------- | ------ | ------------ |',
        '| 2026-12-05 | 초기 방향 합의 | 홍길동 | 요구사항 반영 |',
        `| ${FIXED_TODAY} | ${APPROVED_KEY} 포기 | 사용자 | 기존 정책으로 충분함 |`,
        '',
      ].join('\n'),
    );

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('triggers retired-missing on check --fast if the dropped key is manually removed from registry.retired', async () => {
    setupSampleProject();
    const newRes = await runCli(root, [
      'policy',
      'new',
      'GREET',
      'greeting-limit',
      '--title',
      '인사말 제한',
      '--change',
      CHANGE_ID,
    ]);
    expect(newRes.code).toBe(ExitCode.ok);
    const draftKey = newRes.out.trim();

    const dropRes = await runCli(root, ['policy', 'drop', draftKey, '--reason', '중복 규칙']);
    expect(dropRes).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const registryText = readFileSync(join(root, REGISTRY_PATH), 'utf8');
    const withoutDroppedRetired = registryText
      .split('\n')
      .filter((line) => !line.includes(`"key": "${draftKey}"`))
      .join('\n')
      .replace(/,\n(\s*)\]/g, '\n$1]');
    writeFile(root, REGISTRY_PATH, withoutDroppedRetired);

    const checkRes = await runCli(root, ['check', '--fast']);
    expect(checkRes.code).toBe(ExitCode.violation);
    expect(checkRes.out).toBe('');
    expect(checkRes.err).toContain('retired-missing');
    expect(checkRes.err).toContain(draftKey);
  });

  it('allows drop when policy:KEY appears only in Markdown code spans, fenced code blocks, or the dropped policy files themselves', async () => {
    setupSampleProject();
    writeFile(
      root,
      `${CHANGE_DIR}/proposal.md`,
      [
        '# 인사말 끝맺음 추가',
        '',
        '## 배경',
        '',
        `예시 코드 스팬 \`policy:${APPROVED_KEY}\` 는 참조가 아니다.`,
        '',
        '```ts',
        `// policy:${APPROVED_KEY}`,
        '```',
        '',
        '## 변경 내용',
        '',
        '없음',
        '',
        '## 범위 밖',
        '',
        '없음',
        '',
      ].join('\n'),
    );
    const body = readFileSync(join(root, APPROVED_BODY_PATH), 'utf8');
    writeFile(root, APPROVED_BODY_PATH, `${body}\n자기 참조 policy:${APPROVED_KEY}\n`);

    const dropRes = runDropDirect(root, [APPROVED_KEY, '--reason', '코드 예시는 무시']);
    expect(dropRes).toEqual({ code: ExitCode.ok, out: '', err: '' });

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('ignores unrelated broken open changes when checking R-L11 supersededBy', () => {
    setupSampleProject();
    writeFile(root, 'docs/changes/2026-12-09-broken/change.json', '{ invalid\n');

    const dropRes = runDropDirect(root, [APPROVED_KEY, '--reason', '깨진 다른 변경 무시']);
    expect(dropRes).toEqual({ code: ExitCode.ok, out: '', err: '' });
  });

  it.each([
    ['GREET-999', 'missing'],
    ['GREET-001', '시행'],
    ['GREET-003', 'retired'],
  ])('rejects key %s (%s) without modifying disk', async (key) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'drop', key, '--reason', '포기 사유']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(key);
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    ['', 'empty'],
    ['   ', 'whitespace only'],
    [' 앞 공백', 'leading space'],
    ['뒤 공백 ', 'trailing space'],
    ['줄바꿈\n포함', 'newline control char'],
    ['탭\t포함', 'tab control char'],
    ['DEL\x7f포함', 'DEL control char'],
    ['{{변수}}', 'open template token'],
    ['값}}끝', 'close template token'],
    ['<!-- 주석', 'open html comment'],
    ['주석 -->', 'close html comment'],
    ['나중에 TODO 정리', 'TODO placeholder'],
    ['사유 TBD', 'TBD placeholder'],
    ['a | b', 'pipe char'],
  ])('rejects invalid --reason %j (%s) without modifying disk', async (reason) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', reason]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('--reason');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when policy has no change field without modifying disk', async () => {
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
        key: APPROVED_KEY,
        title: '인사말 끝맺음',
        status: '승인',
        path: APPROVED_BODY_PATH,
        rulesHash: SAMPLE_HASH,
      },
    ]);
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(APPROVED_KEY);
    expect(snapshotDir(root)).toEqual(before);
  });

  it.each([
    ['2026-12-99-missing', 'missing change'],
    ['2026-11-10-add-format', 'archived change'],
  ])('rejects when policy.change points to %s (%s) without modifying disk', async (changeId) => {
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
        key: APPROVED_KEY,
        title: '인사말 끝맺음',
        status: '승인',
        path: APPROVED_BODY_PATH,
        rulesHash: SAMPLE_HASH,
        change: changeId,
      },
    ]);
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(changeId);
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when policy change.json is missing, malformed, or closed without modifying disk', async () => {
    setupSampleProject();

    rmSync(join(root, CHANGE_JSON_PATH));
    const beforeMissing = snapshotDir(root);
    const missingRes = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain(CHANGE_JSON_PATH);
    expect(snapshotDir(root)).toEqual(beforeMissing);

    writeFile(root, CHANGE_JSON_PATH, '{ broken\n');
    const beforeBroken = snapshotDir(root);
    const brokenRes = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain(CHANGE_JSON_PATH);
    expect(snapshotDir(root)).toEqual(beforeBroken);

    writeOpenChange(CHANGE_ID, '인사말 끝맺음 추가', '2026-12-05', {
      result: { closedAt: '2026-12-08', enforced: [], retired: [] },
    });
    const beforeClosed = snapshotDir(root);
    const closedRes = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(closedRes.code).toBe(ExitCode.violation);
    expect(closedRes.out).toBe('');
    expect(closedRes.err).toContain('result');
    expect(snapshotDir(root)).toEqual(beforeClosed);
  });

  it('rejects when change decisions.md is missing or malformed without modifying disk', async () => {
    setupSampleProject();
    rmSync(join(root, CHANGE_DECISIONS_PATH));
    const beforeMissing = snapshotDir(root);

    const missingRes = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain(CHANGE_DECISIONS_PATH);
    expect(snapshotDir(root)).toEqual(beforeMissing);

    writeFile(root, CHANGE_DECISIONS_PATH, '잘못된 결정 파일 내용\n');
    const beforeBroken = snapshotDir(root);

    const brokenRes = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain(CHANGE_DECISIONS_PATH);
    expect(snapshotDir(root)).toEqual(beforeBroken);
  });

  it('rejects when the same open change retires[].supersededBy points to KEY (R-L11) without modifying disk', async () => {
    setupSampleProject();
    writeOpenChange(CHANGE_ID, '인사말 끝맺음 추가', '2026-12-05', {
      retires: [{ key: 'GREET-001', supersededBy: APPROVED_KEY }],
    });
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(CHANGE_ID);
    expect(res.err).toContain(`docs/changes/${CHANGE_ID}/change.json`);
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when another open change retires[].supersededBy points to KEY (R-L11) without modifying disk', async () => {
    setupSampleProject();
    const otherChange = '2026-12-09-other-change';
    writeOpenChange(otherChange, '다른 열린 변경', '2026-12-09', {
      retires: [{ key: 'GREET-001', supersededBy: APPROVED_KEY }],
    });
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(otherChange);
    expect(res.err).toContain(`docs/changes/${otherChange}/change.json`);
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when policy:KEY remains in code, test, or Markdown prose and reports every file:line without modifying disk', async () => {
    setupSampleProject();
    writeFile(
      root,
      'src/greet.ts',
      [
        '// policy:GREET-001',
        `// policy:${APPROVED_KEY}`,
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
        '// policy:GREET-001',
        `// policy:${APPROVED_KEY}`,
        "if (greet('길동') !== '안녕하세요, 길동님.') throw new Error('greet');",
        '',
      ].join('\n'),
    );
    writeFile(
      root,
      'docs/notes.md',
      ['# 메모', '', `본문에서 policy:${APPROVED_KEY} 를 참조한다.`, ''].join('\n'),
    );
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('src/greet.ts:2');
    expect(res.err).toContain('src/greet.test.ts:4');
    expect(res.err).toContain('docs/notes.md:3');
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when registry.json is missing or malformed without modifying disk', async () => {
    setupSampleProject();
    rmSync(join(root, REGISTRY_PATH));
    const beforeMissing = snapshotDir(root);

    const missingRes = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeMissing);

    writeFile(root, REGISTRY_PATH, '{ broken\n');
    const beforeBroken = snapshotDir(root);

    const brokenRes = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeBroken);
  });

  it('rejects when config.json is missing or malformed without modifying disk', async () => {
    setupSampleProject();
    rmSync(join(root, CONFIG_PATH));
    const beforeMissing = snapshotDir(root);

    const missingRes = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain('config-invalid');
    expect(snapshotDir(root)).toEqual(beforeMissing);

    writeFile(root, CONFIG_PATH, '{ broken\n');
    const beforeBroken = snapshotDir(root);

    const brokenRes = await runCli(root, ['policy', 'drop', APPROVED_KEY, '--reason', '사유']);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain('config-invalid');
    expect(snapshotDir(root)).toEqual(beforeBroken);
  });

  it.each([
    [['policy', 'drop']],
    [['policy', 'drop', '--reason', '사유']],
    [['policy', 'drop', APPROVED_KEY]],
    [['policy', 'drop', APPROVED_KEY, 'EXTRA', '--reason', '사유']],
    [['policy', 'drop', APPROVED_KEY, '--reason']],
    [['policy', 'drop', APPROVED_KEY, '--reason', '사유1', '--reason', '사유2']],
    [['policy', 'drop', APPROVED_KEY, '--reason', '사유', '--unknown']],
    [['policy', 'drop', APPROVED_KEY, '--reason', '사유', '-x']],
  ])('returns exit 2 with drop usage for invalid arguments %j', async (argv) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, argv);
    expect(res).toEqual({ code: ExitCode.internal, out: '', err: DROP_USAGE });
    expect(snapshotDir(root)).toEqual(before);
  });
});
