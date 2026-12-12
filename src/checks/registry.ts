import type { FileView } from '../fs/view.ts';
import type { Problem } from '../output.ts';
import {
  JsonFault,
  arrayItems,
  fail,
  objectEntries,
  parseJson,
  type JsonEntry,
  type JsonNode,
} from './json.ts';
import {
  changeIdPattern,
  datePattern,
  isDomainCode,
  kebabPattern,
  rulesHashPattern,
} from './patterns.ts';

export const REGISTRY_PATH = 'docs/policies/registry.json';

export const policyStatuses = ['초안', '승인', '시행'] as const;
export type PolicyStatus = (typeof policyStatuses)[number];

export interface DomainEntry {
  readonly code: string;
  /** The line where the code is written. */
  readonly line: number;
  /** The `name` and `folder` values as written when they are strings, else ''. */
  readonly name: string;
  readonly folder: string;
}

export interface PolicyEntry {
  readonly key: string;
  readonly title: string;
  readonly status: PolicyStatus;
  readonly path: string;
  readonly rulesHash?: string;
  readonly change?: string;
  /** The line where the entry is written. */
  readonly line: number;
}

export interface RetiredEntry {
  readonly key: string;
  readonly title: string;
  readonly was: PolicyStatus;
  readonly date: string;
  readonly change: string;
  readonly supersededBy: string | null;
  readonly line: number;
}

export interface Registry {
  /** Every declared domain, valid or not; see isUsableDomain. */
  readonly domains: readonly DomainEntry[];
  readonly policies: readonly PolicyEntry[];
  readonly retired: readonly RetiredEntry[];
}

export type RegistryResult =
  | { readonly ok: true; readonly registry: Registry }
  | { readonly ok: false; readonly problem: Problem };

export function isPolicyStatus(value: unknown): value is PolicyStatus {
  return policyStatuses.some((status) => status === value);
}

/** Whether the domain passes `domain-format`: only such a domain is looked up by other rules. */
export function isUsableDomain(domain: DomainEntry): boolean {
  return (
    isDomainCode(domain.code) &&
    domain.name.trim() !== '' &&
    kebabPattern.test(domain.folder) &&
    domain.folder !== 'questions' &&
    domain.folder !== 'decisions'
  );
}

const conflictMarker = /^(?:<<<<<<<|=======|>>>>>>>)/;

function arrayAt(node: JsonNode | undefined, where: string, line: number): readonly JsonNode[] {
  if (node === undefined) return fail(line, `${where} 가 없다`);
  return arrayItems(node, where);
}

/** The `field` of an entry as a string; undefined when absent, an error when it is not a string. */
function stringField(
  fields: ReadonlyMap<string, JsonNode>,
  field: string,
  where: string,
  entryLine: number,
  required: boolean,
): string | undefined {
  const node = fields.get(field);
  if (node === undefined) {
    return required ? fail(entryLine, `${where}.${field} 가 없다`) : undefined;
  }
  return typeof node.value === 'string'
    ? node.value
    : fail(node.line, `${where}.${field} 가 문자열이 아니다`);
}

function statusField(
  fields: ReadonlyMap<string, JsonNode>,
  field: string,
  where: string,
  line: number,
): PolicyStatus {
  const value = stringField(fields, field, where, line, true);
  return isPolicyStatus(value)
    ? value
    : fail(
        fields.get(field)?.line ?? line,
        `${where}.${field} 는 초안, 승인, 시행 중 하나여야 한다`,
      );
}

function formatField(
  value: string | undefined,
  pattern: RegExp,
  where: string,
  field: string,
  line: number,
  format: string,
): void {
  if (value !== undefined && !pattern.test(value)) {
    fail(line, `${where}.${field} 는 ${format} 형식이어야 한다`);
  }
}

function fieldsOf(node: JsonNode, where: string): ReadonlyMap<string, JsonNode> {
  return new Map(objectEntries(node, where).map((entry) => [entry.key, entry.node]));
}

function domainOf({ key, keyLine, node }: JsonEntry): DomainEntry {
  const fields = node.kind === 'object' ? fieldsOf(node, '') : new Map<string, JsonNode>();
  const text = (field: string): string => {
    const value = fields.get(field)?.value;
    return typeof value === 'string' ? value : '';
  };
  return { code: key, line: keyLine, name: text('name'), folder: text('folder') };
}

function policyOf(node: JsonNode, index: number): PolicyEntry {
  const where = `policies[${String(index)}]`;
  const fields = fieldsOf(node, where);
  const line = node.line;
  const title = stringField(fields, 'title', where, line, true) ?? '';
  if (title === '') fail(fields.get('title')?.line ?? line, `${where}.title 이 비었다`);
  const rulesHash = stringField(fields, 'rulesHash', where, line, false);
  const change = stringField(fields, 'change', where, line, false);
  formatField(rulesHash, rulesHashPattern, where, 'rulesHash', line, 'sha256:<소문자 16진수 64자>');
  formatField(change, changeIdPattern, where, 'change', line, 'YYYY-MM-DD-<slug>');
  return {
    key: stringField(fields, 'key', where, line, true) ?? '',
    title,
    status: statusField(fields, 'status', where, line),
    path: stringField(fields, 'path', where, line, true) ?? '',
    ...(rulesHash === undefined ? {} : { rulesHash }),
    ...(change === undefined ? {} : { change }),
    line,
  };
}

function retiredOf(node: JsonNode, index: number): RetiredEntry {
  const where = `retired[${String(index)}]`;
  const fields = fieldsOf(node, where);
  const line = node.line;
  const date = stringField(fields, 'date', where, line, true);
  const change = stringField(fields, 'change', where, line, true);
  formatField(date, datePattern, where, 'date', line, 'YYYY-MM-DD');
  formatField(change, changeIdPattern, where, 'change', line, 'YYYY-MM-DD-<slug>');
  const supersededBy = fields.get('supersededBy');
  if (supersededBy === undefined) fail(line, `${where}.supersededBy 가 없다`);
  if (supersededBy.value !== null && typeof supersededBy.value !== 'string') {
    fail(supersededBy.line, `${where}.supersededBy 가 문자열도 null 도 아니다`);
  }
  return {
    key: stringField(fields, 'key', where, line, true) ?? '',
    title: stringField(fields, 'title', where, line, true) ?? '',
    was: statusField(fields, 'was', where, line),
    date: date ?? '',
    change: change ?? '',
    supersededBy: supersededBy.value,
    line,
  };
}

function build(root: JsonNode): Registry {
  const fields = fieldsOf(root, 'registry');
  const domains = fields.get('domains');
  if (domains === undefined) fail(root.line, 'domains 가 없다');
  return {
    domains: objectEntries(domains, 'domains').map(domainOf),
    policies: arrayAt(fields.get('policies'), 'policies', root.line).map(policyOf),
    retired: arrayAt(fields.get('retired'), 'retired', root.line).map(retiredOf),
  };
}

function failure(line: number, reason: string): RegistryResult {
  return {
    ok: false,
    problem: {
      file: REGISTRY_PATH,
      line,
      rule: 'registry-invalid',
      message: `registry.json 을 읽을 수 없다: ${reason}`,
    },
  };
}

/**
 * Reads docs/policies/registry.json. Only a registry that cannot be read in at all is an error
 * (lifecycle.md); the format of domain codes, keys and paths is left to their own rules.
 */
export function readRegistry(files: FileView): RegistryResult {
  if (!files.exists(REGISTRY_PATH)) return failure(1, '파일이 없다');
  const text = files.read(REGISTRY_PATH);
  const marker = text.split(/\r?\n/).findIndex((line) => conflictMarker.test(line));
  if (marker !== -1) return failure(marker + 1, 'git 충돌 표식이 남아 있다');
  const parsed = parseJson(text);
  if (!parsed.ok) return failure(parsed.line, 'JSON 이 아니다');
  try {
    return { ok: true, registry: build(parsed.node) };
  } catch (error) {
    if (error instanceof JsonFault) return failure(error.line, error.reason);
    throw error;
  }
}
