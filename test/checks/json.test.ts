import { describe, expect, it } from 'vitest';

import { parseJson } from '../../src/checks/json.ts';

describe('parseJson', () => {
  it('gives values, and the line of every value and object key', () => {
    const result = parseJson('{\n  "a": [1,\n    "x"],\n  "b": {"c": null}\n}\n');
    expect(result.ok).toBe(true);
    if (!result.ok || result.node.kind !== 'object') throw new Error('expected an object');
    expect(result.node.value).toEqual({ a: [1, 'x'], b: { c: null } });
    expect(result.node.entries.map((entry) => [entry.key, entry.keyLine, entry.node.line])).toEqual(
      [
        ['a', 2, 2],
        ['b', 4, 4],
      ],
    );
    const list = result.node.entries[0]?.node;
    expect(list?.kind === 'array' && list.items.map((item) => item.line)).toEqual([2, 3]);
  });

  it('parses scalars and empty containers', () => {
    const values = ['true', 'false', 'null', '-1.5e3', '"a\\u0041\\n"', '{}', '[ ]'];
    expect(values.map((text) => parseJson(text)).every((result) => result.ok)).toBe(true);
    const parsed = parseJson('["a\\u0041\\n", true, -1.5e3]');
    expect(parsed.ok && parsed.node.value).toEqual(['aA\n', true, -1500]);
  });

  it.each([
    ['', 1],
    ['{', 1],
    ['{\n"a" 1}', 2],
    ['{"a": 1,}', 1],
    ['[1,\n2,\n]', 3],
    ['[1] x', 1],
    ['{\n\n"a": nul}', 3],
    ['"a\nb"', 1],
    ['01', 1],
  ])('reports the failing line of %j', (text, line) => {
    expect(parseJson(text)).toEqual({ ok: false, line });
  });
});

describe('parseJson strings', () => {
  it('rejects a raw control character and a bad escape inside a string', () => {
    expect(parseJson('"a\tb"')).toEqual({ ok: false, line: 1 });
    expect(parseJson('"a\\xb"')).toEqual({ ok: false, line: 1 });
  });
});
