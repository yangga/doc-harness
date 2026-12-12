import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CLAUDE_MD_PATH,
  CLAUDE_SKILLS_DIR,
  claudeSkillLinkPath,
  claudeSkillNames,
  skillFilesFor,
} from '../../src/adapters/index.ts';
import { CONFIG_PATH } from '../../src/checks/config.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import {
  BUNDLE_DEST_PATH,
  MANIFEST_PATH,
  harnessOwnedFiles,
  serializeManifest,
  sha256Hex,
  type StackName,
} from '../../src/commands/harness-files.ts';
import { runUpgrade, type UpgradeOptions } from '../../src/commands/upgrade.ts';
import { commitAll, git, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const USAGE = 'usage: dh upgrade [<dir>] [--dry-run] [--allow-downgrade]\n';
const BUNDLE_V1 = '#!/usr/bin/env node\nexport const sentinel = "dh-bundle-v1";\n';
const BUNDLE_V2 = '#!/usr/bin/env node\nexport const sentinel = "dh-bundle-v2";\n';

interface CliResult {
  code: number;
  out: string;
  err: string;
}

let workspace = '';
let bundleV1Path = '';
let bundleV2Path = '';

async function runCli(
  cwd: string,
  argv: readonly string[],
  overrides?: { env?: Readonly<Record<string, string | undefined>>; bundlePath?: string },
): Promise<CliResult> {
  let out = '';
  let err = '';
  const io: Io = {
    cwd,
    env: overrides?.env ?? testEnv,
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    bundlePath: overrides?.bundlePath ?? bundleV2Path,
  };
  const code = await run(argv, io);
  return { code, out, err };
}

function execUpgrade(options: UpgradeOptions): CliResult {
  let out = '';
  let err = '';
  const code = runUpgrade(options, {
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
  });
  return { code, out, err };
}

function installFakeLefthookHooks(projectDir: string): void {
  const hooksDir = join(projectDir, '.git', 'hooks');
  mkdirSync(hooksDir, { recursive: true });
  writeFileSync(join(hooksDir, 'pre-commit'), '#!/bin/sh\nlefthook run pre-commit "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(join(hooksDir, 'pre-push'), '#!/bin/sh\ncall_lefthook "run" "pre-push" "$@"\n', {
    mode: 0o755,
  });
}

function snapshotTree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string): void => {
    const dir = rel === '' ? root : join(root, rel);
    for (const entry of readdirSync(dir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (entry === '.git') continue;
      const next = rel === '' ? entry : `${rel}/${entry}`;
      const fullPath = join(root, next);
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        out[next] = '<symlink>';
      } else if (stat.isDirectory()) {
        out[`${next}/`] = '<dir>';
        walk(next);
      } else {
        out[next] = `${String(stat.mode & 0o777)}:${readFileSync(fullPath, 'base64')}`;
      }
    }
  };
  walk('');
  return out;
}

async function initProject(
  name = 'project',
  options?: {
    readonly stack?: StackName;
    readonly manifestVersion?: string;
    readonly manifestCommit?: string;
    readonly withHooks?: boolean;
  },
): Promise<string> {
  const dir = join(workspace, name);
  const stack = options?.stack ?? 'none';
  const initRes = await runCli(workspace, ['init', dir, '--stack', stack], {
    bundlePath: bundleV1Path,
  });
  expect(initRes.code).toBe(ExitCode.ok);

  if (options?.manifestVersion !== undefined || options?.manifestCommit !== undefined) {
    const bundleBytes = readFileSync(join(dir, BUNDLE_DEST_PATH));
    writeFile(
      dir,
      MANIFEST_PATH,
      serializeManifest({
        version: options.manifestVersion ?? '0.1.0',
        sourceCommit: options.manifestCommit ?? 'oldcommit1',
        stack,
        dhSha256: sha256Hex(bundleBytes),
      }),
    );
  }
  if (options?.withHooks === true) {
    installFakeLefthookHooks(dir);
  }
  return dir;
}

beforeEach(() => {
  workspace = makeTempDir();
  bundleV1Path = join(workspace, 'dh-v1.mjs');
  bundleV2Path = join(workspace, 'dh-v2.mjs');
  writeFileSync(bundleV1Path, BUNDLE_V1, { mode: 0o755 });
  writeFileSync(bundleV2Path, BUNDLE_V2, { mode: 0o755 });
});

afterEach(() => {
  removeDir(workspace);
});

describe('upgrade CLI argument parsing', () => {
  it('rejects extra positionals, empty dir, unknown options, and duplicate flags with exit code 2', async () => {
    const cases: readonly (readonly string[])[] = [
      ['upgrade', 'a', 'b'],
      ['upgrade', ''],
      ['upgrade', '--bogus'],
      ['upgrade', '-x'],
      ['upgrade', '--dry-run', '--dry-run'],
      ['upgrade', '--allow-downgrade', '--allow-downgrade'],
    ];
    for (const argv of cases) {
      const res = await runCli(workspace, argv);
      expect(res.code).toBe(ExitCode.internal);
      expect(res.out).toBe('');
      expect(res.err).toBe(USAGE);
    }
  });

  it('rejects an empty targetDir passed directly to runUpgrade with exit code 1', () => {
    const res = execUpgrade({
      targetDir: '',
      cwd: workspace,
      env: testEnv,
      bundlePath: bundleV2Path,
    });
    expect(res.code).toBe(ExitCode.violation);
    expect(res.err).toContain('대상 경로가 비어 있다');
  });
});

describe('upgrade core behavior', () => {
  it('upgrades a none-stack project, preserves stack, restores owned files, and succeeds with hooks', async () => {
    const project = await initProject('proj-none', {
      stack: 'none',
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });
    const skillFile = '.agents/skills/dh-run/SKILL.md';
    writeFile(project, skillFile, '# outdated skill\n');

    const res = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
      nodeVersion: 'v22.18.0',
    });

    expect(res.code).toBe(ExitCode.ok);
    expect(res.err).toBe('');
    expect(res.out).toContain('0.1.0 (aaaa111) -> 0.2.0 (bbbb222) [stack: none]');
    expect(res.out).toContain(`- ${skillFile}`);
    expect(res.out).toContain(`- ${BUNDLE_DEST_PATH}`);
    expect(res.out).toContain(`- ${MANIFEST_PATH}`);
    expect(res.out).toContain('git diff');
    expect(res.out).toContain('node tooling/doc-harness/dh.mjs check');

    const dhPath = join(project, BUNDLE_DEST_PATH);
    const dhStat = lstatSync(dhPath);
    expect(dhStat.isFile()).toBe(true);
    expect(dhStat.isSymbolicLink()).toBe(false);
    expect(dhStat.mode & 0o111).not.toBe(0);
    expect(readFileSync(dhPath, 'utf8')).toBe(BUNDLE_V2);
    expect(readFileSync(join(project, skillFile), 'utf8')).toBe(harnessOwnedFiles()[skillFile]);

    const manifest: unknown = JSON.parse(readFileSync(join(project, MANIFEST_PATH), 'utf8'));
    expect(manifest).toEqual({
      version: '0.2.0',
      sourceCommit: 'bbbb222',
      stack: 'none',
      dhSha256: sha256Hex(Buffer.from(BUNDLE_V2, 'utf8')),
    });
  });

  it('preserves ts-pnpm stack and leaves stack files untouched during upgrade', async () => {
    const project = await initProject('proj-ts', {
      stack: 'ts-pnpm',
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });
    const originalPkg = readFileSync(join(project, 'package.json'), 'utf8');

    const res = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });

    expect(res.code).toBe(ExitCode.ok);
    expect(res.out).toContain('[stack: ts-pnpm]');
    const manifest: unknown = JSON.parse(readFileSync(join(project, MANIFEST_PATH), 'utf8'));
    expect(manifest).toMatchObject({ stack: 'ts-pnpm', version: '0.2.0' });
    expect(readFileSync(join(project, 'package.json'), 'utf8')).toBe(originalPkg);
  });

  it('works when <dir> is omitted from a subdirectory inside the repo or specified explicitly', async () => {
    const project = await initProject('proj-sub', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });
    const nested = join(project, 'src', 'nested');
    mkdirSync(nested, { recursive: true });

    const fromNested = execUpgrade({
      cwd: nested,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });
    expect(fromNested.code).toBe(ExitCode.ok);
    expect(readFileSync(join(project, BUNDLE_DEST_PATH), 'utf8')).toBe(BUNDLE_V2);

    const projectExplicit = await initProject('proj-explicit', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });
    const fromExplicit = await runCli(workspace, ['upgrade', 'proj-explicit'], {
      bundlePath: bundleV2Path,
    });
    expect(fromExplicit.code).toBe(ExitCode.ok);
    expect(readFileSync(join(projectExplicit, BUNDLE_DEST_PATH), 'utf8')).toBe(BUNDLE_V2);
  });

  it('returns exit 0 when doctor reports only doctor-git-hooks warning and exit 1 on doctor-node-version error', async () => {
    const project = await initProject('proj-hooks-warn', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
    });

    const warnOnly = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => false,
    });
    expect(warnOnly.code).toBe(ExitCode.ok);
    expect(warnOnly.err).toContain('doctor-git-hooks');

    const badNode = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => false,
      nodeVersion: 'v20.11.0',
    });
    expect(badNode.code).toBe(ExitCode.violation);
    expect(badNode.err).toContain('doctor-node-version');
  });

  it('supports --dry-run without modifying disk or running doctor', async () => {
    const project = await initProject('proj-dry', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
    });
    // Break an adapter file to prove --dry-run does not execute doctor.
    unlinkSync(join(project, 'AGENTS.md'));
    const before = snapshotTree(project);
    const hasLefthook = vi.fn(() => false);

    const preview = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV2Path,
      dryRun: true,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook,
    });
    expect(preview.code).toBe(ExitCode.ok);
    expect(preview.err).toBe('');
    expect(preview.out).toContain(
      'upgrade 미리보기 (디스크 무변경): 0.1.0 (aaaa111) -> 0.2.0 (bbbb222) [stack: none]',
    );
    expect(preview.out).toContain(`- ${BUNDLE_DEST_PATH}`);
    expect(preview.out).toContain(`- ${MANIFEST_PATH}`);
    expect(hasLefthook).not.toHaveBeenCalled();
    expect(snapshotTree(project)).toEqual(before);

    // Dry-run when already up to date with external bundle
    const upToDateExternal = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV1Path,
      dryRun: true,
      buildInfo: { version: '0.1.0', sourceCommit: 'aaaa111' },
      hasLefthook,
    });
    expect(upToDateExternal.code).toBe(ExitCode.ok);
    expect(upToDateExternal.err).toBe('');
    expect(upToDateExternal.out).toBe('이미 최신 상태다 (0.1.0 aaaa111)\n');
    expect(hasLefthook).not.toHaveBeenCalled();

    // Dry-run when running from self-bundle prints @yangga/doc-harness hint
    const upToDateSelf = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: join(project, BUNDLE_DEST_PATH),
      dryRun: true,
      buildInfo: { version: '0.1.0', sourceCommit: 'aaaa111' },
      hasLefthook,
    });
    expect(upToDateSelf.code).toBe(ExitCode.ok);
    expect(upToDateSelf.out).toContain('이미 최신 상태다 (0.1.0 aaaa111)');
    expect(upToDateSelf.out).toContain('npx @yangga/doc-harness@latest upgrade');
    expect(snapshotTree(project)).toEqual(before);
  });

  it('is idempotent on healthy repos, adapter-broken repos, and self-bundle execution', async () => {
    const project = await initProject('proj-idem', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });

    const first = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });
    expect(first.code).toBe(ExitCode.ok);
    expect(first.err).toBe('');

    const afterFirst = snapshotTree(project);
    const second = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });
    expect(second.code).toBe(ExitCode.ok);
    expect(second.err).toBe('');
    expect(second.out).toBe('이미 최신 상태다 (0.2.0 bbbb222)\n');
    expect(snapshotTree(project)).toEqual(afterFirst);

    // Self-bundle execution prints @yangga/doc-harness npx hint
    const selfRun = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: join(project, BUNDLE_DEST_PATH),
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });
    expect(selfRun.code).toBe(ExitCode.ok);
    expect(selfRun.out).toContain('이미 최신 상태다 (0.2.0 bbbb222)');
    expect(selfRun.out).toContain('npx @yangga/doc-harness@latest upgrade');

    // Adapter error: BOTH 1st and 2nd run return exit 1 with identical diagnostics
    const brokenProject = await initProject('proj-broken-adapter', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });
    unlinkSync(join(brokenProject, 'AGENTS.md'));

    const run1 = execUpgrade({
      cwd: brokenProject,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });
    expect(run1.code).toBe(ExitCode.violation);
    expect(run1.err).toContain('doctor-adapter-missing');

    const run2 = execUpgrade({
      cwd: brokenProject,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });
    expect(run2.code).toBe(ExitCode.violation);
    expect(run2.out).toBe('이미 최신 상태다 (0.2.0 bbbb222)\n');
    expect(run2.err).toBe(run1.err);
  });

  it('blocks downgrades by default and allows them with --allow-downgrade', async () => {
    const project = await initProject('proj-downgrade', {
      manifestVersion: '0.3.0',
      manifestCommit: 'cccc333',
      withHooks: true,
    });
    const before = snapshotTree(project);

    const blocked = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });
    expect(blocked.code).toBe(ExitCode.violation);
    expect(blocked.out).toBe('');
    expect(blocked.err).toContain('--allow-downgrade');
    expect(snapshotTree(project)).toEqual(before);

    const allowed = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV2Path,
      allowDowngrade: true,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });
    expect(allowed.code).toBe(ExitCode.ok);
    const manifest: unknown = JSON.parse(readFileSync(join(project, MANIFEST_PATH), 'utf8'));
    expect(manifest).toMatchObject({ version: '0.2.0', sourceCommit: 'bbbb222' });
  });

  it('allows upgrading to or from 0.0.0-dev without --allow-downgrade', async () => {
    const project = await initProject('proj-dev', {
      manifestVersion: '0.0.0-dev',
      manifestCommit: 'dev1',
      withHooks: true,
    });
    const res = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.1.0', sourceCommit: 'rel1' },
      hasLefthook: () => true,
    });
    expect(res.code).toBe(ExitCode.ok);

    const backToDev = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV1Path,
      buildInfo: { version: '0.0.0-dev', sourceCommit: 'dev2' },
      hasLefthook: () => true,
    });
    expect(backToDev.code).toBe(ExitCode.ok);
  });
});

describe('upgrade rejection guards', () => {
  it('rejects uninitialized repos missing manifest.json or config.json or when they are symlinks', async () => {
    const noManifest = await initProject('no-manifest');
    unlinkSync(join(noManifest, MANIFEST_PATH));
    const beforeNoManifest = snapshotTree(noManifest);
    const res1 = execUpgrade({ cwd: noManifest, env: testEnv, bundlePath: bundleV2Path });
    expect(res1.code).toBe(ExitCode.violation);
    expect(res1.err).toContain(MANIFEST_PATH);
    expect(snapshotTree(noManifest)).toEqual(beforeNoManifest);

    const noConfig = await initProject('no-config');
    unlinkSync(join(noConfig, CONFIG_PATH));
    const beforeNoConfig = snapshotTree(noConfig);
    const res2 = execUpgrade({ cwd: noConfig, env: testEnv, bundlePath: bundleV2Path });
    expect(res2.code).toBe(ExitCode.violation);
    expect(res2.err).toContain(CONFIG_PATH);
    expect(snapshotTree(noConfig)).toEqual(beforeNoConfig);

    const symlinkConfig = await initProject('symlink-config');
    const externalConfig = join(workspace, 'external-config.json');
    writeFileSync(externalConfig, readFileSync(join(symlinkConfig, CONFIG_PATH)));
    unlinkSync(join(symlinkConfig, CONFIG_PATH));
    symlinkSync(externalConfig, join(symlinkConfig, CONFIG_PATH));
    const beforeSymlinkConfig = snapshotTree(symlinkConfig);
    const res3 = execUpgrade({ cwd: symlinkConfig, env: testEnv, bundlePath: bundleV2Path });
    expect(res3.code).toBe(ExitCode.violation);
    expect(res3.err).toContain(CONFIG_PATH);
    expect(snapshotTree(symlinkConfig)).toEqual(beforeSymlinkConfig);

    const symlinkManifest = await initProject('symlink-manifest');
    const externalManifest = join(workspace, 'external-manifest.json');
    writeFileSync(externalManifest, readFileSync(join(symlinkManifest, MANIFEST_PATH)));
    unlinkSync(join(symlinkManifest, MANIFEST_PATH));
    symlinkSync(externalManifest, join(symlinkManifest, MANIFEST_PATH));
    const beforeSymlinkManifest = snapshotTree(symlinkManifest);
    const res4 = execUpgrade({ cwd: symlinkManifest, env: testEnv, bundlePath: bundleV2Path });
    expect(res4.code).toBe(ExitCode.violation);
    expect(res4.err).toContain(MANIFEST_PATH);
    expect(snapshotTree(symlinkManifest)).toEqual(beforeSymlinkManifest);
  });

  it('rejects corrupted, non-object, duplicate-key, unregistered-key, missing-key, empty-string, invalid-stack, and invalid-version manifest.json', async () => {
    const invalidManifests: readonly (readonly [string, string])[] = [
      ['syntax error', '{ invalid json'],
      ['non-object array', '[]'],
      [
        'duplicate key',
        '{"version":"0.1.0","version":"0.2.0","sourceCommit":"abc","stack":"none","dhSha256":"123"}',
      ],
      [
        'unregistered key',
        '{"version":"0.1.0","sourceCommit":"abc","stack":"none","dhSha256":"123","extra":true}',
      ],
      ['missing version', '{"sourceCommit":"abc","stack":"none","dhSha256":"123"}'],
      ['empty version', '{"version":"","sourceCommit":"abc","stack":"none","dhSha256":"123"}'],
      ['non-string version', '{"version":1,"sourceCommit":"abc","stack":"none","dhSha256":"123"}'],
      [
        'invalid semver version',
        '{"version":"v0.1.0","sourceCommit":"abc","stack":"none","dhSha256":"123"}',
      ],
      ['missing sourceCommit', '{"version":"0.1.0","stack":"none","dhSha256":"123"}'],
      [
        'empty sourceCommit',
        '{"version":"0.1.0","sourceCommit":"","stack":"none","dhSha256":"123"}',
      ],
      ['missing dhSha256', '{"version":"0.1.0","sourceCommit":"abc","stack":"none"}'],
      ['empty dhSha256', '{"version":"0.1.0","sourceCommit":"abc","stack":"none","dhSha256":""}'],
      [
        'invalid stack',
        '{"version":"0.1.0","sourceCommit":"abc","stack":"python","dhSha256":"123"}',
      ],
      ['missing stack', '{"version":"0.1.0","sourceCommit":"abc","dhSha256":"123"}'],
    ];

    const project = await initProject('corrupt-manifest');
    for (const [label, content] of invalidManifests) {
      writeFile(project, MANIFEST_PATH, content);
      const before = snapshotTree(project);
      const res = execUpgrade({
        cwd: project,
        env: testEnv,
        bundlePath: bundleV2Path,
        buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      });
      expect(res.code, label).toBe(ExitCode.violation);
      expect(res.err, label).toContain('doctor --fix');
      expect(snapshotTree(project), label).toEqual(before);
    }
  });

  it('rejects <dir> pointing to a subdirectory, non-existent path, regular file, symlink, or bad ancestors', async () => {
    const project = await initProject('dir-checks');
    const sub = join(project, 'sub');
    mkdirSync(sub, { recursive: true });
    const before = snapshotTree(project);

    const subRes = execUpgrade({
      targetDir: sub,
      cwd: workspace,
      env: testEnv,
      bundlePath: bundleV2Path,
    });
    expect(subRes.code).toBe(ExitCode.violation);
    expect(subRes.err).toContain('하위 디렉터리');
    expect(snapshotTree(project)).toEqual(before);

    const missingRes = execUpgrade({
      targetDir: join(workspace, 'does-not-exist'),
      cwd: workspace,
      env: testEnv,
      bundlePath: bundleV2Path,
    });
    expect(missingRes.code).toBe(ExitCode.violation);

    const filePath = join(workspace, 'plain-file');
    writeFileSync(filePath, 'hello', 'utf8');
    const fileRes = execUpgrade({
      targetDir: filePath,
      cwd: workspace,
      env: testEnv,
      bundlePath: bundleV2Path,
    });
    expect(fileRes.code).toBe(ExitCode.violation);
    expect(fileRes.err).toContain('디렉터리가 아니다');

    const enotdirRes = execUpgrade({
      targetDir: join(filePath, 'child'),
      cwd: workspace,
      env: testEnv,
      bundlePath: bundleV2Path,
    });
    expect(enotdirRes.code).toBe(ExitCode.violation);
    expect(enotdirRes.err).toContain('디렉터리가 아닌 항목');

    const linkToProject = join(workspace, 'link-to-project');
    symlinkSync(project, linkToProject, 'dir');
    const linkRes = execUpgrade({
      targetDir: linkToProject,
      cwd: workspace,
      env: testEnv,
      bundlePath: bundleV2Path,
    });
    expect(linkRes.code).toBe(ExitCode.violation);
    expect(linkRes.err).toContain('심볼릭 링크');

    const brokenLink = join(workspace, 'broken-ancestor');
    symlinkSync(join(workspace, 'missing-target'), brokenLink, 'dir');
    const brokenAncestorRes = execUpgrade({
      targetDir: join(brokenLink, 'child'),
      cwd: workspace,
      env: testEnv,
      bundlePath: bundleV2Path,
    });
    expect(brokenAncestorRes.code).toBe(ExitCode.violation);

    const loopA = join(workspace, 'loop-a');
    const loopB = join(workspace, 'loop-b');
    symlinkSync(loopB, loopA, 'dir');
    symlinkSync(loopA, loopB, 'dir');
    const loopRes = execUpgrade({
      targetDir: join(loopA, 'child'),
      cwd: workspace,
      env: testEnv,
      bundlePath: bundleV2Path,
    });
    expect(loopRes.code).toBe(ExitCode.violation);
    expect(loopRes.err).toContain('순환 심볼릭 링크');
  });

  it('rejects non-git dirs, .git internal dirs, bare repos, and .git symlinks (omitted and explicit <dir>)', async () => {
    const nonGit = join(workspace, 'non-git');
    mkdirSync(nonGit, { recursive: true });
    expect(execUpgrade({ cwd: nonGit, env: testEnv, bundlePath: bundleV2Path }).code).toBe(
      ExitCode.violation,
    );
    expect(
      execUpgrade({ targetDir: nonGit, cwd: workspace, env: testEnv, bundlePath: bundleV2Path })
        .code,
    ).toBe(ExitCode.violation);

    const project = await initProject('git-meta');
    const dotGitDir = join(project, '.git');
    expect(execUpgrade({ cwd: dotGitDir, env: testEnv, bundlePath: bundleV2Path }).code).toBe(
      ExitCode.violation,
    );
    expect(
      execUpgrade({
        targetDir: dotGitDir,
        cwd: workspace,
        env: testEnv,
        bundlePath: bundleV2Path,
      }).code,
    ).toBe(ExitCode.violation);

    const bareRepo = join(workspace, 'bare.git');
    mkdirSync(bareRepo, { recursive: true });
    git(bareRepo, 'init', '--bare', '-q', '-b', 'main');
    expect(execUpgrade({ cwd: bareRepo, env: testEnv, bundlePath: bundleV2Path }).code).toBe(
      ExitCode.violation,
    );
    expect(
      execUpgrade({
        targetDir: bareRepo,
        cwd: workspace,
        env: testEnv,
        bundlePath: bundleV2Path,
      }).code,
    ).toBe(ExitCode.violation);

    // .git symlink
    const symlinkGitProject = await initProject('symlink-git-repo');
    const realGitStore = join(workspace, 'moved-git-dir');
    renameSync(join(symlinkGitProject, '.git'), realGitStore);
    symlinkSync(realGitStore, join(symlinkGitProject, '.git'), 'dir');
    const beforeSymlinkGit = snapshotTree(symlinkGitProject);

    const omittedRes = execUpgrade({
      cwd: symlinkGitProject,
      env: testEnv,
      bundlePath: bundleV2Path,
    });
    expect(omittedRes.code).toBe(ExitCode.violation);
    expect(omittedRes.err).toContain('.git 이 심볼릭 링크');
    expect(snapshotTree(symlinkGitProject)).toEqual(beforeSymlinkGit);

    const explicitRes = execUpgrade({
      targetDir: symlinkGitProject,
      cwd: workspace,
      env: testEnv,
      bundlePath: bundleV2Path,
    });
    expect(explicitRes.code).toBe(ExitCode.violation);
    expect(explicitRes.err).toContain('.git 이 심볼릭 링크');
  });

  it('rejects Phase 1 HarnessSyncValidationError with exit code 1 and leaves disk unchanged', async () => {
    const dirConflictProject = await initProject('phase1-dir-conflict', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
    });
    const conflictPath = join(dirConflictProject, 'docs/policies/_template/policy.md');
    unlinkSync(conflictPath);
    mkdirSync(conflictPath, { recursive: true });
    const beforeConflict = snapshotTree(dirConflictProject);

    const res1 = execUpgrade({
      cwd: dirConflictProject,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
    });
    expect(res1.code).toBe(ExitCode.violation);
    expect(res1.err).toContain('업그레이드 안전 검증 실패');
    expect(snapshotTree(dirConflictProject)).toEqual(beforeConflict);

    // Symlink in parent directory escaping root
    const escapeProject = await initProject('phase1-escape', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
    });
    const outsideDir = join(workspace, 'outside-skills');
    mkdirSync(outsideDir, { recursive: true });
    rmSync(join(escapeProject, '.agents/skills'), { recursive: true, force: true });
    symlinkSync(outsideDir, join(escapeProject, '.agents/skills'), 'dir');
    const beforeEscape = snapshotTree(escapeProject);

    const res2 = execUpgrade({
      cwd: escapeProject,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
    });
    expect(res2.code).toBe(ExitCode.violation);
    expect(res2.err).toContain('업그레이드 안전 검증 실패');
    expect(snapshotTree(escapeProject)).toEqual(beforeEscape);
  });
});

describe('upgrade recovery, copy mode, dirty tree, symlink bundle, and system errors', () => {
  it('preserves core.symlinks=false copy-mode .claude/skills/dh-* directories during upgrade', async () => {
    const project = await initProject('proj-copy-mode', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });
    git(project, 'config', 'core.symlinks', 'false');

    const skillsRoot = join(project, CLAUDE_SKILLS_DIR);
    rmSync(skillsRoot, { recursive: true, force: true });
    mkdirSync(skillsRoot, { recursive: true });
    for (const skillName of claudeSkillNames()) {
      const dest = join(skillsRoot, skillName);
      for (const [relFile, content] of Object.entries(skillFilesFor(skillName))) {
        const full = join(dest, relFile);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, skillName === 'dh-run' ? '# stale copy\n' : content, 'utf8');
      }
    }

    const res = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });
    expect(res.code).toBe(ExitCode.ok);
    expect(res.err).toBe('');
    expect(res.out).toContain(`- ${claudeSkillLinkPath('dh-run')}`);

    for (const skillName of claudeSkillNames()) {
      const dest = join(skillsRoot, skillName);
      const stat = lstatSync(dest);
      expect(stat.isSymbolicLink()).toBe(false);
      expect(stat.isDirectory()).toBe(true);
      for (const [relFile, content] of Object.entries(skillFilesFor(skillName))) {
        expect(readFileSync(join(dest, relFile), 'utf8')).toBe(content);
      }
    }
  });

  it('recovers missing dh.mjs, broken symlink dh.mjs, and 0o644 non-executable dh.mjs', async () => {
    // 1. Missing dh.mjs
    const missingProj = await initProject('recover-missing', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });
    unlinkSync(join(missingProj, BUNDLE_DEST_PATH));
    const resMissing = execUpgrade({
      cwd: missingProj,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });
    expect(resMissing.code).toBe(ExitCode.ok);
    const missingStat = lstatSync(join(missingProj, BUNDLE_DEST_PATH));
    expect(missingStat.isFile()).toBe(true);
    expect(missingStat.isSymbolicLink()).toBe(false);
    expect(missingStat.mode & 0o111).not.toBe(0);
    expect(readFileSync(join(missingProj, BUNDLE_DEST_PATH), 'utf8')).toBe(BUNDLE_V2);

    // 2. Broken symlink dh.mjs
    const brokenProj = await initProject('recover-broken-link', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });
    unlinkSync(join(brokenProj, BUNDLE_DEST_PATH));
    symlinkSync(join(workspace, 'no-such-bundle.mjs'), join(brokenProj, BUNDLE_DEST_PATH));
    const resBroken = execUpgrade({
      cwd: brokenProj,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });
    expect(resBroken.code).toBe(ExitCode.ok);
    const brokenStat = lstatSync(join(brokenProj, BUNDLE_DEST_PATH));
    expect(brokenStat.isFile()).toBe(true);
    expect(brokenStat.isSymbolicLink()).toBe(false);
    expect(brokenStat.mode & 0o111).not.toBe(0);

    // 3. 0o644 non-executable dh.mjs with identical bytes
    const modeProj = await initProject('recover-mode', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });
    chmodSync(join(modeProj, BUNDLE_DEST_PATH), 0o644);
    expect(lstatSync(join(modeProj, BUNDLE_DEST_PATH)).mode & 0o111).toBe(0);

    const resMode = execUpgrade({
      cwd: modeProj,
      env: testEnv,
      bundlePath: bundleV1Path,
      buildInfo: { version: '0.1.0', sourceCommit: 'aaaa111' },
      hasLefthook: () => true,
    });
    expect(resMode.code).toBe(ExitCode.ok);
    expect(resMode.out).toContain(`- ${BUNDLE_DEST_PATH}`);
    const modeStat = lstatSync(join(modeProj, BUNDLE_DEST_PATH));
    expect(modeStat.isFile()).toBe(true);
    expect(modeStat.mode & 0o111).not.toBe(0);
  });

  it('allows a dirty working tree and leaves project-owned and untracked files untouched', async () => {
    const project = await initProject('dirty-tree', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });
    commitAll(project, 'initial');

    const customAgents = `${readFileSync(join(project, 'AGENTS.md'), 'utf8')}\n## 프로젝트 메모\n\n커스텀 내용\n`;
    const customClaude = `${readFileSync(join(project, CLAUDE_MD_PATH), 'utf8')}\n프로젝트 전용 지시\n`;
    writeFile(project, 'AGENTS.md', customAgents);
    writeFile(project, CLAUDE_MD_PATH, customClaude);
    writeFile(project, 'notes.txt', 'untracked user file\n');

    const res = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV2Path,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });

    expect(res.code).toBe(ExitCode.ok);
    expect(res.err).toBe('');
    expect(readFileSync(join(project, 'AGENTS.md'), 'utf8')).toBe(customAgents);
    expect(readFileSync(join(project, CLAUDE_MD_PATH), 'utf8')).toBe(customClaude);
    expect(readFileSync(join(project, 'notes.txt'), 'utf8')).toBe('untracked user file\n');
    expect(readFileSync(join(project, BUNDLE_DEST_PATH), 'utf8')).toBe(BUNDLE_V2);
  });

  it('handles a symlink bundlePath (global npm bin) and writes a regular executable file', async () => {
    const project = await initProject('symlink-bundle', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });
    const globalBinDir = join(workspace, 'global-bin');
    mkdirSync(globalBinDir, { recursive: true });
    const binSymlink = join(globalBinDir, 'doc-harness');
    symlinkSync(bundleV2Path, binSymlink);

    const res = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: binSymlink,
      buildInfo: { version: '0.2.0', sourceCommit: 'bbbb222' },
      hasLefthook: () => true,
    });
    expect(res.code).toBe(ExitCode.ok);
    const destStat = lstatSync(join(project, BUNDLE_DEST_PATH));
    expect(destStat.isSymbolicLink()).toBe(false);
    expect(destStat.isFile()).toBe(true);
    expect(destStat.mode & 0o111).not.toBe(0);
    expect(readFileSync(join(project, BUNDLE_DEST_PATH), 'utf8')).toBe(BUNDLE_V2);
  });

  it('forwards symlink, rename, realpath, platform, and readdirSkills hooks cleanly', async () => {
    const project = await initProject('hook-passthrough', {
      manifestVersion: '0.1.0',
      manifestCommit: 'aaaa111',
      withHooks: true,
    });
    const altPlatform: NodeJS.Platform = process.platform === 'win32' ? 'linux' : 'win32';
    unlinkSync(join(project, claudeSkillLinkPath('dh-run')));
    const bundleDest = join(project, BUNDLE_DEST_PATH);
    const otherSkill = claudeSkillNames().find((name) => name !== 'dh-run');
    if (altPlatform === 'win32') {
      chmodSync(bundleDest, 0o644);
    } else if (otherSkill !== undefined) {
      const otherSkillPath = join(project, claudeSkillLinkPath(otherSkill));
      unlinkSync(otherSkillPath);
      symlinkSync(`..\\..\\.agents\\skills\\${otherSkill}`, otherSkillPath, 'dir');
    }
    const renameSpy = vi.fn((oldPath: string, newPath: string) => {
      renameSync(oldPath, newPath);
    });
    const symlinkSpy = vi.fn((target: string, linkPath: string) => {
      symlinkSync(target, linkPath, 'dir');
    });
    const realpathSpy = vi.fn((p: string) => realpathSync.native(p));
    const readdirSkillsSpy = vi.fn((dirPath: string) => readdirSync(dirPath));

    const res = execUpgrade({
      cwd: project,
      env: testEnv,
      bundlePath: bundleV1Path,
      buildInfo: { version: '0.1.0', sourceCommit: 'aaaa111' },
      hasLefthook: () => true,
      platform: altPlatform,
      symlink: symlinkSpy,
      rename: renameSpy,
      realpath: realpathSpy,
      readdirSkills: readdirSkillsSpy,
    });
    expect(res.code).toBe(ExitCode.ok);
    expect(res.err).toBe('');
    expect(renameSpy).toHaveBeenCalled();
    expect(symlinkSpy).toHaveBeenCalled();
    expect(realpathSpy).toHaveBeenCalled();
    expect(readdirSkillsSpy).toHaveBeenCalled();
    if (altPlatform === 'win32') {
      expect(res.out).not.toContain(`- ${BUNDLE_DEST_PATH}`);
      expect(lstatSync(bundleDest).mode & 0o111).toBe(0);
    } else if (otherSkill !== undefined) {
      expect(res.out).toContain(`- ${claudeSkillLinkPath(otherSkill)}`);
    }
  });

  it('propagates real system errors (missing git ENOENT and unexpected errors) as exit code 2 via CLI', async () => {
    const project = await initProject('sys-error');

    const cliMissingGit = await runCli(project, ['upgrade'], {
      env: { PATH: '' },
      bundlePath: bundleV2Path,
    });
    expect(cliMissingGit.code).toBe(ExitCode.internal);
    expect(cliMissingGit.err).toContain('dh: upgrade:');

    expect(() =>
      execUpgrade({
        cwd: project,
        env: { PATH: '' },
        bundlePath: bundleV2Path,
      }),
    ).toThrow();

    expect(() =>
      execUpgrade({
        cwd: project,
        env: testEnv,
        bundlePath: bundleV2Path,
        readdirSkills: () => {
          throw new Error('unexpected readdir failure');
        },
      }),
    ).toThrow('unexpected readdir failure');
  });
});
