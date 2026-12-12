import type { Problem } from '../output.ts';
import {
  HOOK_TIMEOUT_SECONDS,
  checkJsonAdapterContent,
  dedupeStrings,
  extractToolInputFilePaths,
  formatGuardDenyResponse,
  isRecord,
  type HookRequirement,
  type HookSubcommand,
} from './common.ts';

export const CODEX_HOOKS_PATH = '.codex/hooks.json';
export const CODEX_TOOL_MATCHER = 'apply_patch|Edit|Write';
export const CODEX_REQUIRED_TOOLS = ['apply_patch', 'Edit', 'Write'] as const;

const APPLY_PATCH_PATH_LINE = /^\*\*\* (?:Add File|Update File|Delete File|Move to):(.*)$/;
const APPLY_PATCH_INDENTED_PATH_LINE =
  /^[ \t]+\*\*\* (?:Add File|Update File|Delete File|Move to):(.*)$/;
const APPLY_PATCH_BOUNDARY_LINE = /^\*\*\* (?:Begin Patch|End Patch|End of File)\b/;
const APPLY_PATCH_INDENTED_BOUNDARY_LINE = /^[ \t]+\*\*\* (?:Begin Patch|End Patch|End of File)\b/;

export function codexHookCommand(sub: HookSubcommand): string {
  return `node "$(git rev-parse --show-toplevel)/tooling/doc-harness/dh.mjs" hook ${sub} --agent codex`;
}

const CODEX_HOOK_REQUIREMENTS: readonly HookRequirement[] = [
  {
    event: 'PreToolUse',
    command: codexHookCommand('guard'),
    requiredTools: CODEX_REQUIRED_TOOLS,
    dialect: 'codex',
  },
  {
    event: 'PostToolUse',
    command: codexHookCommand('after-edit'),
    requiredTools: CODEX_REQUIRED_TOOLS,
    dialect: 'codex',
  },
  {
    event: 'Stop',
    command: codexHookCommand('stop'),
    dialect: 'codex',
  },
];

export function codexHooksContent(): string {
  return `${JSON.stringify(
    {
      hooks: {
        PreToolUse: [
          {
            matcher: CODEX_TOOL_MATCHER,
            hooks: [
              {
                type: 'command',
                command: codexHookCommand('guard'),
                timeout: HOOK_TIMEOUT_SECONDS.guard,
              },
            ],
          },
        ],
        PostToolUse: [
          {
            matcher: CODEX_TOOL_MATCHER,
            hooks: [
              {
                type: 'command',
                command: codexHookCommand('after-edit'),
                timeout: HOOK_TIMEOUT_SECONDS['after-edit'],
              },
            ],
          },
        ],
        Stop: [
          {
            hooks: [
              {
                type: 'command',
                command: codexHookCommand('stop'),
                timeout: HOOK_TIMEOUT_SECONDS.stop,
              },
            ],
          },
        ],
      },
    },
    null,
    2,
  )}\n`;
}

export function codexAdapterFiles(): Readonly<Record<string, string>> {
  return {
    [CODEX_HOOKS_PATH]: codexHooksContent(),
  };
}

export function checkCodexHooksContent(content: string): readonly Problem[] {
  return checkJsonAdapterContent(CODEX_HOOKS_PATH, content, CODEX_HOOK_REQUIREMENTS);
}

function stripMatchingQuotes(value: string): string | null {
  if (value.length < 2) return null;
  const first = value.charAt(0);
  const last = value.charAt(value.length - 1);
  if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
    const inner = value.slice(1, -1).trim();
    return inner === '' ? null : inner;
  }
  return null;
}

export function extractApplyPatchPaths(patchText: string): readonly string[] {
  const paths: string[] = [];
  let inHunk = false;
  for (const line of patchText.split(/\r\n|\n|\r/)) {
    if (
      APPLY_PATCH_BOUNDARY_LINE.test(line) ||
      (!inHunk && APPLY_PATCH_INDENTED_BOUNDARY_LINE.test(line))
    ) {
      inHunk = false;
      continue;
    }
    const match =
      APPLY_PATCH_PATH_LINE.exec(line) ??
      (inHunk ? null : APPLY_PATCH_INDENTED_PATH_LINE.exec(line));
    if (match !== null) {
      inHunk = false;
      const rawPath = match[1]?.trim();
      if (rawPath !== undefined && rawPath !== '') {
        paths.push(rawPath);
        const unquoted = stripMatchingQuotes(rawPath);
        if (unquoted !== null) {
          paths.push(unquoted);
        }
      }
      continue;
    }
    if (line.startsWith('@@')) {
      inHunk = true;
    }
  }
  return dedupeStrings(paths);
}

export function extractCodexTargetPaths(payload: Record<string, unknown>): readonly string[] {
  const toolInput = payload.tool_input;
  const paths: string[] = [];
  if (typeof toolInput === 'string') {
    if (payload.tool_name === 'apply_patch') {
      paths.push(...extractApplyPatchPaths(toolInput));
    }
    return dedupeStrings(paths);
  }
  if (!isRecord(toolInput)) return [];
  if (typeof toolInput.patch === 'string') {
    paths.push(...extractApplyPatchPaths(toolInput.patch));
  }
  if (typeof toolInput.command === 'string') {
    paths.push(...extractApplyPatchPaths(toolInput.command));
  }
  if (payload.tool_name === 'apply_patch' && typeof toolInput.input === 'string') {
    paths.push(...extractApplyPatchPaths(toolInput.input));
  }
  paths.push(...extractToolInputFilePaths(toolInput, ['file_path', 'path']));
  return dedupeStrings(paths);
}

export function formatCodexGuardDeny(protectedRelPaths: readonly string[]): {
  readonly exitCode: 2;
  readonly stdout: string;
  readonly stderr: string;
} {
  return formatGuardDenyResponse(protectedRelPaths);
}
