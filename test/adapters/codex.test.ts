import { describe, expect, it } from 'vitest';
import {
  CODEX_HOOKS_PATH,
  CODEX_TOOL_MATCHER,
  HOOK_DENY_GUIDANCE,
  HOOK_TIMEOUT_SECONDS,
  adapterMissingProblem,
  checkCodexHooksContent,
  codexAdapterFiles,
  codexHookCommand,
  codexHooksContent,
  extractAgentTargetPaths,
  extractApplyPatchPaths,
  extractCodexTargetPaths,
  formatCodexGuardDeny,
  formatGuardProtectedResponse,
} from '../../src/adapters/index.ts';

describe('Codex adapter generation and validation', () => {
  it('generates .codex/hooks.json with git rev-parse command and seconds timeouts', () => {
    expect(codexHookCommand('guard')).toBe(
      'node "$(git rev-parse --show-toplevel)/tooling/doc-harness/dh.mjs" hook guard --agent codex',
    );
    expect(codexHookCommand('after-edit')).toBe(
      'node "$(git rev-parse --show-toplevel)/tooling/doc-harness/dh.mjs" hook after-edit --agent codex',
    );
    expect(codexHookCommand('stop')).toBe(
      'node "$(git rev-parse --show-toplevel)/tooling/doc-harness/dh.mjs" hook stop --agent codex',
    );

    const raw = codexHooksContent();
    expect(raw.endsWith('\n')).toBe(true);
    const parsed: unknown = JSON.parse(raw);
    expect(parsed).toEqual({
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
    });
    expect(codexAdapterFiles()).toEqual({ [CODEX_HOOKS_PATH]: raw });
  });

  it('validates .codex/hooks.json and allows extra hooks and fields', () => {
    expect(checkCodexHooksContent(codexHooksContent())).toEqual([]);

    const withExtras = JSON.stringify({
      extraSetting: true,
      hooks: {
        PreToolUse: [
          {
            matcher: 'apply_patch|Edit|Write|Shell',
            hooks: [
              { type: 'command', command: 'echo project-hook' },
              { type: 'command', command: codexHookCommand('guard'), timeout: 10 },
            ],
          },
        ],
        PostToolUse: [
          {
            matcher: '.*',
            hooks: [{ type: 'command', command: codexHookCommand('after-edit') }],
          },
        ],
        Stop: [{ hooks: [{ type: 'command', command: codexHookCommand('stop') }] }],
      },
    });
    expect(checkCodexHooksContent(withExtras)).toEqual([]);
  });

  it('reports invalid JSON and missing required hooks in .codex/hooks.json', () => {
    expect(checkCodexHooksContent('{bad')).toEqual([
      adapterMissingProblem(CODEX_HOOKS_PATH, '유효한 JSON 객체'),
    ]);
    expect(checkCodexHooksContent('"string"')).toEqual([
      adapterMissingProblem(CODEX_HOOKS_PATH, '유효한 JSON 객체'),
    ]);

    const incomplete = JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: 'Edit|Write',
            hooks: [{ type: 'command', command: codexHookCommand('guard') }],
          },
        ],
        PostToolUse: [],
      },
    });
    expect(checkCodexHooksContent(incomplete)).toEqual([
      adapterMissingProblem(CODEX_HOOKS_PATH, `hooks.PreToolUse (${codexHookCommand('guard')})`),
      adapterMissingProblem(
        CODEX_HOOKS_PATH,
        `hooks.PostToolUse (${codexHookCommand('after-edit')})`,
      ),
      adapterMissingProblem(CODEX_HOOKS_PATH, `hooks.Stop (${codexHookCommand('stop')})`),
    ]);

    // Reject duplicate keys, Rust-incompatible lookaround, non-integer/non-positive timeout, restricted Stop matcher
    const validCodexBody = codexHooksContent().trim().slice(1);
    expect(checkCodexHooksContent(`{"hooks": {}, ${validCodexBody}`)).toEqual([
      adapterMissingProblem(CODEX_HOOKS_PATH, '유효한 JSON 객체'),
    ]);

    const badCodex = JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: '(?<=^)apply_patch|Edit|Write',
            hooks: [{ type: 'command', command: codexHookCommand('guard'), timeout: 10 }],
          },
        ],
        PostToolUse: [
          {
            matcher: CODEX_TOOL_MATCHER,
            hooks: [{ type: 'command', command: codexHookCommand('after-edit'), timeout: 0 }],
          },
        ],
        Stop: [
          {
            matcher: 'never_matches',
            hooks: [{ type: 'command', command: codexHookCommand('stop'), timeout: 120 }],
          },
        ],
      },
    });
    expect(checkCodexHooksContent(badCodex)).toEqual([
      adapterMissingProblem(CODEX_HOOKS_PATH, `hooks.PreToolUse (${codexHookCommand('guard')})`),
      adapterMissingProblem(
        CODEX_HOOKS_PATH,
        `hooks.PostToolUse (${codexHookCommand('after-edit')})`,
      ),
      adapterMissingProblem(CODEX_HOOKS_PATH, `hooks.Stop (${codexHookCommand('stop')})`),
    ]);

    // Reject unbalanced ')', Rust-incompatible empty char classes []/[^], nested '[[', JS-only/invalid escapes, and non-standard quantifiers
    for (const badMatcher of [
      'x)|(?:apply_patch|Edit|Write',
      '[]|(?=^)(?:apply_patch|Edit|Write)',
      '[^]|(?<=^)(?:apply_patch|Edit|Write)',
      '[](Edit)\\1|apply_patch|Edit|Write',
      '[]|apply_patch|Edit|Write|]',
      '[[a]|apply_patch|Edit|Write',
      '\\Q|apply_patch|Edit|Write',
      '\\E|apply_patch|Edit|Write',
      '\\0|apply_patch|Edit|Write',
      '\\cA|apply_patch|Edit|Write',
      '[\\Q]|apply_patch|Edit|Write',
      '[\\0]|apply_patch|Edit|Write',
      '[\\1]|apply_patch|Edit|Write',
      '[\\k]|apply_patch|Edit|Write',
      '[\\b]|apply_patch|Edit|Write',
      '[\\B]|apply_patch|Edit|Write',
      '[\\A]|apply_patch|Edit|Write',
      '[\\z]|apply_patch|Edit|Write',
      '[\\Z]|apply_patch|Edit|Write',
      '\\q|apply_patch|Edit|Write',
      '\\u|apply_patch|Edit|Write',
      '\\u12|apply_patch|Edit|Write',
      '\\uD800|apply_patch|Edit|Write',
      '\\x|apply_patch|Edit|Write',
      '\\x1|apply_patch|Edit|Write',
      '\\p|apply_patch|Edit|Write',
      '\\Z|apply_patch|Edit|Write',
      'a{,2}|apply_patch|Edit|Write',
      'a{3,1}|apply_patch|Edit|Write',
      '[\\d-z]|apply_patch|Edit|Write',
      '[a-\\d]|apply_patch|Edit|Write',
    ]) {
      const invalidMatcherCodex = JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              matcher: badMatcher,
              hooks: [{ type: 'command', command: codexHookCommand('guard'), timeout: 10 }],
            },
          ],
          PostToolUse: [
            {
              matcher: CODEX_TOOL_MATCHER,
              hooks: [{ type: 'command', command: codexHookCommand('after-edit'), timeout: 30 }],
            },
          ],
          Stop: [{ hooks: [{ type: 'command', command: codexHookCommand('stop'), timeout: 120 }] }],
        },
      });
      expect(checkCodexHooksContent(invalidMatcherCodex)).toEqual([
        adapterMissingProblem(CODEX_HOOKS_PATH, `hooks.PreToolUse (${codexHookCommand('guard')})`),
      ]);
    }

    // Accept split groups and omitted matcher
    const splitCodex = JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: 'apply_patch',
            hooks: [{ type: 'command', command: codexHookCommand('guard') }],
          },
          {
            matcher: 'Edit|Write',
            hooks: [{ type: 'command', command: codexHookCommand('guard') }],
          },
        ],
        PostToolUse: [{ hooks: [{ type: 'command', command: codexHookCommand('after-edit') }] }],
        Stop: [{ hooks: [{ type: 'command', command: codexHookCommand('stop') }] }],
      },
    });
    expect(checkCodexHooksContent(splitCodex)).toEqual([]);
  });
});

describe('Codex apply_patch and target path extraction', () => {
  it('parses Add, Update, Delete, Move headers with CRLF, whitespace, empty, and duplicates', () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File:  src/new.ts  ',
      '+*** Add File: ignored/in-hunk.ts',
      '*** Update File: docs/policies/registry.json',
      '*** Move to: docs/policies/moved.json',
      '*** Delete File:   ',
      '*** Delete File: old/file.md',
      '*** Update File: src/new.ts',
      '*** End Patch',
    ].join('\r\n');
    expect(extractApplyPatchPaths(patch)).toEqual([
      'src/new.ts',
      'docs/policies/registry.json',
      'docs/policies/moved.json',
      'old/file.md',
    ]);

    // Leading spaces outside hunk, quoted paths, standalone \r line endings, while ignoring indented lines inside @@ hunks
    const variantPatch = [
      ' *** Begin Patch',
      ' *** Update File: "AGENTS.md"',
      '@@',
      ' *** Update File: ignored-hunk-context.md',
      '+*** Add File: ignored-added.md',
      '*** End of File',
      "\t*** Delete File: 'CLAUDE.md'",
      '*** Add File: ""',
      '*** Add File: a',
      '*** End Patch',
    ].join('\r');
    expect(extractApplyPatchPaths(variantPatch)).toEqual([
      '"AGENTS.md"',
      'AGENTS.md',
      "'CLAUDE.md'",
      'CLAUDE.md',
      '""',
      'a',
    ]);
  });

  it('extracts target paths from apply_patch payloads and Edit/Write payloads', () => {
    expect(extractCodexTargetPaths({})).toEqual([]);
    expect(
      extractCodexTargetPaths({
        tool_name: 'apply_patch',
        tool_input: '*** Begin Patch\n*** Update File: AGENTS.md\n*** End Patch',
      }),
    ).toEqual(['AGENTS.md']);
    expect(
      extractCodexTargetPaths({
        tool_name: 'Shell',
        tool_input: '*** Update File: ignored.md',
      }),
    ).toEqual([]);
    expect(
      extractCodexTargetPaths({
        tool_name: 'apply_patch',
        tool_input: {
          patch: '*** Add File: a.md\n*** Update File: b.md',
          input: '*** Update File: b.md\n*** Delete File: c.md',
        },
      }),
    ).toEqual(['a.md', 'b.md', 'c.md']);
    expect(
      extractCodexTargetPaths({
        tool_name: 'Bash',
        tool_input: {
          command: "apply_patch <<'EOF'\n*** Update File: .codex/hooks.json\nEOF",
        },
      }),
    ).toEqual(['.codex/hooks.json']);
    expect(
      extractAgentTargetPaths('codex', {
        tool_name: 'Edit',
        tool_input: { file_path: 'docs/a.md', path: 'docs/b.md' },
      }),
    ).toEqual(['docs/a.md', 'docs/b.md']);
  });

  it('formats Codex guard deny response with exitCode 2, empty stdout, guidance, and no ask', () => {
    const res = formatCodexGuardDeny(['tooling/doc-harness/dh.mjs']);
    expect(res.exitCode).toBe(2);
    expect(res.stdout).toBe('');
    expect(res.stderr).toContain('tooling/doc-harness/dh.mjs');
    expect(res.stderr).toContain(HOOK_DENY_GUIDANCE);
    expect(res.stderr.endsWith('\n')).toBe(true);
    expect(res.stderr.toLowerCase()).not.toContain('ask');
    expect(formatGuardProtectedResponse('codex', ['AGENTS.md'])).toEqual(
      formatCodexGuardDeny(['AGENTS.md']),
    );
  });
});
