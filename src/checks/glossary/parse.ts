import type { Problem } from '../../output.ts';
import {
  outsideFences,
  readMarkdown,
  splitCells,
  tableOf,
  titleOf,
  type Line,
  type Table,
} from '../markdown.ts';
import { kebabPattern } from '../patterns.ts';
import type { DomainEntry } from '../registry.ts';

export const GLOSSARY_DIR = 'docs/glossary';

export const glossaryColumns = ['용어', '코드', '정의', '쓰지 않는 말'] as const;

const NONE = '없음';
const domainMeta = /^- 영역:\s*([A-Z]{2,8}) \((.+)\)\s*$/s;

export interface GlossaryTerm {
  readonly line: number;
  readonly term: string;
  /** The code values, without backticks; empty for 없음. */
  readonly codes: readonly string[];
  /** The 쓰지 않는 말 words; empty for 없음. */
  readonly avoid: readonly string[];
}

export interface GlossaryFile {
  readonly path: string;
  /** The registry domain the `- 영역:` line names, when code and name both match; else undefined. */
  readonly domain: DomainEntry | undefined;
  /** The well-formed rows. */
  readonly terms: readonly GlossaryTerm[];
}

/** A Markdown file directly under docs/glossary/ other than README.md. */
export function isGlossaryFile(path: string): boolean {
  if (!path.startsWith(`${GLOSSARY_DIR}/`) || !path.endsWith('.md')) return false;
  const name = path.slice(GLOSSARY_DIR.length + 1);
  return !name.includes('/') && name !== 'README.md';
}

/** The file name without `docs/glossary/` and `.md`. */
export function glossaryName(path: string): string {
  return path.slice(GLOSSARY_DIR.length + 1, -'.md'.length);
}

/** The values of a code cell, or undefined when it is neither 없음 nor comma-separated backticked values. */
export function parseCodes(cell: string): readonly string[] | undefined {
  if (cell === NONE) return [];
  const codes: string[] = [];
  for (const item of cell.split(',')) {
    const code = /^`([^`,]+)`$/.exec(item.trim())?.[1];
    if (code === undefined || code.trim() === '') return undefined;
    codes.push(code);
  }
  return codes;
}

function parseWords(cell: string): readonly string[] {
  return cell === NONE
    ? []
    : cell
        .split(',')
        .map((word) => word.trim())
        .filter((word) => word !== '');
}

/** The term table (header, delimiter, rows up to a blank or non-table line) and the table lines after it. */
function readTable(lines: readonly Line[]): {
  header: Line | undefined;
  table: Table | undefined;
  extra: readonly Line[];
} {
  const start = lines.findIndex(
    (line) =>
      line.text.trim().startsWith('|') &&
      splitCells(line.text.trim()).join('|') === glossaryColumns.join('|'),
  );
  const header = lines[start];
  if (header === undefined) return { header, table: undefined, extra: [] };
  const block: Line[] = [];
  for (const line of lines.slice(start)) {
    if (line.text.trim() === '') break;
    block.push({ ...line, text: line.text.trim() });
  }
  const table = tableOf(block);
  if (table === undefined) return { header, table, extra: [] };
  const rest = lines.slice(start + 2 + table.rows.length);
  return { header, table, extra: rest.filter((line) => line.text.trim().startsWith('|')) };
}

/**
 * Reads one glossary file: the rules of the file itself (file name, `- 영역:` line, title,
 * table, rows, codes) and the terms of its well-formed rows. `domains` are the registry domains
 * that pass `domain-format`; a file whose `- 영역:` line matches none of them has no domain.
 */
export function parseGlossaryFile(
  path: string,
  content: string,
  domains: readonly DomainEntry[],
): { readonly file: GlossaryFile; readonly problems: readonly Problem[] } {
  const problems: Problem[] = [];
  const report = (line: number, rule: string, message: string): void => {
    problems.push({ file: path, line, rule, message });
  };
  const lines = outsideFences(readMarkdown(content));

  if (!kebabPattern.test(glossaryName(path))) {
    report(1, 'glossary-file-name', `${path} 의 이름은 소문자 kebab-case 여야 한다`);
  }

  const metaLine = lines.find((line) => line.text.startsWith('- 영역:'));
  const [, code, name] = domainMeta.exec(metaLine?.text ?? '') ?? [];
  const named = domains.find((domain) => domain.code === code);
  const domain = named?.name === name ? named : undefined;
  if (domain === undefined) {
    report(
      metaLine?.number ?? 1,
      'glossary-domain',
      '"- 영역: <CODE> (<영역 이름>)" 줄이 필요하고 registry 의 영역과 같아야 한다',
    );
  }

  const title = titleOf(lines);
  const expectedName = named?.name ?? '<영역 이름>';
  const titleOk =
    title !== undefined &&
    (named === undefined
      ? /^# 용어집: \S/.test(title.text.trim())
      : title.text.trim() === `# 용어집: ${expectedName}`);
  if (!titleOk) {
    report(
      title?.number ?? 1,
      'glossary-title',
      `첫 제목은 "# 용어집: ${expectedName}" 이어야 한다`,
    );
  }

  const { header, table, extra } = readTable(lines);
  if (table === undefined) {
    report(
      header?.number ?? 1,
      'glossary-table',
      '열이 용어, 코드, 정의, 쓰지 않는 말 인 표가 필요하다',
    );
  }
  for (const line of extra) report(line.number, 'glossary-table', '용어는 표 하나에만 쓴다');

  const terms: GlossaryTerm[] = [];
  for (const row of table?.rows ?? []) {
    const [term = '', codeCell = '', , avoidCell = ''] = row.cells;
    if (row.cells.length !== glossaryColumns.length || row.cells.some((cell) => cell === '')) {
      report(
        row.number,
        'glossary-row-invalid',
        '용어 행에는 네 칸이 모두 있어야 한다. 코드나 쓰지 않는 말이 없으면 "없음" 을 쓴다',
      );
      continue;
    }
    const codes = parseCodes(codeCell);
    if (codes === undefined) {
      report(
        row.number,
        'glossary-code-format',
        '코드는 "없음" 이거나 백틱으로 감싼 값을 쉼표로 이은 것이어야 한다',
      );
      continue;
    }
    terms.push({ line: row.number, term, codes, avoid: parseWords(avoidCell) });
  }
  return { file: { path, domain, terms }, problems };
}
