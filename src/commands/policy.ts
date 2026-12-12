import { changeFolders } from '../checks/lifecycle/change-folder.ts';
import { parseChangeJson } from '../checks/lifecycle/change-json.ts';
import { checkAmbiguity } from '../checks/lifecycle/policy-rules.ts';
import { rulesHash } from '../checks/lifecycle/rules-hash.ts';
import { metaBlock, readMarkdown } from '../checks/markdown.ts';
import { kebabPattern, keyLikeNamePattern } from '../checks/patterns.ts';
import {
  checkDecisions,
  checkPolicyBody,
  checkQuestions,
  decisionTableOf,
  humanDecisionRows,
  isAgentDecider,
  isNone,
} from '../checks/policies/docs.ts';
import { DRAFT_ROOT, companionPath, policyFiles, policyRoots } from '../checks/policies/paths.ts';
import { findReferences } from '../checks/references.ts';
import { REGISTRY_PATH, isUsableDomain, type PolicyEntry } from '../checks/registry.ts';
import { ExitCode, type CommandHandler, type ExitCodeValue, type Io } from '../command.ts';
import { commitOverlay, hasTargetPathConflict } from '../fs/commit.ts';
import { overlay } from '../fs/overlay.ts';
import { formatProblems } from '../output.ts';
import {
  parseOptions,
  renderMarkdownTemplate,
  todayDate,
  validateTableCell,
  validateTitleOrName,
} from './input.ts';
import {
  compareCodeUnit,
  embeddedTemplate,
  loadOpenChange,
  loadReadableRegistry,
  loadUsableConfig,
  reject,
  toChangeJsonData,
  toRegistryData,
  usageError,
} from './lifecycle-common.ts';
import {
  appendChangeDecisionRow,
  appendPolicyDecisionRow,
  removeQuestionRow,
  updatePolicyBodyMeta,
} from './markdown-edit.ts';
import { openProject } from './project.ts';
import { policyRekey } from './policy-rekey.ts';
import { nextPolicyKey, serializeChangeJson, serializeRegistry } from './serialize.ts';

const POLICY_USAGE = 'usage: dh policy <new|decide|approve|reopen|drop|amend|rekey> ...\n';
const NEW_USAGE = 'usage: dh policy new <DOMAIN> <name> --title <title> --change <id>\n';
const DECIDE_USAGE =
  'usage: dh policy decide <KEY> --decision <text> --decider <name> --reason <text> [--question <number>]\n';
const APPROVE_USAGE = 'usage: dh policy approve <KEY>\n';
const REOPEN_USAGE = 'usage: dh policy reopen <KEY>\n';
const DROP_USAGE = 'usage: dh policy drop <KEY> --reason <text>\n';
const AMEND_USAGE = 'usage: dh policy amend <KEY> --decider <name> --reason <text>\n';
const APPROVE_BLOCKING_RULES: ReadonlySet<string> = new Set([
  'placeholder-left',
  'missing-section',
  'empty-section',
  'section-order',
  'policy-body-ambiguous',
  'separated-section',
]);
const AMEND_BLOCKING_RULES: ReadonlySet<string> = new Set([
  'policy-body-ambiguous',
  'section-order',
  'missing-section',
  'empty-section',
  'placeholder-left',
  'separated-section',
]);

const POLICY_TEMPLATE = 'templates/policy/policy.md';
const QUESTIONS_TEMPLATE = 'templates/policy/questions/policy.md';
const DECISIONS_TEMPLATE = 'templates/policy/decisions/policy.md';

export function policyNew(args: readonly string[], io: Io): ExitCodeValue {
  const parsed = parseOptions(args, { valueOptions: ['--title', '--change'] });
  if (parsed?.positionals.length !== 2) {
    return usageError(io, NEW_USAGE);
  }
  const [domainCode, name] = parsed.positionals;
  const title = parsed.values['--title'];
  const changeId = parsed.values['--change'];
  if (
    domainCode === undefined ||
    name === undefined ||
    title === undefined ||
    changeId === undefined
  ) {
    return usageError(io, NEW_USAGE);
  }

  const { root, files } = openProject(io);
  const registry = loadReadableRegistry(files, io);
  if (registry === null) return ExitCode.violation;

  const domain = registry.domains.find((item) => item.code === domainCode);
  if (domain === undefined) {
    return reject(io, `영역 "${domainCode}" 이 registry 에 없다`);
  }
  if (!isUsableDomain(domain)) {
    return reject(io, `영역 "${domainCode}" 의 설정이 올바르지 않다`);
  }

  const openChange = loadOpenChange(files, changeId, io);
  if (openChange === null) return ExitCode.violation;

  if (!kebabPattern.test(name) || keyLikeNamePattern.test(name) || name === 'readme') {
    return reject(
      io,
      `정책 파일 이름 "${name}" 은 소문자 kebab-case 여야 하며 소문자 키 모양이나 readme 일 수 없다`,
    );
  }

  const titleError = validateTitleOrName('--title', title);
  if (titleError !== undefined) {
    return reject(io, titleError);
  }

  const draftBodyPath = `${DRAFT_ROOT}/${domain.folder}/${name}.md`;
  for (const policyRoot of policyRoots) {
    const bodyPath = `${policyRoot}/${domain.folder}/${name}.md`;
    const bodyPathLower = bodyPath.toLowerCase();
    if (registry.policies.some((policy) => policy.path.toLowerCase() === bodyPathLower)) {
      return reject(io, `정책 경로 "${bodyPath}" 가 이미 registry 에 등록되어 있다`);
    }
    for (const filePath of policyFiles(bodyPath)) {
      if (hasTargetPathConflict(root, files.paths(), filePath)) {
        return reject(io, `정책 파일 경로 "${filePath}" 이 이미 있거나 충돌한다`);
      }
    }
  }

  const key = nextPolicyKey(domain.code, [
    ...registry.policies.map((policy) => policy.key),
    ...registry.retired.map((item) => item.key),
  ]);
  if (key === null) {
    return reject(io, `영역 "${domain.code}" 의 다음 정책 키 번호가 999 를 넘는다`);
  }

  const vars = {
    KEY: key,
    TITLE: title,
    DOMAIN: domain.code,
    DOMAIN_NAME: domain.name,
    FILE: name,
  };
  const nextRegistry = toRegistryData(registry);
  nextRegistry.policies.push({
    key,
    title,
    status: '초안',
    path: draftBodyPath,
    change: changeId,
  });

  const ov = overlay(files);
  ov.write(draftBodyPath, renderMarkdownTemplate(embeddedTemplate(POLICY_TEMPLATE), vars));
  ov.write(
    companionPath(draftBodyPath, 'questions'),
    renderMarkdownTemplate(embeddedTemplate(QUESTIONS_TEMPLATE), vars),
  );
  ov.write(
    companionPath(draftBodyPath, 'decisions'),
    renderMarkdownTemplate(embeddedTemplate(DECISIONS_TEMPLATE), vars),
  );
  ov.write(REGISTRY_PATH, serializeRegistry(nextRegistry));
  commitOverlay(root, ov, { last: [REGISTRY_PATH] });

  io.stdout(`${key}\n`);
  return ExitCode.ok;
}

export function policyDecide(args: readonly string[], io: Io, now?: Date): ExitCodeValue {
  const parsed = parseOptions(args, {
    valueOptions: ['--decision', '--decider', '--reason', '--question'],
  });
  if (parsed?.positionals.length !== 1) {
    return usageError(io, DECIDE_USAGE);
  }
  const [key] = parsed.positionals;
  const decision = parsed.values['--decision'];
  const decider = parsed.values['--decider'];
  const reason = parsed.values['--reason'];
  const question = parsed.values['--question'];
  if (
    key === undefined ||
    decision === undefined ||
    decider === undefined ||
    reason === undefined
  ) {
    return usageError(io, DECIDE_USAGE);
  }

  const { root, files } = openProject(io);
  const registry = loadReadableRegistry(files, io);
  if (registry === null) return ExitCode.violation;

  const policy = registry.policies.find((item) => item.key === key);
  if (policy === undefined) {
    return reject(io, `정책 "${key}" 이 registry 에 없다`);
  }
  if (policy.status === '시행') {
    return reject(
      io,
      `시행 정책 "${key}" 에는 policy decide 를 쓸 수 없다(뜻이 같은 손질은 dh policy amend, 규칙 변경은 새 키로 대체한다)`,
    );
  }

  const cells: readonly (readonly [string, string])[] = [
    ['--decision', decision],
    ['--decider', decider],
    ['--reason', reason],
  ];
  for (const [label, value] of cells) {
    const error = validateTableCell(label, value);
    if (error !== undefined) return reject(io, error);
  }
  if (isAgentDecider(decider)) {
    return reject(
      io,
      `결정자 "${decider}" 은 AI 에이전트다. 결정은 사람만 한다. 사람에게 묻고 그 사람을 적는다`,
    );
  }

  const decisionsPath = companionPath(policy.path, 'decisions');
  if (!files.exists(decisionsPath)) {
    return reject(io, `결정 기록 파일 "${decisionsPath}" 이 없다`);
  }
  const nextDecisions = appendPolicyDecisionRow(files.read(decisionsPath), [
    todayDate(now),
    decision,
    decider,
    reason,
  ]);
  if (nextDecisions === null) {
    return reject(
      io,
      `결정 기록 파일 "${decisionsPath}" 이 유효한 결정 표(날짜, 결정, 결정자, 근거)가 아니다`,
    );
  }

  let nextQuestions: { readonly path: string; readonly content: string } | undefined;
  if (question !== undefined) {
    if (question.trim() === '') {
      return reject(io, '--question 값이 비어 있다');
    }
    if (question.trim() !== question) {
      return reject(io, '--question 값 앞뒤에 공백을 둘 수 없다');
    }
    const questionsPath = companionPath(policy.path, 'questions');
    if (!files.exists(questionsPath)) {
      return reject(io, `미결 질문 파일 "${questionsPath}" 이 없다`);
    }
    const removed = removeQuestionRow(files.read(questionsPath), question);
    if (!removed.ok) {
      return reject(io, `${questionsPath}: ${removed.reason}`);
    }
    nextQuestions = { path: questionsPath, content: removed.content };
  }

  const ov = overlay(files);
  ov.write(decisionsPath, nextDecisions);
  if (nextQuestions !== undefined) {
    ov.write(nextQuestions.path, nextQuestions.content);
  }
  commitOverlay(root, ov);
  return ExitCode.ok;
}

export function policyApprove(args: readonly string[], io: Io, now?: Date): ExitCodeValue {
  const parsed = parseOptions(args, {});
  if (parsed?.positionals.length !== 1) {
    return usageError(io, APPROVE_USAGE);
  }
  const [key] = parsed.positionals;
  if (key === undefined) {
    return usageError(io, APPROVE_USAGE);
  }

  const { root, files } = openProject(io);
  const registry = loadReadableRegistry(files, io);
  if (registry === null) return ExitCode.violation;

  const policyIndex = registry.policies.findIndex((item) => item.key === key);
  const policy = policyIndex === -1 ? undefined : registry.policies[policyIndex];
  if (policy === undefined) {
    return reject(io, `정책 "${key}" 이 registry 에 없다`);
  }
  if (policy.status !== '초안') {
    return reject(io, `초안 정책만 승인할 수 있다("${key}" 의 현재 상태: ${policy.status})`);
  }

  const questionsPath = companionPath(policy.path, 'questions');
  const decisionsPath = companionPath(policy.path, 'decisions');
  if (!files.exists(policy.path)) {
    return reject(io, `정책 본문 파일 "${policy.path}" 이 없다`);
  }
  if (!files.exists(questionsPath)) {
    return reject(io, `미결 질문 파일 "${questionsPath}" 이 없다`);
  }
  if (!files.exists(decisionsPath)) {
    return reject(io, `결정 기록 파일 "${decisionsPath}" 이 없다`);
  }

  const body = files.read(policy.path);
  const questions = files.read(questionsPath);
  const decisions = files.read(decisionsPath);

  if (!isNone(metaBlock(readMarkdown(questions)).body)) {
    return reject(io, `미결 질문이 남아 있다: "${questionsPath}" 본문이 "없음" 이어야 한다`);
  }

  const decisionTable = decisionTableOf(metaBlock(readMarkdown(decisions)).body);
  if (decisionTable === undefined || humanDecisionRows(decisionTable).length === 0) {
    return reject(
      io,
      `사람 결정이 없다: "${decisionsPath}" 에 유효한 사람 결정 행이 1행 이상 있어야 한다`,
    );
  }

  const today = todayDate(now);
  const updatedBody = updatePolicyBodyMeta(body, { status: '승인', approvalDate: today });
  const hash = rulesHash(updatedBody);
  const candidate: PolicyEntry = {
    ...policy,
    status: '승인',
    rulesHash: hash,
  };
  const dash = policy.key.indexOf('-');
  const domainCode = dash === -1 ? '' : policy.key.slice(0, dash);
  const foundDomain = registry.domains.find((item) => item.code === domainCode);
  const domain = foundDomain !== undefined && isUsableDomain(foundDomain) ? foundDomain : undefined;

  const ov = overlay(files);
  ov.write(policy.path, updatedBody);

  const violations = [
    ...checkPolicyBody(candidate, domain, updatedBody),
    ...checkQuestions(candidate, questions),
    ...checkDecisions(candidate, decisions),
    ...checkAmbiguity(candidate, ov),
  ].filter((problem) => APPROVE_BLOCKING_RULES.has(problem.rule));
  if (violations.length > 0) {
    io.stderr(formatProblems(violations));
    return ExitCode.violation;
  }

  const nextRegistry = toRegistryData(registry);
  nextRegistry.policies = nextRegistry.policies.map((item, index) =>
    index === policyIndex ? { ...item, status: '승인', rulesHash: hash } : item,
  );
  ov.write(REGISTRY_PATH, serializeRegistry(nextRegistry));
  commitOverlay(root, ov, { last: [REGISTRY_PATH] });
  return ExitCode.ok;
}

export function policyReopen(args: readonly string[], io: Io): ExitCodeValue {
  const parsed = parseOptions(args, {});
  if (parsed?.positionals.length !== 1) {
    return usageError(io, REOPEN_USAGE);
  }
  const [key] = parsed.positionals;
  if (key === undefined) {
    return usageError(io, REOPEN_USAGE);
  }

  const { root, files } = openProject(io);
  const registry = loadReadableRegistry(files, io);
  if (registry === null) return ExitCode.violation;

  const policyIndex = registry.policies.findIndex((item) => item.key === key);
  const policy = policyIndex === -1 ? undefined : registry.policies[policyIndex];
  if (policy === undefined) {
    return reject(io, `정책 "${key}" 이 registry 에 없다`);
  }
  if (policy.status !== '승인') {
    return reject(io, `승인 정책만 다시 열 수 있다("${key}" 의 현재 상태: ${policy.status})`);
  }
  if (!files.exists(policy.path)) {
    return reject(io, `정책 본문 파일 "${policy.path}" 이 없다`);
  }

  const updatedBody = updatePolicyBodyMeta(files.read(policy.path), {
    status: '초안',
    approvalDate: null,
  });
  const nextRegistry = toRegistryData(registry);
  nextRegistry.policies = nextRegistry.policies.map((item, index) =>
    index === policyIndex
      ? {
          key: item.key,
          title: item.title,
          status: '초안',
          path: item.path,
          ...(item.change === undefined ? {} : { change: item.change }),
        }
      : item,
  );

  const ov = overlay(files);
  ov.write(policy.path, updatedBody);
  ov.write(REGISTRY_PATH, serializeRegistry(nextRegistry));
  commitOverlay(root, ov, { last: [REGISTRY_PATH] });
  return ExitCode.ok;
}

export function policyDrop(args: readonly string[], io: Io, now?: Date): ExitCodeValue {
  const parsed = parseOptions(args, { valueOptions: ['--reason'] });
  if (parsed?.positionals.length !== 1) {
    return usageError(io, DROP_USAGE);
  }
  const [key] = parsed.positionals;
  const reason = parsed.values['--reason'];
  if (key === undefined || reason === undefined) {
    return usageError(io, DROP_USAGE);
  }

  const { root, files } = openProject(io);
  const registry = loadReadableRegistry(files, io);
  if (registry === null) return ExitCode.violation;
  const config = loadUsableConfig(files, io)?.config ?? null;
  if (config === null) return ExitCode.violation;

  const policyIndex = registry.policies.findIndex((item) => item.key === key);
  const policy = policyIndex === -1 ? undefined : registry.policies[policyIndex];
  if (policy === undefined) {
    return reject(io, `정책 "${key}" 이 registry 에 없다`);
  }
  if (policy.status === '시행') {
    return reject(
      io,
      `시행 정책 "${key}" 은 포기할 수 없다(시행 정책 은퇴는 dh change retire 를 사용한다)`,
    );
  }

  const reasonError = validateTableCell('--reason', reason);
  if (reasonError !== undefined) {
    return reject(io, reasonError);
  }

  if (policy.change === undefined) {
    return reject(io, `정책 "${key}" 에 연결된 변경(change)이 없다`);
  }
  const loadedChange = loadOpenChange(files, policy.change, io);
  if (loadedChange === null) return ExitCode.violation;

  const decisionsPath = `${loadedChange.folder.dir}/decisions.md`;
  if (!files.exists(decisionsPath)) {
    return reject(io, `변경 결정 파일 "${decisionsPath}" 이 없다`);
  }
  const today = todayDate(now);
  const nextDecisions = appendChangeDecisionRow(files.read(decisionsPath), [
    today,
    `${key} 포기`,
    '사용자',
    reason,
  ]);
  if (nextDecisions === null) {
    return reject(
      io,
      `변경 결정 파일 "${decisionsPath}" 이 "없음" 이거나 유효한 결정 표(날짜, 결정, 결정자, 근거)가 아니다`,
    );
  }

  const openFolders = changeFolders(files)
    .filter((folder) => !folder.archived)
    .sort((a, b) => compareCodeUnit(a.name, b.name));
  const supersedingChanges: string[] = [];
  for (const folder of openFolders) {
    if (!files.exists(folder.jsonPath)) continue;
    const parsedChange = parseChangeJson(files.read(folder.jsonPath), folder.name);
    if (!parsedChange.ok || parsedChange.change.result !== null) continue;
    if (parsedChange.change.retires.some((item) => item.supersededBy === key)) {
      supersedingChanges.push(folder.name);
    }
  }
  if (supersedingChanges.length > 0) {
    const details = supersedingChanges
      .map(
        (id) =>
          `열린 변경 "${id}" 의 retires[].supersededBy 가 "${key}" 를 가리킨다. 먼저 docs/changes/${id}/change.json 에서 해당 항목을 수정한다`,
      )
      .join('\n');
    return reject(io, details);
  }

  const droppedFiles = new Set(policyFiles(policy.path));
  const remainingRefs = findReferences(files, config).filter(
    (ref) => ref.value === key && !droppedFiles.has(ref.file),
  );
  if (remainingRefs.length > 0) {
    const locations = remainingRefs.map((ref) => `  ${ref.file}:${String(ref.line)}`).join('\n');
    return reject(
      io,
      `정책 "${key}" 에 대한 참조(policy:${key})가 남아 있어 포기할 수 없다:\n${locations}`,
    );
  }

  const ov = overlay(files);
  for (const filePath of policyFiles(policy.path)) {
    if (ov.exists(filePath)) {
      ov.remove(filePath);
    }
  }
  const changeData = toChangeJsonData(loadedChange.change);
  const nextDropped = changeData.dropped.includes(key)
    ? changeData.dropped
    : [...changeData.dropped, key];
  ov.write(
    loadedChange.folder.jsonPath,
    serializeChangeJson({
      ...changeData,
      dropped: nextDropped,
    }),
  );
  ov.write(decisionsPath, nextDecisions);
  const nextRegistry = toRegistryData(registry);
  nextRegistry.policies = nextRegistry.policies.filter((_, index) => index !== policyIndex);
  nextRegistry.retired.push({
    key: policy.key,
    title: policy.title,
    was: policy.status,
    date: today,
    change: policy.change,
    supersededBy: null,
  });
  ov.write(REGISTRY_PATH, serializeRegistry(nextRegistry));
  commitOverlay(root, ov, { last: [REGISTRY_PATH] });
  return ExitCode.ok;
}

export function policyAmend(args: readonly string[], io: Io, now?: Date): ExitCodeValue {
  const parsed = parseOptions(args, { valueOptions: ['--decider', '--reason'] });
  if (parsed?.positionals.length !== 1) {
    return usageError(io, AMEND_USAGE);
  }
  const [key] = parsed.positionals;
  const decider = parsed.values['--decider'];
  const reason = parsed.values['--reason'];
  if (key === undefined || decider === undefined || reason === undefined) {
    return usageError(io, AMEND_USAGE);
  }

  const { root, files } = openProject(io);
  const registry = loadReadableRegistry(files, io);
  if (registry === null) return ExitCode.violation;

  const policyIndex = registry.policies.findIndex((item) => item.key === key);
  const policy = policyIndex === -1 ? undefined : registry.policies[policyIndex];
  if (policy === undefined) {
    return reject(io, `정책 "${key}" 이 registry 에 없다`);
  }
  if (policy.status === '초안') {
    return reject(
      io,
      `승인 또는 시행 정책만 손질할 수 있다("${key}" 의 현재 상태: ${policy.status})`,
    );
  }

  const cells: readonly (readonly [string, string])[] = [
    ['--decider', decider],
    ['--reason', reason],
  ];
  for (const [label, value] of cells) {
    const error = validateTableCell(label, value);
    if (error !== undefined) return reject(io, error);
  }
  if (isAgentDecider(decider)) {
    return reject(
      io,
      `결정자 "${decider}" 은 AI 에이전트다. 결정은 사람만 한다. 사람에게 묻고 그 사람을 적는다`,
    );
  }

  const decisionsPath = companionPath(policy.path, 'decisions');
  if (!files.exists(policy.path)) {
    return reject(io, `정책 본문 파일 "${policy.path}" 이 없다`);
  }
  if (!files.exists(decisionsPath)) {
    return reject(io, `결정 기록 파일 "${decisionsPath}" 이 없다`);
  }

  const today = todayDate(now);
  const nextDecisions = appendPolicyDecisionRow(files.read(decisionsPath), [
    today,
    '규칙 절 손질',
    decider,
    reason,
  ]);
  if (nextDecisions === null) {
    return reject(
      io,
      `결정 기록 파일 "${decisionsPath}" 이 유효한 결정 표(날짜, 결정, 결정자, 근거)가 아니다`,
    );
  }

  const body = files.read(policy.path);
  const newHash = rulesHash(body);
  if (newHash === policy.rulesHash) {
    return reject(io, `정책 "${key}" 의 규칙 절 해시가 그대로다(규칙 절을 손질한 뒤에 실행한다)`);
  }

  const dash = policy.key.indexOf('-');
  const domainCode = dash === -1 ? '' : policy.key.slice(0, dash);
  const foundDomain = registry.domains.find((item) => item.code === domainCode);
  const domain = foundDomain !== undefined && isUsableDomain(foundDomain) ? foundDomain : undefined;

  const violations = [
    ...checkPolicyBody(policy, domain, body),
    ...checkAmbiguity(policy, files),
  ].filter((problem) => AMEND_BLOCKING_RULES.has(problem.rule));
  if (violations.length > 0) {
    io.stderr(formatProblems(violations));
    return ExitCode.violation;
  }

  const nextRegistry = toRegistryData(registry);
  nextRegistry.policies = nextRegistry.policies.map((item, index) =>
    index === policyIndex ? { ...item, rulesHash: newHash } : item,
  );

  const ov = overlay(files);
  ov.write(decisionsPath, nextDecisions);
  ov.write(REGISTRY_PATH, serializeRegistry(nextRegistry));
  commitOverlay(root, ov, { last: [REGISTRY_PATH] });
  return ExitCode.ok;
}

export const policyCommand: CommandHandler = (args, io) => {
  const [subcommand, ...rest] = args;
  switch (subcommand) {
    case 'new':
      return Promise.resolve(policyNew(rest, io));
    case 'decide':
      return Promise.resolve(policyDecide(rest, io));
    case 'approve':
      return Promise.resolve(policyApprove(rest, io));
    case 'reopen':
      return Promise.resolve(policyReopen(rest, io));
    case 'drop':
      return Promise.resolve(policyDrop(rest, io));
    case 'amend':
      return Promise.resolve(policyAmend(rest, io));
    case 'rekey':
      return Promise.resolve(policyRekey(rest, io));
    default:
      return Promise.resolve(usageError(io, POLICY_USAGE));
  }
};
