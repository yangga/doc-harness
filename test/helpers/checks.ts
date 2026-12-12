import { memoryView } from '../../src/fs/memory.ts';
import { companionPath } from '../../src/checks/policies/paths.ts';
import {
  readRegistry,
  type DomainEntry,
  type PolicyEntry,
  type Registry,
} from '../../src/checks/registry.ts';
import { decisionHeader, markdownTable, questionHeader } from '../../src/selftest/edit.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';

export { checkSample, ruleFiles } from '../../src/selftest/check-sample.ts';

export const sampleView = memoryView(sampleFiles);

/** Rule IDs of `problems`, in the order given. */
export function rulesOf(problems: readonly { rule: string }[]): string[] {
  return problems.map((problem) => problem.rule);
}

export interface SamplePolicy {
  readonly entry: PolicyEntry;
  readonly domain: DomainEntry | undefined;
  readonly body: string;
  readonly questions: string;
  readonly decisions: string;
}

/** The registry of the sample project. */
export function sampleRegistry(): Registry {
  const result = readRegistry(sampleView);
  if (!result.ok) throw new Error(result.problem.message);
  return result.registry;
}

/** A policy of the sample project with the text of its three files. GREET-001 is 시행, GREET-002 is 승인. */
export function samplePolicy(key: string): SamplePolicy {
  const registry = sampleRegistry();
  const entry = registry.policies.find((candidate) => candidate.key === key);
  if (entry === undefined) throw new Error(`no policy ${key} in the sample`);
  return {
    entry,
    domain: registry.domains.find((domain) => domain.code === key.slice(0, key.indexOf('-'))),
    body: sampleView.read(entry.path),
    questions: sampleView.read(companionPath(entry.path, 'questions')),
    decisions: sampleView.read(companionPath(entry.path, 'decisions')),
  };
}

/** `text` with everything after its last blank line (the body of a questions or decisions file) replaced. */
export function withBody(text: string, body: string): string {
  return `${text.slice(0, text.lastIndexOf('\n\n') + 2)}${body}\n`;
}

export const decisionTable = (...rows: readonly string[]): string =>
  markdownTable(decisionHeader, ...rows);

export const questionTable = (...rows: readonly string[]): string =>
  markdownTable(questionHeader, ...rows);

export { replaceOnce as sub } from '../../src/selftest/edit.ts';
