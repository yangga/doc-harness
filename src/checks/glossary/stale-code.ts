import type { FileView } from '../../fs/view.ts';
import type { Problem } from '../../output.ts';
import type { Config } from '../config.ts';
import { fileClassifier } from '../references.ts';
import type { GlossaryFile } from './parse.ts';

export const identifierPattern = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Every run of letters, digits and underscores in the non-test code files: the words code uses. */
function codeWords(files: FileView, config: Config): ReadonlySet<string> {
  const classify = fileClassifier(config);
  const words = new Set<string>();
  for (const path of files.paths().filter((candidate) => classify.isCode(candidate))) {
    for (const match of files.read(path).matchAll(/[A-Za-z0-9_]+/g)) words.add(match[0]);
  }
  return words;
}

/** `stale-code`: an identifier-shaped code value that no non-test code file contains as a word. */
export function checkStaleCodes(
  glossary: readonly GlossaryFile[],
  files: FileView,
  config: Config,
): Problem[] {
  const candidates = glossary.flatMap((file) =>
    file.terms.flatMap(({ line, codes }) =>
      codes
        .filter((code) => identifierPattern.test(code))
        .map((code) => ({ file: file.path, line, code })),
    ),
  );
  if (candidates.length === 0) return [];
  const words = codeWords(files, config);
  return candidates
    .filter(({ code }) => !words.has(code))
    .map(({ file, line, code }) => ({
      file,
      line,
      rule: 'stale-code',
      message: `코드 ${code} 가 어느 코드 파일에도 없다. 이름을 바꾸거나 코드 칸에서 지운다`,
    }));
}
