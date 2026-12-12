import { proseLines, readMarkdown } from '../checks/markdown.ts';
import { keyPattern, placeholderPattern, referencePattern } from '../checks/patterns.ts';
import {
  serializeChangeJson,
  type ChangeJsonData,
  type ChangeResultData,
  type RetiresData,
} from './serialize.ts';

const FORBIDDEN_COMMON_TOKENS = ['{{', '}}', '<!--', '-->'] as const;
const FORBIDDEN_TITLE_CHARS = ['[', ']', '|', '\\', '<', '`'] as const;
const TEMPLATE_VAR_PATTERN = /\{\{([A-Z_]+)\}\}/g;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) {
      return true;
    }
  }
  return false;
}

function findMalformedReference(value: string): string | undefined {
  for (const line of proseLines(readMarkdown(`| ${value} |`))) {
    for (const match of line.text.matchAll(referencePattern)) {
      const token = match[1];
      if (token !== undefined && !keyPattern.test(token)) {
        return `policy:${token}`;
      }
    }
  }
  return undefined;
}

export function validateCommonText(label: string, value: string): string | undefined {
  if (value.trim() === '') return `${label} 값이 비어 있다`;
  if (value.trim() !== value) return `${label} 값 앞뒤에 공백을 둘 수 없다`;
  if (hasControlChar(value)) return `${label} 값에 제어 문자를 쓸 수 없다`;
  for (const token of FORBIDDEN_COMMON_TOKENS) {
    if (value.includes(token)) return `${label} 값에 "${token}" 를 쓸 수 없다`;
  }
  if (placeholderPattern.test(value)) {
    return `${label} 값에 자리표시자(TODO, TBD)를 쓸 수 없다`;
  }
  const malformed = findMalformedReference(value);
  if (malformed !== undefined) {
    return `${label} 값에 잘못된 정책 참조 "${malformed}" 를 쓸 수 없다`;
  }
  return undefined;
}

export function validateTitleOrName(label: string, value: string): string | undefined {
  const common = validateCommonText(label, value);
  if (common !== undefined) return common;
  for (const char of FORBIDDEN_TITLE_CHARS) {
    if (value.includes(char)) return `${label} 값에 "${char}" 를 쓸 수 없다`;
  }
  return undefined;
}

export function validateTableCell(label: string, value: string): string | undefined {
  const common = validateCommonText(label, value);
  if (common !== undefined) return common;
  if (value.includes('|')) return `${label} 값에 "|" 를 쓸 수 없다`;
  return undefined;
}

export function formatTableRow(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`;
}

export function renderMarkdownTemplate(
  template: string,
  vars: Readonly<Record<string, string>>,
): string {
  return template.replace(TEMPLATE_VAR_PATTERN, (match, key: string) =>
    Object.hasOwn(vars, key) ? (vars[key] ?? match) : match,
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function substituteJsonStrings(value: unknown, vars: Readonly<Record<string, string>>): unknown {
  if (typeof value === 'string') return renderMarkdownTemplate(value, vars);
  if (Array.isArray(value)) return value.map((item) => substituteJsonStrings(item, vars));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = substituteJsonStrings(item, vars);
    }
    return out;
  }
  return value;
}

function parseStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return undefined;
    out.push(item);
  }
  return out;
}

function parseRetires(value: unknown): RetiresData[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: RetiresData[] = [];
  for (const item of value) {
    if (!isPlainObject(item)) return undefined;
    const { key, supersededBy } = item;
    if (typeof key !== 'string') return undefined;
    if (supersededBy !== null && typeof supersededBy !== 'string') return undefined;
    out.push({ key, supersededBy });
  }
  return out;
}

function parseResult(value: unknown): ChangeResultData | null | undefined {
  if (value === null) return null;
  if (!isPlainObject(value)) return undefined;
  const { closedAt } = value;
  const enforced = parseStringArray(value.enforced);
  const retired = parseStringArray(value.retired);
  if (typeof closedAt !== 'string' || enforced === undefined || retired === undefined) {
    return undefined;
  }
  return { closedAt, enforced, retired };
}

function toChangeJsonData(raw: unknown): ChangeJsonData {
  if (!isPlainObject(raw)) throw new Error('invalid change.json template');
  const { id, title, createdAt } = raw;
  const retires = parseRetires(raw.retires);
  const dropped = parseStringArray(raw.dropped);
  const result = parseResult(raw.result);
  if (
    typeof id !== 'string' ||
    typeof title !== 'string' ||
    typeof createdAt !== 'string' ||
    retires === undefined ||
    dropped === undefined ||
    result === undefined
  ) {
    throw new Error('invalid change.json template');
  }
  return { id, title, createdAt, retires, dropped, result };
}

export function renderChangeJsonTemplate(
  template: string,
  vars: Readonly<Record<string, string>>,
): string {
  const parsed: unknown = JSON.parse(template);
  const substituted = substituteJsonStrings(parsed, vars);
  return serializeChangeJson(toChangeJsonData(substituted));
}

export function todayDate(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export interface OptionSpec {
  readonly valueOptions?: readonly string[];
  readonly flagOptions?: readonly string[];
}

export interface ParsedOptions {
  readonly positionals: readonly string[];
  readonly values: Readonly<Record<string, string>>;
  readonly flags: ReadonlySet<string>;
}

export function parseOptions(args: readonly string[], spec: OptionSpec): ParsedOptions | null {
  const valueSet = new Set(spec.valueOptions ?? []);
  const flagSet = new Set(spec.flagOptions ?? []);
  const positionals: string[] = [];
  const values: Record<string, string> = {};
  const flags = new Set<string>();
  let afterDoubleDash = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === undefined) continue;
    if (afterDoubleDash) {
      positionals.push(arg);
      continue;
    }
    if (arg === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (valueSet.has(arg)) {
      if (Object.hasOwn(values, arg)) return null;
      const next = args[i + 1];
      if (next === undefined) return null;
      values[arg] = next;
      i += 1;
      continue;
    }
    if (flagSet.has(arg)) {
      if (flags.has(arg)) return null;
      flags.add(arg);
      continue;
    }
    if (arg.startsWith('--') || (arg.startsWith('-') && arg.length > 1)) {
      return null;
    }
    positionals.push(arg);
  }

  return { positionals, values, flags };
}
