import {
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AgentName } from '../../src/adapters/index.ts';
import { defaultConfig } from '../../src/checks/config.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import {
  DEFAULT_PROTECTED_PATHS,
  executeHook,
  hookCommand,
  type HookDeps,
} from '../../src/commands/hook.ts';
import { HOOK_DENY_GUIDANCE } from '../../src/adapters/index.ts';
import type { Problem } from '../../src/output.ts';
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

const GIT_HOOKS_WARNING: Problem = {
  file: '.',
  line: 1,
  rule: 'doctor-git-hooks',
  message: 'git 훅이 걸려 있지 않다(경고). lefthook 을 설치하고 lefthook install 을 실행한다',
};

interface HookResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

interface HookLogEntry {
  readonly ts: string;
  readonly hook: string;
  readonly agent: string;
  readonly result: string;
}

let workspace = '';
let repo = '';
let bundlePath = '';

function writeSampleRepo(dir: string): void {
  for (const [relPath, content] of Object.entries(sampleFiles)) {
    writeFile(dir, relPath, content);
  }
}

async function runHook(
  args: readonly string[],
  options: {
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly stdin?: string | (() => string);
    readonly omitStdin?: boolean;
    readonly deps?: HookDeps;
    readonly viaRun?: boolean;
  } = {},
): Promise<HookResult> {
  let out = '';
  let err = '';
  const stdinOpt = options.stdin;
  const io: Io = {
    cwd: options.cwd ?? repo,
    env: { ...testEnv, ...options.env },
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    ...(options.omitStdin === true
      ? {}
      : {
          stdin:
            typeof stdinOpt === 'function'
              ? stdinOpt
              : () => (typeof stdinOpt === 'string' ? stdinOpt : ''),
        }),
    bundlePath,
  };
  const code =
    options.viaRun === true
      ? await run(['hook', ...args], io)
      : options.deps !== undefined
        ? await executeHook(args, io, options.deps)
        : await hookCommand(args, io);
  return { code, out, err };
}

function readLogEntries(logPath: string): readonly HookLogEntry[] {
  return readFileSync(logPath, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const parsed: unknown = JSON.parse(line);
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        !('ts' in parsed) ||
        !('hook' in parsed) ||
        !('agent' in parsed) ||
        !('result' in parsed) ||
        typeof parsed.ts !== 'string' ||
        typeof parsed.hook !== 'string' ||
        typeof parsed.agent !== 'string' ||
        typeof parsed.result !== 'string'
      ) {
        throw new Error(`unexpected log entry: ${line}`);
      }
      return {
        ts: parsed.ts,
        hook: parsed.hook,
        agent: parsed.agent,
        result: parsed.result,
      };
    });
}

function payloadFor(agent: AgentName, filePath: string, cwd?: string): string {
  const base = cwd === undefined ? {} : { cwd };
  switch (agent) {
    case 'claude':
      return JSON.stringify({ ...base, tool_name: 'Edit', tool_input: { file_path: filePath } });
    case 'codex':
      return JSON.stringify({ ...base, tool_name: 'Edit', tool_input: { file_path: filePath } });
    case 'gemini':
      return JSON.stringify({
        ...base,
        tool_name: 'write_file',
        tool_input: { file_path: filePath },
      });
  }
}

beforeEach(() => {
  workspace = makeTempDir();
  bundlePath = join(workspace, 'dh.mjs');
  writeFileSync(bundlePath, '#!/usr/bin/env node\n', 'utf8');
  repo = join(workspace, 'repo');
  mkdirSync(repo);
  initRepo(repo);
  writeSampleRepo(repo);
  commitAll(repo, 'initial');
});

afterEach(() => {
  removeDir(workspace);
});

describe('hook command: CLI usage & error handling', () => {
  it.each([
    [[]],
    [['guard']],
    [['unknown', '--agent', 'claude']],
    [['guard', '--agent', 'other']],
    [['guard', '--agent']],
    [['guard', '--agent', 'claude', '--agent', 'claude']],
    [['guard', '--agent', 'claude', '--bogus']],
    [['guard', 'extra', '--agent', 'claude']],
  ])('returns exit 1 (never 2) with usage on invalid args %j', async (args) => {
    const logPath = join(workspace, 'logs', 'usage.jsonl');
    const result = await runHook(args, {
      env: { DH_HOOK_LOG: logPath },
      stdin: JSON.stringify({ tool_input: { file_path: 'AGENTS.md' } }),
      viaRun: true,
    });
    expect(result).toEqual({
      code: ExitCode.violation,
      out: '',
      err: 'usage: dh hook <guard|after-edit|stop> --agent <claude|codex|gemini>\n',
    });
    expect(() => readFileSync(logPath, 'utf8')).toThrow();
  });

  it('catches internal errors and exits 1 (never 2) while logging error', async () => {
    const plainDir = makeTempDir();
    const logPath = join(workspace, 'logs', 'errors.jsonl');
    try {
      const outsideRepo = await runHook(['guard', '--agent', 'claude'], {
        cwd: plainDir,
        env: { GIT_CEILING_DIRECTORIES: '', DH_HOOK_LOG: logPath },
        stdin: payloadFor('claude', 'AGENTS.md'),
      });
      expect(outsideRepo.code).toBe(ExitCode.violation);
      expect(outsideRepo.out).toBe('');
      expect(outsideRepo.err).toMatch(/^dh: hook guard: git rev-parse failed/);

      const stdinError = await runHook(['stop', '--agent', 'codex'], {
        env: { DH_HOOK_LOG: logPath },
        stdin: () => {
          throw new Error('stdin boom');
        },
      });
      expect(stdinError).toEqual({
        code: ExitCode.violation,
        out: '',
        err: 'dh: hook stop: stdin boom\n',
      });

      const nonErrorThrow = await runHook(['after-edit', '--agent', 'gemini'], {
        env: { DH_HOOK_LOG: logPath },
        stdin: () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'raw-string-error';
        },
      });
      expect(nonErrorThrow).toEqual({
        code: ExitCode.violation,
        out: '',
        err: 'dh: hook after-edit: raw-string-error\n',
      });

      const entries = readLogEntries(logPath);
      expect(entries.map((e) => [e.hook, e.agent, e.result])).toEqual([
        ['guard', 'claude', 'error'],
        ['stop', 'codex', 'error'],
        ['after-edit', 'gemini', 'error'],
      ]);
    } finally {
      removeDir(plainDir);
    }
  });
});

describe('hook command: stdin parsing & missing fields', () => {
  it.each(['', '   \n', '{invalid', '[]', 'null', '42', '"hello"'])(
    'passes with stderr notice on invalid stdin %j',
    async (rawStdin) => {
      const logPath = join(workspace, 'logs', 'stdin.jsonl');
      const result = await runHook(['guard', '--agent', 'claude'], {
        env: { DH_HOOK_LOG: logPath },
        stdin: rawStdin,
      });
      expect(result).toEqual({
        code: ExitCode.ok,
        out: '',
        err: 'dh: hook guard: stdin JSON 을 읽지 못해 통과한다\n',
      });
      expect(readLogEntries(logPath)[0]?.result).toBe('allow');
    },
  );

  it('passes with stderr notice when io.stdin is omitted', async () => {
    const result = await runHook(['stop', '--agent', 'gemini'], { omitStdin: true });
    expect(result).toEqual({
      code: ExitCode.ok,
      out: '{}\n',
      err: 'dh: hook stop: stdin JSON 을 읽지 못해 통과한다\n',
    });
  });

  it('passes with stderr notice when guard or after-edit payload has no target paths', async () => {
    const guardRes = await runHook(['guard', '--agent', 'codex'], {
      stdin: JSON.stringify({ tool_name: 'Edit', tool_input: {} }),
    });
    expect(guardRes).toEqual({
      code: ExitCode.ok,
      out: '',
      err: 'dh: hook guard: 입력에 편집 대상 경로가 없어 통과한다\n',
    });

    const afterRes = await runHook(['after-edit', '--agent', 'gemini'], {
      stdin: JSON.stringify({ tool_name: 'replace', tool_input: {} }),
    });
    expect(afterRes).toEqual({
      code: ExitCode.ok,
      out: '{}\n',
      err: 'dh: hook after-edit: 입력에 편집 대상 경로가 없어 통과한다\n',
    });
  });
});

describe('hook guard', () => {
  it('exports the exact D10 default protected paths', () => {
    expect(DEFAULT_PROTECTED_PATHS).toEqual([
      'tooling/doc-harness/**',
      '.agents/skills/dh-*/**',
      '.claude/**',
      '.codex/**',
      '.gemini/**',
      'AGENTS.md',
      'CLAUDE.md',
      'lefthook.yml',
      '.github/**',
      '.gitattributes',
      'docs/policies/**',
    ]);
  });

  const protectedExamples = [
    'tooling/doc-harness/config.json',
    'tooling/doc-harness',
    '.agents/skills/dh-check/SKILL.md',
    '.agents/skills/dh-check',
    '.claude/settings.json',
    '.claude',
    '.codex/hooks.json',
    '.gemini/settings.json',
    'AGENTS.md',
    'CLAUDE.md',
    'lefthook.yml',
    '.github/workflows/check.yml',
    '.gitattributes',
    'docs/policies/registry.json',
    'docs/policies/greet/policy.md',
    'docs/policies',
  ];

  const nonProtectedExamples = [
    'docs/README.md',
    'docs/draft-policies/draft.md',
    'docs/changes/2026-12-05-add-ending/change.json',
    'docs/glossary/terms.md',
    'docs/engineering/overview.md',
    '.agents/skills/custom-skill/SKILL.md',
    'src/index.ts',
    '.',
  ];

  it.each(protectedExamples)(
    'returns Claude ask JSON (exit 0) and Codex/Gemini deny (exit 2) for protected path %s',
    async (relPath) => {
      const logPath = join(workspace, 'logs', 'guard-agents.jsonl');

      const claude = await runHook(['guard', '--agent', 'claude'], {
        env: { DH_HOOK_LOG: logPath },
        stdin: payloadFor('claude', relPath),
      });
      expect(claude.code).toBe(ExitCode.ok);
      expect(claude.err).toBe('');
      const claudeJson: unknown = JSON.parse(claude.out);
      expect(claudeJson).toEqual({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'ask',
          permissionDecisionReason: `보호 경로 편집: 사용자 확인이 필요하다 (${relPath})`,
        },
      });

      for (const agent of ['codex', 'gemini'] as const) {
        const denied = await runHook(['guard', '--agent', agent], {
          env: { DH_HOOK_LOG: logPath },
          stdin: payloadFor(agent, relPath),
        });
        expect(denied.code).toBe(ExitCode.internal);
        expect(denied.out).toBe('');
        expect(denied.err).toContain(relPath);
        expect(denied.err).toContain('DH_ALLOW_PROTECTED=1');
        expect(denied.err).not.toContain('permissionDecision');
      }

      const entries = readLogEntries(logPath);
      expect(entries.map((e) => [e.agent, e.result])).toEqual([
        ['claude', 'ask'],
        ['codex', 'block'],
        ['gemini', 'block'],
      ]);
    },
  );

  it.each(nonProtectedExamples)('allows non-protected path %s', async (relPath) => {
    for (const agent of ['claude', 'codex', 'gemini'] as const) {
      const res = await runHook(['guard', '--agent', agent], {
        stdin: payloadFor(agent, relPath),
      });
      expect(res).toEqual({
        code: ExitCode.ok,
        out: agent === 'gemini' ? '{}\n' : '',
        err: '',
      });
    }
  });

  it('adds config.protectedPaths without removing defaults and handles invalid/missing config safely', async () => {
    writeFile(
      repo,
      'tooling/doc-harness/config.json',
      JSON.stringify({
        ...defaultConfig,
        protectedPaths: ['secrets/**', 'infra/prod.yml', '   '],
      }),
    );

    const addedSecret = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'secrets/api.key'),
    });
    expect(addedSecret.code).toBe(ExitCode.internal);
    expect(addedSecret.err).toContain('secrets/api.key');

    const addedDir = await runHook(['guard', '--agent', 'gemini'], {
      stdin: payloadFor('gemini', 'secrets'),
    });
    expect(addedDir.code).toBe(ExitCode.internal);

    const defaultStillProtected = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'AGENTS.md'),
    });
    expect(defaultStillProtected.code).toBe(ExitCode.internal);

    // Malformed config.json still enforces defaults
    writeFile(repo, 'tooling/doc-harness/config.json', '{ broken');
    const brokenCfg = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'AGENTS.md'),
    });
    expect(brokenCfg.code).toBe(ExitCode.internal);

    // Missing config.json still enforces defaults
    unlinkSync(join(repo, 'tooling/doc-harness/config.json'));
    const missingCfg = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'CLAUDE.md'),
    });
    expect(missingCfg.code).toBe(ExitCode.internal);

    // Non-file config.json (directory) still enforces defaults
    mkdirSync(join(repo, 'tooling/doc-harness/config.json'));
    const dirCfg = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'lefthook.yml'),
    });
    expect(dirCfg.code).toBe(ExitCode.internal);
  });

  it('normalizes relative, .., case-insensitive, Windows backslash, and outside-repo paths', async () => {
    const cases: readonly (readonly [string, string])[] = [
      ['./AGENTS.md', 'AGENTS.md'],
      ['docs/../AGENTS.md', 'AGENTS.md'],
      ['docs/draft-policies/../policies/registry.json', 'docs/policies/registry.json'],
      ['agents.md', 'agents.md'],
      ['DOCS/POLICIES/Registry.JSON', 'DOCS/POLICIES/Registry.JSON'],
      ['docs\\policies\\registry.json', 'docs/policies/registry.json'],
      ['.github\\workflows\\check.yml', '.github/workflows/check.yml'],
    ];

    for (const [rawPath, expectedMatch] of cases) {
      const res = await runHook(['guard', '--agent', 'codex'], {
        stdin: payloadFor('codex', rawPath),
      });
      expect(res.code).toBe(ExitCode.internal);
      expect(res.err).toContain(expectedMatch);
    }

    const outsideAbs = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', join(workspace, 'outside', 'AGENTS.md')),
    });
    expect(outsideAbs).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const outsideRel = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', '../outside/AGENTS.md'),
    });
    expect(outsideRel).toEqual({ code: ExitCode.ok, out: '', err: '' });
  });

  it('resolves symlinks, chained symlinks, loops, dangling symlinks, new files under symlinked dirs, and protected symlinks escaping repo', async () => {
    mkdirSync(join(repo, 'safe'), { recursive: true });
    writeFile(repo, 'docs/policies/target.md', '# target\n');

    // Direct file symlink -> protected file
    symlinkSync('../docs/policies/target.md', join(repo, 'safe/file-link.md'));
    const fileLink = await runHook(['guard', '--agent', 'gemini'], {
      stdin: payloadFor('gemini', 'safe/file-link.md'),
    });
    expect(fileLink.code).toBe(ExitCode.internal);
    expect(fileLink.err).toContain('docs/policies/target.md');

    // Chained symlinks -> protected file
    symlinkSync('file-link.md', join(repo, 'safe/chain-link.md'));
    const chainLink = await runHook(['guard', '--agent', 'gemini'], {
      stdin: payloadFor('gemini', 'safe/chain-link.md'),
    });
    expect(chainLink.code).toBe(ExitCode.internal);
    expect(chainLink.err).toContain('docs/policies/target.md');

    // Dangling symlink -> non-existent file inside protected dir
    symlinkSync('../docs/policies/not-yet.md', join(repo, 'safe/dangling.md'));
    const dangling = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'safe/dangling.md'),
    });
    expect(dangling.code).toBe(ExitCode.internal);
    expect(dangling.err).toContain('docs/policies/not-yet.md');

    // Symlinked directory -> new nested non-existent file inside protected dir
    symlinkSync('../docs/policies', join(repo, 'safe/dirlink'));
    const underDirLink = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'safe/dirlink/new-sub/new-file.md'),
    });
    expect(underDirLink.code).toBe(ExitCode.internal);
    expect(underDirLink.err).toContain('docs/policies/new-sub/new-file.md');

    // Symlink loop -> fail-closed block (exit 2 for Codex/Gemini, ask JSON for Claude, allow when DH_ALLOW_PROTECTED=1) (P07k)
    symlinkSync('loop-b.md', join(repo, 'safe/loop-a.md'));
    symlinkSync('loop-a.md', join(repo, 'safe/loop-b.md'));
    const loopLogPath = join(workspace, 'logs', 'loop-block.jsonl');
    const loopRes = await runHook(['guard', '--agent', 'codex'], {
      env: { DH_HOOK_LOG: loopLogPath },
      stdin: payloadFor('codex', 'safe/loop-a.md'),
    });
    expect(loopRes.code).toBe(ExitCode.internal);
    expect(loopRes.out).toBe('');
    expect(loopRes.err).toContain('심볼릭 링크 해석 한도');
    expect(loopRes.err).toContain('safe/loop-a.md');
    expect(loopRes.err).toContain(HOOK_DENY_GUIDANCE);
    expect(readLogEntries(loopLogPath)[0]?.result).toBe('block');

    const loopGemini = await runHook(['guard', '--agent', 'gemini'], {
      stdin: payloadFor('gemini', 'safe/loop-a.md'),
    });
    expect(loopGemini.code).toBe(ExitCode.internal);
    expect(loopGemini.out).toBe('');
    expect(loopGemini.err).toContain('심볼릭 링크 해석 한도');

    const loopClaudeLogPath = join(workspace, 'logs', 'loop-claude-ask.jsonl');
    const loopClaude = await runHook(['guard', '--agent', 'claude'], {
      env: { DH_HOOK_LOG: loopClaudeLogPath },
      stdin: payloadFor('claude', 'safe/loop-a.md'),
    });
    expect(loopClaude.code).toBe(ExitCode.ok);
    expect(loopClaude.err).toBe('');
    expect(loopClaude.out.trimEnd().includes('\n')).toBe(false);
    expect(JSON.parse(loopClaude.out)).toMatchObject({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
      },
    });
    expect(loopClaude.out).toContain('심볼릭 링크 해석 한도');
    expect(loopClaude.out).toContain('safe/loop-a.md');
    expect(readLogEntries(loopClaudeLogPath)[0]?.result).toBe('ask');

    const loopAllowed = await runHook(['guard', '--agent', 'codex'], {
      env: { DH_ALLOW_PROTECTED: '1' },
      stdin: payloadFor('codex', 'safe/loop-a.md'),
    });
    expect(loopAllowed).toEqual({ code: ExitCode.ok, out: '', err: '' });

    // Multi-path apply_patch with symlink loop + protected path -> evaluates all paths and blocks with exit 2 (not non-blocking exit 1)
    const multiLoopPatch = [
      '*** Begin Patch',
      '*** Delete File: safe/loop-a.md',
      '*** Update File: AGENTS.md',
      '*** End Patch',
    ].join('\n');
    const multiLoopCodex = await runHook(['guard', '--agent', 'codex'], {
      stdin: JSON.stringify({ tool_name: 'apply_patch', tool_input: { command: multiLoopPatch } }),
    });
    expect(multiLoopCodex.code).toBe(ExitCode.internal);
    expect(multiLoopCodex.out).toBe('');
    expect(multiLoopCodex.err).toContain('AGENTS.md');
    expect(multiLoopCodex.err).toContain('safe/loop-a.md');
    expect(multiLoopCodex.err).toContain('심볼릭 링크 해석 한도');

    const multiLoopClaude = await runHook(['guard', '--agent', 'claude'], {
      stdin: JSON.stringify({
        tool_name: 'MultiEdit',
        tool_input: {
          edits: [{ file_path: 'safe/loop-a.md' }, { file_path: 'AGENTS.md' }],
        },
      }),
    });
    expect(multiLoopClaude.code).toBe(ExitCode.ok);
    expect(multiLoopClaude.err).toBe('');
    expect(JSON.parse(multiLoopClaude.out)).toMatchObject({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
      },
    });
    expect(multiLoopClaude.out).toContain('AGENTS.md');
    expect(multiLoopClaude.out).toContain('safe/loop-a.md');

    // Circular symlink inside protected path (docs/policies/loop-a.md) -> real block (exit 2 / ask), never non-blocking exit 1
    symlinkSync('loop-b.md', join(repo, 'docs/policies/loop-a.md'));
    symlinkSync('loop-a.md', join(repo, 'docs/policies/loop-b.md'));
    const protectedLoopCodex = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'docs/policies/loop-a.md'),
    });
    expect(protectedLoopCodex.code).toBe(ExitCode.internal);
    expect(protectedLoopCodex.out).toBe('');
    expect(protectedLoopCodex.err).toContain('docs/policies/loop-a.md');

    const protectedLoopClaude = await runHook(['guard', '--agent', 'claude'], {
      stdin: payloadFor('claude', 'docs/policies/loop-a.md'),
    });
    expect(protectedLoopClaude.code).toBe(ExitCode.ok);
    expect(protectedLoopClaude.err).toBe('');
    expect(protectedLoopClaude.out).toContain('"permissionDecision":"ask"');
    expect(protectedLoopClaude.out).toContain('docs/policies/loop-a.md');

    // Intermediate directory symlink loop (noFollowAbs also hits SymlinkResolutionError)
    symlinkSync('dir-loop-b', join(repo, 'safe/dir-loop-a'));
    symlinkSync('dir-loop-a', join(repo, 'safe/dir-loop-b'));
    const dirLoopCodex = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'safe/dir-loop-a/file.md'),
    });
    expect(dirLoopCodex.code).toBe(ExitCode.internal);
    expect(dirLoopCodex.out).toBe('');
    expect(dirLoopCodex.err).toContain('심볼릭 링크 해석 한도');

    // payload.cwd itself is a symlink loop -> fail-closed block (exit 2 for Codex/Gemini, ask for Claude, allow with DH_ALLOW_PROTECTED=1)
    const cwdLoopCodex = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'docs/README.md', join(repo, 'safe/dir-loop-a')),
    });
    expect(cwdLoopCodex.code).toBe(ExitCode.internal);
    expect(cwdLoopCodex.out).toBe('');
    expect(cwdLoopCodex.err).toContain('심볼릭 링크 해석 한도');

    const cwdLoopClaude = await runHook(['guard', '--agent', 'claude'], {
      stdin: payloadFor('claude', 'docs/README.md', join(repo, 'safe/dir-loop-a')),
    });
    expect(cwdLoopClaude.code).toBe(ExitCode.ok);
    expect(cwdLoopClaude.err).toBe('');
    expect(cwdLoopClaude.out).toContain('"permissionDecision":"ask"');

    const cwdLoopAllowed = await runHook(['guard', '--agent', 'codex'], {
      env: { DH_ALLOW_PROTECTED: '1' },
      stdin: payloadFor('codex', 'docs/README.md', join(repo, 'safe/dir-loop-a')),
    });
    expect(cwdLoopAllowed).toEqual({ code: ExitCode.ok, out: '', err: '' });

    // Protected symlink pointing outside repo -> still caught by logical path (relative & absolute)
    const outsideTarget = join(workspace, 'outside-target.md');
    writeFileSync(outsideTarget, 'outside\n', 'utf8');
    symlinkSync(outsideTarget, join(repo, 'docs/policies/escape.md'));
    const escapeRel = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'docs/policies/escape.md'),
    });
    expect(escapeRel.code).toBe(ExitCode.internal);
    expect(escapeRel.err).toContain('docs/policies/escape.md');

    const escapeAbs = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', join(repo, 'docs/policies/escape.md')),
    });
    expect(escapeAbs.code).toBe(ExitCode.internal);
    expect(escapeAbs.err).toContain('docs/policies/escape.md');
  });

  it('blocks POSIX symlink/.. traversal, deep dangling symlink chains, and intermediate dangling directory symlinks', async () => {
    mkdirSync(join(repo, 'safe'), { recursive: true });
    mkdirSync(join(repo, 'docs/policies/sub'), { recursive: true });
    mkdirSync(join(repo, '.claude'), { recursive: true });

    // P07a/P07b: <symlink>/../<protected> (existing & new file)
    symlinkSync('../docs/policies/sub', join(repo, 'safe/dirlink'));
    const dotdotExisting = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'safe/dirlink/../registry.json'),
    });
    expect(dotdotExisting.code).toBe(ExitCode.internal);
    expect(dotdotExisting.err).toContain('docs/policies/registry.json');

    const dotdotNew = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'safe/dirlink/../created-via-dotdot.md'),
    });
    expect(dotdotNew.code).toBe(ExitCode.internal);
    expect(dotdotNew.err).toContain('docs/policies/created-via-dotdot.md');

    // P07c: docs/link-to-claude/../AGENTS.md
    symlinkSync('../.claude', join(repo, 'docs/link-to-claude'));
    const dotdotAgents = await runHook(['guard', '--agent', 'claude'], {
      stdin: payloadFor('claude', 'docs/link-to-claude/../AGENTS.md'),
    });
    expect(dotdotAgents.code).toBe(ExitCode.ok);
    expect(dotdotAgents.out).toContain('"permissionDecision":"ask"');
    expect(dotdotAgents.out).toContain('AGENTS.md');

    // P07d: external symlink -> repo subdir then ../<protected>
    const extLink = join(workspace, 'ext-link');
    symlinkSync(join(repo, 'docs/policies/sub'), extLink);
    const extDotdot = await runHook(['guard', '--agent', 'gemini'], {
      stdin: payloadFor('gemini', `${extLink}/../registry.json`),
    });
    expect(extDotdot.code).toBe(ExitCode.internal);
    expect(extDotdot.err).toContain('docs/policies/registry.json');

    // P08b: 18-hop and 40-hop dangling symlink chains -> protected path
    mkdirSync(join(repo, 'safe/chain'), { recursive: true });
    for (let i = 1; i <= 39; i += 1) {
      symlinkSync(`n${String(i + 1)}`, join(repo, 'safe/chain', `n${String(i)}`));
    }
    symlinkSync('../../docs/policies/created-via-40-hops.md', join(repo, 'safe/chain/n40'));
    const deepChain18 = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'safe/chain/n23'),
    });
    expect(deepChain18.code).toBe(ExitCode.internal);
    expect(deepChain18.err).toContain('docs/policies/created-via-40-hops.md');

    const deepChain40 = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'safe/chain/n1'),
    });
    expect(deepChain40.code).toBe(ExitCode.internal);
    expect(deepChain40.err).toContain('docs/policies/created-via-40-hops.md');

    // P08d: exact 64-hop dangling chain still resolves without consuming baseDir symlinks (e.g. /var -> /private/var),
    // while 65 hops fails closed with exit 1 ('error').
    mkdirSync(join(repo, 'safe/chain64'), { recursive: true });
    for (let i = 1; i <= 63; i += 1) {
      symlinkSync(`h${String(i + 1)}`, join(repo, 'safe/chain64', `h${String(i)}`));
    }
    symlinkSync('../../docs/policies/created-via-64-hops.md', join(repo, 'safe/chain64/h64'));
    const exact64 = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'safe/chain64/h1'),
    });
    expect(exact64.code).toBe(ExitCode.internal);
    expect(exact64.err).toContain('docs/policies/created-via-64-hops.md');

    symlinkSync('h1', join(repo, 'safe/chain64/h0'));
    const over64LogPath = join(workspace, 'logs', 'over64-block.jsonl');
    const over64 = await runHook(['guard', '--agent', 'codex'], {
      env: { DH_HOOK_LOG: over64LogPath },
      stdin: payloadFor('codex', 'safe/chain64/h0'),
    });
    expect(over64.code).toBe(ExitCode.internal);
    expect(over64.out).toBe('');
    expect(over64.err).toContain('심볼릭 링크 해석 한도');
    expect(over64.err).toContain(HOOK_DENY_GUIDANCE);
    expect(readLogEntries(over64LogPath)[0]?.result).toBe('block');

    const over64Claude = await runHook(['guard', '--agent', 'claude'], {
      stdin: payloadFor('claude', 'safe/chain64/h0'),
    });
    expect(over64Claude.code).toBe(ExitCode.ok);
    expect(over64Claude.err).toBe('');
    expect(over64Claude.out).toContain('"permissionDecision":"ask"');
    expect(over64Claude.out).toContain('safe/chain64/h0');

    const over64Allowed = await runHook(['guard', '--agent', 'gemini'], {
      env: { DH_ALLOW_PROTECTED: '1' },
      stdin: payloadFor('gemini', 'safe/chain64/h0'),
    });
    expect(over64Allowed).toEqual({ code: ExitCode.ok, out: '{}\n', err: '' });

    // P07n_fixed: payload.cwd containing <symlink>/.. resolves physically before resolving relative file_path
    const cwdDotdotAbs = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'registry.json', `${repo}/safe/dirlink/..`),
    });
    expect(cwdDotdotAbs.code).toBe(ExitCode.internal);
    expect(cwdDotdotAbs.err).toContain('docs/policies/registry.json');

    const cwdDotdotRel = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'registry.json', 'safe/dirlink/..'),
    });
    expect(cwdDotdotRel.code).toBe(ExitCode.internal);
    expect(cwdDotdotRel.err).toContain('docs/policies/registry.json');

    // P07l / P07m: POSIX symlinks with literal backslash in name or readlink target
    if (process.platform !== 'win32') {
      symlinkSync('../AGENTS.md', join(repo, 'safe', 'bs\\link'));
      const bsLink = await runHook(['guard', '--agent', 'codex'], {
        stdin: payloadFor('codex', 'safe/bs\\link'),
      });
      expect(bsLink.code).toBe(ExitCode.internal);
      expect(bsLink.err).toContain('AGENTS.md');

      symlinkSync('../docs/policies', join(repo, 'safe', 'bs\\dir'));
      const bsDirReg = await runHook(['guard', '--agent', 'gemini'], {
        stdin: payloadFor('gemini', 'safe/bs\\dir/registry.json'),
      });
      expect(bsDirReg.code).toBe(ExitCode.internal);
      expect(bsDirReg.err).toContain('docs/policies/registry.json');

      const bsDirNew = await runHook(['guard', '--agent', 'codex'], {
        stdin: payloadFor('codex', 'safe/bs\\dir/created-via-bs.md'),
      });
      expect(bsDirNew.code).toBe(ExitCode.internal);
      expect(bsDirNew.err).toContain('docs/policies/created-via-bs.md');

      symlinkSync('../docs', join(repo, 'safe', 'bs\\docs'));
      const bsDirDotdot = await runHook(['guard', '--agent', 'claude'], {
        stdin: payloadFor('claude', 'safe/bs\\docs/../AGENTS.md'),
      });
      expect(bsDirDotdot.code).toBe(ExitCode.ok);
      expect(bsDirDotdot.out).toContain('"permissionDecision":"ask"');
      expect(bsDirDotdot.out).toContain('AGENTS.md');

      symlinkSync('bs\\link', join(repo, 'safe', 'norm-to-bs'));
      const normToBs = await runHook(['guard', '--agent', 'codex'], {
        stdin: payloadFor('codex', 'safe/norm-to-bs'),
      });
      expect(normToBs.code).toBe(ExitCode.internal);
      expect(normToBs.err).toContain('AGENTS.md');
    }

    // win32 platform mode normalizes backslashes directly
    const win32Backslash = await runHook(['guard', '--agent', 'codex'], {
      deps: { platform: 'win32' },
      stdin: payloadFor('codex', 'docs\\policies\\registry.json'),
    });
    expect(win32Backslash.code).toBe(ExitCode.internal);
    expect(win32Backslash.err).toContain('docs/policies/registry.json');

    // P09: intermediate dangling directory symlink -> non-existent subdir inside protected path
    symlinkSync('../docs/policies/not-yet-dir', join(repo, 'safe/dangling-dir'));
    const danglingDirChild = await runHook(['guard', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'safe/dangling-dir/new.md'),
    });
    expect(danglingDirChild.code).toBe(ExitCode.internal);
    expect(danglingDirChild.err).toContain('docs/policies/not-yet-dir/new.md');
  });

  it('normalizes protectedPaths patterns (./, /, trailing /), NFC/NFD Unicode paths, and ~/ HOME prefix', async () => {
    writeFile(
      repo,
      'tooling/doc-harness/config.json',
      JSON.stringify({
        ...defaultConfig,
        protectedPaths: [
          './dot-secret/**',
          '/slash-secret/**',
          'trail-secret/',
          './nested/./sub/',
          '/',
          './',
          '정책/**',
          '규칙/**'.normalize('NFD'),
        ],
      }),
    );

    for (const target of [
      'dot-secret/token.txt',
      'dot-secret',
      'slash-secret/key.pem',
      'slash-secret',
      'trail-secret/a/b.txt',
      'trail-secret',
      'nested/sub/file.txt',
      '정책/신규.md'.normalize('NFD'),
      '규칙/신규.md'.normalize('NFC'),
    ]) {
      const blocked = await runHook(['guard', '--agent', 'codex'], {
        stdin: payloadFor('codex', target),
      });
      expect(blocked.code).toBe(ExitCode.internal);
    }

    // ~/ expansion using io.env.HOME
    const tildeBlocked = await runHook(['guard', '--agent', 'codex'], {
      env: { HOME: workspace },
      stdin: payloadFor('codex', '~/repo/AGENTS.md'),
    });
    expect(tildeBlocked.code).toBe(ExitCode.internal);
    expect(tildeBlocked.err).toContain('AGENTS.md');

    const tildeOnly = await runHook(['guard', '--agent', 'codex'], {
      env: { HOME: repo },
      stdin: payloadFor('codex', '~'),
    });
    expect(tildeOnly).toEqual({ code: ExitCode.ok, out: '', err: '' });

    // Unset HOME does not crash or match
    const noHome = await runHook(['guard', '--agent', 'codex'], {
      env: { HOME: '' },
      stdin: payloadFor('codex', '~/repo/AGENTS.md'),
    });
    expect(noHome).toEqual({ code: ExitCode.ok, out: '', err: '' });
  });

  it('handles Codex apply_patch Add/Update/Delete/Move and Claude MultiEdit/NotebookEdit', async () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File: docs/README.md',
      '+hello',
      '*** Update File: docs/draft-policies/a.md',
      '*** Move to: docs/policies/moved.md',
      '*** Delete File: .gitattributes',
      '*** End Patch',
    ].join('\n');

    const codexPatch = await runHook(['guard', '--agent', 'codex'], {
      stdin: JSON.stringify({ tool_name: 'apply_patch', tool_input: patch }),
    });
    expect(codexPatch.code).toBe(ExitCode.internal);
    expect(codexPatch.err).toContain('docs/policies/moved.md');
    expect(codexPatch.err).toContain('.gitattributes');
    expect(codexPatch.err).not.toContain('docs/README.md');

    const claudeMulti = await runHook(['guard', '--agent', 'claude'], {
      stdin: JSON.stringify({
        tool_name: 'MultiEdit',
        tool_input: {
          edits: [{ file_path: 'docs/README.md' }, { file_path: 'CLAUDE.md' }],
        },
      }),
    });
    expect(claudeMulti.code).toBe(ExitCode.ok);
    expect(claudeMulti.out).toContain('"permissionDecision":"ask"');
    expect(claudeMulti.out).toContain('CLAUDE.md');

    const claudeNotebook = await runHook(['guard', '--agent', 'claude'], {
      stdin: JSON.stringify({
        tool_name: 'NotebookEdit',
        tool_input: { notebook_path: '.claude/notes.ipynb' },
      }),
    });
    expect(claudeNotebook.code).toBe(ExitCode.ok);
    expect(claudeNotebook.out).toContain('.claude/notes.ipynb');
  });

  it('bypasses protected paths when DH_ALLOW_PROTECTED=1', async () => {
    const logPath = join(workspace, 'logs', 'allow-protected.jsonl');
    const res = await runHook(['guard', '--agent', 'codex'], {
      env: { DH_ALLOW_PROTECTED: '1', DH_HOOK_LOG: logPath },
      stdin: payloadFor('codex', 'AGENTS.md'),
    });
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });
    expect(readLogEntries(logPath)[0]?.result).toBe('allow');

    const geminiRes = await runHook(['guard', '--agent', 'gemini'], {
      env: { DH_ALLOW_PROTECTED: '1' },
      stdin: payloadFor('gemini', 'AGENTS.md'),
    });
    expect(geminiRes).toEqual({ code: ExitCode.ok, out: '{}\n', err: '' });
  });

  it('resolves worktree cwd accurately even when GIT_* env vars are polluted', async () => {
    const wtDir = join(workspace, 'worktree-guard');
    git(repo, 'worktree', 'add', '-q', '-b', 'wt-branch', wtDir);
    writeFile(
      wtDir,
      'tooling/doc-harness/config.json',
      JSON.stringify({ ...defaultConfig, protectedPaths: ['wt-only/**'] }),
    );

    const pollutedEnv = {
      GIT_DIR: join(repo, '.git'),
      GIT_WORK_TREE: repo,
      GIT_INDEX_FILE: join(repo, '.git', 'index'),
      GIT_PREFIX: 'docs/',
    };

    const wtProtected = await runHook(['guard', '--agent', 'codex'], {
      cwd: repo,
      env: pollutedEnv,
      stdin: payloadFor('codex', 'wt-only/secret.txt', wtDir),
    });
    expect(wtProtected.code).toBe(ExitCode.internal);
    expect(wtProtected.err).toContain('wt-only/secret.txt');

    // Main repo does not have wt-only/** in its config
    const mainAllowed = await runHook(['guard', '--agent', 'codex'], {
      cwd: repo,
      env: pollutedEnv,
      stdin: payloadFor('codex', 'wt-only/secret.txt', repo),
    });
    expect(mainAllowed).toEqual({ code: ExitCode.ok, out: '', err: '' });
  });
});

describe('hook after-edit', () => {
  it('checks broken links and anchors only in the edited markdown file', async () => {
    writeFile(repo, 'docs/other-broken.md', '[missing](never-existed.md)\n');
    writeFile(repo, 'docs/clean.md', '# Clean\n\n[ok](#clean)\n');
    writeFile(repo, 'docs/edited.md', '# Edited\n\n[a](missing.md)\n[b](#no-such-heading)\n');

    const cleanRes = await runHook(['after-edit', '--agent', 'claude'], {
      stdin: payloadFor('claude', 'docs/clean.md'),
    });
    expect(cleanRes).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const brokenRes = await runHook(['after-edit', '--agent', 'claude'], {
      stdin: payloadFor('claude', 'DOCS/EDITED.MD'),
    });
    expect(brokenRes.code).toBe(ExitCode.internal);
    expect(brokenRes.out).toBe('');
    expect(brokenRes.err).toContain('docs/edited.md:3 broken-link');
    expect(brokenRes.err).toContain('docs/edited.md:4 broken-anchor');
    expect(brokenRes.err).not.toContain('docs/other-broken.md');

    // P07e: after-edit resolves symlink/.. to the actual markdown file
    mkdirSync(join(repo, 'safe'), { recursive: true });
    symlinkSync('../docs/policies', join(repo, 'safe/to-policies'));
    writeFile(repo, 'docs/broken-link-test.md', '# Broken\n\n[missing](nope.md)\n');
    const viaSymlinkDotdot = await runHook(['after-edit', '--agent', 'codex'], {
      stdin: payloadFor('codex', 'safe/to-policies/../broken-link-test.md'),
    });
    expect(viaSymlinkDotdot.code).toBe(ExitCode.internal);
    expect(viaSymlinkDotdot.err).toContain('docs/broken-link-test.md:3 broken-link');

    // P07o: after-edit resolves POSIX backslash symlink to broken markdown file
    if (process.platform !== 'win32') {
      writeFile(repo, 'docs/bs-broken.md', '# Broken BS\n\n[missing](nope.md)\n');
      symlinkSync('../docs/bs-broken.md', join(repo, 'safe', 'bs\\doc'));
      const viaBsSymlink = await runHook(['after-edit', '--agent', 'codex'], {
        stdin: payloadFor('codex', 'safe/bs\\doc'),
      });
      expect(viaBsSymlink.code).toBe(ExitCode.internal);
      expect(viaBsSymlink.err).toContain('docs/bs-broken.md:3 broken-link');
    }

    // Per-path symlink error isolation in after-edit: a circular symlink does not skip checking other valid paths
    symlinkSync('ae-loop-b.md', join(repo, 'safe/ae-loop-a.md'));
    symlinkSync('ae-loop-a.md', join(repo, 'safe/ae-loop-b.md'));
    const isolatedBroken = await runHook(['after-edit', '--agent', 'codex'], {
      stdin: JSON.stringify({
        tool_name: 'apply_patch',
        tool_input: {
          command: [
            '*** Begin Patch',
            '*** Delete File: safe/ae-loop-a.md',
            '*** Update File: docs/edited.md',
            '*** End Patch',
          ].join('\n'),
        },
      }),
    });
    expect(isolatedBroken.code).toBe(ExitCode.internal);
    expect(isolatedBroken.out).toBe('');
    expect(isolatedBroken.err).toContain('심볼릭 링크 해석 한도');
    expect(isolatedBroken.err).toContain('docs/edited.md:3 broken-link');

    const isolatedClean = await runHook(['after-edit', '--agent', 'gemini'], {
      stdin: JSON.stringify({
        tool_name: 'write_file',
        tool_input: { file_path: 'safe/ae-loop-a.md', path: 'docs/clean.md' },
      }),
    });
    expect(isolatedClean.code).toBe(ExitCode.ok);
    expect(isolatedClean.out).toBe('{}\n');
    expect(isolatedClean.err).toContain('심볼릭 링크 해석 한도');
  });

  it('runs policy, registry, reference, and lifecycle checks on policy/change edits and deduplicates problems', async () => {
    // 1. Broken link + policy violation in a policy markdown file
    const policyPath = 'docs/policies/greeting/greeting-format.md';
    const existing = readFileSync(join(repo, policyPath), 'utf8');
    writeFile(repo, policyPath, `${existing}\n[broken](nope.md)\npolicy:BAD_KEY\n`);

    const policyRes = await runHook(['after-edit', '--agent', 'codex'], {
      stdin: payloadFor('codex', policyPath),
    });
    expect(policyRes.code).toBe(ExitCode.internal);
    expect(policyRes.out).toBe('');
    expect(policyRes.err).toContain('broken-link');
    expect(policyRes.err).toContain('malformed-reference');

    // 2. Invalid registry.json
    writeFile(repo, 'docs/policies/registry.json', '{ invalid json');
    const regRes = await runHook(['after-edit', '--agent', 'gemini'], {
      stdin: payloadFor('gemini', 'docs/policies/registry.json'),
    });
    expect(regRes.code).toBe(ExitCode.internal);
    expect(regRes.err).toContain('docs/policies/registry.json:');
    expect(regRes.err).toContain('registry-invalid');

    // 3. Invalid config.json while editing change file still runs lifecycle checks cleanly
    writeFile(repo, 'tooling/doc-harness/config.json', '{ invalid');
    writeFile(repo, 'docs/changes/2026-12-05-add-ending/change.json', '{ invalid');
    const changeRes = await runHook(['after-edit', '--agent', 'claude'], {
      stdin: payloadFor('claude', 'docs/changes/2026-12-05-add-ending/change.json'),
    });
    expect(changeRes.code).toBe(ExitCode.internal);
    expect(changeRes.err).toContain('change-invalid');
  });

  it('triggers policy check even when a policy file is deleted, and skips excluded/code paths', async () => {
    const policyPath = 'docs/policies/greeting/greeting-format.md';
    unlinkSync(join(repo, policyPath));

    const deletedRes = await runHook(['after-edit', '--agent', 'codex'], {
      stdin: JSON.stringify({
        tool_name: 'apply_patch',
        tool_input: `*** Begin Patch\n*** Delete File: ${policyPath}\n*** End Patch`,
      }),
    });
    expect(deletedRes.code).toBe(ExitCode.internal);
    expect(deletedRes.err).toContain('missing-file');

    // Draft-policy edit triggers policy checks (unregistered file blocks, registered file passes)
    git(repo, 'checkout', '--', '.');
    const cleanDraftRes = await runHook(['after-edit', '--agent', 'claude'], {
      stdin: payloadFor('claude', 'docs/draft-policies/greeting/greeting-ending.md'),
    });
    expect(cleanDraftRes).toEqual({ code: ExitCode.ok, out: '', err: '' });

    writeFile(repo, 'docs/draft-policies/note.md', '# Draft\n');
    const unregisteredDraftRes = await runHook(['after-edit', '--agent', 'claude'], {
      stdin: payloadFor('claude', 'docs/draft-policies/note.md'),
    });
    expect(unregisteredDraftRes.code).toBe(ExitCode.internal);
    expect(unregisteredDraftRes.err).toContain('unregistered-file');
    unlinkSync(join(repo, 'docs/draft-policies/note.md'));

    // Excluded template/archive & code files do not trigger checks
    writeFile(repo, 'docs/policies/_template/bad.md', '[broken](missing.md)\n');
    writeFile(repo, 'docs/changes/archive/2026-01-01-old/bad.md', '[broken](missing.md)\n');
    writeFile(repo, 'src/app.ts', 'export const x = 1;\n');
    for (const rel of [
      'docs/policies/_template/bad.md',
      'docs/changes/archive/2026-01-01-old/bad.md',
      'src/app.ts',
    ]) {
      const skipped = await runHook(['after-edit', '--agent', 'claude'], {
        stdin: payloadFor('claude', rel),
      });
      expect(skipped).toEqual({ code: ExitCode.ok, out: '', err: '' });
    }
  });
});

describe('hook stop', () => {
  it('allows immediately when stop_hook_active is true even on a dirty failing repo', async () => {
    writeFile(repo, 'docs/broken.md', '[missing](nope.md)\n');
    const logPath = join(workspace, 'logs', 'stop-active.jsonl');
    const res = await runHook(['stop', '--agent', 'claude'], {
      env: { DH_HOOK_LOG: logPath },
      stdin: JSON.stringify({ stop_hook_active: true }),
      deps: { checkGitHooksWarning: () => [GIT_HOOKS_WARNING] },
    });
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });
    expect(readLogEntries(logPath)[0]?.result).toBe('allow');
  });

  it('allows immediately on a clean working tree without running checks', async () => {
    const res = await runHook(['stop', '--agent', 'codex'], {
      stdin: JSON.stringify({ cwd: repo }),
      deps: {
        checkGitHooksWarning: () => {
          throw new Error('should not run on clean tree');
        },
      },
    });
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });
  });

  it('passes dirty valid repo with or without doctor-git-hooks warning (warning does not block)', async () => {
    writeFile(repo, 'docs/clean-note.md', '# Clean\n');
    const logPath = join(workspace, 'logs', 'stop-pass.jsonl');

    const noWarn = await runHook(['stop', '--agent', 'claude'], {
      env: { DH_HOOK_LOG: logPath },
      stdin: JSON.stringify({}),
      deps: { checkGitHooksWarning: () => [] },
    });
    expect(noWarn).toEqual({ code: ExitCode.ok, out: '', err: '' });

    const withWarn = await runHook(['stop', '--agent', 'gemini'], {
      env: { DH_HOOK_LOG: logPath },
      stdin: JSON.stringify({}),
      deps: { checkGitHooksWarning: () => [GIT_HOOKS_WARNING] },
    });
    expect(withWarn.code).toBe(ExitCode.ok);
    expect(withWarn.out).toBe('{}\n');
    expect(withWarn.err).toContain('doctor-git-hooks');

    expect(readLogEntries(logPath).map((e) => [e.agent, e.result])).toEqual([
      ['claude', 'allow'],
      ['gemini', 'allow'],
    ]);
  });

  it('blocks (exit 2) on dirty failing check --fast, combining check stderr and optional git-hooks warning', async () => {
    writeFile(repo, 'docs/broken.md', '[missing](nope.md)\n');
    const logPath = join(workspace, 'logs', 'stop-fail.jsonl');

    const failNoWarn = await runHook(['stop', '--agent', 'codex'], {
      env: { DH_HOOK_LOG: logPath },
      stdin: JSON.stringify({}),
      deps: { checkGitHooksWarning: () => [] },
    });
    expect(failNoWarn.code).toBe(ExitCode.internal);
    expect(failNoWarn.out).toBe('');
    expect(failNoWarn.err).toContain('docs/broken.md:1 broken-link');
    expect(failNoWarn.err).not.toContain('doctor-git-hooks');

    const failWithWarn = await runHook(['stop', '--agent', 'claude'], {
      env: { DH_HOOK_LOG: logPath },
      stdin: JSON.stringify({}),
      deps: { checkGitHooksWarning: () => [GIT_HOOKS_WARNING] },
    });
    expect(failWithWarn.code).toBe(ExitCode.internal);
    expect(failWithWarn.out).toBe('');
    expect(failWithWarn.err).toContain('docs/broken.md:1 broken-link');
    expect(failWithWarn.err).toContain('doctor-git-hooks');

    expect(readLogEntries(logPath).map((e) => [e.agent, e.result])).toEqual([
      ['codex', 'block'],
      ['claude', 'block'],
    ]);
  });

  it('runs real default checkGitHooksWarning via hookCommand and respects worktree cwd under polluted GIT_* env', async () => {
    const wtDir = join(workspace, 'worktree-stop');
    git(repo, 'worktree', 'add', '-q', '-b', 'wt-stop-branch', wtDir);
    writeFile(wtDir, 'docs/wt-note.md', '# Note\n');

    const res = await runHook(['stop', '--agent', 'claude'], {
      cwd: repo,
      env: {
        GIT_DIR: join(repo, '.git'),
        GIT_WORK_TREE: repo,
        GIT_INDEX_FILE: join(repo, '.git', 'index'),
      },
      stdin: JSON.stringify({ cwd: realpathSync.native(wtDir) }),
    });
    expect(res.code).toBe(ExitCode.ok);
    expect(res.out).toBe('');
    expect(res.err).toContain('doctor-git-hooks');
  });
});

describe('DH_HOOK_LOG resilience', () => {
  it('writes single-line JSONL entries with ISO timestamps and warns without crashing if log path is unwritable', async () => {
    const logPath = join(workspace, 'nested', 'dir', 'hook.jsonl');
    const res = await runHook(['guard', '--agent', 'claude'], {
      env: { DH_HOOK_LOG: logPath },
      stdin: payloadFor('claude', 'docs/README.md'),
    });
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });
    const entries = readLogEntries(logPath);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      hook: 'guard',
      agent: 'claude',
      result: 'allow',
    });
    expect(Date.parse(entries[0]?.ts ?? '')).not.toBeNaN();

    // Unwritable log path: parent is a regular file
    const blockerFile = join(workspace, 'not-a-dir');
    writeFileSync(blockerFile, 'file', 'utf8');
    const badLogPath = join(blockerFile, 'hook.jsonl');
    const resUnwritable = await runHook(['guard', '--agent', 'claude'], {
      env: { DH_HOOK_LOG: badLogPath },
      stdin: payloadFor('claude', 'docs/README.md'),
    });
    expect(resUnwritable.code).toBe(ExitCode.ok);
    expect(resUnwritable.out).toBe('');
    expect(resUnwritable.err).toContain('dh: hook guard: 로그 기록 실패');
  });
});
