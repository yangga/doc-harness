import { loadConfig } from '../checks/config.ts';
import { runChecks } from '../checks/index.ts';
import type { BaseRegistryInput } from '../checks/input.ts';
import { memoryView } from '../fs/memory.ts';
import { overlay, type Overlay } from '../fs/overlay.ts';
import type { Problem } from '../output.ts';
import { sampleFiles } from './sample.ts';

export interface SampleRun {
  /** Mutates the sample project before the checks run. */
  readonly edit?: (project: Overlay) => void;
  readonly baseRegistry?: BaseRegistryInput;
  readonly gate?: boolean;
}

/** Runs every check on the sample project with `edit` applied: the one way a selftest case is run. */
export function checkSample(run: SampleRun = {}): Problem[] {
  const project = overlay(memoryView(sampleFiles));
  run.edit?.(project);
  return runChecks({
    files: project,
    baseRegistry: run.baseRegistry ?? { kind: 'none' },
    gate: run.gate ?? false,
    config: loadConfig(project),
  });
}

/** `rule@file` of every problem, sorted: the form selftest compares. */
export function ruleFiles(problems: readonly { rule: string; file: string }[]): string[] {
  return problems.map((problem) => `${problem.rule}@${problem.file}`).sort();
}
