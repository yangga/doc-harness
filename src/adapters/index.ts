import { compareCodeUnit } from '../commands/lifecycle-common.ts';
import { claudeAdapterFiles, extractClaudeTargetPaths, formatClaudeGuardAsk } from './claude.ts';
import { codexAdapterFiles, extractCodexTargetPaths, formatCodexGuardDeny } from './codex.ts';
import type { AgentName, GuardHookResponse } from './common.ts';
import { extractGeminiTargetPaths, formatGeminiGuardDeny, geminiAdapterFiles } from './gemini.ts';

export * from './common.ts';
export * from './claude.ts';
export * from './codex.ts';
export * from './gemini.ts';

export function allAdapterTextFiles(): Readonly<Record<string, string>> {
  const entries = [
    ...Object.entries(claudeAdapterFiles()),
    ...Object.entries(codexAdapterFiles()),
    ...Object.entries(geminiAdapterFiles()),
  ].sort(([a], [b]) => compareCodeUnit(a, b));
  return Object.fromEntries(entries);
}

export function extractAgentTargetPaths(
  agent: AgentName,
  payload: Record<string, unknown>,
): readonly string[] {
  switch (agent) {
    case 'claude':
      return extractClaudeTargetPaths(payload);
    case 'codex':
      return extractCodexTargetPaths(payload);
    case 'gemini':
      return extractGeminiTargetPaths(payload);
  }
}

export function formatGuardProtectedResponse(
  agent: AgentName,
  protectedRelPaths: readonly string[],
): GuardHookResponse {
  switch (agent) {
    case 'claude':
      return formatClaudeGuardAsk(protectedRelPaths);
    case 'codex':
      return formatCodexGuardDeny(protectedRelPaths);
    case 'gemini':
      return formatGeminiGuardDeny(protectedRelPaths);
  }
}
