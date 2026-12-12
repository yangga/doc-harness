import { describe, expect, it } from 'vitest';

import { memoryView } from '../../src/fs/memory.ts';
import { overlay } from '../../src/fs/overlay.ts';
import {
  CONFIG,
  REGISTRY,
  appendText,
  editConfig,
  editRegistry,
  replaceAllText,
  replaceText,
} from '../../src/selftest/edit.ts';

const project = (): ReturnType<typeof overlay> =>
  overlay(memoryView({ 'a.md': 'x y x', [REGISTRY]: '{"a": 1}', [CONFIG]: '{"b": 2}' }));

describe('selftest edit helpers', () => {
  it('replaces the first occurrence, or every one', () => {
    const p = project();
    replaceText(p, 'a.md', 'x', 'z');
    expect(p.read('a.md')).toBe('z y x');
    replaceAllText(p, ['a.md'], 'y', '$&');
    expect(p.read('a.md')).toBe('z $& x');
  });

  it('throws when the text to replace is absent, so a case cannot silently edit nothing', () => {
    const p = project();
    expect(() => {
      replaceText(p, 'a.md', 'q', 'z');
    }).toThrow('text does not contain "q"');
    expect(() => {
      replaceAllText(p, ['a.md'], 'q', 'z');
    }).toThrow('does not contain');
    expect(() => {
      editRegistry(p, 'q', 'z');
    }).toThrow('does not contain');
  });

  it('edits the registry and the config, and appends', () => {
    const p = project();
    editRegistry(p, '1', '2');
    editConfig(p, '2', '3');
    appendText(p, 'a.md', '!');
    expect([p.read(REGISTRY), p.read(CONFIG), p.read('a.md')]).toEqual([
      '{"a": 2}',
      '{"b": 3}',
      'x y x!',
    ]);
  });
});
