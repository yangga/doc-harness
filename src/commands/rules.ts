import { ExitCode, type CommandHandler } from '../command.ts';
import { checkRules, doctorItems } from '../rules/ids.ts';

export const rulesCommand: CommandHandler = (args, io) => {
  if (args.length > 0) {
    io.stderr('usage: dh rules\n');
    return Promise.resolve(ExitCode.internal);
  }
  const lines = [...checkRules, ...doctorItems].map((rule) => `${rule.id}\t${rule.description}\n`);
  io.stdout(lines.join(''));
  return Promise.resolve(ExitCode.ok);
};
