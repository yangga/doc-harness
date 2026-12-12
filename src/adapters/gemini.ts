import type { Problem } from '../output.ts';
import {
  HOOK_TIMEOUT_MS,
  adapterMissingProblem,
  checkJsonAdapterContent,
  extractToolInputFilePaths,
  formatGuardDenyResponse,
  isRecord,
  type HookCheckOptions,
  type HookRequirement,
  type HookSubcommand,
} from './common.ts';

export const GEMINI_SETTINGS_PATH = '.gemini/settings.json';
export const GEMINI_TOOL_MATCHER = 'write_file|replace';
export const GEMINI_REQUIRED_TOOLS = ['write_file', 'replace'] as const;

export function geminiHookCommand(sub: HookSubcommand): string {
  return `node "$GEMINI_PROJECT_DIR/tooling/doc-harness/dh.mjs" hook ${sub} --agent gemini`;
}

const GEMINI_HOOK_REQUIREMENTS: readonly HookRequirement[] = [
  {
    event: 'BeforeTool',
    command: geminiHookCommand('guard'),
    requiredTools: GEMINI_REQUIRED_TOOLS,
    dialect: 'gemini',
  },
  {
    event: 'AfterTool',
    command: geminiHookCommand('after-edit'),
    requiredTools: GEMINI_REQUIRED_TOOLS,
    dialect: 'gemini',
  },
  {
    event: 'AfterAgent',
    command: geminiHookCommand('stop'),
    dialect: 'gemini',
  },
];

export function geminiSettingsContent(): string {
  return `${JSON.stringify(
    {
      context: {
        fileName: ['AGENTS.md', 'GEMINI.md'],
      },
      hooks: {
        BeforeTool: [
          {
            matcher: GEMINI_TOOL_MATCHER,
            hooks: [
              {
                name: 'dh-guard',
                type: 'command',
                command: geminiHookCommand('guard'),
                timeout: HOOK_TIMEOUT_MS.guard,
              },
            ],
          },
        ],
        AfterTool: [
          {
            matcher: GEMINI_TOOL_MATCHER,
            hooks: [
              {
                name: 'dh-after-edit',
                type: 'command',
                command: geminiHookCommand('after-edit'),
                timeout: HOOK_TIMEOUT_MS['after-edit'],
              },
            ],
          },
        ],
        AfterAgent: [
          {
            hooks: [
              {
                name: 'dh-stop',
                type: 'command',
                command: geminiHookCommand('stop'),
                timeout: HOOK_TIMEOUT_MS.stop,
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

export function geminiAdapterFiles(): Readonly<Record<string, string>> {
  return {
    [GEMINI_SETTINGS_PATH]: geminiSettingsContent(),
  };
}

function hasAgentsContextFileName(root: Record<string, unknown>): boolean {
  if (!isRecord(root.context)) return false;
  const fileName = root.context.fileName;
  if (fileName === 'AGENTS.md') return true;
  return (
    Array.isArray(fileName) &&
    fileName.every((item): item is string => typeof item === 'string') &&
    fileName.includes('AGENTS.md')
  );
}

function checkGeminiExtra(root: Record<string, unknown>): readonly Problem[] {
  const problems: Problem[] = [];
  if (!hasAgentsContextFileName(root)) {
    problems.push(adapterMissingProblem(GEMINI_SETTINGS_PATH, 'context.fileName (AGENTS.md)'));
  }
  if (root.hooksConfig !== undefined) {
    if (!isRecord(root.hooksConfig)) {
      problems.push(adapterMissingProblem(GEMINI_SETTINGS_PATH, 'hooksConfig (객체 또는 미지정)'));
    } else {
      if (root.hooksConfig.enabled !== undefined && root.hooksConfig.enabled !== true) {
        problems.push(
          adapterMissingProblem(GEMINI_SETTINGS_PATH, 'hooksConfig.enabled (true 또는 미지정)'),
        );
      }
      if (
        root.hooksConfig.disabled !== undefined &&
        (!Array.isArray(root.hooksConfig.disabled) ||
          !root.hooksConfig.disabled.every((item): item is string => typeof item === 'string'))
      ) {
        problems.push(
          adapterMissingProblem(
            GEMINI_SETTINGS_PATH,
            'hooksConfig.disabled (문자열 배열 또는 미지정)',
          ),
        );
      }
    }
  }
  return problems;
}

function geminiHookOptions(root: Record<string, unknown>): HookCheckOptions {
  if (!isRecord(root.hooksConfig) || !Array.isArray(root.hooksConfig.disabled)) {
    return {};
  }
  const disabledNames = new Set(
    root.hooksConfig.disabled.filter((item): item is string => typeof item === 'string'),
  );
  return disabledNames.size === 0 ? {} : { disabledNames };
}

export function checkGeminiSettingsContent(content: string): readonly Problem[] {
  return checkJsonAdapterContent(
    GEMINI_SETTINGS_PATH,
    content,
    GEMINI_HOOK_REQUIREMENTS,
    checkGeminiExtra,
    geminiHookOptions,
  );
}

export function extractGeminiTargetPaths(payload: Record<string, unknown>): readonly string[] {
  return extractToolInputFilePaths(payload.tool_input, ['file_path', 'path']);
}

export function formatGeminiGuardDeny(protectedRelPaths: readonly string[]): {
  readonly exitCode: 2;
  readonly stdout: string;
  readonly stderr: string;
} {
  return formatGuardDenyResponse(protectedRelPaths);
}
