import { describe, expect, it } from 'vitest';

import { memoryView } from '../../src/fs/memory.ts';

describe('memoryView', () => {
  const view = memoryView({ 'b/x.md': 'bx', 'a.md': 'a', constructor: 'c' });

  it('lists frozen sorted paths', () => {
    expect(view.paths()).toEqual(['a.md', 'b/x.md', 'constructor']);
    expect(Object.isFrozen(view.paths())).toBe(true);
  });

  it('reads and tests existence', () => {
    expect(view.read('a.md')).toBe('a');
    expect(view.exists('b/x.md')).toBe(true);
    expect(view.exists('c.md')).toBe(false);
  });

  it('does not see inherited properties as files', () => {
    expect(view.exists('toString')).toBe(false);
    expect(() => view.read('toString')).toThrow('file not found: toString');
  });
});
