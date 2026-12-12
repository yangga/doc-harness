import type { Line } from '../markdown.ts';

export interface FrontmatterField {
  readonly value: string;
  readonly line: number;
}

export interface Frontmatter {
  readonly fields: ReadonlyMap<string, FrontmatterField>;
  /** Line of the closing `---`. */
  readonly end: number;
}

const fieldPattern = /^([A-Za-z0-9_-]+):[ \t]*(.*?)[ \t]*$/;

function unquote(value: string): string {
  const quote = value.charAt(0);
  return (quote === '"' || quote === "'") && value.length >= 2 && value.endsWith(quote)
    ? value.slice(1, -1)
    : value;
}

/**
 * The `---` block at the top of a file, read as single-line `key: value` fields (a value may be
 * quoted). Anything else in the block is ignored. Undefined when the file has no closed block.
 */
export function parseFrontmatter(lines: readonly Line[]): Frontmatter | undefined {
  if (lines[0]?.text.trimEnd() !== '---') return undefined;
  const fields = new Map<string, FrontmatterField>();
  for (const line of lines.slice(1)) {
    if (line.text.trimEnd() === '---') return { fields, end: line.number };
    const match = fieldPattern.exec(line.text);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      fields.set(match[1], { value: unquote(match[2]), line: line.number });
    }
  }
  return undefined;
}
