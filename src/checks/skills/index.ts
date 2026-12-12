import type { FileView } from '../../fs/view.ts';
import type { Problem } from '../../output.ts';
import { readMarkdown, splitLines } from '../markdown.ts';
import { kebabPattern } from '../patterns.ts';
import { unknownCommand } from './commands.ts';
import { parseFrontmatter } from './frontmatter.ts';

/** Where `dh check` looks for skills; the source repository keeps them in `skills/`. */
export const SKILLS_DIR = '.agents/skills';

const call =
  /node tooling\/doc-harness\/dh\.mjs(?![\w-])(?:[ \t]+([^\s`'"),.;:]+))?(?:[ \t]+([^\s`'"),.;:]+))?/g;

interface SkillFile {
  readonly path: string;
  /** The directory name, which is how a problem names the skill. */
  readonly dir: string;
}

function skillFiles(files: FileView, root: string): readonly SkillFile[] {
  const found: SkillFile[] = [];
  for (const path of files.paths()) {
    if (!path.startsWith(`${root}/`)) continue;
    const [dir, name, ...rest] = path.slice(root.length + 1).split('/');
    if (dir !== undefined && name === 'SKILL.md' && rest.length === 0) found.push({ path, dir });
  }
  return found;
}

const length = (text: string): number => Array.from(text).length;

/** `skill-invalid` for every `<root>/<name>/SKILL.md`. */
export function checkSkillsValid(files: FileView, root: string): Problem[] {
  const problems: Problem[] = [];
  for (const { path, dir } of skillFiles(files, root)) {
    const report = (line: number, reason: string): void => {
      problems.push({ file: path, line, rule: 'skill-invalid', message: `스킬 ${dir}: ${reason}` });
    };
    const frontmatter = parseFrontmatter(splitLines(files.read(path)));
    if (frontmatter === undefined) {
      report(1, 'frontmatter 가 없다');
      continue;
    }
    const name = frontmatter.fields.get('name');
    const description = frontmatter.fields.get('description');
    if (name === undefined || length(name.value) > 64 || !kebabPattern.test(name.value)) {
      report(
        name?.line ?? 1,
        'name 은 1~64자의 소문자·숫자·하이픈이어야 하고 앞뒤와 연속 하이픈은 쓸 수 없다',
      );
    } else if (name.value !== dir) {
      report(name.line, 'name 이 디렉터리 이름과 다르다');
    }
    if (
      description === undefined ||
      length(description.value) < 1 ||
      length(description.value) > 1024
    ) {
      report(description?.line ?? 1, 'description 은 1~1024자여야 한다');
    }
  }
  return problems;
}

/** `skill-unknown-command` for every `<root>/<name>/SKILL.md`; code blocks count, frontmatter does not. */
export function checkSkillCommands(files: FileView, root: string): Problem[] {
  const problems: Problem[] = [];
  for (const { path } of skillFiles(files, root)) {
    const lines = readMarkdown(files.read(path));
    const body = parseFrontmatter(lines)?.end ?? 0;
    for (const line of lines.filter(({ number }) => number > body)) {
      for (const [, first, second] of line.text.matchAll(call)) {
        const command = unknownCommand(first, second);
        if (command === undefined) continue;
        problems.push({
          file: path,
          line: line.number,
          rule: 'skill-unknown-command',
          message: `스킬이 CLI 에 없는 명령 "${command}" 을 부른다`,
        });
      }
    }
  }
  return problems;
}
