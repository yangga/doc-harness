import type { Problem } from '../../output.ts';
import { REGISTRY_PATH, type DomainEntry } from '../registry.ts';
import { GLOSSARY_DIR, glossaryName, type GlossaryFile } from './parse.ts';

function problem(file: string, line: number, rule: string, message: string): Problem {
  return { file, line, rule, message };
}

/** `glossary-domain-folder`, `glossary-domain-duplicate` and `glossary-domain-missing`. */
export function checkDomainFiles(
  files: readonly GlossaryFile[],
  domains: readonly DomainEntry[],
): Problem[] {
  const problems: Problem[] = [];
  const firstOf = new Map<string, GlossaryFile>();
  for (const file of files) {
    const { domain } = file;
    if (domain === undefined) continue;
    if (glossaryName(file.path) !== domain.folder) {
      problems.push(
        problem(
          file.path,
          1,
          'glossary-domain-folder',
          `${domain.code} 영역의 폴더는 ${domain.folder} 이므로 파일 이름을 ${GLOSSARY_DIR}/${domain.folder}.md 로 한다`,
        ),
      );
    }
    const first = firstOf.get(domain.code);
    if (first === undefined) {
      firstOf.set(domain.code, file);
    } else {
      problems.push(
        problem(
          file.path,
          1,
          'glossary-domain-duplicate',
          `${domain.code} 영역에는 이미 ${first.path} 가 있다. 영역마다 용어집 파일은 하나다`,
        ),
      );
    }
  }
  for (const domain of domains) {
    if (!firstOf.has(domain.code)) {
      problems.push(
        problem(
          REGISTRY_PATH,
          domain.line,
          'glossary-domain-missing',
          `영역 ${domain.code} (${domain.name}) 의 용어집 파일이 ${GLOSSARY_DIR}/ 에 없다`,
        ),
      );
    }
  }
  return problems;
}

/** `duplicate-term`, `duplicate-code` and `avoid-is-term`, over all files in path order. */
export function checkTerms(files: readonly GlossaryFile[]): Problem[] {
  const problems: Problem[] = [];
  const termOwner = new Map<string, string>();
  const codeOwner = new Map<string, string>();
  for (const file of files) {
    for (const { line, term, codes } of file.terms) {
      const owner = termOwner.get(term);
      if (owner === undefined) {
        termOwner.set(term, file.path);
      } else {
        problems.push(
          problem(file.path, line, 'duplicate-term', `"${term}" 는 이미 ${owner} 에 정의되어 있다`),
        );
      }
      for (const code of codes) {
        const first = codeOwner.get(code);
        if (first === undefined) {
          codeOwner.set(code, `"${term}" (${file.path})`);
        } else {
          problems.push(
            problem(file.path, line, 'duplicate-code', `코드 ${code} 는 이미 ${first} 의 코드다`),
          );
        }
      }
    }
  }
  for (const file of files) {
    for (const { line, term, avoid } of file.terms) {
      for (const word of avoid) {
        if (termOwner.has(word)) {
          problems.push(
            problem(
              file.path,
              line,
              'avoid-is-term',
              `"${word}" 는 "${term}" 의 쓰지 않는 말이지만 그 자체가 용어다`,
            ),
          );
        }
      }
    }
  }
  return problems;
}
