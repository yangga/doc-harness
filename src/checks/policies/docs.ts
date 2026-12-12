import type { Problem } from '../../output.ts';
import {
  isSeparatedTableHeader,
  maskFences,
  metaBefore,
  metaBlock,
  readMarkdown,
  sameColumns,
  sectionsOf,
  tableOf,
  titleOf,
  type Line,
  type MetaLine,
  type Table,
} from '../markdown.ts';
import { agentDeciderPattern, datePattern, placeholderPattern } from '../patterns.ts';
import type { DomainEntry, PolicyEntry } from '../registry.ts';
import { companionPath, fileNameOf } from './paths.ts';

export const REQUIRED_SECTIONS = ['목적', '적용 범위', '규칙', '근거', '강제 수단'] as const;
const SEPARATED_SECTIONS = ['미결 질문', '결정 기록'] as const;
const QUESTION_COLUMNS = ['번호', '질문', '선택지', '추천'] as const;
const DECISION_COLUMNS = ['날짜', '결정', '결정자', '근거'] as const;

type Report = (line: number, rule: string, message: string) => void;

/** Reports problems against `file`, which every rule of one policy file shares. */
function reporter(file: string, problems: Problem[]): Report {
  return (line, rule, message) => {
    problems.push({ file, line, rule, message });
  };
}

/** Whether a decider names an AI agent. Decisions are the people's. */
export function isAgentDecider(decider: string): boolean {
  return agentDeciderPattern.test(decider);
}

/** The decision-file table when `body` is one with the decision columns. */
export function decisionTableOf(body: readonly Line[]): Table | undefined {
  const table = tableOf(body);
  return table !== undefined && sameColumns(table.header, DECISION_COLUMNS) ? table : undefined;
}

/** The question-file table when `body` is one with the question columns. */
export function questionTableOf(body: readonly Line[]): Table | undefined {
  const table = tableOf(body);
  return table !== undefined && sameColumns(table.header, QUESTION_COLUMNS) ? table : undefined;
}

/** Whether the file body is the single line `없음`. */
export function isNone(body: readonly Line[]): boolean {
  return body.length === 1 && body[0]?.text === '없음';
}

/** Whether a decision row has the four cells: a YYYY-MM-DD date, a decision, a decider, a reason. */
function isWellFormedDecision(row: Table['rows'][number]): boolean {
  const [date = '', decision = '', decider = '', reason = ''] = row.cells;
  return (
    row.cells.length === DECISION_COLUMNS.length &&
    datePattern.test(date) &&
    decision !== '' &&
    decider !== '' &&
    reason !== ''
  );
}

/** The well-formed decision rows whose decider is not an AI agent. */
export function humanDecisionRows(table: Table): Table['rows'] {
  return table.rows.filter(
    (row) => isWellFormedDecision(row) && !isAgentDecider(row.cells[2] ?? ''),
  );
}

function checkTitle(lines: readonly Line[], expected: string, report: Report): void {
  const title = titleOf(lines);
  if (title?.text.trim() !== expected) {
    report(title?.number ?? 1, 'title-mismatch', `첫 제목은 "${expected}" 이어야 한다`);
  }
}

function checkMeta(
  meta: ReadonlyMap<string, MetaLine>,
  expected: readonly (readonly [string, string | undefined])[],
  report: Report,
): void {
  for (const [name, value] of expected) {
    if (value === undefined) continue;
    const found = meta.get(name);
    if (found === undefined) {
      report(1, 'missing-meta', `제목 아래에 "- ${name}: 값" 줄이 없다`);
    } else if (found.value !== value) {
      report(
        found.number,
        'meta-mismatch',
        `"- ${name}:" 값은 "${value}" 이어야 한다(registry 와 일치)`,
      );
    }
  }
}

function checkPlaceholders(lines: readonly Line[], report: Report): void {
  for (const line of lines) {
    if (placeholderPattern.test(line.text)) {
      report(
        line.number,
        'placeholder-left',
        '자리표시자({{, TODO, TBD)가 남았다. 채우거나 미결 질문으로 옮긴다',
      );
    }
  }
}

/** Sections and placeholders apply from 승인 on; a 초안 may still be a template. */
function isFinished(entry: PolicyEntry): boolean {
  return entry.status !== '초안';
}

/** The separated section (미결 질문 or 결정 기록) a heading line of level 2 to 6 names, or undefined. */
function separatedHeadingOf(text: string): (typeof SEPARATED_SECTIONS)[number] | undefined {
  const heading = /^#{2,6}[ \t]+(.+?)[ \t]*$/s.exec(text)?.[1];
  return SEPARATED_SECTIONS.find((name) => heading?.startsWith(name) === true);
}

function escapeSectionName(name: string): string {
  return name.replace(/[\\"\p{Cc}\p{Cf}\p{Zs}\u2028\u2029]/gu, (char) => {
    if (char === ' ') return ' ';
    if (char === '\\' || char === '"') return `\\${char}`;
    const code = char.codePointAt(0) ?? 0;
    return code <= 0xffff
      ? `\\u${code.toString(16).padStart(4, '0')}`
      : `\\u{${code.toString(16)}}`;
  });
}

/**
 * Each required section once, in order, and no other `## ` section (review N-H2: a section
 * named `규칙` plus an NBSP, or an invisible one, would carry rules past section-order and
 * rulesHash). A missing section is missing-section's; the first of a repeated name is the one
 * judged for emptiness, as rulesHash reads the first `## 규칙`. section-order points at the first
 * heading out of place when every name is there, else at the second heading of a repeated name,
 * or at the first section that is not a required one when that comes earlier (with its own
 * message and escaped name; review R4-L1). A 미결 질문 or 결정 기록 section is separated-section's.
 */
function checkSections(lines: readonly Line[], report: Report): void {
  const sections = sectionsOf(lines);
  const unknown = sections.find(
    (section) =>
      !REQUIRED_SECTIONS.some((name) => name === section.name) &&
      separatedHeadingOf(`## ${section.name}`) === undefined,
  );
  const firstSection = sections[0]?.line ?? lines.length + 1;
  const present = sections.filter((section) =>
    REQUIRED_SECTIONS.some((name) => name === section.name),
  );
  for (const name of REQUIRED_SECTIONS) {
    const section = present.find((candidate) => candidate.name === name);
    if (section === undefined) {
      report(firstSection, 'missing-section', `절 "## ${name}" 이 없다`);
    } else if (section.body.length === 0) {
      report(section.line, 'empty-section', `절 "## ${name}" 이 비었다`);
    }
  }
  const complete = REQUIRED_SECTIONS.every((name) =>
    present.some((section) => section.name === name),
  );
  const misplaced = complete
    ? present.find((section, index) => section.name !== REQUIRED_SECTIONS[index])
    : present.find((section, index) =>
        present.slice(0, index).some((earlier) => earlier.name === section.name),
      );
  if (unknown !== undefined && (misplaced === undefined || unknown.line < misplaced.line)) {
    report(
      unknown.line,
      'section-order',
      `절 "## ${escapeSectionName(unknown.name)}" 은 정책 본문에 쓸 수 없다(하위 내용은 ###)`,
    );
  } else if (misplaced !== undefined) {
    report(misplaced.line, 'section-order', `절은 ${REQUIRED_SECTIONS.join(', ')} 순서여야 한다`);
  }
}

function checkSeparated(entry: PolicyEntry, lines: readonly Line[], report: Report): void {
  const target = (name: (typeof SEPARATED_SECTIONS)[number]): string =>
    companionPath(entry.path, name === '미결 질문' ? 'questions' : 'decisions');
  for (const line of lines) {
    const named = separatedHeadingOf(line.text);
    const tabled = isSeparatedTableHeader(line.text);
    const separated = named ?? tabled;
    if (separated !== undefined) {
      report(
        line.number,
        'separated-section',
        `"${separated}" 은 정책 본문이 아니라 ${target(separated)} 에 둔다`,
      );
    }
  }
}

/**
 * Checks one registered policy body against its registry entry. `domain` is the entry's domain
 * when it is declared and well formed, else undefined (the `- 영역:` line is then not compared).
 */
export function checkPolicyBody(
  entry: PolicyEntry,
  domain: DomainEntry | undefined,
  content: string,
): readonly Problem[] {
  const problems: Problem[] = [];
  const report = reporter(entry.path, problems);
  const lines = maskFences(readMarkdown(content));
  checkTitle(lines, `# ${entry.key}. ${entry.title}`, report);

  const meta = metaBefore(lines);
  const name = fileNameOf(entry.path);
  checkMeta(
    meta,
    [
      ['키', entry.key],
      ['상태', entry.status],
      ['영역', domain === undefined ? undefined : `${domain.code} (${domain.name})`],
      ['미결 질문', `[미결 질문](questions/${name})`],
      ['결정 기록', `[결정 기록](decisions/${name})`],
    ],
    report,
  );
  if (entry.status === '시행') {
    // The missing 승인일 of a 승인 policy is approved-incomplete's.
    const approved = meta.get('승인일');
    if (!datePattern.test(approved?.value ?? '')) {
      report(approved?.number ?? 1, 'missing-meta', '제목 아래에 "- 승인일: 값" 줄이 없다');
    }
    const effective = meta.get('시행일');
    if (!datePattern.test(effective?.value ?? '')) {
      report(
        effective?.number ?? 1,
        'effective-date',
        '시행 정책에는 "- 시행일: YYYY-MM-DD" 가 필요하다',
      );
    }
  }
  if (isFinished(entry)) {
    checkSections(lines, report);
    checkPlaceholders(lines, report);
  }
  checkSeparated(entry, lines, report);
  return problems;
}

/** The title and `- 정책:` link every questions or decisions file has; returns the body below them. */
function checkCompanion(
  entry: PolicyEntry,
  kind: (typeof SEPARATED_SECTIONS)[number],
  content: string,
  report: Report,
): readonly Line[] {
  const lines = readMarkdown(content);
  checkTitle(lines, `# ${entry.key} ${kind}`, report);
  const { meta, body } = metaBlock(lines);
  checkMeta(
    meta,
    [['정책', `[${entry.key}. ${entry.title}](../${fileNameOf(entry.path)})`]],
    report,
  );
  if (isFinished(entry)) checkPlaceholders(lines, report);
  return body;
}

/** Checks the open questions file of a policy: `없음`, or a table of questions. */
export function checkQuestions(entry: PolicyEntry, content: string): readonly Problem[] {
  const problems: Problem[] = [];
  const report = reporter(companionPath(entry.path, 'questions'), problems);
  const body = checkCompanion(entry, '미결 질문', content, report);
  if (isNone(body)) return problems;
  const table = questionTableOf(body);
  if (table === undefined || table.rows.length === 0 || table.trailing.length > 0) {
    report(
      body[0]?.number ?? 1,
      'questions-table',
      '미결 질문은 "없음" 이거나 열이 번호, 질문, 선택지, 추천 인 표여야 한다',
    );
    return problems;
  }
  for (const row of table.rows) {
    if (row.cells.length !== QUESTION_COLUMNS.length || row.cells.some((cell) => cell === '')) {
      report(
        row.number,
        'question-row-invalid',
        '질문 행에는 번호, 질문, 선택지, 추천이 모두 있어야 한다',
      );
    }
  }
  if (entry.status === '시행') {
    report(
      body[0]?.number ?? 1,
      'open-questions-in-active',
      '시행 정책에는 미결 질문이 남을 수 없다. 사람에게 묻고 결정 기록에 옮긴 뒤 "없음" 으로 바꾼다',
    );
  }
  return problems;
}

/** Checks the decisions file of a policy: a table of decisions, at least one human one for a 시행 policy. */
export function checkDecisions(entry: PolicyEntry, content: string): readonly Problem[] {
  const problems: Problem[] = [];
  const report = reporter(companionPath(entry.path, 'decisions'), problems);
  const body = checkCompanion(entry, '결정 기록', content, report);
  const table = decisionTableOf(body);
  if (table === undefined || table.trailing.length > 0) {
    report(
      body[0]?.number ?? 1,
      'decision-table',
      '결정 기록은 열이 날짜, 결정, 결정자, 근거 인 표여야 한다',
    );
    return problems;
  }
  for (const row of table.rows) {
    const decider = row.cells[2] ?? '';
    if (!isWellFormedDecision(row)) {
      report(
        row.number,
        'decision-row-invalid',
        '결정 행에는 YYYY-MM-DD 날짜, 결정, 결정자, 근거가 모두 있어야 한다',
      );
    } else if (isAgentDecider(decider)) {
      report(
        row.number,
        'decider-is-agent',
        `결정자 "${decider}" 은 AI 에이전트다. 결정은 사람만 한다. 사람에게 묻고 그 사람을 적는다`,
      );
    }
  }
  if (entry.status === '시행' && humanDecisionRows(table).length === 0) {
    report(
      body[0]?.number ?? 1,
      'no-decision-in-active',
      '시행 정책의 결정 기록에는 사람의 결정이 1행 이상 있어야 한다',
    );
  }
  return problems;
}
