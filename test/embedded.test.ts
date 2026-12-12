import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { optionalRoots, renderEmbedded } from '../scripts/embedded-source.ts';
import { sourceCommit } from '../scripts/source-commit.ts';
import { commitAll, git, initRepo } from './helpers/git.ts';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dh-embed-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('renderEmbedded', () => {
  it('maps sorted posix paths to contents and skips missing optional roots', () => {
    mkdirSync(join(root, 'skills/b'), { recursive: true });
    mkdirSync(join(root, 'skills/a'), { recursive: true });
    writeFileSync(join(root, 'skills/b/SKILL.md'), 'b\n');
    writeFileSync(join(root, 'skills/a/SKILL.md'), 'a\n');
    expect(renderEmbedded(root, ['skills', 'stacks'], ['stacks'])).toBe(
      'export const embeddedFiles: Readonly<Record<string, string>> = {\n' +
        '  "skills/a/SKILL.md": "a\\n",\n' +
        '  "skills/b/SKILL.md": "b\\n",\n' +
        '};\n',
    );
  });

  it('throws for a missing required root', () => {
    expect(() => renderEmbedded(root, ['skills'], [])).toThrow('ENOENT');
  });

  it('requires all four default embedded roots including stacks/', () => {
    expect(optionalRoots).toEqual([]);
    mkdirSync(join(root, 'skills'), { recursive: true });
    mkdirSync(join(root, 'templates'), { recursive: true });
    mkdirSync(join(root, 'selftest'), { recursive: true });
    expect(() => renderEmbedded(root)).toThrow('ENOENT: embedded root stacks/ does not exist');
  });

  it('throws for a symlink instead of skipping it', () => {
    writeFileSync(join(root, 'real.md'), 'x');
    mkdirSync(join(root, 'skills'));
    symlinkSync('../real.md', join(root, 'skills/link.md'));
    expect(() => renderEmbedded(root, ['skills'], [])).toThrow(
      'skills/link.md is not a regular file or directory',
    );
  });

  it('throws for a file that is not valid UTF-8', () => {
    mkdirSync(join(root, 'skills'));
    writeFileSync(join(root, 'skills/bad.md'), Buffer.from([0xff, 0xfe]));
    expect(() => renderEmbedded(root, ['skills'], [])).toThrow('skills/bad.md is not valid UTF-8');
  });

  describe('in a git working tree', () => {
    beforeEach(() => {
      initRepo(root);
      writeFileSync(join(root, '.gitignore'), '.DS_Store\n*.bak\n');
      mkdirSync(join(root, 'skills'));
      writeFileSync(join(root, 'skills/a.md'), 'a\n');
      writeFileSync(join(root, 'skills/gone.md'), 'gone\n');
      commitAll(root, 'init');
    });

    it('embeds what git lists and skips ignored files, even invalid UTF-8 ones', () => {
      writeFileSync(join(root, 'skills/.DS_Store'), Buffer.from([0xff, 0xfe]));
      writeFileSync(join(root, 'skills/a.md.bak'), 'old\n');
      writeFileSync(join(root, 'skills/new.md'), 'new\n');
      rmSync(join(root, 'skills/gone.md'));
      expect(renderEmbedded(root, ['skills', 'stacks'], ['stacks'])).toBe(
        'export const embeddedFiles: Readonly<Record<string, string>> = {\n' +
          '  "skills/a.md": "a\\n",\n' +
          '  "skills/new.md": "new\\n",\n' +
          '};\n',
      );
    });

    it('still rejects a missing required root', () => {
      expect(() => renderEmbedded(root, ['templates'], [])).toThrow('ENOENT');
    });
  });
});

describe('sourceCommit', () => {
  beforeEach(() => {
    initRepo(root);
    writeFileSync(join(root, '.gitignore'), '*.bak\n');
    commitAll(root, 'init');
  });

  it('is HEAD when clean and ignores ignored files', () => {
    const head = git(root, 'rev-parse', 'HEAD').trim();
    writeFileSync(join(root, 'x.bak'), 'x');
    expect(sourceCommit(root)).toBe(head);
  });

  it('marks untracked files dirty even with status.showUntrackedFiles=no', () => {
    git(root, 'config', 'status.showUntrackedFiles', 'no');
    writeFileSync(join(root, 'new.md'), 'x');
    expect(sourceCommit(root)).toMatch(/^[0-9a-f]{40}-dirty$/);
  });
});
