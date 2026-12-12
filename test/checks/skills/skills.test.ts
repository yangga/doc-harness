import { describe, expect, it } from 'vitest';

import { embeddedFiles } from '../../../src/embedded/files.ts';
import { knownCommands, unknownCommand } from '../../../src/checks/skills/commands.ts';
import { checkSkillCommands, checkSkillsValid } from '../../../src/checks/skills/index.ts';
import { memoryView } from '../../../src/fs/memory.ts';

const skill = (fields: string, body = '# 본문\n'): string => `---\n${fields}\n---\n${body}`;
const valid = 'name: dh-x\ndescription: 설명';

const view = (files: Record<string, string>): ReturnType<typeof memoryView> => memoryView(files);

const reasons = (files: Record<string, string>): string[] =>
  checkSkillsValid(view(files), 'skills').map(({ line, message }) => `${String(line)} ${message}`);

describe('the embedded source skills', () => {
  const sources = Object.fromEntries(
    Object.entries(embeddedFiles).filter(([path]) => path.startsWith('skills/')),
  );

  it('are the 7 skills of the source repository', () => {
    expect(Object.keys(sources).filter((path) => path.endsWith('/SKILL.md'))).toHaveLength(7);
  });

  it('are valid and call only commands the CLI has', () => {
    expect(checkSkillsValid(view(sources), 'skills')).toEqual([]);
    expect(checkSkillCommands(view(sources), 'skills')).toEqual([]);
  });
});

describe('checkSkillsValid', () => {
  it('accepts a skill whose name is its directory name', () => {
    expect(reasons({ 'skills/dh-x/SKILL.md': skill(valid) })).toEqual([]);
    expect(reasons({ 'skills/a1/SKILL.md': skill('name: a1\ndescription: x') })).toEqual([]);
  });

  it('looks only at <root>/<name>/SKILL.md', () => {
    expect(
      reasons({
        'skills/SKILL.md': '없음',
        'skills/x/y/SKILL.md': '없음',
        'skills/x/README.md': '없음',
        'other/x/SKILL.md': '없음',
      }),
    ).toEqual([]);
  });

  it('names the directory and points at the line of the field', () => {
    expect(reasons({ 'skills/dh-x/SKILL.md': '# 본문\n' })).toEqual([
      '1 스킬 dh-x: frontmatter 가 없다',
    ]);
    expect(reasons({ 'skills/dh-x/SKILL.md': skill('name: dh-y\ndescription: x') })).toEqual([
      '2 스킬 dh-x: name 이 디렉터리 이름과 다르다',
    ]);
    expect(reasons({ 'skills/dh-x/SKILL.md': skill('other: 1\ndescription:') })).toEqual([
      '1 스킬 dh-x: name 은 1~64자의 소문자·숫자·하이픈이어야 하고 앞뒤와 연속 하이픈은 쓸 수 없다',
      '3 스킬 dh-x: description 은 1~1024자여야 한다',
    ]);
  });

  it('rejects names that are not 1-64 lower-case letters, digits and single inner hyphens', () => {
    for (const name of ['', 'Dh', '-a', 'a-', 'a--b', 'a_b', 'a b', 'a'.repeat(65)]) {
      const files = { 'skills/x/SKILL.md': skill(`name: ${name}\ndescription: d`) };
      expect(reasons(files), name).toHaveLength(1);
    }
    const long = 'a'.repeat(64);
    expect(
      reasons({ [`skills/${long}/SKILL.md`]: skill(`name: ${long}\ndescription: d`) }),
    ).toEqual([]);
  });

  it('counts description characters, not bytes, and allows 1024 of them', () => {
    expect(
      reasons({ 'skills/x/SKILL.md': skill(`name: x\ndescription: ${'가'.repeat(1024)}`) }),
    ).toEqual([]);
    expect(
      reasons({ 'skills/x/SKILL.md': skill(`name: x\ndescription: ${'가'.repeat(1025)}`) }),
    ).toHaveLength(1);
    expect(reasons({ 'skills/x/SKILL.md': skill('name: x\ndescription: d') })).toEqual([]);
  });
});

describe('unknownCommand', () => {
  it('knows every listed command', () => {
    for (const command of knownCommands) {
      const [first, second] = command.split(' ');
      expect(unknownCommand(first, second), command).toBeUndefined();
    }
  });

  it('adds the subcommand only for a command that has subcommands', () => {
    expect(unknownCommand('bogus', 'new')).toBe('bogus');
    expect(unknownCommand('rules', 'bogus')).toBeUndefined();
    expect(unknownCommand('change', 'bogus')).toBe('change bogus');
    expect(unknownCommand('change', '--title')).toBe('change');
    expect(unknownCommand('change', undefined)).toBe('change');
    expect(unknownCommand('stack', 'ts-pnpm')).toBeUndefined();
    expect(unknownCommand('stack', 'other')).toBe('stack other');
  });

  it('does not take an option or nothing for a command', () => {
    expect(unknownCommand(undefined, undefined)).toBeUndefined();
    expect(unknownCommand('--version', undefined)).toBeUndefined();
    expect(unknownCommand('-h', 'x')).toBeUndefined();
  });
});

describe('checkSkillCommands', () => {
  const run = (body: string, fields = valid): string[] =>
    checkSkillCommands(view({ 'skills/dh-x/SKILL.md': skill(fields, body) }), 'skills').map(
      ({ line, message }) => `${String(line)} ${message}`,
    );

  it('reads calls in prose, code spans and code blocks, one problem per call', () => {
    const body =
      '\n`node tooling/doc-harness/dh.mjs a1` 와 node tooling/doc-harness/dh.mjs b2, 끝.\n\n```sh\nnode tooling/doc-harness/dh.mjs policy new GREET x\nnode tooling/doc-harness/dh.mjs policy zap\n```\n';
    expect(run(body)).toEqual([
      '6 스킬이 CLI 에 없는 명령 "a1" 을 부른다',
      '6 스킬이 CLI 에 없는 명령 "b2" 을 부른다',
      '10 스킬이 CLI 에 없는 명령 "policy zap" 을 부른다',
    ]);
  });

  it('ignores calls without a command, other programs and other paths', () => {
    expect(
      run(
        '\nnode tooling/doc-harness/dh.mjs\nnode tooling/doc-harness/dh.mjs --version\nnode tooling/doc-harness/dh.mjsx bogus\ndh bogus\nnode other/dh.mjs bogus\n<!-- node tooling/doc-harness/dh.mjs bogus -->\n',
      ),
    ).toEqual([]);
  });

  it('skips the frontmatter and files that are not SKILL.md', () => {
    expect(run('# x\n', 'name: dh-x\ndescription: node tooling/doc-harness/dh.mjs bogus')).toEqual(
      [],
    );
    expect(
      checkSkillCommands(
        view({ 'skills/dh-x/notes.md': 'node tooling/doc-harness/dh.mjs bogus' }),
        'skills',
      ),
    ).toEqual([]);
  });

  it('reads a file with no frontmatter from its first line', () => {
    expect(
      checkSkillCommands(
        view({ 'skills/dh-x/SKILL.md': 'node tooling/doc-harness/dh.mjs bogus\n' }),
        'skills',
      ).map(({ line }) => line),
    ).toEqual([1]);
  });
});
