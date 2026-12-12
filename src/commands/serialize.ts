import type { PolicyStatus } from '../checks/registry.ts';

export interface DomainData {
  readonly code: string;
  readonly name: string;
  readonly folder: string;
}

export interface PolicyData {
  readonly key: string;
  readonly title: string;
  readonly status: PolicyStatus;
  readonly path: string;
  readonly rulesHash?: string;
  readonly change?: string;
}

export interface RetiredData {
  readonly key: string;
  readonly title: string;
  readonly was: PolicyStatus;
  readonly date: string;
  readonly change: string;
  readonly supersededBy: string | null;
}

export interface RegistryData {
  readonly domains: readonly DomainData[];
  readonly policies: readonly PolicyData[];
  readonly retired: readonly RetiredData[];
}

export interface MutableRegistryData {
  domains: DomainData[];
  policies: PolicyData[];
  retired: RetiredData[];
}

export interface RetiresData {
  readonly key: string;
  readonly supersededBy: string | null;
}

export interface ChangeResultData {
  readonly closedAt: string;
  readonly enforced: readonly string[];
  readonly retired: readonly string[];
}

export interface ChangeJsonData {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly retires: readonly RetiresData[];
  readonly dropped: readonly string[];
  readonly result: ChangeResultData | null;
}

function compareUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function inlineObject(fields: readonly (readonly [string, unknown])[]): string {
  return `{ ${fields.map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(', ')} }`;
}

function stringArray(items: readonly string[]): string {
  return `[${items.map((item) => JSON.stringify(item)).join(', ')}]`;
}

function serializePolicy(policy: PolicyData): string {
  const fields: [string, unknown][] = [
    ['key', policy.key],
    ['title', policy.title],
    ['status', policy.status],
    ['path', policy.path],
  ];
  if (policy.rulesHash !== undefined) fields.push(['rulesHash', policy.rulesHash]);
  if (policy.change !== undefined) fields.push(['change', policy.change]);
  return inlineObject(fields);
}

function serializeRetired(item: RetiredData): string {
  return inlineObject([
    ['key', item.key],
    ['title', item.title],
    ['was', item.was],
    ['date', item.date],
    ['change', item.change],
    ['supersededBy', item.supersededBy],
  ]);
}

export function serializeRegistry(registry: RegistryData): string {
  const domains = [...registry.domains].sort((a, b) => compareUnit(a.code, b.code));
  const policies = [...registry.policies].sort((a, b) => compareUnit(a.key, b.key));
  const retired = [...registry.retired].sort((a, b) => compareUnit(a.key, b.key));

  const domainsBlock =
    domains.length === 0
      ? '{}'
      : `{\n${domains
          .map(
            (domain) =>
              `    ${JSON.stringify(domain.code)}: ${inlineObject([
                ['name', domain.name],
                ['folder', domain.folder],
              ])}`,
          )
          .join(',\n')}\n  }`;

  const policiesBlock =
    policies.length === 0
      ? '[]'
      : `[\n${policies.map((policy) => `    ${serializePolicy(policy)}`).join(',\n')}\n  ]`;

  const retiredBlock =
    retired.length === 0
      ? '[]'
      : `[\n${retired.map((item) => `    ${serializeRetired(item)}`).join(',\n')}\n  ]`;

  return (
    `{\n` +
    `  "domains": ${domainsBlock},\n` +
    `  "policies": ${policiesBlock},\n` +
    `  "retired": ${retiredBlock}\n` +
    `}\n`
  );
}

export function serializeChangeJson(data: ChangeJsonData): string {
  const retiresBlock =
    data.retires.length === 0
      ? '[]'
      : `[\n${data.retires
          .map(
            (item) =>
              `    ${inlineObject([
                ['key', item.key],
                ['supersededBy', item.supersededBy],
              ])}`,
          )
          .join(',\n')}\n  ]`;

  const resultBlock =
    data.result === null
      ? 'null'
      : `{\n` +
        `    "closedAt": ${JSON.stringify(data.result.closedAt)},\n` +
        `    "enforced": ${stringArray(data.result.enforced)},\n` +
        `    "retired": ${stringArray(data.result.retired)}\n` +
        `  }`;

  return (
    `{\n` +
    `  "id": ${JSON.stringify(data.id)},\n` +
    `  "title": ${JSON.stringify(data.title)},\n` +
    `  "createdAt": ${JSON.stringify(data.createdAt)},\n` +
    `  "retires": ${retiresBlock},\n` +
    `  "dropped": ${stringArray(data.dropped)},\n` +
    `  "result": ${resultBlock}\n` +
    `}\n`
  );
}

export function nextPolicyKey(domain: string, keys: Iterable<string>): string | null {
  const prefix = `${domain}-`;
  let max = 0;
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue;
    const suffix = key.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) continue;
    const num = Number(suffix);
    if (num > max) max = num;
  }
  const next = max + 1;
  if (next > 999) return null;
  return `${prefix}${String(next).padStart(3, '0')}`;
}
