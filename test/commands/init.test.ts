import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  allAdapterTextFiles,
  claudeSkillLinkPath,
  claudeSkillLinkTarget,
  claudeSkillNames,
} from '../../src/adapters/index.ts';
import { sourceCommit, version } from '../../src/build-info.ts';
import { CONFIG_PATH, defaultConfig, loadConfig } from '../../src/checks/config.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import {
  BUNDLE_DEST_PATH,
  GITIGNORE_END_MARKER,
  GITIGNORE_START_MARKER,
  MANIFEST_PATH,
  TS_PNPM_CHECKS,
  TS_PNPM_PROTECTED_PATHS,
  gitignoreBlock,
  harnessOwnedFiles,
  projectTemplateFiles,
  serializeManifest,
  sha256Hex,
  stackConfig,
  stackTemplateFiles,
} from '../../src/commands/harness-files.ts';
import { runDoctor } from '../../src/commands/doctor.ts';
import { cleanEnv } from '../../src/fs/git.ts';
import { memoryView } from '../../src/fs/memory.ts';
import {
  commitAll,
  git,
  initRepo,
  makeTempDir,
  removeDir,
  testEnv,
  writeFile,
} from '../helpers/git.ts';

const USAGE = 'usage: dh init <dir> [--stack none|ts-pnpm] [--owner @핸들]\n';
const BUNDLE_CONTENT = '#!/usr/bin/env node\nexport const sentinel = "dh-bundle";\n';

interface Result {
  code: number;
  out: string;
  err: string;
}

let workspace = '';
let bundlePath = '';

async function runCli(
  cwd: string,
  argv: readonly string[],
  overrides?: { env?: Readonly<Record<string, string | undefined>>; bundlePath?: string },
): Promise<Result> {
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
    bundlePath: overrides?.bundlePath ?? bundlePath,
  };
  const code = await run(argv, io);
  return { code, out, err };
}

function listTree(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    const dir = rel === '' ? root : join(root, rel);
    for (const entry of readdirSync(dir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (entry === '.git') continue;
      const next = rel === '' ? entry : `${rel}/${entry}`;
      const stat = lstatSync(join(root, next));
      if (stat.isDirectory()) {
        walk(next);
      } else {
        out.push(next);
      }
    }
  };
  walk('');
  return out;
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
        out[next] = readFileSync(fullPath, 'utf8');
      }
    }
  };
  walk('');
  return out;
}

beforeEach(() => {
  workspace = makeTempDir();
  bundlePath = join(workspace, 'source-dh.mjs');
  writeFileSync(bundlePath, BUNDLE_CONTENT, 'utf8');
});

afterEach(() => {
  removeDir(workspace);
});

describe('init command', () => {
  it('initializes a non-existent directory with all expected files, git main branch, executable bundle, and next steps', async () => {
    const target = join(workspace, 'nested', 'new-project');
    const res = await runCli(workspace, ['init', 'nested/new-project']);

    expect(res.code).toBe(ExitCode.ok);
    expect(res.err).toBe('');
    expect(res.out).toContain('doctor');
    expect(res.out).toContain('check');
    expect(res.out).toContain('lefthook install');
    expect(res.out).toContain('git commit');
    expect(res.out).toContain('domain add');

    const adapterTextFiles = allAdapterTextFiles();
    const skillNames = claudeSkillNames();
    expect(skillNames).toHaveLength(7);

    const expectedPaths = [
      ...Object.keys(projectTemplateFiles()),
      ...Object.keys(harnessOwnedFiles()),
      ...Object.keys(adapterTextFiles),
      ...skillNames.map(claudeSkillLinkPath),
      CONFIG_PATH,
      MANIFEST_PATH,
      BUNDLE_DEST_PATH,
      '.gitignore',
    ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    expect(listTree(target)).toEqual(expectedPaths);

    for (const [relPath, content] of Object.entries({
      ...projectTemplateFiles(),
      ...harnessOwnedFiles(),
      ...adapterTextFiles,
    })) {
      expect(readFileSync(join(target, relPath), 'utf8')).toBe(content);
    }

    expect(Object.keys(adapterTextFiles)).toEqual([
      '.claude/settings.json',
      '.codex/hooks.json',
      '.gemini/settings.json',
      'CLAUDE.md',
    ]);

    for (const skillName of skillNames) {
      const linkFullPath = join(target, claudeSkillLinkPath(skillName));
      expect(lstatSync(linkFullPath).isSymbolicLink()).toBe(true);
      expect(readlinkSync(linkFullPath)).toBe(claudeSkillLinkTarget(skillName));
      const linkedSkillMd = join(linkFullPath, 'SKILL.md');
      const sourceSkillMd = join(target, '.agents/skills', skillName, 'SKILL.md');
      expect(realpathSync(linkedSkillMd)).toBe(realpathSync(sourceSkillMd));
      expect(readFileSync(linkedSkillMd, 'utf8')).toBe(readFileSync(sourceSkillMd, 'utf8'));
    }

    expect(readFileSync(join(target, CONFIG_PATH), 'utf8')).toBe(
      `${JSON.stringify(defaultConfig, null, 2)}\n`,
    );

    const bundleBytes = Buffer.from(BUNDLE_CONTENT, 'utf8');
    const expectedManifest = serializeManifest({
      version,
      sourceCommit,
      stack: 'none',
      dhSha256: sha256Hex(bundleBytes),
    });
    expect(readFileSync(join(target, MANIFEST_PATH), 'utf8')).toBe(expectedManifest);
    expect(readFileSync(join(target, BUNDLE_DEST_PATH))).toEqual(bundleBytes);
    if (process.platform !== 'win32') {
      expect(statSync(join(target, BUNDLE_DEST_PATH)).mode & 0o777).toBe(0o755);
    }
    expect(readFileSync(join(target, '.gitignore'), 'utf8')).toBe(gitignoreBlock());

    expect(git(target, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('main');
    expect(() => git(target, 'rev-parse', '--verify', 'HEAD')).toThrow();
    expect(git(target, 'status', '--porcelain')).not.toBe('');

    expect(await runCli(target, ['check', '--fast'])).toEqual({
      code: ExitCode.ok,
      out: '',
      err: 'dh: base registry comparison skipped (no-commits)\n',
    });
  });

  it('allows existing README.md, LICENSE, and appends marker block to existing .gitignore variants', async () => {
    const withNewline = join(workspace, 'proj-nl');
    mkdirSync(withNewline);
    writeFile(withNewline, 'README.md', '# Hello\n');
    writeFile(withNewline, 'LICENSE', 'MIT\n');
    writeFile(withNewline, '.gitignore', 'node_modules/\n');

    const resNl = await runCli(workspace, ['init', withNewline]);
    expect(resNl.code).toBe(ExitCode.ok);
    expect(readFileSync(join(withNewline, 'README.md'), 'utf8')).toBe('# Hello\n');
    expect(readFileSync(join(withNewline, 'LICENSE'), 'utf8')).toBe('MIT\n');
    expect(readFileSync(join(withNewline, '.gitignore'), 'utf8')).toBe(
      `node_modules/\n\n${gitignoreBlock()}`,
    );

    const noNewline = join(workspace, 'proj-no-nl');
    mkdirSync(noNewline);
    writeFile(noNewline, '.gitignore', 'dist/');
    const resNoNl = await runCli(workspace, ['init', noNewline]);
    expect(resNoNl.code).toBe(ExitCode.ok);
    expect(readFileSync(join(noNewline, '.gitignore'), 'utf8')).toBe(
      `dist/\n\n${gitignoreBlock()}`,
    );

    const emptyGitignore = join(workspace, 'proj-empty-gi');
    mkdirSync(emptyGitignore);
    writeFile(emptyGitignore, '.gitignore', '');
    const resEmpty = await runCli(workspace, ['init', emptyGitignore]);
    expect(resEmpty.code).toBe(ExitCode.ok);
    expect(readFileSync(join(emptyGitignore, '.gitignore'), 'utf8')).toBe(gitignoreBlock());
  });

  it('succeeds in an existing git repository root without re-running git init or changing branch/commits', async () => {
    const target = join(workspace, 'existing-repo');
    mkdirSync(target);
    git(target, 'init', '-q', '-b', 'develop');
    writeFile(target, 'README.md', '# Existing\n');
    commitAll(target, 'initial');
    const headBefore = git(target, 'rev-parse', 'HEAD').trim();

    const res = await runCli(workspace, ['init', target]);
    expect(res.code).toBe(ExitCode.ok);
    expect(git(target, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('develop');
    expect(git(target, 'rev-parse', 'HEAD').trim()).toBe(headBefore);
    expect(existsSync(join(target, MANIFEST_PATH))).toBe(true);
  });

  it('rejects path conflicts (exact, case variant, symlinks, broken symlink, .gitignore issues, ancestor clash) without modifying disk', async () => {
    const exactDir = join(workspace, 'conflict-exact');
    mkdirSync(exactDir);
    writeFile(exactDir, 'AGENTS.md', '# custom\n');
    const exactBefore = snapshotTree(exactDir);
    const exactRes = await runCli(workspace, ['init', exactDir]);
    expect(exactRes.code).toBe(ExitCode.violation);
    expect(exactRes.out).toBe('');
    expect(exactRes.err).toContain('AGENTS.md');
    expect(snapshotTree(exactDir)).toEqual(exactBefore);

    const caseDir = join(workspace, 'conflict-case');
    mkdirSync(caseDir);
    writeFile(caseDir, 'agents.md', '# lower\n');
    const caseBefore = snapshotTree(caseDir);
    const caseRes = await runCli(workspace, ['init', caseDir]);
    expect(caseRes.code).toBe(ExitCode.violation);
    expect(caseRes.err).toContain('AGENTS.md');
    expect(snapshotTree(caseDir)).toEqual(caseBefore);

    const outside = makeTempDir();
    try {
      const liveTarget = join(outside, 'live.md');
      writeFileSync(liveTarget, 'live-content');
      const brokenTarget = join(outside, 'missing.md');

      const symDir = join(workspace, 'conflict-symlink');
      mkdirSync(symDir);
      symlinkSync(liveTarget, join(symDir, 'AGENTS.md'));
      const symRes = await runCli(workspace, ['init', symDir]);
      expect(symRes.code).toBe(ExitCode.violation);
      expect(symRes.err).toContain('AGENTS.md');
      expect(readFileSync(liveTarget, 'utf8')).toBe('live-content');
      expect(existsSync(join(symDir, '.git'))).toBe(false);

      const brokenDir = join(workspace, 'conflict-broken');
      mkdirSync(brokenDir);
      symlinkSync(brokenTarget, join(brokenDir, 'lefthook.yml'));
      const brokenRes = await runCli(workspace, ['init', brokenDir]);
      expect(brokenRes.code).toBe(ExitCode.violation);
      expect(brokenRes.err).toContain('lefthook.yml');
      expect(existsSync(brokenTarget)).toBe(false);
      expect(existsSync(join(brokenDir, '.git'))).toBe(false);

      const giSymDir = join(workspace, 'conflict-gi-sym');
      mkdirSync(giSymDir);
      symlinkSync(liveTarget, join(giSymDir, '.gitignore'));
      const giSymRes = await runCli(workspace, ['init', giSymDir]);
      expect(giSymRes.code).toBe(ExitCode.violation);
      expect(giSymRes.err).toContain('.gitignore');
      expect(existsSync(join(giSymDir, '.git'))).toBe(false);
    } finally {
      removeDir(outside);
    }

    const giStartDir = join(workspace, 'conflict-gi-start');
    mkdirSync(giStartDir);
    writeFile(giStartDir, '.gitignore', `dist/\n${GITIGNORE_START_MARKER}\n`);
    const giStartBefore = snapshotTree(giStartDir);
    const giStartRes = await runCli(workspace, ['init', giStartDir]);
    expect(giStartRes.code).toBe(ExitCode.violation);
    expect(giStartRes.err).toContain('.gitignore');
    expect(snapshotTree(giStartDir)).toEqual(giStartBefore);

    const giEndDir = join(workspace, 'conflict-gi-end');
    mkdirSync(giEndDir);
    writeFile(giEndDir, '.gitignore', `${GITIGNORE_END_MARKER}\n`);
    const giEndBefore = snapshotTree(giEndDir);
    const giEndRes = await runCli(workspace, ['init', giEndDir]);
    expect(giEndRes.code).toBe(ExitCode.violation);
    expect(giEndRes.err).toContain('.gitignore');
    expect(snapshotTree(giEndDir)).toEqual(giEndBefore);

    const giDirClash = join(workspace, 'conflict-gi-dir');
    mkdirSync(join(giDirClash, '.gitignore'), { recursive: true });
    const giDirRes = await runCli(workspace, ['init', giDirClash]);
    expect(giDirRes.code).toBe(ExitCode.violation);
    expect(giDirRes.err).toContain('.gitignore');
    expect(existsSync(join(giDirClash, '.git'))).toBe(false);

    const giCaseDir = join(workspace, 'conflict-gi-case');
    mkdirSync(giCaseDir);
    writeFile(giCaseDir, '.GITIGNORE', 'dist/\n');
    const giCaseRes = await runCli(workspace, ['init', giCaseDir]);
    expect(giCaseRes.code).toBe(ExitCode.violation);
    expect(giCaseRes.err).toContain('.gitignore');
    expect(existsSync(join(giCaseDir, '.git'))).toBe(false);

    const ancestorDir = join(workspace, 'conflict-ancestor');
    mkdirSync(ancestorDir);
    writeFile(ancestorDir, 'docs', 'not a directory');
    const ancestorBefore = snapshotTree(ancestorDir);
    const ancestorRes = await runCli(workspace, ['init', ancestorDir]);
    expect(ancestorRes.code).toBe(ExitCode.violation);
    expect(ancestorRes.err).toContain('docs/README.md');
    expect(snapshotTree(ancestorDir)).toEqual(ancestorBefore);
  });

  it('rejects pre-existing adapter path conflicts without modifying disk', async () => {
    const claudeMdDir = join(workspace, 'conflict-claude-md');
    mkdirSync(claudeMdDir);
    writeFile(claudeMdDir, 'CLAUDE.md', '# custom\n');
    const claudeMdBefore = snapshotTree(claudeMdDir);
    const claudeMdRes = await runCli(workspace, ['init', claudeMdDir]);
    expect(claudeMdRes.code).toBe(ExitCode.violation);
    expect(claudeMdRes.out).toBe('');
    expect(claudeMdRes.err).toContain('- CLAUDE.md');
    expect(snapshotTree(claudeMdDir)).toEqual(claudeMdBefore);
    expect(existsSync(join(claudeMdDir, '.git'))).toBe(false);

    const claudeCaseDir = join(workspace, 'conflict-claude-case');
    mkdirSync(claudeCaseDir);
    writeFile(claudeCaseDir, 'claude.md', '# lower\n');
    const claudeCaseBefore = snapshotTree(claudeCaseDir);
    const claudeCaseRes = await runCli(workspace, ['init', claudeCaseDir]);
    expect(claudeCaseRes.code).toBe(ExitCode.violation);
    expect(claudeCaseRes.out).toBe('');
    expect(claudeCaseRes.err).toContain('- CLAUDE.md');
    expect(snapshotTree(claudeCaseDir)).toEqual(claudeCaseBefore);
    expect(existsSync(join(claudeCaseDir, '.git'))).toBe(false);

    const claudeUpperDir = join(workspace, 'conflict-claude-dir-case');
    mkdirSync(claudeUpperDir);
    writeFile(claudeUpperDir, '.CLAUDE/settings.json', '{}\n');
    const claudeUpperBefore = snapshotTree(claudeUpperDir);
    const claudeUpperRes = await runCli(workspace, ['init', claudeUpperDir]);
    expect(claudeUpperRes.code).toBe(ExitCode.violation);
    expect(claudeUpperRes.out).toBe('');
    expect(claudeUpperRes.err).toContain('- .claude/settings.json');
    expect(snapshotTree(claudeUpperDir)).toEqual(claudeUpperBefore);
    expect(existsSync(join(claudeUpperDir, '.git'))).toBe(false);

    const skillDir = join(workspace, 'conflict-claude-skill');
    mkdirSync(join(skillDir, '.claude/skills/dh-run'), { recursive: true });
    const skillBefore = snapshotTree(skillDir);
    const skillRes = await runCli(workspace, ['init', skillDir]);
    expect(skillRes.code).toBe(ExitCode.violation);
    expect(skillRes.out).toBe('');
    expect(skillRes.err).toContain('- .claude/skills/dh-run');
    expect(snapshotTree(skillDir)).toEqual(skillBefore);
    expect(existsSync(join(skillDir, '.git'))).toBe(false);

    const skillCaseDir = join(workspace, 'conflict-claude-skill-case');
    mkdirSync(join(skillCaseDir, '.claude/skills/DH-RUN'), { recursive: true });
    const skillCaseBefore = snapshotTree(skillCaseDir);
    const skillCaseRes = await runCli(workspace, ['init', skillCaseDir]);
    expect(skillCaseRes.code).toBe(ExitCode.violation);
    expect(skillCaseRes.out).toBe('');
    expect(skillCaseRes.err).toContain('- .claude/skills/dh-run');
    expect(snapshotTree(skillCaseDir)).toEqual(skillCaseBefore);
    expect(existsSync(join(skillCaseDir, '.git'))).toBe(false);

    const codexBrokenDir = join(workspace, 'conflict-codex-broken');
    mkdirSync(join(codexBrokenDir, '.codex'), { recursive: true });
    symlinkSync(
      join(workspace, 'nonexistent-codex-hooks.json'),
      join(codexBrokenDir, '.codex/hooks.json'),
    );
    const codexBrokenBefore = snapshotTree(codexBrokenDir);
    const codexBrokenRes = await runCli(workspace, ['init', codexBrokenDir]);
    expect(codexBrokenRes.code).toBe(ExitCode.violation);
    expect(codexBrokenRes.out).toBe('');
    expect(codexBrokenRes.err).toContain('- .codex/hooks.json');
    expect(snapshotTree(codexBrokenDir)).toEqual(codexBrokenBefore);
    expect(existsSync(join(codexBrokenDir, '.git'))).toBe(false);

    const geminiFileDir = join(workspace, 'conflict-gemini-file');
    mkdirSync(geminiFileDir);
    writeFile(geminiFileDir, '.gemini', 'not a directory\n');
    const geminiFileBefore = snapshotTree(geminiFileDir);
    const geminiFileRes = await runCli(workspace, ['init', geminiFileDir]);
    expect(geminiFileRes.code).toBe(ExitCode.violation);
    expect(geminiFileRes.out).toBe('');
    expect(geminiFileRes.err).toContain('- .gemini/settings.json');
    expect(snapshotTree(geminiFileDir)).toEqual(geminiFileBefore);
    expect(existsSync(join(geminiFileDir, '.git'))).toBe(false);
  });

  it('rejects existing and non-existing subdirectories of another git repository without modifying disk', async () => {
    const parentRepo = join(workspace, 'parent-repo');
    mkdirSync(parentRepo);
    initRepo(parentRepo);

    const existingSub = join(parentRepo, 'existing-sub');
    mkdirSync(existingSub);
    const subBefore = snapshotTree(parentRepo);
    const existingRes = await runCli(workspace, ['init', existingSub]);
    expect(existingRes.code).toBe(ExitCode.violation);
    expect(existingRes.out).toBe('');
    expect(existingRes.err).not.toBe('');
    expect(snapshotTree(parentRepo)).toEqual(subBefore);
    expect(existsSync(join(existingSub, '.git'))).toBe(false);

    const missingSub = join(parentRepo, 'nested', 'new-sub');
    const missingRes = await runCli(workspace, ['init', missingSub]);
    expect(missingRes.code).toBe(ExitCode.violation);
    expect(missingRes.out).toBe('');
    expect(missingRes.err).not.toBe('');
    expect(existsSync(join(parentRepo, 'nested'))).toBe(false);
  });

  it('ignores GIT_DIR and GIT_WORK_TREE when initializing a new repository', async () => {
    const decoyRepo = join(workspace, 'decoy-repo');
    mkdirSync(decoyRepo);
    initRepo(decoyRepo);
    writeFile(decoyRepo, 'README.md', '# decoy\n');
    commitAll(decoyRepo, 'decoy');

    const target = join(workspace, 'clean-target');
    const res = await runCli(workspace, ['init', target], {
      env: {
        ...testEnv,
        GIT_DIR: join(decoyRepo, '.git'),
        GIT_WORK_TREE: decoyRepo,
      },
    });

    expect(res.code).toBe(ExitCode.ok);
    expect(existsSync(join(target, '.git'))).toBe(true);
    expect(git(target, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('main');
    expect(() => git(target, 'rev-parse', '--verify', 'HEAD')).toThrow();
  });

  it('creates .github/CODEOWNERS for valid --owner handles and rejects invalid ones without modifying disk', async () => {
    const userTarget = join(workspace, 'owner-user');
    const userRes = await runCli(workspace, ['init', userTarget, '--owner', '@octocat']);
    expect(userRes.code).toBe(ExitCode.ok);
    const userCodeowners = readFileSync(join(userTarget, '.github/CODEOWNERS'), 'utf8');
    expect(userCodeowners).toBe(
      [
        '/tooling/doc-harness/ @octocat',
        '/.agents/skills/dh-*/ @octocat',
        '/.claude/ @octocat',
        '/.codex/ @octocat',
        '/.gemini/ @octocat',
        '/AGENTS.md @octocat',
        '/CLAUDE.md @octocat',
        '/lefthook.yml @octocat',
        '/.github/ @octocat',
        '/.gitattributes @octocat',
        '/docs/policies/ @octocat',
        '',
      ].join('\n'),
    );

    const teamTarget = join(workspace, 'owner-team');
    const teamRes = await runCli(workspace, ['init', '--owner', '@org/team-a', teamTarget]);
    expect(teamRes.code).toBe(ExitCode.ok);
    expect(readFileSync(join(teamTarget, '.github/CODEOWNERS'), 'utf8')).toContain(
      '/docs/policies/ @org/team-a\n',
    );

    for (const badOwner of [
      '',
      'octocat',
      '@',
      '@-bad',
      '@bad-',
      '@org/',
      '@org/-team',
      '@org/team_',
      '@org/team/extra',
      '@bad user',
    ]) {
      const badTarget = join(workspace, 'bad-owner-target');
      const badRes = await runCli(workspace, ['init', badTarget, '--owner', badOwner]);
      expect(badRes.code).toBe(ExitCode.violation);
      expect(badRes.out).toBe('');
      expect(badRes.err).not.toBe('');
      expect(existsSync(badTarget)).toBe(false);
    }
  });

  it('supports --stack none and --stack ts-pnpm, and returns usage exit 2 for invalid stack or arguments', async () => {
    const okTarget = join(workspace, 'stack-none');
    const okRes = await runCli(workspace, ['init', okTarget, '--stack', 'none']);
    expect(okRes.code).toBe(ExitCode.ok);
    expect(okRes.out).not.toContain('pnpm install');
    expect(readFileSync(join(okTarget, '.github/workflows/check.yml'), 'utf8')).not.toContain(
      'pnpm',
    );

    const tsTarget = join(workspace, 'stack-ts-pnpm');
    const tsRes = await runCli(workspace, ['init', tsTarget, '--stack', 'ts-pnpm']);
    expect(tsRes.code).toBe(ExitCode.ok);
    expect(tsRes.err).toBe('');
    expect(tsRes.out).toContain('pnpm install');
    expect(tsRes.out).toContain('doctor');
    expect(tsRes.out).toContain('check');
    expect(tsRes.out).toContain('lefthook install');
    expect(tsRes.out).toContain('git commit');
    expect(tsRes.out).toContain('domain add');

    const tsStackFiles = stackTemplateFiles('ts-pnpm');
    const adapterTextFiles = allAdapterTextFiles();
    const skillNames = claudeSkillNames();
    const expectedPaths = [
      ...new Set([
        ...Object.keys(projectTemplateFiles()),
        ...Object.keys(harnessOwnedFiles()),
        ...Object.keys(adapterTextFiles),
        ...Object.keys(tsStackFiles),
        ...skillNames.map(claudeSkillLinkPath),
        CONFIG_PATH,
        MANIFEST_PATH,
        BUNDLE_DEST_PATH,
        '.gitignore',
      ]),
    ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(listTree(tsTarget)).toEqual(expectedPaths);

    for (const [relPath, content] of Object.entries(tsStackFiles)) {
      expect(readFileSync(join(tsTarget, relPath), 'utf8')).toBe(content);
    }
    const tsCheckYml = readFileSync(join(tsTarget, '.github/workflows/check.yml'), 'utf8');
    expect(tsCheckYml).toContain('pnpm/action-setup@v4');
    expect(tsCheckYml).toContain('pnpm install --frozen-lockfile');

    const bundleBytes = Buffer.from(BUNDLE_CONTENT, 'utf8');
    expect(readFileSync(join(tsTarget, MANIFEST_PATH), 'utf8')).toBe(
      serializeManifest({
        version,
        sourceCommit,
        stack: 'ts-pnpm',
        dhSha256: sha256Hex(bundleBytes),
      }),
    );

    const writtenConfig = readFileSync(join(tsTarget, CONFIG_PATH), 'utf8');
    expect(writtenConfig).toBe(`${JSON.stringify(stackConfig('ts-pnpm'), null, 2)}\n`);
    const loadedConfig = loadConfig(memoryView({ [CONFIG_PATH]: writtenConfig }));
    expect(loadedConfig.problems).toEqual([]);
    expect(loadedConfig.config?.protectedPaths).toEqual([...TS_PNPM_PROTECTED_PATHS]);
    expect(loadedConfig.config?.checks).toEqual([...TS_PNPM_CHECKS]);
    expect(
      loadedConfig.config?.checks.filter((check) => check.fast).map((check) => check.name),
    ).toEqual(['typecheck', 'lint', 'deps', 'glossary']);
    expect(
      loadedConfig.config?.checks.filter((check) => !check.fast).map((check) => check.name),
    ).toEqual(['format', 'knip', 'type-coverage', 'test']);

    expect(readFileSync(join(tsTarget, '.gitignore'), 'utf8')).toBe(gitignoreBlock('ts-pnpm'));

    const nonUtf8Target = join(workspace, 'stack-ts-pnpm-non-utf8-gi');
    mkdirSync(nonUtf8Target);
    const rawExisting = Buffer.from([
      0x23, 0x20, 0xc7, 0xd1, 0xb1, 0xdb, 0x0a, 0x62, 0x75, 0x69, 0x6c, 0x64, 0x2f,
    ]);
    writeFileSync(join(nonUtf8Target, '.gitignore'), rawExisting);
    const nonUtf8Res = await runCli(workspace, ['init', nonUtf8Target, '--stack', 'ts-pnpm']);
    expect(nonUtf8Res.code).toBe(ExitCode.ok);
    const updatedGi = readFileSync(join(nonUtf8Target, '.gitignore'));
    const expectedGi = Buffer.concat([
      rawExisting,
      Buffer.from('\n\n', 'utf8'),
      Buffer.from(gitignoreBlock('ts-pnpm'), 'utf8'),
    ]);
    expect(updatedGi.equals(expectedGi)).toBe(true);

    const invalidArgs: readonly (readonly string[])[] = [
      ['init'],
      ['init', ''],
      ['init', 'a', 'b'],
      ['init', 'a', '--stack'],
      ['init', 'a', '--owner'],
      ['init', 'a', '--stack', 'bogus'],
      ['init', 'a', '--stack', 'none', '--stack', 'none'],
      ['init', 'a', '--owner', '@a', '--owner', '@b'],
      ['init', 'a', '--unknown'],
      ['init', 'a', '-x'],
    ];

    for (const argv of invalidArgs) {
      const res = await runCli(workspace, argv);
      expect(res).toEqual({ code: ExitCode.internal, out: '', err: USAGE });
    }
  });

  it('rejects --stack ts-pnpm path conflicts (exact, case variant, symlink, broken symlink, ancestor file) without modifying disk', async () => {
    const pkgDir = join(workspace, 'ts-conflict-pkg');
    mkdirSync(pkgDir);
    writeFile(pkgDir, 'package.json', '{"name":"existing"}\n');
    const pkgBefore = snapshotTree(pkgDir);
    const pkgRes = await runCli(workspace, ['init', pkgDir, '--stack', 'ts-pnpm']);
    expect(pkgRes.code).toBe(ExitCode.violation);
    expect(pkgRes.out).toBe('');
    expect(pkgRes.err).toContain('- package.json');
    expect(snapshotTree(pkgDir)).toEqual(pkgBefore);
    expect(existsSync(join(pkgDir, '.git'))).toBe(false);

    const pkgCaseDir = join(workspace, 'ts-conflict-pkg-case');
    mkdirSync(pkgCaseDir);
    writeFile(pkgCaseDir, 'PACKAGE.JSON', '{"name":"upper"}\n');
    const pkgCaseBefore = snapshotTree(pkgCaseDir);
    const pkgCaseRes = await runCli(workspace, ['init', pkgCaseDir, '--stack', 'ts-pnpm']);
    expect(pkgCaseRes.code).toBe(ExitCode.violation);
    expect(pkgCaseRes.out).toBe('');
    expect(pkgCaseRes.err).toContain('- package.json');
    expect(snapshotTree(pkgCaseDir)).toEqual(pkgCaseBefore);
    expect(existsSync(join(pkgCaseDir, '.git'))).toBe(false);

    const outside = makeTempDir();
    try {
      const liveTarget = join(outside, 'tsconfig.json');
      writeFileSync(liveTarget, '{"compilerOptions":{}}\n');
      const symDir = join(workspace, 'ts-conflict-symlink');
      mkdirSync(symDir);
      symlinkSync(liveTarget, join(symDir, 'tsconfig.json'));
      const symBefore = snapshotTree(symDir);
      const symRes = await runCli(workspace, ['init', symDir, '--stack', 'ts-pnpm']);
      expect(symRes.code).toBe(ExitCode.violation);
      expect(symRes.out).toBe('');
      expect(symRes.err).toContain('- tsconfig.json');
      expect(snapshotTree(symDir)).toEqual(symBefore);
      expect(readFileSync(liveTarget, 'utf8')).toBe('{"compilerOptions":{}}\n');
      expect(existsSync(join(symDir, '.git'))).toBe(false);

      const brokenDir = join(workspace, 'ts-conflict-broken');
      mkdirSync(join(brokenDir, 'src'), { recursive: true });
      const brokenTarget = join(outside, 'missing-example.ts');
      symlinkSync(brokenTarget, join(brokenDir, 'src/example.ts'));
      const brokenBefore = snapshotTree(brokenDir);
      const brokenRes = await runCli(workspace, ['init', brokenDir, '--stack', 'ts-pnpm']);
      expect(brokenRes.code).toBe(ExitCode.violation);
      expect(brokenRes.out).toBe('');
      expect(brokenRes.err).toContain('- src/example.ts');
      expect(snapshotTree(brokenDir)).toEqual(brokenBefore);
      expect(existsSync(brokenTarget)).toBe(false);
      expect(existsSync(join(brokenDir, '.git'))).toBe(false);
    } finally {
      removeDir(outside);
    }

    const srcFileDir = join(workspace, 'ts-conflict-src-file');
    mkdirSync(srcFileDir);
    writeFile(srcFileDir, 'src', 'not a directory\n');
    const srcFileBefore = snapshotTree(srcFileDir);
    const srcFileRes = await runCli(workspace, ['init', srcFileDir, '--stack', 'ts-pnpm']);
    expect(srcFileRes.code).toBe(ExitCode.violation);
    expect(srcFileRes.out).toBe('');
    expect(srcFileRes.err).toContain('- src/example.ts');
    expect(snapshotTree(srcFileDir)).toEqual(srcFileBefore);
    expect(existsSync(join(srcFileDir, '.git'))).toBe(false);
  });

  it('passes doctor right after init --stack ts-pnpm and preserves stack ts-pnpm across doctor --fix', async () => {
    const tsTarget = join(workspace, 'ts-doctor-project');
    const initRes = await runCli(workspace, ['init', tsTarget, '--stack', 'ts-pnpm']);
    expect(initRes.code).toBe(ExitCode.ok);

    const initialDoctor = runDoctor({
      root: tsTarget,
      env: testEnv,
      bundlePath,
      hasLefthook: () => false,
    });
    expect(initialDoctor.hasError).toBe(false);
    expect(initialDoctor.problems.map((problem) => problem.rule)).toEqual(['doctor-git-hooks']);

    writeFile(tsTarget, '.agents/skills/dh-run/SKILL.md', 'tampered\n');
    const upgradedBundle = join(workspace, 'source-dh-v2.mjs');
    const upgradedBytes = Buffer.from(
      '#!/usr/bin/env node\nexport const sentinel = "v2";\n',
      'utf8',
    );
    writeFileSync(upgradedBundle, upgradedBytes);

    const fixed = runDoctor({
      root: tsTarget,
      env: testEnv,
      bundlePath: upgradedBundle,
      fix: true,
      hasLefthook: () => false,
    });
    expect(fixed.hasError).toBe(false);
    expect(readFileSync(join(tsTarget, MANIFEST_PATH), 'utf8')).toBe(
      serializeManifest({
        version,
        sourceCommit,
        stack: 'ts-pnpm',
        dhSha256: sha256Hex(upgradedBytes),
      }),
    );
  });

  it('includes ts-pnpm protected paths in .github/CODEOWNERS when --owner and --stack ts-pnpm are combined', async () => {
    const tsOwnerTarget = join(workspace, 'owner-ts-pnpm');
    const res = await runCli(workspace, [
      'init',
      tsOwnerTarget,
      '--stack',
      'ts-pnpm',
      '--owner',
      '@octocat',
    ]);
    expect(res.code).toBe(ExitCode.ok);
    const codeowners = readFileSync(join(tsOwnerTarget, '.github/CODEOWNERS'), 'utf8');
    expect(codeowners).toBe(
      [
        '/tooling/doc-harness/ @octocat',
        '/.agents/skills/dh-*/ @octocat',
        '/.claude/ @octocat',
        '/.codex/ @octocat',
        '/.gemini/ @octocat',
        '/AGENTS.md @octocat',
        '/CLAUDE.md @octocat',
        '/lefthook.yml @octocat',
        '/.github/ @octocat',
        '/.gitattributes @octocat',
        '/docs/policies/ @octocat',
        ...TS_PNPM_PROTECTED_PATHS.map((path) => `/${path} @octocat`),
        '',
      ].join('\n'),
    );
  });

  it('rejects when targetDir is a regular file, a symlink, or has a non-directory/broken-symlink ancestor', async () => {
    const fileTarget = join(workspace, 'regular-file');
    writeFileSync(fileTarget, 'hello');
    const fileRes = await runCli(workspace, ['init', fileTarget]);
    expect(fileRes.code).toBe(ExitCode.violation);
    expect(readFileSync(fileTarget, 'utf8')).toBe('hello');

    const childUnderFile = join(fileTarget, 'sub');
    const enotdirRes = await runCli(workspace, ['init', childUnderFile]);
    expect(enotdirRes.code).toBe(ExitCode.violation);

    const realDir = join(workspace, 'real-dir');
    mkdirSync(realDir);
    const linkTarget = join(workspace, 'link-dir');
    symlinkSync(realDir, linkTarget);
    const linkRes = await runCli(workspace, ['init', linkTarget]);
    expect(linkRes.code).toBe(ExitCode.violation);
    expect(readdirSync(realDir)).toEqual([]);

    const brokenLink = join(workspace, 'broken-ancestor');
    symlinkSync(join(workspace, 'does-not-exist'), brokenLink);
    const brokenAncestorRes = await runCli(workspace, ['init', join(brokenLink, 'child')]);
    expect(brokenAncestorRes.code).toBe(ExitCode.violation);
  });

  it('returns exit 2 without creating targetDir when io.bundlePath is missing', async () => {
    const target = join(workspace, 'missing-bundle-target');
    const res = await runCli(workspace, ['init', target], {
      bundlePath: join(workspace, 'nonexistent-dh.mjs'),
    });

    expect(res.code).toBe(ExitCode.internal);
    expect(res.out).toBe('');
    expect(res.err).toContain('init:');
    expect(existsSync(target)).toBe(false);
  });

  it('exports cleanEnv without GIT_* variables and serializeManifest with canonical key order', () => {
    expect(
      cleanEnv({
        PATH: '/usr/bin',
        GIT_DIR: '/tmp/a',
        GIT_WORK_TREE: '/tmp/b',
        HOME: '/tmp/home',
      }),
    ).toEqual({
      PATH: '/usr/bin',
      HOME: '/tmp/home',
    });

    expect(
      serializeManifest({
        dhSha256: 'abc',
        stack: 'none',
        sourceCommit: '1234567',
        version: '0.1.0',
      }),
    ).toBe(
      '{\n  "version": "0.1.0",\n  "sourceCommit": "1234567",\n  "stack": "none",\n  "dhSha256": "abc"\n}\n',
    );
  });

  it('rejects .git conflicts (broken symlink, external dir symlink, .GIT case variant) without touching outside targets', async () => {
    const outside = makeTempDir();
    try {
      const brokenOutside = join(outside, 'nonexistent-git');
      const brokenDir = join(workspace, 'git-broken-link');
      mkdirSync(brokenDir);
      symlinkSync(brokenOutside, join(brokenDir, '.git'));
      const brokenRes = await runCli(workspace, ['init', brokenDir]);
      expect(brokenRes.code).toBe(ExitCode.violation);
      expect(brokenRes.out).toBe('');
      expect(brokenRes.err).toContain('- .git');
      expect(existsSync(brokenOutside)).toBe(false);
      expect(existsSync(join(brokenDir, 'AGENTS.md'))).toBe(false);

      const outsidePlainDir = join(outside, 'plain-dir');
      mkdirSync(outsidePlainDir);
      const linkDir = join(workspace, 'git-dir-link');
      mkdirSync(linkDir);
      symlinkSync(outsidePlainDir, join(linkDir, '.git'));
      const linkRes = await runCli(workspace, ['init', linkDir]);
      expect(linkRes.code).toBe(ExitCode.violation);
      expect(linkRes.out).toBe('');
      expect(linkRes.err).toContain('- .git');
      expect(readdirSync(outsidePlainDir)).toEqual([]);
      expect(existsSync(join(linkDir, 'AGENTS.md'))).toBe(false);

      const upperGitDir = join(workspace, 'git-upper-case');
      mkdirSync(join(upperGitDir, '.GIT'), { recursive: true });
      writeFileSync(join(upperGitDir, '.GIT', 'user.txt'), 'keep', 'utf8');
      const upperRes = await runCli(workspace, ['init', upperGitDir]);
      expect(upperRes.code).toBe(ExitCode.violation);
      expect(upperRes.out).toBe('');
      expect(upperRes.err).toContain('- .git');
      expect(readdirSync(join(upperGitDir, '.GIT'))).toEqual(['user.txt']);
      expect(existsSync(join(upperGitDir, 'AGENTS.md'))).toBe(false);
    } finally {
      removeDir(outside);
    }
  });

  it('rejects an existing directory whose .git is a symlink to another repository .git', async () => {
    const otherRepo = join(workspace, 'other-repo');
    mkdirSync(otherRepo);
    initRepo(otherRepo);

    const linkedGitDir = join(workspace, 'symlinked-git-root');
    mkdirSync(linkedGitDir);
    symlinkSync(join(otherRepo, '.git'), join(linkedGitDir, '.git'));

    const res = await runCli(workspace, ['init', linkedGitDir]);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('.git');
    expect(existsSync(join(linkedGitDir, 'AGENTS.md'))).toBe(false);
  });

  it('allows existing git root accessed through a case-variant path on case-insensitive filesystems', async () => {
    const repoDir = join(workspace, 'MyCaseRepo');
    mkdirSync(repoDir);
    initRepo(repoDir);

    const lowerPath = join(workspace, 'mycaserepo');
    if (!existsSync(lowerPath)) return;

    const res = await runCli(workspace, ['init', 'mycaserepo']);
    expect(res.code).toBe(ExitCode.ok);
    expect(res.err).toBe('');
    expect(existsSync(join(repoDir, MANIFEST_PATH))).toBe(true);
  });

  it('rejects paths inside .git directories or bare repositories with exit 1', async () => {
    const normalRepo = join(workspace, 'normal-repo');
    mkdirSync(normalRepo);
    initRepo(normalRepo);

    const insideDotGit = join(normalRepo, '.git', 'subproj');
    const dotGitRes = await runCli(workspace, ['init', insideDotGit]);
    expect(dotGitRes.code).toBe(ExitCode.violation);
    expect(dotGitRes.out).toBe('');
    expect(dotGitRes.err).not.toBe('');
    expect(existsSync(insideDotGit)).toBe(false);

    const bareRepo = join(workspace, 'bare.git');
    mkdirSync(bareRepo);
    git(bareRepo, 'init', '--bare', '-q', '-b', 'main');
    const insideBare = join(bareRepo, 'subproj');
    const bareRes = await runCli(workspace, ['init', insideBare]);
    expect(bareRes.code).toBe(ExitCode.violation);
    expect(bareRes.out).toBe('');
    expect(bareRes.err).not.toBe('');
    expect(existsSync(insideBare)).toBe(false);
  });

  it('rejects circular symlink ancestors (ELOOP) with exit 1', async () => {
    const linkA = join(workspace, 'loop-a');
    const linkB = join(workspace, 'loop-b');
    symlinkSync(linkB, linkA);
    symlinkSync(linkA, linkB);

    const childRes = await runCli(workspace, ['init', join(linkA, 'sub')]);
    expect(childRes.code).toBe(ExitCode.violation);
    expect(childRes.out).toBe('');
    expect(childRes.err).toContain('순환 심볼릭 링크');

    const deepRes = await runCli(workspace, ['init', join(linkA, 'deep', 'sub')]);
    expect(deepRes.code).toBe(ExitCode.violation);
    expect(deepRes.out).toBe('');
    expect(deepRes.err).toContain('순환 심볼릭 링크');
  });

  it('preserves non-UTF-8 bytes in existing .gitignore when appending the marker block', async () => {
    const target = join(workspace, 'non-utf8-gitignore');
    mkdirSync(target);
    // CP949 comment "# 한글\n" + Latin-1 comment "# café\n" + "dist/"
    const rawExisting = Buffer.from([
      0x23, 0x20, 0xc7, 0xd1, 0xb1, 0xdb, 0x0a, 0x23, 0x20, 0x63, 0x61, 0x66, 0xe9, 0x0a, 0x64,
      0x69, 0x73, 0x74, 0x2f,
    ]);
    writeFileSync(join(target, '.gitignore'), rawExisting);

    const res = await runCli(workspace, ['init', target]);
    expect(res.code).toBe(ExitCode.ok);
    expect(res.err).toBe('');

    const updated = readFileSync(join(target, '.gitignore'));
    const expected = Buffer.concat([
      rawExisting,
      Buffer.from('\n\n', 'utf8'),
      Buffer.from(gitignoreBlock(), 'utf8'),
    ]);
    expect(updated.equals(expected)).toBe(true);
    expect(updated.includes(Buffer.from([0xef, 0xbf, 0xbd]))).toBe(false);
  });
});
