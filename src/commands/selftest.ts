import { ExitCode, type CommandHandler } from '../command.ts';
import { runOnDiskBundleLayer } from '../selftest/on-disk.ts';
import { formatSelftest, runBundleLayer, runProjectLayer } from '../selftest/run.ts';
import { openProject } from './project.ts';

const usage = 'usage: dh selftest [--on-disk]\n';

/** `dh selftest`: the bundle and project layers in memory, or `--on-disk` for bundle cases on disk. */
export const selftestCommand: CommandHandler = async (args, io) => {
  if (args.length === 1 && args[0] === '--on-disk') {
    const lines = await runOnDiskBundleLayer({
      cwd: io.cwd,
      env: io.env,
      bundlePath: io.bundlePath,
    });
    io.stdout(formatSelftest(lines));
    return lines.every((entry) => entry.pass) ? ExitCode.ok : ExitCode.violation;
  }
  if (args.length > 0) {
    io.stderr(usage);
    return ExitCode.internal;
  }
  const lines = [...runBundleLayer(), ...runProjectLayer(openProject(io).files)];
  io.stdout(formatSelftest(lines));
  return lines.every((entry) => entry.pass) ? ExitCode.ok : ExitCode.violation;
};
