import {
  JsonFault,
  arrayItems,
  fail,
  objectEntries,
  parseJson,
  patternString,
  type JsonNode,
} from '../json.ts';
import { datePattern, keyPattern } from '../patterns.ts';

/** A key with the line it is written on. */
export interface KeyAt {
  readonly key: string;
  readonly line: number;
}

export interface Retires {
  readonly key: string;
  readonly keyLine: number;
  readonly supersededBy: string | null;
  readonly supersededByLine: number;
}

export interface ChangeResult {
  readonly closedAt: string;
  readonly enforced: readonly KeyAt[];
  readonly retired: readonly KeyAt[];
}

export interface ChangeJson {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly retires: readonly Retires[];
  readonly dropped: readonly KeyAt[];
  /** Null for an open change. */
  readonly result: ChangeResult | null;
  /** The line of the `result` value. */
  readonly resultLine: number;
}

export type ChangeJsonResult =
  | { readonly ok: true; readonly change: ChangeJson }
  | { readonly ok: false; readonly line: number; readonly reason: string };

export const changeFields = ['id', 'title', 'createdAt', 'retires', 'dropped', 'result'] as const;
const retiresFields = ['key', 'supersededBy'] as const;
const resultFields = ['closedAt', 'enforced', 'retired'] as const;

/** Looks up the values of an object that has exactly `names` as keys, in that order. */
function exactFields(
  node: JsonNode,
  names: readonly string[],
  where: string,
): (name: string) => JsonNode {
  const label = (name: string): string => (where === '' ? name : `${where}.${name}`);
  const entries = objectEntries(node, where === '' ? '최상위' : where);
  const seen = new Set<string>();
  for (const { key, keyLine } of entries) {
    if (!names.includes(key)) fail(keyLine, `알 수 없는 필드 ${label(key)} 가 있다`);
    if (seen.has(key)) fail(keyLine, `필드 ${label(key)} 가 두 번 나온다`);
    seen.add(key);
  }
  const missing = names.find((name) => !seen.has(name));
  if (missing !== undefined) fail(node.line, `필드 ${label(missing)} 가 없다`);
  const misplaced = entries.find((entry, index) => entry.key !== names[index]);
  if (misplaced !== undefined) {
    const prefix = where === '' ? '' : `${where} 의 `;
    fail(misplaced.keyLine, `${prefix}필드 순서는 ${names.join(', ')} 여야 한다`);
  }
  const fields = new Map(entries.map((entry) => [entry.key, entry.node]));
  return (name) => fields.get(name) ?? fail(node.line, label(name));
}

function keyText(node: JsonNode, where: string): string {
  return patternString(node, keyPattern, `${where} 는 영역 코드-숫자 3자리 형식의 키여야 한다`);
}

function keyList(node: JsonNode, where: string): readonly KeyAt[] {
  return arrayItems(node, where).map((item, index) => ({
    key: keyText(item, `${where}[${String(index)}]`),
    line: item.line,
  }));
}

function retiresOf(node: JsonNode): readonly Retires[] {
  return arrayItems(node, 'retires').map((item, index) => {
    const where = `retires[${String(index)}]`;
    const fields = exactFields(item, retiresFields, where);
    const key = fields('key');
    const supersededBy = fields('supersededBy');
    return {
      key: keyText(key, `${where}.key`),
      keyLine: key.line,
      supersededBy:
        supersededBy.value === null ? null : keyText(supersededBy, `${where}.supersededBy`),
      supersededByLine: supersededBy.line,
    };
  });
}

function dateText(node: JsonNode, where: string): string {
  return patternString(node, datePattern, `${where} 은 YYYY-MM-DD 형식이어야 한다`);
}

function resultOf(node: JsonNode): ChangeResult | null {
  if (node.kind === 'scalar' && node.value === null) return null;
  const fields = exactFields(node, resultFields, 'result');
  return {
    closedAt: dateText(fields('closedAt'), 'result.closedAt'),
    enforced: keyList(fields('enforced'), 'result.enforced'),
    retired: keyList(fields('retired'), 'result.retired'),
  };
}

/**
 * Reads a change.json against the format of lifecycle.md. `folder` is the name of the change
 * folder, which `id` must equal. Only the first fault is reported.
 */
export function parseChangeJson(text: string, folder: string): ChangeJsonResult {
  const parsed = parseJson(text);
  if (!parsed.ok) return { ok: false, line: parsed.line, reason: 'JSON 이 아니다' };
  try {
    const fields = exactFields(parsed.node, changeFields, '');
    const id = fields('id');
    const title = fields('title');
    const result = fields('result');
    if (id.value !== folder) fail(id.line, `id 가 폴더 이름 "${folder}" 와 다르다`);
    if (typeof title.value !== 'string' || title.value.trim() === '') {
      fail(title.line, 'title 이 비어 있지 않은 문자열이 아니다');
    }
    const createdAt = dateText(fields('createdAt'), 'createdAt');
    return {
      ok: true,
      change: {
        id: folder,
        title: title.value,
        createdAt,
        retires: retiresOf(fields('retires')),
        dropped: keyList(fields('dropped'), 'dropped'),
        result: resultOf(result),
        resultLine: result.line,
      },
    };
  } catch (error) {
    if (error instanceof JsonFault) return { ok: false, line: error.line, reason: error.reason };
    throw error;
  }
}
