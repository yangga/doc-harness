import { CHANGES_ROOT, changeFolders } from '../checks/lifecycle/change-folder.ts';
import { parseChangeJson, type ChangeJson } from '../checks/lifecycle/change-json.ts';
import { kebabPattern } from '../checks/patterns.ts';
import { ExitCode, type CommandHandler, type ExitCodeValue, type Io } from '../command.ts';
import { commitOverlay, hasTargetPathConflict } from '../fs/commit.ts';
import { overlay } from '../fs/overlay.ts';
import type { FileView } from '../fs/view.ts';
import {
  parseOptions,
  renderChangeJsonTemplate,
  renderMarkdownTemplate,
  todayDate,
  validateTitleOrName,
} from './input.ts';
import {
  compareCodeUnit,
  embeddedTemplate,
  loadOpenChange,
  loadReadableRegistry,
  readOpenChange,
  reject,
  toChangeJsonData,
  usageError,
} from './lifecycle-common.ts';
import { changeClose } from './change-close.ts';
import { openProject } from './project.ts';
import { serializeChangeJson } from './serialize.ts';

const CHANGE_USAGE = 'usage: dh change <new|status|retire|close> ...\n';
const NEW_USAGE = 'usage: dh change new <slug> --title <title>\n';
const STATUS_USAGE = 'usage: dh change status [<id>]\n';
const RETIRE_USAGE = 'usage: dh change retire <id> <KEY> [--superseded-by <KEY>]\n';

const CHANGE_JSON_TEMPLATE = 'templates/change/change.json';
const PROPOSAL_TEMPLATE = 'templates/change/proposal.md';
const TASKS_TEMPLATE = 'templates/change/tasks.md';
const DECISIONS_TEMPLATE = 'templates/change/decisions.md';

function hasChangeDir(root: string, files: FileView, dir: string): boolean {
  return hasTargetPathConflict(root, files.paths(), dir);
}

export function changeNew(args: readonly string[], io: Io, now?: Date): ExitCodeValue {
  const parsed = parseOptions(args, { valueOptions: ['--title'] });
  if (parsed?.positionals.length !== 1) {
    return usageError(io, NEW_USAGE);
  }
  const [slug] = parsed.positionals;
  const title = parsed.values['--title'];
  if (slug === undefined || title === undefined) {
    return usageError(io, NEW_USAGE);
  }

  const { root, files } = openProject(io);
  const today = todayDate(now);
  const id = `${today}-${slug}`;

  if (!kebabPattern.test(slug)) {
    return reject(io, `변경 slug "${slug}" 는 소문자 kebab-case 여야 한다`);
  }
  const titleError = validateTitleOrName('--title', title);
  if (titleError !== undefined) {
    return reject(io, titleError);
  }

  const openDir = `${CHANGES_ROOT}/${id}`;
  const archiveDir = `${CHANGES_ROOT}/archive/${id}`;
  if (hasChangeDir(root, files, openDir)) {
    return reject(io, `변경 "${id}" 가 이미 있다 (${openDir})`);
  }
  if (hasChangeDir(root, files, archiveDir)) {
    return reject(io, `변경 "${id}" 가 이미 보관되어 있다 (${archiveDir})`);
  }

  const ov = overlay(files);
  ov.write(
    `${openDir}/change.json`,
    renderChangeJsonTemplate(embeddedTemplate(CHANGE_JSON_TEMPLATE), {
      ID: id,
      TITLE: title,
      CREATED_AT: today,
    }),
  );
  ov.write(
    `${openDir}/proposal.md`,
    renderMarkdownTemplate(embeddedTemplate(PROPOSAL_TEMPLATE), { TITLE: title }),
  );
  ov.write(
    `${openDir}/tasks.md`,
    renderMarkdownTemplate(embeddedTemplate(TASKS_TEMPLATE), { TITLE: title }),
  );
  ov.write(`${openDir}/decisions.md`, embeddedTemplate(DECISIONS_TEMPLATE));
  commitOverlay(root, ov);

  io.stdout(`${id}\n`);
  return ExitCode.ok;
}

function formatSection(header: string, items: readonly string[]): readonly string[] {
  return [header, ...(items.length === 0 ? ['  없음'] : items.map((item) => `  ${item}`))];
}

export function changeStatus(args: readonly string[], io: Io): ExitCodeValue {
  const parsed = parseOptions(args, {});
  if (parsed === null || parsed.positionals.length > 1) {
    return usageError(io, STATUS_USAGE);
  }

  const { files } = openProject(io);
  const [id] = parsed.positionals;
  if (id === undefined) {
    const openFolders = changeFolders(files)
      .filter((folder) => !folder.archived)
      .sort((a, b) => compareCodeUnit(a.name, b.name));
    if (openFolders.length === 0) {
      io.stdout('열린 변경이 없다\n');
      return ExitCode.ok;
    }
    const changes: ChangeJson[] = [];
    for (const folder of openFolders) {
      const change = readOpenChange(folder, files, io);
      if (change === null) return ExitCode.violation;
      changes.push(change);
    }
    for (const change of changes) {
      io.stdout(`${change.id}\t${change.title}\n`);
    }
    return ExitCode.ok;
  }

  const loaded = loadOpenChange(files, id, io);
  if (loaded === null) return ExitCode.violation;
  const { change } = loaded;

  const registry = loadReadableRegistry(files, io);
  if (registry === null) return ExitCode.violation;

  const policies = registry.policies
    .filter((policy) => policy.change === id)
    .sort((a, b) => compareCodeUnit(a.key, b.key))
    .map((policy) => `${policy.key} (${policy.status}) ${policy.title}`);
  const retires = change.retires.map((item) => `${item.key} -> ${item.supersededBy ?? '없음'}`);
  const dropped = change.dropped.map((item) => item.key);

  const lines = [
    `id: ${change.id}`,
    `title: ${change.title}`,
    `createdAt: ${change.createdAt}`,
    ...formatSection('policies:', policies),
    ...formatSection('retires:', retires),
    ...formatSection('dropped:', dropped),
  ];
  io.stdout(`${lines.join('\n')}\n`);
  return ExitCode.ok;
}

export function changeRetire(args: readonly string[], io: Io): ExitCodeValue {
  const parsed = parseOptions(args, { valueOptions: ['--superseded-by'] });
  if (parsed?.positionals.length !== 2) {
    return usageError(io, RETIRE_USAGE);
  }
  const [id, key] = parsed.positionals;
  if (id === undefined || key === undefined) {
    return usageError(io, RETIRE_USAGE);
  }
  const supersededBy = parsed.values['--superseded-by'];

  const { root, files } = openProject(io);
  const registry = loadReadableRegistry(files, io);
  if (registry === null) return ExitCode.violation;

  const loaded = loadOpenChange(files, id, io);
  if (loaded === null) return ExitCode.violation;
  const { folder, change } = loaded;
  const openFolders = changeFolders(files)
    .filter((item) => !item.archived)
    .sort((a, b) => compareCodeUnit(a.name, b.name));

  const target = registry.policies.find((policy) => policy.key === key);
  if (target?.status !== '시행') {
    return reject(
      io,
      target === undefined
        ? `정책 "${key}" 이 registry 에 없다`
        : `정책 "${key}" 은 시행 정책이 아니다 (현재 상태: ${target.status})`,
    );
  }

  if (change.retires.some((item) => item.key === key)) {
    return reject(io, `정책 "${key}" 은 이미 변경 "${id}" 의 retires 에 있다`);
  }
  const supersededByKey = change.retires.find((item) => item.supersededBy === key);
  if (supersededByKey !== undefined) {
    return reject(
      io,
      `정책 "${key}" 은 이미 변경 "${id}" 의 retires("${supersededByKey.key}") 에서 대체 정책으로 지정되어 있어 은퇴할 수 없다`,
    );
  }
  for (const other of openFolders) {
    if (other.name === id || !files.exists(other.jsonPath)) continue;
    const otherParsed = parseChangeJson(files.read(other.jsonPath), other.name);
    if (!otherParsed.ok || otherParsed.change.result !== null) continue;
    if (otherParsed.change.retires.some((item) => item.key === key)) {
      return reject(io, `정책 "${key}" 은 이미 다른 열린 변경 "${other.name}" 의 retires 에 있다`);
    }
  }

  if (supersededBy !== undefined) {
    if (supersededBy === key) {
      return reject(io, `supersededBy "${supersededBy}" 는 은퇴할 정책 "${key}" 자신일 수 없다`);
    }
    if (change.retires.some((item) => item.key === supersededBy)) {
      return reject(
        io,
        `supersededBy "${supersededBy}" 는 이미 변경 "${id}" 의 retires 에 올라 있어 대체 정책이 될 수 없다`,
      );
    }
    const successor = registry.policies.find((policy) => policy.key === supersededBy);
    const validSuccessor =
      successor !== undefined && (successor.status === '시행' || successor.change === id);
    if (!validSuccessor) {
      return reject(
        io,
        `supersededBy "${supersededBy}" 는 변경 "${id}" 의 초안·승인 정책이나 기존 시행 정책이어야 한다`,
      );
    }
  }

  const data = toChangeJsonData(change);
  const ov = overlay(files);
  ov.write(
    folder.jsonPath,
    serializeChangeJson({
      ...data,
      retires: [...data.retires, { key, supersededBy: supersededBy ?? null }],
    }),
  );
  commitOverlay(root, ov);
  return ExitCode.ok;
}

export const changeCommand: CommandHandler = (args, io) => {
  const [subcommand, ...rest] = args;
  switch (subcommand) {
    case 'new':
      return Promise.resolve(changeNew(rest, io));
    case 'status':
      return Promise.resolve(changeStatus(rest, io));
    case 'retire':
      return Promise.resolve(changeRetire(rest, io));
    case 'close':
      return Promise.resolve(changeClose(rest, io));
    default:
      return Promise.resolve(usageError(io, CHANGE_USAGE));
  }
};
