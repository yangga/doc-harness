import { createHash } from 'node:crypto';
import { defaultConfig, type Config, type ProjectCheck } from '../checks/config.ts';
import { embeddedFiles } from '../embedded/files.ts';
import { compareCodeUnit, embeddedTemplate } from './lifecycle-common.ts';

export const MANIFEST_PATH = 'tooling/doc-harness/manifest.json';
export const BUNDLE_DEST_PATH = 'tooling/doc-harness/dh.mjs';

export type StackName = 'none' | 'ts-pnpm';

export interface ManifestData {
  readonly version: string;
  readonly sourceCommit: string;
  readonly stack: StackName;
  readonly dhSha256: string;
}

export const GITIGNORE_START_MARKER = '# >>> doc-harness >>>';
export const GITIGNORE_END_MARKER = '# <<< doc-harness <<<';

export const AGENTS_REQUIRED_SECTIONS = ['늘 지킬 것', '문서 지도'] as const;

export const AGENTS_REQUIRED_MAP_LINKS = [
  'docs/policies/README.md',
  'docs/glossary/README.md',
  'docs/engineering/workflow.md',
  'docs/engineering/harness.md',
  'docs/README.md',
] as const;

const SKILL_PATH_PATTERN = /^skills\/dh-[^/]+\//;
const POLICY_TEMPLATE_PREFIX = 'templates/policy/';
const POLICY_TEMPLATE_DEST = 'docs/policies/_template/';
const PROJECT_TEMPLATE_PREFIX = 'templates/project/';
const GITIGNORE_TEMPLATE_PATH = 'templates/project/.gitignore';
const TS_PNPM_TEMPLATE_PREFIX = 'stacks/ts-pnpm/';

export const TS_PNPM_PROTECTED_PATHS = [
  'package.json',
  'tsconfig.json',
  'eslint.config.ts',
  '.prettierrc.json',
  '.prettierignore',
  'knip.json',
  'vitest.config.ts',
  '.dependency-cruiser.cjs',
] as const;

export const TS_PNPM_CHECKS: readonly ProjectCheck[] = [
  { name: 'typecheck', run: 'pnpm typecheck', fast: true },
  { name: 'lint', run: 'pnpm lint', fast: true },
  { name: 'deps', run: 'pnpm deps', fast: true },
  { name: 'glossary', run: 'node tooling/doc-harness/dh.mjs stack ts-pnpm glossary', fast: true },
  { name: 'format', run: 'pnpm format:check', fast: false },
  { name: 'knip', run: 'pnpm knip', fast: false },
  { name: 'type-coverage', run: 'pnpm type-coverage', fast: false },
  { name: 'test', run: 'pnpm test', fast: false },
];

const TS_PNPM_GITIGNORE_ENTRIES = [
  '.claude/settings.local.json',
  'node_modules',
  'coverage',
  'dist',
] as const;

function sortedRecord(
  entries: readonly (readonly [string, string])[],
): Readonly<Record<string, string>> {
  return Object.fromEntries([...entries].sort(([a], [b]) => compareCodeUnit(a, b)));
}

export function harnessOwnedFiles(): Readonly<Record<string, string>> {
  const entries: [string, string][] = [];
  for (const [path, content] of Object.entries(embeddedFiles)) {
    if (SKILL_PATH_PATTERN.test(path)) {
      entries.push([`.agents/${path}`, content]);
    } else if (path.startsWith(POLICY_TEMPLATE_PREFIX)) {
      entries.push([
        `${POLICY_TEMPLATE_DEST}${path.slice(POLICY_TEMPLATE_PREFIX.length)}`,
        content,
      ]);
    }
  }
  return sortedRecord(entries);
}

export function projectTemplateFiles(): Readonly<Record<string, string>> {
  const entries: [string, string][] = [];
  for (const [path, content] of Object.entries(embeddedFiles)) {
    if (path.startsWith(PROJECT_TEMPLATE_PREFIX) && path !== GITIGNORE_TEMPLATE_PATH) {
      entries.push([path.slice(PROJECT_TEMPLATE_PREFIX.length), content]);
    }
  }
  return sortedRecord(entries);
}

export function stackTemplateFiles(stack: StackName): Readonly<Record<string, string>> {
  if (stack === 'none') return {};
  const entries: [string, string][] = [];
  for (const [path, content] of Object.entries(embeddedFiles)) {
    if (path.startsWith(TS_PNPM_TEMPLATE_PREFIX)) {
      entries.push([path.slice(TS_PNPM_TEMPLATE_PREFIX.length), content]);
    }
  }
  return sortedRecord(entries);
}

export function stackConfig(stack: StackName): Config {
  if (stack === 'none') return defaultConfig;
  return {
    ...defaultConfig,
    protectedPaths: [...TS_PNPM_PROTECTED_PATHS],
    checks: [...TS_PNPM_CHECKS],
  };
}

export function gitignoreBlock(stack: StackName = 'none'): string {
  if (stack === 'none') return embeddedTemplate(GITIGNORE_TEMPLATE_PATH);
  return `${[GITIGNORE_START_MARKER, ...TS_PNPM_GITIGNORE_ENTRIES, GITIGNORE_END_MARKER].join('\n')}\n`;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function serializeManifest(data: ManifestData): string {
  return `${JSON.stringify(
    {
      version: data.version,
      sourceCommit: data.sourceCommit,
      stack: data.stack,
      dhSha256: data.dhSha256,
    },
    null,
    2,
  )}\n`;
}
