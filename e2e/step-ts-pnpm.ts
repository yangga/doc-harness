import {
  assertContains,
  assertEqual,
  assertExit,
  git,
  pnpmEnv,
  runCommand,
  runInitBundle,
  runInstalledDhWithEnv,
  runStep,
  type E2eContext,
} from './helpers.ts';

const PNPM_TIMEOUT_MS = 180_000;

export function runTsPnpmStep(ctx: E2eContext): void {
  const { tsPnpmDir } = ctx;

  // 3-12: init --stack ts-pnpm -> pnpm install -> commit -> check -> gate -> stack selftest -> clean tree
  runStep('3-12', 'ts-pnpm stack init, pnpm install, check, merge gate, and stack selftest', () => {
    const initRes = runInitBundle(ctx, ['init', tsPnpmDir, '--stack', 'ts-pnpm']);
    assertExit(initRes, 0, 'dh init --stack ts-pnpm');

    const env = pnpmEnv(ctx);
    const installRes = runCommand('pnpm', ['install'], {
      cwd: tsPnpmDir,
      env,
      timeoutMs: PNPM_TIMEOUT_MS,
    });
    assertExit(installRes, 0, 'pnpm install in ts-pnpm project');

    git(ctx, tsPnpmDir, ['add', '-A']);
    git(ctx, tsPnpmDir, ['commit', '-m', 'chore: initialize ts-pnpm stack']);

    const checkRes = runInstalledDhWithEnv(tsPnpmDir, ['check'], env, PNPM_TIMEOUT_MS);
    assertExit(checkRes, 0, 'dh check in ts-pnpm project');

    const gateRes = runInstalledDhWithEnv(
      tsPnpmDir,
      ['check', '--fast', '--gate', 'merge'],
      env,
      PNPM_TIMEOUT_MS,
    );
    assertExit(gateRes, 0, 'dh check --fast --gate merge in ts-pnpm project');

    const selftestRes = runInstalledDhWithEnv(
      tsPnpmDir,
      ['stack', 'ts-pnpm', 'selftest'],
      env,
      PNPM_TIMEOUT_MS,
    );
    assertExit(selftestRes, 0, 'dh stack ts-pnpm selftest');
    assertContains(
      selftestRes.stdout,
      'stack-selftest: 8 passed, 0 failed',
      'ts-pnpm stack selftest summary',
    );
    const selftestLines = selftestRes.stdout.split(/\r?\n/);
    const passLines = selftestLines.filter((line) => line.startsWith('PASS '));
    const failLines = selftestLines.filter((line) => line.startsWith('FAIL '));
    assertEqual(passLines.length, 8, 'ts-pnpm stack selftest expected 8 PASS lines');
    assertEqual(failLines, [], 'ts-pnpm stack selftest expected no FAIL lines');

    const status = git(ctx, tsPnpmDir, ['status', '--porcelain']);
    assertEqual(status, '', 'ts-pnpm git status --porcelain must be empty');
  });
}
