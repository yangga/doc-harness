import { cleanupTempRoot, createE2eContext, errorMessage } from './helpers.ts';
import { runInstallableStep } from './step-installable.ts';
import { runTsPnpmStep } from './step-ts-pnpm.ts';
import { runEnvSteps } from './steps-env.ts';
import { runLifecycleSteps } from './steps-lifecycle.ts';

const ctx = createE2eContext();
let cleaned = false;

const cleanup = (): void => {
  if (cleaned) return;
  cleaned = true;
  cleanupTempRoot(ctx.tempRoot);
};

const onSignal = (signal: NodeJS.Signals): void => {
  cleanup();
  process.off('SIGINT', onSignal);
  process.off('SIGTERM', onSignal);
  process.kill(process.pid, signal);
};

process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);

try {
  runLifecycleSteps(ctx);
  runEnvSteps(ctx);
  runTsPnpmStep(ctx);
  runInstallableStep(ctx);
  process.stdout.write('e2e: all 13 steps (3-1..3-13) passed\n');
} catch (error) {
  process.stderr.write(`e2e: failed (${errorMessage(error)})\n`);
  process.exitCode = 1;
} finally {
  process.off('SIGINT', onSignal);
  process.off('SIGTERM', onSignal);
  cleanup();
}
