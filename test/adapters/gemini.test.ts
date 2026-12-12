import { describe, expect, it } from 'vitest';
import {
  GEMINI_SETTINGS_PATH,
  GEMINI_TOOL_MATCHER,
  HOOK_DENY_GUIDANCE,
  HOOK_TIMEOUT_MS,
  adapterMissingProblem,
  checkGeminiSettingsContent,
  extractAgentTargetPaths,
  extractGeminiTargetPaths,
  formatGeminiGuardDeny,
  formatGuardProtectedResponse,
  geminiAdapterFiles,
  geminiHookCommand,
  geminiSettingsContent,
} from '../../src/adapters/index.ts';

describe('Gemini adapter generation and validation', () => {
  it('generates .gemini/settings.json with context.fileName and ms timeouts', () => {
    expect(geminiHookCommand('guard')).toBe(
      'node "$GEMINI_PROJECT_DIR/tooling/doc-harness/dh.mjs" hook guard --agent gemini',
    );
    expect(geminiHookCommand('after-edit')).toBe(
      'node "$GEMINI_PROJECT_DIR/tooling/doc-harness/dh.mjs" hook after-edit --agent gemini',
    );
    expect(geminiHookCommand('stop')).toBe(
      'node "$GEMINI_PROJECT_DIR/tooling/doc-harness/dh.mjs" hook stop --agent gemini',
    );

    const raw = geminiSettingsContent();
    expect(raw.endsWith('\n')).toBe(true);
    const parsed: unknown = JSON.parse(raw);
    expect(parsed).toEqual({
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
    });
    expect(geminiAdapterFiles()).toEqual({ [GEMINI_SETTINGS_PATH]: raw });
  });

  it('validates .gemini/settings.json including string context.fileName and extra settings', () => {
    expect(checkGeminiSettingsContent(geminiSettingsContent())).toEqual([]);

    const stringFileNameWithExtras = JSON.stringify({
      theme: 'Default',
      context: { fileName: 'AGENTS.md' },
      hooks: {
        BeforeTool: [
          {
            matcher: 'write_file|replace|run_shell_command',
            hooks: [
              { name: 'custom', type: 'command', command: 'echo custom' },
              { name: 'dh-guard', type: 'command', command: geminiHookCommand('guard') },
            ],
          },
        ],
        AfterTool: [
          {
            matcher: '.*',
            hooks: [
              { name: 'dh-after-edit', type: 'command', command: geminiHookCommand('after-edit') },
            ],
          },
        ],
        AfterAgent: [
          {
            hooks: [{ name: 'dh-stop', type: 'command', command: geminiHookCommand('stop') }],
          },
        ],
      },
    });
    expect(checkGeminiSettingsContent(stringFileNameWithExtras)).toEqual([]);
  });

  it('reports invalid JSON, missing context.fileName, and missing hooks', () => {
    expect(checkGeminiSettingsContent('{invalid')).toEqual([
      adapterMissingProblem(GEMINI_SETTINGS_PATH, '유효한 JSON 객체'),
    ]);
    expect(checkGeminiSettingsContent('123')).toEqual([
      adapterMissingProblem(GEMINI_SETTINGS_PATH, '유효한 JSON 객체'),
    ]);

    const missingContext = JSON.stringify({
      hooks: {
        BeforeTool: [
          {
            matcher: GEMINI_TOOL_MATCHER,
            hooks: [{ name: 'dh-guard', type: 'command', command: geminiHookCommand('guard') }],
          },
        ],
        AfterTool: [
          {
            matcher: GEMINI_TOOL_MATCHER,
            hooks: [
              { name: 'dh-after-edit', type: 'command', command: geminiHookCommand('after-edit') },
            ],
          },
        ],
        AfterAgent: [
          {
            hooks: [{ name: 'dh-stop', type: 'command', command: geminiHookCommand('stop') }],
          },
        ],
      },
    });
    expect(checkGeminiSettingsContent(missingContext)).toEqual([
      adapterMissingProblem(GEMINI_SETTINGS_PATH, 'context.fileName (AGENTS.md)'),
    ]);

    const badContextAndHooks = JSON.stringify({
      context: { fileName: ['AGENTS.md', 42] },
      hooks: {
        BeforeTool: [
          {
            matcher: 'write_file',
            hooks: [{ name: 'dh-guard', type: 'command', command: geminiHookCommand('guard') }],
          },
        ],
        AfterTool: [],
      },
    });
    expect(checkGeminiSettingsContent(badContextAndHooks)).toEqual([
      adapterMissingProblem(GEMINI_SETTINGS_PATH, 'context.fileName (AGENTS.md)'),
      adapterMissingProblem(
        GEMINI_SETTINGS_PATH,
        `hooks.BeforeTool (${geminiHookCommand('guard')})`,
      ),
      adapterMissingProblem(
        GEMINI_SETTINGS_PATH,
        `hooks.AfterTool (${geminiHookCommand('after-edit')})`,
      ),
      adapterMissingProblem(
        GEMINI_SETTINGS_PATH,
        `hooks.AfterAgent (${geminiHookCommand('stop')})`,
      ),
    ]);

    const missingAgentsInArray = JSON.stringify({
      context: { fileName: ['GEMINI.md'] },
      hooks: {
        BeforeTool: [
          {
            matcher: GEMINI_TOOL_MATCHER,
            hooks: [{ name: 'dh-guard', type: 'command', command: geminiHookCommand('guard') }],
          },
        ],
        AfterTool: [
          {
            matcher: GEMINI_TOOL_MATCHER,
            hooks: [
              { name: 'dh-after-edit', type: 'command', command: geminiHookCommand('after-edit') },
            ],
          },
        ],
        AfterAgent: [
          {
            hooks: [{ name: 'dh-stop', type: 'command', command: geminiHookCommand('stop') }],
          },
        ],
      },
    });
    expect(checkGeminiSettingsContent(missingAgentsInArray)).toEqual([
      adapterMissingProblem(GEMINI_SETTINGS_PATH, 'context.fileName (AGENTS.md)'),
    ]);

    // Reject duplicate keys, hooksConfig.enabled: false, hooksConfig.disabled, invalid timeout, restricted AfterAgent matcher
    const validGeminiBody = geminiSettingsContent().trim().slice(1);
    expect(checkGeminiSettingsContent(`{"hooks": {}, ${validGeminiBody}`)).toEqual([
      adapterMissingProblem(GEMINI_SETTINGS_PATH, '유효한 JSON 객체'),
    ]);

    const disabledGemini = JSON.stringify({
      context: { fileName: ['AGENTS.md'] },
      hooksConfig: {
        enabled: false,
        disabled: ['dh-guard', geminiHookCommand('after-edit')],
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
                timeout: 10000,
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
                timeout: 30000,
              },
            ],
          },
        ],
        AfterAgent: [
          {
            matcher: 'never_matches',
            hooks: [
              {
                name: 'dh-stop',
                type: 'command',
                command: geminiHookCommand('stop'),
                timeout: '120000',
              },
            ],
          },
        ],
      },
    });
    expect(checkGeminiSettingsContent(disabledGemini)).toEqual([
      adapterMissingProblem(GEMINI_SETTINGS_PATH, 'hooksConfig.enabled (true 또는 미지정)'),
      adapterMissingProblem(
        GEMINI_SETTINGS_PATH,
        `hooks.BeforeTool (${geminiHookCommand('guard')})`,
      ),
      adapterMissingProblem(
        GEMINI_SETTINGS_PATH,
        `hooks.AfterTool (${geminiHookCommand('after-edit')})`,
      ),
      adapterMissingProblem(
        GEMINI_SETTINGS_PATH,
        `hooks.AfterAgent (${geminiHookCommand('stop')})`,
      ),
    ]);

    // Reject non-object hooksConfig schema violations (false, null, [], string, number)
    for (const invalidHooksConfig of ['false', 'null', '[]', '"enabled"', '123']) {
      expect(
        checkGeminiSettingsContent(`{"hooksConfig": ${invalidHooksConfig}, ${validGeminiBody}`),
      ).toContainEqual(
        adapterMissingProblem(GEMINI_SETTINGS_PATH, 'hooksConfig (객체 또는 미지정)'),
      );
    }

    // Reject non-boolean hooksConfig.enabled schema violations and unbalanced ')' matcher
    for (const invalidEnabled of ['false', 'null', '"false"', '"true"', '1']) {
      expect(
        checkGeminiSettingsContent(
          `{"hooksConfig": {"enabled": ${invalidEnabled}}, ${validGeminiBody}`,
        ),
      ).toContainEqual(
        adapterMissingProblem(GEMINI_SETTINGS_PATH, 'hooksConfig.enabled (true 또는 미지정)'),
      );
    }

    // Reject non-array or non-string-element hooksConfig.disabled schema violations
    for (const invalidDisabled of [
      '"dh-guard"',
      'null',
      '123',
      '{}',
      'true',
      '[123]',
      '["other", null]',
      '["dh-guard", 42]',
    ]) {
      expect(
        checkGeminiSettingsContent(
          `{"hooksConfig": {"disabled": ${invalidDisabled}}, ${validGeminiBody}`,
        ),
      ).toContainEqual(
        adapterMissingProblem(
          GEMINI_SETTINGS_PATH,
          'hooksConfig.disabled (문자열 배열 또는 미지정)',
        ),
      );
    }
    expect(
      checkGeminiSettingsContent(`{"hooksConfig": {"disabled": []}, ${validGeminiBody}`),
    ).toEqual([]);

    const unbalancedGemini = JSON.stringify({
      context: { fileName: ['AGENTS.md'] },
      hooks: {
        BeforeTool: [
          {
            matcher: '/x)|(?:write_file|replace/',
            hooks: [
              {
                name: 'dh-guard',
                type: 'command',
                command: geminiHookCommand('guard'),
                timeout: 10000,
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
                timeout: 30000,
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
                timeout: 120000,
              },
            ],
          },
        ],
      },
    });
    expect(checkGeminiSettingsContent(unbalancedGemini)).toEqual([
      adapterMissingProblem(
        GEMINI_SETTINGS_PATH,
        `hooks.BeforeTool (${geminiHookCommand('guard')})`,
      ),
    ]);

    // Accept /pattern/, wildcard "*", split groups, and unrelated hooksConfig.disabled entries
    const customGemini = JSON.stringify({
      context: { fileName: ['AGENTS.md'] },
      hooksConfig: { enabled: true, disabled: ['some-other-hook'] },
      hooks: {
        BeforeTool: [
          {
            matcher: '/write_file|replace/',
            hooks: [
              {
                type: 'command',
                command: geminiHookCommand('guard'),
                timeout: 10000,
              },
            ],
          },
        ],
        AfterTool: [
          {
            matcher: 'write_file',
            hooks: [
              {
                name: 'dh-after-1',
                type: 'command',
                command: geminiHookCommand('after-edit'),
              },
            ],
          },
          {
            matcher: 'replace',
            hooks: [
              {
                name: 'dh-after-2',
                type: 'command',
                command: geminiHookCommand('after-edit'),
              },
            ],
          },
        ],
        AfterAgent: [
          {
            matcher: '*',
            hooks: [
              {
                name: 'dh-stop',
                type: 'command',
                command: geminiHookCommand('stop'),
                timeout: 120000,
              },
            ],
          },
        ],
      },
    });
    expect(checkGeminiSettingsContent(customGemini)).toEqual([]);
  });
});

describe('Gemini hook input extraction and guard output', () => {
  it('extracts tool_input.file_path and fallback tool_input.path deduplicated', () => {
    expect(extractGeminiTargetPaths({})).toEqual([]);
    expect(
      extractGeminiTargetPaths({
        tool_name: 'write_file',
        tool_input: { file_path: 'docs/README.md' },
      }),
    ).toEqual(['docs/README.md']);
    expect(
      extractAgentTargetPaths('gemini', {
        tool_name: 'replace',
        tool_input: { path: 'AGENTS.md' },
      }),
    ).toEqual(['AGENTS.md']);
    expect(
      extractGeminiTargetPaths({
        tool_name: 'replace',
        tool_input: { file_path: 'a.md', path: 'a.md' },
      }),
    ).toEqual(['a.md']);
  });

  it('formats Gemini guard deny response with exitCode 2, empty stdout, guidance, and no ask', () => {
    const res = formatGeminiGuardDeny(['.gemini/settings.json', 'AGENTS.md']);
    expect(res.exitCode).toBe(2);
    expect(res.stdout).toBe('');
    expect(res.stderr).toContain('.gemini/settings.json, AGENTS.md');
    expect(res.stderr).toContain(HOOK_DENY_GUIDANCE);
    expect(res.stderr.endsWith('\n')).toBe(true);
    expect(res.stderr.toLowerCase()).not.toContain('ask');
    expect(formatGuardProtectedResponse('gemini', ['AGENTS.md'])).toEqual(
      formatGeminiGuardDeny(['AGENTS.md']),
    );
  });
});
