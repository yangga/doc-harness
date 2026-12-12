import type { Config } from '../../checks/config.ts';
import { globToRegExp } from '../../checks/glob.ts';
import { isGlossaryFile, parseGlossaryFile } from '../../checks/glossary/parse.ts';
import { isExcludedPath } from '../../checks/references.ts';
import type { FileView } from '../../fs/view.ts';
import type { Problem } from '../../output.ts';

export interface ExportedType {
  readonly name: string;
  readonly file: string;
  readonly line: number;
}

type TokenKind = 'ident' | 'punct' | 'string' | 'number' | 'regex' | 'template';

interface Token {
  readonly kind: TokenKind;
  readonly value: string;
  readonly line: number;
  readonly endLine: number;
}

interface ExportCandidate {
  readonly kind: 'direct' | 'named';
  readonly local: string;
  readonly exported: string;
  readonly line: number;
}

const TS_FILE_PATTERN = /\.[cm]?tsx?$/i;
const DECLARATION_FILE_PATTERN = /\.d\.[cm]?ts$/i;
const IDENT_START_PATTERN = /^[\p{ID_Start}$_]/u;
const IDENT_CONTINUE_PATTERN = /^[\p{ID_Continue}$\u200c\u200d]/u;
const REGEX_FLAG_PATTERN = /^[A-Za-z]/;
const DIGIT_PATTERN = /^[0-9]/;
const NUMBER_BODY_PATTERN = /^[0-9a-fA-FxXoObBn_.eE]/;
const WHITESPACE_PATTERN = /^[ \t\f\v\u00a0\ufeff]/;

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'delete',
  'void',
  'typeof',
  'yield',
  'await',
  'in',
  'instanceof',
  'of',
  'new',
  'else',
  'do',
  'export',
  'default',
  'extends',
  'implements',
  'satisfies',
  'as',
]);

const CONDITION_PAREN_KEYWORDS = new Set(['if', 'while', 'for', 'with']);

const TWO_CHAR_PUNCTS = new Set([
  '</',
  '?.',
  '++',
  '--',
  '=>',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '??',
  '/=',
]);

function canStartRegex(prev: Token | undefined, lastClosedParenAllowsRegex: boolean): boolean {
  if (prev === undefined) return true;
  if (prev.kind === 'ident') return REGEX_PRECEDING_KEYWORDS.has(prev.value);
  if (prev.kind === 'punct') {
    if (prev.value === ')') return lastClosedParenAllowsRegex;
    if (prev.value === ']' || prev.value === '++' || prev.value === '--' || prev.value === '</') {
      return false;
    }
    return true;
  }
  return false;
}

function tokenizeTs(content: string): readonly Token[] {
  const tokens: Token[] = [];
  const templateBraceDepths: number[] = [];
  const parenAllowsRegexStack: boolean[] = [];
  let lastClosedParenAllowsRegex = false;
  let i = 0;
  let line = 1;

  const consumeNewline = (): boolean => {
    const ch = content.charAt(i);
    if (ch === '\r') {
      i += content.charAt(i + 1) === '\n' ? 2 : 1;
      line += 1;
      return true;
    }
    if (ch === '\n') {
      i += 1;
      line += 1;
      return true;
    }
    return false;
  };

  const scanTemplate = (startLine: number): void => {
    while (i < content.length) {
      const ch = content.charAt(i);
      if (ch === '\\') {
        i += 1;
        if (i < content.length && !consumeNewline()) {
          i += 1;
        }
        continue;
      }
      if (ch === '$' && content.charAt(i + 1) === '{') {
        const exprLine = line;
        i += 2;
        templateBraceDepths.push(0);
        tokens.push({ kind: 'punct', value: '${', line: exprLine, endLine: exprLine });
        return;
      }
      if (ch === '`') {
        i += 1;
        tokens.push({ kind: 'template', value: '`', line: startLine, endLine: line });
        return;
      }
      if (!consumeNewline()) {
        i += 1;
      }
    }
    tokens.push({ kind: 'template', value: '`', line: startLine, endLine: line });
  };

  while (i < content.length) {
    if (consumeNewline()) continue;
    const ch = content.charAt(i);
    if (WHITESPACE_PATTERN.test(ch)) {
      i += 1;
      continue;
    }

    // Single-line comment
    if (ch === '/' && content.charAt(i + 1) === '/') {
      i += 2;
      while (i < content.length && content.charAt(i) !== '\r' && content.charAt(i) !== '\n') {
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === '/' && content.charAt(i + 1) === '*') {
      i += 2;
      while (i < content.length) {
        if (content.charAt(i) === '*' && content.charAt(i + 1) === '/') {
          i += 2;
          break;
        }
        if (!consumeNewline()) {
          i += 1;
        }
      }
      continue;
    }

    // String literal
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const startLine = line;
      i += 1;
      while (i < content.length) {
        const cur = content.charAt(i);
        if (cur === '\\') {
          i += 1;
          if (i < content.length && !consumeNewline()) {
            i += 1;
          }
          continue;
        }
        if (cur === quote) {
          i += 1;
          break;
        }
        if (cur === '\r' || cur === '\n') {
          break;
        }
        i += 1;
      }
      tokens.push({ kind: 'string', value: quote, line: startLine, endLine: line });
      continue;
    }

    // Template literal
    if (ch === '`') {
      const startLine = line;
      i += 1;
      scanTemplate(startLine);
      continue;
    }

    // Regex literal vs division
    if (ch === '/') {
      const prev = tokens[tokens.length - 1];
      if (canStartRegex(prev, lastClosedParenAllowsRegex)) {
        const startLine = line;
        i += 1;
        let inCharClass = false;
        while (i < content.length) {
          const cur = content.charAt(i);
          if (cur === '\r' || cur === '\n') break;
          if (cur === '\\') {
            i += 1;
            if (i < content.length && content.charAt(i) !== '\r' && content.charAt(i) !== '\n') {
              i += 1;
            }
            continue;
          }
          if (cur === '[') {
            inCharClass = true;
            i += 1;
            continue;
          }
          if (cur === ']' && inCharClass) {
            inCharClass = false;
            i += 1;
            continue;
          }
          if (cur === '/' && !inCharClass) {
            i += 1;
            while (i < content.length && REGEX_FLAG_PATTERN.test(content.charAt(i))) {
              i += 1;
            }
            break;
          }
          i += 1;
        }
        tokens.push({ kind: 'regex', value: '/', line: startLine, endLine: startLine });
        continue;
      }
    }

    // Number literal
    if (DIGIT_PATTERN.test(ch) || (ch === '.' && DIGIT_PATTERN.test(content.charAt(i + 1)))) {
      const startLine = line;
      i += 1;
      while (i < content.length) {
        const cur = content.charAt(i);
        if (NUMBER_BODY_PATTERN.test(cur)) {
          i += 1;
          if (
            (cur === 'e' || cur === 'E') &&
            (content.charAt(i) === '+' || content.charAt(i) === '-')
          ) {
            i += 1;
          }
        } else {
          break;
        }
      }
      tokens.push({ kind: 'number', value: '0', line: startLine, endLine: startLine });
      continue;
    }

    // Identifier / keyword
    const restFromI = content.slice(i);
    if (IDENT_START_PATTERN.test(restFromI)) {
      const start = i;
      const startLine = line;
      let cp = content.codePointAt(i);
      i += cp !== undefined && cp > 0xffff ? 2 : 1;
      while (i < content.length && IDENT_CONTINUE_PATTERN.test(content.slice(i))) {
        cp = content.codePointAt(i);
        i += cp !== undefined && cp > 0xffff ? 2 : 1;
      }
      tokens.push({
        kind: 'ident',
        value: content.slice(start, i),
        line: startLine,
        endLine: startLine,
      });
      continue;
    }

    // Braces interacting with template `${...}`
    if (ch === '{') {
      if (templateBraceDepths.length > 0) {
        const top = templateBraceDepths[templateBraceDepths.length - 1] ?? 0;
        templateBraceDepths[templateBraceDepths.length - 1] = top + 1;
      }
      tokens.push({ kind: 'punct', value: '{', line, endLine: line });
      i += 1;
      continue;
    }

    if (ch === '}') {
      if (templateBraceDepths.length > 0) {
        const top = templateBraceDepths[templateBraceDepths.length - 1] ?? 0;
        if (top === 0) {
          templateBraceDepths.pop();
          const closeLine = line;
          tokens.push({ kind: 'punct', value: '}$', line: closeLine, endLine: closeLine });
          i += 1;
          scanTemplate(closeLine);
          continue;
        }
        templateBraceDepths[templateBraceDepths.length - 1] = top - 1;
      }
      tokens.push({ kind: 'punct', value: '}', line, endLine: line });
      i += 1;
      continue;
    }

    if (ch === '(') {
      const prev = tokens[tokens.length - 1];
      const allows = prev?.kind === 'ident' && CONDITION_PAREN_KEYWORDS.has(prev.value);
      parenAllowsRegexStack.push(allows);
      tokens.push({ kind: 'punct', value: '(', line, endLine: line });
      i += 1;
      continue;
    }

    if (ch === ')') {
      lastClosedParenAllowsRegex = parenAllowsRegexStack.pop() ?? false;
      tokens.push({ kind: 'punct', value: ')', line, endLine: line });
      i += 1;
      continue;
    }

    if (content.startsWith('...', i)) {
      tokens.push({ kind: 'punct', value: '...', line, endLine: line });
      i += 3;
      continue;
    }

    const two = content.slice(i, i + 2);
    if (TWO_CHAR_PUNCTS.has(two)) {
      tokens.push({ kind: 'punct', value: two, line, endLine: line });
      i += 2;
      continue;
    }

    tokens.push({ kind: 'punct', value: ch, line, endLine: line });
    i += 1;
  }

  return tokens;
}

function isIdent(token: Token | undefined, value?: string): token is Token {
  if (token?.kind !== 'ident') return false;
  return value === undefined ? true : token.value === value;
}

function isPunct(token: Token | undefined, value: string): boolean {
  return token?.kind === 'punct' && token.value === value;
}

function isTypeDeclAfterKeyword(tokens: readonly Token[], keywordIndex: number): Token | undefined {
  const kw = tokens[keywordIndex];
  const name = tokens[keywordIndex + 1];
  const after = tokens[keywordIndex + 2];
  if (kw === undefined || !isIdent(name) || name.line !== kw.endLine) return undefined;
  if (isPunct(after, '=') || isPunct(after, '<')) return name;
  return undefined;
}

function isInterfaceDeclAfterKeyword(
  tokens: readonly Token[],
  keywordIndex: number,
): Token | undefined {
  const kw = tokens[keywordIndex];
  const name = tokens[keywordIndex + 1];
  const after = tokens[keywordIndex + 2];
  if (kw === undefined || !isIdent(name) || name.line !== kw.endLine) return undefined;
  if (name.value === 'extends') return undefined;
  if (isPunct(after, '{') || isPunct(after, '<') || isIdent(after, 'extends')) return name;
  return undefined;
}

function parseNamedExportSpecifiers(
  tokens: readonly Token[],
  openBraceIndex: number,
  isTypeOnlyList: boolean,
): { readonly closeIndex: number; readonly candidates: readonly ExportCandidate[] } | undefined {
  let closeIndex = -1;
  let depth = 0;
  for (let i = openBraceIndex; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (isPunct(tok, '{')) depth += 1;
    else if (isPunct(tok, '}')) {
      depth -= 1;
      if (depth === 0) {
        closeIndex = i;
        break;
      }
    }
  }
  if (closeIndex === -1) return undefined;

  // Exclude re-exports: `export [type] { ... } from '...'`
  if (isIdent(tokens[closeIndex + 1], 'from') && tokens[closeIndex + 2]?.kind === 'string') {
    return { closeIndex, candidates: [] };
  }

  const candidates: ExportCandidate[] = [];
  let itemStart = openBraceIndex + 1;
  for (let i = openBraceIndex + 1; i <= closeIndex; i += 1) {
    if (i < closeIndex && !isPunct(tokens[i], ',')) continue;
    const slice = tokens.slice(itemStart, i);
    itemStart = i + 1;
    if (slice.length === 0) continue;

    let offset = 0;
    if (
      !isTypeOnlyList &&
      isIdent(slice[0], 'type') &&
      slice.length >= 2 &&
      !(slice.length === 3 && isIdent(slice[1], 'as'))
    ) {
      offset = 1;
    }
    const localTok = slice[offset];
    if (!isIdent(localTok)) continue;

    let exportedTok: Token = localTok;
    if (isIdent(slice[offset + 1], 'as')) {
      const aliasTok = slice[offset + 2];
      if (!isIdent(aliasTok)) continue;
      exportedTok = aliasTok;
    }

    candidates.push({
      kind: 'named',
      local: localTok.value,
      exported: exportedTok.value,
      line: exportedTok.line,
    });
  }

  return { closeIndex, candidates };
}

export function exportedTypes(file: string, content: string): readonly ExportedType[] {
  const tokens = tokenizeTs(content);
  const localTypeNames = new Set<string>();
  const directExports = new Set<string>();
  const candidates: ExportCandidate[] = [];

  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let templateExprDepth = 0;

  const advanceDepth = (tok: Token): void => {
    if (tok.kind !== 'punct') return;
    if (tok.value === '{') braceDepth += 1;
    else if (tok.value === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (tok.value === '(') parenDepth += 1;
    else if (tok.value === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (tok.value === '[') bracketDepth += 1;
    else if (tok.value === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (tok.value === '${') templateExprDepth += 1;
    else if (tok.value === '}$') templateExprDepth = Math.max(0, templateExprDepth - 1);
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok === undefined) continue;

    const atTopLevel =
      braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && templateExprDepth === 0;
    const prev = tokens[i - 1];

    if (atTopLevel && isIdent(tok, 'export') && !isPunct(prev, '.') && !isPunct(prev, '?.')) {
      let j = i + 1;
      const hasDefault = isIdent(tokens[j], 'default');
      if (hasDefault) j += 1;

      const declareTok = tokens[j];
      const hasDeclare =
        isIdent(declareTok, 'declare') && tokens[j + 1]?.line === declareTok.endLine;
      if (hasDeclare) j += 1;

      if (!hasDefault && isIdent(tokens[j], 'type')) {
        if (!hasDeclare && isPunct(tokens[j + 1], '{')) {
          const parsed = parseNamedExportSpecifiers(tokens, j + 1, true);
          if (parsed !== undefined) {
            candidates.push(...parsed.candidates);
            for (let k = i; k <= parsed.closeIndex; k += 1) {
              const t = tokens[k];
              if (t !== undefined) advanceDepth(t);
            }
            i = parsed.closeIndex;
            continue;
          }
        } else {
          const nameTok = isTypeDeclAfterKeyword(tokens, j);
          if (nameTok !== undefined) {
            localTypeNames.add(nameTok.value);
            directExports.add(nameTok.value);
            candidates.push({
              kind: 'direct',
              local: nameTok.value,
              exported: nameTok.value,
              line: nameTok.line,
            });
          }
        }
      } else if (isIdent(tokens[j], 'interface')) {
        const nameTok = isInterfaceDeclAfterKeyword(tokens, j);
        if (nameTok !== undefined) {
          localTypeNames.add(nameTok.value);
          directExports.add(nameTok.value);
          candidates.push({
            kind: 'direct',
            local: nameTok.value,
            exported: nameTok.value,
            line: nameTok.line,
          });
        }
      } else if (!hasDefault && !hasDeclare && isPunct(tokens[j], '{')) {
        const parsed = parseNamedExportSpecifiers(tokens, j, false);
        if (parsed !== undefined) {
          candidates.push(...parsed.candidates);
          for (let k = i; k <= parsed.closeIndex; k += 1) {
            const t = tokens[k];
            if (t !== undefined) advanceDepth(t);
          }
          i = parsed.closeIndex;
          continue;
        }
      }
    } else if (atTopLevel) {
      const atStatementBoundary =
        prev === undefined || isPunct(prev, ';') || isPunct(prev, '}') || tok.line > prev.endLine;

      if (atStatementBoundary) {
        let kwIdx = i;
        if (isIdent(tok, 'declare') && tokens[i + 1]?.line === tok.endLine) {
          kwIdx = i + 1;
        }
        if (isIdent(tokens[kwIdx], 'type')) {
          const nameTok = isTypeDeclAfterKeyword(tokens, kwIdx);
          if (nameTok !== undefined) localTypeNames.add(nameTok.value);
        } else if (isIdent(tokens[kwIdx], 'interface')) {
          const nameTok = isInterfaceDeclAfterKeyword(tokens, kwIdx);
          if (nameTok !== undefined) localTypeNames.add(nameTok.value);
        }
      }
    }

    advanceDepth(tok);
  }

  const results: ExportedType[] = [];
  for (const candidate of candidates) {
    if (candidate.kind === 'direct') {
      results.push({ name: candidate.exported, file, line: candidate.line });
      continue;
    }
    if (!localTypeNames.has(candidate.local)) continue;
    if (candidate.exported === 'default') continue;
    if (candidate.local === candidate.exported && directExports.has(candidate.exported)) continue;
    results.push({ name: candidate.exported, file, line: candidate.line });
  }
  return results;
}

function isTsExcludedPath(path: string): boolean {
  return (
    isExcludedPath(path) ||
    path.startsWith('docs/') ||
    path.startsWith('node_modules/') ||
    path.includes('/node_modules/') ||
    path.startsWith('dist/') ||
    path.startsWith('coverage/')
  );
}

function collectGlossaryCodes(files: FileView): ReadonlySet<string> {
  const codes = new Set<string>();
  for (const path of files.paths()) {
    if (!isGlossaryFile(path)) continue;
    const { file } = parseGlossaryFile(path, files.read(path), []);
    for (const term of file.terms) {
      for (const code of term.codes) {
        codes.add(code);
      }
    }
  }
  return codes;
}

export function checkTsGlossary(files: FileView, config: Config): Problem[] {
  const glossaryCodes = collectGlossaryCodes(files);
  const testGlobs = config.testGlobs.map(globToRegExp);
  const problems: Problem[] = [];

  for (const path of files.paths()) {
    if (!TS_FILE_PATTERN.test(path) || DECLARATION_FILE_PATTERN.test(path)) continue;
    if (isTsExcludedPath(path)) continue;
    if (testGlobs.some((glob) => glob.test(path))) continue;

    for (const type of exportedTypes(path, files.read(path))) {
      if (!glossaryCodes.has(type.name)) {
        problems.push({
          file: type.file,
          line: type.line,
          rule: 'ts-missing-term',
          message: `내보낸 타입 ${type.name} 이 docs/glossary/ 용어집의 코드 칸에 없다. 용어를 추가하거나 코드 칸에 적는다`,
        });
      }
    }
  }

  return problems;
}
