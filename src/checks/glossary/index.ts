import type { FileView } from '../../fs/view.ts';
import type { Problem } from '../../output.ts';
import type { Config } from '../config.ts';
import { isUsableDomain, type Registry } from '../registry.ts';
import { checkAvoidedWords } from './avoided-word.ts';
import { isGlossaryFile, parseGlossaryFile } from './parse.ts';
import { checkDomainFiles, checkTerms } from './rules.ts';
import { checkStaleCodes } from './stale-code.ts';

/**
 * The 14 glossary rules. A domain that fails domain-format is left out, as if undeclared.
 * `config` is null when config.json is unusable; `stale-code` is skipped then.
 */
export function checkGlossary(
  files: FileView,
  registry: Registry,
  config: Config | null,
): Problem[] {
  const domains = registry.domains.filter(isUsableDomain);
  const parsed = files
    .paths()
    .filter(isGlossaryFile)
    .map((path) => parseGlossaryFile(path, files.read(path), domains));
  const glossary = parsed.map(({ file }) => file);
  return [
    ...parsed.flatMap(({ problems }) => problems),
    ...checkDomainFiles(glossary, domains),
    ...checkTerms(glossary),
    ...(config === null ? [] : checkStaleCodes(glossary, files, config)),
    ...checkAvoidedWords(glossary, files),
  ];
}
