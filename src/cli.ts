import { sourceCommit, version } from './build-info.ts';
import { ExitCode, type CommandTable, type ExitCodeValue, type Io } from './command.ts';
import { changeCommand } from './commands/change.ts';
import { checkCommand } from './commands/check.ts';
import { doctorCommand } from './commands/doctor.ts';
import { domainCommand } from './commands/domain.ts';
import { hookCommand } from './commands/hook.ts';
import { initCommand } from './commands/init.ts';
import { policyCommand } from './commands/policy.ts';
import { rulesCommand } from './commands/rules.ts';
import { selftestCommand } from './commands/selftest.ts';
import { stackCommand } from './commands/stack.ts';
import { upgradeCommand } from './commands/upgrade.ts';

export { ExitCode, type CommandHandler, type CommandTable, type Io } from './command.ts';

const commands: CommandTable = {
  change: changeCommand,
  check: checkCommand,
  doctor: doctorCommand,
  domain: domainCommand,
  hook: hookCommand,
  init: initCommand,
  policy: policyCommand,
  rules: rulesCommand,
  selftest: selftestCommand,
  stack: stackCommand,
  upgrade: upgradeCommand,
};

export async function dispatch(
  table: CommandTable,
  argv: readonly string[],
  io: Io,
): Promise<ExitCodeValue> {
  const [name, ...args] = argv;
  if (name === undefined) {
    io.stderr('usage: dh <command> [args]\n');
    return ExitCode.internal;
  }
  const handler = Object.hasOwn(table, name) ? table[name] : undefined;
  if (handler === undefined) {
    io.stderr(`dh: unknown command '${name}'\n`);
    return ExitCode.internal;
  }
  try {
    return await handler(args, io);
  } catch (error) {
    io.stderr(`dh: ${name}: ${error instanceof Error ? error.message : String(error)}\n`);
    return ExitCode.internal;
  }
}

/** `dh --version` prints the injected build values: `<version> <sourceCommit>`. */
function printVersion(args: readonly string[], io: Io): ExitCodeValue {
  if (args.length > 0) {
    io.stderr('usage: dh --version\n');
    return ExitCode.internal;
  }
  io.stdout(`${version} ${sourceCommit}\n`);
  return ExitCode.ok;
}

export function run(argv: readonly string[], io: Io): Promise<ExitCodeValue> {
  if (argv[0] === '--version') return Promise.resolve(printVersion(argv.slice(1), io));
  return dispatch(commands, argv, io);
}
