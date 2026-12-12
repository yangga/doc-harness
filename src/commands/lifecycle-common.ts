import { loadConfig, type LoadedConfig } from '../checks/config.ts';
import { changeFolders, type ChangeFolder } from '../checks/lifecycle/change-folder.ts';
import { parseChangeJson, type ChangeJson } from '../checks/lifecycle/change-json.ts';
import { changeIdPattern } from '../checks/patterns.ts';
import { readRegistry, type Registry } from '../checks/registry.ts';
import { ExitCode, type ExitCodeValue, type Io } from '../command.ts';
import { embeddedFiles } from '../embedded/files.ts';
import type { FileView } from '../fs/view.ts';
import { formatProblem, formatProblems } from '../output.ts';
import type { ChangeJsonData, MutableRegistryData } from './serialize.ts';

function withNewline(text: string): string {
  return text.endsWith('\n') ? text : `${text}\n`;
}

export function reject(io: Io, message: string): ExitCodeValue {
  io.stderr(withNewline(message));
  return ExitCode.violation;
}

export function usageError(io: Io, usage: string): ExitCodeValue {
  io.stderr(withNewline(usage));
  return ExitCode.internal;
}

export function compareCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface LoadedOpenChange {
  readonly folder: ChangeFolder;
  readonly change: ChangeJson;
}

export function readOpenChange(folder: ChangeFolder, files: FileView, io: Io): ChangeJson | null {
  if (!changeIdPattern.test(folder.name)) {
    reject(io, `${folder.jsonPath}:1 변경 폴더 이름은 YYYY-MM-DD-slug 여야 한다`);
    return null;
  }
  if (!files.exists(folder.jsonPath)) {
    reject(io, `${folder.jsonPath} 가 없다`);
    return null;
  }
  const parsed = parseChangeJson(files.read(folder.jsonPath), folder.name);
  if (!parsed.ok) {
    reject(io, `${folder.jsonPath}:${String(parsed.line)} ${parsed.reason}`);
    return null;
  }
  if (parsed.change.result !== null) {
    reject(
      io,
      `${folder.jsonPath}:${String(parsed.change.resultLine)} result 는 null 이어야 한다(열린 변경)`,
    );
    return null;
  }
  return parsed.change;
}

export function loadOpenChange(files: FileView, id: string, io: Io): LoadedOpenChange | null {
  const allFolders = changeFolders(files);
  const folder = allFolders.find((item) => !item.archived && item.name === id);
  if (folder === undefined) {
    const archived = allFolders.some((item) => item.archived && item.name === id);
    reject(io, archived ? `변경 "${id}" 는 이미 보관되어 있다` : `열린 변경 "${id}" 이 없다`);
    return null;
  }
  const change = readOpenChange(folder, files, io);
  if (change === null) return null;
  return { folder, change };
}

export function loadReadableRegistry(files: FileView, io: Io): Registry | null {
  const result = readRegistry(files);
  if (!result.ok) {
    io.stderr(`${formatProblem(result.problem)}\n`);
    return null;
  }
  return result.registry;
}

export function loadUsableConfig(files: FileView, io: Io): LoadedConfig | null {
  const loaded = loadConfig(files);
  if (loaded.config === null) {
    io.stderr(formatProblems(loaded.problems));
    return null;
  }
  return loaded;
}

export function embeddedTemplate(path: string): string {
  const content = Object.hasOwn(embeddedFiles, path) ? embeddedFiles[path] : undefined;
  if (content === undefined) {
    throw new Error(`embedded template not found: ${path}`);
  }
  return content;
}

export function toChangeJsonData(change: ChangeJson): ChangeJsonData {
  return {
    id: change.id,
    title: change.title,
    createdAt: change.createdAt,
    retires: change.retires.map((item) => ({
      key: item.key,
      supersededBy: item.supersededBy,
    })),
    dropped: change.dropped.map((item) => item.key),
    result:
      change.result === null
        ? null
        : {
            closedAt: change.result.closedAt,
            enforced: change.result.enforced.map((item) => item.key),
            retired: change.result.retired.map((item) => item.key),
          },
  };
}

export function toRegistryData(registry: Registry): MutableRegistryData {
  return {
    domains: registry.domains.map((domain) => ({
      code: domain.code,
      name: domain.name,
      folder: domain.folder,
    })),
    policies: registry.policies.map((policy) => ({
      key: policy.key,
      title: policy.title,
      status: policy.status,
      path: policy.path,
      ...(policy.rulesHash === undefined ? {} : { rulesHash: policy.rulesHash }),
      ...(policy.change === undefined ? {} : { change: policy.change }),
    })),
    retired: registry.retired.map((item) => ({
      key: item.key,
      title: item.title,
      was: item.was,
      date: item.date,
      change: item.change,
      supersededBy: item.supersededBy,
    })),
  };
}
