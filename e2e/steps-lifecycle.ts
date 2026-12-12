import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  assert,
  assertContains,
  assertEqual,
  assertExit,
  assertRule,
  git,
  isRecord,
  readJsonRecord,
  readText,
  restoreClean,
  runInitBundle,
  runInstalledDh,
  runStep,
  snapshotTree,
  writeText,
  type E2eContext,
} from './helpers.ts';

interface RegistryPolicy {
  readonly key: string;
  readonly status: string;
  readonly path: string;
  readonly change?: string;
  readonly rulesHash?: string;
}

interface RegistryRetired {
  readonly key: string;
  readonly supersededBy: string | null;
}

interface ParsedRegistry {
  readonly policies: readonly RegistryPolicy[];
  readonly retired: readonly RegistryRetired[];
}

function readParsedRegistry(projectDir: string): ParsedRegistry {
  const root = readJsonRecord(projectDir, 'docs/policies/registry.json');
  const rawPolicies = root.policies;
  const rawRetired = root.retired;
  if (!Array.isArray(rawPolicies) || !Array.isArray(rawRetired)) {
    throw new Error('registry.json missing policies or retired arrays');
  }
  const policies: RegistryPolicy[] = rawPolicies.map((item: unknown) => {
    if (
      !isRecord(item) ||
      typeof item.key !== 'string' ||
      typeof item.status !== 'string' ||
      typeof item.path !== 'string'
    ) {
      throw new Error(`Invalid policy entry: ${JSON.stringify(item)}`);
    }
    return {
      key: item.key,
      status: item.status,
      path: item.path,
      ...(typeof item.change === 'string' ? { change: item.change } : {}),
      ...(typeof item.rulesHash === 'string' ? { rulesHash: item.rulesHash } : {}),
    };
  });
  const retired: RegistryRetired[] = rawRetired.map((item: unknown) => {
    if (
      !isRecord(item) ||
      typeof item.key !== 'string' ||
      (item.supersededBy !== null && typeof item.supersededBy !== 'string')
    ) {
      throw new Error(`Invalid retired entry: ${JSON.stringify(item)}`);
    }
    return {
      key: item.key,
      supersededBy: item.supersededBy,
    };
  });
  return { policies, retired };
}

function fillChangeDocs(
  projectDir: string,
  changeId: string,
  title: string,
  summary: string,
): void {
  writeText(
    projectDir,
    `docs/changes/${changeId}/proposal.md`,
    [
      `# ${title}`,
      '',
      '## 배경',
      '',
      `${title} 작업을 진행한다.`,
      '',
      '## 변경 내용',
      '',
      summary,
      '',
      '## 범위 밖',
      '',
      '없음',
      '',
    ].join('\n'),
  );
  writeText(
    projectDir,
    `docs/changes/${changeId}/tasks.md`,
    [`# ${title} 할 일`, '', '- [x] 정책 작성 및 코드·테스트 구현', ''].join('\n'),
  );
}

function fillDraftPolicy(options: {
  readonly projectDir: string;
  readonly key: string;
  readonly title: string;
  readonly fileName: string;
  readonly ruleText: string;
  readonly questionText: string;
  readonly folder?: string;
  readonly domainLabel?: string;
}): void {
  const folder = options.folder ?? 'greeting';
  const domainLabel = options.domainLabel ?? 'GREET (인사말)';
  writeText(
    options.projectDir,
    `docs/draft-policies/${folder}/${options.fileName}.md`,
    [
      `# ${options.key}. ${options.title}`,
      '',
      `- 키: ${options.key}`,
      '- 상태: 초안',
      `- 영역: ${domainLabel}`,
      `- 미결 질문: [미결 질문](questions/${options.fileName}.md)`,
      `- 결정 기록: [결정 기록](decisions/${options.fileName}.md)`,
      '',
      '## 목적',
      '',
      `${options.title} 규칙을 일관되게 유지한다.`,
      '',
      '## 적용 범위',
      '',
      '- 대상: 인사말 모듈',
      '- 제외: 없음',
      '',
      '## 규칙',
      '',
      `1. ${options.ruleText}`,
      '',
      '## 근거',
      '',
      '사용자 경험 일관성을 유지하기 위해 정했다.',
      '',
      '## 강제 수단',
      '',
      '| 규칙 | 수단 |',
      '| ---- | ---- |',
      '| 1 | 단위 테스트 |',
      '',
    ].join('\n'),
  );
  writeText(
    options.projectDir,
    `docs/draft-policies/${folder}/questions/${options.fileName}.md`,
    [
      `# ${options.key} 미결 질문`,
      '',
      `- 정책: [${options.key}. ${options.title}](../${options.fileName}.md)`,
      '',
      '| 번호 | 질문 | 선택지 | 추천 |',
      '| ---- | ---- | ------ | ---- |',
      `| 1 | ${options.questionText} | 기본형, 확장형 | 기본형. 단순하고 명확하다 |`,
      '',
    ].join('\n'),
  );
}

function stripMarkdownCode(markdown: string): string {
  const withoutFences: string[] = [];
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) {
      withoutFences.push(line.replace(/`[^`]*`/g, ''));
    }
  }
  return withoutFences.join('\n');
}

function countProjectRefs(projectDir: string, needle: string): number {
  const skipPrefixes = new Set([
    '.git',
    '.agents',
    '.claude',
    '.codex',
    '.gemini',
    'tooling',
    'docs/changes/archive',
    'docs/policies/_template',
  ]);
  let count = 0;
  const walk = (rel: string): void => {
    const dir = rel === '' ? projectDir : join(projectDir, rel);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (skipPrefixes.has(next)) continue;
      if (entry.isDirectory()) {
        walk(next);
      } else if (entry.isFile()) {
        const raw = readText(projectDir, next);
        const content = next.endsWith('.md') ? stripMarkdownCode(raw) : raw;
        let idx = content.indexOf(needle);
        while (idx !== -1) {
          count += 1;
          idx = content.indexOf(needle, idx + needle.length);
        }
      }
    }
  };
  walk('');
  return count;
}

function parseCloseDryRunSection(stdout: string, sectionHeader: string): readonly string[] {
  const lines = stdout.split(/\r?\n/);
  const start = lines.findIndex((line) => line === sectionHeader);
  if (start === -1) return [];
  const items: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line?.startsWith('  ') !== true) break;
    items.push(line.trim());
  }
  return items;
}

export function runLifecycleSteps(ctx: E2eContext): void {
  const { projectDir } = ctx;
  let changeId1 = '';

  // 3-1: init -> doctor -> check -> initial commit on main
  runStep('3-1', 'init, doctor, check, and initial commit on main', () => {
    const initRes = runInitBundle(ctx, ['init', projectDir]);
    assertExit(initRes, 0, 'dh init');
    assert(
      existsSync(join(projectDir, 'tooling', 'doc-harness', 'dh.mjs')),
      'tooling/doc-harness/dh.mjs should be installed',
    );

    const doctorRes = runInstalledDh(ctx, projectDir, ['doctor']);
    assertExit(doctorRes, 0, 'dh doctor after init');

    const checkRes = runInstalledDh(ctx, projectDir, ['check']);
    assertExit(checkRes, 0, 'dh check after init');

    git(ctx, projectDir, ['add', '-A']);
    git(ctx, projectDir, ['commit', '-m', 'chore: initialize doc-harness']);

    const branch = git(ctx, projectDir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
    assertEqual(branch, 'main', 'initial branch');
  });

  // 3-2: feature branch, domain add, change new, 2 draft policies, check --fast, draft-reference
  runStep('3-2', 'branch, domain, change, 2 draft policies, and draft-reference', () => {
    git(ctx, projectDir, ['checkout', '-b', 'feat/greeting']);

    assertExit(
      runInstalledDh(ctx, projectDir, ['domain', 'add', 'GREET', 'greeting', '--name', '인사말']),
      0,
      'dh domain add',
    );

    const changeRes = runInstalledDh(ctx, projectDir, [
      'change',
      'new',
      'add-greeting',
      '--title',
      '인사말 기능 추가',
    ]);
    assertExit(changeRes, 0, 'dh change new');
    changeId1 = changeRes.stdout.trim();
    assert(changeId1.endsWith('-add-greeting'), `unexpected changeId1: ${changeId1}`);

    const pol1Res = runInstalledDh(ctx, projectDir, [
      'policy',
      'new',
      'GREET',
      'format',
      '--title',
      '인사말 형식',
      '--change',
      changeId1,
    ]);
    assertExit(pol1Res, 0, 'dh policy new GREET-001');
    assertEqual(pol1Res.stdout.trim(), 'GREET-001', 'first policy key');

    const pol2Res = runInstalledDh(ctx, projectDir, [
      'policy',
      'new',
      'GREET',
      'ending',
      '--title',
      '인사말 끝맺음',
      '--change',
      changeId1,
    ]);
    assertExit(pol2Res, 0, 'dh policy new GREET-002');
    assertEqual(pol2Res.stdout.trim(), 'GREET-002', 'second policy key');

    fillChangeDocs(
      projectDir,
      changeId1,
      '인사말 기능 추가',
      '인사말 형식과 끝맺음 정책을 추가한다.',
    );
    fillDraftPolicy({
      projectDir,
      key: 'GREET-001',
      title: '인사말 형식',
      fileName: 'format',
      ruleText: '인사말은 `안녕, {이름}` 형식으로 반환한다.',
      questionText: '인사말 접두사를 무엇으로 할 것인가?',
    });
    fillDraftPolicy({
      projectDir,
      key: 'GREET-002',
      title: '인사말 끝맺음',
      fileName: 'ending',
      ruleText: '인사말 끝에 마침표를 붙이지 않는다.',
      questionText: '끝맺음 문장 부호를 붙일 것인가?',
    });

    assertExit(runInstalledDh(ctx, projectDir, ['check', '--fast']), 0, 'check --fast on drafts');

    writeText(
      projectDir,
      'src/greet.ts',
      '// policy:GREET-001\nexport function greet(name: string): string {\n  return `안녕, ${name}`;\n}\n',
    );
    const draftRefRes = runInstalledDh(ctx, projectDir, ['check', '--fast']);
    assertExit(draftRefRes, 1, 'check --fast with draft reference');
    assertRule(draftRefRes, 'draft-reference', 'draft reference check', 'src/greet.ts');

    rmSync(join(projectDir, 'src', 'greet.ts'), { force: true });
    assertExit(
      runInstalledDh(ctx, projectDir, ['check', '--fast']),
      0,
      'check --fast after reverting draft reference',
    );
  });

  // 3-3: open-question approve reject, agent decider reject, human decide & approve
  runStep('3-3', 'reject open-question approve & agent decider, human decide & approve', () => {
    const openApproveRes = runInstalledDh(ctx, projectDir, ['policy', 'approve', 'GREET-001']);
    assertExit(openApproveRes, 1, 'approve with open questions');
    assertContains(
      openApproveRes.stderr,
      '미결 질문이 남아 있다',
      'approve with open questions stderr reason',
    );

    const agentDecideRes = runInstalledDh(ctx, projectDir, [
      'policy',
      'decide',
      'GREET-001',
      '--decision',
      '형식 확정',
      '--decider',
      'Claude',
      '--reason',
      '이유',
      '--question',
      '1',
    ]);
    assertExit(agentDecideRes, 1, 'decide with agent decider Claude');
    assertContains(agentDecideRes.stderr, 'AI 에이전트', 'decide with agent decider stderr reason');

    assertExit(
      runInstalledDh(ctx, projectDir, [
        'policy',
        'decide',
        'GREET-001',
        '--decision',
        '형식 확정',
        '--decider',
        '홍길동',
        '--reason',
        '사용자 요구 반영',
        '--question',
        '1',
      ]),
      0,
      'human decide GREET-001',
    );
    assertExit(
      runInstalledDh(ctx, projectDir, ['policy', 'approve', 'GREET-001']),
      0,
      'approve GREET-001',
    );

    assertExit(
      runInstalledDh(ctx, projectDir, [
        'policy',
        'decide',
        'GREET-002',
        '--decision',
        '끝맺음 규칙 보류',
        '--decider',
        '홍길동',
        '--reason',
        '후속 검토',
        '--question',
        '1',
      ]),
      0,
      'human decide GREET-002',
    );
    assertExit(
      runInstalledDh(ctx, projectDir, ['policy', 'approve', 'GREET-002']),
      0,
      'approve GREET-002',
    );

    assertExit(
      runInstalledDh(ctx, projectDir, ['check', '--fast']),
      0,
      'check --fast after approvals',
    );
  });

  // 3-4: implement GREET-001 only, gate fail, dry-run, close, e918 check, gate pass & commit
  runStep(
    '3-4',
    'gate fail, change close --dry-run, close, e918 reject, gate pass & commit',
    () => {
      writeText(
        projectDir,
        'src/greet.ts',
        '// policy:GREET-001\nexport function greet(name: string): string {\n  return `안녕, ${name}`;\n}\n',
      );
      writeText(
        projectDir,
        'src/greet.test.ts',
        '// policy:GREET-001\nimport { greet } from "./greet.ts";\nvoid greet("세계");\n',
      );

      const gateFailRes = runInstalledDh(ctx, projectDir, ['check', '--fast', '--gate', 'merge']);
      assertExit(gateFailRes, 1, 'merge gate with open change');
      assertRule(gateFailRes, 'open-change-on-merge', 'merge gate rule');

      const beforeDryRun = snapshotTree(projectDir);
      const dryRunRes = runInstalledDh(ctx, projectDir, [
        'change',
        'close',
        changeId1,
        '--dry-run',
      ]);
      assertExit(dryRunRes, 0, 'change close --dry-run');
      assertContains(dryRunRes.stdout, `dry-run: ${changeId1}`, 'dry-run header');
      assertEqual(
        parseCloseDryRunSection(dryRunRes.stdout, 'enforced:'),
        ['GREET-001'],
        'dry-run enforced',
      );
      assertEqual(
        parseCloseDryRunSection(dryRunRes.stdout, 'retired:'),
        ['GREET-002'],
        'dry-run retired',
      );
      assertEqual(snapshotTree(projectDir), beforeDryRun, 'working tree unchanged after --dry-run');

      const closeRes = runInstalledDh(ctx, projectDir, ['change', 'close', changeId1]);
      assertExit(closeRes, 0, 'change close');

      const reg = readParsedRegistry(projectDir);
      const greet1 = reg.policies.find((p) => p.key === 'GREET-001');
      assert(greet1 !== undefined, 'GREET-001 should exist in policies');
      assertEqual(greet1?.status, '시행', 'GREET-001 status');
      assertEqual(greet1?.path, 'docs/policies/greeting/format.md', 'GREET-001 path');

      for (const rel of [
        'docs/policies/greeting/format.md',
        'docs/policies/greeting/questions/format.md',
        'docs/policies/greeting/decisions/format.md',
      ]) {
        assert(existsSync(join(projectDir, rel)), `enforced file should exist: ${rel}`);
      }
      for (const rel of [
        'docs/draft-policies/greeting/format.md',
        'docs/draft-policies/greeting/questions/format.md',
        'docs/draft-policies/greeting/decisions/format.md',
        'docs/draft-policies/greeting/ending.md',
        'docs/draft-policies/greeting/questions/ending.md',
        'docs/draft-policies/greeting/decisions/ending.md',
      ]) {
        assert(!existsSync(join(projectDir, rel)), `draft file should be gone: ${rel}`);
      }

      assert(
        reg.policies.every((p) => p.key !== 'GREET-002'),
        'GREET-002 should not be in policies',
      );
      const retired2 = reg.retired.find((r) => r.key === 'GREET-002');
      assert(retired2 !== undefined, 'GREET-002 should be in retired');
      assertEqual(retired2?.supersededBy, null, 'GREET-002 supersededBy');

      assert(
        !existsSync(join(projectDir, 'docs', 'changes', changeId1)),
        'open change dir should be moved',
      );
      assert(
        existsSync(join(projectDir, 'docs', 'changes', 'archive', changeId1, 'change.json')),
        'archived change.json should exist',
      );

      // S2 owner decision e918: policy decide must reject enforced policy
      const enforcedDecideRes = runInstalledDh(ctx, projectDir, [
        'policy',
        'decide',
        'GREET-001',
        '--decision',
        '추가 결정',
        '--decider',
        '홍길동',
        '--reason',
        '이유',
      ]);
      assertExit(enforcedDecideRes, 1, 'decide on enforced GREET-001 (e918)');
      assertContains(
        enforcedDecideRes.stderr,
        '시행 정책 "GREET-001" 에는 policy decide 를 쓸 수 없다',
        'decide on enforced GREET-001 stderr reason',
      );

      assertExit(
        runInstalledDh(ctx, projectDir, ['check', '--fast', '--gate', 'merge']),
        0,
        'merge gate after close',
      );

      git(ctx, projectDir, ['add', '-A']);
      git(ctx, projectDir, ['commit', '-m', 'feat: enforce GREET-001']);
    },
  );

  // 3-5: supersede GREET-001 with GREET-003 (incl. unreferenced close rejection & sibling enforced policy rehash)
  runStep('3-5', 'supersede enforced GREET-001 with GREET-003 via change retire', () => {
    // Establish a second enforced policy (UI-001) whose ## 규칙 references policy:GREET-001
    // so we can verify change close replaces the reference and recalculates UI-001's rulesHash.
    assertExit(
      runInstalledDh(ctx, projectDir, ['domain', 'add', 'UI', 'ui', '--name', '화면']),
      0,
      'dh domain add UI',
    );
    const bannerChangeRes = runInstalledDh(ctx, projectDir, [
      'change',
      'new',
      'add-banner',
      '--title',
      '배너 정책 추가',
    ]);
    assertExit(bannerChangeRes, 0, 'dh change new add-banner');
    const bannerChangeId = bannerChangeRes.stdout.trim();
    const uiPolRes = runInstalledDh(ctx, projectDir, [
      'policy',
      'new',
      'UI',
      'banner',
      '--title',
      '배너 표시',
      '--change',
      bannerChangeId,
    ]);
    assertExit(uiPolRes, 0, 'dh policy new UI-001');
    assertEqual(uiPolRes.stdout.trim(), 'UI-001', 'companion policy key');
    fillChangeDocs(
      projectDir,
      bannerChangeId,
      '배너 정책 추가',
      'GREET-001 을 참조하는 배너 정책을 추가한다.',
    );
    fillDraftPolicy({
      projectDir,
      key: 'UI-001',
      title: '배너 표시',
      fileName: 'banner',
      folder: 'ui',
      domainLabel: 'UI (화면)',
      ruleText: '배너 문구는 policy:GREET-001 형식을 따른다.',
      questionText: '배너에 기본 인사말을 쓸 것인가?',
    });
    assertExit(
      runInstalledDh(ctx, projectDir, [
        'policy',
        'decide',
        'UI-001',
        '--decision',
        '기본 인사말 연계 확정',
        '--decider',
        '홍길동',
        '--reason',
        '문구 통일',
        '--question',
        '1',
      ]),
      0,
      'decide UI-001',
    );
    assertExit(
      runInstalledDh(ctx, projectDir, ['policy', 'approve', 'UI-001']),
      0,
      'approve UI-001',
    );
    writeText(
      projectDir,
      'src/banner.ts',
      '// policy:UI-001\nexport function banner(msg: string): string {\n  return `[${msg}]`;\n}\n',
    );
    writeText(
      projectDir,
      'src/banner.test.ts',
      '// policy:UI-001\nimport { banner } from "./banner.ts";\nvoid banner("ok");\n',
    );
    assertExit(
      runInstalledDh(ctx, projectDir, ['change', 'close', bannerChangeId]),
      0,
      'change close add-banner',
    );
    const uiHashBefore = readParsedRegistry(projectDir).policies.find(
      (p) => p.key === 'UI-001',
    )?.rulesHash;
    assert(typeof uiHashBefore === 'string' && uiHashBefore.length > 0, 'UI-001 initial rulesHash');

    const change2Res = runInstalledDh(ctx, projectDir, [
      'change',
      'new',
      'replace-format',
      '--title',
      '인사말 형식 대체',
    ]);
    assertExit(change2Res, 0, 'dh change new replace-format');
    const changeId2 = change2Res.stdout.trim();

    const pol3Res = runInstalledDh(ctx, projectDir, [
      'policy',
      'new',
      'GREET',
      'format-v2',
      '--title',
      '인사말 형식 v2',
      '--change',
      changeId2,
    ]);
    assertExit(pol3Res, 0, 'dh policy new GREET-003');
    assertEqual(pol3Res.stdout.trim(), 'GREET-003', 'third policy key');

    fillChangeDocs(
      projectDir,
      changeId2,
      '인사말 형식 대체',
      'GREET-001 을 GREET-003 으로 대체한다.',
    );
    fillDraftPolicy({
      projectDir,
      key: 'GREET-003',
      title: '인사말 형식 v2',
      fileName: 'format-v2',
      ruleText: '인사말은 `안녕하세요, {이름}님` 형식으로 반환한다.',
      questionText: '존댓말 호칭을 포함할 것인가?',
    });

    assertExit(
      runInstalledDh(ctx, projectDir, [
        'policy',
        'decide',
        'GREET-003',
        '--decision',
        '존댓말 v2 확정',
        '--decider',
        '홍길동',
        '--reason',
        '정중한 어조 통일',
        '--question',
        '1',
      ]),
      0,
      'decide GREET-003',
    );
    assertExit(
      runInstalledDh(ctx, projectDir, ['policy', 'approve', 'GREET-003']),
      0,
      'approve GREET-003',
    );

    assertExit(
      runInstalledDh(ctx, projectDir, [
        'change',
        'retire',
        changeId2,
        'GREET-001',
        '--superseded-by',
        'GREET-003',
      ]),
      0,
      'change retire GREET-001 --superseded-by GREET-003',
    );

    // Before GREET-003 has code & test refs, change close must reject closing the supersede change
    const unrefCloseRes = runInstalledDh(ctx, projectDir, ['change', 'close', changeId2]);
    assertExit(unrefCloseRes, 1, 'change close rejected when successor GREET-003 has no refs');
    assertContains(unrefCloseRes.stderr, 'GREET-003', 'unreferenced supersede close stderr key');
    assertContains(
      unrefCloseRes.stderr,
      '시행 상태가 되지 못했다',
      'unreferenced supersede close stderr reason',
    );

    // Keep references to GREET-001 alongside GREET-003 so close rewrites old refs to GREET-003
    writeText(
      projectDir,
      'src/greet.ts',
      [
        '// policy:GREET-003',
        '// legacy ref: policy:GREET-001',
        'export function greet(name: string): string {',
        '  return `안녕하세요, ${name}님`;',
        '}',
        '',
      ].join('\n'),
    );
    writeText(
      projectDir,
      'src/greet.test.ts',
      [
        '// policy:GREET-003',
        '// legacy ref: policy:GREET-001',
        'import { greet } from "./greet.ts";',
        'void greet("세계");',
        '',
      ].join('\n'),
    );

    assertExit(
      runInstalledDh(ctx, projectDir, ['check', '--fast']),
      0,
      'check --fast before supersede close',
    );

    const close2Res = runInstalledDh(ctx, projectDir, ['change', 'close', changeId2]);
    assertExit(close2Res, 0, 'change close replace-format');
    assertContains(close2Res.stdout, 'src/greet.ts (1)', 'replaced src/greet.ts');
    assertContains(close2Res.stdout, 'src/greet.test.ts (1)', 'replaced src/greet.test.ts');
    assertContains(
      close2Res.stdout,
      'docs/policies/ui/banner.md (1)',
      'replaced docs/policies/ui/banner.md',
    );
    assertEqual(
      parseCloseDryRunSection(close2Res.stdout, 'rehashed:'),
      ['UI-001'],
      'rehashed enforced policy UI-001',
    );

    assertEqual(
      countProjectRefs(projectDir, 'policy:GREET-001'),
      0,
      'policy:GREET-001 refs across code/test/active docs',
    );
    assertContains(readText(projectDir, 'src/greet.ts'), 'policy:GREET-003', 'src/greet.ts ref');
    assertContains(
      readText(projectDir, 'src/greet.test.ts'),
      'policy:GREET-003',
      'src/greet.test.ts ref',
    );
    assertContains(
      readText(projectDir, 'docs/policies/ui/banner.md'),
      'policy:GREET-003',
      'UI-001 body replaced ref',
    );

    const reg = readParsedRegistry(projectDir);
    const uiAfter = reg.policies.find((p) => p.key === 'UI-001');
    assert(uiAfter?.rulesHash !== undefined, 'UI-001 rulesHash after close');
    assert(
      uiAfter?.rulesHash !== uiHashBefore,
      'UI-001 rulesHash must be recalculated after policy:GREET-001 -> policy:GREET-003 rewrite',
    );
    const greet3 = reg.policies.find((p) => p.key === 'GREET-003');
    assert(greet3 !== undefined, 'GREET-003 should be in policies');
    assertEqual(greet3?.status, '시행', 'GREET-003 status');
    assertEqual(greet3?.path, 'docs/policies/greeting/format-v2.md', 'GREET-003 path');

    assert(
      reg.policies.every((p) => p.key !== 'GREET-001'),
      'GREET-001 should no longer be in policies',
    );
    const retired1 = reg.retired.find((r) => r.key === 'GREET-001');
    assert(retired1 !== undefined, 'GREET-001 should be in retired');
    assertEqual(retired1?.supersededBy, 'GREET-003', 'GREET-001 supersededBy');

    assertExit(
      runInstalledDh(ctx, projectDir, ['check', '--fast']),
      0,
      'check --fast after supersede close & rehash',
    );
    assertExit(
      runInstalledDh(ctx, projectDir, ['check', '--fast', '--gate', 'merge']),
      0,
      'merge gate after supersede close',
    );

    git(ctx, projectDir, ['add', '-A']);
    git(ctx, projectDir, ['commit', '-m', 'feat: supersede GREET-001 with GREET-003']);
  });

  // 3-6: merge to main, branch feat/violations, verify all 10 forbidden rules
  runStep('3-6', 'merge to main and verify all 10 violation rules', () => {
    git(ctx, projectDir, ['checkout', 'main']);
    git(ctx, projectDir, ['merge', '--no-ff', 'feat/greeting', '-m', 'merge feat/greeting']);
    git(ctx, projectDir, ['checkout', '-b', 'feat/violations']);

    const mutateRegistry = (
      fn: (reg: {
        domains: Record<string, unknown>;
        policies: unknown[];
        retired: unknown[];
      }) => void,
    ): void => {
      const raw = readJsonRecord(projectDir, 'docs/policies/registry.json');
      if (!isRecord(raw.domains) || !Array.isArray(raw.policies) || !Array.isArray(raw.retired)) {
        throw new Error('registry.json malformed');
      }
      const copy = {
        domains: { ...raw.domains },
        policies: Array.from<unknown>(raw.policies),
        retired: Array.from<unknown>(raw.retired),
      };
      fn(copy);
      writeText(projectDir, 'docs/policies/registry.json', `${JSON.stringify(copy, null, 2)}\n`);
    };

    // 1. retired-key-reused
    mutateRegistry((reg) => {
      reg.policies.push({
        key: 'GREET-002',
        title: '재사용 테스트',
        status: '초안',
        path: 'docs/draft-policies/greeting/reused.md',
      });
    });
    const v1 = runInstalledDh(ctx, projectDir, ['check', '--fast']);
    assertExit(v1, 1, 'violation 1: retired-key-reused');
    assertRule(v1, 'retired-key-reused', 'violation 1 rule', 'docs/policies/registry.json');
    restoreClean(ctx, projectDir);

    // 2. registry-key-dropped (remove GREET-002 from retired, re-register in policies, commit)
    mutateRegistry((reg) => {
      reg.retired = reg.retired.filter((item) => !isRecord(item) || item.key !== 'GREET-002');
      reg.policies.push({
        key: 'GREET-002',
        title: '은퇴 삭제 테스트',
        status: '초안',
        path: 'docs/draft-policies/greeting/readded.md',
      });
    });
    git(ctx, projectDir, ['add', '-A']);
    git(ctx, projectDir, ['commit', '-m', 'test: drop retired GREET-002']);
    const v2 = runInstalledDh(ctx, projectDir, ['check', '--fast']);
    assertExit(v2, 1, 'violation 2: registry-key-dropped');
    assertRule(v2, 'registry-key-dropped', 'violation 2 rule', 'docs/policies/registry.json');
    git(ctx, projectDir, ['reset', '--hard', 'HEAD~1']);
    git(ctx, projectDir, ['clean', '-fd']);

    // 3. retired-missing (change new + policy new + policy drop -> remove dropped key from retired)
    const dropChangeRes = runInstalledDh(ctx, projectDir, [
      'change',
      'new',
      'drop-check',
      '--title',
      '포기 검증',
    ]);
    assertExit(dropChangeRes, 0, 'violation 3: change new');
    const dropChangeId = dropChangeRes.stdout.trim();
    const dropPolRes = runInstalledDh(ctx, projectDir, [
      'policy',
      'new',
      'GREET',
      'drop-me',
      '--title',
      '포기 대상',
      '--change',
      dropChangeId,
    ]);
    assertExit(dropPolRes, 0, 'violation 3: policy new');
    assertEqual(dropPolRes.stdout.trim(), 'GREET-004', 'violation 3 policy key');
    assertExit(
      runInstalledDh(ctx, projectDir, ['policy', 'drop', 'GREET-004', '--reason', '포기']),
      0,
      'violation 3: policy drop',
    );
    mutateRegistry((reg) => {
      reg.retired = reg.retired.filter((item) => !isRecord(item) || item.key !== 'GREET-004');
    });
    const v3 = runInstalledDh(ctx, projectDir, ['check', '--fast']);
    assertExit(v3, 1, 'violation 3: retired-missing');
    assertRule(
      v3,
      'retired-missing',
      'violation 3 rule',
      `docs/changes/${dropChangeId}/change.json`,
    );
    restoreClean(ctx, projectDir);

    // 4. enforced-without-test-ref
    writeText(
      projectDir,
      'src/greet.test.ts',
      'import { greet } from "./greet.ts";\nvoid greet("세계");\n',
    );
    const v4 = runInstalledDh(ctx, projectDir, ['check', '--fast']);
    assertExit(v4, 1, 'violation 4: enforced-without-test-ref');
    assertRule(v4, 'enforced-without-test-ref', 'violation 4 rule', 'docs/policies/registry.json');
    restoreClean(ctx, projectDir);

    // 5. status-location (draft policy located under docs/policies/)
    mutateRegistry((reg) => {
      reg.policies.push({
        key: 'GREET-099',
        title: '잘못된 위치 초안',
        status: '초안',
        path: 'docs/policies/greeting/bad-draft.md',
      });
    });
    writeText(
      projectDir,
      'docs/policies/greeting/bad-draft.md',
      '# GREET-099. 잘못된 위치 초안\n\n- 키: GREET-099\n- 상태: 초안\n- 영역: GREET (인사말)\n- 미결 질문: [미결 질문](questions/bad-draft.md)\n- 결정 기록: [결정 기록](decisions/bad-draft.md)\n',
    );
    writeText(
      projectDir,
      'docs/policies/greeting/questions/bad-draft.md',
      '# GREET-099 미결 질문\n\n- 정책: [GREET-099. 잘못된 위치 초안](../bad-draft.md)\n\n없음\n',
    );
    writeText(
      projectDir,
      'docs/policies/greeting/decisions/bad-draft.md',
      '# GREET-099 결정 기록\n\n- 정책: [GREET-099. 잘못된 위치 초안](../bad-draft.md)\n\n| 날짜 | 결정 | 결정자 | 근거 |\n| ---- | ---- | ------ | ---- |\n',
    );
    const v5 = runInstalledDh(ctx, projectDir, ['check', '--fast']);
    assertExit(v5, 1, 'violation 5: status-location');
    assertRule(v5, 'status-location', 'violation 5 rule', 'docs/policies/registry.json');
    restoreClean(ctx, projectDir);

    // 6. policy-body-changed (verify BOTH 승인 policy per docs/plan.md:495 and 시행 policy)
    const approvedChangeRes = runInstalledDh(ctx, projectDir, [
      'change',
      'new',
      'approved-body-check',
      '--title',
      '승인 본문 해시 검증',
    ]);
    assertExit(approvedChangeRes, 0, 'violation 6 (approved): change new');
    const approvedChangeId = approvedChangeRes.stdout.trim();
    const approvedPolRes = runInstalledDh(ctx, projectDir, [
      'policy',
      'new',
      'GREET',
      'approved-check',
      '--title',
      '승인 검증 정책',
      '--change',
      approvedChangeId,
    ]);
    assertExit(approvedPolRes, 0, 'violation 6 (approved): policy new');
    assertEqual(approvedPolRes.stdout.trim(), 'GREET-004', 'violation 6 approved policy key');
    fillChangeDocs(
      projectDir,
      approvedChangeId,
      '승인 본문 해시 검증',
      '승인 정책 규칙 절 수정 탐지를 검증한다.',
    );
    fillDraftPolicy({
      projectDir,
      key: 'GREET-004',
      title: '승인 검증 정책',
      fileName: 'approved-check',
      ruleText: '승인된 인사말 길이는 100자 이하로 유지한다.',
      questionText: '최대 길이를 100자로 둘 것인가?',
    });
    assertExit(
      runInstalledDh(ctx, projectDir, [
        'policy',
        'decide',
        'GREET-004',
        '--decision',
        '100자 제한 확정',
        '--decider',
        '홍길동',
        '--reason',
        '출력 안정성',
        '--question',
        '1',
      ]),
      0,
      'violation 6 (approved): policy decide',
    );
    assertExit(
      runInstalledDh(ctx, projectDir, ['policy', 'approve', 'GREET-004']),
      0,
      'violation 6 (approved): policy approve',
    );
    const approvedBody = readText(projectDir, 'docs/draft-policies/greeting/approved-check.md');
    writeText(
      projectDir,
      'docs/draft-policies/greeting/approved-check.md',
      approvedBody.replace(
        '1. 승인된 인사말 길이는 100자 이하로 유지한다.',
        '1. 승인된 인사말 길이는 100자 이하로 유지한다.\n2. 무단 추가 규칙이다.',
      ),
    );
    const v6Approved = runInstalledDh(ctx, projectDir, ['check', '--fast']);
    assertExit(v6Approved, 1, 'violation 6 (approved): policy-body-changed');
    assertRule(
      v6Approved,
      'policy-body-changed',
      'violation 6 (approved) rule',
      'docs/draft-policies/greeting/approved-check.md',
    );
    restoreClean(ctx, projectDir);

    const enforcedBody = readText(projectDir, 'docs/policies/greeting/format-v2.md');
    writeText(
      projectDir,
      'docs/policies/greeting/format-v2.md',
      enforcedBody.replace(
        '1. 인사말은 `안녕하세요, {이름}님` 형식으로 반환한다.',
        '1. 인사말은 `안녕하세요, {이름}님` 형식으로 반환한다.\n2. 무단 추가 규칙이다.',
      ),
    );
    const v6Enforced = runInstalledDh(ctx, projectDir, ['check', '--fast']);
    assertExit(v6Enforced, 1, 'violation 6 (enforced): policy-body-changed');
    assertRule(
      v6Enforced,
      'policy-body-changed',
      'violation 6 (enforced) rule',
      'docs/policies/greeting/format-v2.md',
    );
    restoreClean(ctx, projectDir);

    // 7. broken-link
    const docsReadme = readText(projectDir, 'docs/README.md');
    writeText(projectDir, 'docs/README.md', `${docsReadme}\n- [broken](does-not-exist.md)\n`);
    const v7 = runInstalledDh(ctx, projectDir, ['check', '--fast']);
    assertExit(v7, 1, 'violation 7: broken-link');
    assertRule(v7, 'broken-link', 'violation 7 rule', 'docs/README.md');
    restoreClean(ctx, projectDir);

    // 8. config-invalid
    const configObj = readJsonRecord(projectDir, 'tooling/doc-harness/config.json');
    writeText(
      projectDir,
      'tooling/doc-harness/config.json',
      `${JSON.stringify({ ...configObj, testGlobs: ['**'] }, null, 2)}\n`,
    );
    const v8 = runInstalledDh(ctx, projectDir, ['check', '--fast']);
    assertExit(v8, 1, 'violation 8: config-invalid');
    assertRule(v8, 'config-invalid', 'violation 8 rule', 'tooling/doc-harness/config.json');
    restoreClean(ctx, projectDir);

    // 9. doctor-harness-file-changed
    const skillText = readText(projectDir, '.agents/skills/dh-run/SKILL.md');
    writeText(projectDir, '.agents/skills/dh-run/SKILL.md', `${skillText}x`);
    const v9 = runInstalledDh(ctx, projectDir, ['doctor']);
    assertExit(v9, 1, 'violation 9: doctor-harness-file-changed');
    assertRule(
      v9,
      'doctor-harness-file-changed',
      'violation 9 rule',
      '.agents/skills/dh-run/SKILL.md',
    );
    restoreClean(ctx, projectDir);

    // 10. doctor-claude-skill-link
    rmSync(join(projectDir, '.claude', 'skills', 'dh-run'), { recursive: true, force: true });
    const v10 = runInstalledDh(ctx, projectDir, ['doctor']);
    assertExit(v10, 1, 'violation 10: doctor-claude-skill-link');
    assertRule(v10, 'doctor-claude-skill-link', 'violation 10 rule', '.claude/skills/dh-run');
    restoreClean(ctx, projectDir);

    assertExit(
      runInstalledDh(ctx, projectDir, ['check']),
      0,
      'dh check clean after reverting all 10 violations',
    );
    assertEqual(git(ctx, projectDir, ['status', '--porcelain']).trim(), '', 'clean tree after 3-6');
    git(ctx, projectDir, ['checkout', 'main']);
  });
}
