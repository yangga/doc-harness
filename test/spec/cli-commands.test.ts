import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { knownCommands } from '../../src/checks/skills/commands.ts';

const text = readFileSync(new URL('../../docs/spec/layout.md', import.meta.url), 'utf8');

const tableHeader = '| 명령 | 하는 일 | 구현 |';

/** The command words of the first cell: everything before the first argument or option. */
function commandWords(cell: string): string {
  const words = cell.replaceAll('`', '').split(' ');
  const end = words.findIndex((word) => /^[<[-]/.test(word));
  return words.slice(0, end === -1 ? words.length : end).join(' ');
}

function tableCommands(): string[] {
  const section = text.slice(text.indexOf('## CLI 명령'));
  const lines = section.split('\n');
  const start = lines.indexOf(tableHeader);
  expect(start).toBeGreaterThan(-1);
  const rows: string[] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    rows.push(
      commandWords(
        line
          .slice(1)
          .split(/(?<!\\)\|/)[0]
          ?.trim() ?? '',
      ),
    );
  }
  return rows;
}

describe('docs/spec/layout.md CLI 명령 table', () => {
  it('lists the commands skill-unknown-command knows, in order', () => {
    expect(tableCommands()).toEqual(knownCommands);
  });

  it('reads the words of a command cell', () => {
    expect(commandWords('`domain add <CODE> <folder> --name`')).toBe('domain add');
    expect(
      commandWords('`hook <guard\\|after-edit\\|stop> --agent <claude\\|codex\\|gemini>`'),
    ).toBe('hook');
    expect(commandWords('`rules`')).toBe('rules');
  });
});
