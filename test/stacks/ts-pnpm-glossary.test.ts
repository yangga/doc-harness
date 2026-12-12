import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CONFIG_PATH, defaultConfig } from '../../src/checks/config.ts';
import { ExitCode, run } from '../../src/cli.ts';
import type { Io } from '../../src/command.ts';
import { memoryView } from '../../src/fs/memory.ts';
import { formatProblems } from '../../src/output.ts';
import {
  checkTsGlossary,
  exportedTypes,
  type ExportedType,
} from '../../src/stacks/ts-pnpm/glossary.ts';
import { commitAll, initRepo, makeTempDir, removeDir, testEnv, writeFile } from '../helpers/git.ts';

const BUNDLE_CONTENT = '#!/usr/bin/env node\nexport const sentinel = "dh-ts-glossary";\n';

async function runCli(
  cwd: string,
  argv: readonly string[],
  bundlePath: string,
): Promise<{ readonly code: number; readonly out: string; readonly err: string }> {
  let out = '';
  let err = '';
  const io: Io = {
    cwd,
    env: testEnv,
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    bundlePath,
  };
  const code = await run(argv, io);
  return { code, out, err };
}

function oracleExportedTypes(file: string, content: string): readonly ExportedType[] {
  const scriptKind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, scriptKind);
  const localTypes = new Set<string>();
  const directExports = new Set<string>();
  const candidates: {
    readonly kind: 'direct' | 'named';
    readonly local: string;
    readonly exported: string;
    readonly line: number;
  }[] = [];

  const lineOf = (node: ts.Node): number =>
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

  const hasExportModifier = (node: ts.HasModifiers): boolean =>
    ts.getModifiers(node)?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword) ?? false;

  for (const stmt of sourceFile.statements) {
    if (ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)) {
      const name = stmt.name.text;
      localTypes.add(name);
      if (hasExportModifier(stmt)) {
        directExports.add(name);
        candidates.push({
          kind: 'direct',
          local: name,
          exported: name,
          line: lineOf(stmt.name),
        });
      }
    } else if (
      ts.isExportDeclaration(stmt) &&
      stmt.moduleSpecifier === undefined &&
      stmt.exportClause !== undefined &&
      ts.isNamedExports(stmt.exportClause)
    ) {
      for (const el of stmt.exportClause.elements) {
        if (!ts.isIdentifier(el.name)) continue;
        const localNode = el.propertyName ?? el.name;
        if (!ts.isIdentifier(localNode)) continue;
        candidates.push({
          kind: 'named',
          local: localNode.text,
          exported: el.name.text,
          line: lineOf(el.name),
        });
      }
    }
  }

  const out: ExportedType[] = [];
  for (const c of candidates) {
    if (c.kind === 'direct') {
      out.push({ name: c.exported, file, line: c.line });
      continue;
    }
    if (!localTypes.has(c.local)) continue;
    if (c.exported === 'default') continue;
    if (c.local === c.exported && directExports.has(c.exported)) continue;
    out.push({ name: c.exported, file, line: c.line });
  }
  return out;
}

describe('exportedTypes', () => {
  it('extracts export type, interface, declare, default, multiline, same-line, and local named exports while ignoring re-exports and values', () => {
    const content = [
      'export type UserId = string;',
      'export interface OrderItem<T> {',
      '  id: T;',
      '}',
      'export declare type $Token_1 = number;',
      'export declare interface _Session {}',
      'export default interface DefaultOrder { id: string; }',
      'export',
      'type MultiLineType = boolean;',
      'export type SameLineA = string; export type SameLineB = number;',
      'type LocalAlias = string;',
      'interface LocalInterface { ok: boolean }',
      'export type { LocalAlias as PublicAlias };',
      'export { type LocalInterface, type LocalAlias as RenamedAlias, VERSION };',
      'export type { UserId };',
      "export type { OrderItem } from './order.ts';",
      "export { type OrderItem } from './order.ts';",
      "export type * from './shared.ts';",
      "import type { ImportedType } from './external.ts';",
      'export type { ImportedType };',
      'export function createUser(): void {}',
      'export const VERSION = 1;',
      'export class OrderService {}',
      'type LocalOnly = boolean;',
    ].join('\n');

    const expected: readonly ExportedType[] = [
      { name: 'UserId', file: 'src/model.ts', line: 1 },
      { name: 'OrderItem', file: 'src/model.ts', line: 2 },
      { name: '$Token_1', file: 'src/model.ts', line: 5 },
      { name: '_Session', file: 'src/model.ts', line: 6 },
      { name: 'DefaultOrder', file: 'src/model.ts', line: 7 },
      { name: 'MultiLineType', file: 'src/model.ts', line: 9 },
      { name: 'SameLineA', file: 'src/model.ts', line: 10 },
      { name: 'SameLineB', file: 'src/model.ts', line: 10 },
      { name: 'PublicAlias', file: 'src/model.ts', line: 13 },
      { name: 'LocalInterface', file: 'src/model.ts', line: 14 },
      { name: 'RenamedAlias', file: 'src/model.ts', line: 14 },
    ];

    expect(exportedTypes('src/model.ts', content)).toEqual(expected);
    expect(exportedTypes('src/model.ts', content)).toEqual(
      oracleExportedTypes('src/model.ts', content),
    );
  });

  it('skips single-line and multi-line comments accurately', () => {
    const content = [
      '// export type LineCommented = string;',
      '/* export interface InlineCommented {} */',
      '/*',
      ' * export type BlockCommented = number;',
      ' */',
      '/* header */ export type AfterBlock = string;',
      'export /* inline */ interface InlineSplit {}',
      '/* multi',
      '   end */ export declare type AfterMultiline = boolean;',
      'export type WithTrailingLineComment = string; // /* not a block start',
      'export type AfterLineComment = number; /* start block',
      'export interface InsideUnclosedFromPrev {}',
      'end */ export interface ResumedAfterBlock {}',
    ].join('\n');

    expect(exportedTypes('src/comments.ts', content)).toEqual([
      { name: 'AfterBlock', file: 'src/comments.ts', line: 6 },
      { name: 'InlineSplit', file: 'src/comments.ts', line: 7 },
      { name: 'AfterMultiline', file: 'src/comments.ts', line: 9 },
      { name: 'WithTrailingLineComment', file: 'src/comments.ts', line: 10 },
      { name: 'AfterLineComment', file: 'src/comments.ts', line: 11 },
      { name: 'ResumedAfterBlock', file: 'src/comments.ts', line: 13 },
    ]);
  });

  it('distinguishes strings, nested template literals, regex literals, division, and JSX from comments and exports', () => {
    const content = [
      "export const POLICY_GLOB = 'docs/**';",
      "const mime = 'text/*';",
      'const escapedQuote = "a \\" /* not comment";',
      'const url = "https://example.com"; /* start block comment',
      'export type HiddenInBlockAfterUrl = string;',
      '*/',
      'export interface VisibleAfterGlobAndUrl {}',
      'const re1 = /foo\\/\\*bar/gi;',
      'const re2 = /[/*]not-comment/u;',
      'export type VisibleAfterRegex = number;',
      'const ratio = 10 / 2 / 5;',
      'const grouped = (10 + 2) / 3;',
      'let n = 1; const post = n++ / 2;',
      'if (ratio > 0) /foo\\/\\*bar/.test(mime);',
      'export type VisibleAfterDivision = boolean;',
      'const tpl = `',
      'export type FakeInTemplate = string;',
      '${`nested ${/* block */ "/*"} ${ { a: /x\\/\\*y/ } }',
      'export interface FakeInNestedTemplate {}',
      '`}',
      '\\`export type FakeAfterEscapedBacktick = string;',
      '`;',
      'export interface VisibleAfterTemplate {}',
    ].join('\n');

    expect(exportedTypes('src/literals.ts', content)).toEqual([
      { name: 'VisibleAfterGlobAndUrl', file: 'src/literals.ts', line: 7 },
      { name: 'VisibleAfterRegex', file: 'src/literals.ts', line: 10 },
      { name: 'VisibleAfterDivision', file: 'src/literals.ts', line: 15 },
      { name: 'VisibleAfterTemplate', file: 'src/literals.ts', line: 23 },
    ]);
    expect(exportedTypes('src/literals.ts', content)).toEqual(
      oracleExportedTypes('src/literals.ts', content),
    );
  });

  it('matches TypeScript AST oracle across tricky syntax, TSX, forward exports, ASI, and edge cases', () => {
    const cases: readonly (readonly [string, string])[] = [
      [
        'src/component.tsx',
        [
          'export const View = () => <div>hello</div>; export type ViewProps = { title: string };',
          'export const Frag = () => <><span>ok</span></>;',
          'export interface PanelState { open: boolean }',
        ].join('\n'),
      ],
      [
        'src/named-exports.ts',
        [
          'export type { ForwardType, ForwardIface as PublicIface };',
          'type ForwardType = string;',
          'declare interface ForwardIface { id: number }',
          'declare type LocalDeclared = { x: number };',
          'export { LocalDeclared, LocalDeclared as DeclaredAlias };',
          'export { type LocalDeclared as ExplicitTypeAlias, };',
          'type DefaultExported = number;',
          'export type { DefaultExported as default };',
          'const value = 42;',
          'export { value as PublicValue };',
          'const type = 1;',
          'export { type, type as RenamedValue };',
        ].join('\n'),
      ],
      [
        'src/asi-and-nesting.ts',
        [
          'type A = { export: string; type: number }',
          'export type B = A',
          'export interface C extends Record<string, unknown> {',
          '  nested: string',
          '}',
          'export function make(): void {',
          '  const obj = { export: 1 };',
          '  void obj.export;',
          '}',
          'export type\nNotTypeAlias = 1;',
          'export interface\nNotInterface {}',
          'export\ndeclare type ValidMultilineDeclare = string;',
          'export default\ninterface ValidMultilineDefault {}',
          'export type { ValidMultilineDeclare as AliasedValid };',
        ].join('\n'),
      ],
      [
        'src/regex-and-numbers.ts',
        [
          'const a = 1e-5 + .5 + 0xff;',
          'const b = [1, 2][0] / 2;',
          'const c = [/[/*]/, /a\\/b/g];',
          'function f(): RegExp { return /foo\\/\\*bar/; }',
          'export type NumericResult = typeof a;',
        ].join('\n'),
      ],
    ];

    for (const [file, content] of cases) {
      const actual = exportedTypes(file, content);
      const expected = oracleExportedTypes(file, content);
      expect(actual, file).toEqual(expected);
    }
  });

  it('handles unterminated literals, comments, and edge syntax without crashing', () => {
    expect(
      exportedTypes('src/edge.ts', 'const s = "unterminated\nexport type Ok = string;'),
    ).toEqual([{ name: 'Ok', file: 'src/edge.ts', line: 2 }]);
    expect(
      exportedTypes('src/edge.ts', 'const r = /unterminated\nexport type Ok = string;'),
    ).toEqual([{ name: 'Ok', file: 'src/edge.ts', line: 2 }]);
    expect(exportedTypes('src/edge.ts', 'const t = `unterminated')).toEqual([]);
    expect(exportedTypes('src/edge.ts', 'export type { Unclosed')).toEqual([]);
    expect(exportedTypes('src/edge.ts', '/* unterminated comment')).toEqual([]);
    expect(exportedTypes('src/edge.ts', 'export default interface { x: number }')).toEqual([]);
    expect(exportedTypes('src/edge.ts', 'const s = "a\\\nb"; export type AfterEscNl = 1;')).toEqual(
      [{ name: 'AfterEscNl', file: 'src/edge.ts', line: 2 }],
    );
    expect(
      exportedTypes('src/edge.ts', 'const t = `a\\\nb`; export type AfterTplEscNl = 1;'),
    ).toEqual([{ name: 'AfterTplEscNl', file: 'src/edge.ts', line: 2 }]);
    expect(exportedTypes('src/edge.ts', 'export type 한글타입 = string;')).toEqual([
      { name: '한글타입', file: 'src/edge.ts', line: 1 },
    ]);
  });

  it('computes exact line numbers for CRLF and CR line endings', () => {
    const crlf = 'const a = 1;\r\nexport type CrlfType = string;\r\n';
    expect(exportedTypes('src/crlf.ts', crlf)).toEqual([
      { name: 'CrlfType', file: 'src/crlf.ts', line: 2 },
    ]);

    const cr = 'const a = 1;\rconst b = 2;\rexport interface CrType {}\r';
    expect(exportedTypes('src/cr.ts', cr)).toEqual([
      { name: 'CrType', file: 'src/cr.ts', line: 3 },
    ]);
  });
});

describe('checkTsGlossary', () => {
  const glossaryDoc = [
    '# 용어집: 주문',
    '',
    '- 영역: ORDER (주문)',
    '',
    '| 용어 | 코드 | 정의 | 쓰지 않는 말 |',
    '| --- | --- | --- | --- |',
    '| 주문 | `Order`, `OrderId` | 고객의 구매 요청 | 없음 |',
    '| 임시 개념 | 없음 | 코드가 없는 용어 | 없음 |',
    '',
  ].join('\n');

  it('reports ts-missing-term for unregistered exported types and passes registered ones', () => {
    const view = memoryView({
      'docs/glossary/README.md': '# 용어집\n',
      'docs/glossary/order.md': glossaryDoc,
      'src/b.ts': 'export type OrderId = string;\nexport interface MissingB {}\n',
      'src/a.tsx': 'export interface Order {}\nexport type MissingA = number;\n',
      'src/c.mts': 'export declare type MissingMts = boolean;\n',
      'src/d.cts': 'export interface MissingCts {}\n',
    });

    const problems = checkTsGlossary(view, defaultConfig);
    expect(formatProblems(problems)).toBe(
      [
        'src/a.tsx:2 ts-missing-term 내보낸 타입 MissingA 이 docs/glossary/ 용어집의 코드 칸에 없다. 용어를 추가하거나 코드 칸에 적는다',
        'src/b.ts:2 ts-missing-term 내보낸 타입 MissingB 이 docs/glossary/ 용어집의 코드 칸에 없다. 용어를 추가하거나 코드 칸에 적는다',
        'src/c.mts:1 ts-missing-term 내보낸 타입 MissingMts 이 docs/glossary/ 용어집의 코드 칸에 없다. 용어를 추가하거나 코드 칸에 적는다',
        'src/d.cts:1 ts-missing-term 내보낸 타입 MissingCts 이 docs/glossary/ 용어집의 코드 칸에 없다. 용어를 추가하거나 코드 칸에 적는다',
        '',
      ].join('\n'),
    );
  });

  it('excludes test files, declaration files, docs/, node_modules/, dist/, coverage/, excluded paths, and non-TS files', () => {
    const view = memoryView({
      'docs/glossary/order.md': glossaryDoc,
      'src/order.ts': 'export interface Order {}\n',
      'src/order.test.ts': 'export type TestOnly = string;\n',
      'src/order.spec.tsx': 'export interface SpecOnly {}\n',
      'test/helpers.ts': 'export type HelperOnly = string;\n',
      'src/global.d.ts': 'export type GlobalDecl = string;\n',
      'src/esm.d.mts': 'export type EsmDecl = string;\n',
      'src/cjs.d.cts': 'export type CjsDecl = string;\n',
      'tooling/doc-harness/helper.ts': 'export type HarnessOnly = string;\n',
      'docs/sample.ts': 'export type DocSample = string;\n',
      'node_modules/pkg/index.ts': 'export type DepType = string;\n',
      'packages/sub/node_modules/pkg/index.ts': 'export type NestedDepType = string;\n',
      'dist/generated.ts': 'export type DistType = string;\n',
      'coverage/report.ts': 'export type CoverageType = string;\n',
      'src/plain.js': 'export type NotTs = string;\n',
    });

    expect(checkTsGlossary(view, defaultConfig)).toEqual([]);
  });
});

describe('dh stack ts-pnpm glossary CLI', () => {
  let workspace = '';
  let sourceBundlePath = '';

  beforeEach(() => {
    workspace = makeTempDir();
    sourceBundlePath = join(workspace, 'source-dh.mjs');
    writeFileSync(sourceBundlePath, BUNDLE_CONTENT, 'utf8');
  });

  afterEach(() => {
    removeDir(workspace);
  });

  it('passes on an initial init --stack ts-pnpm project', async () => {
    const projectDir = join(workspace, 'ts-project');
    mkdirSync(projectDir);

    const initRes = await runCli(
      workspace,
      ['init', projectDir, '--stack', 'ts-pnpm'],
      sourceBundlePath,
    );
    expect(initRes.code).toBe(ExitCode.ok);

    const res = await runCli(projectDir, ['stack', 'ts-pnpm', 'glossary'], sourceBundlePath);
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });
  });

  it('exits 1 with ts-missing-term on stderr when an exported type is missing from glossary', async () => {
    const projectDir = join(workspace, 'missing-term');
    mkdirSync(projectDir);
    initRepo(projectDir);
    writeFile(projectDir, CONFIG_PATH, `${JSON.stringify(defaultConfig, null, 2)}\n`);
    writeFile(projectDir, 'src/domain.ts', 'export interface UnlistedTerm {\n  id: string;\n}\n');
    commitAll(projectDir, 'init');

    const res = await runCli(projectDir, ['stack', 'ts-pnpm', 'glossary'], sourceBundlePath);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toBe(
      'src/domain.ts:1 ts-missing-term 내보낸 타입 UnlistedTerm 이 docs/glossary/ 용어집의 코드 칸에 없다. 용어를 추가하거나 코드 칸에 적는다\n',
    );
  });

  it('ignores git-tracked node_modules, dist, and coverage even without .gitignore entries', async () => {
    const projectDir = join(workspace, 'tracked-artifacts');
    mkdirSync(projectDir);
    initRepo(projectDir);
    writeFile(projectDir, CONFIG_PATH, `${JSON.stringify(defaultConfig, null, 2)}\n`);
    writeFile(projectDir, 'node_modules/pkg/types.ts', 'export type TrackedDep = string;\n');
    writeFile(projectDir, 'dist/bundle.ts', 'export type TrackedDist = string;\n');
    writeFile(projectDir, 'coverage/summary.ts', 'export type TrackedCov = string;\n');
    writeFile(projectDir, 'src/clean.ts', 'export const ok = true;\n');
    commitAll(projectDir, 'track build outputs without gitignore');

    const res = await runCli(projectDir, ['stack', 'ts-pnpm', 'glossary'], sourceBundlePath);
    expect(res).toEqual({ code: ExitCode.ok, out: '', err: '' });
  });

  it('exits 1 with config-invalid when config.json is unusable or weakened (non-null config with problems)', async () => {
    const projectDir = join(workspace, 'bad-config');
    mkdirSync(projectDir);
    initRepo(projectDir);
    writeFile(projectDir, CONFIG_PATH, '{ bad json\n');
    commitAll(projectDir, 'init');

    const res = await runCli(projectDir, ['stack', 'ts-pnpm', 'glossary'], sourceBundlePath);
    expect(res.code).toBe(ExitCode.violation);
    expect(res.out).toBe('');
    expect(res.err).toContain('config-invalid');

    const weakDir = join(workspace, 'weak-config');
    mkdirSync(weakDir);
    initRepo(weakDir);
    writeFile(
      weakDir,
      CONFIG_PATH,
      `${JSON.stringify({ ...defaultConfig, testGlobs: ['**'] }, null, 2)}\n`,
    );
    writeFile(weakDir, 'src/hidden.ts', 'export type WouldBeSkipped = string;\n');
    commitAll(weakDir, 'weak testGlobs');

    const weakRes = await runCli(weakDir, ['stack', 'ts-pnpm', 'glossary'], sourceBundlePath);
    expect(weakRes.code).toBe(ExitCode.violation);
    expect(weakRes.out).toBe('');
    expect(weakRes.err).toContain('config-invalid');
  });

  it.each([
    ['missing stack and subcommand', ['stack']],
    ['missing subcommand', ['stack', 'ts-pnpm']],
    ['unsupported stack', ['stack', 'python', 'glossary']],
    ['unsupported subcommand', ['stack', 'ts-pnpm', 'bogus']],
    ['extra argument', ['stack', 'ts-pnpm', 'glossary', 'extra']],
  ])('exits 2 with usage for invalid arguments: %s', async (_label, argv) => {
    const res = await runCli(workspace, argv, sourceBundlePath);
    expect(res).toEqual({
      code: ExitCode.internal,
      out: '',
      err: 'usage: dh stack ts-pnpm <glossary|selftest>\n',
    });
  });
});
