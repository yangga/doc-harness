export interface Problem {
  file: string;
  line: number;
  rule: string;
  message: string;
}

export function formatProblem(problem: Problem): string {
  return `${problem.file}:${String(problem.line)} ${problem.rule} ${problem.message}`;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Sorts by file, line, rule ID, then message so the output does not depend on input order. */
export function formatProblems(problems: readonly Problem[]): string {
  return [...problems]
    .sort(
      (a, b) =>
        compareText(a.file, b.file) ||
        a.line - b.line ||
        compareText(a.rule, b.rule) ||
        compareText(a.message, b.message),
    )
    .map((problem) => `${formatProblem(problem)}\n`)
    .join('');
}
