import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { parseChangeJson } from '../../src/checks/lifecycle/change-json.ts';
import { REGISTRY_PATH, readRegistry } from '../../src/checks/registry.ts';
import { ExitCode, type Io } from '../../src/command.ts';
import {
  compareCodeUnit,
  embeddedTemplate,
  loadReadableRegistry,
  loadUsableConfig,
  reject,
  toChangeJsonData,
  toRegistryData,
  usageError,
} from '../../src/commands/lifecycle-common.ts';
import {
  nextPolicyKey,
  serializeChangeJson,
  serializeRegistry,
} from '../../src/commands/serialize.ts';
import type { FileView } from '../../src/fs/view.ts';

function memoryView(files: Record<string, string>): FileView {
  const paths = Object.keys(files).sort((a, b) => compareCodeUnit(a, b));
  return {
    paths: () => paths,
    exists: (path) => Object.hasOwn(files, path),
    read: (path) => {
      const content = files[path];
      if (content === undefined) throw new Error(`missing: ${path}`);
      return content;
    },
  };
}

function captureIo(): { io: Io; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    cwd: '/tmp',
    env: {},
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    bundlePath: '/tmp/dh.mjs',
  };
  return { io, out, err };
}

describe('serializeRegistry', () => {
  it('round-trips selftest/project/docs/policies/registry.json byte-for-byte', () => {
    const filePath = resolve('selftest/project/docs/policies/registry.json');
    const raw = readFileSync(filePath, 'utf8');
    const read = readRegistry(memoryView({ [REGISTRY_PATH]: raw }));
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(serializeRegistry(toRegistryData(read.registry))).toBe(raw);
    }
  });

  it('serializes empty sections on single lines', () => {
    expect(serializeRegistry({ domains: [], policies: [], retired: [] })).toBe(
      '{\n  "domains": {},\n  "policies": [],\n  "retired": []\n}\n',
    );
  });

  it('sorts domains, policies, retired by code unit and preserves field order', () => {
    const serialized = serializeRegistry({
      domains: [
        { code: 'BETA', name: '베타', folder: 'beta' },
        { code: 'ALPHA', name: '알파', folder: 'alpha' },
      ],
      policies: [
        {
          key: 'BETA-001',
          title: '둘',
          status: '초안',
          path: 'docs/draft-policies/beta/two.md',
          change: '2026-12-06-b',
        },
        {
          key: 'ALPHA-001',
          title: '하나',
          status: '시행',
          path: 'docs/policies/alpha/one.md',
          rulesHash: 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        },
      ],
      retired: [
        {
          key: 'BETA-002',
          title: '옛 둘',
          was: '시행',
          date: '2026-12-06',
          change: '2026-12-06-b',
          supersededBy: 'BETA-001',
        },
        {
          key: 'ALPHA-002',
          title: '옛 하나',
          was: '초안',
          date: '2026-12-05',
          change: '2026-12-05-a',
          supersededBy: null,
        },
      ],
    });
    expect(serialized).toBe(
      `{\n` +
        `  "domains": {\n` +
        `    "ALPHA": { "name": "알파", "folder": "alpha" },\n` +
        `    "BETA": { "name": "베타", "folder": "beta" }\n` +
        `  },\n` +
        `  "policies": [\n` +
        `    { "key": "ALPHA-001", "title": "하나", "status": "시행", "path": "docs/policies/alpha/one.md", "rulesHash": "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" },\n` +
        `    { "key": "BETA-001", "title": "둘", "status": "초안", "path": "docs/draft-policies/beta/two.md", "change": "2026-12-06-b" }\n` +
        `  ],\n` +
        `  "retired": [\n` +
        `    { "key": "ALPHA-002", "title": "옛 하나", "was": "초안", "date": "2026-12-05", "change": "2026-12-05-a", "supersededBy": null },\n` +
        `    { "key": "BETA-002", "title": "옛 둘", "was": "시행", "date": "2026-12-06", "change": "2026-12-06-b", "supersededBy": "BETA-001" }\n` +
        `  ]\n` +
        `}\n`,
    );
  });
});

describe('serializeChangeJson', () => {
  it('round-trips open selftest change.json byte-for-byte', () => {
    const filePath = resolve('selftest/project/docs/changes/2026-12-05-add-ending/change.json');
    const raw = readFileSync(filePath, 'utf8');
    const parsed = parseChangeJson(raw, '2026-12-05-add-ending');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.change.title).toBe('인사말 끝맺음 추가');
      expect(parsed.change.createdAt).toBe('2026-12-05');
      expect(serializeChangeJson(toChangeJsonData(parsed.change))).toBe(raw);
    }
  });

  it('round-trips archived selftest change.json byte-for-byte', () => {
    const filePath = resolve(
      'selftest/project/docs/changes/archive/2026-11-10-add-format/change.json',
    );
    const raw = readFileSync(filePath, 'utf8');
    const parsed = parseChangeJson(raw, '2026-11-10-add-format');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(serializeChangeJson(toChangeJsonData(parsed.change))).toBe(raw);
    }
  });

  it('serializes non-empty retires, dropped, and result in exact field order', () => {
    const text = serializeChangeJson({
      id: '2026-12-06-replace',
      title: '교체',
      createdAt: '2026-12-06',
      retires: [
        { key: 'GREET-001', supersededBy: 'GREET-002' },
        { key: 'GREET-003', supersededBy: null },
      ],
      dropped: ['GREET-004'],
      result: {
        closedAt: '2026-12-07',
        enforced: ['GREET-002'],
        retired: ['GREET-001', 'GREET-003', 'GREET-004'],
      },
    });
    const parsed = parseChangeJson(text, '2026-12-06-replace');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(serializeChangeJson(toChangeJsonData(parsed.change))).toBe(text);
    }
  });
});

describe('nextPolicyKey', () => {
  it('returns 001 when domain has no keys and max + 1 otherwise', () => {
    expect(nextPolicyKey('GREET', [])).toBe('GREET-001');
    expect(nextPolicyKey('GREET', ['OTHER-010', 'GREET-abc', 'GREETX-009'])).toBe('GREET-001');
    expect(nextPolicyKey('GREET', ['GREET-001', 'GREET-010', 'GREET-003'])).toBe('GREET-011');
  });

  it('returns null when next number exceeds 999', () => {
    expect(nextPolicyKey('GREET', ['GREET-998'])).toBe('GREET-999');
    expect(nextPolicyKey('GREET', ['GREET-999'])).toBeNull();
    expect(nextPolicyKey('GREET', ['GREET-1000'])).toBeNull();
  });
});

describe('lifecycle-common helpers', () => {
  it('formats reject and usageError with exit codes and trailing newline', () => {
    const { io, err } = captureIo();
    expect(reject(io, '거부 사유')).toBe(ExitCode.violation);
    expect(reject(io, '이미 줄바꿈\n')).toBe(ExitCode.violation);
    expect(usageError(io, 'usage: dh x')).toBe(ExitCode.internal);
    expect(usageError(io, 'usage: dh y\n')).toBe(ExitCode.internal);
    expect(err).toEqual(['거부 사유\n', '이미 줄바꿈\n', 'usage: dh x\n', 'usage: dh y\n']);
  });

  it('compares strings by code unit', () => {
    expect(compareCodeUnit('A', 'B')).toBe(-1);
    expect(compareCodeUnit('B', 'A')).toBe(1);
    expect(compareCodeUnit('A', 'A')).toBe(0);
  });

  it('loads readable registry or reports failure to stderr', () => {
    const { io, err } = captureIo();
    expect(loadReadableRegistry(memoryView({}), io)).toBeNull();
    expect(err.join('')).toContain('registry-invalid');

    const raw = readFileSync(resolve('selftest/project/docs/policies/registry.json'), 'utf8');
    const registry = loadReadableRegistry(memoryView({ [REGISTRY_PATH]: raw }), io);
    expect(registry?.domains[0]?.code).toBe('GREET');
  });

  it('loads usable config or reports failure to stderr', () => {
    const { io, err } = captureIo();
    expect(loadUsableConfig(memoryView({}), io)).toBeNull();
    expect(err.join('')).toContain('config-invalid');

    const raw = readFileSync(resolve('selftest/project/tooling/doc-harness/config.json'), 'utf8');
    const loaded = loadUsableConfig(memoryView({ 'tooling/doc-harness/config.json': raw }), io);
    expect(loaded?.config?.baseRef).toBe('main');
  });

  it('reads embedded template or throws when missing', () => {
    expect(embeddedTemplate('templates/change/change.json')).toContain('{{ID}}');
    expect(() => embeddedTemplate('templates/missing.md')).toThrow('embedded template not found');
  });
});
