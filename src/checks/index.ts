import type { Problem } from '../output.ts';
import { checkBaseRef } from './base-ref.ts';
import { checkGlossary } from './glossary/index.ts';
import { checkDocLinks } from './doc-links/index.ts';
import type { CheckInput } from './input.ts';
import { checkLifecycle } from './lifecycle/index.ts';
import { checkPolicies } from './policies/index.ts';
import { checkReferenceKeys } from './policies/reference-rules.ts';
import { findReferences } from './references.ts';
import { readRegistry } from './registry.ts';
import { SKILLS_DIR, checkSkillCommands, checkSkillsValid } from './skills/index.ts';

/** Runs every core check on `input`. Problems come in no particular order; the output sorts them. */
export function runChecks(input: CheckInput): Problem[] {
  const { files, config } = input;
  const problems: Problem[] = [...config.problems];
  const registry = readRegistry(files);
  if (!registry.ok) problems.push(registry.problem);
  const readable = registry.ok ? registry.registry : null;
  if (readable !== null) problems.push(...checkPolicies(readable, files));
  const references = config.config === null ? null : findReferences(files, config.config);
  if (references !== null) problems.push(...checkReferenceKeys(references, readable));
  problems.push(...checkLifecycle(input, readable, references));
  if (readable !== null) problems.push(...checkGlossary(files, readable, config.config));
  problems.push(...checkDocLinks(files));
  problems.push(
    ...checkSkillsValid(files, SKILLS_DIR),
    ...checkSkillCommands(files, SKILLS_DIR),
    ...checkBaseRef(input.baseRegistry, config.baseRefLine),
  );
  return problems;
}
