import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HtmlRenderer, Parser } from 'commonmark';
import MarkdownIt from 'markdown-it';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLAUDE_ASK_LINE,
  CLAUDE_MD_PATH,
  CLAUDE_REQUIRED_TOOLS,
  CLAUDE_SETTINGS_PATH,
  CLAUDE_SKILLS_DIR,
  CLAUDE_TOOL_MATCHER,
  HOOK_TIMEOUT_SECONDS,
  adapterMissingProblem,
  allAdapterTextFiles,
  checkClaudeMdContent,
  checkClaudeSettingsContent,
  claudeAdapterFiles,
  claudeHookCommand,
  claudeMdContent,
  claudeSettingsContent,
  claudeSkillLinkPath,
  claudeSkillLinkTarget,
  claudeSkillNames,
  extractAgentTargetPaths,
  extractClaudeTargetPaths,
  extractToolInputFilePaths,
  formatClaudeGuardAsk,
  formatGuardProtectedResponse,
  hasRequiredHook,
  installClaudeSkillLinks,
  isAgentName,
  isHookSubcommand,
  matcherCoversTools,
  skillFilesFor,
} from '../../src/adapters/index.ts';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dh-adapter-claude-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('common adapter utilities and index exports', () => {
  it('validates agent names and hook subcommands', () => {
    expect(isAgentName('claude')).toBe(true);
    expect(isAgentName('codex')).toBe(true);
    expect(isAgentName('gemini')).toBe(true);
    expect(isAgentName('cursor')).toBe(false);

    expect(isHookSubcommand('guard')).toBe(true);
    expect(isHookSubcommand('after-edit')).toBe(true);
    expect(isHookSubcommand('stop')).toBe(true);
    expect(isHookSubcommand('check')).toBe(false);
  });

  it('extracts tool input paths and deduplicates preserving order', () => {
    expect(extractToolInputFilePaths(null, ['file_path'])).toEqual([]);
    expect(extractToolInputFilePaths(['a.md'], ['file_path'])).toEqual([]);
    expect(
      extractToolInputFilePaths(
        { file_path: 'a.md', path: 'a.md', notebook_path: '   ', alt: 123 },
        ['file_path', 'path', 'notebook_path', 'alt'],
      ),
    ).toEqual(['a.md']);
  });

  it('checks regex matcher coverage, agent wildcards, Gemini /pattern/, Codex Rust regex, and malformed matchers', () => {
    expect(matcherCoversTools(CLAUDE_TOOL_MATCHER, CLAUDE_REQUIRED_TOOLS)).toBe(true);
    expect(matcherCoversTools('.*', CLAUDE_REQUIRED_TOOLS)).toBe(true);
    expect(matcherCoversTools('*', CLAUDE_REQUIRED_TOOLS, 'claude')).toBe(true);
    expect(matcherCoversTools('', CLAUDE_REQUIRED_TOOLS, 'claude')).toBe(true);
    expect(matcherCoversTools(undefined, CLAUDE_REQUIRED_TOOLS, 'claude')).toBe(true);
    expect(
      matcherCoversTools('Edit|Write|MultiEdit|NotebookEdit|Bash', CLAUDE_REQUIRED_TOOLS),
    ).toBe(true);
    expect(matcherCoversTools('Edit|Write', CLAUDE_REQUIRED_TOOLS)).toBe(false);
    expect(matcherCoversTools('   ', CLAUDE_REQUIRED_TOOLS)).toBe(false);
    expect(matcherCoversTools(42, CLAUDE_REQUIRED_TOOLS)).toBe(false);
    expect(matcherCoversTools('[invalid', CLAUDE_REQUIRED_TOOLS)).toBe(false);

    // Gemini /pattern/ and wildcard
    expect(matcherCoversTools('/write_file|replace/', ['write_file', 'replace'], 'gemini')).toBe(
      true,
    );
    expect(matcherCoversTools('*', ['write_file', 'replace'], 'gemini')).toBe(true);
    expect(matcherCoversTools('/write_file|replace/', ['write_file', 'replace'], 'claude')).toBe(
      false,
    );

    // Unbalanced ')' syntax errors must be rejected before ^(?:...)$ wrapping across all dialects
    expect(
      matcherCoversTools(
        'x)|(?:Edit|Write|MultiEdit|NotebookEdit',
        CLAUDE_REQUIRED_TOOLS,
        'claude',
      ),
    ).toBe(false);
    expect(
      matcherCoversTools('x)|(?:apply_patch|Edit|Write', ['apply_patch', 'Edit', 'Write'], 'codex'),
    ).toBe(false);
    expect(
      matcherCoversTools('/x)|(?:write_file|replace/', ['write_file', 'replace'], 'gemini'),
    ).toBe(false);

    // Codex Rust regex: rejects *, lookarounds, backreferences, JS []/[^], unclosed '['; allows valid classes
    expect(matcherCoversTools('*', ['apply_patch', 'Edit', 'Write'], 'codex')).toBe(false);
    expect(
      matcherCoversTools('(?<=^)apply_patch|Edit|Write', ['apply_patch', 'Edit', 'Write'], 'codex'),
    ).toBe(false);
    expect(
      matcherCoversTools('(?=apply_patch).*|Edit|Write', ['apply_patch', 'Edit', 'Write'], 'codex'),
    ).toBe(false);
    expect(matcherCoversTools('(?!Bash).*', ['apply_patch', 'Edit', 'Write'], 'codex')).toBe(false);
    expect(
      matcherCoversTools('(?<!x)apply_patch|Edit|Write', ['apply_patch', 'Edit', 'Write'], 'codex'),
    ).toBe(false);
    expect(matcherCoversTools('(Edit)\\1', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('(?<t>Edit)\\k<t>', ['Edit'], 'codex')).toBe(false);
    expect(
      matcherCoversTools(
        '[]|(?=^)(?:apply_patch|Edit|Write)',
        ['apply_patch', 'Edit', 'Write'],
        'codex',
      ),
    ).toBe(false);
    expect(
      matcherCoversTools(
        '[^]|(?<=^)(?:apply_patch|Edit|Write)',
        ['apply_patch', 'Edit', 'Write'],
        'codex',
      ),
    ).toBe(false);
    expect(
      matcherCoversTools(
        '[](Edit)\\1|apply_patch|Edit|Write',
        ['apply_patch', 'Edit', 'Write'],
        'codex',
      ),
    ).toBe(false);
    expect(
      matcherCoversTools('[]|apply_patch|Edit|Write|]', ['apply_patch', 'Edit', 'Write'], 'codex'),
    ).toBe(false);
    expect(matcherCoversTools('[]a]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[^]a]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[abc', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[[a]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[a[b]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\0|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\0]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\cA|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\cA]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\Q|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\Q]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\E|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\E]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\1]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\k]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\b]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\B]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\A]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\z]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\Z]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\q|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\u|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\u12|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\uD800|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\u{41}|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\x|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\x1|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\x{41}|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\p|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\p{L}|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\P{L}|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('\\Z|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('a{,2}|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('a{3,1}|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('a{}|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('a{foo}|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('a{2|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('a{1,2,3}|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('a{99999999999}|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('a{1,99999999999}|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\d-z]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[a-\\d]|Edit', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('Edit\\', ['Edit'], 'codex')).toBe(false);
    expect(matcherCoversTools('[\\[]|Edit', ['Edit'], 'codex')).toBe(true);
    expect(matcherCoversTools('\\x00|Edit', ['Edit'], 'codex')).toBe(true);
    expect(matcherCoversTools('\\u0041|Edit', ['Edit'], 'codex')).toBe(true);
    expect(matcherCoversTools('[\\x41\\u0042\\t\\n\\r\\v\\f\\d-]|Edit', ['Edit'], 'codex')).toBe(
      true,
    );
    expect(matcherCoversTools('[-\\d]|Edit', ['Edit'], 'codex')).toBe(true);
    expect(matcherCoversTools('\\bEdit\\b', ['Edit'], 'codex')).toBe(true);
    expect(matcherCoversTools('\\B|Edit', ['Edit'], 'codex')).toBe(true);
    expect(matcherCoversTools('\\A|Edit', ['Edit'], 'codex')).toBe(true);
    expect(matcherCoversTools('\\z|Edit', ['Edit'], 'codex')).toBe(true);
    expect(matcherCoversTools('E{1}d{1,}i{1,2}t', ['Edit'], 'codex')).toBe(true);
    expect(matcherCoversTools('\\t\\n\\r\\v\\f\\d\\D\\s\\S\\w\\W|Edit', ['Edit'], 'codex')).toBe(
      true,
    );
    expect(
      matcherCoversTools('(?:apply_patch|Edit|Write)', ['apply_patch', 'Edit', 'Write'], 'codex'),
    ).toBe(true);
    expect(
      matcherCoversTools('[a-z_]+|Edit|Write', ['apply_patch', 'Edit', 'Write'], 'codex'),
    ).toBe(true);
    expect(matcherCoversTools('[\\]a]|Edit', ['Edit'], 'codex')).toBe(true);
    expect(matcherCoversTools('[^\\]a]|Edit', ['Edit'], 'codex')).toBe(true);
    expect(matcherCoversTools('Edit\\|Write|Write', ['Write'], 'codex')).toBe(true);
  });

  it('cross-validates Codex Rust regex compatibility against rg --no-pcre2 when rg is available', () => {
    const versionCheck = spawnSync('rg', ['--version'], { encoding: 'utf8' });
    if (versionCheck.error !== undefined || versionCheck.status !== 0) {
      return;
    }

    const mustRejectInBoth = [
      '[\\1]|Edit',
      '[\\k]|Edit',
      '[\\b]|Edit',
      '[\\B]|Edit',
      '[\\A]|Edit',
      '[\\z]|Edit',
      '[\\Z]|Edit',
      '\\q|Edit',
      '\\u|Edit',
      '\\u12|Edit',
      '\\uD800|Edit',
      '\\x|Edit',
      '\\x1|Edit',
      '\\p|Edit',
      '\\Z|Edit',
      'a{,2}|Edit',
      'a{3,1}|Edit',
      'a{}|Edit',
      'a{foo}|Edit',
      'a{2|Edit',
      'a{1,2,3}|Edit',
      'a{99999999999}|Edit',
      '[\\d-z]|Edit',
      '[a-\\d]|Edit',
    ];
    for (const pattern of mustRejectInBoth) {
      expect(matcherCoversTools(pattern, ['Edit'], 'codex'), `matcher reject: ${pattern}`).toBe(
        false,
      );
      const rg = spawnSync('rg', ['--no-pcre2', '-U', '--', pattern], {
        input: 'Edit\n',
        encoding: 'utf8',
      });
      expect(rg.status, `rg reject: ${pattern}`).toBe(2);
    }

    const mustAcceptInBoth = [
      'apply_patch|Edit|Write',
      '(?:apply_patch|Edit|Write)',
      '[a-z_]+|Edit|Write',
      '\\x41|Edit',
      '\\u0041|Edit',
      '\\bEdit\\b',
      'E{1}d{1,}i{1,2}t',
      '[\\d-]|Edit',
      '[-\\d]|Edit',
      '[\\[]|Edit',
      '[\\]a]|Edit',
    ];
    for (const pattern of mustAcceptInBoth) {
      expect(matcherCoversTools(pattern, ['Edit'], 'codex'), `matcher accept: ${pattern}`).toBe(
        true,
      );
      const rg = spawnSync('rg', ['--no-pcre2', '-U', '--', pattern], {
        input: 'Edit\n',
        encoding: 'utf8',
      });
      expect(rg.status, `rg accept: ${pattern}`).not.toBe(2);
    }
  });

  it('validates required hooks across edge-case shapes, split groups, timeout, async, and Stop matchers', () => {
    const req = { event: 'Stop', command: 'echo ok' };
    expect(hasRequiredHook(null, req)).toBe(false);
    expect(hasRequiredHook({ Stop: 'not-array' }, req)).toBe(false);
    expect(hasRequiredHook({ Stop: ['not-obj'] }, req)).toBe(false);
    expect(hasRequiredHook({ Stop: [{ hooks: 'not-array' }] }, req)).toBe(false);
    expect(
      hasRequiredHook(
        { Stop: [{ hooks: ['not-an-entry', { type: 'prompt', command: 'echo ok' }] }] },
        req,
      ),
    ).toBe(false);
    expect(
      hasRequiredHook(
        { Stop: [{ hooks: [{ type: 'command', command: 'echo ok' }] }] },
        {
          event: 'Stop',
          command: 'echo ok',
          requiredTools: [],
        },
      ),
    ).toBe(true);
    // Stop matcher unrestricted vs restricted
    expect(
      hasRequiredHook(
        { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'echo ok' }] }] },
        req,
      ),
    ).toBe(true);
    expect(
      hasRequiredHook(
        { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo ok' }] }] },
        req,
      ),
    ).toBe(true);
    expect(
      hasRequiredHook(
        { Stop: [{ matcher: '.*', hooks: [{ type: 'command', command: 'echo ok' }] }] },
        req,
      ),
    ).toBe(true);
    expect(
      hasRequiredHook(
        { Stop: [{ matcher: '/.*/', hooks: [{ type: 'command', command: 'echo ok' }] }] },
        { ...req, dialect: 'gemini' },
      ),
    ).toBe(true);
    expect(
      hasRequiredHook(
        { Stop: [{ matcher: 'never_matches', hooks: [{ type: 'command', command: 'echo ok' }] }] },
        req,
      ),
    ).toBe(false);
    expect(
      hasRequiredHook(
        { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo ok' }] }] },
        { ...req, dialect: 'codex' },
      ),
    ).toBe(false);

    // Split groups union coverage
    const splitReq = {
      event: 'PreToolUse',
      command: 'echo guard',
      requiredTools: CLAUDE_REQUIRED_TOOLS,
      dialect: 'claude' as const,
    };
    expect(
      hasRequiredHook(
        {
          PreToolUse: [
            { matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'echo guard' }] },
            {
              matcher: 'MultiEdit|NotebookEdit',
              hooks: [{ type: 'command', command: 'echo guard' }],
            },
          ],
        },
        splitReq,
      ),
    ).toBe(true);
    // Split group with invalid entry fails
    expect(
      hasRequiredHook(
        {
          PreToolUse: [
            { matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'echo guard' }] },
            {
              matcher: 'MultiEdit|NotebookEdit',
              hooks: [{ type: 'command', command: 'echo guard', async: true }],
            },
          ],
        },
        splitReq,
      ),
    ).toBe(false);
  });

  it('combines all adapter text files sorted by key', () => {
    const files = allAdapterTextFiles();
    expect(Object.keys(files)).toEqual([
      '.claude/settings.json',
      '.codex/hooks.json',
      '.gemini/settings.json',
      'CLAUDE.md',
    ]);
  });
});

describe('Claude adapter generation and skill links', () => {
  it('generates CLAUDE.md and .claude/settings.json with seconds timeouts', () => {
    expect(claudeMdContent()).toBe(`@AGENTS.md\n\n${CLAUDE_ASK_LINE}\n`);
    expect(claudeHookCommand('guard')).toBe(
      'node "$CLAUDE_PROJECT_DIR/tooling/doc-harness/dh.mjs" hook guard --agent claude',
    );
    expect(claudeHookCommand('after-edit')).toBe(
      'node "$CLAUDE_PROJECT_DIR/tooling/doc-harness/dh.mjs" hook after-edit --agent claude',
    );
    expect(claudeHookCommand('stop')).toBe(
      'node "$CLAUDE_PROJECT_DIR/tooling/doc-harness/dh.mjs" hook stop --agent claude',
    );

    const raw = claudeSettingsContent();
    expect(raw.endsWith('\n')).toBe(true);
    const parsed: unknown = JSON.parse(raw);
    expect(parsed).toEqual({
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
    });
    expect(claudeAdapterFiles()).toEqual({
      [CLAUDE_MD_PATH]: claudeMdContent(),
      [CLAUDE_SETTINGS_PATH]: raw,
    });
  });

  it('derives sorted dh-* skill names, link paths, targets, and skill files', () => {
    const names = claudeSkillNames();
    expect(names).toEqual([
      'dh-change',
      'dh-check',
      'dh-close',
      'dh-decide',
      'dh-implement',
      'dh-run',
      'dh-sync-docs',
    ]);
    expect(claudeSkillLinkTarget('dh-check')).toBe('../../.agents/skills/dh-check');
    expect(claudeSkillLinkPath('dh-check')).toBe(`${CLAUDE_SKILLS_DIR}/dh-check`);
    const files = skillFilesFor('dh-check');
    expect(Object.keys(files)).toContain('SKILL.md');
    expect(skillFilesFor('dh-nonexistent')).toEqual({});
  });

  it('installs relative symlinks under .claude/skills by default', () => {
    const dir = createTempDir();
    installClaudeSkillLinks(dir);
    for (const skillName of claudeSkillNames()) {
      const fullPath = join(dir, claudeSkillLinkPath(skillName));
      expect(lstatSync(fullPath).isSymbolicLink()).toBe(true);
      expect(readlinkSync(fullPath)).toBe(claudeSkillLinkTarget(skillName));
    }
  });

  it('falls back to copying embedded skill files when symlink creation fails', () => {
    const dir = createTempDir();
    installClaudeSkillLinks(dir, {
      symlink: () => {
        throw new Error('EPERM: symlink not permitted');
      },
    });
    for (const skillName of claudeSkillNames()) {
      const fullPath = join(dir, claudeSkillLinkPath(skillName));
      expect(lstatSync(fullPath).isDirectory()).toBe(true);
      expect(lstatSync(fullPath).isSymbolicLink()).toBe(false);
      for (const [relFile, expectedContent] of Object.entries(skillFilesFor(skillName))) {
        expect(readFileSync(join(fullPath, relFile), 'utf8')).toBe(expectedContent);
      }
    }
  });
});

describe('Claude adapter validation', () => {
  it('validates CLAUDE.md leading plain-text header rule across line endings, headings, and trailing freeform content', () => {
    const bothMissing = [
      adapterMissingProblem(CLAUDE_MD_PATH, '@AGENTS.md'),
      adapterMissingProblem(CLAUDE_MD_PATH, CLAUDE_ASK_LINE),
    ];

    expect(checkClaudeMdContent(claudeMdContent())).toEqual([]);
    expect(checkClaudeMdContent(`@AGENTS.md  \r\n${CLAUDE_ASK_LINE}\t\r\n추가 지시\r\n`)).toEqual(
      [],
    );
    expect(checkClaudeMdContent(`@AGENTS.md\r${CLAUDE_ASK_LINE}\r`)).toEqual([]);
    expect(checkClaudeMdContent(`${CLAUDE_ASK_LINE}\n\n@AGENTS.md\n`)).toEqual([]);
    expect(
      checkClaudeMdContent(`# CLAUDE.md\n\n@AGENTS.md\n\n## 안내\n${CLAUDE_ASK_LINE}\n`),
    ).toEqual([]);
    expect(checkClaudeMdContent(`${CLAUDE_ASK_LINE}\n`)).toEqual([
      adapterMissingProblem(CLAUDE_MD_PATH, '@AGENTS.md'),
    ]);
    expect(checkClaudeMdContent('@AGENTS.md\n')).toEqual([
      adapterMissingProblem(CLAUDE_MD_PATH, CLAUDE_ASK_LINE),
    ]);
    expect(checkClaudeMdContent('')).toEqual(bothMissing);

    // Reject UTF-8 BOM, leading indentation, disallowed heading characters, Setext underlines, GFM table delimiters, and lines after non-header blocks
    expect(checkClaudeMdContent(`\uFEFF@AGENTS.md\n${CLAUDE_ASK_LINE}\n`)).toEqual(bothMissing);
    expect(checkClaudeMdContent(` @AGENTS.md\n${CLAUDE_ASK_LINE}\n`)).toEqual(bothMissing);
    expect(checkClaudeMdContent(`  @AGENTS.md\n  ${CLAUDE_ASK_LINE}\n`)).toEqual(bothMissing);
    expect(checkClaudeMdContent(`    @AGENTS.md\n\t${CLAUDE_ASK_LINE}\n`)).toEqual(bothMissing);
    expect(checkClaudeMdContent(`# <title>\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n`)).toEqual(
      bothMissing,
    );
    expect(checkClaudeMdContent(`# \`code\`\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n`)).toEqual(
      bothMissing,
    );
    expect(checkClaudeMdContent(`# a~b\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n`)).toEqual(bothMissing);
    expect(checkClaudeMdContent(`# [link]\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n`)).toEqual(bothMissing);
    expect(checkClaudeMdContent(`# a|b\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n`)).toEqual(bothMissing);
    expect(checkClaudeMdContent(`# a\\b\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n`)).toEqual(bothMissing);
    expect(checkClaudeMdContent(`# a\x01b\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n`)).toEqual(bothMissing);
    expect(checkClaudeMdContent(`@AGENTS.md\n---\n${CLAUDE_ASK_LINE}\n`)).toEqual(bothMissing);
    expect(checkClaudeMdContent(`@AGENTS.md\n\n${CLAUDE_ASK_LINE}\n===\n`)).toEqual([
      adapterMissingProblem(CLAUDE_MD_PATH, CLAUDE_ASK_LINE),
    ]);
    expect(checkClaudeMdContent(`@AGENTS.md\n${CLAUDE_ASK_LINE}\nfoo\n---\n`)).toEqual(bothMissing);
    expect(checkClaudeMdContent(`@AGENTS.md\n:---\n${CLAUDE_ASK_LINE}\n`)).toEqual(bothMissing);
    expect(checkClaudeMdContent(`@AGENTS.md\n\n${CLAUDE_ASK_LINE}\n| --- |\n`)).toEqual([
      adapterMissingProblem(CLAUDE_MD_PATH, CLAUDE_ASK_LINE),
    ]);
    expect(checkClaudeMdContent(`추가 지시\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n`)).toEqual(
      bothMissing,
    );
    expect(checkClaudeMdContent(`<!--\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n-->\n`)).toEqual(
      bothMissing,
    );
    expect(checkClaudeMdContent(`\`\`\`md\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n\`\`\`\n`)).toEqual(
      bothMissing,
    );
    expect(checkClaudeMdContent(`[x]:\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n`)).toEqual(bothMissing);

    // Everything below the two leading required lines is freely allowed (zero false positives)
    expect(
      checkClaudeMdContent(
        [
          '# CLAUDE.md',
          '',
          '@AGENTS.md',
          '',
          CLAUDE_ASK_LINE,
          '',
          '<!-- arbitrary comment -->',
          '<div>',
          '<!--',
          '-->',
          '<div title="<!--">ok</div>',
          '</pre>',
          '![alt',
          'body',
          '][undef]',
          '```html',
          '<!-- unclosed inside fence',
          '```',
          '| col1 | col2 |',
          '| --- | --- |',
          '| a | b |',
          '[ok-ref]: https://example.com',
          '',
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('validates .claude/settings.json and allows extra project settings', () => {
    expect(checkClaudeSettingsContent(claudeSettingsContent())).toEqual([]);

    const withExtras = JSON.stringify(
      {
        permissions: { allow: ['Bash(pnpm test)'] },
        hooks: {
          PreToolUse: [
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo project' }] },
            {
              matcher: 'Edit|Write|MultiEdit|NotebookEdit|ExtraTool',
              hooks: [
                { type: 'command', command: 'echo other' },
                { type: 'command', command: claudeHookCommand('guard'), timeout: 15 },
              ],
            },
          ],
          PostToolUse: [
            {
              matcher: '.*',
              hooks: [{ type: 'command', command: claudeHookCommand('after-edit') }],
            },
          ],
          Stop: [{ hooks: [{ type: 'command', command: claudeHookCommand('stop') }] }],
          Notification: [{ hooks: [{ type: 'command', command: 'echo notify' }] }],
        },
      },
      null,
      2,
    );
    expect(checkClaudeSettingsContent(withExtras)).toEqual([]);
  });

  it('reports invalid JSON and missing hooks in .claude/settings.json', () => {
    expect(checkClaudeSettingsContent('{not json')).toEqual([
      adapterMissingProblem(CLAUDE_SETTINGS_PATH, '유효한 JSON 객체'),
    ]);
    expect(checkClaudeSettingsContent('[]')).toEqual([
      adapterMissingProblem(CLAUDE_SETTINGS_PATH, '유효한 JSON 객체'),
    ]);

    const incomplete = JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: 'Edit|Write',
            hooks: [{ type: 'command', command: claudeHookCommand('guard') }],
          },
        ],
        PostToolUse: [
          {
            matcher: CLAUDE_TOOL_MATCHER,
            hooks: [{ type: 'command', command: 'wrong command' }],
          },
        ],
      },
    });
    const problems = checkClaudeSettingsContent(incomplete);
    expect(problems).toEqual([
      adapterMissingProblem(
        CLAUDE_SETTINGS_PATH,
        `hooks.PreToolUse (${claudeHookCommand('guard')})`,
      ),
      adapterMissingProblem(
        CLAUDE_SETTINGS_PATH,
        `hooks.PostToolUse (${claudeHookCommand('after-edit')})`,
      ),
      adapterMissingProblem(CLAUDE_SETTINGS_PATH, `hooks.Stop (${claudeHookCommand('stop')})`),
    ]);

    // Reject duplicate JSON keys at top-level and nested depths
    const validSettingsBody = claudeSettingsContent().trim().slice(1);
    expect(checkClaudeSettingsContent(`{"hooks": {}, ${validSettingsBody}`)).toEqual([
      adapterMissingProblem(CLAUDE_SETTINGS_PATH, '유효한 JSON 객체'),
    ]);
    expect(
      checkClaudeSettingsContent(
        `{"hooks":{"PreToolUse":[{"matcher":"*","hooks":[{"type":"command","command":"echo fake","command":${JSON.stringify(claudeHookCommand('guard'))}}]}]}}`,
      ),
    ).toEqual([adapterMissingProblem(CLAUDE_SETTINGS_PATH, '유효한 JSON 객체')]);

    // Reject disableAllHooks: true or non-boolean schema violations (null, "false", "true"), async: true, invalid timeout, unbalanced ')', and restricted Stop matcher
    for (const invalidDisable of ['true', 'null', '"false"', '"true"', '0']) {
      expect(
        checkClaudeSettingsContent(`{"disableAllHooks": ${invalidDisable}, ${validSettingsBody}`),
      ).toContainEqual(
        adapterMissingProblem(CLAUDE_SETTINGS_PATH, 'disableAllHooks (false 또는 미지정)'),
      );
    }
    expect(checkClaudeSettingsContent(`{"disableAllHooks": false, ${validSettingsBody}`)).toEqual(
      [],
    );

    const unbalancedClaude = JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: 'x)|(?:Edit|Write|MultiEdit|NotebookEdit',
            hooks: [{ type: 'command', command: claudeHookCommand('guard'), timeout: 10 }],
          },
        ],
        PostToolUse: [
          {
            matcher: CLAUDE_TOOL_MATCHER,
            hooks: [{ type: 'command', command: claudeHookCommand('after-edit'), timeout: 30 }],
          },
        ],
        Stop: [
          {
            hooks: [{ type: 'command', command: claudeHookCommand('stop'), timeout: 120 }],
          },
        ],
      },
    });
    expect(checkClaudeSettingsContent(unbalancedClaude)).toEqual([
      adapterMissingProblem(
        CLAUDE_SETTINGS_PATH,
        `hooks.PreToolUse (${claudeHookCommand('guard')})`,
      ),
    ]);

    const badEntries = JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: CLAUDE_TOOL_MATCHER,
            hooks: [{ type: 'command', command: claudeHookCommand('guard'), async: true }],
          },
        ],
        PostToolUse: [
          {
            matcher: CLAUDE_TOOL_MATCHER,
            hooks: [{ type: 'command', command: claudeHookCommand('after-edit'), timeout: -1 }],
          },
        ],
        Stop: [
          {
            matcher: 'never_matches',
            hooks: [{ type: 'command', command: claudeHookCommand('stop'), timeout: 120 }],
          },
        ],
      },
    });
    expect(checkClaudeSettingsContent(badEntries)).toEqual([
      adapterMissingProblem(
        CLAUDE_SETTINGS_PATH,
        `hooks.PreToolUse (${claudeHookCommand('guard')})`,
      ),
      adapterMissingProblem(
        CLAUDE_SETTINGS_PATH,
        `hooks.PostToolUse (${claudeHookCommand('after-edit')})`,
      ),
      adapterMissingProblem(CLAUDE_SETTINGS_PATH, `hooks.Stop (${claudeHookCommand('stop')})`),
    ]);

    // Accept wildcard "*" / omitted matcher and split groups
    const splitAndWildcard = JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: 'Edit|Write',
            hooks: [{ type: 'command', command: claudeHookCommand('guard'), timeout: 10 }],
          },
          {
            matcher: 'MultiEdit|NotebookEdit',
            hooks: [{ type: 'command', command: claudeHookCommand('guard'), timeout: 10 }],
          },
        ],
        PostToolUse: [
          {
            matcher: '*',
            hooks: [{ type: 'command', command: claudeHookCommand('after-edit'), timeout: 30 }],
          },
        ],
        Stop: [
          {
            matcher: '',
            hooks: [{ type: 'command', command: claudeHookCommand('stop'), timeout: 120 }],
          },
        ],
      },
    });
    expect(checkClaudeSettingsContent(splitAndWildcard)).toEqual([]);
  });
});

describe('Claude hook input extraction and guard output', () => {
  it('extracts file_path, notebook_path, and MultiEdit edits[].file_path deduplicated', () => {
    expect(extractClaudeTargetPaths({})).toEqual([]);
    expect(
      extractClaudeTargetPaths({
        tool_name: 'Edit',
        tool_input: { file_path: 'docs/policies/registry.json' },
      }),
    ).toEqual(['docs/policies/registry.json']);
    expect(
      extractClaudeTargetPaths({
        tool_name: 'NotebookEdit',
        tool_input: { notebook_path: 'notebooks/demo.ipynb' },
      }),
    ).toEqual(['notebooks/demo.ipynb']);
    expect(
      extractAgentTargetPaths('claude', {
        tool_name: 'MultiEdit',
        tool_input: {
          file_path: 'a.md',
          edits: [
            { file_path: 'b.md', old_string: 'x', new_string: 'y' },
            { file_path: 'a.md', old_string: '1', new_string: '2' },
            { file_path: '   ' },
            { old_string: 'no-path' },
            'invalid-entry',
          ],
        },
      }),
    ).toEqual(['a.md', 'b.md']);
  });

  it('formats Claude guard ask response as single-line JSON on stdout with exitCode 0', () => {
    const res = formatClaudeGuardAsk(['AGENTS.md', 'CLAUDE.md']);
    expect(res.exitCode).toBe(0);
    expect(res.stderr).toBe('');
    expect(res.stdout.endsWith('\n')).toBe(true);
    expect(res.stdout.trimEnd().includes('\n')).toBe(false);
    expect(JSON.parse(res.stdout)).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: '보호 경로 편집: 사용자 확인이 필요하다 (AGENTS.md, CLAUDE.md)',
      },
    });
    expect(formatGuardProtectedResponse('claude', ['AGENTS.md'])).toEqual(
      formatClaudeGuardAsk(['AGENTS.md']),
    );
  });
});

function stripHtml5Comments(html: string): string {
  let out = '';
  let i = 0;
  while (i < html.length) {
    if (html.startsWith('<!--', i)) {
      const body = i + 4;
      if (html.startsWith('>', body)) {
        i = body + 1;
      } else if (html.startsWith('->', body)) {
        i = body + 2;
      } else {
        const ends = [html.indexOf('-->', body), html.indexOf('--!>', body)].filter(
          (at) => at >= 0,
        );
        if (ends.length === 0) return out;
        const end = Math.min(...ends);
        i = end + (html.startsWith('-->', end) ? 3 : 4);
      }
      continue;
    }
    if (html.charAt(i) === '<' && /^<[A-Za-z/]/.test(html.slice(i, i + 2))) {
      // Skip tag including quoted attribute values so `title="<!--"` is not misread as a comment.
      let j = i + 1;
      let quote: '"' | "'" | null = null;
      while (j < html.length) {
        const ch = html.charAt(j);
        if (quote !== null) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '>') {
          j += 1;
          break;
        }
        j += 1;
      }
      out += html.slice(i, j);
      i = j;
      continue;
    }
    out += html.charAt(i);
    i += 1;
  }
  return out;
}

function commonmarkVisibleParagraphHasBoth(doc: string): boolean {
  const parser = new Parser();
  const renderer = new HtmlRenderer();
  const tree = parser.parse(doc);
  const visibleLines = new Set<string>();
  let inParagraph = false;
  let imageDepth = 0;
  let buffer = '';

  const walker = tree.walker();
  for (let event = walker.next(); event !== null; event = walker.next()) {
    const { node, entering } = event;
    if (node.type === 'paragraph') {
      if (entering) {
        inParagraph = true;
        buffer = '';
      } else {
        for (const line of buffer.split('\n')) {
          visibleLines.add(line.trim());
        }
        inParagraph = false;
        buffer = '';
      }
      continue;
    }
    if (!inParagraph) continue;
    if (node.type === 'image') {
      if (entering) {
        imageDepth += 1;
        buffer += '\u0000';
      } else {
        imageDepth -= 1;
      }
      continue;
    }
    if (!entering || imageDepth > 0) continue;
    switch (node.type) {
      case 'text':
        buffer += node.literal ?? '';
        break;
      case 'softbreak':
      case 'linebreak':
        buffer += '\n';
        break;
      case 'code':
      case 'html_inline':
        buffer += '\u0000';
        break;
      default:
        break;
    }
  }

  const html = stripHtml5Comments(renderer.render(tree));
  return (
    visibleLines.has('@AGENTS.md') &&
    visibleLines.has(CLAUDE_ASK_LINE) &&
    html.includes('@AGENTS.md') &&
    html.includes(CLAUDE_ASK_LINE)
  );
}

const oracleMarkdownIt = new MarkdownIt({ html: true });

function markdownItVisibleParagraphHasBoth(doc: string): boolean {
  const tokens = oracleMarkdownIt.parse(doc, {});
  const visibleLines = new Set<string>();
  let inParagraph = false;

  for (const token of tokens) {
    if (token.type === 'paragraph_open') {
      inParagraph = true;
      continue;
    }
    if (token.type === 'paragraph_close') {
      inParagraph = false;
      continue;
    }
    if (inParagraph && token.type === 'inline') {
      let buffer = '';
      for (const child of token.children ?? []) {
        switch (child.type) {
          case 'text':
            buffer += child.content;
            break;
          case 'softbreak':
          case 'hardbreak':
            buffer += '\n';
            break;
          case 'code_inline':
          case 'html_inline':
          case 'image':
            buffer += '\u0000';
            break;
          default:
            break;
        }
      }
      for (const line of buffer.split('\n')) {
        visibleLines.add(line.trim());
      }
    }
  }

  const html = stripHtml5Comments(
    oracleMarkdownIt.renderer.render(tokens, oracleMarkdownIt.options, {}),
  );
  return (
    visibleLines.has('@AGENTS.md') &&
    visibleLines.has(CLAUDE_ASK_LINE) &&
    html.includes('@AGENTS.md') &&
    html.includes(CLAUDE_ASK_LINE)
  );
}

function makePrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

function pick<T>(rand: () => number, items: readonly T[]): T {
  const index = Math.floor(rand() * items.length);
  const item = items[index];
  if (item === undefined) throw new Error('empty pick list');
  return item;
}

describe('CLAUDE.md CommonMark & markdown-it oracle property tests', () => {
  const REQ_BOTH = `@AGENTS.md\n${CLAUDE_ASK_LINE}`;
  const REQ_SPACED = `@AGENTS.md\n\n${CLAUDE_ASK_LINE}`;

  it('rejects curated adversarial cases and accepts normal CLAUDE.md matrix matching both renderers', () => {
    const mustReject: readonly (readonly [string, string])[] = [
      // R4 Major #1: full reference link/image second [label] and Unicode case-fold (ß -> ss)
      [
        'full reference link second label',
        `[click][\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n]\n\n[\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n]: https://example.com\n`,
      ],
      [
        'full reference image second label',
        `![img][\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n]\n\n[\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n]: https://example.com/a.png\n`,
      ],
      [
        'unicode case-fold ß -> ss reference image',
        `![ß\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n]\n\n[ss\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n]: https://example.com/a.png\n`,
      ],
      // R4 Major #2: HTML block 1-5 unclosed <!-- and unclosed <style>/<script>/<textarea>
      ['pre block unclosed comment', `<pre>\n<!--\n</pre>\n\n${REQ_SPACED}\n`],
      ['comment closing line trailing unclosed comment', `<!-- a --> <!--\n${REQ_BOTH}\n`],
      ['PI closing line trailing unclosed comment', `<?xml ?> <!--\n${REQ_BOTH}\n`],
      ['single-line pre trailing unclosed comment', `<pre></pre> <!--\n${REQ_BOTH}\n`],
      ['unclosed inline style tag', `hello <style>\n\n${REQ_SPACED}\n`],
      ['div then unclosed style tag', `<div><style>\n\n${REQ_SPACED}\n`],
      ['unclosed script tag', `hello <script>\n\n${REQ_SPACED}\n`],
      ['unclosed textarea tag', `hello <textarea>\n\n${REQ_SPACED}\n`],
      // R4 Major #3: single-column GFM table, refdef followed by 2. list, 4-space second refdef
      ['single-column GFM table :---', `| a |\n:---\n${REQ_BOTH}\n`],
      [
        'refdef followed by 2. ordered list fence',
        `[x]: /url\n2. \`\`\`\n   @AGENTS.md\n   ${CLAUDE_ASK_LINE}\n   \`\`\`\n`,
      ],
      ['refdef followed by 4-space second refdef', `[a]: /url\n    [b]:\n${REQ_BOTH}\n`],
      // Leading plain-text rule invariants: BOM, indentation, Setext, GFM delimiter, fences, comments, containers
      ['UTF-8 BOM on first required line', `\uFEFF${REQ_BOTH}\n`],
      ['leading 1-space required line', ` @AGENTS.md\n${CLAUDE_ASK_LINE}\n`],
      ['leading 2-space required lines', `  @AGENTS.md\n  ${CLAUDE_ASK_LINE}\n`],
      ['1-space backtick fence', ` \`\`\`\n${REQ_BOTH}\n \`\`\`\n`],
      ['2-space backtick fence', `  \`\`\`md\n${REQ_BOTH}\n  \`\`\`\n`],
      ['3-space tilde fence', `   ~~~\n${REQ_BOTH}\n   ~~~\n`],
      ['unclosed indented fence', `  \`\`\`\n${REQ_BOTH}\n`],
      ['u2028 backtick fence', `\`\`\`\u2028\`\n${REQ_BOTH}\n\`\`\`\n`],
      ['list item fence', `- \`\`\`\n  @AGENTS.md\n  ${CLAUDE_ASK_LINE}\n  \`\`\`\n`],
      ['ordered list fence', `1. \`\`\`\n   @AGENTS.md\n   ${CLAUDE_ASK_LINE}\n   \`\`\`\n`],
      ['list item link ref def', `- [x]:\n  @AGENTS.md\n  ${CLAUDE_ASK_LINE}\n`],
      ['refdef inline comment label', `[<!-- c -->]:\n@AGENTS.md\n${CLAUDE_ASK_LINE}\n`],
      ['refdef multiline title inline comment', `[x]: /url "title\na <!-- c -->\n${REQ_BOTH}\n"\n`],
      ['multiline code span', `prefix \`code\n${REQ_BOTH}\n\`\n`],
      ['multiline inline link title', `[doc](https://example.com "t\n${REQ_BOTH}\n")\n`],
      ['multiline image alt', `![alt\n${REQ_BOTH}\n](https://example.com/a.png)\n`],
      ['html block type 1 style', `<style>\n${REQ_BOTH}\n</style>\n`],
      ['html block type 2 unclosed', `<!--\n${REQ_BOTH}\n`],
      ['html block type 3 PI', `<?xml\n${REQ_BOTH}\n?>\n`],
      ['html block type 4 decl', `<!DOCTYPE\n${REQ_BOTH}\n>\n`],
      ['html block type 5 CDATA', `<![CDATA[\n${REQ_BOTH}\n]]>\n`],
      ['html block type 6 div', `<div>\n${REQ_BOTH}\n</div>\n`],
      ['html block type 7 custom tag', `<x-hidden>\n${REQ_BOTH}\n</x-hidden>\n`],
      ['setext heading underline ---', `${REQ_BOTH}\n---\n`],
      ['setext heading underline ===', `${REQ_BOTH}\n===\n`],
      ['setext heading 3-space single -', `@AGENTS.md\n\n${CLAUDE_ASK_LINE}\n   -\n`],
      ['multi-line setext underline after continuation', `${REQ_BOTH}\nfoo\n---\n`],
      ['multi-line setext after </pre>', `${REQ_BOTH}\n</pre>\n---\n`],
      ['multi-line setext after 4-space line', `${REQ_BOTH}\n    indented\n===\n`],
      ['GFM table delimiter after ask line', `${REQ_SPACED}\n:---\n`],
      ['GFM pipe delimiter after agents line', `@AGENTS.md\n| --- |\n${CLAUDE_ASK_LINE}\n`],
      ['blockquote unclosed html comment', `> <!--\n${REQ_BOTH}\n`],
      ['GFM table absorbs rows', `a | b\n--- | ---\n${REQ_BOTH}\n`],
      ['tab indented code', `\t@AGENTS.md\n\t${CLAUDE_ASK_LINE}\n`],
      ['CR line ending with Setext underline', `@AGENTS.md\r${CLAUDE_ASK_LINE}\r---\r`],
      ['ATX heading with raw HTML tag', `# <b>Title</b>\n${REQ_SPACED}\n`],
      ['ATX heading with backtick', `# \`Title\`\n${REQ_SPACED}\n`],
      ['ATX heading with tilde', `# ~Title~\n${REQ_SPACED}\n`],
      ['ATX heading with bracket', `# [Title]\n${REQ_SPACED}\n`],
      ['ATX heading with pipe', `# A | B\n${REQ_SPACED}\n`],
      ['ATX heading with backslash', `# A\\B\n${REQ_SPACED}\n`],
    ];

    for (const [name, doc] of mustReject) {
      expect(checkClaudeMdContent(doc).length, `expected rejection for: ${name}`).toBeGreaterThan(
        0,
      );
    }

    const mustAccept: readonly (readonly [string, string])[] = [
      ['standard CLAUDE.md', `${REQ_SPACED}\n`],
      ['adjacent two lines LF', `${REQ_BOTH}\n`],
      [
        'CRLF line endings with trailing spaces/tabs',
        `@AGENTS.md  \r\n\r\n${CLAUDE_ASK_LINE}\t\r\n`,
      ],
      ['standalone CR line endings', `@AGENTS.md\r${CLAUDE_ASK_LINE}\r`],
      ['reversed order', `${CLAUDE_ASK_LINE}\n\n@AGENTS.md\n`],
      ['leading blank lines and plain ATX heading', `\n  \n# CLAUDE.md\n\n${REQ_SPACED}\n`],
      [
        'multiple plain ATX headings before and between required lines',
        `# 프로젝트 안내\n\n@AGENTS.md\n\n## 질문 규칙 (v1.0)\n${CLAUDE_ASK_LINE}\n`,
      ],
      ['h6 plain ATX heading', `###### Project Instructions\n${REQ_BOTH}\n`],
      [
        'trailing HTML comment and unclosed comment below required lines',
        `${REQ_SPACED}\n\n<!-- comment -->\n<!-- unclosed comment at tail\n`,
      ],
      [
        'trailing <div>\\n<!--\\n--> below required lines',
        `${REQ_SPACED}\n\n<div>\n<!--\n-->\n</div>\n`,
      ],
      [
        'trailing <div title="<!--"> below required lines',
        `${REQ_SPACED}\n\n<div title="<!--">ok</div>\n`,
      ],
      ['trailing </pre> below required lines', `${REQ_SPACED}\n\n</pre>\n`],
      [
        'trailing undefined image below required lines',
        `${REQ_SPACED}\n\n![alt\nline2\n][undef]\n`,
      ],
      [
        'trailing 0-3 space fences with HTML comments below required lines',
        `${REQ_SPACED}\n\n\`\`\`html\n<!-- snippet\n\`\`\`\n\n   ~~~\n<!-- tilde\n   ~~~\n`,
      ],
      [
        'trailing GFM tables and single-col table below required lines',
        `${REQ_SPACED}\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n| solo |\n:---\n| v |\n`,
      ],
      [
        'trailing reference link defs, lists, blockquotes, and prose below required lines',
        `${REQ_SPACED}\n\n## 추가 규칙\n\n- 항목 1\n- 항목 2\n\n> 인용구\n\n[ref]: https://example.com\n`,
      ],
      [
        'trailing <style> and <pre> blocks below required lines',
        `${REQ_SPACED}\n\n<style>\nbody { color: red; }\n</style>\n<pre>\n<!--\n</pre>\n`,
      ],
      [
        'immediately followed by ATX heading then Setext-like hr',
        `${REQ_BOTH}\n# Next Section\n---\n`,
      ],
      ['immediately followed by HTML comment containing ---', `${REQ_BOTH}\n<!--\n---\n-->\n`],
      [
        'immediately followed by backtick fence containing ---',
        `${REQ_BOTH}\n\`\`\`\n---\n\`\`\`\n`,
      ],
      ['immediately followed by tilde fence containing ---', `${REQ_BOTH}\n~~~\n---\n~~~\n`],
      ['immediately followed by blockquote then ---', `${REQ_BOTH}\n> quote\n---\n`],
      ['immediately followed by thematic break *** then ---', `${REQ_BOTH}\n***\n---\n`],
      [
        'immediately followed by plain paragraph without Setext underline',
        `${REQ_BOTH}\n추가 지시\n`,
      ],
    ];

    for (const [name, doc] of mustAccept) {
      expect(checkClaudeMdContent(doc), `expected acceptance for: ${name}`).toEqual([]);
      expect(commonmarkVisibleParagraphHasBoth(doc), `commonmark oracle for: ${name}`).toBe(true);
      expect(markdownItVisibleParagraphHasBoth(doc), `markdown-it oracle for: ${name}`).toBe(true);
    }
  });

  it(
    'guarantees zero soundness mismatches against commonmark and markdown-it across 12,000 generated CLAUDE.md documents',
    { timeout: 20_000 },
    () => {
      const rand = makePrng(0x54c1a0de);

      const leadingPrefixes: readonly string[] = [
        '',
        '\n',
        '   \t\n',
        '# CLAUDE.md\n',
        '## 프로젝트 안내 (v2)\n\n',
        '###### Notes\r\n',
        '\uFEFF',
        ' ',
        '  ',
        '\t',
        '# <bad>\n',
        '# `bad`\n',
        '# [bad]\n',
        '# bad | pipe\n',
        '<!-- comment -->\n',
        'intro paragraph\n',
      ];

      const adversarialSnippets = (body: string): readonly string[] => [
        // Plain / indented / BOM placements
        body,
        ` ${body}`,
        `  ${body}`,
        `    ${body}`,
        `\t${body}`,
        `\uFEFF${body}`,
        // R4 Major #1: full ref link/image second [label] & Unicode case-fold ß -> ss
        `[click][\n${body}\n]\n\n[\n${body}\n]: https://example.com`,
        `![img][\n${body}\n]\n\n[\n${body}\n]: https://example.com/a.png`,
        `![ß\n${body}\n]\n\n[ss\n${body}\n]: https://example.com/a.png`,
        // R4 Major #2: HTML block 1-5 unclosed <!-- and unclosed <style>/<script>/<textarea>
        `<pre>\n<!--\n</pre>\n\n${body}`,
        `<!-- a --> <!--\n${body}`,
        `<?xml ?> <!--\n${body}`,
        `<pre></pre> <!--\n${body}`,
        `hello <style>\n\n${body}`,
        `<div><style>\n\n${body}`,
        `hello <script>\n\n${body}`,
        `hello <textarea>\n\n${body}`,
        // R4 Major #3: single-col GFM table, refdef + 2. list, 4-space second refdef
        `| a |\n:---\n${body}`,
        `[x]: /url\n2. \`\`\`\n   ${body.replaceAll('\n', '\n   ')}\n   \`\`\``,
        `[a]: /url\n    [b]:\n${body}`,
        // 0-3 space fences (closed & unclosed, backtick & tilde)
        `\`\`\`\n${body}\n\`\`\``,
        ` \`\`\`md\n${body}\n \`\`\``,
        `  \`\`\`\`\n${body}\n  \`\`\``,
        `   ~~~\n${body}\n   ~~~`,
        `\`\`\`\u2028\`\n${body}\n\`\`\``,
        `\`\`\`a\`b\n${body}\n\`\`\``,
        // Comments & HTML blocks
        `<!--\n${body}\n-->`,
        ` <!--\n${body}\n-->`,
        `   <!--\n${body}`,
        `note <!--\n${body}\n-->`,
        `<div>\n<!--\n-->\n</div>`,
        `<div title="<!--">ok</div>`,
        `</pre>`,
        `<style>\n${body}\n</style>`,
        `<?xml\n${body}\n?>`,
        `<!DOCTYPE\n${body}\n>`,
        `<![CDATA[\n${body}\n]]>`,
        `<div>\n${body}\n</div>`,
        `<x-custom>\n${body}\n</x-custom>`,
        // Link reference definitions & inline links/images/code spans
        `[x]:\n${body}`,
        `[<!-- c -->]:\n${body}`,
        `[x]: /url "title\na <!-- c -->\n${body}\n"`,
        `[\n${body}\n]: https://example.com`,
        `pre \`code\n${body}\n\``,
        `[doc](https://example.com "title\n${body}\n")`,
        `![alt\n${body}\n](https://example.com/a.png)`,
        `![alt\n${body}\n][undef]`,
        // Containers: blockquotes & lists
        `> quote\n${body}`,
        `> <!--\n${body}`,
        `- \`\`\`\n  ${body.replaceAll('\n', '\n  ')}\n  \`\`\``,
        `1. \`\`\`\n   ${body.replaceAll('\n', '\n   ')}\n   \`\`\``,
        `- [x]:\n  ${body.replaceAll('\n', '\n  ')}`,
        // Headings, Setext underlines, thematic breaks, GFM tables
        `# Title`,
        `---`,
        `===`,
        `   -`,
        `***`,
        `- - -`,
        `:---`,
        `| --- |`,
        `foo\n---`,
        `</pre>\n---`,
        `    indented\n===`,
        `| a | b |\n| --- | --- |\n${body}`,
      ];

      const bodies = ['@AGENTS.md', CLAUDE_ASK_LINE, REQ_BOTH, REQ_SPACED, 'plain text'];
      const separators = ['\n', '\n\n', '\r\n', '\r\n\r\n', '\r'];

      const TOTAL_CASES = 12_000;
      let passedCount = 0;
      let rejectedCount = 0;
      const mismatches: {
        readonly index: number;
        readonly cm: boolean;
        readonly mi: boolean;
        readonly doc: string;
      }[] = [];

      for (let i = 0; i < TOTAL_CASES; i += 1) {
        const parts: string[] = [];
        // Half the cases start with a prefix + required lines + adversarial tail;
        // half start with adversarial blocks + optional tail.
        if (rand() < 0.5) {
          const prefix = pick(rand, leadingPrefixes);
          const headerBlock = pick(rand, [
            REQ_BOTH,
            REQ_SPACED,
            `${CLAUDE_ASK_LINE}\n@AGENTS.md`,
            `${CLAUDE_ASK_LINE}\n\n# 안내\n@AGENTS.md`,
            `@AGENTS.md  \r\n${CLAUDE_ASK_LINE}\t`,
          ]);
          parts.push(`${prefix}${headerBlock}`);
          const tailCount = Math.floor(rand() * 3);
          for (let t = 0; t < tailCount; t += 1) {
            parts.push(pick(rand, adversarialSnippets(pick(rand, bodies))));
          }
        } else {
          const blockCount = 1 + Math.floor(rand() * 3);
          for (let b = 0; b < blockCount; b += 1) {
            parts.push(pick(rand, adversarialSnippets(pick(rand, bodies))));
          }
          if (rand() < 0.4) {
            parts.push(pick(rand, [REQ_BOTH, REQ_SPACED, '@AGENTS.md', CLAUDE_ASK_LINE]));
          }
        }

        let doc = '';
        for (let p = 0; p < parts.length; p += 1) {
          if (p > 0) doc += pick(rand, separators);
          doc += parts[p] ?? '';
        }
        doc += pick(rand, ['', '\n', '\r\n', '\r']);

        const problems = checkClaudeMdContent(doc);
        if (problems.length === 0) {
          passedCount += 1;
          const cm = commonmarkVisibleParagraphHasBoth(doc);
          const mi = markdownItVisibleParagraphHasBoth(doc);
          if (!cm || !mi) {
            mismatches.push({ index: i, cm, mi, doc });
            if (mismatches.length >= 5) break;
          }
        } else {
          rejectedCount += 1;
        }
      }

      expect(mismatches).toEqual([]);
      expect(passedCount).toBeGreaterThan(1000);
      expect(rejectedCount).toBeGreaterThan(1000);
      expect(passedCount + rejectedCount).toBe(TOTAL_CASES);
    },
  );
});
