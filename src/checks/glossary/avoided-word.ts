import type { FileView } from '../../fs/view.ts';
import type { Problem } from '../../output.ts';
import { readMarkdown, sentenceLines } from '../markdown.ts';
import type { GlossaryFile } from './parse.ts';

/** Korean particles that may follow a word (게시를, 게시에서는, 게시다). */
const particles =
  '은|는|이|가|을|를|의|에|에서|에게|께|한테|으로|로|와|과|도|만|마다|까지|부터|보다|처럼|이나|나|이랑|랑|이다|다|이고|고|이며|며|라고|이라고|하고|조차|뿐|밖에|요|으로서|로서|으로써|로써';

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The word match of rules.md: no letter, digit or underscore before. After a word ending in a Latin
 * letter or digit, no Latin letter, digit or underscore. After any other word: a 하다/되다 ending,
 * or particles and then a non-letter (or the end).
 */
export function wordPattern(word: string): RegExp {
  const tail = /[A-Za-z0-9]$/.test(word)
    ? '(?![A-Za-z0-9_])'
    : `(?:[하한할함합해했되된될됨돼]|(?:${particles})*(?![\\p{L}\\p{N}_]))`;
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escape(word)}${tail}`, 'iu');
}

/** Docs and the agent files, minus the glossary, archived changes and the policy template. */
export function isProseFile(path: string): boolean {
  if (!path.endsWith('.md')) return false;
  if (path === 'AGENTS.md' || path === 'CLAUDE.md') return true;
  return (
    path.startsWith('docs/') &&
    !['docs/glossary/', 'docs/changes/archive/', 'docs/policies/_template/'].some((prefix) =>
      path.startsWith(prefix),
    )
  );
}

/** `avoided-word`: a word a glossary lists under 쓰지 않는 말 in the sentences of a Markdown file. */
export function checkAvoidedWords(glossary: readonly GlossaryFile[], files: FileView): Problem[] {
  const avoided = glossary.flatMap((file) =>
    file.terms.flatMap(({ term, avoid }) =>
      avoid.map((word) => ({ word, term, glossary: file.path, pattern: wordPattern(word) })),
    ),
  );
  if (avoided.length === 0) return [];
  const problems: Problem[] = [];
  for (const path of files.paths().filter(isProseFile)) {
    for (const line of sentenceLines(readMarkdown(files.read(path)))) {
      for (const { word, term, glossary: source, pattern } of avoided) {
        if (pattern.test(line.text)) {
          problems.push({
            file: path,
            line: line.number,
            rule: 'avoided-word',
            message: `"${word}" 는 ${source} 에서 쓰지 않는 말이다. "${term}" 로 쓴다`,
          });
        }
      }
    }
  }
  return problems;
}
