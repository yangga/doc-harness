export interface JsonEntry {
  readonly key: string;
  readonly keyLine: number;
  readonly node: JsonNode;
}

/** A parsed JSON value that remembers the line where it (and each object key) starts. */
export type JsonNode =
  | {
      readonly kind: 'object';
      readonly line: number;
      readonly value: Record<string, unknown>;
      readonly entries: readonly JsonEntry[];
    }
  | {
      readonly kind: 'array';
      readonly line: number;
      readonly value: unknown[];
      readonly items: readonly JsonNode[];
    }
  | {
      readonly kind: 'scalar';
      readonly line: number;
      readonly value: string | number | boolean | null;
    };

export type JsonResult =
  { readonly ok: true; readonly node: JsonNode } | { readonly ok: false; readonly line: number };

class JsonSyntaxError extends Error {
  readonly line: number;

  constructor(line: number) {
    super('invalid JSON');
    this.line = line;
  }
}

const numberPattern = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const stringPattern = /"(?:[^"\\\n]|\\.)*"/y;
const literals: readonly (readonly [string, boolean | null])[] = [
  ['true', true],
  ['false', false],
  ['null', null],
];

/** The value of a string token, or undefined when JSON does not allow it (a raw control character, say). */
function decodeString(token: string): string | undefined {
  try {
    const value: unknown = JSON.parse(token);
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Parses JSON text; on a syntax error returns the line where parsing failed. */
export function parseJson(text: string): JsonResult {
  let pos = 0;
  let line = 1;

  const fail = (): never => {
    throw new JsonSyntaxError(line);
  };
  const skipSpace = (): void => {
    for (; pos < text.length; pos++) {
      const char = text.charAt(pos);
      if (char === '\n') line++;
      else if (char !== ' ' && char !== '\t' && char !== '\r') return;
    }
  };
  const match = (pattern: RegExp): string | null => {
    pattern.lastIndex = pos;
    const found = pattern.exec(text);
    if (found === null) return null;
    pos += found[0].length;
    return found[0];
  };
  const expect = (char: string): void => {
    if (text.charAt(pos) !== char) fail();
    pos++;
  };
  const string = (): string => {
    const token = match(stringPattern);
    return (token === null ? undefined : decodeString(token)) ?? fail();
  };

  const value = (): JsonNode => {
    skipSpace();
    const start = line;
    const char = text.charAt(pos);
    if (char === '{') {
      pos++;
      const entries: JsonEntry[] = [];
      skipSpace();
      if (text.charAt(pos) === '}') {
        pos++;
      } else {
        for (;;) {
          skipSpace();
          const keyLine = line;
          const key = string();
          skipSpace();
          expect(':');
          entries.push({ key, keyLine, node: value() });
          skipSpace();
          if (text.charAt(pos) === ',') {
            pos++;
            continue;
          }
          expect('}');
          break;
        }
      }
      const object = Object.fromEntries(entries.map((entry) => [entry.key, entry.node.value]));
      return { kind: 'object', line: start, value: object, entries };
    }
    if (char === '[') {
      pos++;
      const items: JsonNode[] = [];
      skipSpace();
      if (text.charAt(pos) === ']') {
        pos++;
      } else {
        for (;;) {
          items.push(value());
          skipSpace();
          if (text.charAt(pos) === ',') {
            pos++;
            continue;
          }
          expect(']');
          break;
        }
      }
      return { kind: 'array', line: start, value: items.map((item) => item.value), items };
    }
    if (char === '"') return { kind: 'scalar', line: start, value: string() };
    const number = match(numberPattern);
    if (number !== null) return { kind: 'scalar', line: start, value: Number(number) };
    for (const [word, literal] of literals) {
      if (text.startsWith(word, pos)) {
        pos += word.length;
        return { kind: 'scalar', line: start, value: literal };
      }
    }
    return fail();
  };

  try {
    const node = value();
    skipSpace();
    if (pos < text.length) fail();
    return { ok: true, node };
  } catch (error) {
    if (error instanceof JsonSyntaxError) return { ok: false, line: error.line };
    throw error;
  }
}

/** A fault in the shape of a parsed JSON value, with the line it is on. */
export class JsonFault extends Error {
  readonly line: number;
  readonly reason: string;

  constructor(line: number, reason: string) {
    super(reason);
    this.line = line;
    this.reason = reason;
  }
}

export function fail(line: number, reason: string): never {
  throw new JsonFault(line, reason);
}

/** The entries of an object node; `where` names it in the fault. */
export function objectEntries(node: JsonNode, where: string): readonly JsonEntry[] {
  return node.kind === 'object' ? node.entries : fail(node.line, `${where} 가 객체가 아니다`);
}

/** The items of an array node; `where` names it in the fault. */
export function arrayItems(node: JsonNode, where: string): readonly JsonNode[] {
  return node.kind === 'array' ? node.items : fail(node.line, `${where} 가 배열이 아니다`);
}

/** The string value of a node when it matches `pattern`, else a fault with `reason`. */
export function patternString(node: JsonNode, pattern: RegExp, reason: string): string {
  const { value } = node;
  return typeof value === 'string' && pattern.test(value) ? value : fail(node.line, reason);
}
