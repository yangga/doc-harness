import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { loadConfig, type ProjectCheck } from '../checks/config.ts';
import { runChecks } from '../checks/index.ts';
import type { BaseRegistryInput } from '../checks/input.ts';
import { ExitCode, type CommandHandler, type Io } from '../command.ts';
import { findBaseRegistry } from '../fs/base-registry.ts';
import { cleanEnv } from '../fs/git.ts';
import { formatProblems } from '../output.ts';
import {
  formatSelftest,
  runBundleLayer,
  runProjectLayer,
  type SelftestLine,
} from '../selftest/run.ts';
import { runDoctor } from './doctor.ts';
import { openProject } from './project.ts';

const usage = 'usage: dh check [--fast] [--gate merge]\n';

/** Below V8's maximum string length, matching `src/fs/git.ts` (256 MiB). */
export const PROJECT_CHECK_MAX_BUFFER = 1 << 28;
/** Default upper bound per `config.checks` command (5 minutes) to prevent indefinite hangs. */
export const PROJECT_CHECK_TIMEOUT_MS = 5 * 60 * 1000;

interface CheckArgs {
  fast: boolean;
  gate: boolean;
}

function parseArgs(args: readonly string[]): CheckArgs | null {
  let fast = false;
  let gate = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--fast' && !fast) {
      fast = true;
    } else if (arg === '--gate' && !gate && args[i + 1] === 'merge') {
      gate = true;
      i++;
    } else {
      return null;
    }
  }
  return { fast, gate };
}

function baseRegistryInput(root: string, baseRef: string, io: Io): BaseRegistryInput {
  const result = findBaseRegistry({ root, baseRef, env: io.env });
  if (result.kind === 'skip') {
    io.stderr(`dh: base registry comparison skipped (${result.reason})\n`);
    return { kind: 'none' };
  }
  return result;
}

function formatSelftestFailures(lines: readonly SelftestLine[]): string {
  if (lines.every((entry) => entry.pass)) return '';
  return (
    formatSelftest(lines)
      .split('\n')
      .filter((entry) => entry !== '' && !entry.startsWith('PASS '))
      .join('\n') + '\n'
  );
}

function writeOutput(io: Io, text: string | null | undefined): void {
  if (text === undefined || text === null || text === '') return;
  io.stderr(text.endsWith('\n') ? text : `${text}\n`);
}

function failureReason(result: SpawnSyncReturns<string>): string {
  if (result.error !== undefined) return `error: ${result.error.message}`;
  if (result.signal !== null) return `signal ${result.signal}`;
  return `exit ${String(result.status ?? 1)}`;
}

export function runProjectChecks(
  root: string,
  checks: readonly ProjectCheck[],
  io: Io,
  options?: { readonly maxBuffer?: number; readonly timeoutMs?: number },
): boolean {
  const maxBuffer = options?.maxBuffer ?? PROJECT_CHECK_MAX_BUFFER;
  const timeout = options?.timeoutMs ?? PROJECT_CHECK_TIMEOUT_MS;
  let failed = false;
  for (const check of checks) {
    const result = spawnSync(check.run, {
      cwd: root,
      env: cleanEnv(io.env),
      shell: true,
      encoding: 'utf8',
      maxBuffer,
      timeout,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error === undefined && result.status === 0 && result.signal === null) continue;
    failed = true;
    io.stderr(`dh: check ${JSON.stringify(check.name)} failed (${failureReason(result)})\n`);
    writeOutput(io, result.stdout);
    writeOutput(io, result.stderr);
  }
  return failed;
}

export const checkCommand: CommandHandler = (args, io) => {
  const parsed = parseArgs(args);
  if (parsed === null) {
    io.stderr(usage);
    return Promise.resolve(ExitCode.internal);
  }
  const { root, files } = openProject(io);
  const config = loadConfig(files);
  const baseRegistry: BaseRegistryInput =
    config.config === null ? { kind: 'none' } : baseRegistryInput(root, config.config.baseRef, io);
  let failed = false;

  const coreText = formatProblems(runChecks({ files, baseRegistry, gate: parsed.gate, config }));
  if (coreText !== '') {
    io.stderr(coreText);
    failed = true;
  }

  if (!parsed.fast) {
    const doctorResult = runDoctor({ root, env: io.env, bundlePath: io.bundlePath });
    const doctorText = formatProblems(doctorResult.problems);
    if (doctorText !== '') {
      io.stderr(doctorText);
    }
    if (doctorResult.hasError) {
      failed = true;
    }

    const selftestText = formatSelftestFailures([...runBundleLayer(), ...runProjectLayer(files)]);
    if (selftestText !== '') {
      io.stderr(selftestText);
      failed = true;
    }
  }

  if (config.config !== null) {
    const checks = parsed.fast
      ? config.config.checks.filter((check) => check.fast)
      : config.config.checks;
    if (runProjectChecks(root, checks, io)) {
      failed = true;
    }
  }

  return Promise.resolve(failed ? ExitCode.violation : ExitCode.ok);
};
