import type { FileView } from '../../fs/view.ts';
import type { Problem } from '../../output.ts';
import type { Registry } from '../registry.ts';
import { checkDecisions, checkPolicyBody, checkQuestions } from './docs.ts';
import { companionPath } from './paths.ts';
import { checkRegistry, describePolicies, type PolicyInfo } from './registry-rules.ts';

/** The per-file rules of one registered policy. A file that is missing is missing-file's. */
function checkPolicyFiles({ entry, domain }: PolicyInfo, files: FileView): Problem[] {
  const problems: Problem[] = [];
  const questions = companionPath(entry.path, 'questions');
  const decisions = companionPath(entry.path, 'decisions');
  if (files.exists(entry.path)) {
    problems.push(...checkPolicyBody(entry, domain, files.read(entry.path)));
  }
  if (files.exists(questions)) problems.push(...checkQuestions(entry, files.read(questions)));
  if (files.exists(decisions)) problems.push(...checkDecisions(entry, files.read(decisions)));
  return problems;
}

/** The registry and policy-file rules of the 28 imported policy rules (references are checked apart). */
export function checkPolicies(registry: Registry, files: FileView): Problem[] {
  const infos = describePolicies(registry);
  return [
    ...checkRegistry(registry, infos, files),
    ...infos
      .filter((info) => info.keyOk && info.parts !== undefined && info.duplicateOf === undefined)
      .flatMap((info) => checkPolicyFiles(info, files)),
  ];
}
