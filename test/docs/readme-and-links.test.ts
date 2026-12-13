import { posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { checkDocLinks, isDocLinkFile, resolveLink } from '../../src/checks/doc-links/index.ts';
import { headingAnchors, linksOf, readMarkdown } from '../../src/checks/markdown.ts';
import { extensionOf } from '../../src/checks/references.ts';
import { overlay } from '../../src/fs/overlay.ts';
import { diskView, type FileView } from '../../src/fs/view.ts';

const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));

const schemePattern = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

interface HeadingSection {
  readonly title: string;
  readonly body: string;
}

function parseH2Sections(markdown: string): HeadingSection[] {
  const sections: HeadingSection[] = [];
  let currentTitle: string | undefined;
  let bodyLines: string[] = [];
  let inCode = false;

  for (const line of markdown.split('\n')) {
    if (line.startsWith('```') || line.startsWith('~~~')) {
      inCode = !inCode;
    }
    if (!inCode && line.startsWith('## ')) {
      if (currentTitle !== undefined) {
        sections.push({ title: currentTitle, body: bodyLines.join('\n').trim() });
      }
      currentTitle = line.slice(3).trim();
      bodyLines = [];
      continue;
    }
    if (currentTitle !== undefined) {
      bodyLines.push(line);
    }
  }
  if (currentTitle !== undefined) {
    sections.push({ title: currentTitle, body: bodyLines.join('\n').trim() });
  }
  return sections;
}

function decodePercent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function directoriesOf(paths: readonly string[]): ReadonlySet<string> {
  const directories = new Set(['.']);
  for (const filePath of paths) {
    for (let dir = posix.dirname(filePath); !directories.has(dir); dir = posix.dirname(dir)) {
      directories.add(dir);
    }
  }
  return directories;
}

function checkExtraDocFiles(files: FileView, targetFiles: readonly string[]): string[] {
  const directories = directoriesOf(files.paths());
  const anchorCache = new Map<string, ReadonlySet<string>>();
  const anchorsOf = (filePath: string): ReadonlySet<string> => {
    const cached = anchorCache.get(filePath) ?? headingAnchors(readMarkdown(files.read(filePath)));
    anchorCache.set(filePath, cached);
    return cached;
  };
  const issues: string[] = [];
  for (const file of targetFiles) {
    for (const { line, target } of linksOf(readMarkdown(files.read(file)))) {
      if (schemePattern.test(target)) continue;
      const hash = target.indexOf('#');
      const beforeHash = hash === -1 ? target : target.slice(0, hash);
      const query = beforeHash.indexOf('?');
      const rawPath = query === -1 ? beforeHash : beforeHash.slice(0, query);
      const anchor = hash === -1 ? '' : decodePercent(target.slice(hash + 1)).toLowerCase();
      const resolved = rawPath === '' ? file : resolveLink(file, decodePercent(rawPath));
      if (resolved === undefined || !(files.exists(resolved) || directories.has(resolved))) {
        issues.push(`${file}:${String(line)} broken-link ${target}`);
      } else if (
        anchor !== '' &&
        files.exists(resolved) &&
        extensionOf(resolved) === 'md' &&
        !anchorsOf(resolved).has(anchor)
      ) {
        issues.push(`${file}:${String(line)} broken-anchor ${target}`);
      }
    }
  }
  return issues;
}

describe('README.md', () => {
  const view = diskView(repoRoot, process.env);
  const readme = view.read('README.md');
  const sections = parseH2Sections(readme);
  const byTitle = new Map(sections.map((section) => [section.title, section.body]));

  const requiredSections = [
    'What It Is',
    'Requirements',
    'Build and Init',
    'Post-Install Setup',
    'Agent Trust Setup',
    'Command Reference',
    'Workflow and PR Review Timing',
    'Upgrading the Harness',
    'Limitations and Unverified Items',
  ] as const;

  it('contains all 9 required H2 sections in order with non-empty bodies', () => {
    expect(sections.map((section) => section.title)).toEqual([...requiredSections]);
    for (const title of requiredSections) {
      const body = byTitle.get(title);
      expect(body).toBeDefined();
      expect((body ?? '').length).toBeGreaterThan(40);
    }
  });

  it('documents key operational rules, constraints, and verification status', () => {
    const what = byTitle.get('What It Is') ?? '';
    expect(what).toContain('tooling/doc-harness/dh.mjs');
    expect(what).toContain('dh-run');
    expect(what).toContain('dh-close');
    expect(what).toContain('63');
    expect(what).toContain('70');
    expect(what).toContain('ts-pnpm');
    expect(what).toContain('AGENTS.md');
    expect(what).toContain('.agents/skills/');
    expect(what).toContain('`초안`');
    expect(what).toContain('`승인`');
    expect(what).toContain('`시행`');
    expect(what).toContain('`retired`');

    const requirements = byTitle.get('Requirements') ?? '';
    expect(requirements).toContain('22');
    expect(requirements).toContain('lefthook');
    expect(requirements).toContain('pnpm');
    expect(requirements).toContain('Windows');
    expect(requirements).toContain('#limitations-and-unverified-items');

    const buildInit = byTitle.get('Build and Init') ?? '';
    expect(buildInit).toContain('pnpm build');
    expect(buildInit).toContain('node dist/dh.mjs init');
    expect(buildInit).toContain('--stack none|ts-pnpm');
    expect(buildInit).toContain('node tooling/doc-harness/dh.mjs');
    expect(buildInit).toContain('@yangga/doc-harness');
    expect(buildInit).toContain('doc-harness');
    expect(buildInit).toContain('prepare');
    expect(buildInit).toContain('pack-smoke');
    expect(buildInit).toContain('3-13');
    expect(buildInit).toContain('.github/workflows/release.yml');
    expect(buildInit).toContain('release-main');
    expect(buildInit).toContain('NODE_AUTH_TOKEN');
    expect(buildInit).toContain('--userconfig=/dev/null');
    expect(buildInit).toContain('E404');
    expect(buildInit).toContain('NPM_TOKEN');
    expect(buildInit).toContain('npm publish --provenance --access public');
    expect(buildInit).toContain('dh.mjs.sha256');

    const postInstall = byTitle.get('Post-Install Setup') ?? '';
    expect(postInstall).toContain('pnpm install');
    expect(postInstall).toContain('.prettierignore');
    expect(postInstall).toContain('`## 규칙`');
    expect(postInstall).toContain('rulesHash');
    expect(postInstall).toContain('lefthook install');
    expect(postInstall).toContain('git update-index --skip-worktree');
    expect(postInstall).toContain('CODEOWNERS');
    expect(postInstall).toContain('gate');

    const agentTrust = byTitle.get('Agent Trust Setup') ?? '';
    expect(agentTrust).toContain('0.172.0');
    expect(agentTrust).toContain('Hooks need review');
    expect(agentTrust).toContain('DH_ALLOW_PROTECTED=1');
    expect(agentTrust).toContain('e2105');
    expect(agentTrust).toContain('leading plain-text placement rule');
    expect(agentTrust).toContain('@AGENTS.md');
    expect(agentTrust).toContain('`사람에게 물을 때는 AskUserQuestion 을 쓴다.`');
    expect(agentTrust).toContain('AskUserQuestion');
    expect(agentTrust).toContain('context.fileName');
    expect(agentTrust).toContain('Folder Trust');

    const commands = byTitle.get('Command Reference') ?? '';
    expect(commands).toContain('upgrade');
    expect(commands).toContain('--dry-run');
    expect(commands).toContain('--allow-downgrade');
    expect(commands).toContain('policy decide');
    expect(commands).toContain('e918');
    expect(commands).toContain('e760');
    expect(commands).toContain('policy amend');
    expect(commands).toContain('change retire');
    expect(commands).toContain('--superseded-by');
    expect(commands).toContain('policy rekey');
    expect(commands).toContain('stack ts-pnpm');
    expect(commands).toContain('selftest [--on-disk]');
    expect(commands).toContain('--version');
    expect(commands).toContain('`초안`');
    expect(commands).toContain('`승인`');
    expect(commands).toContain('`시행`');
    expect(commands).toContain('`## 규칙`');

    const workflow = byTitle.get('Workflow and PR Review Timing') ?? '';
    expect(workflow).toContain('open-change-on-merge');
    expect(workflow).toContain('change close');
    expect(workflow).toContain('--dry-run');
    expect(workflow).toContain('diff');
    expect(workflow).toContain('policy rekey');

    const upgrade = byTitle.get('Upgrading the Harness') ?? '';
    expect(upgrade).toContain('@yangga/doc-harness');
    expect(upgrade).toContain('doc-harness upgrade');
    expect(upgrade).toContain('--dry-run');
    expect(upgrade).toContain('--allow-downgrade');
    expect(upgrade).toContain('tooling/doc-harness/dh.mjs');
    expect(upgrade).toContain('doctor --fix');
    expect(upgrade).toContain('check');

    const limits = byTitle.get('Limitations and Unverified Items') ?? '';
    expect(limits).toContain('0.172.0');
    expect(limits).toContain('Live-verified');
    expect(limits).toContain('Claude Code');
    expect(limits).toContain('e1991');
    expect(limits).toContain('Gemini CLI');
    expect(limits).toContain('e760');
    expect(limits).toContain('Docs-based, not live-verified');
    expect(limits).toContain('GitHub Actions');
    expect(limits).toContain('Not live-verified');
    expect(limits).toContain('Windows');
    expect(limits).toContain('Unsupported');
    expect(limits).toContain('CODEOWNERS');
    expect(limits).toContain('PR review');
    expect(limits).toContain('Shell bypass');
  });

  it('contains no personal home absolute paths across README.md, docs/**, e2e/agent-run.md, and e2e/agent-runs/**', () => {
    const personalPathRe = /\/(?:Users|home)\//;
    const targets = view
      .paths()
      .filter(
        (filePath) =>
          filePath === 'README.md' ||
          filePath.startsWith('docs/') ||
          filePath === 'e2e/agent-run.md' ||
          filePath.startsWith('e2e/agent-runs/'),
      );
    expect(targets).toContain('README.md');
    expect(targets).toContain('docs/plan.md');
    expect(targets).toContain('e2e/agent-run.md');
    expect(targets).toContain('e2e/agent-runs/codex-2026-12-12/README.md');

    const violations: string[] = [];
    for (const filePath of targets) {
      const content = view.read(filePath);
      if (personalPathRe.test(content)) {
        violations.push(filePath);
      }
    }
    expect(violations).toEqual([]);
  });
});

describe('repository Markdown links', () => {
  const view = diskView(repoRoot, process.env);

  it('has zero broken-link and broken-anchor issues across README.md and docs/**', () => {
    const docFiles = view.paths().filter((filePath) => isDocLinkFile(filePath));
    expect(docFiles).toContain('README.md');
    expect(docFiles).toContain('docs/plan.md');
    expect(docFiles).toContain('docs/spec/layout.md');
    expect(docFiles).toContain('docs/spec/lifecycle.md');
    expect(docFiles).toContain('docs/spec/rules.md');
    expect(docFiles).toContain('docs/spec/config.md');
    expect(docFiles).toContain('docs/spec/adapters.md');

    const problems = checkDocLinks(view);
    expect(
      problems.map(({ file, line, rule, message }) => `${file}:${String(line)} ${rule} ${message}`),
    ).toEqual([]);
  });

  it('has zero broken-link and broken-anchor issues across skills/**', () => {
    const skillFiles = view
      .paths()
      .filter((filePath) => filePath.startsWith('skills/') && filePath.endsWith('.md'));
    expect(skillFiles).toHaveLength(7);

    const mounted = overlay(view);
    const mountedTargets = new Set<string>();
    for (const skillFile of skillFiles) {
      const targetPath = `.agents/${skillFile}`;
      mounted.write(targetPath, view.read(skillFile));
      mountedTargets.add(targetPath);
    }

    const problems = checkDocLinks(mounted, mountedTargets);
    expect(
      problems.map(({ file, line, rule, message }) => `${file}:${String(line)} ${rule} ${message}`),
    ).toEqual([]);
  });

  it('has zero broken-link and broken-anchor issues across e2e agent run guides and READMEs', () => {
    const e2eDocFiles = view
      .paths()
      .filter(
        (filePath) =>
          filePath === 'e2e/agent-run.md' ||
          (filePath.startsWith('e2e/agent-runs/') && filePath.endsWith('/README.md')),
      );
    expect(e2eDocFiles).toContain('e2e/agent-run.md');
    expect(e2eDocFiles).toContain('e2e/agent-runs/codex-2026-12-12/README.md');

    expect(checkExtraDocFiles(view, e2eDocFiles)).toEqual([]);
  });
});
