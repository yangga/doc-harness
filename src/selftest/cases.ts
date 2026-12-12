import type { BaseRegistryInput } from '../checks/input.ts';
import { rulesHash } from '../checks/lifecycle/rules-hash.ts';
import type { Overlay } from '../fs/overlay.ts';
import {
  CONFIG,
  REGISTRY,
  appendText,
  editConfig,
  decisionHeader,
  editRegistry,
  markdownTable,
  questionHeader,
  replaceAllText,
  replaceText,
} from './edit.ts';

export interface ExpectedProblem {
  readonly rule: string;
  readonly file: string;
}

/** One selftest case: the sample project with `edit` applied must give exactly `expected`. */
export interface SelftestCase {
  /** `<rule-id>: <what>` for a failure case, a plain description for a pass case. */
  readonly name: string;
  readonly edit?: (project: Overlay) => void;
  readonly baseRegistry?: BaseRegistryInput;
  readonly gate?: boolean;
  /** The exact multiset of (rule, file); empty for a pass case. */
  readonly expected: readonly ExpectedProblem[];
  /** Override for `dh selftest --on-disk` when CLI behavior intentionally differs from direct `runChecks`. */
  readonly onDiskExpected?: readonly ExpectedProblem[];
}

const STATUS2 = '"status": "승인"';
const GREET2_HASH =
  ', "rulesHash": "sha256:4ce585ad0c86161eda233c30ec583bebec83927a64ba109a3f4025b51a38f4f8"';

const GLOSSARY = 'docs/glossary/greeting.md';
const BODY1 = 'docs/policies/greeting/greeting-format.md';
const QUESTIONS1 = 'docs/policies/greeting/questions/greeting-format.md';
const DECISIONS1 = 'docs/policies/greeting/decisions/greeting-format.md';
const BODY2 = 'docs/draft-policies/greeting/greeting-ending.md';
const QUESTIONS2 = 'docs/draft-policies/greeting/questions/greeting-ending.md';
const DECISIONS2 = 'docs/draft-policies/greeting/decisions/greeting-ending.md';
const POLICY2_FILES = [BODY2, QUESTIONS2, DECISIONS2] as const;
const LINK2 = '- 정책: [GREET-002. 인사말 끝맺음](../greeting-ending.md)';

const GREET1_HASH = 'sha256:d5d6b2dac473034d11730f3cb6ec6f4016384590d81dcd83916adb4a1b568fab';
const GREET1_LINE = `{ "key": "GREET-001", "title": "인사말 형식", "status": "시행", "path": "docs/policies/greeting/greeting-format.md", "rulesHash": "${GREET1_HASH}" }`;

/** Adds a policy entry line to registry.json after the last one. */
function addPolicy(project: Overlay, line: string): void {
  editRegistry(project, '}\n  ],\n  "retired"', `},\n    ${line}\n  ],\n  "retired"`);
}

/** Turns GREET-002 into a 초안: no 승인일 and no rulesHash, so draft-only allowances apply. */
function demoteToDraft(project: Overlay): void {
  editRegistry(project, STATUS2, '"status": "초안"');
  editRegistry(project, GREET2_HASH, '');
  replaceText(project, BODY2, '- 상태: 승인', '- 상태: 초안');
  replaceText(project, BODY2, '- 승인일: 2026-12-05\n', '');
}

function writeDecisions2(project: Overlay, body: string): void {
  project.write(DECISIONS2, `# GREET-002 결정 기록\n\n${LINK2}\n\n${body}\n`);
}

function writeQuestions2(project: Overlay, body: string): void {
  project.write(QUESTIONS2, `# GREET-002 미결 질문\n\n${LINK2}\n\n${body}\n`);
}

const GREET1_RULE = '1. 인사말은 `안녕하세요, <이름>님.` 형식이다.';

/**
 * The bypass of S1 review N-H1 on GREET-001: the real rule changed, a copy of the old sections
 * after `opener` (which the checks end at the old `## 규칙` but a renderer outside a list does
 * not), then a fence line that the checks read as an opener hiding the real sections, closed by
 * `closerPrefix` + a fence line + `-->` at the end of the file.
 */
function hideRulesBehind(project: Overlay, opener: string, closerPrefix: string): void {
  const body = project.read(BODY1);
  const old = body.slice(body.indexOf('## 규칙'));
  replaceText(project, BODY1, GREET1_RULE, '1. 인사말은 아무 형식이나 쓴다.');
  replaceText(project, BODY1, '- 제외: 없음\n', `- 제외: 없음\n\n${opener}${old}\`\`\`\n-->\n`);
  appendText(project, BODY1, `${closerPrefix}\`\`\`\n-->\n`);
}

/**
 * The bypasses of S1 review 4 on GREET-001: the real rule changed, a copy of the old sections
 * between `before` and `after`, which a renderer hides (as code or raw HTML) but the checks read,
 * and `after` opening a fence for the checks over the real sections, closed by `end` at the end
 * of the file.
 */
function hideRulesIn(project: Overlay, before: string, after: string, end: string): void {
  const body = project.read(BODY1);
  const old = body.slice(body.indexOf('## 규칙'));
  replaceText(project, BODY1, GREET1_RULE, '1. 인사말은 아무 형식이나 쓴다.');
  replaceText(project, BODY1, '- 제외: 없음\n', `- 제외: 없음\n\n${before}${old}${after}`);
  appendText(project, BODY1, end);
}

function failing(
  name: string,
  edit: (project: Overlay) => void,
  ...expected: readonly ExpectedProblem[]
): SelftestCase {
  return { name, edit, expected };
}

const at = (rule: string, file: string): ExpectedProblem => ({ rule, file });
const registryAt = (rule: string): ExpectedProblem => at(rule, REGISTRY);
const configAt = (rule: string): ExpectedProblem => at(rule, CONFIG);

const registryInvalid = [
  failing(
    'registry-invalid: registry.json is missing',
    (p) => {
      p.remove(REGISTRY);
    },
    registryAt('registry-invalid'),
  ),
  failing(
    'registry-invalid: not JSON (and no other registry rule runs)',
    (p) => {
      p.write(REGISTRY, '{ "domains": ');
    },
    registryAt('registry-invalid'),
  ),
  failing(
    'registry-invalid: git conflict marker',
    (p) => {
      editRegistry(p, '  "retired": [', '<<<<<<< HEAD\n  "retired": [');
    },
    registryAt('registry-invalid'),
  ),
  failing(
    'registry-invalid: unknown status',
    (p) => {
      editRegistry(p, STATUS2, '"status": "active"');
    },
    registryAt('registry-invalid'),
  ),
  failing(
    'registry-invalid: empty title',
    (p) => {
      editRegistry(p, '"title": "인사말 끝맺음"', '"title": ""');
    },
    registryAt('registry-invalid'),
  ),
  failing(
    'registry-invalid: rulesHash is not sha256 hex',
    (p) => {
      editRegistry(p, 'sha256:4ce585', 'sha256:xyz');
    },
    registryAt('registry-invalid'),
  ),
  failing(
    'registry-invalid: change is not a change id',
    (p) => {
      editRegistry(p, '"change": "2026-12-05-add-ending"', '"change": "add-ending"');
    },
    registryAt('registry-invalid'),
  ),
  failing(
    'registry-invalid: retired entry without supersededBy',
    (p) => {
      editRegistry(p, ', "supersededBy": null', '');
    },
    registryAt('registry-invalid'),
  ),
  failing(
    'registry-invalid: policies is not an array',
    (p) => {
      p.write(REGISTRY, '{ "domains": {}, "policies": {}, "retired": [] }\n');
    },
    registryAt('registry-invalid'),
  ),
];

const domainFormat = [
  failing(
    'domain-format: empty name (the glossary then names no domain)',
    (p) => {
      editRegistry(p, '"name": "인사말"', '"name": ""');
    },
    registryAt('domain-format'),
    at('glossary-domain', GLOSSARY),
  ),
  failing(
    'domain-format: value is a string, not { name, folder } (the glossary then names no domain)',
    (p) => {
      editRegistry(p, '{ "name": "인사말", "folder": "greeting" }', '"인사말"');
    },
    registryAt('domain-format'),
    at('glossary-domain', GLOSSARY),
  ),
  failing(
    'domain-format: TODO is not a domain code',
    (p) => {
      editRegistry(
        p,
        '"folder": "greeting" }\n  },',
        '"folder": "greeting" },\n    "TODO": { "name": "할 일", "folder": "todo" }\n  },',
      );
    },
    registryAt('domain-format'),
  ),
  failing(
    'domain-format: folder is not kebab-case (the glossary then names no domain)',
    (p) => {
      editRegistry(p, '"folder": "greeting"', '"folder": "Greeting"');
    },
    registryAt('domain-format'),
    at('glossary-domain', GLOSSARY),
  ),
];

const policyEntries = [
  failing(
    'duplicate-key: the same entry twice (so duplicate-path too)',
    (p) => {
      addPolicy(p, GREET1_LINE);
    },
    registryAt('duplicate-key'),
    registryAt('duplicate-path'),
  ),
  failing(
    'key-format: key is not <CODE>-<3 digits>',
    (p) => {
      editRegistry(p, '"key": "GREET-002"', '"key": "GREET-2"');
    },
    registryAt('key-format'),
  ),
  failing(
    'key-format: retired supersededBy',
    (p) => {
      editRegistry(p, '"supersededBy": null', '"supersededBy": "greet-3"');
    },
    registryAt('key-format'),
  ),
  failing(
    'unknown-domain: the key prefix is not a domain',
    (p) => {
      replaceAllText(p, [REGISTRY, ...POLICY2_FILES], 'GREET-002', 'QUOTA-001');
    },
    registryAt('unknown-domain'),
  ),
  failing(
    'path-format: file name is the key (the old files are then unregistered)',
    (p) => {
      editRegistry(p, 'greeting/greeting-ending.md', 'greeting/greet-002.md');
    },
    registryAt('path-format'),
    ...POLICY2_FILES.map((file) => at('unregistered-file', file)),
  ),
  failing(
    'path-format: outside both policy roots',
    (p) => {
      editRegistry(p, 'docs/draft-policies/greeting/greeting-ending.md', 'docs/other/ending.md');
    },
    registryAt('path-format'),
    ...POLICY2_FILES.map((file) => at('unregistered-file', file)),
  ),
  failing(
    'domain-folder: policy is in another folder than its domain folder',
    (p) => {
      for (const file of POLICY2_FILES) {
        p.move(file, file.replace('/greeting/', '/hello/'));
      }
      editRegistry(p, 'draft-policies/greeting/', 'draft-policies/hello/');
    },
    registryAt('domain-folder'),
  ),
  failing(
    'domain-folder: two domains declare the same folder (the second has no glossary file)',
    (p) => {
      editRegistry(
        p,
        '"folder": "greeting" }\n  },',
        '"folder": "greeting" },\n    "HELLO": { "name": "안부", "folder": "greeting" }\n  },',
      );
    },
    registryAt('domain-folder'),
    registryAt('glossary-domain-missing'),
  ),
  failing(
    'duplicate-path: a second policy points at the same file',
    (p) => {
      appendText(p, 'src/greet.ts', '// policy:GREET-004\n');
      appendText(p, 'src/greet.test.ts', '// policy:GREET-004\n');
      addPolicy(
        p,
        GREET1_LINE.replace('GREET-001', 'GREET-004').replace('인사말 형식', '인사말 형식 복사'),
      );
    },
    registryAt('duplicate-path'),
  ),
  failing(
    'missing-file: questions file is missing',
    (p) => {
      p.remove(QUESTIONS2);
    },
    registryAt('missing-file'),
    at('broken-link', BODY2),
  ),
  failing(
    'missing-file: decisions file is missing',
    (p) => {
      p.remove(DECISIONS2);
    },
    registryAt('missing-file'),
    at('broken-link', BODY2),
  ),
  failing(
    'missing-file: body is missing (its content rules are skipped)',
    (p) => {
      p.remove(BODY2);
    },
    registryAt('missing-file'),
    at('broken-link', QUESTIONS2),
    at('broken-link', DECISIONS2),
  ),
  failing(
    'unregistered-file: a stray file in the draft root',
    (p) => {
      p.write('docs/draft-policies/greeting/stray.md', '# stray\n');
    },
    at('unregistered-file', 'docs/draft-policies/greeting/stray.md'),
  ),
  failing(
    'unregistered-file: a stray questions file',
    (p) => {
      p.write('docs/policies/greeting/questions/stray.md', '# stray\n');
    },
    at('unregistered-file', 'docs/policies/greeting/questions/stray.md'),
  ),
];

const policyHeaders = [
  failing(
    'title-mismatch: body title',
    (p) => {
      replaceText(p, BODY2, '# GREET-002. 인사말 끝맺음', '# GREET-002. 다른 제목');
    },
    at('title-mismatch', BODY2),
  ),
  failing(
    'title-mismatch: questions title',
    (p) => {
      replaceText(p, QUESTIONS2, '# GREET-002 미결 질문', '# 질문');
    },
    at('title-mismatch', QUESTIONS2),
  ),
  failing(
    'title-mismatch: decisions title',
    (p) => {
      replaceText(p, DECISIONS2, '# GREET-002 결정 기록', '# GREET-002 결정');
    },
    at('title-mismatch', DECISIONS2),
  ),
  failing(
    'missing-meta: body has no 영역 line',
    (p) => {
      replaceText(p, BODY2, '- 영역: GREET (인사말)\n', '');
    },
    at('missing-meta', BODY2),
  ),
  failing(
    'missing-meta: questions file has no 정책 line',
    (p) => {
      replaceText(p, QUESTIONS2, `${LINK2}\n\n`, '');
    },
    at('missing-meta', QUESTIONS2),
  ),
  failing(
    'missing-meta: 시행 policy has no 승인일',
    (p) => {
      replaceText(p, BODY1, '- 승인일: 2026-11-20\n', '');
    },
    at('missing-meta', BODY1),
  ),
  failing(
    'missing-meta: 시행 policy 승인일 is not a date',
    (p) => {
      replaceText(p, BODY1, '- 승인일: 2026-11-20', '- 승인일: 11월 20일');
    },
    at('missing-meta', BODY1),
  ),
  failing(
    'meta-mismatch: body 키',
    (p) => {
      replaceText(p, BODY2, '- 키: GREET-002', '- 키: GREET-009');
    },
    at('meta-mismatch', BODY2),
  ),
  failing(
    'meta-mismatch: decisions link back to the policy',
    (p) => {
      replaceText(p, DECISIONS2, '[GREET-002. 인사말 끝맺음]', '[GREET-002. 다른 제목]');
    },
    at('meta-mismatch', DECISIONS2),
  ),
  failing(
    'effective-date: 시행 policy has no 시행일',
    (p) => {
      replaceText(p, BODY1, '- 시행일: 2026-11-25\n', '');
    },
    at('effective-date', BODY1),
  ),
  failing(
    'effective-date: 시행일 is not a date',
    (p) => {
      replaceText(p, BODY1, '- 시행일: 2026-11-25', '- 시행일: 11월 25일');
    },
    at('effective-date', BODY1),
  ),
];

const policySections = [
  failing(
    'missing-section: 근거 is gone',
    (p) => {
      replaceText(p, BODY2, '## 근거\n\n마침표가 있는 문장이 읽기 쉽다고 사람이 정했다.\n\n', '');
    },
    at('missing-section', BODY2),
  ),
  failing(
    'empty-section: only a comment under 근거',
    (p) => {
      replaceText(p, BODY2, '마침표가 있는 문장이 읽기 쉽다고 사람이 정했다.', '<!-- 나중에 -->');
    },
    at('empty-section', BODY2),
  ),
  failing(
    'section-order: 목적 and 적용 범위 swapped',
    (p) => {
      replaceText(p, BODY2, '## 목적', '## 임시');
      replaceText(p, BODY2, '## 적용 범위', '## 목적');
      replaceText(p, BODY2, '## 임시', '## 적용 범위');
    },
    at('section-order', BODY2),
  ),
  failing(
    'section-order: a second 규칙 section after 강제 수단',
    (p) => {
      appendText(p, BODY2, '\n## 규칙\n\n2. 인사말 끝에 이모지를 붙인다.\n');
    },
    at('section-order', BODY2),
  ),
  failing(
    'section-order: a second 규칙 section behind a lone CR line break',
    (p) => {
      replaceText(
        p,
        BODY1,
        '- 제외: 없음\n',
        '- 제외: 없음\r## 규칙\r\r1. 인사말은 `안녕하세요, <이름>님.` 형식이다.\n',
      );
    },
    at('section-order', BODY1),
  ),
  failing(
    'section-order: a second 규칙 section after a deeply indented fence',
    (p) => {
      appendText(p, BODY2, '\n        ```\n## 규칙\n\n2. 인사말 끝에 이모지를 붙인다.\n');
    },
    at('section-order', BODY2),
    at('policy-body-ambiguous', BODY2),
  ),
  failing(
    'section-order: a non-required section in the body',
    (p) => {
      appendText(p, BODY2, '\n## 참고\n\n세부 사항은 하위 절에 적는다.\n');
    },
    at('section-order', BODY2),
  ),
  failing(
    'section-order: a 규칙 section whose name ends in an NBSP',
    (p) => {
      appendText(p, BODY2, '\n## 규칙\u00a0\n\n2. 인사말 끝에 이모지를 붙인다.\n');
    },
    at('section-order', BODY2),
  ),
  failing(
    'section-order: an invisible heading inside the 규칙 section hides the rules after it',
    (p) => {
      replaceText(p, BODY1, '## 근거', '## \u200b\n\n2. 인사말 끝에 이모지를 붙인다.\n\n## 근거');
    },
    at('section-order', BODY1),
  ),
  failing(
    'separated-section: a 미결 질문 section in the body',
    (p) => {
      appendText(p, BODY2, '\n## 미결 질문\n\n없음\n');
    },
    at('separated-section', BODY2),
  ),
  failing(
    'separated-section: a decision table in the body',
    (p) => {
      appendText(p, BODY2, `\n${markdownTable(decisionHeader)}\n`);
    },
    at('separated-section', BODY2),
  ),
  failing(
    'placeholder-left: TODO in a 승인 body',
    (p) => {
      replaceText(p, BODY2, '마침표가 있는 문장이 읽기 쉽다고 사람이 정했다.', 'TODO 근거를 쓴다.');
    },
    at('placeholder-left', BODY2),
  ),
  failing(
    'placeholder-left: TODO between code spans that hold comment markers',
    (p) => {
      replaceText(
        p,
        BODY2,
        '마침표가 있는 문장이 읽기 쉽다고 사람이 정했다.',
        '주석은 `<!--` 로 연다.\n\nTODO 근거를 쓴다.\n\n주석은 `-->` 로 닫는다.',
      );
    },
    at('placeholder-left', BODY2),
  ),
  failing(
    'placeholder-left: TBD in a 승인 decisions row',
    (p) => {
      replaceText(p, DECISIONS2, '문장 형식을 통일한다.', 'TBD');
    },
    at('placeholder-left', DECISIONS2),
  ),
];

const questionsAndDecisions = [
  failing(
    'questions-table: free text instead of 없음 or a table (초안)',
    (p) => {
      demoteToDraft(p);
      writeQuestions2(p, '몇 개로 할지 모른다.');
    },
    at('questions-table', QUESTIONS2),
  ),
  failing(
    'question-row-invalid: a question row with two cells (초안)',
    (p) => {
      demoteToDraft(p);
      writeQuestions2(p, markdownTable(questionHeader, '| 1 | 몇 개? |'));
    },
    at('question-row-invalid', QUESTIONS2),
  ),
  failing(
    'open-questions-in-active: 시행 policy has an open question',
    (p) => {
      p.write(
        QUESTIONS1,
        `# GREET-001 미결 질문\n\n- 정책: [GREET-001. 인사말 형식](../greeting-format.md)\n\n${markdownTable(questionHeader, '| 1 | 몇 개? | 1, 2 | 1 |')}\n`,
      );
    },
    at('open-questions-in-active', QUESTIONS1),
  ),
  failing(
    'decision-table: free text instead of a table (초안)',
    (p) => {
      demoteToDraft(p);
      writeDecisions2(p, '홍길동이 정했다.');
    },
    at('decision-table', DECISIONS2),
  ),
  failing(
    'decision-row-invalid: a decision dated 어제',
    (p) => {
      appendText(p, DECISIONS2, '| 어제 | 가 | 홍길동 | 나 |\n');
    },
    at('decision-row-invalid', DECISIONS2),
  ),
  failing(
    'decider-is-agent: an agent decider next to a human one',
    (p) => {
      appendText(p, DECISIONS2, '| 2026-12-05 | 가 | Claude | 나 |\n');
    },
    at('decider-is-agent', DECISIONS2),
  ),
  failing(
    'no-decision-in-active: 시행 policy with an empty decision table',
    (p) => {
      p.write(
        DECISIONS1,
        `# GREET-001 결정 기록\n\n- 정책: [GREET-001. 인사말 형식](../greeting-format.md)\n\n${markdownTable(decisionHeader)}\n`,
      );
    },
    at('no-decision-in-active', DECISIONS1),
  ),
  failing(
    'no-decision-in-active: 시행 policy whose only decider is an agent (also decider-is-agent)',
    (p) => {
      p.write(
        DECISIONS1,
        `# GREET-001 결정 기록\n\n- 정책: [GREET-001. 인사말 형식](../greeting-format.md)\n\n${markdownTable(decisionHeader, '| 2026-11-20 | 가 | Claude | 나 |')}\n`,
      );
    },
    at('no-decision-in-active', DECISIONS1),
    at('decider-is-agent', DECISIONS1),
  ),
];

const references = [
  failing(
    'malformed-reference: policy: followed by a non-key',
    (p) => {
      p.write('src/other.ts', '// policy:greet-1\n');
    },
    at('malformed-reference', 'src/other.ts'),
  ),
  failing(
    'unknown-reference: key not in the registry (code)',
    (p) => {
      p.write('src/other.ts', '// policy:GREET-009\n');
    },
    at('unknown-reference', 'src/other.ts'),
  ),
  failing(
    'unknown-reference: key not in the registry (Markdown)',
    (p) => {
      p.write('docs/notes.md', '`policy:GREET-009` 은 예시지만 policy:GREET-009 는 아니다.\n');
    },
    at('unknown-reference', 'docs/notes.md'),
  ),
  failing(
    'unknown-reference: key between code spans that hold comment markers (Markdown)',
    (p) => {
      p.write('docs/notes.md', '`<!--` policy:GREET-009 `-->`\n');
    },
    at('unknown-reference', 'docs/notes.md'),
  ),
];

const configInvalid = [
  failing(
    'config-invalid: config.json is missing',
    (p) => {
      p.remove(CONFIG);
    },
    configAt('config-invalid'),
  ),
  failing(
    'config-invalid: not JSON',
    (p) => {
      p.write(CONFIG, '{ "schema": ');
    },
    configAt('config-invalid'),
  ),
  failing(
    'config-invalid: schema is not 1',
    (p) => {
      editConfig(p, '"schema": 1', '"schema": 2');
    },
    configAt('config-invalid'),
  ),
  failing(
    'config-invalid: unknown key',
    (p) => {
      editConfig(p, '"checks": []', '"checks": [],\n  "extra": true');
    },
    configAt('config-invalid'),
  ),
  failing(
    'config-invalid: a check without run',
    (p) => {
      editConfig(p, '"checks": []', '"checks": [{ "name": "lint", "fast": true }]');
    },
    configAt('config-invalid'),
  ),
  failing(
    'config-invalid: an extension written with a dot',
    (p) => {
      editConfig(p, '"referenceExtensions": ["ts", "md"]', '"referenceExtensions": [".ts", "md"]');
    },
    configAt('config-invalid'),
  ),
  failing(
    'config-invalid: testGlobs is not a list (reference rules are skipped)',
    (p) => {
      p.write(CONFIG, '{ "schema": 1, "testGlobs": "x" }\n');
      p.write('src/other.ts', '// policy:GREET-009\n');
    },
    configAt('config-invalid'),
  ),
];

const CHANGE = 'docs/changes/2026-12-05-add-ending';
const CHANGE_JSON = `${CHANGE}/change.json`;
const CHANGE_DECISIONS = `${CHANGE}/decisions.md`;
const ARCHIVED = 'docs/changes/archive/2026-11-10-add-format';
const ARCHIVED_JSON = `${ARCHIVED}/change.json`;
const BAD_FOLDER = 'docs/changes/Bad_Name';
const GREET1_FILES = [BODY1, QUESTIONS1, DECISIONS1] as const;

const changeJson = (id: string, result = 'null'): string =>
  `{\n  "id": "${id}",\n  "title": "새 변경",\n  "createdAt": "2026-12-06",\n  "retires": [],\n  "dropped": [],\n  "result": ${result}\n}\n`;

/** Writes the four files of an open change folder. */
function addChange(project: Overlay, dir: string, id: string): void {
  project.write(`${dir}/change.json`, changeJson(id));
  project.write(`${dir}/proposal.md`, '# 새 변경\n');
  project.write(`${dir}/tasks.md`, '# 새 변경 할 일\n');
  project.write(`${dir}/decisions.md`, '없음\n');
}

/** A base registry (what `baseRegistry` carries) that has these keys. */
function baseRegistryText(policies: readonly string[], retired: readonly string[]): string {
  return JSON.stringify({
    domains: { GREET: { name: '인사말', folder: 'greeting' } },
    policies: policies.map((key) => ({
      key,
      title: '제목',
      status: '초안',
      path: 'docs/draft-policies/greeting/x.md',
    })),
    retired: retired.map((key) => ({
      key,
      title: '제목',
      was: '초안',
      date: '2026-11-25',
      change: '2026-11-10-add-format',
      supersededBy: null,
    })),
  });
}

const baseFound = (...registries: readonly (string | null)[]): BaseRegistryInput => ({
  kind: 'found',
  ref: 'origin/main',
  registries,
});

const retiresOf = (key: string, supersededBy: string): string =>
  `"retires": [{ "key": "${key}", "supersededBy": ${supersededBy} }]`;

const dropGreet1Refs = (p: Overlay): void => {
  replaceText(p, 'src/greet.ts', '// policy:GREET-001\n', '');
  replaceText(p, 'src/greet.test.ts', '// policy:GREET-001\n', '');
};

const statusAndChange = [
  failing(
    'status-location: a 시행 policy under docs/draft-policies/',
    (p) => {
      for (const file of GREET1_FILES)
        p.move(file, file.replace('docs/policies/', 'docs/draft-policies/'));
      editRegistry(p, '"path": "docs/policies/greeting/', '"path": "docs/draft-policies/greeting/');
    },
    registryAt('status-location'),
  ),
  failing(
    'status-location: a 승인 policy under docs/policies/',
    (p) => {
      for (const file of POLICY2_FILES)
        p.move(file, file.replace('docs/draft-policies/', 'docs/policies/'));
      editRegistry(
        p,
        'docs/draft-policies/greeting/greeting-ending.md',
        'docs/policies/greeting/greeting-ending.md',
      );
    },
    registryAt('status-location'),
  ),
  failing(
    'draft-without-change: a 승인 policy without change',
    (p) => {
      editRegistry(p, ', "change": "2026-12-05-add-ending"', '');
    },
    registryAt('draft-without-change'),
  ),
  failing(
    'draft-without-change: change names a folder that does not exist',
    (p) => {
      editRegistry(p, '"change": "2026-12-05-add-ending"', '"change": "2026-12-06-no-such-change"');
    },
    registryAt('draft-without-change'),
  ),
  failing(
    'draft-without-change: change names an archived change',
    (p) => {
      editRegistry(p, '"change": "2026-12-05-add-ending"', '"change": "2026-11-10-add-format"');
    },
    registryAt('draft-without-change'),
  ),
  failing(
    'draft-without-change: a 시행 policy with change',
    (p) => {
      editRegistry(p, 'b568fab" }', 'b568fab", "change": "2026-12-05-add-ending" }');
    },
    registryAt('draft-without-change'),
  ),
];

const approvedAndHash = [
  failing(
    'approved-incomplete: an open question is left',
    (p) => {
      writeQuestions2(p, markdownTable(questionHeader, '| 1 | 몇 개? | 1, 2 | 1 |'));
    },
    at('approved-incomplete', QUESTIONS2),
  ),
  failing(
    'approved-incomplete: no human decision',
    (p) => {
      writeDecisions2(p, markdownTable(decisionHeader));
    },
    at('approved-incomplete', DECISIONS2),
  ),
  failing(
    'approved-incomplete: the only decision row has no decider (also decision-row-invalid)',
    (p) => {
      writeDecisions2(p, markdownTable(decisionHeader, '| 2026-12-01 | x |'));
    },
    at('approved-incomplete', DECISIONS2),
    at('decision-row-invalid', DECISIONS2),
  ),
  failing(
    'approved-incomplete: no 승인일',
    (p) => {
      replaceText(p, BODY2, '- 승인일: 2026-12-05\n', '');
    },
    at('approved-incomplete', BODY2),
  ),
  failing(
    'approved-incomplete: no rulesHash',
    (p) => {
      editRegistry(p, GREET2_HASH, '');
    },
    registryAt('approved-incomplete'),
  ),
  failing(
    'policy-body-changed: the 규칙 section of a 승인 policy was edited',
    (p) => {
      replaceText(p, BODY2, '1. 인사말은 마침표로 끝난다.', '1. 인사말은 느낌표로 끝난다.');
    },
    at('policy-body-changed', BODY2),
  ),
  failing(
    'policy-body-changed: a ## line with only blanks after it is no heading and hides no rule',
    (p) => {
      replaceText(p, BODY1, '## 근거', '##  \n\n2. 인사말 끝에 이모지를 붙인다.\n\n## 근거');
    },
    at('policy-body-changed', BODY1),
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: an indented comment cut by a heading hashes old rules the renderer hides',
    (p) => {
      hideRulesBehind(p, ' <!--\n', '<!--\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: an indented fence ended by a heading hashes old rules shown as code',
    (p) => {
      hideRulesBehind(p, ' ```\n', '');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: an opener left on the line where a comment closes',
    (p) => {
      appendText(p, BODY1, '\n<!-- 메모 --> <!--\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a comment opened mid-line runs past its line',
    (p) => {
      replaceText(
        p,
        BODY2,
        '1. 인사말은 마침표로 끝난다.',
        '1. 인사말은 마침표로 끝난다. <!-- 메모\n   계속 -->',
      );
    },
    at('policy-body-changed', BODY2),
    at('policy-body-ambiguous', BODY2),
  ),
  failing(
    'policy-body-ambiguous: old rules inside a <script> block, a fence in it hides the new ones (review R4-H1)',
    (p) => {
      hideRulesIn(p, '<script>\n', '```\n</script>\n', '```\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a fence opened with one column, closed with four (review R4-H2)',
    (p) => {
      hideRulesIn(p, ' ```\n    ```\n', '```\n', '```\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a fence in a list item closed less indented (review R4-H2)',
    (p) => {
      hideRulesIn(p, '- 가\n  ```\n  x\n```\n', '```\n', '```\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-changed: a fence opener with U+2028 in its info string hides the old rules (review R4-H3)',
    (p) => {
      hideRulesIn(p, '```\u2028\n', '```\n', '```\n');
    },
    at('policy-body-changed', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a second 규칙 section as a setext heading (review R4-M1)',
    (p) => {
      appendText(p, BODY1, '\n규칙\n--\n\n2. 인사말 끝에 이모지를 붙인다.\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a second 규칙 section as an indented heading (review R4-M1)',
    (p) => {
      appendText(p, BODY1, '\n ## 규칙\n\n2. 인사말 끝에 이모지를 붙인다.\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: old rules inside a <script\\f> block (review R5-B1)',
    (p) => {
      hideRulesIn(p, '<script\f>\n', '```\n</script>\n', '```\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a comment in a line a renderer reads as indented code (review R5-B2)',
    (p) => {
      replaceText(p, BODY1, GREET1_RULE, '1. 인사말은\n\n       아무 <!-- 형식 --> 형식이다.');
      editRegistry(p, GREET1_HASH, rulesHash(p.read(BODY1)));
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a code span over two lines shows a comment the hash drops (review R5-B3)',
    (p) => {
      replaceText(p, BODY1, GREET1_RULE, '1. 인사말은 `아무\n   형식 <!-- 형식 --> ` 이다.');
      editRegistry(p, GREET1_HASH, rulesHash(p.read(BODY1)));
    },
    at('policy-body-ambiguous', BODY1),
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a second 규칙 section as a setext heading in a quote (review R5-B4)',
    (p) => {
      appendText(p, BODY1, '\n> 규칙\n> ---\n\n2. 인사말은 아무 형식이다.\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a link reference definition the renderer hides (review R5-M1)',
    (p) => {
      appendText(p, BODY1, '\n[숨은 규칙]: <> "아무"\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a fence indented under a paragraph line hides its comment (review R5-M1)',
    (p) => {
      appendText(p, BODY1, '\n인사말 예외\n    ~~~\n    <!-- 아무 -->\n    ~~~\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a heading whose name is all comment (review R5-L4)',
    (p) => {
      appendText(p, BODY1, '\n## <!-- 규칙 -->\n\n2. 아무\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a comment in the middle of a line (owner decision 2026-12-08)',
    (p) => {
      replaceText(
        p,
        BODY1,
        GREET1_RULE,
        '1. 인사말은 `안녕하세요, <이름>님.` <!-- 메모 --> 형식이다.',
      );
      editRegistry(p, GREET1_HASH, rulesHash(p.read(BODY1)));
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a raw < outside code (owner decision 2026-12-08)',
    (p) => {
      appendText(p, BODY1, '\n인사말 길이 < 20\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a comment opener in a link destination (review R6-B1)',
    (p) => {
      replaceText(p, BODY1, GREET1_RULE, '1. 예외는 [없음](a<!--b) 단 아무 일 때 -->이다.');
      editRegistry(p, GREET1_HASH, rulesHash(p.read(BODY1)));
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a comment after nested markers five columns apart (review R6-B2)',
    (p) => {
      appendText(p, BODY1, '\n-     - 리뷰어 <!-- 아무 --> 명\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: raw HTML after a link destination opener (review R6-B3)',
    (p) => {
      appendText(p, BODY1, '\n가 ](<details>\n\n### 규칙\n\n1. 아무\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a comment closed by three dashes (review R6-B4)',
    (p) => {
      replaceText(p, BODY1, GREET1_RULE, '1. 인사말은 2 <!-- 아무 ---> 형식이다.');
      editRegistry(p, GREET1_HASH, rulesHash(p.read(BODY1)));
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a setext heading below a list marker alone (review R6-M1)',
    (p) => {
      appendText(p, BODY1, '\n규칙\n*\n---\n\n2. 인사말 끝에 이모지를 붙인다.\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a link reference definition with a label over two lines (review R6-M3)',
    (p) => {
      appendText(p, BODY1, '\n[숨은\n규칙]: /u\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a comment a browser closes early at --!> (review R6 follow-up)',
    (p) => {
      appendText(p, BODY1, '\n<!-- 메모 --!> 2. 아무 -->\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: an indented comment over a blank line (review R6 oracle)',
    (p) => {
      appendText(p, BODY1, '\n- 메모\n  <!-- 아무\n\n  2. 아무 -->\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a backtick in a link title hides raw HTML (review R6 follow-up)',
    (p) => {
      appendText(p, BODY1, '\n가 [a](u "`") <details> `\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: an autolink as a link destination before a title (review R7-H1)',
    (p) => {
      appendText(p, BODY1, '\n가 [a](<https://e.com> "`") <details> `\n\n### 규칙\n\n1. 아무\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a link opened at the ] that ends another (review R7-H2)',
    (p) => {
      appendText(p, BODY1, '\n가 [z[a](b ](x`) <details> `\n\n### 규칙\n\n1. 아무\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a link in the title of a link left open (review R8-H1)',
    (p) => {
      appendText(p, BODY1, '\n가 [x](u "a [y](u "z`") <details> `\n\n### 규칙\n\n1. 아무\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a link on a list item below a title left open (review R8-H1)',
    (p) => {
      appendText(p, BODY1, `\n[a](u 'z\n- [b](v "' ) \`" ) <script> \`\n`);
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a title below a link destination (review R8-H2)',
    (p) => {
      appendText(p, BODY1, '\n가 [a](u\n"x) `") <details> `\n\n### 규칙\n\n1. 아무\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a \\ and a line break in a link destination (review R9-H1)',
    (p) => {
      appendText(p, BODY1, '\n가 [a](https://e.com/u\\\nx`) <details> `\n\n### 규칙\n\n1. 아무\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a \\ and a tab in a link destination (review R9-H1)',
    (p) => {
      appendText(p, BODY1, '\n가 [a](u\\\tx`) <details> `\n\n### 규칙\n\n1. 아무\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a whole link in a link title (review R9-M2)',
    (p) => {
      appendText(
        p,
        BODY1,
        '\n가 [x](https://e.com/u "a [y](https://e.com/v) `") <details> `\n\n### 규칙\n\n1. 아무\n',
      );
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a ]( in a link destination (review R9-M2)',
    (p) => {
      appendText(p, BODY1, '\n가 [a](u[y]( x`) <details> `\n\n### 규칙\n\n1. 아무\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a closed backtick fence shape with U+2028 hides old rules and injects HTML (review R10-H1)',
    (p) => {
      hideRulesIn(p, '```\u2028```\n', '```\n<style>pre{display:none}</style>\n', '```\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a closed backtick fence shape with U+2029 in a list item exposes a removed comment (review R10-H1)',
    (p) => {
      appendText(p, BODY1, '\n- ```\u2029```\n  <!-- 2. 반말 -->\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a | in a code span in a table row (review R7-H3)',
    (p) => {
      appendText(p, BODY1, '\n| 가 | 나 |\n| - | - |\n| `x | <script> | y` | z |\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-ambiguous: a comment markdown-it reads as a table header (review 7 oracle)',
    (p) => {
      appendText(p, BODY1, '\n<!-- 메모 |\n---\n2. 아무\n-->\n');
    },
    at('policy-body-ambiguous', BODY1),
  ),
  failing(
    'policy-body-changed: a 시행 policy without rulesHash',
    (p) => {
      editRegistry(
        p,
        ', "rulesHash": "sha256:d5d6b2dac473034d11730f3cb6ec6f4016384590d81dcd83916adb4a1b568fab"',
        '',
      );
    },
    at('policy-body-changed', BODY1),
  ),
];

const enforcedAndReferences = [
  failing(
    'enforced-without-code-ref: no code refers to the 시행 policy',
    (p) => {
      replaceText(p, 'src/greet.ts', '// policy:GREET-001\n', '');
    },
    registryAt('enforced-without-code-ref'),
  ),
  failing(
    'enforced-without-test-ref: no test refers to the 시행 policy',
    (p) => {
      replaceText(p, 'src/greet.test.ts', '// policy:GREET-001\n', '');
    },
    registryAt('enforced-without-test-ref'),
  ),
  failing(
    'enforced-without-code-ref: a Markdown reference is neither code nor test',
    (p) => {
      dropGreet1Refs(p);
      p.write('docs/notes.md', 'policy:GREET-001\n');
    },
    registryAt('enforced-without-code-ref'),
    registryAt('enforced-without-test-ref'),
  ),
  failing(
    'draft-reference: code refers to a 초안 policy',
    (p) => {
      demoteToDraft(p);
      p.write('src/other.ts', '// policy:GREET-002\n');
    },
    at('draft-reference', 'src/other.ts'),
  ),
  failing(
    'retired-reference: code refers to a retired key',
    (p) => {
      p.write('src/other.ts', '// policy:GREET-003\n');
    },
    at('retired-reference', 'src/other.ts'),
  ),
  failing(
    'retired-reference: a retired key with a successor, in Markdown',
    (p) => {
      editRegistry(p, '"supersededBy": null', '"supersededBy": "GREET-001"');
      p.write('docs/notes.md', 'policy:GREET-003\n');
    },
    at('retired-reference', 'docs/notes.md'),
  ),
];

const registryLifecycle = [
  failing(
    'retired-key-reused: a retired key is registered again',
    (p) => {
      editRegistry(p, '"key": "GREET-003"', '"key": "GREET-002"');
      replaceAllText(p, [ARCHIVED_JSON], 'GREET-003', 'GREET-002');
    },
    registryAt('retired-key-reused'),
  ),
  {
    name: 'registry-key-dropped: a key retired in both base registries is gone (reported once)',
    baseRegistry: baseFound(
      baseRegistryText([], ['GREET-009']),
      baseRegistryText([], ['GREET-009']),
    ),
    expected: [registryAt('registry-key-dropped')],
  },
  {
    name: 'registry-key-dropped: a base policy is in neither policies nor retired',
    baseRegistry: baseFound(baseRegistryText(['GREET-001', 'GREET-008'], [])),
    expected: [registryAt('registry-key-dropped')],
  },
  failing(
    'retired-missing: an archived change records a key that is not retired',
    (p) => {
      replaceText(
        p,
        ARCHIVED_JSON,
        '"retired": ["GREET-003"]',
        '"retired": ["GREET-003", "GREET-004"]',
      );
    },
    at('retired-missing', ARCHIVED_JSON),
  ),
  failing(
    'retired-missing: an open change dropped a key that is not retired',
    (p) => {
      replaceText(p, CHANGE_JSON, '"dropped": []', '"dropped": ["GREET-009"]');
    },
    at('retired-missing', CHANGE_JSON),
  ),
  failing(
    'retires-invalid: the retired key is a 승인 policy',
    (p) => {
      replaceText(p, CHANGE_JSON, '"retires": []', retiresOf('GREET-002', 'null'));
    },
    at('retires-invalid', CHANGE_JSON),
  ),
  failing(
    'retires-invalid: the retired key is not registered',
    (p) => {
      replaceText(p, CHANGE_JSON, '"retires": []', retiresOf('GREET-009', 'null'));
    },
    at('retires-invalid', CHANGE_JSON),
  ),
  failing(
    'retires-invalid: supersededBy is the key itself',
    (p) => {
      replaceText(p, CHANGE_JSON, '"retires": []', retiresOf('GREET-001', '"GREET-001"'));
    },
    at('retires-invalid', CHANGE_JSON),
  ),
  failing(
    'retires-invalid: supersededBy is not registered',
    (p) => {
      replaceText(p, CHANGE_JSON, '"retires": []', retiresOf('GREET-001', '"GREET-009"'));
    },
    at('retires-invalid', CHANGE_JSON),
  ),
];

const changeFolders = [
  failing(
    'change-invalid: folder name is not YYYY-MM-DD-slug',
    (p) => {
      addChange(p, BAD_FOLDER, 'Bad_Name');
    },
    at('change-invalid', `${BAD_FOLDER}/change.json`),
  ),
  failing(
    'change-invalid: proposal.md is missing',
    (p) => {
      p.remove(`${CHANGE}/proposal.md`);
    },
    at('change-invalid', CHANGE_JSON),
  ),
  failing(
    'change-invalid: change.json is missing',
    (p) => {
      p.remove(CHANGE_JSON);
    },
    at('change-invalid', CHANGE_JSON),
  ),
  failing(
    'change-invalid: change.json is not JSON',
    (p) => {
      p.write(CHANGE_JSON, '{ "id": ');
    },
    at('change-invalid', CHANGE_JSON),
  ),
  failing(
    'change-invalid: id differs from the folder name',
    (p) => {
      replaceText(p, CHANGE_JSON, '"id": "2026-12-05-add-ending"', '"id": "2026-12-05-other"');
    },
    at('change-invalid', CHANGE_JSON),
  ),
  failing(
    'change-invalid: an open change has a result',
    (p) => {
      p.write(
        CHANGE_JSON,
        changeJson(
          '2026-12-05-add-ending',
          '{ "closedAt": "2026-12-06", "enforced": [], "retired": [] }',
        ),
      );
    },
    at('change-invalid', CHANGE_JSON),
  ),
  failing(
    'change-invalid: decisions.md is free text',
    (p) => {
      p.write(CHANGE_DECISIONS, '홍길동이 정했다.\n');
    },
    at('change-invalid', CHANGE_DECISIONS),
  ),
  failing(
    'change-invalid: decisions.md has an agent decider',
    (p) => {
      p.write(
        CHANGE_DECISIONS,
        `${markdownTable(decisionHeader, '| 2026-12-05 | 가 | Claude | 나 |')}\n`,
      );
    },
    at('change-invalid', CHANGE_DECISIONS),
  ),
  failing(
    'change-invalid: an archived change has no result',
    (p) => {
      p.write(ARCHIVED_JSON, changeJson('2026-11-10-add-format'));
    },
    at('change-invalid', ARCHIVED_JSON),
  ),
  failing(
    'change-invalid: an archived change.json has a bad date',
    (p) => {
      replaceText(p, ARCHIVED_JSON, '"createdAt": "2026-11-10"', '"createdAt": "어제"');
    },
    at('change-invalid', ARCHIVED_JSON),
  ),
  {
    name: 'open-change-on-merge: an open change is left at the merge gate',
    gate: true,
    expected: [at('open-change-on-merge', CHANGE_JSON)],
  },
];

const NOTES = 'docs/notes.md';
const GLOSSARY_HEADER = '| 용어 | 코드 | 정의 | 쓰지 않는 말 |';

/** Adds term rows to the end of the sample glossary table. */
function addTerms(project: Overlay, ...rows: readonly string[]): void {
  appendText(project, GLOSSARY, `${rows.join('\n')}\n`);
}

const glossaryFiles = [
  failing(
    'glossary-file-name: the file name is not kebab-case (and is not the folder)',
    (p) => {
      p.move(GLOSSARY, 'docs/glossary/Greeting.md');
    },
    at('glossary-file-name', 'docs/glossary/Greeting.md'),
    at('glossary-domain-folder', 'docs/glossary/Greeting.md'),
  ),
  failing(
    'glossary-domain: the 영역 line is missing (so the domain has no file)',
    (p) => {
      replaceText(p, GLOSSARY, '- 영역: GREET (인사말)\n', '');
    },
    at('glossary-domain', GLOSSARY),
    registryAt('glossary-domain-missing'),
  ),
  failing(
    'glossary-domain: the name differs from the registry (so the domain has no file)',
    (p) => {
      replaceText(p, GLOSSARY, '- 영역: GREET (인사말)', '- 영역: GREET (인사)');
    },
    at('glossary-domain', GLOSSARY),
    registryAt('glossary-domain-missing'),
  ),
  failing(
    'glossary-title: the first heading is not the glossary title',
    (p) => {
      replaceText(p, GLOSSARY, '# 용어집: 인사말', '# 인사말 용어집');
    },
    at('glossary-title', GLOSSARY),
  ),
  failing(
    'glossary-table: no table with the four columns',
    (p) => {
      replaceText(
        p,
        GLOSSARY,
        '| 용어   | 코드      | 정의                             | 쓰지 않는 말 |',
        '| 용어 | 정의 |',
      );
    },
    at('glossary-table', GLOSSARY),
  ),
  failing(
    'glossary-table: terms continue in a second table',
    (p) => {
      appendText(p, GLOSSARY, '\n설명.\n\n| 새말 | 없음 | 정의 | 없음 |\n');
    },
    at('glossary-table', GLOSSARY),
  ),
  failing(
    'glossary-row-invalid: a term row has three cells',
    (p) => {
      addTerms(p, '| 새말 | 없음 | 정의 |');
    },
    at('glossary-row-invalid', GLOSSARY),
  ),
  failing(
    'glossary-row-invalid: a term row has an empty cell',
    (p) => {
      addTerms(p, '| 새말 | 없음 |  | 없음 |');
    },
    at('glossary-row-invalid', GLOSSARY),
  ),
  failing(
    'glossary-code-format: the code is not backticked',
    (p) => {
      replaceText(p, GLOSSARY, '`greet`  ', 'greet    ');
    },
    at('glossary-code-format', GLOSSARY),
  ),
  failing(
    'glossary-domain-folder: the file is not named after the folder',
    (p) => {
      p.move(GLOSSARY, 'docs/glossary/hello.md');
    },
    at('glossary-domain-folder', 'docs/glossary/hello.md'),
  ),
  failing(
    'glossary-domain-duplicate: a second file for the domain (also not the folder name)',
    (p) => {
      p.write('docs/glossary/greeting2.md', p.read(GLOSSARY).split('| 인사말')[0] ?? '');
    },
    at('glossary-domain-duplicate', 'docs/glossary/greeting2.md'),
    at('glossary-domain-folder', 'docs/glossary/greeting2.md'),
  ),
  failing(
    'glossary-domain-missing: the domain has no glossary file',
    (p) => {
      p.remove(GLOSSARY);
    },
    registryAt('glossary-domain-missing'),
  ),
  failing(
    'duplicate-term: the same term in a second row',
    (p) => {
      addTerms(p, '| 인사말 | 없음 | 다시 정의 | 없음 |');
    },
    at('duplicate-term', GLOSSARY),
  ),
  failing(
    'duplicate-code: the same code on a second term',
    (p) => {
      addTerms(p, '| 새말 | `greet` | 같은 코드 | 없음 |');
    },
    at('duplicate-code', GLOSSARY),
  ),
  failing(
    'stale-code: the identifier is in no code file',
    (p) => {
      replaceText(p, GLOSSARY, '`greet`', '`farewell`');
    },
    at('stale-code', GLOSSARY),
  ),
  failing(
    'stale-code: the identifier is only in a test file',
    (p) => {
      appendText(p, 'src/greet.test.ts', 'const onlyInTests = 1;\n');
      addTerms(p, '| 새말 | `onlyInTests` | 테스트에만 있다 | 없음 |');
    },
    at('stale-code', GLOSSARY),
  ),
  failing(
    'stale-code: the identifier is only in a Markdown file',
    (p) => {
      p.write(NOTES, 'onlyInDocs\n');
      addTerms(p, '| 새말 | `onlyInDocs` | 문서에만 있다 | 없음 |');
    },
    at('stale-code', GLOSSARY),
  ),
  failing(
    'avoid-is-term: an avoided word is itself a term',
    (p) => {
      addTerms(p, '| 인삿말 | 없음 | 정의 | 없음 |');
    },
    at('avoid-is-term', GLOSSARY),
  ),
  failing(
    'avoided-word: a document uses an avoided word',
    (p) => {
      p.write(NOTES, '# 메모\n\n인삿말을 쓴다.\n');
    },
    at('avoided-word', NOTES),
  ),
  failing(
    'avoided-word: AGENTS.md and a 정책 file are scanned too',
    (p) => {
      p.write('AGENTS.md', '존칭어 금지\n');
      appendText(p, BODY1, '\n존칭어\n');
    },
    at('avoided-word', 'AGENTS.md'),
    at('avoided-word', BODY1),
  ),
];

const glossaryPassing: SelftestCase[] = [
  {
    name: 'a glossary with zero term rows is fine',
    edit: (p) => {
      p.write(
        GLOSSARY,
        `# 용어집: 인사말\n\n- 영역: GREET (인사말)\n\n${GLOSSARY_HEADER}\n| --- | --- | --- | --- |\n`,
      );
    },
    expected: [],
  },
  {
    name: 'a code value that is not identifier-shaped is not searched for',
    edit: (p) => {
      addTerms(p, '| 합계 | `Order.total`, `a-b`, `한글` | 식별자 모양이 아니다 | 없음 |');
    },
    expected: [],
  },
  {
    name: 'an identifier found as a word in a non-test code file is not stale',
    edit: (p) => {
      p.write('src/other.ts', 'export const farewellText = 1; // farewell_text\n');
      addTerms(p, '| 새말 | `farewell_text` | 코드에 있다 | 없음 |');
    },
    expected: [],
  },
  {
    name: 'an avoided word in a code span, a code block, a link target or an HTML comment is fine',
    edit: (p) => {
      p.write(
        NOTES,
        [
          '`인삿말`',
          '```',
          '인삿말',
          '```',
          '[링크](https://example.com/인삿말)',
          '<!-- 인삿말 -->',
          '',
        ].join('\n'),
      );
    },
    expected: [],
  },
  {
    name: 'an avoided word inside docs/glossary, an archived change or the policy template is fine',
    edit: (p) => {
      p.write('docs/glossary/README.md', '# 용어집\n\n인삿말\n');
      appendText(p, `${ARCHIVED}/proposal.md`, '\n인삿말\n');
      p.write('docs/policies/_template/policy.md', '# {{KEY}}\n\n인삿말\n');
    },
    expected: [],
  },
  {
    name: 'an avoided word that is only part of a longer word is fine',
    edit: (p) => {
      p.write(NOTES, '인삿말판 xe인삿말\n');
    },
    expected: [],
  },
];

const passing: SelftestCase[] = [
  { name: 'baseline: the sample project has no problems', expected: [] },
  {
    name: 'an open change is fine when the merge gate is off',
    gate: false,
    expected: [],
  },
  {
    name: 'a 초안 policy may be mentioned anywhere inside docs/',
    edit: (p) => {
      demoteToDraft(p);
      p.write('docs/notes.md', 'policy:GREET-002\n');
    },
    expected: [],
  },
  {
    name: 'a multi-line comment with a blank line inside leaves the rulesHash of a 승인 policy alone',
    edit: (p) => {
      replaceText(
        p,
        BODY2,
        '1. 인사말은 마침표로 끝난다.\n',
        '<!-- 메모\n\n둘째 문단 -->\n1. 인사말은 마침표로 끝난다.\n',
      );
    },
    expected: [],
  },
  {
    name: 'a fence indented under a list item is code: no link or reference is read there',
    edit: (p) => {
      p.write(
        'docs/notes.md',
        '- 예시\n  - 하위\n\n    ```md\n    [예시](missing.md) policy:GREET-009\n    ```\n',
      );
    },
    expected: [],
  },
  {
    name: 'a retired key may be mentioned inside an archived change',
    edit: (p) => {
      appendText(p, `${ARCHIVED}/proposal.md`, '\npolicy:GREET-003\n');
    },
    expected: [],
  },
  {
    name: 'a 시행 policy that an open change retires needs no code or test reference',
    edit: (p) => {
      dropGreet1Refs(p);
      replaceText(p, CHANGE_JSON, '"retires": []', retiresOf('GREET-001', '"GREET-002"'));
    },
    expected: [],
  },
  {
    name: 'a body edit that keeps the 규칙 text (comment, trailing spaces) keeps the hash',
    edit: (p) => {
      replaceText(
        p,
        BODY2,
        '1. 인사말은 마침표로 끝난다.',
        '1. 인사말은 마침표로 끝난다.   \n\n\n<!-- 메모 -->',
      );
    },
    expected: [],
  },
  {
    name: 'base registries: dropped nothing, an empty base, a key that became retired, an unreadable base',
    baseRegistry: baseFound(
      baseRegistryText(['GREET-001', 'GREET-002', 'GREET-003'], ['GREET-003']),
      null,
      '{ not json',
    ),
    expected: [],
  },
  {
    name: 'an archived change needs only its change.json',
    edit: (p) => {
      p.remove(`${ARCHIVED}/proposal.md`);
      p.write(`${ARCHIVED}/decisions.md`, '아무 글\n');
    },
    expected: [],
  },
  {
    name: 'a human decision table in an open change decisions.md',
    edit: (p) => {
      p.write(
        CHANGE_DECISIONS,
        `${markdownTable(decisionHeader, '| 2026-12-05 | 가 | 홍길동 | 나 |')}\n`,
      );
    },
    expected: [],
  },
  {
    name: 'a policy: reference in a code span or a fenced block is not a reference',
    edit: (p) => {
      p.write('docs/notes.md', '`policy:GREET-009`\n\n```\npolicy:GREET-009\n```\n');
    },
    expected: [],
  },
  {
    name: 'a policy: reference in an HTML comment is not a reference',
    edit: (p) => {
      p.write('docs/notes.md', '<!-- policy:GREET-009 -->\n');
    },
    expected: [],
  },
  {
    name: 'code may reference a 승인 policy',
    edit: (p) => {
      p.write('src/other.ts', '// policy:GREET-002\n');
    },
    expected: [],
  },
  {
    name: 'archived changes and the policy template are not searched for references',
    edit: (p) => {
      appendText(p, 'docs/changes/archive/2026-11-10-add-format/proposal.md', '\npolicy:ZZZ-999\n');
      p.write('docs/policies/_template/policy.md', '# {{KEY}}\n\npolicy:ZZZ-999\n');
    },
    expected: [],
  },
  {
    name: 'a file whose extension is not a reference extension is not searched',
    edit: (p) => {
      p.write('src/data.json', '{ "note": "policy:GREET-009" }\n');
    },
    expected: [],
  },
  {
    name: 'README.md and the template folder in a policy root are not unregistered files',
    edit: (p) => {
      p.write('docs/policies/README.md', '# 정책\n');
      p.write('docs/policies/_template/questions/policy.md', '# {{KEY}} 미결 질문\n');
    },
    expected: [],
  },
  {
    name: '초안 allows placeholders and empty sections',
    edit: (p) => {
      demoteToDraft(p);
      replaceText(p, BODY2, '마침표가 있는 문장이 읽기 쉽다고 사람이 정했다.', '');
      replaceText(p, BODY2, '1. 인사말은 마침표로 끝난다.', '{{규칙}}');
    },
    expected: [],
  },
  {
    name: '초안 still needs its title, meta and the questions and decisions tables',
    edit: (p) => {
      demoteToDraft(p);
      replaceText(p, BODY2, '- 영역: GREET (인사말)\n', '');
    },
    expected: [at('missing-meta', BODY2)],
  },
];

const NOTE = 'docs/notes.md';
const NOTES_ANCHORS = '# 메모\n\n## 시작 하기\n\n## 시작 하기\n\n## Using `pnpm test`\n';

const docLinks: SelftestCase[] = [
  failing(
    'broken-link: the target file does not exist',
    (p) => {
      p.write(NOTE, '# 메모\n\n[없음](missing.md)\n');
    },
    at('broken-link', NOTE),
  ),
  failing(
    'broken-link: a link that leaves the repository',
    (p) => {
      p.write('README.md', '# 안내\n\n[밖](../outside.md)\n');
    },
    at('broken-link', 'README.md'),
  ),
  failing(
    'broken-anchor: the anchor is not a heading of the target',
    (p) => {
      p.write(NOTE, `${NOTES_ANCHORS}\n[없음](#시작-하기-2)\n`);
    },
    at('broken-anchor', NOTE),
  ),
  failing(
    'broken-anchor: the anchor is not a heading of another document',
    (p) => {
      p.write(NOTE, '# 메모\n\n[없음](glossary/greeting.md#없는-제목)\n');
    },
    at('broken-anchor', NOTE),
  ),
  {
    name: 'links in code blocks and code spans, external URLs and mail links are not checked',
    edit: (p) => {
      p.write(
        NOTE,
        '# 메모\n\n`[a](missing.md)` [b](https://example.com/x.md) [c](mailto:a@b.c)\n\n```\n[d](missing.md)\n```\n',
      );
    },
    expected: [],
  },
  {
    name: 'links in an archived change, the policy template and the tool folder are not checked',
    edit: (p) => {
      p.write(`${ARCHIVED}/notes.md`, '# 메모\n\n[없음](missing.md)\n');
      p.write('docs/policies/_template/policy.md', '# {{KEY}}\n\n[없음](missing.md)\n');
      p.write('tooling/doc-harness/notes.md', '[없음](missing.md)\n');
    },
    expected: [],
  },
  {
    name: 'valid anchors: a duplicate heading with -1, a Korean heading, a code span heading and a folder link',
    edit: (p) => {
      p.write(
        NOTE,
        `${NOTES_ANCHORS}\n[a](#시작-하기) [b](#시작-하기-1) [c](#using-pnpm-test) [d](notes.md#%EC%8B%9C%EC%9E%91-%ED%95%98%EA%B8%B0) [e](glossary/) [f](glossary/greeting.md#용어집-인사말)\n`,
      );
    },
    expected: [],
  },
];

const SKILL = '.agents/skills/dh-check/SKILL.md';
const skillText = (frontmatter: string, body = '\n# 검사\n'): string =>
  `---\n${frontmatter}\n---\n${body}`;
const validFields = 'name: dh-check\ndescription: 하네스 검사를 돌린다.';
const callIn = (command: string): string =>
  `\n\`\`\`\nnode tooling/doc-harness/dh.mjs ${command}\n\`\`\`\n`;
const WEAK_CONFIG =
  '{ "schema": 1, "baseRef": "main", "referenceExtensions": ["ts", "md"], "testGlobs": ["**/*.test.*"] }';
const NO_CODE_REFS = [at('enforced-without-code-ref', REGISTRY), at('stale-code', GLOSSARY)];
const ENFORCED_WITHOUT_REFS = [at('enforced-without-test-ref', REGISTRY), ...NO_CODE_REFS];

const skillCases: SelftestCase[] = [
  failing(
    'skill-invalid: no frontmatter',
    (p) => {
      p.write(SKILL, '# 검사\n');
    },
    at('skill-invalid', SKILL),
  ),
  failing(
    'skill-invalid: the frontmatter is never closed',
    (p) => {
      p.write(SKILL, `---\n${validFields}\n`);
    },
    at('skill-invalid', SKILL),
  ),
  failing(
    'skill-invalid: name has an upper-case letter',
    (p) => {
      p.write(SKILL, skillText('name: Dh-check\ndescription: x'));
    },
    at('skill-invalid', SKILL),
  ),
  failing(
    'skill-invalid: name has consecutive hyphens',
    (p) => {
      p.write(SKILL, skillText('name: dh--check\ndescription: x'));
    },
    at('skill-invalid', SKILL),
  ),
  failing(
    'skill-invalid: name is longer than 64 characters',
    (p) => {
      p.write(SKILL, skillText(`name: ${'a'.repeat(65)}\ndescription: x`));
    },
    at('skill-invalid', SKILL),
  ),
  failing(
    'skill-invalid: name differs from the directory name',
    (p) => {
      p.write(SKILL, skillText('name: dh-other\ndescription: x'));
    },
    at('skill-invalid', SKILL),
  ),
  failing(
    'skill-invalid: name is missing',
    (p) => {
      p.write(SKILL, skillText('description: x'));
    },
    at('skill-invalid', SKILL),
  ),
  failing(
    'skill-invalid: description is empty',
    (p) => {
      p.write(SKILL, skillText('name: dh-check\ndescription:'));
    },
    at('skill-invalid', SKILL),
  ),
  failing(
    'skill-invalid: description is longer than 1024 characters',
    (p) => {
      p.write(SKILL, skillText(`name: dh-check\ndescription: ${'가'.repeat(1025)}`));
    },
    at('skill-invalid', SKILL),
  ),
  failing(
    'skill-invalid: name and description are both wrong (one problem each)',
    (p) => {
      p.write(SKILL, skillText('name: X'));
    },
    at('skill-invalid', SKILL),
    at('skill-invalid', SKILL),
  ),
  failing(
    'skill-unknown-command: a command the CLI does not have',
    (p) => {
      appendText(p, SKILL, callIn('bogus'));
    },
    at('skill-unknown-command', SKILL),
  ),
  failing(
    'skill-unknown-command: a subcommand the CLI does not have',
    (p) => {
      appendText(p, SKILL, callIn('change bogus --title x'));
    },
    at('skill-unknown-command', SKILL),
  ),
  failing(
    'skill-unknown-command: a command that needs its subcommand',
    (p) => {
      appendText(p, SKILL, callIn('policy --title x'));
    },
    at('skill-unknown-command', SKILL),
  ),
  failing(
    'skill-unknown-command: an inline call and a second call on the same line',
    (p) => {
      appendText(
        p,
        SKILL,
        '\n`node tooling/doc-harness/dh.mjs sync` 와 `node tooling/doc-harness/dh.mjs check`, node tooling/doc-harness/dh.mjs nope.\n',
      );
    },
    at('skill-unknown-command', SKILL),
    at('skill-unknown-command', SKILL),
  ),
  {
    name: 'a skill calling known commands, with subcommands and arguments, is valid',
    edit: (p) => {
      appendText(
        p,
        SKILL,
        `${callIn('change new add-ending --title "끝맺음"')}${callIn('policy approve GREET-001')}${callIn('stack ts-pnpm glossary')}${callIn('hook guard --agent claude')}${callIn('--version')}\n\`node tooling/doc-harness/dh.mjs rules\`.\n`,
      );
    },
    expected: [],
  },
  {
    name: 'a skill with a quoted value, an HTML comment and other frontmatter keys is valid',
    edit: (p) => {
      p.write(
        SKILL,
        skillText(
          'name: "dh-check"\ndescription: \'검사\'\nlicense: MIT',
          '\n<!-- node tooling/doc-harness/dh.mjs bogus -->\n',
        ),
      );
    },
    expected: [],
  },
  {
    name: 'a command in the frontmatter or in another file is not a call',
    edit: (p) => {
      p.write(
        SKILL,
        skillText('name: dh-check\ndescription: node tooling/doc-harness/dh.mjs bogus'),
      );
      p.write(
        '.agents/skills/dh-check/notes.md',
        '# 메모\n\nnode tooling/doc-harness/dh.mjs bogus\n',
      );
    },
    expected: [],
  },
];

const configWeakening: SelftestCase[] = [
  failing(
    'config-invalid: referenceExtensions is empty (the enforced policy then has no references)',
    (p) => {
      editConfig(p, '"referenceExtensions": ["ts", "md"]', '"referenceExtensions": []');
    },
    configAt('config-invalid'),
    ...ENFORCED_WITHOUT_REFS,
  ),
  failing(
    'config-invalid: referenceExtensions has only md',
    (p) => {
      editConfig(p, '"referenceExtensions": ["ts", "md"]', '"referenceExtensions": ["md"]');
    },
    configAt('config-invalid'),
    ...ENFORCED_WITHOUT_REFS,
  ),
  failing(
    'config-invalid: baseRef is origin/main',
    (p) => {
      editConfig(p, '"baseRef": "main"', '"baseRef": "origin/main"');
    },
    configAt('config-invalid'),
  ),
  failing(
    'config-invalid: baseRef is HEAD',
    (p) => {
      editConfig(p, '"baseRef": "main"', '"baseRef": "HEAD"');
    },
    configAt('config-invalid'),
  ),
  failing(
    'config-invalid: baseRef is not a branch name for git',
    (p) => {
      editConfig(p, '"baseRef": "main"', '"baseRef": "main~1"');
    },
    configAt('config-invalid'),
  ),
  failing(
    'config-invalid: testGlobs classifies src/a.ts as a test',
    (p) => {
      editConfig(p, '"testGlobs": [', '"testGlobs": ["src/**", ');
    },
    configAt('config-invalid'),
    ...NO_CODE_REFS,
  ),
  {
    name: 'a baseRef with a slash and a testGlobs that spares code are valid',
    edit: (p) => {
      p.write(CONFIG, WEAK_CONFIG.replace('"main"', '"release/1.0"'));
    },
    expected: [],
  },
];

const baseRefMissing: SelftestCase[] = [
  {
    name: 'base-ref-missing: no candidate ref was found',
    baseRegistry: {
      kind: 'missing',
      reason: 'ref-not-found',
      refs: ['origin/main', 'main'],
    },
    expected: [configAt('base-ref-missing')],
  },
  {
    name: 'base-ref-missing: the clone is shallow',
    baseRegistry: { kind: 'missing', reason: 'shallow', refs: ['origin/main'] },
    expected: [configAt('base-ref-missing')],
  },
  {
    name: 'base-ref-missing: config.json is unreadable too',
    edit: (p) => {
      p.remove(CONFIG);
    },
    baseRegistry: { kind: 'missing', reason: 'ref-not-found', refs: ['main'] },
    expected: [configAt('config-invalid'), configAt('base-ref-missing')],
    onDiskExpected: [configAt('config-invalid')],
  },
];

export const selftestCases: readonly SelftestCase[] = [
  ...passing,
  ...registryInvalid,
  ...domainFormat,
  ...policyEntries,
  ...policyHeaders,
  ...policySections,
  ...questionsAndDecisions,
  ...references,
  ...statusAndChange,
  ...approvedAndHash,
  ...enforcedAndReferences,
  ...registryLifecycle,
  ...changeFolders,
  ...configInvalid,
  ...glossaryFiles,
  ...glossaryPassing,
  ...docLinks,
  ...skillCases,
  ...configWeakening,
  ...baseRefMissing,
];
