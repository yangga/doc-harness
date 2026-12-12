import { spawnSync } from 'node:child_process';
import { chmodSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  CLAUDE_SETTINGS_PATH,
  CODEX_HOOKS_PATH,
  GEMINI_SETTINGS_PATH,
  isRecord,
  type AgentName,
  type HookSubcommand,
} from '../../src/adapters/index.ts';
import { ExitCode } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { initCommand } from '../../src/commands/init.ts';
import { commitAll, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

interface HookCommandSet {
  readonly guard: string;
  readonly 'after-edit': string;
  readonly stop: string;
}

interface ShellResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface HookLogEntry {
  readonly ts: string;
  readonly hook: string;
  readonly agent: string;
  readonly result: string;
}

const AGENTS: readonly AgentName[] = ['claude', 'codex', 'gemini'];

function extractSingleHookCommand(configPath: string, eventName: string): string {
  const parsed: unknown = JSON.parse(readFileSync(configPath, 'utf8'));
  if (!isRecord(parsed) || !isRecord(parsed.hooks)) {
    throw new Error(`Missing hooks object in ${configPath}`);
  }
  const eventEntries = parsed.hooks[eventName];
  if (!Array.isArray(eventEntries) || eventEntries.length === 0) {
    throw new Error(`Missing hook event ${eventName} in ${configPath}`);
  }
  const firstEntry: unknown = eventEntries[0];
  if (!isRecord(firstEntry) || !Array.isArray(firstEntry.hooks) || firstEntry.hooks.length === 0) {
    throw new Error(`Missing nested hooks array for ${eventName} in ${configPath}`);
  }
  const firstHook: unknown = firstEntry.hooks[0];
  if (!isRecord(firstHook) || typeof firstHook.command !== 'string') {
    throw new Error(`Missing command string for ${eventName} in ${configPath}`);
  }
  return firstHook.command;
}

function readHookLog(logPath: string): readonly HookLogEntry[] {
  return readFileSync(logPath, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const parsed: unknown = JSON.parse(line);
      if (
        !isRecord(parsed) ||
        typeof parsed.ts !== 'string' ||
        typeof parsed.hook !== 'string' ||
        typeof parsed.agent !== 'string' ||
        typeof parsed.result !== 'string'
      ) {
        throw new Error(`Malformed hook log line: ${line}`);
      }
      return {
        ts: parsed.ts,
        hook: parsed.hook,
        agent: parsed.agent,
        result: parsed.result,
      };
    });
}

function guardPayload(agent: AgentName, cwd: string, targetPath: string): string {
  switch (agent) {
    case 'claude':
      return JSON.stringify({
        cwd,
        hook_event_name: 'PreToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: targetPath },
      });
    case 'codex':
      return JSON.stringify({
        cwd,
        hook_event_name: 'PreToolUse',
        tool_name: 'apply_patch',
        tool_input: {
          command: `*** Begin Patch\n*** Update File: ${targetPath}\n@@\n+probe\n*** End Patch`,
        },
      });
    case 'gemini':
      return JSON.stringify({
        cwd,
        hook_event_name: 'BeforeTool',
        tool_name: 'write_file',
        tool_input: { file_path: targetPath },
      });
  }
}

function afterEditPayload(agent: AgentName, cwd: string, targetPath: string): string {
  switch (agent) {
    case 'claude':
      return JSON.stringify({
        cwd,
        hook_event_name: 'PostToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: targetPath },
      });
    case 'codex':
      return JSON.stringify({
        cwd,
        hook_event_name: 'PostToolUse',
        tool_name: 'apply_patch',
        tool_input: {
          command: `*** Begin Patch\n*** Update File: ${targetPath}\n@@\n+[broken](missing.md)\n*** End Patch`,
        },
      });
    case 'gemini':
      return JSON.stringify({
        cwd,
        hook_event_name: 'AfterTool',
        tool_name: 'write_file',
        tool_input: { file_path: targetPath },
      });
  }
}

function stopPayload(agent: AgentName, cwd: string, stopHookActive: boolean): string {
  return JSON.stringify({
    cwd,
    hook_event_name: agent === 'gemini' ? 'AfterAgent' : 'Stop',
    stop_hook_active: stopHookActive,
  });
}

describe('adapter hook commands executed via sh -c against real bundled dh.mjs', () => {
  let workspace = '';
  let projDir = '';
  let hookLogPath = '';
  let commandsByAgent: Record<AgentName, HookCommandSet>;

  function runShCommand(
    command: string,
    stdinJson: string,
    extraEnv: Readonly<Record<string, string>> = {},
  ): ShellResult {
    const nodeBinDir = dirname(process.execPath);
    const existingPath = testEnv.PATH ?? '';
    const pathValue = existingPath === '' ? nodeBinDir : `${nodeBinDir}:${existingPath}`;
    const result = spawnSync('sh', ['-c', command], {
      cwd: projDir,
      env: {
        ...testEnv,
        PATH: pathValue,
        CLAUDE_PROJECT_DIR: projDir,
        GEMINI_PROJECT_DIR: projDir,
        DH_HOOK_LOG: hookLogPath,
        ...extraEnv,
      },
      input: stdinJson,
      encoding: 'utf8',
    });
    if (result.error !== undefined) {
      throw result.error;
    }
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
    };
  }

  beforeAll(async () => {
    workspace = makeTempDir();
    const tmpBundle = join(workspace, 'dh.mjs');
    await build({
      entryPoints: [join(process.cwd(), 'src/main.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      charset: 'utf8',
      banner: { js: '#!/usr/bin/env node' },
      outfile: tmpBundle,
      define: {
        __DH_VERSION__: JSON.stringify('0.1.0-sh-test'),
        __DH_SOURCE_COMMIT__: JSON.stringify('0000000000000000000000000000000000000000'),
      },
    });
    chmodSync(tmpBundle, 0o755);

    projDir = join(workspace, 'proj');
    hookLogPath = join(workspace, 'hook-sh.log.jsonl');

    let initErr = '';
    const io: Io = {
      cwd: workspace,
      env: { ...testEnv },
      stdout: () => undefined,
      stderr: (chunk) => {
        initErr += chunk;
      },
      bundlePath: tmpBundle,
    };
    const code = await initCommand(['proj'], io);
    if (code !== ExitCode.ok) {
      throw new Error(`initCommand failed (${String(code)}): ${initErr}`);
    }
    commitAll(projDir, 'initial harness setup');

    commandsByAgent = {
      claude: {
        guard: extractSingleHookCommand(join(projDir, CLAUDE_SETTINGS_PATH), 'PreToolUse'),
        'after-edit': extractSingleHookCommand(join(projDir, CLAUDE_SETTINGS_PATH), 'PostToolUse'),
        stop: extractSingleHookCommand(join(projDir, CLAUDE_SETTINGS_PATH), 'Stop'),
      },
      codex: {
        guard: extractSingleHookCommand(join(projDir, CODEX_HOOKS_PATH), 'PreToolUse'),
        'after-edit': extractSingleHookCommand(join(projDir, CODEX_HOOKS_PATH), 'PostToolUse'),
        stop: extractSingleHookCommand(join(projDir, CODEX_HOOKS_PATH), 'Stop'),
      },
      gemini: {
        guard: extractSingleHookCommand(join(projDir, GEMINI_SETTINGS_PATH), 'BeforeTool'),
        'after-edit': extractSingleHookCommand(join(projDir, GEMINI_SETTINGS_PATH), 'AfterTool'),
        stop: extractSingleHookCommand(join(projDir, GEMINI_SETTINGS_PATH), 'AfterAgent'),
      },
    };
  }, 20_000);

  afterAll(() => {
    if (workspace !== '') {
      removeDir(workspace);
    }
  });

  it('executes all 9 generated adapter hook commands end-to-end via sh -c and records DH_HOOK_LOG', () => {
    const expectedLogSequence: {
      readonly hook: HookSubcommand;
      readonly agent: AgentName;
      readonly result: 'allow' | 'ask' | 'block';
    }[] = [];

    // 1. guard on protected path (AGENTS.md)
    for (const agent of AGENTS) {
      const res = runShCommand(
        commandsByAgent[agent].guard,
        guardPayload(agent, projDir, 'AGENTS.md'),
      );
      if (agent === 'claude') {
        expect(res.status).toBe(0);
        expect(res.stderr).toBe('');
        const lines = res.stdout.trim().split('\n');
        expect(lines).toHaveLength(1);
        const parsed: unknown = JSON.parse(res.stdout);
        expect(isRecord(parsed)).toBe(true);
        if (isRecord(parsed) && isRecord(parsed.hookSpecificOutput)) {
          expect(parsed.hookSpecificOutput.permissionDecision).toBe('ask');
        } else {
          throw new Error(`Expected hookSpecificOutput for Claude: ${res.stdout}`);
        }
        expectedLogSequence.push({ hook: 'guard', agent, result: 'ask' });
      } else {
        expect(res.status).toBe(2);
        expect(res.stdout).toBe('');
        expect(res.stderr).toContain('AGENTS.md');
        expect(res.stderr).not.toContain('"ask"');
        expect(res.stderr).not.toContain('permissionDecision');
        expectedLogSequence.push({ hook: 'guard', agent, result: 'block' });
      }
    }

    // 2. guard on non-protected path (docs/README.md)
    for (const agent of AGENTS) {
      const res = runShCommand(
        commandsByAgent[agent].guard,
        guardPayload(agent, projDir, 'docs/README.md'),
      );
      expect(res.status).toBe(0);
      expect(res.stdout).toBe(agent === 'gemini' ? '{}\n' : '');
      expectedLogSequence.push({ hook: 'guard', agent, result: 'allow' });
    }

    // 3. guard on protected path with DH_ALLOW_PROTECTED=1
    for (const agent of AGENTS) {
      const res = runShCommand(
        commandsByAgent[agent].guard,
        guardPayload(agent, projDir, 'AGENTS.md'),
        { DH_ALLOW_PROTECTED: '1' },
      );
      expect(res.status).toBe(0);
      expect(res.stdout).toBe(agent === 'gemini' ? '{}\n' : '');
      expectedLogSequence.push({ hook: 'guard', agent, result: 'allow' });
    }

    // 4. after-edit after introducing a broken link in docs/README.md
    writeFile(projDir, 'docs/README.md', '# Docs\n\n[broken](missing.md)\n');
    for (const agent of AGENTS) {
      const res = runShCommand(
        commandsByAgent[agent]['after-edit'],
        afterEditPayload(agent, projDir, 'docs/README.md'),
      );
      expect(res.status).toBe(2);
      expect(res.stdout).toBe('');
      expect(res.stderr).toContain('broken-link');
      expectedLogSequence.push({ hook: 'after-edit', agent, result: 'block' });
    }

    // 5. stop on dirty + broken tree, then with stop_hook_active=true
    for (const agent of AGENTS) {
      const blocked = runShCommand(commandsByAgent[agent].stop, stopPayload(agent, projDir, false));
      expect(blocked.status).toBe(2);
      expect(blocked.stdout).toBe('');
      expect(blocked.stderr).toContain('broken-link');
      expectedLogSequence.push({ hook: 'stop', agent, result: 'block' });

      const reentrant = runShCommand(
        commandsByAgent[agent].stop,
        stopPayload(agent, projDir, true),
      );
      expect(reentrant.status).toBe(0);
      expect(reentrant.stdout).toBe(agent === 'gemini' ? '{}\n' : '');
      expectedLogSequence.push({ hook: 'stop', agent, result: 'allow' });
    }

    // 6. Verify DH_HOOK_LOG recorded every single invocation accurately
    const logEntries = readHookLog(hookLogPath);
    expect(logEntries).toHaveLength(expectedLogSequence.length);
    for (let index = 0; index < expectedLogSequence.length; index += 1) {
      const actual = logEntries[index];
      const expected = expectedLogSequence[index];
      expect(actual).toBeDefined();
      expect(expected).toBeDefined();
      if (actual !== undefined && expected !== undefined) {
        expect(actual.hook).toBe(expected.hook);
        expect(actual.agent).toBe(expected.agent);
        expect(actual.result).toBe(expected.result);
        expect(Number.isNaN(Date.parse(actual.ts))).toBe(false);
      }
    }
  }, 20_000);
});
