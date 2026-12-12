import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  checkRules,
  doctorItems,
  glossaryRules,
  lifecycleRules,
  otherRules,
  policyRules,
  stackRules,
} from '../../src/rules/ids.ts';

const text = readFileSync(new URL('../../docs/spec/rules.md', import.meta.url), 'utf8');

const ruleHeader = '| 규칙 ID | 실패 조건 | 메시지 |';

interface Section {
  title: string;
  /** Rows of the rule definition tables, as [id, condition, message] cells. */
  rows: string[][];
  /** Rule IDs written in backticks in the first cell of any other table row. */
  strayIds: string[];
}

function cells(line: string): string[] {
  return line
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

/** Splits rules.md into `## ` sections and collects the rule rows of each. */
function parseSections(): Section[] {
  const sections: Section[] = [];
  let current: Section | undefined;
  let inRuleTable = false;
  let inCode = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) inCode = !inCode;
    if (inCode) continue;
    if (line.startsWith('## ')) {
      current = { title: line.slice(3), rows: [], strayIds: [] };
      sections.push(current);
      inRuleTable = false;
      continue;
    }
    if (!line.startsWith('|')) {
      inRuleTable = false;
      continue;
    }
    if (line === ruleHeader) {
      inRuleTable = true;
      continue;
    }
    if (current === undefined || /^\|[\s|:-]+\|$/.test(line)) continue;
    const row = cells(line);
    const id = /^`([^`]+)`$/.exec(row[0] ?? '')?.[1];
    if (inRuleTable) current.rows.push(row);
    else if (id !== undefined) current.strayIds.push(id);
  }
  return sections;
}

const sections = parseSections();
const coreExpected: [string, readonly { id: string }[]][] = [
  ['정책 (28개)', policyRules],
  ['수명 주기 (15개)', lifecycleRules],
  ['용어집 (14개)', glossaryRules],
  ['그 밖 (6개)', otherRules],
  ['doctor (7개)', doctorItems],
];
const expected: [string, readonly { id: string }[]][] = [
  ...coreExpected,
  ['스택 규칙', stackRules],
];

describe('docs/spec/rules.md', () => {
  it.each(expected)('section "%s" defines the ids.ts group in order', (title, group) => {
    const section = sections.find((s) => s.title === title);
    expect(section).toBeDefined();
    expect(section?.rows.map((row) => /^`([^`]+)`$/.exec(row[0] ?? '')?.[1])).toEqual(
      group.map((rule) => rule.id),
    );
  });

  it('defines rules only in those sections', () => {
    const titles = expected.map(([title]) => title);
    for (const section of sections) {
      if (!titles.includes(section.title)) expect(section.rows).toEqual([]);
    }
  });

  it('keeps stackRules separate from the 63 checkRules and 7 doctorItems', () => {
    expect(checkRules).toHaveLength(63);
    expect(doctorItems).toHaveLength(7);
    const coreIds = new Set<string>([...checkRules, ...doctorItems].map((rule) => rule.id));
    expect(stackRules.filter((rule) => coreIds.has(rule.id))).toEqual([]);
  });

  it('gives every rule row a failure condition and a message', () => {
    for (const row of sections.flatMap((section) => section.rows)) {
      expect(row).toHaveLength(3);
      expect(row.every((cell) => cell.length > 0)).toBe(true);
    }
  });

  it('writes no backtick rule ID in the first cell of a non-rule table', () => {
    expect(sections.flatMap((section) => section.strayIds)).toEqual([]);
  });

  it('names only known rules in the status table', () => {
    const known = new Set(coreExpected.flatMap(([, group]) => group.map((rule) => rule.id)));
    const status = text.slice(text.indexOf('## 상태별 적용 범위'));
    const ids = status
      .split('\n')
      .filter((line) => /^\| [a-z-]+ \| [○-] \|/.test(line))
      .map((line) => cells(line)[0] ?? '');
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !known.has(id))).toEqual([]);
  });

  it('uses only placeholders that the placeholder table defines in messages', () => {
    const lines = text.slice(text.indexOf('| 자리 | 뜻 |')).split('\n').slice(2);
    const end = lines.findIndex((line) => !line.startsWith('|'));
    const defined = new Set(
      lines.slice(0, end).flatMap((line) => (cells(line)[0] ?? '').split(', ')),
    );
    const used = sections
      .flatMap((section) => section.rows)
      .flatMap((row) => [...(row[2] ?? '').matchAll(/<([^<>`]+)>/g)].map((m) => m[1] ?? ''));
    expect(used.length).toBeGreaterThan(0);
    expect([...new Set(used)].filter((name) => !defined.has(name))).toEqual([]);
  });
});
