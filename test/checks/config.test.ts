import { describe, expect, it } from 'vitest';

import { CONFIG_PATH, defaultConfig, loadConfig, probeExtension } from '../../src/checks/config.ts';
import { memoryView } from '../../src/fs/memory.ts';
import { sampleFiles } from '../../src/selftest/sample.ts';

const load = (text: string | undefined): ReturnType<typeof loadConfig> =>
  loadConfig(memoryView(text === undefined ? {} : { [CONFIG_PATH]: text }));

const invalid = (reason: string, line: number) => ({
  file: CONFIG_PATH,
  line,
  rule: 'config-invalid',
  message: `config.json 이 올바르지 않다: ${reason}`,
});

describe('loadConfig', () => {
  it('reads the sample config; omitted keys take the defaults', () => {
    const loaded = loadConfig(memoryView(sampleFiles));
    expect(loaded.problems).toEqual([]);
    expect(loaded.config?.referenceExtensions).toEqual(['ts', 'md']);
    expect(loaded.config?.testGlobs).toEqual(defaultConfig.testGlobs);
    expect(load('{}').config).toEqual(defaultConfig);
  });

  it('reads every key', () => {
    const text = JSON.stringify({
      schema: 1,
      baseRef: 'trunk',
      testGlobs: ['t/**'],
      referenceExtensions: ['go'],
      protectedPaths: ['x/**'],
      checks: [{ name: 'lint', run: 'pnpm lint', fast: true }],
    });
    expect(load(text).config).toEqual({
      schema: 1,
      baseRef: 'trunk',
      testGlobs: ['t/**'],
      referenceExtensions: ['go'],
      protectedPaths: ['x/**'],
      checks: [{ name: 'lint', run: 'pnpm lint', fast: true }],
    });
  });

  it('is unreadable when the file is missing or not JSON (line of the syntax error)', () => {
    expect(load(undefined)).toEqual({
      config: null,
      problems: [invalid('읽을 수 없음', 1)],
      baseRefLine: 1,
    });
    expect(load('{\n  "schema": }')).toEqual({
      config: null,
      problems: [invalid('읽을 수 없음', 2)],
      baseRefLine: 1,
    });
  });

  it('has a form error at the line of the offending key', () => {
    const cases: [string, number][] = [
      ['[]', 1],
      ['{\n"schema": 2}', 2],
      ['{\n"schema": "1"}', 2],
      ['{"schema": 1,\n"baseRef": 1}', 2],
      ['{"testGlobs": "x"}', 1],
      ['{"testGlobs": [1]}', 1],
      ['{"referenceExtensions": {}}', 1],
      ['{"protectedPaths": [null]}', 1],
      ['{"checks": {}}', 1],
      ['{"checks": [1]}', 1],
      ['{"checks": [{"name": "", "run": "x", "fast": true}]}', 1],
      ['{"checks": [{"name": "   ", "run": "x", "fast": true}]}', 1],
      ['{"checks": [{"name": "x", "run": "", "fast": true}]}', 1],
      ['{"checks": [{"name": "x", "run": "\\t  ", "fast": true}]}', 1],
      ['{"checks": [{"name": "x", "run": "y", "fast": "yes"}]}', 1],
      ['{"checks": [{"name": "x", "run": "y"}]}', 1],
      ['{"checks": [{"name": "x", "run": "y", "fast": true, "unknownOption": 123}]}', 1],
      ['{"checks": [{"name": "x", "name": "z", "run": "y", "fast": true}]}', 1],
      ['{"schema": 1,\n"extra": 1}', 2],
    ];
    for (const [text, line] of cases) {
      expect(load(text), text).toMatchObject({
        config: null,
        problems: [invalid('형식 오류', line)],
      });
    }
  });

  it('has a form error when an extension is not a lower-case extension without a dot (review M2)', () => {
    for (const extensions of [['.ts', 'md'], ['TS', 'md'], [''], ['md', 'MD'], ['d.ts'], ['c++']]) {
      const text = `{"schema": 1,\n"referenceExtensions": ${JSON.stringify(extensions)}}`;
      expect(load(text), text).toEqual({
        config: null,
        problems: [invalid('형식 오류', 2)],
        baseRefLine: 1,
      });
    }
    expect(load('{"referenceExtensions": ["md", "py3", "tsx"]}').problems).toEqual([]);
  });

  it('reports every offending key', () => {
    const loaded = load('{"schema": 2,\n"extra": 1}');
    expect(loaded.problems.map((problem) => problem.line)).toEqual([1, 2]);
  });

  it('reports the line of the baseRef key', () => {
    expect(load('{\n"schema": 1,\n  "baseRef": "trunk"}').baseRefLine).toBe(3);
    expect(load('{"schema": 1}').baseRefLine).toBe(1);
    expect(load('{"baseRef": 1,\n"x": 1}').baseRefLine).toBe(1);
  });
});

describe('loadConfig rules that a usable config would switch off', () => {
  const weak = (text: string): ReturnType<typeof loadConfig> => {
    const loaded = load(text);
    expect(loaded.config, text).not.toBeNull();
    return loaded;
  };

  it('keeps the config usable and reports at the line of the key', () => {
    const cases: [string, string, number][] = [
      ['{\n"referenceExtensions": []}', 'referenceExtensions 가 비었음', 2],
      [
        '{"schema": 1,\n"referenceExtensions": ["md"]}',
        'referenceExtensions 에 코드 확장자가 없음',
        2,
      ],
      ['{"referenceExtensions": ["md", "md"]}', 'referenceExtensions 에 코드 확장자가 없음', 1],
      ['{"schema": 1,\n"baseRef": "origin/main"}', 'baseRef 가 브랜치 이름이 아님', 2],
      ['{"baseRef": ""}', 'baseRef 가 브랜치 이름이 아님', 1],
      ['{"schema": 1,\n"testGlobs": ["src/**"]}', 'testGlobs 가 코드를 테스트로 분류함', 2],
      [
        '{"referenceExtensions": ["md", "go"],\n"testGlobs": ["**/*.go"]}',
        'testGlobs 가 코드를 테스트로 분류함',
        2,
      ],
    ];
    for (const [text, reason, line] of cases) {
      expect(weak(text).problems, text).toEqual([invalid(reason, line)]);
    }
  });

  it('reports each weakening once', () => {
    const loaded = weak('{"referenceExtensions": [],\n"baseRef": "HEAD",\n"testGlobs": []}');
    expect(loaded.problems.map((problem) => problem.line)).toEqual([1, 2]);
  });

  it('accepts a code extension other than the first and a test glob that spares src', () => {
    expect(
      weak('{"referenceExtensions": ["md", "py"], "testGlobs": ["tests/**"]}').problems,
    ).toEqual([]);
  });

  it('probes with the first extension that is not md', () => {
    expect(probeExtension({ ...defaultConfig, referenceExtensions: ['md', 'go', 'ts'] })).toBe(
      'go',
    );
    expect(probeExtension({ ...defaultConfig, referenceExtensions: ['md'] })).toBeUndefined();
  });

  it('does not run the weakening checks on a malformed config', () => {
    const loaded = load('{"referenceExtensions": [], "extra": 1}');
    expect(loaded.config).toBeNull();
    expect(loaded.problems).toHaveLength(1);
  });
});
