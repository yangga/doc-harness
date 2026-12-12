import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertVendoredBundle,
  createIsolatedNpmEnv,
  packAndInstallTarball,
  sha256File,
} from '../scripts/pack-smoke.ts';
import {
  assert,
  assertContains,
  assertEqual,
  assertExit,
  git,
  readJsonRecord,
  readText,
  runCommand,
  runInstalledDh,
  runStep,
  snapshotTree,
  writeText,
  type E2eContext,
} from './helpers.ts';

const DH_REL_PATH = 'tooling/doc-harness/dh.mjs';
const MANIFEST_REL_PATH = 'tooling/doc-harness/manifest.json';
const SKILL_REL_PATH = '.agents/skills/dh-check/SKILL.md';

export function runInstallableStep(ctx: E2eContext): void {
  const { installableRoot } = ctx;

  // 3-13: npm pack -> isolated global install -> init -> tamper -> upgrade --dry-run / upgrade / idempotent / downgrade guard -> check
  runStep(
    '3-13',
    'installable npm package init, upgrade dry-run/apply/idempotent, downgrade guard, and check',
    () => {
      mkdirSync(installableRoot, { recursive: true });
      const npmEnv = createIsolatedNpmEnv(installableRoot, ctx.realEnv);
      const installed = packAndInstallTarball({
        repoRoot: ctx.repoRoot,
        tempRoot: installableRoot,
        env: npmEnv,
      });

      const versionRes = runCommand(installed.binPath, ['--version'], {
        cwd: installableRoot,
        env: npmEnv,
      });
      assertExit(versionRes, 0, 'global doc-harness --version');
      assertEqual(versionRes.stderr, '', 'global doc-harness --version stderr');
      assertEqual(
        versionRes.stdout,
        `${installed.buildInfo.version} ${installed.buildInfo.sourceCommit}\n`,
        'global doc-harness --version stdout',
      );

      const projectDir = join(installableRoot, 'project');
      const initRes = runCommand(installed.binPath, ['init', projectDir], {
        cwd: installableRoot,
        env: npmEnv,
      });
      assertExit(initRes, 0, 'global doc-harness init');

      const dhPath = join(projectDir, DH_REL_PATH);
      assertVendoredBundle(dhPath, installed.distSha256);

      git(ctx, projectDir, ['add', '-A']);
      git(ctx, projectDir, ['commit', '-m', 'chore: initial harness']);

      const initialManifest = readJsonRecord(projectDir, MANIFEST_REL_PATH);
      const originalSkill = readText(projectDir, SKILL_REL_PATH);

      const fakeOldBundle = '#!/usr/bin/env node\nprocess.stdout.write("0.0.9 0000000\\n");\n';
      writeText(projectDir, DH_REL_PATH, fakeOldBundle);
      chmodSync(dhPath, 0o644);
      const fakeSha256 = sha256File(dhPath);

      const fakeManifest = {
        version: '0.0.9',
        sourceCommit: '0000000',
        stack: typeof initialManifest.stack === 'string' ? initialManifest.stack : 'none',
        dhSha256: fakeSha256,
      };
      writeText(projectDir, MANIFEST_REL_PATH, `${JSON.stringify(fakeManifest, null, 2)}\n`);
      writeText(projectDir, SKILL_REL_PATH, `${originalSkill}\n<!-- tampered -->\n`);

      const beforeDryRun = snapshotTree(projectDir);
      const dryRunRes = runCommand(installed.binPath, ['upgrade', '--dry-run'], {
        cwd: projectDir,
        env: npmEnv,
      });
      assertExit(dryRunRes, 0, 'global doc-harness upgrade --dry-run');
      assertContains(
        dryRunRes.stdout,
        'upgrade 미리보기 (디스크 무변경)',
        'upgrade --dry-run preview header',
      );
      assertContains(dryRunRes.stdout, DH_REL_PATH, 'upgrade --dry-run lists dh.mjs');
      assertContains(dryRunRes.stdout, SKILL_REL_PATH, 'upgrade --dry-run lists tampered skill');
      assertContains(dryRunRes.stdout, MANIFEST_REL_PATH, 'upgrade --dry-run lists manifest.json');
      assertEqual(snapshotTree(projectDir), beforeDryRun, 'upgrade --dry-run left disk untouched');
      assertEqual(lstatSync(dhPath).mode & 0o111, 0, 'upgrade --dry-run preserved non-exec mode');

      const upgradeRes = runCommand(installed.binPath, ['upgrade'], {
        cwd: projectDir,
        env: npmEnv,
      });
      assertExit(upgradeRes, 0, 'global doc-harness upgrade');
      assertVendoredBundle(dhPath, installed.distSha256);
      assertEqual(readText(projectDir, SKILL_REL_PATH), originalSkill, 'tampered skill restored');

      const upgradedManifest = readJsonRecord(projectDir, MANIFEST_REL_PATH);
      assertEqual(
        upgradedManifest.version,
        installed.buildInfo.version,
        'manifest version upgraded',
      );
      assertEqual(
        upgradedManifest.sourceCommit,
        installed.buildInfo.sourceCommit,
        'manifest sourceCommit upgraded',
      );
      assertEqual(upgradedManifest.dhSha256, installed.distSha256, 'manifest dhSha256 upgraded');

      const repeatRes = runCommand(installed.binPath, ['upgrade'], {
        cwd: projectDir,
        env: npmEnv,
      });
      assertExit(repeatRes, 0, 'global doc-harness upgrade (idempotent repeat)');
      assertContains(repeatRes.stdout, '이미 최신 상태다', 'idempotent upgrade output');

      const futureManifest = {
        ...upgradedManifest,
        version: '99.0.0',
      };
      writeText(projectDir, MANIFEST_REL_PATH, `${JSON.stringify(futureManifest, null, 2)}\n`);
      const beforeDowngradeRefusal = snapshotTree(projectDir);
      const downgradeRefused = runCommand(installed.binPath, ['upgrade'], {
        cwd: projectDir,
        env: npmEnv,
      });
      assertExit(downgradeRefused, 1, 'global doc-harness upgrade downgrade refusal');
      assert(
        downgradeRefused.stderr.trim() !== '',
        'downgrade refusal must write error message to stderr',
      );
      assertEqual(
        snapshotTree(projectDir),
        beforeDowngradeRefusal,
        'downgrade refusal left disk untouched',
      );

      const downgradeAllowed = runCommand(installed.binPath, ['upgrade', '--allow-downgrade'], {
        cwd: projectDir,
        env: npmEnv,
      });
      assertExit(downgradeAllowed, 0, 'global doc-harness upgrade --allow-downgrade');
      const restoredManifest = readJsonRecord(projectDir, MANIFEST_REL_PATH);
      assertEqual(
        restoredManifest.version,
        installed.buildInfo.version,
        'manifest version restored after --allow-downgrade',
      );

      const checkRes = runInstalledDh(ctx, projectDir, ['check']);
      assertExit(checkRes, 0, 'dh check after installable upgrade');
    },
  );
}
