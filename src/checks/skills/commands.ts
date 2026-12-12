/**
 * The commands of the CLI command table in docs/spec/layout.md, with the subcommand where the
 * command has subcommands. `test/spec/cli-commands.test.ts` keeps this list equal to the table.
 */
export const knownCommands: readonly string[] = [
  'init',
  'upgrade',
  'check',
  'doctor',
  'selftest',
  'domain add',
  'change new',
  'change status',
  'change close',
  'change retire',
  'policy new',
  'policy decide',
  'policy approve',
  'policy reopen',
  'policy drop',
  'policy amend',
  'policy rekey',
  'stack ts-pnpm',
  'hook',
  'rules',
];

/**
 * The command a skill calls when it is not in `knownCommands`, written as the message shows it
 * (the subcommand included when the command has subcommands), or undefined when it is known.
 * `first` and `second` are the words after `dh.mjs`; an option is not a command.
 */
export function unknownCommand(
  first: string | undefined,
  second: string | undefined,
): string | undefined {
  if (first === undefined || first.startsWith('-') || knownCommands.includes(first)) {
    return undefined;
  }
  const hasSubcommands = knownCommands.some((command) => command.startsWith(`${first} `));
  if (!hasSubcommands || second === undefined || second.startsWith('-')) return first;
  const pair = `${first} ${second}`;
  return knownCommands.includes(pair) ? undefined : pair;
}
