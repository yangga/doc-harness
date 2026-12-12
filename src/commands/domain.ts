import { isDomainCode, kebabPattern } from '../checks/patterns.ts';
import { REGISTRY_PATH } from '../checks/registry.ts';
import { ExitCode, type CommandHandler, type ExitCodeValue, type Io } from '../command.ts';
import { commitOverlay, hasTargetPathConflict } from '../fs/commit.ts';
import { overlay } from '../fs/overlay.ts';
import { parseOptions, renderMarkdownTemplate, validateTitleOrName } from './input.ts';
import {
  embeddedTemplate,
  loadReadableRegistry,
  reject,
  toRegistryData,
  usageError,
} from './lifecycle-common.ts';
import { openProject } from './project.ts';
import { serializeRegistry } from './serialize.ts';

const USAGE = 'usage: dh domain add <CODE> <folder> --name <name>\n';
const GLOSSARY_TEMPLATE_PATH = 'templates/glossary/glossary.md';

function runDomainAdd(rest: readonly string[], io: Io): ExitCodeValue {
  const parsed = parseOptions(rest, { valueOptions: ['--name'] });
  if (parsed?.positionals.length !== 2) {
    return usageError(io, USAGE);
  }
  const [code, folder] = parsed.positionals;
  const name = parsed.values['--name'];
  if (code === undefined || folder === undefined || name === undefined) {
    return usageError(io, USAGE);
  }

  const { root, files } = openProject(io);
  const registry = loadReadableRegistry(files, io);
  if (registry === null) return ExitCode.violation;

  if (!isDomainCode(code)) {
    return reject(io, `영역 코드 "${code}" 는 대문자 2~8자여야 하며 TODO·TBD 는 쓸 수 없다`);
  }
  if (
    !kebabPattern.test(folder) ||
    folder === 'questions' ||
    folder === 'decisions' ||
    folder === 'readme'
  ) {
    return reject(
      io,
      `영역 폴더 "${folder}" 는 소문자 kebab-case 여야 하며 questions·decisions·readme 는 쓸 수 없다`,
    );
  }
  const nameError = validateTitleOrName('--name', name);
  if (nameError !== undefined) {
    return reject(io, nameError);
  }
  if (registry.domains.some((domain) => domain.code === code)) {
    return reject(io, `영역 코드 "${code}" 가 이미 있다`);
  }
  const folderOwner = registry.domains.find((domain) => domain.folder === folder);
  if (folderOwner !== undefined) {
    return reject(io, `영역 폴더 "${folder}" 는 이미 ${folderOwner.code} 영역이 쓰고 있다`);
  }
  const glossaryPath = `docs/glossary/${folder}.md`;
  if (hasTargetPathConflict(root, files.paths(), glossaryPath)) {
    return reject(io, `용어집 파일 경로 "${glossaryPath}" 이 이미 있거나 충돌한다`);
  }

  const glossaryContent = renderMarkdownTemplate(embeddedTemplate(GLOSSARY_TEMPLATE_PATH), {
    DOMAIN: code,
    DOMAIN_NAME: name,
  });
  const nextRegistry = toRegistryData(registry);
  nextRegistry.domains.push({ code, name, folder });

  const ov = overlay(files);
  ov.write(glossaryPath, glossaryContent);
  ov.write(REGISTRY_PATH, serializeRegistry(nextRegistry));
  commitOverlay(root, ov, { last: [REGISTRY_PATH] });
  return ExitCode.ok;
}

export const domainCommand: CommandHandler = (args, io) => {
  const [subcommand, ...rest] = args;
  if (subcommand !== 'add') {
    return Promise.resolve(usageError(io, USAGE));
  }
  return Promise.resolve(runDomainAdd(rest, io));
};
