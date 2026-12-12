import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { run } from './cli.ts';
import { ExitCode } from './command.ts';

function fail(error: unknown): void {
  const detail =
    process.env.DH_DEBUG === '1' && error instanceof Error && error.stack !== undefined
      ? error.stack
      : error instanceof Error
        ? error.message
        : String(error);
  process.stderr.write(`dh: ${detail}\n`);
  process.exit(ExitCode.internal);
}

// A reader that closes early (`dh check 2>&1 | head`) is not a failure: drop the rest of the
// output and keep the command's own exit code. Any other stream error is an internal error.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') fail(error);
  });
}
process.on('uncaughtException', fail);

try {
  process.exitCode = await run(process.argv.slice(2), {
    cwd: process.cwd(),
    env: process.env,
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    stdin: () => readFileSync(0, 'utf8'),
    bundlePath: realpathSync.native(fileURLToPath(import.meta.url)),
  });
} catch (error) {
  fail(error);
}
