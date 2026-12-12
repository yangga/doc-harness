import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { harnessOwnedFiles } from '../commands/harness-files.ts';
import { compareCodeUnit } from '../commands/lifecycle-common.ts';
import type { Problem } from '../output.ts';
import {
  HOOK_TIMEOUT_SECONDS,
  adapterMissingProblem,
  checkJsonAdapterContent,
  dedupeStrings,
  extractToolInputFilePaths,
  isRecord,
  type HookRequirement,
  type HookSubcommand,
} from './common.ts';

export const CLAUDE_MD_PATH = 'CLAUDE.md';
export const CLAUDE_SETTINGS_PATH = '.claude/settings.json';
export const CLAUDE_SKILLS_DIR = '.claude/skills';
export const CLAUDE_ASK_LINE = '사람에게 물을 때는 AskUserQuestion 을 쓴다.';
export const CLAUDE_TOOL_MATCHER = 'Edit|Write|MultiEdit|NotebookEdit';
export const CLAUDE_REQUIRED_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'] as const;

const SKILL_DIR_PATTERN = /^\.agents\/skills\/(dh-[^/]+)\//;

export function claudeHookCommand(sub: HookSubcommand): string {
  return `node "$CLAUDE_PROJECT_DIR/tooling/doc-harness/dh.mjs" hook ${sub} --agent claude`;
}

const CLAUDE_HOOK_REQUIREMENTS: readonly HookRequirement[] = [
  {
    event: 'PreToolUse',
    command: claudeHookCommand('guard'),
    requiredTools: CLAUDE_REQUIRED_TOOLS,
    dialect: 'claude',
  },
  {
    event: 'PostToolUse',
    command: claudeHookCommand('after-edit'),
    requiredTools: CLAUDE_REQUIRED_TOOLS,
    dialect: 'claude',
  },
  {
    event: 'Stop',
    command: claudeHookCommand('stop'),
    dialect: 'claude',
  },
];

export function claudeMdContent(): string {
  return `@AGENTS.md\n\n${CLAUDE_ASK_LINE}\n`;
}

export function claudeSettingsContent(): string {
  return `${JSON.stringify(
    {
      hooks: {
        PreToolUse: [
          {
            matcher: CLAUDE_TOOL_MATCHER,
            hooks: [
              {
                type: 'command',
                command: claudeHookCommand('guard'),
                timeout: HOOK_TIMEOUT_SECONDS.guard,
              },
            ],
          },
        ],
        PostToolUse: [
          {
            matcher: CLAUDE_TOOL_MATCHER,
            hooks: [
              {
                type: 'command',
                command: claudeHookCommand('after-edit'),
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
                command: claudeHookCommand('stop'),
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

export function claudeAdapterFiles(): Readonly<Record<string, string>> {
  return {
    [CLAUDE_MD_PATH]: claudeMdContent(),
    [CLAUDE_SETTINGS_PATH]: claudeSettingsContent(),
  };
}

export function claudeSkillNames(): readonly string[] {
  const names = new Set<string>();
  for (const path of Object.keys(harnessOwnedFiles())) {
    const match = SKILL_DIR_PATTERN.exec(path);
    const skillName = match?.[1];
    if (skillName !== undefined) {
      names.add(skillName);
    }
  }
  return [...names].sort(compareCodeUnit);
}

export function claudeSkillLinkTarget(skillName: string): string {
  return `../../.agents/skills/${skillName}`;
}

export function claudeSkillLinkPath(skillName: string): string {
  return `${CLAUDE_SKILLS_DIR}/${skillName}`;
}

export function skillFilesFor(skillName: string): Readonly<Record<string, string>> {
  const prefix = `.agents/skills/${skillName}/`;
  const entries: [string, string][] = [];
  for (const [path, content] of Object.entries(harnessOwnedFiles())) {
    if (path.startsWith(prefix)) {
      entries.push([path.slice(prefix.length), content]);
    }
  }
  return Object.fromEntries(entries.sort(([a], [b]) => compareCodeUnit(a, b)));
}

export function installClaudeSkillLinks(
  targetDir: string,
  options?: { readonly symlink?: (target: string, path: string, type?: string) => void },
): void {
  const skillsRoot = join(targetDir, CLAUDE_SKILLS_DIR);
  mkdirSync(skillsRoot, { recursive: true });
  const makeSymlink =
    options?.symlink ??
    ((target: string, linkPath: string) => {
      symlinkSync(target, linkPath, 'dir');
    });

  for (const skillName of claudeSkillNames()) {
    const fullPath = join(skillsRoot, skillName);
    const target = claudeSkillLinkTarget(skillName);
    try {
      makeSymlink(target, fullPath, 'dir');
    } catch {
      const files = skillFilesFor(skillName);
      mkdirSync(fullPath, { recursive: true });
      for (const [relFile, content] of Object.entries(files)) {
        const filePath = join(fullPath, relFile);
        mkdirSync(dirname(filePath), { recursive: true });
        writeFileSync(filePath, content, 'utf8');
      }
    }
  }
}

const BLANK_LINE_RE = /^[ \t]*$/;
const AGENTS_LINE_RE = /^@AGENTS\.md[ \t]*$/;
const ASK_LINE_RE = /^사람에게 물을 때는 AskUserQuestion 을 쓴다\.[ \t]*$/;
// eslint-disable-next-line no-control-regex
const PLAIN_ATX_HEADING_RE = /^#{1,6}[ \t]+[^\x00-\x1f\x7f<>`~[\]|\\]+$/;
const SETEXT_UNDERLINE_RE = /^[ ]{0,3}(?:=+|-+)[ \t]*$/;
const TABLE_DELIM_RE = /^[ ]{0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const PARAGRAPH_BREAK_RE =
  /^[ ]{0,3}(?:[ \t]*$|#{1,6}(?:[ \t]|$)|>|`{3,}[^`\u2028\u2029]*$|~{3,}|(?:\*[ \t]*){3,}$|(?:-[ \t]*){3,}$|(?:_[ \t]*){3,}$|<!--)/;

function isUnsafeRequiredLine(lines: readonly string[], index: number): boolean {
  const next = lines[index + 1];
  if (next === undefined) return false;
  if (TABLE_DELIM_RE.test(next) && (next.includes('|') || next.includes(':'))) {
    return true;
  }
  for (let j = index + 1; j < lines.length; j += 1) {
    const line = lines[j] ?? '';
    if (SETEXT_UNDERLINE_RE.test(line)) return true;
    if (PARAGRAPH_BREAK_RE.test(line)) return false;
  }
  return false;
}

export function checkClaudeMdContent(content: string): readonly Problem[] {
  const lines = content.split(/\r\n|\n|\r/);
  let hasAgents = false;
  let hasAsk = false;

  for (let i = 0; i < lines.length && !(hasAgents && hasAsk); i += 1) {
    const line = lines[i] ?? '';
    if (BLANK_LINE_RE.test(line) || PLAIN_ATX_HEADING_RE.test(line)) {
      continue;
    }
    if (AGENTS_LINE_RE.test(line)) {
      if (!isUnsafeRequiredLine(lines, i)) {
        hasAgents = true;
      }
      continue;
    }
    if (ASK_LINE_RE.test(line)) {
      if (!isUnsafeRequiredLine(lines, i)) {
        hasAsk = true;
      }
      continue;
    }
    break;
  }

  const problems: Problem[] = [];
  if (!hasAgents) {
    problems.push(adapterMissingProblem(CLAUDE_MD_PATH, '@AGENTS.md'));
  }
  if (!hasAsk) {
    problems.push(adapterMissingProblem(CLAUDE_MD_PATH, CLAUDE_ASK_LINE));
  }
  return problems;
}

function checkClaudeSettingsExtra(root: Record<string, unknown>): readonly Problem[] {
  if (root.disableAllHooks !== undefined && root.disableAllHooks !== false) {
    return [adapterMissingProblem(CLAUDE_SETTINGS_PATH, 'disableAllHooks (false 또는 미지정)')];
  }
  return [];
}

export function checkClaudeSettingsContent(content: string): readonly Problem[] {
  return checkJsonAdapterContent(
    CLAUDE_SETTINGS_PATH,
    content,
    CLAUDE_HOOK_REQUIREMENTS,
    checkClaudeSettingsExtra,
  );
}

export function extractClaudeTargetPaths(payload: Record<string, unknown>): readonly string[] {
  const toolInput = payload.tool_input;
  const paths = extractToolInputFilePaths(toolInput, ['file_path', 'notebook_path']);
  if (isRecord(toolInput) && Array.isArray(toolInput.edits)) {
    for (const edit of toolInput.edits) {
      if (isRecord(edit) && typeof edit.file_path === 'string' && edit.file_path.trim() !== '') {
        paths.push(edit.file_path);
      }
    }
  }
  return dedupeStrings(paths);
}

export function formatClaudeGuardAsk(protectedRelPaths: readonly string[]): {
  readonly exitCode: 0;
  readonly stdout: string;
  readonly stderr: string;
} {
  const output = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason: `보호 경로 편집: 사용자 확인이 필요하다 (${protectedRelPaths.join(', ')})`,
    },
  };
  return {
    exitCode: 0,
    stdout: `${JSON.stringify(output)}\n`,
    stderr: '',
  };
}
