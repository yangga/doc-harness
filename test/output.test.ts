import { describe, expect, it } from 'vitest';

import { formatProblem, formatProblems } from '../src/output.ts';

describe('formatProblem', () => {
  it('formats as file:line rule message', () => {
    expect(formatProblem({ file: 'a.md', line: 3, rule: 'R1', message: 'bad' })).toBe(
      'a.md:3 R1 bad',
    );
  });
});

describe('formatProblems', () => {
  it('sorts by file then numeric line and ends with a newline', () => {
    const out = formatProblems([
      { file: 'b.md', line: 1, rule: 'R1', message: 'x' },
      { file: 'a.md', line: 10, rule: 'R2', message: 'y' },
      { file: 'a.md', line: 2, rule: 'R3', message: 'z' },
    ]);
    expect(out).toBe('a.md:2 R3 z\na.md:10 R2 y\nb.md:1 R1 x\n');
  });

  it('breaks ties on the same file and line by rule ID, then message', () => {
    const out = formatProblems([
      { file: 'a.md', line: 1, rule: 'r-b', message: 'x' },
      { file: 'a.md', line: 1, rule: 'r-a', message: 'z' },
      { file: 'a.md', line: 1, rule: 'r-a', message: 'y' },
    ]);
    expect(out).toBe('a.md:1 r-a y\na.md:1 r-a z\na.md:1 r-b x\n');
  });

  it('returns an empty string for no problems', () => {
    expect(formatProblems([])).toBe('');
  });
});
