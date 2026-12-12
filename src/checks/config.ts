import type { FileView } from '../fs/view.ts';
import type { Problem } from '../output.ts';
import { isBaseRefName } from './branch-name.ts';
import { parseJson, type JsonNode } from './json.ts';
import { fileClassifier } from './references.ts';

export const CONFIG_PATH = 'tooling/doc-harness/config.json';

export interface ProjectCheck {
  readonly name: string;
  readonly run: string;
  readonly fast: boolean;
}

export interface Config {
  readonly schema: 1;
  readonly baseRef: string;
  readonly testGlobs: readonly string[];
  readonly referenceExtensions: readonly string[];
  readonly protectedPaths: readonly string[];
  readonly checks: readonly ProjectCheck[];
}

/** `config` is null when config.json is unusable; checks that need it are skipped then. */
export interface LoadedConfig {
  readonly config: Config | null;
  readonly problems: readonly Problem[];
  /** Line of the `baseRef` key, 1 when it is absent or the file is unreadable. */
  readonly baseRefLine: number;
}

export const defaultConfig: Config = {
  schema: 1,
  baseRef: 'main',
  testGlobs: [
    '**/*.test.*',
    '**/*.spec.*',
    '**/*_test.*',
    '**/test_*.*',
    '**/{test,tests,__tests__}/**',
  ],
  referenceExtensions: [
    'ts',
    'tsx',
    'mts',
    'cts',
    'js',
    'cjs',
    'mjs',
    'py',
    'go',
    'rs',
    'java',
    'kt',
    'rb',
    'swift',
    'c',
    'h',
    'cpp',
    'hpp',
    'cs',
    'php',
    'json',
    'jsonc',
    'md',
    'css',
    'sql',
    'sh',
    'yml',
    'yaml',
    'html',
  ],
  protectedPaths: [],
  checks: [],
};

/** A lower-case file extension without the dot, as `extensionOf` reads it. */
const extensionPattern = /^[a-z0-9]+$/;

const unreadable = '읽을 수 없음';
const malformed = '형식 오류';

function problem(line: number, reason: string): Problem {
  return {
    file: CONFIG_PATH,
    line,
    rule: 'config-invalid',
    message: `config.json 이 올바르지 않다: ${reason}`,
  };
}

function strings(node: JsonNode): readonly string[] | undefined {
  if (node.kind !== 'array') return undefined;
  const values = node.items.map((item) => item.value);
  return values.every((value) => typeof value === 'string') ? values : undefined;
}

const PROJECT_CHECK_KEYS = new Set(['name', 'run', 'fast']);

/**
 * The `checks` list, or undefined when an item is not an object with exact keys `{ name, run, fast }`
 * (no unknown or duplicate keys), non-blank strings for `name`/`run`, and a boolean for `fast`.
 */
function projectChecks(node: JsonNode): readonly ProjectCheck[] | undefined {
  if (node.kind !== 'array') return undefined;
  const checks: ProjectCheck[] = [];
  for (const item of node.items) {
    if (item.kind !== 'object') return undefined;
    const seen = new Set<string>();
    let name: string | undefined;
    let run: string | undefined;
    let fast: boolean | undefined;
    for (const entry of item.entries) {
      if (!PROJECT_CHECK_KEYS.has(entry.key) || seen.has(entry.key)) return undefined;
      seen.add(entry.key);
      if (entry.key === 'name') {
        if (typeof entry.node.value !== 'string' || entry.node.value.trim() === '') {
          return undefined;
        }
        name = entry.node.value;
      } else if (entry.key === 'run') {
        if (typeof entry.node.value !== 'string' || entry.node.value.trim() === '') {
          return undefined;
        }
        run = entry.node.value;
      } else if (entry.key === 'fast') {
        if (typeof entry.node.value !== 'boolean') return undefined;
        fast = entry.node.value;
      }
    }
    if (name === undefined || run === undefined || fast === undefined) return undefined;
    checks.push({ name, run, fast });
  }
  return checks;
}

/** What one top-level key sets, or undefined when the key is unknown or its value has the wrong form. */
function settingOf(key: string, node: JsonNode): Partial<Config> | undefined {
  switch (key) {
    case 'schema':
      return node.value === 1 ? {} : undefined;
    case 'baseRef':
      return typeof node.value === 'string' ? { baseRef: node.value } : undefined;
    case 'testGlobs': {
      const testGlobs = strings(node);
      return testGlobs === undefined ? undefined : { testGlobs };
    }
    case 'referenceExtensions': {
      const referenceExtensions = strings(node);
      return referenceExtensions?.every((extension) => extensionPattern.test(extension)) === true
        ? { referenceExtensions }
        : undefined;
    }
    case 'protectedPaths': {
      const protectedPaths = strings(node);
      return protectedPaths === undefined ? undefined : { protectedPaths };
    }
    case 'checks': {
      const checks = projectChecks(node);
      return checks === undefined ? undefined : { checks };
    }
    default:
      return undefined;
  }
}

/** The first extension other than `md` in `referenceExtensions`: the probe file's, as selftest also uses. */
export function probeExtension(config: Config): string | undefined {
  return config.referenceExtensions.find((extension) => extension !== 'md');
}

/** The reasons a well-formed config still disables rules, each with the line of the key at fault. */
function weakening(config: Config, keyLines: ReadonlyMap<string, number>): Problem[] {
  const line = (key: string): number => keyLines.get(key) ?? 1;
  const problems: Problem[] = [];
  const extension = probeExtension(config);
  if (config.referenceExtensions.length === 0) {
    problems.push(problem(line('referenceExtensions'), 'referenceExtensions 가 비었음'));
  } else if (extension === undefined) {
    problems.push(
      problem(line('referenceExtensions'), 'referenceExtensions 에 코드 확장자가 없음'),
    );
  }
  if (!isBaseRefName(config.baseRef)) {
    problems.push(problem(line('baseRef'), 'baseRef 가 브랜치 이름이 아님'));
  }
  if (extension !== undefined && fileClassifier(config).isTest(`src/a.${extension}`)) {
    problems.push(problem(line('testGlobs'), 'testGlobs 가 코드를 테스트로 분류함'));
  }
  return problems;
}

/** Reads tooling/doc-harness/config.json. Missing keys take their defaults. */
export function loadConfig(files: FileView): LoadedConfig {
  const unusable = (reason: string, line: number): LoadedConfig => ({
    config: null,
    problems: [problem(line, reason)],
    baseRefLine: 1,
  });
  if (!files.exists(CONFIG_PATH)) return unusable(unreadable, 1);
  const parsed = parseJson(files.read(CONFIG_PATH));
  if (!parsed.ok) return unusable(unreadable, parsed.line);
  const root = parsed.node;
  if (root.kind !== 'object') return unusable(malformed, root.line);

  const problems: Problem[] = [];
  const keyLines = new Map<string, number>();
  let config: Config = defaultConfig;
  for (const { key, keyLine, node } of root.entries) {
    const setting = settingOf(key, node);
    if (setting === undefined) problems.push(problem(keyLine, malformed));
    else config = { ...config, ...setting };
    keyLines.set(key, keyLine);
  }
  const baseRefLine = keyLines.get('baseRef') ?? 1;
  if (problems.length > 0) return { config: null, problems, baseRefLine };
  return { config, problems: weakening(config, keyLines), baseRefLine };
}
