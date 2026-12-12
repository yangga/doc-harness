import { loadConfig, probeExtension } from '../checks/config.ts';
import { runChecks } from '../checks/index.ts';
import { parseJson } from '../checks/json.ts';
import { REGISTRY_PATH, readRegistry } from '../checks/registry.ts';
import { overlay } from '../fs/overlay.ts';
import type { FileView } from '../fs/view.ts';
import { checkRules } from '../rules/ids.ts';
import { selftestCases, type SelftestCase } from './cases.ts';
import { checkSample, ruleFiles } from './check-sample.ts';

export interface SelftestLine {
  readonly pass: boolean;
  readonly name: string;
  /** Sorted `rule@file` joined by `,`, or `-` when empty. */
  readonly expected: string;
  readonly actual: string;
}

const notation = (items: readonly string[]): string =>
  items.length === 0 ? '-' : [...items].sort().join(',');

function line(
  name: string,
  pass: boolean,
  expected: readonly string[],
  actual: readonly string[],
): SelftestLine {
  return { pass, name, expected: notation(expected), actual: notation(actual) };
}

/** `PASS|FAIL <name> expected=<e> actual=<a>` for each line, then `selftest: <passed> passed, <failed> failed`. */
export function formatSelftest(lines: readonly SelftestLine[]): string {
  const failed = lines.filter((entry) => !entry.pass).length;
  return (
    [
      ...lines.map(
        (entry) =>
          `${entry.pass ? 'PASS' : 'FAIL'} ${entry.name} expected=${entry.expected} actual=${entry.actual}`,
      ),
      `selftest: ${String(lines.length - failed)} passed, ${String(failed)} failed`,
    ].join('\n') + '\n'
  );
}

/**
 * Bundle layer: every case on the embedded sample must give exactly its (rule, file) multiset,
 * and every check rule must be the expected rule of at least one case (`coverage:<rule>` lines,
 * where expected is the rule ID and actual is the rule ID when a case covers it, else `-`).
 */
export function runBundleLayer(cases: readonly SelftestCase[] = selftestCases): SelftestLine[] {
  const lines = cases.map((testCase) => {
    const expected = testCase.expected.map(({ rule, file }) => `${rule}@${file}`).sort();
    const actual = ruleFiles(checkSample(testCase));
    return line(testCase.name, notation(expected) === notation(actual), expected, actual);
  });
  const covered = new Set(cases.flatMap((testCase) => testCase.expected.map(({ rule }) => rule)));
  for (const { id } of checkRules) {
    const hit = covered.has(id);
    lines.push(line(`coverage:${id}`, hit, [id], hit ? [id] : []));
  }
  return lines;
}

export const PROBE_DIR = '__dh_selftest__';
const SYNTHETIC_DOMAIN = 'SELFTEST';
const SYNTHETIC_DATE = '2026-01-01';

/** The registry object with `entry` appended to `section`. */
function addEntry(
  root: Record<string, unknown>,
  section: 'policies' | 'retired',
  entry: object,
): Record<string, unknown> {
  const current: unknown = root[section];
  const list: unknown[] = Array.isArray(current) ? current : [];
  return { ...root, [section]: [...list, entry] };
}

function multisetDifference(after: readonly string[], before: readonly string[]): string[] {
  const remaining = [...before];
  return after.filter((item) => {
    const index = remaining.indexOf(item);
    if (index === -1) return true;
    remaining.splice(index, 1);
    return false;
  });
}

/**
 * Project layer on the real project `files` with its real config. Setup fails (one line, no
 * probes) when the config is unusable or weakens a rule (any config-invalid problem, which includes
 * a referenceExtensions without a non-md value) or the registry cannot be read. Otherwise three
 * probes, each a memory overlay with a probe file `__dh_selftest__/probe.<ext>` (ext = the first
 * non-md referenceExtensions value) and synthetic SELFTEST-<n> keys that collide with no key of
 * the project. A probe passes when its expected (rule, file) is among the problems that are new
 * compared with the unprobed project run, because synthetic entries may cause unrelated problems.
 */
export function runProjectLayer(files: FileView): SelftestLine[] {
  const loaded = loadConfig(files);
  const registry = readRegistry(files);
  const setup = [...loaded.problems, ...(registry.ok ? [] : [registry.problem])];
  const extension = loaded.config === null ? undefined : probeExtension(loaded.config);
  const parsed = parseJson(registry.ok ? files.read(REGISTRY_PATH) : '');
  const base = parsed.ok && parsed.node.kind === 'object' ? parsed.node.value : null;
  if (setup.length > 0 || extension === undefined || !registry.ok || base === null) {
    return [line('project:setup', false, [], ruleFiles(setup))];
  }
  const probeFile = `${PROBE_DIR}/probe.${extension}`;
  const known = new Set(
    [...registry.registry.policies, ...registry.registry.retired].map((entry) => entry.key),
  );
  let counter = 0;
  const freshKey = (): string => {
    let key: string;
    do key = `${SYNTHETIC_DOMAIN}-${String(++counter).padStart(3, '0')}`;
    while (known.has(key));
    return key;
  };
  const synthetic = (key: string, status: '초안' | '승인' | '시행'): object => ({
    key,
    title: 'selftest',
    status,
    path: `docs/draft-policies/selftest/${key.toLowerCase()}.md`,
  });
  const before = ruleFiles(
    runChecks({ files, baseRegistry: { kind: 'none' }, gate: false, config: loaded }),
  );

  const probe = (
    name: string,
    rule: string,
    file: string,
    registryJson: object | null,
    key: string,
  ): SelftestLine => {
    const project = overlay(files);
    project.write(probeFile, `policy:${key}\n`);
    if (registryJson !== null)
      project.write(REGISTRY_PATH, `${JSON.stringify(registryJson, null, 2)}\n`);
    const after = ruleFiles(
      runChecks({ files: project, baseRegistry: { kind: 'none' }, gate: false, config: loaded }),
    );
    const added = multisetDifference(after, before);
    const expected = `${rule}@${file}`;
    return line(name, added.includes(expected), [expected], added);
  };

  const unknownKey = freshKey();
  const draftKey = freshKey();
  const retiredKey = freshKey();
  const retiredEntry = {
    key: retiredKey,
    title: 'selftest',
    was: '초안',
    date: SYNTHETIC_DATE,
    change: `${SYNTHETIC_DATE}-selftest`,
    supersededBy: null,
  };
  return [
    probe('project:unknown-reference', 'unknown-reference', probeFile, null, unknownKey),
    probe(
      'project:draft-reference',
      'draft-reference',
      probeFile,
      addEntry(base, 'policies', synthetic(draftKey, '초안')),
      draftKey,
    ),
    probe(
      'project:retired-key-reused',
      'retired-key-reused',
      REGISTRY_PATH,
      addEntry(addEntry(base, 'policies', synthetic(retiredKey, '초안')), 'retired', retiredEntry),
      retiredKey,
    ),
  ];
}
