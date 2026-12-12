import { parseJson, type JsonNode } from '../checks/json.ts';
import type { Problem } from '../output.ts';

export type AgentName = 'claude' | 'codex' | 'gemini';
export type HookSubcommand = 'guard' | 'after-edit' | 'stop';

export interface GuardHookResponse {
  readonly exitCode: 0 | 2;
  readonly stdout: string;
  readonly stderr: string;
}

export interface HookRequirement {
  readonly event: string;
  readonly command: string;
  readonly requiredTools?: readonly string[];
  readonly dialect?: AgentName;
}

export interface HookCheckOptions {
  readonly disabledNames?: ReadonlySet<string>;
}

export const HOOK_TIMEOUT_SECONDS = {
  guard: 10,
  'after-edit': 30,
  stop: 120,
} as const;

export const HOOK_TIMEOUT_MS = {
  guard: 10_000,
  'after-edit': 30_000,
  stop: 120_000,
} as const;

export const HOOK_DENY_GUIDANCE =
  '사람이 직접 고치거나, `DH_ALLOW_PROTECTED=1` 로 세션을 시작해 달라고 요청하라';

export function isAgentName(value: string): value is AgentName {
  return value === 'claude' || value === 'codex' || value === 'gemini';
}

export function isHookSubcommand(value: string): value is HookSubcommand {
  return value === 'guard' || value === 'after-edit' || value === 'stop';
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function adapterMissingProblem(file: string, item: string): Problem {
  return {
    file,
    line: 1,
    rule: 'doctor-adapter-missing',
    message: `${file} 에 필수 항목 ${item} 이 없다`,
  };
}

export function dedupeStrings(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    if (item === '' || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

export function extractToolInputFilePaths(toolInput: unknown, keys: readonly string[]): string[] {
  if (!isRecord(toolInput)) return [];
  const raw: string[] = [];
  for (const key of keys) {
    const value = toolInput[key];
    if (typeof value === 'string' && value.trim() !== '') {
      raw.push(value);
    }
  }
  return dedupeStrings(raw);
}

export function formatGuardDenyResponse(protectedRelPaths: readonly string[]): {
  readonly exitCode: 2;
  readonly stdout: string;
  readonly stderr: string;
} {
  return {
    exitCode: 2,
    stdout: '',
    stderr: `보호 경로(${protectedRelPaths.join(', ')})는 에이전트가 직접 수정할 수 없다. ${HOOK_DENY_GUIDANCE}.\n`,
  };
}

const RUST_ASCII_PUNCT_RE = /^[!-/:-@[-`{-~]$/;
const RUST_COMMON_ESCAPES = new Set(['t', 'n', 'r', 'v', 'f', 'd', 'D', 's', 'S', 'w', 'W']);
const RUST_SHORTHAND_ESCAPES = new Set(['d', 'D', 's', 'S', 'w', 'W']);
const RUST_OUTSIDE_ASSERTIONS = new Set(['b', 'B', 'A', 'z']);
const HEX2_RE = /^[0-9a-fA-F]{2}/;
const HEX4_RE = /^[0-9a-fA-F]{4}/;
const RUST_QUANTIFIER_RE = /^\{(\d+)(?:,(\d*))?\}/;
const RUST_MAX_REPEAT = 0xffffffff;

function isRustRegexCompatible(pattern: string): boolean {
  let inCharClass = false;
  let charClassStart = -1;
  let prevWasShorthand = false;
  let expectRangeEnd = false;

  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern.charAt(i);
    if (ch === '\\') {
      const next = pattern.charAt(i + 1);
      if (next === '') {
        return false;
      }
      if (next === 'x') {
        if (!HEX2_RE.test(pattern.slice(i + 2))) {
          return false;
        }
        i += 3;
      } else if (next === 'u') {
        const hex = HEX4_RE.exec(pattern.slice(i + 2))?.[0];
        if (hex === undefined) {
          return false;
        }
        const cp = Number.parseInt(hex, 16);
        if (cp >= 0xd800 && cp <= 0xdfff) {
          return false;
        }
        i += 5;
      } else if (RUST_COMMON_ESCAPES.has(next)) {
        const isShorthand = RUST_SHORTHAND_ESCAPES.has(next);
        if (inCharClass && expectRangeEnd && isShorthand) {
          return false;
        }
        if (inCharClass) {
          prevWasShorthand = isShorthand;
          expectRangeEnd = false;
        }
        i += 1;
        continue;
      } else if (!inCharClass && RUST_OUTSIDE_ASSERTIONS.has(next)) {
        i += 1;
        continue;
      } else if (RUST_ASCII_PUNCT_RE.test(next)) {
        i += 1;
      } else {
        return false;
      }
      if (inCharClass) {
        prevWasShorthand = false;
        expectRangeEnd = false;
      }
      continue;
    }

    if (inCharClass) {
      if (ch === '[') {
        return false;
      }
      if (ch === ']') {
        if (i === charClassStart) {
          return false;
        }
        inCharClass = false;
        prevWasShorthand = false;
        expectRangeEnd = false;
        continue;
      }
      if (ch === '-' && i > charClassStart && pattern.charAt(i + 1) !== ']') {
        if (prevWasShorthand) {
          return false;
        }
        expectRangeEnd = true;
      } else {
        prevWasShorthand = false;
        expectRangeEnd = false;
      }
      continue;
    }

    if (ch === '[') {
      inCharClass = true;
      charClassStart = pattern.charAt(i + 1) === '^' ? i + 2 : i + 1;
      prevWasShorthand = false;
      expectRangeEnd = false;
      continue;
    }

    if (ch === '{') {
      const match = RUST_QUANTIFIER_RE.exec(pattern.slice(i));
      if (match === null) {
        return false;
      }
      const min = Number(match[1]);
      if (min > RUST_MAX_REPEAT) {
        return false;
      }
      if (match[2] !== undefined && match[2] !== '') {
        const max = Number(match[2]);
        if (max > RUST_MAX_REPEAT || min > max) {
          return false;
        }
      }
      i += match[0].length - 1;
      continue;
    }

    if (ch === '(' && pattern.charAt(i + 1) === '?') {
      const rest = pattern.slice(i + 2);
      if (
        rest.startsWith('=') ||
        rest.startsWith('!') ||
        rest.startsWith('<=') ||
        rest.startsWith('<!')
      ) {
        return false;
      }
    }
  }
  return !inCharClass;
}

function compileToolMatcher(
  matcher: unknown,
  dialect: AgentName,
): ((tool: string) => boolean) | null {
  if (matcher === undefined) return () => true;
  if (typeof matcher !== 'string') return null;
  if (matcher === '') return () => true;
  if (matcher === '*') {
    return dialect === 'codex' ? null : () => true;
  }
  const source =
    dialect === 'gemini' && matcher.length >= 2 && matcher.startsWith('/') && matcher.endsWith('/')
      ? matcher.slice(1, -1)
      : matcher;
  if (dialect === 'codex' && !isRustRegexCompatible(source)) {
    return null;
  }
  let pattern: RegExp;
  try {
    new RegExp(source);
    pattern = new RegExp(`^(?:${source})$`);
  } catch {
    return null;
  }
  return (tool) => pattern.test(tool);
}

function isUnrestrictedEventMatcher(matcher: unknown, dialect: AgentName): boolean {
  if (matcher === undefined || matcher === '' || matcher === '.*') return true;
  if (dialect !== 'codex' && matcher === '*') return true;
  if (dialect === 'gemini' && matcher === '/.*/') return true;
  return false;
}

export function matcherCoversTools(
  matcher: unknown,
  requiredTools: readonly string[],
  dialect: AgentName = 'claude',
): boolean {
  const matches = compileToolMatcher(matcher, dialect);
  return matches !== null && requiredTools.every(matches);
}

function isValidTimeout(timeout: unknown): boolean {
  return (
    timeout === undefined ||
    (typeof timeout === 'number' && Number.isInteger(timeout) && timeout > 0)
  );
}

function hasCommandHookEntry(
  hooksValue: unknown,
  command: string,
  disabledNames?: ReadonlySet<string>,
): boolean {
  if (!Array.isArray(hooksValue)) return false;
  return hooksValue.some((entry) => {
    if (!isRecord(entry)) return false;
    if (entry.type !== 'command' || entry.command !== command) return false;
    if (!isValidTimeout(entry.timeout)) return false;
    if (entry.async === true) return false;
    if (disabledNames !== undefined) {
      if (disabledNames.has(command)) return false;
      if (typeof entry.name === 'string' && disabledNames.has(entry.name)) return false;
    }
    return true;
  });
}

export function hasRequiredHook(
  hooksObj: unknown,
  requirement: HookRequirement,
  options?: HookCheckOptions,
): boolean {
  if (!isRecord(hooksObj)) return false;
  const eventGroups = hooksObj[requirement.event];
  if (!Array.isArray(eventGroups)) return false;
  const dialect = requirement.dialect ?? 'claude';
  const validGroups = eventGroups.filter(
    (group): group is Record<string, unknown> =>
      isRecord(group) &&
      hasCommandHookEntry(group.hooks, requirement.command, options?.disabledNames),
  );
  if (validGroups.length === 0) return false;
  if (requirement.requiredTools === undefined || requirement.requiredTools.length === 0) {
    return validGroups.some((group) => isUnrestrictedEventMatcher(group.matcher, dialect));
  }
  const matchers = validGroups
    .map((group) => compileToolMatcher(group.matcher, dialect))
    .filter((fn): fn is (tool: string) => boolean => fn !== null);
  return requirement.requiredTools.every((tool) => matchers.some((matches) => matches(tool)));
}

function hasDuplicateKeys(node: JsonNode): boolean {
  if (node.kind === 'object') {
    const seen = new Set<string>();
    for (const entry of node.entries) {
      if (seen.has(entry.key) || hasDuplicateKeys(entry.node)) return true;
      seen.add(entry.key);
    }
    return false;
  }
  if (node.kind === 'array') {
    return node.items.some(hasDuplicateKeys);
  }
  return false;
}

export function parseJsonObject(content: string): Record<string, unknown> | null {
  const parsed = parseJson(content);
  if (!parsed.ok || parsed.node.kind !== 'object' || hasDuplicateKeys(parsed.node)) return null;
  return parsed.node.value;
}

export function checkHooksConfig(
  file: string,
  root: Record<string, unknown>,
  requirements: readonly HookRequirement[],
  options?: HookCheckOptions,
): readonly Problem[] {
  const problems: Problem[] = [];
  for (const requirement of requirements) {
    if (!hasRequiredHook(root.hooks, requirement, options)) {
      problems.push(
        adapterMissingProblem(file, `hooks.${requirement.event} (${requirement.command})`),
      );
    }
  }
  return problems;
}

export function checkJsonAdapterContent(
  file: string,
  content: string,
  requirements: readonly HookRequirement[],
  extraCheck?: (root: Record<string, unknown>) => readonly Problem[],
  getHookOptions?: (root: Record<string, unknown>) => HookCheckOptions,
): readonly Problem[] {
  const root = parseJsonObject(content);
  if (root === null) {
    return [adapterMissingProblem(file, '유효한 JSON 객체')];
  }
  return [
    ...(extraCheck?.(root) ?? []),
    ...checkHooksConfig(file, root, requirements, getHookOptions?.(root)),
  ];
}
