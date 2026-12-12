import { accessSync, constants, mkdirSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import {
  assert,
  assertContains,
  assertEqual,
  assertExit,
  assertNotContains,
  assertRule,
  git,
  gitRaw,
  isRecord,
  isolatedEnv,
  readJsonRecord,
  readText,
  runCommand,
  runInstalledDh,
  runSh,
  runStep,
  writeText,
  type E2eContext,
} from './helpers.ts';

type AgentName = 'claude' | 'codex' | 'gemini';

interface AgentHookCommands {
  readonly guard: string;
  readonly afterEdit: string;
  readonly stop: string;
}

type LefthookAvailability =
  | { readonly available: true; readonly binaryPath: string }
  | { readonly available: false; readonly skipped: true; readonly reason: string };

const EXPECTED_COVERAGE_COUNT = 63;

function assertSelftestOutput(stdout: string, label: string): void {
  const lines = stdout.split(/\r?\n/).filter((line) => line !== '');
  const failLines = lines.filter((line) => line.startsWith('FAIL '));
  assertEqual(failLines, [], `${label}: expected no FAIL lines`);

  const coveragePassLines = lines.filter((line) => line.startsWith('PASS coverage:'));
  assertEqual(
    coveragePassLines.length,
    EXPECTED_COVERAGE_COUNT,
    `${label}: expected ${String(EXPECTED_COVERAGE_COUNT)} PASS coverage:<id> lines`,
  );

  const summaryLine = lines[lines.length - 1] ?? '';
  assert(
    /^selftest: \d+ passed, 0 failed$/.test(summaryLine),
    `${label}: expected summary ending in "0 failed", got ${JSON.stringify(summaryLine)}`,
  );
}

function extractLefthookCommands(
  content: string,
): Readonly<Record<'pre-commit' | 'pre-push', string>> {
  let currentHook: 'pre-commit' | 'pre-push' | null = null;
  let preCommit: string | undefined;
  let prePush: string | undefined;

  for (const rawLine of content.split(/\r?\n/)) {
    if (/^pre-commit\s*:/.test(rawLine)) {
      currentHook = 'pre-commit';
      continue;
    }
    if (/^pre-push\s*:/.test(rawLine)) {
      currentHook = 'pre-push';
      continue;
    }
    if (/^\S/.test(rawLine)) {
      currentHook = null;
      continue;
    }
    const runMatch = /^\s+run:\s*(.+?)\s*$/.exec(rawLine);
    const cmd = runMatch?.[1];
    if (cmd !== undefined && currentHook === 'pre-commit') {
      preCommit = cmd;
    } else if (cmd !== undefined && currentHook === 'pre-push') {
      prePush = cmd;
    }
  }

  if (preCommit === undefined || prePush === undefined) {
    throw new Error(
      `Failed to extract pre-commit/pre-push run commands from lefthook.yml (pre-commit=${String(preCommit)}, pre-push=${String(prePush)})`,
    );
  }
  return { 'pre-commit': preCommit, 'pre-push': prePush };
}

function extractWorkflowDhCommands(content: string): Readonly<Record<'check' | 'gate', string>> {
  let inJobs = false;
  let currentJob: 'check' | 'gate' | null = null;
  let checkCmd: string | undefined;
  let gateCmd: string | undefined;

  for (const rawLine of content.split(/\r?\n/)) {
    if (/^jobs\s*:/.test(rawLine)) {
      inJobs = true;
      currentJob = null;
      continue;
    }
    if (/^\S/.test(rawLine)) {
      inJobs = false;
      currentJob = null;
      continue;
    }
    if (!inJobs) continue;

    const jobMatch = /^ {2}([a-zA-Z0-9_-]+)\s*:/.exec(rawLine);
    if (jobMatch?.[1] !== undefined) {
      const jobName = jobMatch[1];
      currentJob = jobName === 'check' || jobName === 'gate' ? jobName : null;
      continue;
    }

    const runMatch = /^\s+-\s*run:\s*(.+?)\s*$/.exec(rawLine);
    const cmd = runMatch?.[1];
    if (cmd?.includes('dh.mjs') === true) {
      if (currentJob === 'check') checkCmd = cmd;
      if (currentJob === 'gate') gateCmd = cmd;
    }
  }

  if (checkCmd === undefined || gateCmd === undefined) {
    throw new Error(
      `Failed to extract check/gate dh.mjs commands from .github/workflows/check.yml (check=${String(checkCmd)}, gate=${String(gateCmd)})`,
    );
  }
  return { check: checkCmd, gate: gateCmd };
}

function extractJsonHookCommand(projectDir: string, relPath: string, eventName: string): string {
  const root = readJsonRecord(projectDir, relPath);
  if (!isRecord(root.hooks)) {
    throw new Error(`Missing hooks object in ${relPath}`);
  }
  const eventList = root.hooks[eventName];
  if (!Array.isArray(eventList) || eventList.length === 0) {
    throw new Error(`Missing hook event ${eventName} in ${relPath}`);
  }
  const firstEntry: unknown = eventList[0];
  if (!isRecord(firstEntry) || !Array.isArray(firstEntry.hooks) || firstEntry.hooks.length === 0) {
    throw new Error(`Missing nested hooks array for ${eventName} in ${relPath}`);
  }
  const firstHook: unknown = firstEntry.hooks[0];
  if (!isRecord(firstHook) || typeof firstHook.command !== 'string') {
    throw new Error(`Missing command string for ${eventName} in ${relPath}`);
  }
  return firstHook.command;
}

function buildGuardPayload(agent: AgentName, cwd: string, targetPath: string): string {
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

function buildAfterEditPayload(agent: AgentName, cwd: string, targetPath: string): string {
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
        tool_name: 'Edit',
        tool_input: { file_path: targetPath },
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

function buildStopPayload(agent: AgentName, cwd: string): string {
  return JSON.stringify({
    cwd,
    hook_event_name: agent === 'gemini' ? 'AfterAgent' : 'Stop',
    stop_hook_active: false,
  });
}

function findExecutableOnPath(binary: string, pathValue: string): string | null {
  for (const dir of pathValue.split(delimiter)) {
    if (dir === '') continue;
    const candidate = join(dir, binary);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not present, not a regular file, or not executable in this PATH directory.
    }
  }
  return null;
}

export function resolveLefthookAvailability(
  pathValue: string,
  requireLefthook: boolean,
): LefthookAvailability {
  const found = findExecutableOnPath('lefthook', pathValue);
  if (found !== null) {
    return { available: true, binaryPath: found };
  }
  if (requireLefthook) {
    throw new Error('lefthook is not installed on PATH (required by DH_E2E_REQUIRE_LEFTHOOK=1)');
  }
  return {
    available: false,
    skipped: true,
    reason: 'lefthook not found on PATH; skipping real lefthook hook execution',
  };
}

export function runEnvSteps(ctx: E2eContext): void {
  const { projectDir, bareRemoteDir, normalCloneDir, noSymlinkCloneDir } = ctx;

  // 3-7: dh selftest & dh selftest --on-disk
  runStep('3-7', 'dh selftest and dh selftest --on-disk (63 coverage PASS, 0 failed)', () => {
    const inMemoryRes = runInstalledDh(ctx, projectDir, ['selftest']);
    assertExit(inMemoryRes, 0, 'dh selftest');
    assertSelftestOutput(inMemoryRes.stdout, 'dh selftest');

    const onDiskRes = runInstalledDh(ctx, projectDir, ['selftest', '--on-disk'], {
      timeoutMs: 180_000,
    });
    assertExit(onDiskRes, 0, 'dh selftest --on-disk');
    assertSelftestOutput(onDiskRes.stdout, 'dh selftest --on-disk');
  });

  // 3-8: bare remote push, normal clone, core.symlinks=false clone + doctor --fix
  runStep('3-8', 'bare remote push, normal clone, and core.symlinks=false doctor --fix', () => {
    mkdirSync(bareRemoteDir, { recursive: true });
    git(ctx, bareRemoteDir, ['init', '--bare', '-b', 'main']);

    git(ctx, projectDir, ['checkout', 'main']);
    git(ctx, projectDir, ['remote', 'add', 'origin', bareRemoteDir]);
    git(ctx, projectDir, ['push', '-u', 'origin', 'main']);

    git(ctx, ctx.tempRoot, ['clone', bareRemoteDir, normalCloneDir]);
    assertExit(runInstalledDh(ctx, normalCloneDir, ['doctor']), 0, 'normal clone doctor');
    assertExit(runInstalledDh(ctx, normalCloneDir, ['check']), 0, 'normal clone check');

    git(ctx, ctx.tempRoot, [
      '-c',
      'core.symlinks=false',
      'clone',
      bareRemoteDir,
      noSymlinkCloneDir,
    ]);
    const brokenDoctor = runInstalledDh(ctx, noSymlinkCloneDir, ['doctor']);
    assertExit(brokenDoctor, 1, 'no-symlink clone doctor before fix');
    assertRule(brokenDoctor, 'doctor-claude-skill-link', 'no-symlink clone doctor rule');

    assertExit(
      runInstalledDh(ctx, noSymlinkCloneDir, ['doctor', '--fix']),
      0,
      'no-symlink clone doctor --fix',
    );
    assertExit(
      runInstalledDh(ctx, noSymlinkCloneDir, ['doctor']),
      0,
      'no-symlink clone doctor after fix',
    );
  });

  // 3-9: detached HEAD without local main under CI=true
  runStep('3-9', 'detached HEAD without local main under CI=true', () => {
    git(ctx, normalCloneDir, ['checkout', '--detach', 'origin/main']);
    git(ctx, normalCloneDir, ['branch', '-D', 'main']);

    assertExit(
      runInstalledDh(ctx, normalCloneDir, ['check'], { extraEnv: { CI: 'true' } }),
      0,
      'CI=true dh check on detached HEAD',
    );
    assertExit(
      runInstalledDh(ctx, normalCloneDir, ['check', '--fast', '--gate', 'merge'], {
        extraEnv: { CI: 'true' },
      }),
      0,
      'CI=true dh check --fast --gate merge on detached HEAD',
    );
  });

  // 3-10: extract & execute actual commands from lefthook.yml, check.yml, and 3 agent configs via sh -c
  runStep(
    '3-10',
    'extract and execute lefthook, CI workflow, and 3 agent hook commands via sh -c',
    () => {
      const baseEnv = isolatedEnv(ctx, {
        CLAUDE_PROJECT_DIR: projectDir,
        GEMINI_PROJECT_DIR: projectDir,
      });

      const lefthookCmds = extractLefthookCommands(readText(projectDir, 'lefthook.yml'));
      assertExit(
        runSh(lefthookCmds['pre-commit'], { cwd: projectDir, env: baseEnv }),
        0,
        'lefthook pre-commit command via sh -c',
      );
      assertExit(
        runSh(lefthookCmds['pre-push'], { cwd: projectDir, env: baseEnv }),
        0,
        'lefthook pre-push command via sh -c',
      );

      const ciCmds = extractWorkflowDhCommands(readText(projectDir, '.github/workflows/check.yml'));
      assertExit(
        runSh(ciCmds.check, { cwd: projectDir, env: baseEnv }),
        0,
        'CI check job command via sh -c',
      );
      assertExit(
        runSh(ciCmds.gate, { cwd: projectDir, env: baseEnv }),
        0,
        'CI gate job command via sh -c',
      );

      const hookCommands: Readonly<Record<AgentName, AgentHookCommands>> = {
        claude: {
          guard: extractJsonHookCommand(projectDir, '.claude/settings.json', 'PreToolUse'),
          afterEdit: extractJsonHookCommand(projectDir, '.claude/settings.json', 'PostToolUse'),
          stop: extractJsonHookCommand(projectDir, '.claude/settings.json', 'Stop'),
        },
        codex: {
          guard: extractJsonHookCommand(projectDir, '.codex/hooks.json', 'PreToolUse'),
          afterEdit: extractJsonHookCommand(projectDir, '.codex/hooks.json', 'PostToolUse'),
          stop: extractJsonHookCommand(projectDir, '.codex/hooks.json', 'Stop'),
        },
        gemini: {
          guard: extractJsonHookCommand(projectDir, '.gemini/settings.json', 'BeforeTool'),
          afterEdit: extractJsonHookCommand(projectDir, '.gemini/settings.json', 'AfterTool'),
          stop: extractJsonHookCommand(projectDir, '.gemini/settings.json', 'AfterAgent'),
        },
      };

      const agents: readonly AgentName[] = ['claude', 'codex', 'gemini'];
      for (const agent of agents) {
        const cmds = hookCommands[agent];

        // Guard on protected AGENTS.md
        const guardRes = runSh(cmds.guard, {
          cwd: projectDir,
          env: baseEnv,
          input: buildGuardPayload(agent, projectDir, 'AGENTS.md'),
        });
        if (agent === 'claude') {
          assertExit(guardRes, 0, 'claude guard on AGENTS.md');
          assertEqual(guardRes.stderr, '', 'claude guard stderr');
          const parsed: unknown = JSON.parse(guardRes.stdout);
          assert(
            isRecord(parsed) &&
              isRecord(parsed.hookSpecificOutput) &&
              parsed.hookSpecificOutput.permissionDecision === 'ask',
            `claude guard expected permissionDecision: "ask", got: ${guardRes.stdout}`,
          );
        } else {
          assertExit(guardRes, 2, `${agent} guard on AGENTS.md`);
          assertEqual(guardRes.stdout, '', `${agent} guard stdout`);
          assertContains(guardRes.stderr, 'AGENTS.md', `${agent} guard stderr`);
          assertNotContains(guardRes.stderr, '"ask"', `${agent} guard stderr no ask`);
          assertNotContains(
            guardRes.stderr,
            'permissionDecision',
            `${agent} guard stderr no permissionDecision`,
          );
        }

        // After-edit on valid file docs/README.md
        const afterEditRes = runSh(cmds.afterEdit, {
          cwd: projectDir,
          env: baseEnv,
          input: buildAfterEditPayload(agent, projectDir, 'docs/README.md'),
        });
        assertExit(afterEditRes, 0, `${agent} after-edit on docs/README.md`);
        assertEqual(
          afterEditRes.stdout,
          agent === 'gemini' ? '{}\n' : '',
          `${agent} after-edit stdout`,
        );

        // Stop on clean working tree
        const stopRes = runSh(cmds.stop, {
          cwd: projectDir,
          env: baseEnv,
          input: buildStopPayload(agent, projectDir),
        });
        assertExit(stopRes, 0, `${agent} stop on clean tree`);
        assertEqual(stopRes.stdout, agent === 'gemini' ? '{}\n' : '', `${agent} stop stdout`);
      }
    },
  );

  // 3-11: missing-lefthook behavior + real lefthook install / commit / push / linked worktree
  runStep(
    '3-11',
    'lefthook missing handling and real pre-commit, pre-push, and worktree hooks',
    () => {
      // Sub-check A: verify missing-lefthook handling with a restricted PATH containing no lefthook
      const emptyBinDir = join(ctx.tempRoot, 'empty-bin');
      mkdirSync(emptyBinDir, { recursive: true });

      const skippedCheck = resolveLefthookAvailability(emptyBinDir, false);
      assert(
        !skippedCheck.available && skippedCheck.skipped,
        'missing lefthook should report skipped',
      );

      let threwWhenRequired = false;
      try {
        resolveLefthookAvailability(emptyBinDir, true);
      } catch {
        threwWhenRequired = true;
      }
      assert(threwWhenRequired, 'missing lefthook with DH_E2E_REQUIRE_LEFTHOOK=1 must throw');

      // Sub-check B: real PATH detection and real lefthook execution
      const requireLefthook = ctx.realEnv.DH_E2E_REQUIRE_LEFTHOOK === '1';
      const availability = resolveLefthookAvailability(ctx.realEnv.PATH ?? '', requireLefthook);
      if (!availability.available) {
        process.stdout.write(`  SKIP 3-11 (real lefthook): ${availability.reason}\n`);
        return;
      }

      const { lefthookCloneDir, worktreeDir } = ctx;
      git(ctx, ctx.tempRoot, ['clone', bareRemoteDir, lefthookCloneDir]);

      const installRes = runCommand(availability.binaryPath, ['install'], {
        cwd: lefthookCloneDir,
        env: isolatedEnv(ctx),
      });
      assertExit(installRes, 0, 'lefthook install in isolated clone');

      // Violating git commit must fail via pre-commit hook
      const origReadme = readText(lefthookCloneDir, 'docs/README.md');
      writeText(lefthookCloneDir, 'docs/README.md', `${origReadme}\n- [broken](missing-lh.md)\n`);
      git(ctx, lefthookCloneDir, ['add', 'docs/README.md']);
      const failCommitRes = gitRaw(ctx, lefthookCloneDir, ['commit', '-m', 'violating commit']);
      assert(
        failCommitRes.status !== 0,
        `Expected git commit with violation to fail via lefthook pre-commit, got status=${String(failCommitRes.status)}`,
      );
      assertContains(
        `${failCommitRes.stdout}\n${failCommitRes.stderr}`,
        'broken-link',
        'lefthook pre-commit failure reason',
      );

      // Bypass pre-commit with --no-verify, then verify pre-push blocks push to bare remote
      const bypassCommitRes = gitRaw(ctx, lefthookCloneDir, [
        'commit',
        '--no-verify',
        '-m',
        'bypassed violating commit',
      ]);
      assertExit(bypassCommitRes, 0, 'git commit --no-verify');

      const failPushRes = gitRaw(ctx, lefthookCloneDir, ['push', 'origin', 'main']);
      assert(
        failPushRes.status !== 0,
        `Expected git push with violation to fail via lefthook pre-push, got status=${String(failPushRes.status)}`,
      );
      assertContains(
        `${failPushRes.stdout}\n${failPushRes.stderr}`,
        'broken-link',
        'lefthook pre-push failure reason',
      );

      git(ctx, lefthookCloneDir, ['reset', '--hard', 'HEAD~1']);

      // Linked worktree: violating commit & push must fail, clean commit & push must succeed
      git(ctx, lefthookCloneDir, ['worktree', 'add', worktreeDir, '-b', 'wt-test']);
      try {
        const wtReadme = readText(worktreeDir, 'docs/README.md');
        writeText(worktreeDir, 'docs/README.md', `${wtReadme}\n- [broken](missing-wt.md)\n`);
        git(ctx, worktreeDir, ['add', 'docs/README.md']);
        const wtFailCommit = gitRaw(ctx, worktreeDir, ['commit', '-m', 'wt violating commit']);
        assert(
          wtFailCommit.status !== 0,
          `Expected git commit with violation in linked worktree to fail, got status=${String(wtFailCommit.status)}`,
        );
        assertContains(
          `${wtFailCommit.stdout}\n${wtFailCommit.stderr}`,
          'broken-link',
          'linked worktree pre-commit failure reason',
        );

        // Bypass pre-commit with --no-verify, then verify pre-push blocks push in linked worktree
        const wtBypassCommit = gitRaw(ctx, worktreeDir, [
          'commit',
          '--no-verify',
          '-m',
          'wt bypassed violating commit',
        ]);
        assertExit(wtBypassCommit, 0, 'linked worktree git commit --no-verify');

        const wtFailPush = gitRaw(ctx, worktreeDir, ['push', 'origin', 'wt-test']);
        assert(
          wtFailPush.status !== 0,
          `Expected git push with violation in linked worktree to fail via pre-push, got status=${String(wtFailPush.status)}`,
        );
        assertContains(
          `${wtFailPush.stdout}\n${wtFailPush.stderr}`,
          'broken-link',
          'linked worktree pre-push failure reason',
        );

        git(ctx, worktreeDir, ['reset', '--hard', 'HEAD~1']);
        git(ctx, worktreeDir, ['clean', '-fd']);
        const wtGreet = readText(worktreeDir, 'src/greet.ts');
        writeText(worktreeDir, 'src/greet.ts', `${wtGreet}// clean worktree note\n`);
        git(ctx, worktreeDir, ['add', 'src/greet.ts']);
        assertExit(
          gitRaw(ctx, worktreeDir, ['commit', '-m', 'wt clean commit']),
          0,
          'clean git commit in linked worktree',
        );
        assertExit(
          gitRaw(ctx, worktreeDir, ['push', 'origin', 'wt-test']),
          0,
          'clean git push in linked worktree',
        );
      } finally {
        git(ctx, lefthookCloneDir, ['worktree', 'remove', '--force', worktreeDir]);
      }
    },
  );
}
