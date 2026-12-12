import type { FileView } from '../../fs/view.ts';
import type { Problem } from '../../output.ts';
import { readMarkdown } from '../markdown.ts';
import { changeIdPattern } from '../patterns.ts';
import { decisionTableOf, isAgentDecider, isNone } from '../policies/docs.ts';
import { parseChangeJson, type ChangeJson } from './change-json.ts';

export const CHANGES_ROOT = 'docs/changes';
const ARCHIVE = 'archive';

export interface ChangeFolder {
  /** The folder name, which is the change id when the change is valid. */
  readonly name: string;
  readonly archived: boolean;
  readonly dir: string;
  readonly jsonPath: string;
}

/** A change folder with its change.json when that file has the right format. */
export interface ReadChange {
  readonly folder: ChangeFolder;
  readonly change: ChangeJson | undefined;
}

const OPEN_FILES = ['proposal.md', 'tasks.md', 'decisions.md'] as const;

function folderOf(path: string): ChangeFolder | undefined {
  const rest = path.startsWith(`${CHANGES_ROOT}/`) ? path.slice(CHANGES_ROOT.length + 1) : '';
  const parts = rest.split('/');
  const archived = parts[0] === ARCHIVE;
  const name = archived ? parts[1] : parts[0];
  if (name === undefined || name === '' || parts.length < (archived ? 3 : 2)) return undefined;
  const dir = archived ? `${CHANGES_ROOT}/${ARCHIVE}/${name}` : `${CHANGES_ROOT}/${name}`;
  return { name, archived, dir, jsonPath: `${dir}/change.json` };
}

/** The change folders of docs/changes/ (a folder with at least one file), open ones then archived, by name. */
export function changeFolders(files: FileView): readonly ChangeFolder[] {
  const found = new Map<string, ChangeFolder>();
  for (const path of files.paths()) {
    const folder = folderOf(path);
    if (folder !== undefined) found.set(folder.dir, folder);
  }
  return [...found.values()];
}

function problem(file: string, line: number, message: string): Problem {
  return { file, line, rule: 'change-invalid', message };
}

/** decisions.md of a change: `없음`, or a table of decisions made by people. */
export function checkChangeDecisionsFile(path: string, content: string): Problem[] {
  const body = readMarkdown(content)
    .filter((line) => line.text.trim() !== '')
    .map((line) => ({ ...line, text: line.text.trim() }));
  if (isNone(body)) return [];
  const table = decisionTableOf(body);
  if (table === undefined || table.trailing.length > 0) {
    return [
      problem(
        path,
        body[0]?.number ?? 1,
        'decisions.md 는 "없음" 이거나 열이 날짜, 결정, 결정자, 근거 인 표여야 한다',
      ),
    ];
  }
  return table.rows.flatMap((row) => {
    const decider = row.cells[2] ?? '';
    return isAgentDecider(decider)
      ? [problem(path, row.number, `결정자 "${decider}" 은 AI 에이전트다`)]
      : [];
  });
}

function checkChangeJson(
  { name, archived, jsonPath }: ChangeFolder,
  files: FileView,
  problems: Problem[],
): ChangeJson | undefined {
  if (!files.exists(jsonPath)) {
    problems.push(problem(jsonPath, 1, `${jsonPath} 가 없다`));
    return undefined;
  }
  const parsed = parseChangeJson(files.read(jsonPath), name);
  if (!parsed.ok) {
    problems.push(problem(jsonPath, parsed.line, `change.json: ${parsed.reason}`));
    return undefined;
  }
  const { change } = parsed;
  if (archived && change.result === null) {
    problems.push(problem(jsonPath, change.resultLine, '보관된 변경에는 result 가 있어야 한다'));
    return undefined;
  }
  if (!archived && change.result !== null) {
    problems.push(
      problem(jsonPath, change.resultLine, 'change.json: result 는 null 이어야 한다(열린 변경)'),
    );
    return undefined;
  }
  return change;
}

/**
 * Reads every change folder and reports `change-invalid`. An open change is checked for its
 * folder name, change.json, the four files and decisions.md; an archived one only for change.json
 * and its result. These checks need neither the registry nor the config.
 */
export function readChanges(files: FileView): {
  changes: readonly ReadChange[];
  problems: Problem[];
} {
  const problems: Problem[] = [];
  const changes = changeFolders(files).map((folder): ReadChange => {
    if (!folder.archived) {
      if (!changeIdPattern.test(folder.name)) {
        problems.push(problem(folder.jsonPath, 1, '변경 폴더 이름은 YYYY-MM-DD-slug 여야 한다'));
      }
      for (const name of OPEN_FILES) {
        const path = `${folder.dir}/${name}`;
        if (!files.exists(path)) problems.push(problem(folder.jsonPath, 1, `${path} 가 없다`));
      }
      const decisions = `${folder.dir}/decisions.md`;
      if (files.exists(decisions)) {
        problems.push(...checkChangeDecisionsFile(decisions, files.read(decisions)));
      }
    }
    return { folder, change: checkChangeJson(folder, files, problems) };
  });
  return { changes, problems };
}

/** `open-change-on-merge`: with the merge gate, no open change may be left. */
export function checkOpenChanges(changes: readonly ReadChange[]): Problem[] {
  return changes
    .filter(({ folder }) => !folder.archived)
    .map(({ folder }) => ({
      file: folder.jsonPath,
      line: 1,
      rule: 'open-change-on-merge',
      message: `열린 변경 ${folder.name} 가 남아 있다. 병합 전에 dh change close 로 닫는다`,
    }));
}
