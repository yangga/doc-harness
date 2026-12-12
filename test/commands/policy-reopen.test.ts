import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { policyReopen } from '../../src/commands/policy.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const REOPEN_USAGE = 'usage: dh policy reopen <KEY>\n';
const CHANGE_ID = '2026-12-05-add-ending';
const APPROVED_KEY = 'GREET-002';
const APPROVED_BODY_PATH = 'docs/draft-policies/greeting/greeting-ending.md';
const APPROVED_QUESTIONS_PATH = 'docs/draft-policies/greeting/questions/greeting-ending.md';
const APPROVED_DECISIONS_PATH = 'docs/draft-policies/greeting/decisions/greeting-ending.md';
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

function runReopenDirect(cwd: string, args: readonly string[]): Result {
  const { io, out, err } = makeIo(cwd);
  const code = policyReopen(args, io);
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

beforeEach(() => {
  root = makeTempDir();
  initRepo(root);
});

afterEach(() => {
  removeDir(root);
});

describe('policy reopen', () => {
  it('transitions 승인 to 초안, removes approvalDate and rulesHash, preserves change and companion files, and passes check --fast without references', async () => {
    setupSampleProject();
    const questionsBefore = readFileSync(join(root, APPROVED_QUESTIONS_PATH), 'utf8');
    const decisionsBefore = readFileSync(join(root, APPROVED_DECISIONS_PATH), 'utf8');

    const res = runReopenDirect(root, [APPROVED_KEY]);
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const updatedBody = readFileSync(join(root, APPROVED_BODY_PATH), 'utf8');
    expect(updatedBody).toContain('- 상태: 초안\n');
    expect(updatedBody).not.toContain('- 상태: 승인\n');
    expect(updatedBody).not.toContain('- 승인일:');

    const registryText = readFileSync(join(root, REGISTRY_PATH), 'utf8');
    expect(registryText).toContain(
      `{ "key": "${APPROVED_KEY}", "title": "인사말 끝맺음", "status": "초안", "path": "${APPROVED_BODY_PATH}", "change": "${CHANGE_ID}" }`,
    );
    const greet002Line = registryText
      .split('\n')
      .find((line) => line.includes(`"key": "${APPROVED_KEY}"`));
    expect(greet002Line).toBeDefined();
    expect(greet002Line).not.toContain('rulesHash');

    expect(readFileSync(join(root, APPROVED_QUESTIONS_PATH), 'utf8')).toBe(questionsBefore);
    expect(readFileSync(join(root, APPROVED_DECISIONS_PATH), 'utf8')).toBe(decisionsBefore);

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it('triggers draft-reference on check --fast when code references exist and resolves after re-approve', async () => {
    setupSampleProject();
    writeFile(
      root,
      'src/greet.ts',
      `// policy:GREET-001\n// policy:${APPROVED_KEY}\nexport function greet(name: string): string {\n  return \`안녕하세요, \${name}님.\`;\n}\n`,
    );
    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });

    const reopenRes = await runCli(join(root, 'docs/policies'), ['policy', 'reopen', APPROVED_KEY]);
    expect(reopenRes).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const checkAfterReopen = await runCli(root, ['check', '--fast']);
    expect(checkAfterReopen.code).toBe(ExitCode.violation);
    expect(checkAfterReopen.out).toBe('');
    expect(checkAfterReopen.err).toContain('draft-reference');
    expect(checkAfterReopen.err).toContain('src/greet.ts:2');
    expect(checkAfterReopen.err).toContain(APPROVED_KEY);

    const approveRes = await runCli(root, ['policy', 'approve', APPROVED_KEY]);
    expect(approveRes).toEqual({ code: ExitCode.ok, out: '', err: '' });

    expect(await runCli(root, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: '',
    });
  });

  it.each([
    ['GREET-999', 'missing'],
    ['GREET-001', '시행'],
    ['GREET-003', 'retired'],
  ])('rejects key %s (%s) without modifying disk', async (key) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'reopen', key]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(key);
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects a 초안 policy without modifying disk', async () => {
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
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'reopen', draftKey]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(draftKey);
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when the policy body file is missing without modifying disk', async () => {
    setupSampleProject();
    rmSync(join(root, APPROVED_BODY_PATH));
    const before = snapshotDir(root);

    const res = await runCli(root, ['policy', 'reopen', APPROVED_KEY]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain(APPROVED_BODY_PATH);
    expect(snapshotDir(root)).toEqual(before);
  });

  it('rejects when registry.json is missing or malformed without modifying disk', async () => {
    setupSampleProject();
    rmSync(join(root, REGISTRY_PATH));
    const beforeMissing = snapshotDir(root);

    const missingRes = await runCli(root, ['policy', 'reopen', APPROVED_KEY]);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeMissing);

    writeFile(root, REGISTRY_PATH, '{ broken\n');
    const beforeBroken = snapshotDir(root);

    const brokenRes = await runCli(root, ['policy', 'reopen', APPROVED_KEY]);
    expect(brokenRes.code).toBe(ExitCode.violation);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain('registry-invalid');
    expect(snapshotDir(root)).toEqual(beforeBroken);
  });

  it.each([
    [['policy', 'reopen']],
    [['policy', 'reopen', APPROVED_KEY, 'extra']],
    [['policy', 'reopen', APPROVED_KEY, '--unknown']],
    [['policy', 'reopen', '--unknown', APPROVED_KEY]],
    [['policy', 'reopen', '-x', APPROVED_KEY]],
  ])('returns exit 2 with reopen usage for invalid arguments %j', async (argv) => {
    setupSampleProject();
    const before = snapshotDir(root);

    const res = await runCli(root, argv);
    expect(res).toEqual({ code: ExitCode.internal, out: '', err: REOPEN_USAGE });
    expect(snapshotDir(root)).toEqual(before);
  });
});
