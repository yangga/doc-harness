import type { Overlay } from '../fs/overlay.ts';

export const REGISTRY = 'docs/policies/registry.json';
export const CONFIG = 'tooling/doc-harness/config.json';

/** `text` with the first `search` replaced; throws when it is absent, so a case cannot silently edit nothing. */
export function replaceOnce(text: string, search: string, replacement: string): string {
  if (!text.includes(search)) throw new Error(`text does not contain ${JSON.stringify(search)}`);
  return text.replace(search, () => replacement);
}

/** A Markdown table with `header`, its delimiter row and `rows`. */
export function markdownTable(header: string, ...rows: readonly string[]): string {
  return [header, header.replace(/[^|]/g, '-'), ...rows].join('\n');
}

export const decisionHeader = '| 날짜 | 결정 | 결정자 | 근거 |';
export const questionHeader = '| 번호 | 질문 | 선택지 | 추천 |';

/** Replaces the first `search` in a file; throws when the file does not contain it. */
export function replaceText(
  project: Overlay,
  path: string,
  search: string,
  replacement: string,
): void {
  project.write(path, replaceOnce(project.read(path), search, replacement));
}

/** Replaces every `search` in each of `paths`; throws when a file does not contain it. */
export function replaceAllText(
  project: Overlay,
  paths: readonly string[],
  search: string,
  replacement: string,
): void {
  for (const path of paths) {
    const text = project.read(path);
    if (!text.includes(search))
      throw new Error(`${path} does not contain ${JSON.stringify(search)}`);
    project.write(
      path,
      text.replaceAll(search, () => replacement),
    );
  }
}

/** Appends text to a file. */
export function appendText(project: Overlay, path: string, text: string): void {
  project.write(path, project.read(path) + text);
}

/** Replaces text in registry.json. */
export function editRegistry(project: Overlay, search: string, replacement: string): void {
  replaceText(project, REGISTRY, search, replacement);
}

/** Replaces text in config.json. */
export function editConfig(project: Overlay, search: string, replacement: string): void {
  replaceText(project, CONFIG, search, replacement);
}
