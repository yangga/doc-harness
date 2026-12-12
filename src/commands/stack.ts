import { loadConfig } from '../checks/config.ts';
import { ExitCode, type CommandHandler } from '../command.ts';
import { formatProblems } from '../output.ts';
import { checkTsGlossary } from '../stacks/ts-pnpm/glossary.ts';
import { formatStackSelftest, runTsPnpmSelftest } from '../stacks/ts-pnpm/selftest.ts';
import { openProject } from './project.ts';

const USAGE = 'usage: dh stack ts-pnpm <glossary|selftest>\n';

export const stackCommand: CommandHandler = (args, io) => {
  const [stack, subcommand] = args;
  if (
    args.length !== 2 ||
    stack !== 'ts-pnpm' ||
    (subcommand !== 'glossary' && subcommand !== 'selftest')
  ) {
    io.stderr(USAGE);
    return Promise.resolve(ExitCode.internal);
  }

  const { root, files } = openProject(io);
  if (subcommand === 'glossary') {
    const loaded = loadConfig(files);
    if (loaded.config === null || loaded.problems.length > 0) {
      io.stderr(formatProblems(loaded.problems));
      return Promise.resolve(ExitCode.violation);
    }
    const problems = checkTsGlossary(files, loaded.config);
    if (problems.length > 0) {
      io.stderr(formatProblems(problems));
      return Promise.resolve(ExitCode.violation);
    }
    return Promise.resolve(ExitCode.ok);
  }

  const lines = runTsPnpmSelftest({ root, files, env: io.env });
  io.stdout(formatStackSelftest(lines));
  return Promise.resolve(lines.every((entry) => entry.pass) ? ExitCode.ok : ExitCode.violation);
};
