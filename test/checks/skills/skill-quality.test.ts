import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { defaultConfig } from '../../../src/checks/config.ts';
import { checkDocLinks } from '../../../src/checks/doc-links/index.ts';
import { linksOf, readMarkdown, splitLines } from '../../../src/checks/markdown.ts';
import { findReferences } from '../../../src/checks/references.ts';
import { knownCommands, unknownCommand } from '../../../src/checks/skills/commands.ts';
import { parseFrontmatter } from '../../../src/checks/skills/frontmatter.ts';
import { checkSkillCommands, checkSkillsValid } from '../../../src/checks/skills/index.ts';
import { ExitCode, run } from '../../../src/cli.ts';
import type { Io } from '../../../src/command.ts';
import { BUNDLE_DEST_PATH } from '../../../src/commands/harness-files.ts';
import { embeddedFiles } from '../../../src/embedded/files.ts';
import { memoryView } from '../../../src/fs/memory.ts';
import { checkRules, doctorItems } from '../../../src/rules/ids.ts';
import { initRepo, makeTempDir, removeDir, testEnv } from '../../helpers/git.ts';

const EXPECTED_SKILLS = [
  'dh-run',
  'dh-change',
  'dh-decide',
  'dh-implement',
  'dh-sync-docs',
  'dh-check',
  'dh-close',
] as const;

const REQUIRED_SECTIONS = [
  '## 실행 순서',
  '## 호출할 CLI 명령',
  '## 멈추고 사람에게 물어야 하는 조건',
  '## 완료 기준',
] as const;

const STANDARD_ASK_PHRASE = '진행을 멈추고 선택지와 추천을 제시해 사람의 답을 받는다';
const CANONICAL_CLI_PREFIX = 'node tooling/doc-harness/dh.mjs';

const BARE_DH_COMMAND_PATTERN =
  /(?<![./\w-])dh[ \t]+(?:--?[A-Za-z0-9][\w-]*|[A-Za-z][A-Za-z0-9_-]*)/;

const ABBREVIATED_CLI_PATTERN =
  /\b(?:policy[ \t]+(?:new|decide|approve|reopen|drop|amend|rekey)|change[ \t]+(?:new|status|retire|close)|domain[ \t]+add|doctor[ \t]+--(?:fix|strict)|check[ \t]+--(?:fast|gate)|stack[ \t]+ts-pnpm)\b/g;

const FORBIDDEN_TOOL_PATTERNS: readonly RegExp[] = [
  /AskUserQuestion/,
  /MultiEdit/,
  /NotebookEdit/,
  /apply_patch/,
  /write_file/,
  /\bEdit\b/,
  /\bWrite\b/,
  /\breplace\b/,
];

const SINGLE_LINE_YAML_FIELD = /^[A-Za-z0-9_-]+:[ \t]+\S/;
const YAML_BLOCK_SCALAR = /^[A-Za-z0-9_-]+:[ \t]*[|>][+-]?[ \t]*$/;
const BUNDLE_CONTENT = '#!/usr/bin/env node\nexport const sentinel = "dh-skill-quality";\n';

interface CliResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

interface ExtractedCliInvocation {
  readonly line: number;
  readonly inCodeBlock: boolean;
  readonly raw: string;
  readonly canonicalPrefix: boolean;
  readonly rawArgs: string;
}

function skillContent(name: string): string {
  const content = embeddedFiles[`skills/${name}/SKILL.md`];
  if (content === undefined) {
    throw new Error(`missing embedded skill: ${name}`);
  }
  return content;
}

function sourceSkillsMap(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(embeddedFiles).filter(([path]) => path.startsWith('skills/')),
  );
}

function mountedSkillsMap(): Record<string, string> {
  return Object.fromEntries(
    EXPECTED_SKILLS.map((name) => [`.agents/skills/${name}/SKILL.md`, skillContent(name)]),
  );
}

async function runCli(
  cwd: string,
  argv: readonly string[],
  bundlePath: string,
): Promise<CliResult> {
  let out = '';
  let err = '';
  const io: Io = {
    cwd,
    env: testEnv,
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    bundlePath,
  };
  const code = await run(argv, io);
  return { code, out, err };
}

function classifyInvocation(
  raw: string,
  line: number,
  inCodeBlock: boolean,
): ExtractedCliInvocation {
  const trimmed = raw.trim();
  const exactBare = trimmed === CANONICAL_CLI_PREFIX;
  const exactWithArgs =
    trimmed.startsWith(`${CANONICAL_CLI_PREFIX} `) &&
    !trimmed.startsWith(`${CANONICAL_CLI_PREFIX}  `);
  const canonicalPrefix = exactBare || exactWithArgs;
  const rawArgs = exactBare
    ? ''
    : exactWithArgs
      ? trimmed.slice(CANONICAL_CLI_PREFIX.length + 1)
      : trimmed.replace(/^.*?dh\.mjs[ \t]*/, '');
  return { line, inCodeBlock, raw: trimmed, canonicalPrefix, rawArgs };
}

function extractCliInvocations(content: string): readonly ExtractedCliInvocation[] {
  const mdLines = readMarkdown(content);
  const bodyStart = parseFrontmatter(mdLines)?.end ?? 0;
  const invocations: ExtractedCliInvocation[] = [];

  for (const line of mdLines) {
    if (line.number <= bodyStart) continue;
    if (line.code === 'fence') continue;
    if (line.code === 'inside') {
      const trimmed = line.text.trim();
      if (trimmed === '' || trimmed.startsWith('#')) continue;
      if (/\bdh\.mjs\b/.test(trimmed)) {
        invocations.push(classifyInvocation(trimmed, line.number, true));
      }
      continue;
    }

    let stripped = '';
    let lastEnd = 0;
    for (const match of line.text.matchAll(/`([^`]+)`/g)) {
      const idx = match.index;
      stripped += line.text.slice(lastEnd, idx);
      lastEnd = idx + match[0].length;
      const span = match[1]?.trim() ?? '';
      if (!/\bdh\.mjs\b/.test(span)) continue;
      if (span === 'tooling/doc-harness/dh.mjs') continue;
      invocations.push(classifyInvocation(span, line.number, false));
    }
    stripped += line.text.slice(lastEnd);

    for (const match of stripped.matchAll(
      /(?:node[ \t]+)?(?:\.\/)?tooling\/doc-harness\/dh\.mjs[^\n,.)]*/g,
    )) {
      const raw = match[0].trim();
      if (raw === 'tooling/doc-harness/dh.mjs') continue;
      invocations.push(classifyInvocation(raw, line.number, false));
    }
  }

  return invocations;
}

function expandOptionalVariants(rawArgs: string): readonly string[] {
  const match = /\[([^\]]+)\]/.exec(rawArgs);
  if (match === null) return [rawArgs.trim()];
  const before = rawArgs.slice(0, match.index);
  const inner = match[1] ?? '';
  const after = rawArgs.slice(match.index + match[0].length);
  const omitted = `${before} ${after}`.replace(/[ \t]+/g, ' ').trim();
  const included = `${before} ${inner} ${after}`.replace(/[ \t]+/g, ' ').trim();
  return [...expandOptionalVariants(omitted), ...expandOptionalVariants(included)];
}

function substitutePlaceholder(token: string): string {
  const map: Readonly<Record<string, string>> = {
    '<id>': '2026-12-12-sample',
    '<KEY>': 'GREET-001',
    '<OLD>': 'GREET-001',
    '<OLD_KEY>': 'GREET-001',
    '<NEW>': 'GREET-002',
    '<NEW_KEY>': 'GREET-002',
    '<DOMAIN>': 'GREET',
    '<CODE>': 'GREET',
    '<folder>': 'greet',
    '<name>': 'sample',
    '<slug>': 'sample',
    '<번호>': '1',
  };
  if (Object.hasOwn(map, token)) {
    return map[token] ?? 'sample';
  }
  return token.replace(/<[^>]+>/g, 'sample');
}

function tokenizeShellArgs(raw: string): readonly string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | undefined;
  let hasToken = false;

  for (const ch of raw) {
    if (quote !== undefined) {
      if (ch === quote) {
        quote = undefined;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      if (hasToken) {
        tokens.push(substitutePlaceholder(current));
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (hasToken) {
    tokens.push(substitutePlaceholder(current));
  }
  return tokens;
}

async function validateCliInvocations(
  content: string,
  scratchDir: string,
  bundlePath: string,
  cache?: Map<string, CliResult>,
): Promise<readonly string[]> {
  const errors: string[] = [];
  const invocations = extractCliInvocations(content);
  const runCache = cache ?? new Map<string, CliResult>();

  for (const inv of invocations) {
    if (!inv.canonicalPrefix) {
      errors.push(`line ${String(inv.line)}: non-canonical CLI prefix "${inv.raw}"`);
      continue;
    }
    if (inv.rawArgs === '') {
      if (inv.inCodeBlock) {
        errors.push(`line ${String(inv.line)}: missing CLI command in code block "${inv.raw}"`);
      }
      continue;
    }

    const variants = expandOptionalVariants(inv.rawArgs);
    for (const variant of variants) {
      const argv = tokenizeShellArgs(variant);
      if (argv.length === 0) {
        errors.push(`line ${String(inv.line)}: empty CLI args "${inv.raw}"`);
        continue;
      }

      const [first, second] = argv;
      const unknown = unknownCommand(first, second);
      if (unknown !== undefined) {
        errors.push(`line ${String(inv.line)}: unknownCommand("${unknown}") in "${inv.raw}"`);
        continue;
      }
      if (first !== undefined && !first.startsWith('-')) {
        const resolved = knownCommands.includes(first) ? first : `${first} ${second ?? ''}`;
        if (!knownCommands.includes(resolved)) {
          errors.push(`line ${String(inv.line)}: command not in knownCommands "${inv.raw}"`);
          continue;
        }
      }

      const cacheKey = argv.join('\0');
      let res = runCache.get(cacheKey);
      if (res === undefined) {
        res = await runCli(scratchDir, argv, bundlePath);
        runCache.set(cacheKey, res);
      }
      if (res.code !== ExitCode.internal) continue;

      const isBareProseSubcommand =
        !inv.inCodeBlock &&
        variants.length === 1 &&
        argv.length === 2 &&
        first !== undefined &&
        second !== undefined &&
        !first.startsWith('-') &&
        !second.startsWith('-');
      if (isBareProseSubcommand && res.err.startsWith(`usage: dh ${first} ${second} `)) {
        continue;
      }

      errors.push(
        `line ${String(inv.line)}: CLI parser rejected "${inv.raw}" (argv=${JSON.stringify(argv)}, stderr=${JSON.stringify(res.err.trim())})`,
      );
    }
  }

  return errors;
}

function sectionBody(content: string, heading: string): string {
  const lines = splitLines(content);
  const start = lines.findIndex((line) => line.text.trimEnd() === heading);
  if (start === -1) return '';
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i]?.text.startsWith('## ') === true) {
      end = i;
      break;
    }
  }
  return lines
    .slice(start + 1, end)
    .map((line) => line.text)
    .join('\n');
}

function extractRuleTableRows(content: string): readonly { id: string; action: string }[] {
  const body = sectionBody(content, '## 규칙 ID 별 고치는 법');
  const rows: { id: string; action: string }[] = [];
  for (const rawLine of body.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith('|')) continue;
    if (/^\|\s*규칙 ID\s*\|/.test(trimmed) || /^\|\s*---/.test(trimmed)) continue;
    const match = /^\|\s*`([^`]+)`\s*\|\s*(.*?)\s*\|$/.exec(trimmed);
    if (match === null) continue;
    rows.push({ id: match[1] ?? '', action: match[2] ?? '' });
  }
  return rows;
}

function codeBlockLines(content: string, heading: string): readonly string[] {
  const body = sectionBody(content, heading);
  const mdLines = readMarkdown(body);
  return mdLines.filter((line) => line.code === 'inside').map((line) => line.text.trim());
}

describe('embedded skills registry and baseline checks', () => {
  const sources = sourceSkillsMap();

  it('embeds all 7 expected skills under skills/<name>/SKILL.md', () => {
    const skillPaths = Object.keys(sources)
      .filter((path) => path.endsWith('/SKILL.md'))
      .sort();
    const expectedPaths = EXPECTED_SKILLS.map((name) => `skills/${name}/SKILL.md`).sort();
    expect(skillPaths).toEqual(expectedPaths);
  });

  it('passes checkSkillsValid and checkSkillCommands with zero problems', () => {
    const view = memoryView(sources);
    expect(checkSkillsValid(view, 'skills')).toEqual([]);
    expect(checkSkillCommands(view, 'skills')).toEqual([]);
  });
});

describe('common quality contracts across all 7 skills', () => {
  let scratchDir = '';
  let scratchBundlePath = '';
  const cliCache = new Map<string, CliResult>();

  beforeAll(() => {
    scratchDir = makeTempDir();
    initRepo(scratchDir);
    scratchBundlePath = join(scratchDir, 'source-dh.mjs');
    writeFileSync(scratchBundlePath, BUNDLE_CONTENT, 'utf8');
  });

  afterAll(() => {
    removeDir(scratchDir);
  });

  for (const name of EXPECTED_SKILLS) {
    describe(name, () => {
      const content = skillContent(name);

      it('has single-line YAML frontmatter with matching name and 1..1024-char description', () => {
        const lines = splitLines(content);
        const frontmatter = parseFrontmatter(lines);
        expect(frontmatter).toBeDefined();
        if (frontmatter === undefined) return;

        const frontmatterLines = lines.slice(1, frontmatter.end - 1);
        expect(frontmatterLines.length).toBeGreaterThanOrEqual(2);
        for (const line of frontmatterLines) {
          expect(line.text).toMatch(SINGLE_LINE_YAML_FIELD);
          expect(line.text).not.toMatch(YAML_BLOCK_SCALAR);
        }

        const nameField = frontmatter.fields.get('name');
        const descField = frontmatter.fields.get('description');
        expect(nameField?.value).toBe(name);
        expect(descField).toBeDefined();
        const descLength = Array.from(descField?.value ?? '').length;
        expect(descLength).toBeGreaterThanOrEqual(1);
        expect(descLength).toBeLessThanOrEqual(1024);
      });

      it('contains all 4 required sections outside code blocks', () => {
        const mdLines = readMarkdown(content);
        const h2Headings = new Set(
          mdLines.filter((line) => line.code === undefined).map((line) => line.text.trimEnd()),
        );
        for (const section of REQUIRED_SECTIONS) {
          expect(h2Headings.has(section), section).toBe(true);
        }
      });

      it('validates every dh.mjs invocation against the real CLI parser without exit 2 errors', async () => {
        const invocations = extractCliInvocations(content);
        expect(invocations.length).toBeGreaterThanOrEqual(1);
        const errors = await validateCliInvocations(
          content,
          scratchDir,
          scratchBundlePath,
          cliCache,
        );
        expect(errors).toEqual([]);
      }, 15_000);

      it('contains zero bare dh <token> shorthand invocations', () => {
        expect(content).not.toMatch(BARE_DH_COMMAND_PATTERN);
      });

      it('contains zero forbidden agent-specific tool names', () => {
        for (const pattern of FORBIDDEN_TOOL_PATTERNS) {
          expect(content, pattern.source).not.toMatch(pattern);
        }
      });

      it('uses the standard neutral human-asking phrasing', () => {
        expect(content).toContain(STANDARD_ASK_PHRASE);
      });

      it('contains zero policy: references outside code blocks or code spans', () => {
        const view = memoryView({ [`.agents/skills/${name}/SKILL.md`]: content });
        expect(findReferences(view, defaultConfig)).toEqual([]);
      });
    });
  }

  describe('CLI invocation validator and bare-shorthand negative controls', () => {
    it.each([
      ['unknown flag on check', '```sh\nnode tooling/doc-harness/dh.mjs check --bad-flag\n```'],
      ['invalid --gate value', '```sh\nnode tooling/doc-harness/dh.mjs check --gate pr\n```'],
      [
        'misspelled flag on change close',
        '```sh\nnode tooling/doc-harness/dh.mjs change close <id> --dryrun\n```',
      ],
      ['unknown top-level flag', '`node tooling/doc-harness/dh.mjs --bad-flag`'],
      ['missing stack subcommand', '```sh\nnode tooling/doc-harness/dh.mjs stack ts-pnpm\n```'],
      ['extra space after node', '```sh\nnode  tooling/doc-harness/dh.mjs check\n```'],
      ['relative ./ prefix', '```sh\nnode ./tooling/doc-harness/dh.mjs check\n```'],
      ['unknown subcommand', '`node tooling/doc-harness/dh.mjs policy bogus`'],
      ['missing command in code block', '```sh\nnode tooling/doc-harness/dh.mjs\n```'],
      ['inline bad flag on check', '`node tooling/doc-harness/dh.mjs check --bad-flag`'],
    ])('rejects invalid CLI invocation: %s', async (_label, snippet) => {
      const doc = `---\nname: sample\ndescription: sample\n---\n\n${snippet}\n`;
      const errors = await validateCliInvocations(doc, scratchDir, scratchBundlePath);
      expect(errors.length).toBeGreaterThanOrEqual(1);
    });

    it('detects generalized bare dh <token> shorthands without false positives', () => {
      for (const bad of ['dh --version', 'dh approve GREET-001', 'dh status', 'dh check']) {
        expect(bad, bad).toMatch(BARE_DH_COMMAND_PATTERN);
      }
      for (const ok of [
        'node tooling/doc-harness/dh.mjs check',
        'dh-run',
        'dh-check',
        'tooling/doc-harness/dh.mjs',
      ]) {
        expect(ok, ok).not.toMatch(BARE_DH_COMMAND_PATTERN);
      }
    });
  });
});

describe('skill-specific content contracts', () => {
  it('dh-run links to all 6 sibling skills and marks --question optional', () => {
    const content = skillContent('dh-run');
    const targets = new Set(linksOf(readMarkdown(content)).map((link) => link.target));
    const siblings = [
      '../dh-change/SKILL.md',
      '../dh-decide/SKILL.md',
      '../dh-implement/SKILL.md',
      '../dh-sync-docs/SKILL.md',
      '../dh-check/SKILL.md',
      '../dh-close/SKILL.md',
    ];
    for (const target of siblings) {
      expect(targets.has(target), target).toBe(true);
    }
    expect(codeBlockLines(content, '## 호출할 CLI 명령')).toContain(
      'node tooling/doc-harness/dh.mjs policy decide <KEY> --decision "<결정>" --decider "<사람 이름>" --reason "<근거>" [--question <번호>]',
    );
  });

  it('dh-change covers all 6 R6-L4 Markdown subset items, endsFence/table rules, and input constraints', () => {
    const content = skillContent('dh-change');
    const subsetSection = sectionBody(content, '## 정책 본문 Markdown 부분집합 규칙');
    for (const item of [
      '1. **제목**:',
      '2. **펜스**:',
      '조기 종료',
      'GFM 표 구분 행',
      '3. **주석**:',
      '4. **코드 스팬**:',
      '5. **`<` (원시 꺾쇠와 HTML)**:',
      '\\<',
      '&lt;',
      '6. **링크**:',
    ]) {
      expect(subsetSection, item).toContain(item);
    }
    for (const item of [
      'domain add',
      'policy new',
      'change retire',
      '--superseded-by',
      'decisions.md',
      '잘못된 `policy:` 참조',
    ]) {
      expect(content, item).toContain(item);
    }
  });

  it('dh-decide covers decision/approval/reopen/amend commands, active rejection, and draft-reference', () => {
    const content = skillContent('dh-decide');
    for (const item of [
      'policy decide',
      'policy approve',
      'policy reopen',
      'policy amend',
      'draft-reference',
    ]) {
      expect(content, item).toContain(item);
    }
    expect(content).toMatch(/`시행`[^\n]*거부/);
  });

  it('dh-implement covers TDD, policy:KEY, draft-reference, and enforced ref rules', () => {
    const content = skillContent('dh-implement');
    for (const item of [
      'TDD',
      'policy:KEY',
      'draft-reference',
      'enforced-without-code-ref',
      'enforced-without-test-ref',
    ]) {
      expect(content, item).toContain(item);
    }
  });

  it('dh-sync-docs covers glossary, docs map, policy amend, stale-code, and avoided-word', () => {
    const content = skillContent('dh-sync-docs');
    for (const item of [
      'docs/glossary/',
      'docs/README.md',
      'policy amend',
      'stale-code',
      'avoided-word',
    ]) {
      expect(content, item).toContain(item);
    }
  });

  it('dh-check rule tables match the exact 70-ID set with non-empty actions and no abbreviated CLI commands', () => {
    const content = skillContent('dh-check');
    expect(checkRules).toHaveLength(63);
    expect(doctorItems).toHaveLength(7);

    const rows = extractRuleTableRows(content);
    const ids = rows.map((row) => row.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);

    const expectedIds = [...checkRules, ...doctorItems].map((entry) => entry.id).sort();
    expect([...ids].sort()).toEqual(expectedIds);

    for (const row of rows) {
      expect(row.action.trim().length, row.id).toBeGreaterThanOrEqual(10);
      for (const match of row.action.matchAll(ABBREVIATED_CLI_PATTERN)) {
        const prefixStart = Math.max(0, match.index - (CANONICAL_CLI_PREFIX.length + 1));
        const before = row.action.slice(prefixStart, match.index);
        expect(before, `${row.id}: "${match[0]}"`).toBe(`${CANONICAL_CLI_PREFIX} `);
      }
    }

    const byId = new Map(rows.map((row) => [row.id, row.action]));
    expect(byId.get('retired-key-reused')).toContain('기준 registry');
    expect(byId.get('retired-key-reused')).toContain('node tooling/doc-harness/dh.mjs policy new');
    expect(byId.get('placeholder-left')).toContain('node tooling/doc-harness/dh.mjs policy reopen');
    expect(byId.get('placeholder-left')).toContain('node tooling/doc-harness/dh.mjs policy amend');
    expect(byId.get('open-questions-in-active')).toContain(
      'node tooling/doc-harness/dh.mjs policy decide',
    );
    expect(byId.get('open-questions-in-active')).toContain('DH_ALLOW_PROTECTED=1');
    expect(byId.get('unregistered-file')).toContain('기존 파일을 삭제하고');
    expect(byId.get('draft-without-change')).toContain('열린 변경 폴더에 연결한 뒤에');

    for (const item of [
      'policy rekey',
      '결과를 자기 브랜치에 커밋한다',
      '두 항목을 키 순으로 모두 유지한다',
      '승격 경로 충돌',
      'change close <id> --dry-run',
      'DH_ALLOW_PROTECTED=1',
    ]) {
      expect(content, item).toContain(item);
    }
  });

  it('dh-close covers dry-run 4 sections, standalone close command, conditional PR review, and policy drop', () => {
    const content = skillContent('dh-close');
    const cliLines = codeBlockLines(content, '## 호출할 CLI 명령');
    expect(cliLines).toContain('node tooling/doc-harness/dh.mjs change close <id> --dry-run');
    expect(cliLines).toContain('node tooling/doc-harness/dh.mjs change close <id>');

    for (const item of [
      '`enforced`',
      '`retired`',
      '`replaced`',
      '`rehashed`',
      'PR 리뷰를 먼저 받기로 한 워크플로이거나 열려 있는 PR의 리뷰 승인 전',
      '없으면 바로',
      'policy drop',
      '{{',
    ]) {
      expect(content, item).toContain(item);
    }
  });
});

describe('skill links, anchors, and init/check/doctor/selftest integration', () => {
  let workspace = '';
  let sourceBundlePath = '';

  beforeEach(() => {
    workspace = makeTempDir();
    sourceBundlePath = join(workspace, 'source-dh.mjs');
    writeFileSync(sourceBundlePath, BUNDLE_CONTENT, 'utf8');
  });

  afterEach(() => {
    removeDir(workspace);
  });

  it('has zero broken-link and broken-anchor across all 7 mounted skills', () => {
    const view = memoryView(mountedSkillsMap());
    expect(checkDocLinks(view)).toEqual([]);
  });

  it('verifies init -> full check/gate/selftest, 7 skills + 7 symlinks, tamper/delete recovery via doctor --fix', async () => {
    const projectDir = join(workspace, 'skill-project');
    mkdirSync(projectDir);

    const initRes = await runCli(workspace, ['init', projectDir], sourceBundlePath);
    expect(initRes.code).toBe(ExitCode.ok);
    expect(initRes.err).toBe('');

    const installedBundle = join(projectDir, BUNDLE_DEST_PATH);

    for (const name of EXPECTED_SKILLS) {
      const skillPath = join(projectDir, '.agents/skills', name, 'SKILL.md');
      expect(readFileSync(skillPath, 'utf8'), name).toBe(skillContent(name));

      const claudeLinkPath = join(projectDir, '.claude/skills', name);
      expect(lstatSync(claudeLinkPath).isSymbolicLink(), name).toBe(true);
      expect(readlinkSync(claudeLinkPath), name).toBe(`../../.agents/skills/${name}`);
    }

    const fullCheck = await runCli(projectDir, ['check'], installedBundle);
    expect(fullCheck.code).toBe(ExitCode.ok);
    for (const rule of [
      'skill-invalid',
      'skill-unknown-command',
      'broken-link',
      'broken-anchor',
      'malformed-reference',
      'unknown-reference',
      'doctor-harness-file-changed',
      'doctor-harness-file-missing',
      'doctor-claude-skill-link',
    ]) {
      expect(fullCheck.err, rule).not.toContain(rule);
    }

    const gateCheck = await runCli(
      projectDir,
      ['check', '--fast', '--gate', 'merge'],
      installedBundle,
    );
    expect(gateCheck.code).toBe(ExitCode.ok);

    const selftestRes = await runCli(projectDir, ['selftest'], installedBundle);
    expect(selftestRes.code).toBe(ExitCode.ok);
    expect(selftestRes.out).toContain('PASS ');
    expect(selftestRes.out).not.toContain('FAIL ');

    const tamperedSkills = EXPECTED_SKILLS.slice(0, 4);
    const deletedSkills = EXPECTED_SKILLS.slice(4);
    for (const name of tamperedSkills) {
      const skillPath = join(projectDir, '.agents/skills', name, 'SKILL.md');
      writeFileSync(skillPath, `${skillContent(name)} `, 'utf8');
    }
    for (const name of deletedSkills) {
      unlinkSync(join(projectDir, '.agents/skills', name, 'SKILL.md'));
    }
    for (const name of EXPECTED_SKILLS) {
      unlinkSync(join(projectDir, '.claude/skills', name));
    }

    const brokenDoctor = await runCli(projectDir, ['doctor'], installedBundle);
    expect(brokenDoctor.code).toBe(ExitCode.violation);
    for (const name of tamperedSkills) {
      expect(brokenDoctor.err, `changed:${name}`).toContain(
        `.agents/skills/${name}/SKILL.md:1 doctor-harness-file-changed`,
      );
    }
    for (const name of deletedSkills) {
      expect(brokenDoctor.err, `missing:${name}`).toContain(
        `.agents/skills/${name}/SKILL.md:1 doctor-harness-file-missing`,
      );
    }
    for (const name of EXPECTED_SKILLS) {
      expect(brokenDoctor.err, `link:${name}`).toContain(
        `.claude/skills/${name}:1 doctor-claude-skill-link`,
      );
    }

    const fixRes = await runCli(projectDir, ['doctor', '--fix'], installedBundle);
    expect(fixRes.code).toBe(ExitCode.ok);

    for (const name of EXPECTED_SKILLS) {
      const skillPath = join(projectDir, '.agents/skills', name, 'SKILL.md');
      expect(readFileSync(skillPath, 'utf8'), `restored:${name}`).toBe(skillContent(name));

      const claudeLinkPath = join(projectDir, '.claude/skills', name);
      expect(lstatSync(claudeLinkPath).isSymbolicLink(), `restored-link:${name}`).toBe(true);
      expect(readlinkSync(claudeLinkPath), `restored-target:${name}`).toBe(
        `../../.agents/skills/${name}`,
      );
    }

    const restoredCheck = await runCli(projectDir, ['check'], installedBundle);
    expect(restoredCheck.code).toBe(ExitCode.ok);
    expect(restoredCheck.err).not.toContain('doctor-harness-file-changed');
    expect(restoredCheck.err).not.toContain('doctor-harness-file-missing');
    expect(restoredCheck.err).not.toContain('doctor-claude-skill-link');

    const restoredSelftest = await runCli(projectDir, ['selftest'], installedBundle);
    expect(restoredSelftest.code).toBe(ExitCode.ok);
    expect(restoredSelftest.out).not.toContain('FAIL ');
  }, 20_000);
});
