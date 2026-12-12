import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  CLAUDE_MD_PATH,
  CLAUDE_SETTINGS_PATH,
  CLAUDE_SKILLS_DIR,
  CODEX_HOOKS_PATH,
  GEMINI_SETTINGS_PATH,
  checkClaudeMdContent,
  checkClaudeSettingsContent,
  checkCodexHooksContent,
  checkGeminiSettingsContent,
  claudeSkillLinkPath,
  claudeSkillNames,
} from '../adapters/index.ts';
import { sourceCommit, version } from '../build-info.ts';
import { CONFIG_PATH, loadConfig } from '../checks/config.ts';
import { resolveLink } from '../checks/doc-links/index.ts';
import { parseJson, type JsonEntry } from '../checks/json.ts';
import {
  linksOf,
  outsideFences,
  readMarkdown,
  sectionHeadingOf,
  splitLines,
} from '../checks/markdown.ts';
import { ExitCode, type CommandHandler, type ExitCodeValue, type Io } from '../command.ts';
import { cleanEnv, gitTopLevel, runGit, type Env } from '../fs/git.ts';
import { memoryView } from '../fs/memory.ts';
import { formatProblems, type Problem } from '../output.ts';
import {
  AGENTS_REQUIRED_MAP_LINKS,
  AGENTS_REQUIRED_SECTIONS,
  BUNDLE_DEST_PATH,
  MANIFEST_PATH,
  harnessOwnedFiles,
  sha256Hex,
  type StackName,
} from './harness-files.ts';
import {
  applyHarnessSync,
  inspectRepoDir,
  inspectRepoFile,
  isValidSkillCopyDir,
  isValidSkillSymlink,
  lstatSafe,
  planHarnessSync,
  readdirSafe,
  realpathNative,
  type HarnessBuildInfo,
} from './harness-sync.ts';
import { usageError } from './lifecycle-common.ts';

export { decideSkillFixAction } from './harness-sync.ts';

const USAGE = 'usage: dh doctor [--fix] [--strict]\n';
const AGENTS_PATH = 'AGENTS.md';
const LEFTHOOK_PATH = 'lefthook.yml';
const CI_WORKFLOW_PATH = '.github/workflows/check.yml';
const AGENTS_MAX_BYTES = 32768;
const MIN_NODE_MAJOR = 22;
const GIT_HOOKS_MESSAGE =
  'git 훅이 걸려 있지 않다(경고). lefthook 을 설치하고 lefthook install 을 실행한다';

const URL_SCHEME_PATTERN = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const MANIFEST_ALLOWED_KEYS = new Set(['version', 'sourceCommit', 'stack', 'dhSha256']);
const NON_EXEC_YAML_SECTIONS = new Set(['env', 'with']);
const PACKAGE_RUNNERS = new Set(['npx', 'pnpx', 'bunx', 'pnpm', 'yarn', 'npm', 'bundle']);
const PACKAGE_RUNNER_SUBCOMMANDS = new Set(['exec', 'dlx', 'run']);

export interface DoctorOptions {
  readonly root: string;
  readonly env: Env;
  readonly bundlePath: string;
  readonly fix?: boolean;
  readonly nodeVersion?: string;
  readonly buildInfo?: HarnessBuildInfo;
  readonly hasLefthook?: () => boolean;
  readonly symlink?: (target: string, path: string, type?: string) => void;
  readonly rename?: (oldPath: string, newPath: string) => void;
  readonly platform?: NodeJS.Platform;
  readonly readdirSkills?: (dirPath: string) => readonly string[] | null;
  readonly realpath?: (fullPath: string) => string;
}

export interface DoctorResult {
  readonly problems: readonly Problem[];
  readonly hasError: boolean;
  readonly hasWarning: boolean;
}

type ShellOp = '&&' | '||' | ';' | '|' | '&' | '\n' | '(' | ')';
type ShellToken =
  | { readonly kind: 'word'; readonly value: string }
  | { readonly kind: 'op'; readonly value: ShellOp };

interface ShellCommand {
  readonly words: readonly string[];
  readonly prevOp: ShellOp | undefined;
  readonly nextOp: ShellOp | undefined;
  readonly suppressed: boolean;
}

function harnessMissing(path: string): Problem {
  return {
    file: path,
    line: 1,
    rule: 'doctor-harness-file-missing',
    message: `${path} 가 없다. dh doctor --fix 로 되돌린다`,
  };
}

function harnessChanged(path: string, line = 1): Problem {
  return {
    file: path,
    line,
    rule: 'doctor-harness-file-changed',
    message: `${path} 가 내장본과 다르다. dh doctor --fix 로 되돌린다`,
  };
}

function manifestFieldChanged(field: string, line: number): Problem {
  return {
    file: MANIFEST_PATH,
    line,
    rule: 'doctor-harness-file-changed',
    message: `manifest.json 의 ${field} 가 실행 중인 번들과 다르다. dh doctor --fix 로 다시 쓴다`,
  };
}

function manifestStackInvalid(line: number): Problem {
  return {
    file: MANIFEST_PATH,
    line,
    rule: 'doctor-harness-file-changed',
    message:
      'manifest.json 의 stack 이 올바르지 않다(none 또는 ts-pnpm). dh doctor --fix 로 다시 쓴다',
  };
}

function adapterMissing(path: string, item: string): Problem {
  return {
    file: path,
    line: 1,
    rule: 'doctor-adapter-missing',
    message: `${path} 에 필수 항목 ${item} 이 없다`,
  };
}

function checkNodeVersion(nodeVersion: string): readonly Problem[] {
  const match = /^v?(\d+)/.exec(nodeVersion);
  const major = match?.[1] === undefined ? Number.NaN : Number.parseInt(match[1], 10);
  if (!Number.isNaN(major) && major >= MIN_NODE_MAJOR) return [];
  return [
    {
      file: '.',
      line: 1,
      rule: 'doctor-node-version',
      message: `Node ${nodeVersion} 은 지원하지 않는다. Node 22 이상이 필요하다`,
    },
  ];
}

function checkHarnessOwnedFiles(
  resolvedRoot: string,
  realRoot: string,
  expectedSha256: string,
  buildInfo: { readonly version: string; readonly sourceCommit: string },
): readonly Problem[] {
  const problems: Problem[] = [];

  for (const [relPath, expectedContent] of Object.entries(harnessOwnedFiles())) {
    const state = inspectRepoFile(resolvedRoot, realRoot, relPath);
    if (state.kind === 'missing') {
      problems.push(harnessMissing(relPath));
    } else if (state.kind === 'invalid') {
      problems.push(harnessChanged(relPath));
    } else if (!readFileSync(state.fullPath).equals(Buffer.from(expectedContent, 'utf8'))) {
      problems.push(harnessChanged(relPath));
    }
  }

  const bundleState = inspectRepoFile(resolvedRoot, realRoot, BUNDLE_DEST_PATH);
  if (bundleState.kind === 'missing') {
    problems.push(harnessMissing(BUNDLE_DEST_PATH));
  } else if (bundleState.kind === 'invalid') {
    problems.push(harnessChanged(BUNDLE_DEST_PATH));
  } else if (sha256Hex(readFileSync(bundleState.fullPath)) !== expectedSha256) {
    problems.push(harnessChanged(BUNDLE_DEST_PATH));
  }

  const manifestState = inspectRepoFile(resolvedRoot, realRoot, MANIFEST_PATH);
  if (manifestState.kind === 'missing') {
    problems.push(harnessMissing(MANIFEST_PATH));
  } else if (manifestState.kind === 'invalid') {
    problems.push(harnessChanged(MANIFEST_PATH));
  } else {
    const parsed = parseJson(readFileSync(manifestState.fullPath, 'utf8'));
    if (!parsed.ok) {
      problems.push(harnessChanged(MANIFEST_PATH, parsed.line));
    } else if (parsed.node.kind !== 'object') {
      problems.push(harnessChanged(MANIFEST_PATH, parsed.node.line));
    } else {
      const entries = new Map<string, JsonEntry>();
      for (const entry of parsed.node.entries) {
        if (!MANIFEST_ALLOWED_KEYS.has(entry.key) || entries.has(entry.key)) {
          problems.push(harnessChanged(MANIFEST_PATH, entry.keyLine));
        } else {
          entries.set(entry.key, entry);
        }
      }
      const expectedFields: readonly (readonly [string, string])[] = [
        ['version', buildInfo.version],
        ['sourceCommit', buildInfo.sourceCommit],
        ['dhSha256', expectedSha256],
      ];
      for (const [field, expectedValue] of expectedFields) {
        const entry = entries.get(field);
        if (entry?.node.value !== expectedValue) {
          problems.push(manifestFieldChanged(field, entry?.keyLine ?? 1));
        }
      }
      const stackEntry = entries.get('stack');
      const stackValue = stackEntry?.node.value;
      if (stackValue !== 'none' && stackValue !== 'ts-pnpm') {
        problems.push(manifestStackInvalid(stackEntry?.keyLine ?? 1));
      }
    }
  }

  return problems;
}

function resolveAgentsLinkPath(target: string): string | undefined {
  if (URL_SCHEME_PATTERN.test(target)) return undefined;
  const hash = target.indexOf('#');
  const beforeHash = hash === -1 ? target : target.slice(0, hash);
  const query = beforeHash.indexOf('?');
  const rawPath = query === -1 ? beforeHash : beforeHash.slice(0, query);
  if (rawPath === '') return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    decoded = rawPath;
  }
  return resolveLink(AGENTS_PATH, decoded);
}

function checkAgentsMd(resolvedRoot: string, realRoot: string): readonly Problem[] {
  const state = inspectRepoFile(resolvedRoot, realRoot, AGENTS_PATH);
  if (state.kind !== 'file') {
    return [adapterMissing(AGENTS_PATH, '파일')];
  }
  const problems: Problem[] = [];
  const bytes = readFileSync(state.fullPath);
  if (bytes.byteLength > AGENTS_MAX_BYTES) {
    problems.push({
      file: AGENTS_PATH,
      line: 1,
      rule: 'doctor-agents-size',
      message: `AGENTS.md 가 ${String(bytes.byteLength)} 바이트다. 허용 한도 32768 바이트를 넘는다`,
    });
  }
  const mdLines = readMarkdown(bytes.toString('utf8'));
  const sections = new Set<string>();
  for (const line of outsideFences(mdLines)) {
    const heading = sectionHeadingOf(line.text);
    if (heading !== undefined) sections.add(heading);
  }
  for (const requiredSection of AGENTS_REQUIRED_SECTIONS) {
    if (!sections.has(requiredSection)) {
      problems.push(adapterMissing(AGENTS_PATH, `## ${requiredSection}`));
    }
  }
  const foundLinks = new Set<string>();
  for (const link of linksOf(mdLines)) {
    const resolved = resolveAgentsLinkPath(link.target);
    if (resolved !== undefined) foundLinks.add(resolved);
  }
  for (const requiredLink of AGENTS_REQUIRED_MAP_LINKS) {
    if (!foundLinks.has(requiredLink)) {
      problems.push(adapterMissing(AGENTS_PATH, requiredLink));
    }
  }
  return problems;
}

function columnWidth(text: string): number {
  let count = 0;
  for (const char of text) {
    if (char === '\t') count += 4 - (count % 4);
    else count += 1;
  }
  return count;
}

function leadingIndent(line: string): number {
  let count = 0;
  for (const char of line) {
    if (char === ' ') count += 1;
    else if (char === '\t') count += 4 - (count % 4);
    else break;
  }
  return count;
}

function stripPlainYamlComment(value: string): string {
  for (let i = 0; i < value.length; i += 1) {
    if (
      value.charAt(i) === '#' &&
      (i === 0 || value.charAt(i - 1) === ' ' || value.charAt(i - 1) === '\t')
    ) {
      return value.slice(0, i).trimEnd();
    }
  }
  return value.trimEnd();
}

function parseSingleLineYamlScalar(rawValue: string): string {
  const trimmed = rawValue.trimStart();
  if (trimmed.startsWith("'")) {
    let out = '';
    for (let i = 1; i < trimmed.length; i += 1) {
      const char = trimmed.charAt(i);
      if (char === "'") {
        if (trimmed.charAt(i + 1) === "'") {
          out += "'";
          i += 1;
        } else {
          return out;
        }
      } else {
        out += char;
      }
    }
    return out;
  }
  if (trimmed.startsWith('"')) {
    let out = '';
    for (let i = 1; i < trimmed.length; i += 1) {
      const char = trimmed.charAt(i);
      if (char === '\\') {
        const next = trimmed.charAt(i + 1);
        if (next === 'n') out += '\n';
        else if (next === 't') out += '\t';
        else if (next === 'r') out += '\r';
        else out += next;
        i += 1;
      } else if (char === '"') {
        return out;
      } else {
        out += char;
      }
    }
    return out;
  }
  return stripPlainYamlComment(trimmed);
}

function yamlBlocksAtIndent(
  lines: readonly string[],
  keyIndent: number,
): ReadonlyMap<string, readonly string[]> {
  const blocks = new Map<string, string[]>();
  let currentKey: string | undefined;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '') {
      if (currentKey !== undefined) blocks.get(currentKey)?.push(line);
      continue;
    }
    if (trimmed.startsWith('#')) continue;
    const indent = leadingIndent(line);
    if (indent === keyIndent) {
      const match = /^[ \t]*([A-Za-z0-9_-]+)[ \t]*:(.*)$/.exec(line);
      const key = match?.[1];
      if (key !== undefined) {
        currentKey = key;
        const existing = blocks.get(key) ?? [];
        const rest = stripPlainYamlComment((match?.[2] ?? '').trimStart());
        if (rest !== '') existing.push(rest);
        blocks.set(key, existing);
      } else {
        currentKey = undefined;
      }
    } else if (indent > keyIndent && currentKey !== undefined) {
      blocks.get(currentKey)?.push(line);
    } else {
      currentKey = undefined;
    }
  }
  return blocks;
}

function yamlChildBlocks(lines: readonly string[]): ReadonlyMap<string, readonly string[]> {
  let minIndent: number | undefined;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const indent = leadingIndent(line);
    if (minIndent === undefined || indent < minIndent) minIndent = indent;
  }
  if (minIndent === undefined) return new Map();
  return yamlBlocksAtIndent(lines, minIndent);
}

function extractYamlRunScripts(lines: readonly string[]): readonly string[] {
  const scripts: string[] = [];
  const ancestors: { indent: number; key: string }[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined) continue;
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;

    const lineIndent = leadingIndent(line);
    while (ancestors.length > 0 && (ancestors[ancestors.length - 1]?.indent ?? -1) >= lineIndent) {
      ancestors.pop();
    }

    const match = /^([ \t]*(?:-[ \t]+)?)[ \t]*([A-Za-z0-9_-]+)[ \t]*:(.*)$/.exec(line);
    const prefix = match?.[1];
    const key = match?.[2];
    const rawRest = match?.[3];
    if (prefix === undefined || key === undefined || rawRest === undefined) continue;

    const keyCol = columnWidth(prefix);
    while (ancestors.length > 0 && (ancestors[ancestors.length - 1]?.indent ?? -1) >= keyCol) {
      ancestors.pop();
    }

    const inNonExecSection = ancestors.some((item) => NON_EXEC_YAML_SECTIONS.has(item.key));
    const header = stripPlainYamlComment(rawRest.trimStart());
    const blockMatch = /^([|>])(?:[+-]?\d*|\d*[+-]?)$/.exec(header);

    if (blockMatch !== null) {
      const style = blockMatch[1];
      const blockLines: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j];
        if (nextLine === undefined) break;
        if (nextLine.trim() !== '' && leadingIndent(nextLine) <= keyCol) break;
        blockLines.push(nextLine);
        j += 1;
      }
      i = j - 1;

      if (key === 'run' && !inNonExecSection) {
        let minContentIndent: number | undefined;
        for (const contentLine of blockLines) {
          if (contentLine.trim() === '') continue;
          const indent = leadingIndent(contentLine);
          if (minContentIndent === undefined || indent < minContentIndent) {
            minContentIndent = indent;
          }
        }
        const stripped = blockLines.map((contentLine) =>
          contentLine.trim() === '' ? '' : contentLine.slice(minContentIndent ?? 0),
        );
        if (style === '>') {
          const paragraphs: string[] = [];
          let currentParagraph: string[] = [];
          for (const entry of stripped) {
            if (entry === '') {
              if (currentParagraph.length > 0) {
                paragraphs.push(currentParagraph.join(' '));
                currentParagraph = [];
              }
            } else {
              currentParagraph.push(entry);
            }
          }
          if (currentParagraph.length > 0) paragraphs.push(currentParagraph.join(' '));
          scripts.push(paragraphs.join('\n'));
        } else {
          scripts.push(stripped.join('\n'));
        }
      }
      continue;
    }

    if (key === 'run' && !inNonExecSection) {
      const scalar = parseSingleLineYamlScalar(rawRest);
      if (scalar !== '') scripts.push(scalar);
    } else if (header === '') {
      ancestors.push({ indent: keyCol, key });
    }
  }

  return scripts;
}

function tokenizeShell(script: string): readonly ShellToken[] {
  const tokens: ShellToken[] = [];
  let i = 0;
  let skipNextRedirTarget = false;

  const isOpStart = (ch: string): boolean =>
    ch === '&' ||
    ch === '|' ||
    ch === ';' ||
    ch === '(' ||
    ch === ')' ||
    ch === '\n' ||
    ch === '\r';

  while (i < script.length) {
    const ch = script.charAt(i);
    if (ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }
    if (ch === '\\' && (script.charAt(i + 1) === '\n' || script.charAt(i + 1) === '\r')) {
      i += script.charAt(i + 1) === '\r' && script.charAt(i + 2) === '\n' ? 3 : 2;
      continue;
    }
    if (ch === '#') {
      while (i < script.length && script.charAt(i) !== '\n') i += 1;
      continue;
    }
    if (ch === '\r') {
      i += 1;
      if (script.charAt(i) === '\n') i += 1;
      tokens.push({ kind: 'op', value: '\n' });
      skipNextRedirTarget = false;
      continue;
    }
    if (ch === '\n') {
      i += 1;
      tokens.push({ kind: 'op', value: '\n' });
      skipNextRedirTarget = false;
      continue;
    }
    if (ch === '&' && script.charAt(i + 1) === '&') {
      tokens.push({ kind: 'op', value: '&&' });
      i += 2;
      skipNextRedirTarget = false;
      continue;
    }
    if (ch === '|' && script.charAt(i + 1) === '|') {
      tokens.push({ kind: 'op', value: '||' });
      i += 2;
      skipNextRedirTarget = false;
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '&' || ch === '(' || ch === ')') {
      tokens.push({ kind: 'op', value: ch });
      i += 1;
      skipNextRedirTarget = false;
      continue;
    }

    // Handle redirections such as `2>&1`, `>/dev/null`, `>> file`, `< input`.
    const redirMatch = /^(?:\d+)?(?:>>|>&|<>|<&|>|<)/.exec(script.slice(i));
    if (redirMatch !== null) {
      i += redirMatch[0].length;
      const next = script.charAt(i);
      if (next !== '' && next !== ' ' && next !== '\t' && !isOpStart(next)) {
        // Consume inline redirection target attached without space (e.g. `2>&1`, `>/dev/null`).
        while (
          i < script.length &&
          script.charAt(i) !== ' ' &&
          script.charAt(i) !== '\t' &&
          !isOpStart(script.charAt(i))
        ) {
          i += 1;
        }
      } else {
        skipNextRedirTarget = true;
      }
      continue;
    }

    let word = '';
    while (i < script.length) {
      const cur = script.charAt(i);
      if (cur === ' ' || cur === '\t' || isOpStart(cur) || cur === '>' || cur === '<') break;
      if (cur === "'") {
        i += 1;
        while (i < script.length && script.charAt(i) !== "'") {
          word += script.charAt(i);
          i += 1;
        }
        if (i < script.length) i += 1;
        continue;
      }
      if (cur === '"') {
        i += 1;
        while (i < script.length && script.charAt(i) !== '"') {
          if (script.charAt(i) === '\\') {
            const next = script.charAt(i + 1);
            if (next === '\n' || next === '\r') {
              i += next === '\r' && script.charAt(i + 2) === '\n' ? 3 : 2;
              continue;
            }
            if (next === '"' || next === '\\' || next === '$' || next === '`') {
              word += next;
              i += 2;
              continue;
            }
          }
          word += script.charAt(i);
          i += 1;
        }
        if (i < script.length) i += 1;
        continue;
      }
      if (cur === '\\') {
        const next = script.charAt(i + 1);
        if (next === '\n' || next === '\r') {
          i += next === '\r' && script.charAt(i + 2) === '\n' ? 3 : 2;
          continue;
        }
        if (i + 1 < script.length) {
          word += next;
          i += 2;
          continue;
        }
      }
      word += cur;
      i += 1;
    }

    if (skipNextRedirTarget) {
      skipNextRedirTarget = false;
    } else {
      tokens.push({ kind: 'word', value: word });
    }
  }

  return tokens;
}

function parseShellCommands(script: string): readonly ShellCommand[] {
  const tokens = tokenizeShell(script);
  const suppressedByGroup = new Array<boolean>(tokens.length).fill(false);

  // Mark tokens inside `(...)` groups whose exit status is negated, conditional, piped, or backgrounded.
  const openStack: number[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token?.kind === 'op' && token.value === '(') {
      openStack.push(i);
    } else if (token?.kind === 'op' && token.value === ')') {
      const openIndex = openStack.pop();
      if (openIndex === undefined) continue;
      const before = tokens[openIndex - 1];
      const after = tokens[i + 1];
      const badBefore =
        (before?.kind === 'op' && (before.value === '||' || before.value === '|')) ||
        (before?.kind === 'word' &&
          (before.value === '!' ||
            before.value === 'if' ||
            before.value === 'while' ||
            before.value === 'until'));
      const badAfter =
        after?.kind === 'op' &&
        (after.value === '||' || after.value === '|' || after.value === '&');
      if (badBefore || badAfter) {
        for (let k = openIndex; k <= i; k += 1) {
          suppressedByGroup[k] = true;
        }
      }
    }
  }

  const commands: ShellCommand[] = [];
  let words: string[] = [];
  let prevOp: ShellOp | undefined;
  let suppressed = false;

  const flush = (nextOp: ShellOp | undefined): void => {
    if (words.length > 0) {
      commands.push({ words, prevOp, nextOp, suppressed });
      words = [];
    }
    prevOp = nextOp;
    suppressed = false;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === undefined) continue;
    if (token.kind === 'op') {
      flush(token.value);
    } else {
      if (suppressedByGroup[i] === true) suppressed = true;
      words.push(token.value);
    }
  }
  flush(undefined);

  return commands;
}

function unwrapCommandPrefix(words: readonly string[]): readonly string[] {
  let i = 0;
  while (i < words.length) {
    const word = words[i];
    if (word === undefined) break;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
      i += 1;
      continue;
    }
    if (word === 'exec' || word === 'command') {
      i += 1;
      if (words[i] === '--') i += 1;
      continue;
    }
    if (word === 'env') {
      i += 1;
      while (i < words.length) {
        const arg = words[i];
        if (arg === undefined) break;
        if (arg === '--') {
          i += 1;
          break;
        }
        if (arg === '-u' || arg === '--unset') {
          i += 2;
          continue;
        }
        if (arg.startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)) {
          i += 1;
          continue;
        }
        break;
      }
      continue;
    }
    break;
  }
  return words.slice(i);
}

function extractCheckArgLists(lines: readonly string[]): readonly (readonly string[])[] {
  const results: (readonly string[])[] = [];
  for (const script of extractYamlRunScripts(lines)) {
    for (const command of parseShellCommands(script)) {
      if (
        command.suppressed ||
        command.prevOp === '||' ||
        command.prevOp === '|' ||
        command.nextOp === '||' ||
        command.nextOp === '|' ||
        command.nextOp === '&'
      ) {
        continue;
      }
      const unwrapped = unwrapCommandPrefix(command.words);
      if (
        unwrapped[0] === 'node' &&
        unwrapped[1] === 'tooling/doc-harness/dh.mjs' &&
        unwrapped[2] === 'check'
      ) {
        results.push(unwrapped.slice(3));
      }
    }
  }
  return results;
}

function isExactFastArgs(tokens: readonly string[]): boolean {
  return tokens.length === 1 && tokens[0] === '--fast';
}

function isExactFullArgs(tokens: readonly string[]): boolean {
  return tokens.length === 0;
}

function isExactGateArgs(tokens: readonly string[]): boolean {
  if (tokens.length !== 3) return false;
  return (
    (tokens[0] === '--fast' && tokens[1] === '--gate' && tokens[2] === 'merge') ||
    (tokens[0] === '--gate' && tokens[1] === 'merge' && tokens[2] === '--fast')
  );
}

function checkLefthookYml(resolvedRoot: string, realRoot: string): readonly Problem[] {
  const state = inspectRepoFile(resolvedRoot, realRoot, LEFTHOOK_PATH);
  if (state.kind !== 'file') {
    return [adapterMissing(LEFTHOOK_PATH, '파일')];
  }
  const rawLines = splitLines(readFileSync(state.fullPath, 'utf8')).map((line) => line.text);
  const blocks = yamlBlocksAtIndent(rawLines, 0);
  const problems: Problem[] = [];

  const preCommitCalls = extractCheckArgLists(blocks.get('pre-commit') ?? []);
  if (!preCommitCalls.some(isExactFastArgs)) {
    problems.push(
      adapterMissing(LEFTHOOK_PATH, 'pre-commit (node tooling/doc-harness/dh.mjs check --fast)'),
    );
  }

  const prePushCalls = extractCheckArgLists(blocks.get('pre-push') ?? []);
  if (!prePushCalls.some(isExactFullArgs)) {
    problems.push(
      adapterMissing(LEFTHOOK_PATH, 'pre-push (node tooling/doc-harness/dh.mjs check)'),
    );
  }

  return problems;
}

function checkCiWorkflow(resolvedRoot: string, realRoot: string): readonly Problem[] {
  const state = inspectRepoFile(resolvedRoot, realRoot, CI_WORKFLOW_PATH);
  if (state.kind !== 'file') {
    return [adapterMissing(CI_WORKFLOW_PATH, '파일')];
  }
  const rawLines = splitLines(readFileSync(state.fullPath, 'utf8')).map((line) => line.text);
  const topBlocks = yamlBlocksAtIndent(rawLines, 0);
  const jobBlocks = yamlChildBlocks(topBlocks.get('jobs') ?? []);
  const problems: Problem[] = [];

  const checkJobCalls = extractCheckArgLists(jobBlocks.get('check') ?? []);
  if (!checkJobCalls.some(isExactFullArgs)) {
    problems.push(
      adapterMissing(CI_WORKFLOW_PATH, 'jobs.check (node tooling/doc-harness/dh.mjs check)'),
    );
  }

  const gateJobCalls = extractCheckArgLists(jobBlocks.get('gate') ?? []);
  if (!gateJobCalls.some(isExactGateArgs)) {
    problems.push(
      adapterMissing(
        CI_WORKFLOW_PATH,
        'jobs.gate (node tooling/doc-harness/dh.mjs check --fast --gate merge)',
      ),
    );
  }

  return problems;
}

function checkConfigJson(resolvedRoot: string, realRoot: string): readonly Problem[] {
  const state = inspectRepoFile(resolvedRoot, realRoot, CONFIG_PATH);
  if (state.kind !== 'file') {
    return [adapterMissing(CONFIG_PATH, '파일')];
  }
  const content = readFileSync(state.fullPath, 'utf8');
  const loaded = loadConfig(memoryView({ [CONFIG_PATH]: content }));
  if (loaded.config === null || loaded.problems.length > 0) {
    return [adapterMissing(CONFIG_PATH, '유효한 설정 형식')];
  }
  return [];
}

function claudeSkillLinkProblem(skillName: string): Problem {
  const path = claudeSkillLinkPath(skillName);
  return {
    file: path,
    line: 1,
    rule: 'doctor-claude-skill-link',
    message: `${path} 가 .agents/skills/${skillName} 으로 가는 링크(또는 내장본과 같은 복사본)가 아니다. dh doctor --fix 로 다시 만든다`,
  };
}

function checkClaudeSkillLinks(
  resolvedRoot: string,
  realRoot: string,
  platform: NodeJS.Platform = process.platform,
  readdirSkills: (dirPath: string) => readonly string[] | null = readdirSafe,
): readonly Problem[] {
  const skillNames = claudeSkillNames();
  const skillsDir = inspectRepoDir(resolvedRoot, realRoot, CLAUDE_SKILLS_DIR);
  const skillDirEntries = skillsDir === null ? null : readdirSkills(skillsDir);
  if (skillsDir === null || skillDirEntries === null) {
    return skillNames.map(claudeSkillLinkProblem);
  }

  const problems: Problem[] = [];
  for (const skillName of skillNames) {
    const nameLower = skillName.toLowerCase();
    const hasCaseVariant = skillDirEntries.some(
      (entry) => entry !== skillName && entry.toLowerCase() === nameLower,
    );
    if (!skillDirEntries.includes(skillName) || hasCaseVariant) {
      problems.push(claudeSkillLinkProblem(skillName));
      continue;
    }
    const leafPath = join(skillsDir, skillName);
    const stat = lstatSafe(leafPath);
    const valid =
      stat !== null &&
      (stat.isSymbolicLink()
        ? isValidSkillSymlink(leafPath, skillName, platform)
        : stat.isDirectory() && isValidSkillCopyDir(leafPath, realRoot, skillName));
    if (!valid) {
      problems.push(claudeSkillLinkProblem(skillName));
    }
  }
  return problems;
}

function checkAgentAdapters(
  resolvedRoot: string,
  realRoot: string,
  platform: NodeJS.Platform = process.platform,
  readdirSkills: (dirPath: string) => readonly string[] | null = readdirSafe,
): readonly Problem[] {
  const problems: Problem[] = [];
  const adapterChecks: readonly (readonly [string, (content: string) => readonly Problem[]])[] = [
    [CLAUDE_MD_PATH, checkClaudeMdContent],
    [CLAUDE_SETTINGS_PATH, checkClaudeSettingsContent],
    [CODEX_HOOKS_PATH, checkCodexHooksContent],
    [GEMINI_SETTINGS_PATH, checkGeminiSettingsContent],
  ];
  for (const [relPath, checkContent] of adapterChecks) {
    const state = inspectRepoFile(resolvedRoot, realRoot, relPath);
    if (state.kind !== 'file') {
      problems.push(adapterMissing(relPath, '파일'));
    } else {
      problems.push(...checkContent(readFileSync(state.fullPath, 'utf8')));
    }
  }
  problems.push(...checkClaudeSkillLinks(resolvedRoot, realRoot, platform, readdirSkills));
  return problems;
}

function defaultHasLefthook(env: Env): boolean {
  try {
    execFileSync('lefthook', ['version'], {
      env: cleanEnv(env),
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    return true;
  } catch {
    return false;
  }
}

function commandBasename(word: string): string {
  const slash = Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\'));
  return slash === -1 ? word : word.slice(slash + 1);
}

function isLefthookBinaryName(word: string): boolean {
  const base = commandBasename(word);
  return base === 'lefthook' || base === 'lefthook.exe';
}

function isLefthookCommand(words: readonly string[]): boolean {
  let start = 0;
  while (
    start < words.length &&
    (words[start] === 'then' ||
      words[start] === 'do' ||
      words[start] === 'else' ||
      words[start] === 'elif' ||
      words[start] === '{')
  ) {
    start += 1;
  }
  const unwrapped = unwrapCommandPrefix(words.slice(start));
  const head = unwrapped[0];
  if (head === undefined) return false;
  if (isLefthookBinaryName(head) || commandBasename(head) === 'call_lefthook') return true;
  if (!PACKAGE_RUNNERS.has(commandBasename(head))) return false;
  for (let i = 1; i < unwrapped.length; i += 1) {
    const token = unwrapped[i];
    if (token === undefined) break;
    if (token === '--' || token.startsWith('-') || PACKAGE_RUNNER_SUBCOMMANDS.has(token)) {
      continue;
    }
    return isLefthookBinaryName(token);
  }
  return false;
}

function hookCallsLefthook(hookPath: string): boolean {
  const stat = lstatSafe(hookPath);
  if (stat === null || stat.isSymbolicLink() || !stat.isFile()) return false;
  if (process.platform !== 'win32' && (stat.mode & 0o111) === 0) return false;
  const content = readFileSync(hookPath, 'utf8');
  for (const command of parseShellCommands(content)) {
    // Skip function declarations such as `call_lefthook() { ... }`.
    if (command.nextOp === '(' && command.words.length === 1) continue;
    if (isLefthookCommand(command.words)) return true;
  }
  return false;
}

function checkGitHooks(
  resolvedRoot: string,
  env: Env,
  hasLefthook: () => boolean,
): readonly Problem[] {
  const warning: Problem = {
    file: '.',
    line: 1,
    rule: 'doctor-git-hooks',
    message: GIT_HOOKS_MESSAGE,
  };
  if (!hasLefthook()) return [warning];
  let rawHooksDir: string;
  try {
    rawHooksDir = runGit(resolvedRoot, ['rev-parse', '--git-path', 'hooks'], env).replace(
      /\r?\n$/,
      '',
    );
  } catch {
    return [warning];
  }
  if (rawHooksDir === '') return [warning];
  const hooksDir = resolve(resolvedRoot, rawHooksDir);
  if (
    !hookCallsLefthook(join(hooksDir, 'pre-commit')) ||
    !hookCallsLefthook(join(hooksDir, 'pre-push'))
  ) {
    return [warning];
  }
  return [];
}

export function checkGitHooksWarning(
  root: string,
  env: Env,
  hasLefthook: () => boolean = () => defaultHasLefthook(env),
): readonly Problem[] {
  return checkGitHooks(resolve(root), env, hasLefthook);
}

function readPreservedStack(resolvedRoot: string, realRoot: string): StackName {
  const state = inspectRepoFile(resolvedRoot, realRoot, MANIFEST_PATH);
  if (state.kind !== 'file') return 'none';
  const parsed = parseJson(readFileSync(state.fullPath, 'utf8'));
  if (!parsed.ok || parsed.node.kind !== 'object') return 'none';
  return parsed.node.value.stack === 'ts-pnpm' ? 'ts-pnpm' : 'none';
}

export function runDoctor(options: DoctorOptions): DoctorResult {
  const resolvedRoot = resolve(options.root);
  const realRoot = realpathNative(resolvedRoot);
  const nodeVersion = options.nodeVersion ?? process.version;
  const buildInfo = options.buildInfo ?? { version, sourceCommit };
  const hasLefthook = options.hasLefthook ?? (() => defaultHasLefthook(options.env));
  const platform = options.platform ?? process.platform;
  const readdirSkills = options.readdirSkills ?? readdirSafe;
  const realpathFn = options.realpath ?? realpathNative;
  const bundleBytes = readFileSync(options.bundlePath);
  const expectedSha256 = sha256Hex(bundleBytes);

  if (options.fix === true) {
    const stack = readPreservedStack(resolvedRoot, realRoot);
    const plan = planHarnessSync({
      resolvedRoot,
      realRoot,
      bundlePath: options.bundlePath,
      bundleBytes,
      expectedSha256,
      buildInfo,
      stack,
      platform,
      realpathFn,
      readdirSkills,
    });
    applyHarnessSync(plan, {
      ...(options.symlink === undefined ? {} : { symlinkFn: options.symlink }),
      ...(options.rename === undefined ? {} : { renameFn: options.rename }),
    });
  }

  const problems: Problem[] = [
    ...checkNodeVersion(nodeVersion),
    ...checkHarnessOwnedFiles(resolvedRoot, realRoot, expectedSha256, buildInfo),
    ...checkAgentsMd(resolvedRoot, realRoot),
    ...checkLefthookYml(resolvedRoot, realRoot),
    ...checkCiWorkflow(resolvedRoot, realRoot),
    ...checkConfigJson(resolvedRoot, realRoot),
    ...checkAgentAdapters(resolvedRoot, realRoot, platform, readdirSkills),
    ...checkGitHooks(resolvedRoot, options.env, hasLefthook),
  ];

  const hasError = problems.some((problem) => problem.rule !== 'doctor-git-hooks');
  const hasWarning = problems.some((problem) => problem.rule === 'doctor-git-hooks');
  return { problems, hasError, hasWarning };
}

function executeDoctor(args: readonly string[], io: Io): ExitCodeValue {
  let fix = false;
  let strict = false;
  for (const arg of args) {
    if (arg === '--fix' && !fix) {
      fix = true;
    } else if (arg === '--strict' && !strict) {
      strict = true;
    } else {
      return usageError(io, USAGE);
    }
  }
  const root = gitTopLevel(io.cwd, io.env);
  const result = runDoctor({
    root,
    env: io.env,
    bundlePath: io.bundlePath,
    fix,
  });
  const text = formatProblems(result.problems);
  if (text !== '') {
    io.stderr(text);
  }
  return result.hasError || (strict && result.hasWarning) ? ExitCode.violation : ExitCode.ok;
}

export const doctorCommand: CommandHandler = (args, io) => Promise.resolve(executeDoctor(args, io));
