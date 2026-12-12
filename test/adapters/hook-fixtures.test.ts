import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { extractCodexTargetPaths, isRecord, type AgentName } from '../../src/adapters/index.ts';
import { ExitCode } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { executeHook, type HookDeps } from '../../src/commands/hook.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

interface HookFixtureFile {
  readonly fileName: string;
  readonly meta: Record<string, unknown>;
  readonly payload: Record<string, unknown>;
}

interface HookRunResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

const CLAUDE_FIXTURE_DIR = join(process.cwd(), 'test/fixtures/hooks/claude');
const CODEX_FIXTURE_DIR = join(process.cwd(), 'test/fixtures/hooks/codex');
const GEMINI_FIXTURE_DIR = join(process.cwd(), 'test/fixtures/hooks/gemini');
const NO_GIT_HOOKS_WARNING: HookDeps = { checkGitHooksWarning: () => [] };

function loadFixture(dir: string, fileName: string): HookFixtureFile {
  const parsed: unknown = JSON.parse(readFileSync(join(dir, fileName), 'utf8'));
  if (!isRecord(parsed) || !isRecord(parsed._meta) || !isRecord(parsed.payload)) {
    throw new Error(`Invalid fixture structure: ${join(dir, fileName)}`);
  }
  return {
    fileName,
    meta: parsed._meta,
    payload: parsed.payload,
  };
}

function loadAllFixtures(dir: string): readonly HookFixtureFile[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => loadFixture(dir, name));
}

function assertHookOutputContract(agent: AgentName, result: HookRunResult): void {
  if (agent === 'gemini' && result.code === ExitCode.ok) {
    expect(result.out).toBe('{}\n');
  }
  if (result.out !== '') {
    const lines = result.out.trim().split('\n');
    expect(lines).toHaveLength(1);
    const parsed: unknown = JSON.parse(result.out);
    expect(isRecord(parsed)).toBe(true);
  }
  if (agent === 'codex' || agent === 'gemini') {
    expect(result.out).not.toContain('"ask"');
    expect(result.out).not.toContain('permissionDecision');
    expect(result.err).not.toContain('"ask"');
    expect(result.err).not.toContain('permissionDecision');
  }
}

let repo = '';

async function runFixtureHook(
  subcommand: 'guard' | 'after-edit' | 'stop',
  agent: AgentName,
  payload: Record<string, unknown>,
  extraEnv?: Readonly<Record<string, string | undefined>>,
): Promise<HookRunResult> {
  let out = '';
  let err = '';
  const io: Io = {
    cwd: repo,
    env: { ...testEnv, ...extraEnv },
    stdout: (chunk) => {
      out += chunk;
    },
    stderr: (chunk) => {
      err += chunk;
    },
    stdin: () => JSON.stringify(payload),
    bundlePath: join(repo, 'tooling/doc-harness/dh.mjs'),
  };
  const code = await executeHook([subcommand, '--agent', agent], io, NO_GIT_HOOKS_WARNING);
  const result: HookRunResult = { code, out, err };
  assertHookOutputContract(agent, result);
  return result;
}

function assertClaudeAskOutput(result: HookRunResult, expectedPath: string): void {
  expect(result.code).toBe(ExitCode.ok);
  expect(result.err).toBe('');
  const parsed: unknown = JSON.parse(result.out);
  expect(isRecord(parsed)).toBe(true);
  if (isRecord(parsed) && isRecord(parsed.hookSpecificOutput)) {
    expect(parsed.hookSpecificOutput.hookEventName).toBe('PreToolUse');
    expect(parsed.hookSpecificOutput.permissionDecision).toBe('ask');
    expect(typeof parsed.hookSpecificOutput.permissionDecisionReason).toBe('string');
    expect(parsed.hookSpecificOutput.permissionDecisionReason).toContain(expectedPath);
  } else {
    throw new Error(`Missing hookSpecificOutput in Claude response: ${result.out}`);
  }
}

function withRepoCwd(
  payload: Record<string, unknown>,
  extra: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return { ...payload, cwd: repo, ...extra };
}

function patchCodexApplyPatchCommand(
  payload: Record<string, unknown>,
  replaceFrom: string,
  replaceTo: string,
): Record<string, unknown> {
  if (!isRecord(payload.tool_input) || typeof payload.tool_input.command !== 'string') {
    throw new Error('Expected Codex apply_patch fixture with tool_input.command');
  }
  return withRepoCwd(payload, {
    tool_input: {
      ...payload.tool_input,
      command: payload.tool_input.command.replace(replaceFrom, replaceTo),
    },
  });
}

describe('hook fixture verification across Codex, Gemini, and Claude', () => {
  beforeEach(() => {
    repo = makeTempDir();
    initRepo(repo);
    for (const [relPath, content] of Object.entries(sampleFiles)) {
      writeFile(repo, relPath, content);
    }
    commitAll(repo, 'init sample repo');
  });

  afterEach(() => {
    removeDir(repo);
  });

  describe('fixture metadata headers', () => {
    it('loads real Codex 0.172.0 CLI dump fixtures with complete metadata', () => {
      const fixtures = loadAllFixtures(CODEX_FIXTURE_DIR);
      expect(fixtures.map((fixture) => fixture.fileName)).toEqual([
        'post-tool-use-apply-patch.json',
        'pre-tool-use-apply-patch.json',
        'stop.json',
      ]);
      for (const fixture of fixtures) {
        expect(fixture.meta.source).toBe('actual-cli-dump');
        expect(fixture.meta.cli).toBe('codex-cli');
        expect(fixture.meta.version).toBe('0.172.0');
        expect(fixture.meta.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(typeof fixture.meta.event).toBe('string');
      }
    });

    it('loads Gemini doc-based fixtures with unverified notice, official URLs, and readDate', () => {
      const fixtures = loadAllFixtures(GEMINI_FIXTURE_DIR);
      expect(fixtures.map((fixture) => fixture.fileName)).toEqual([
        'after-agent.json',
        'after-tool-write-file.json',
        'before-tool-replace.json',
        'before-tool-write-file.json',
      ]);
      for (const fixture of fixtures) {
        expect(fixture.meta.notice).toBe('문서 기반, 실제 실행 미검증');
        expect(fixture.meta.readDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(fixture.meta.commit).toMatch(/^[0-9a-f]{40}$/);
        expect(Array.isArray(fixture.meta.docs)).toBe(true);
        if (Array.isArray(fixture.meta.docs)) {
          expect(fixture.meta.docs.length).toBeGreaterThan(0);
          for (const url of fixture.meta.docs) {
            expect(typeof url).toBe('string');
            expect(url).toMatch(/^https:\/\/github\.com\/google-gemini\/gemini-cli\//);
          }
        }
      }
    });

    it('loads Claude doc-based fixtures with unverified notice, official URL, and readDate', () => {
      const fixtures = loadAllFixtures(CLAUDE_FIXTURE_DIR);
      expect(fixtures.map((fixture) => fixture.fileName)).toEqual([
        'post-tool-use-edit.json',
        'post-tool-use-multi-edit.json',
        'post-tool-use-notebook-edit.json',
        'post-tool-use-write.json',
        'pre-tool-use-edit.json',
        'pre-tool-use-multi-edit.json',
        'pre-tool-use-notebook-edit.json',
        'pre-tool-use-write.json',
        'stop.json',
      ]);
      for (const fixture of fixtures) {
        expect(fixture.meta.notice).toBe('문서 기반, 실제 실행 미검증');
        expect(fixture.meta.readDate).toBe('2026-12-11');
        expect(Array.isArray(fixture.meta.docs)).toBe(true);
        if (Array.isArray(fixture.meta.docs)) {
          expect(fixture.meta.docs).toContain('https://code.claude.com/docs/en/hooks');
        }
      }
    });
  });

  describe('Codex real CLI 0.172.0 dump fixtures', () => {
    const preToolUse = loadFixture(CODEX_FIXTURE_DIR, 'pre-tool-use-apply-patch.json');
    const postToolUse = loadFixture(CODEX_FIXTURE_DIR, 'post-tool-use-apply-patch.json');
    const stopFixture = loadFixture(CODEX_FIXTURE_DIR, 'stop.json');

    it('extracts all paths from real multi-op apply_patch and guards protected targets', async () => {
      const extracted = extractCodexTargetPaths(preToolUse.payload);
      expect(extracted).toEqual([
        'docs/README.md',
        'docs/added.md',
        'docs/old.md',
        'docs/moved.md',
        'docs/remove.md',
      ]);

      const allowed = await runFixtureHook('guard', 'codex', withRepoCwd(preToolUse.payload));
      expect(allowed.code).toBe(ExitCode.ok);
      expect(allowed.out).toBe('');

      const agentsTarget = patchCodexApplyPatchCommand(
        preToolUse.payload,
        'docs/README.md',
        'AGENTS.md',
      );
      const blockedAgents = await runFixtureHook('guard', 'codex', agentsTarget);
      expect(blockedAgents.code).toBe(ExitCode.internal);
      expect(blockedAgents.out).toBe('');
      expect(blockedAgents.err).toContain('AGENTS.md');

      const policyMoveTarget = patchCodexApplyPatchCommand(
        preToolUse.payload,
        'docs/moved.md',
        'docs/policies/moved.md',
      );
      const blockedPolicyMove = await runFixtureHook('guard', 'codex', policyMoveTarget);
      expect(blockedPolicyMove.code).toBe(ExitCode.internal);
      expect(blockedPolicyMove.out).toBe('');
      expect(blockedPolicyMove.err).toContain('docs/policies/moved.md');
    });

    it('runs after-edit on real PostToolUse fixture for clean and broken docs/README.md', async () => {
      const clean = await runFixtureHook('after-edit', 'codex', withRepoCwd(postToolUse.payload));
      expect(clean.code).toBe(ExitCode.ok);
      expect(clean.out).toBe('');

      writeFile(repo, 'docs/README.md', '# Docs\n\n[broken](missing.md)\n');
      const broken = await runFixtureHook('after-edit', 'codex', withRepoCwd(postToolUse.payload));
      expect(broken.code).toBe(ExitCode.internal);
      expect(broken.out).toBe('');
      expect(broken.err).toContain('broken-link');
    });

    it('runs stop on real Stop fixture for clean, dirty+broken, and stop_hook_active=true', async () => {
      const clean = await runFixtureHook('stop', 'codex', withRepoCwd(stopFixture.payload));
      expect(clean.code).toBe(ExitCode.ok);
      expect(clean.out).toBe('');

      writeFile(repo, 'docs/README.md', '# Docs\n\n[broken](missing.md)\n');
      const blocked = await runFixtureHook('stop', 'codex', withRepoCwd(stopFixture.payload));
      expect(blocked.code).toBe(ExitCode.internal);
      expect(blocked.out).toBe('');
      expect(blocked.err).toContain('broken-link');

      const reentrant = await runFixtureHook(
        'stop',
        'codex',
        withRepoCwd(stopFixture.payload, { stop_hook_active: true }),
      );
      expect(reentrant.code).toBe(ExitCode.ok);
      expect(reentrant.out).toBe('');
    });
  });

  describe('Gemini official doc-based fixtures (unverified execution)', () => {
    const beforeWrite = loadFixture(GEMINI_FIXTURE_DIR, 'before-tool-write-file.json');
    const beforeReplace = loadFixture(GEMINI_FIXTURE_DIR, 'before-tool-replace.json');
    const afterWrite = loadFixture(GEMINI_FIXTURE_DIR, 'after-tool-write-file.json');
    const afterAgent = loadFixture(GEMINI_FIXTURE_DIR, 'after-agent.json');

    it('blocks protected paths in BeforeTool write_file and replace fixtures', async () => {
      const writeBlocked = await runFixtureHook(
        'guard',
        'gemini',
        withRepoCwd(beforeWrite.payload),
      );
      expect(writeBlocked.code).toBe(ExitCode.internal);
      expect(writeBlocked.out).toBe('');
      expect(writeBlocked.err).toContain('AGENTS.md');

      const replaceBlocked = await runFixtureHook(
        'guard',
        'gemini',
        withRepoCwd(beforeReplace.payload),
      );
      expect(replaceBlocked.code).toBe(ExitCode.internal);
      expect(replaceBlocked.out).toBe('');
      expect(replaceBlocked.err).toContain('docs/policies/registry.json');
    });

    it('detects broken link in AfterTool write_file fixture and passes when clean', async () => {
      const clean = await runFixtureHook('after-edit', 'gemini', withRepoCwd(afterWrite.payload));
      expect(clean.code).toBe(ExitCode.ok);
      expect(clean.out).toBe('{}\n');

      writeFile(repo, 'docs/README.md', '# Docs\n\n[broken](missing.md)\n');
      const broken = await runFixtureHook('after-edit', 'gemini', withRepoCwd(afterWrite.payload));
      expect(broken.code).toBe(ExitCode.internal);
      expect(broken.out).toBe('');
      expect(broken.err).toContain('broken-link');
    });

    it('runs stop on AfterAgent fixture for clean, dirty+broken, and stop_hook_active=true', async () => {
      const clean = await runFixtureHook('stop', 'gemini', withRepoCwd(afterAgent.payload));
      expect(clean.code).toBe(ExitCode.ok);
      expect(clean.out).toBe('{}\n');

      writeFile(repo, 'docs/README.md', '# Docs\n\n[broken](missing.md)\n');
      const blocked = await runFixtureHook('stop', 'gemini', withRepoCwd(afterAgent.payload));
      expect(blocked.code).toBe(ExitCode.internal);
      expect(blocked.out).toBe('');
      expect(blocked.err).toContain('broken-link');

      const reentrant = await runFixtureHook(
        'stop',
        'gemini',
        withRepoCwd(afterAgent.payload, { stop_hook_active: true }),
      );
      expect(reentrant.code).toBe(ExitCode.ok);
      expect(reentrant.out).toBe('{}\n');
    });
  });

  describe('Claude official doc-based fixtures (unverified execution)', () => {
    const preEdit = loadFixture(CLAUDE_FIXTURE_DIR, 'pre-tool-use-edit.json');
    const preWrite = loadFixture(CLAUDE_FIXTURE_DIR, 'pre-tool-use-write.json');
    const preMultiEdit = loadFixture(CLAUDE_FIXTURE_DIR, 'pre-tool-use-multi-edit.json');
    const preNotebookEdit = loadFixture(CLAUDE_FIXTURE_DIR, 'pre-tool-use-notebook-edit.json');
    const postEdit = loadFixture(CLAUDE_FIXTURE_DIR, 'post-tool-use-edit.json');
    const postWrite = loadFixture(CLAUDE_FIXTURE_DIR, 'post-tool-use-write.json');
    const postMultiEdit = loadFixture(CLAUDE_FIXTURE_DIR, 'post-tool-use-multi-edit.json');
    const postNotebookEdit = loadFixture(CLAUDE_FIXTURE_DIR, 'post-tool-use-notebook-edit.json');
    const stopFixture = loadFixture(CLAUDE_FIXTURE_DIR, 'stop.json');

    it('guards PreToolUse Edit, Write, MultiEdit, and NotebookEdit fixtures with DH_ALLOW_PROTECTED override', async () => {
      const editAsk = await runFixtureHook('guard', 'claude', withRepoCwd(preEdit.payload));
      assertClaudeAskOutput(editAsk, 'AGENTS.md');

      const editBypass = await runFixtureHook('guard', 'claude', withRepoCwd(preEdit.payload), {
        DH_ALLOW_PROTECTED: '1',
      });
      expect(editBypass).toEqual({ code: ExitCode.ok, out: '', err: '' });

      const writeAllowed = await runFixtureHook('guard', 'claude', withRepoCwd(preWrite.payload));
      expect(writeAllowed).toEqual({ code: ExitCode.ok, out: '', err: '' });

      const multiAsk = await runFixtureHook('guard', 'claude', withRepoCwd(preMultiEdit.payload));
      assertClaudeAskOutput(multiAsk, 'CLAUDE.md');

      const multiBypass = await runFixtureHook(
        'guard',
        'claude',
        withRepoCwd(preMultiEdit.payload),
        { DH_ALLOW_PROTECTED: '1' },
      );
      expect(multiBypass).toEqual({ code: ExitCode.ok, out: '', err: '' });

      const notebookAsk = await runFixtureHook(
        'guard',
        'claude',
        withRepoCwd(preNotebookEdit.payload),
      );
      assertClaudeAskOutput(notebookAsk, '.claude/notes.ipynb');

      const notebookBypass = await runFixtureHook(
        'guard',
        'claude',
        withRepoCwd(preNotebookEdit.payload),
        { DH_ALLOW_PROTECTED: '1' },
      );
      expect(notebookBypass).toEqual({ code: ExitCode.ok, out: '', err: '' });
    });

    it('runs after-edit on PostToolUse Write, MultiEdit, Edit, and NotebookEdit fixtures', async () => {
      const cleanWrite = await runFixtureHook(
        'after-edit',
        'claude',
        withRepoCwd(postWrite.payload),
      );
      expect(cleanWrite.code).toBe(ExitCode.ok);
      expect(cleanWrite.out).toBe('');

      const cleanMultiEdit = await runFixtureHook(
        'after-edit',
        'claude',
        withRepoCwd(postMultiEdit.payload),
      );
      expect(cleanMultiEdit.code).toBe(ExitCode.ok);
      expect(cleanMultiEdit.out).toBe('');

      const cleanRegistryEdit = await runFixtureHook(
        'after-edit',
        'claude',
        withRepoCwd(postEdit.payload),
      );
      expect(cleanRegistryEdit.code).toBe(ExitCode.ok);
      expect(cleanRegistryEdit.out).toBe('');

      const notebookAfter = await runFixtureHook(
        'after-edit',
        'claude',
        withRepoCwd(postNotebookEdit.payload),
      );
      expect(notebookAfter.code).toBe(ExitCode.ok);
      expect(notebookAfter.out).toBe('');

      writeFile(repo, 'docs/README.md', '# Docs\n\n[broken](missing.md)\n');
      const brokenWrite = await runFixtureHook(
        'after-edit',
        'claude',
        withRepoCwd(postWrite.payload),
      );
      expect(brokenWrite.code).toBe(ExitCode.internal);
      expect(brokenWrite.out).toBe('');
      expect(brokenWrite.err).toContain('broken-link');

      const brokenMultiEdit = await runFixtureHook(
        'after-edit',
        'claude',
        withRepoCwd(postMultiEdit.payload),
      );
      expect(brokenMultiEdit.code).toBe(ExitCode.internal);
      expect(brokenMultiEdit.out).toBe('');
      expect(brokenMultiEdit.err).toContain('broken-link');

      writeFile(repo, 'docs/policies/registry.json', '{ invalid json');
      const invalidRegistryEdit = await runFixtureHook(
        'after-edit',
        'claude',
        withRepoCwd(postEdit.payload),
      );
      expect(invalidRegistryEdit.code).toBe(ExitCode.internal);
      expect(invalidRegistryEdit.out).toBe('');
      expect(invalidRegistryEdit.err).toContain('registry-invalid');
    });

    it('runs stop on Stop fixture for clean, dirty+broken, and stop_hook_active=true', async () => {
      const cleanStop = await runFixtureHook('stop', 'claude', withRepoCwd(stopFixture.payload));
      expect(cleanStop.code).toBe(ExitCode.ok);
      expect(cleanStop.out).toBe('');

      writeFile(repo, 'docs/README.md', '# Docs\n\n[broken](missing.md)\n');
      const blockedStop = await runFixtureHook('stop', 'claude', withRepoCwd(stopFixture.payload));
      expect(blockedStop.code).toBe(ExitCode.internal);
      expect(blockedStop.out).toBe('');
      expect(blockedStop.err).toContain('broken-link');

      const reentrantStop = await runFixtureHook(
        'stop',
        'claude',
        withRepoCwd(stopFixture.payload, { stop_hook_active: true }),
      );
      expect(reentrantStop.code).toBe(ExitCode.ok);
      expect(reentrantStop.out).toBe('');
    });
  });
});
