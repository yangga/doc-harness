import { describe, expect, it } from 'vitest';

import {
  changeFolders,
  checkOpenChanges,
  readChanges,
} from '../../../src/checks/lifecycle/change-folder.ts';
import { memoryView } from '../../../src/fs/memory.ts';
import { overlay } from '../../../src/fs/overlay.ts';
import { sampleFiles } from '../../../src/selftest/sample.ts';

describe('changeFolders', () => {
  it('lists open and archived folders that hold a file, and nothing else under docs/changes/', () => {
    const view = memoryView({
      'docs/changes/README.md': '#',
      'docs/changes/2026-12-01-a/change.json': '{}',
      'docs/changes/2026-12-01-a/proposal.md': '#',
      'docs/changes/archive/README.md': '#',
      'docs/changes/archive/2026-11-01-b/change.json': '{}',
      'docs/other/2026-12-02-c/change.json': '{}',
    });
    expect(changeFolders(view).map(({ dir, archived }) => [dir, archived])).toEqual([
      ['docs/changes/2026-12-01-a', false],
      ['docs/changes/archive/2026-11-01-b', true],
    ]);
  });
});

describe('readChanges', () => {
  it('reads the sample: one open change, one archived change, no problem', () => {
    const { changes, problems } = readChanges(memoryView(sampleFiles));
    expect(problems).toEqual([]);
    expect(changes.map(({ folder, change }) => [folder.name, change?.result === null])).toEqual([
      ['2026-12-05-add-ending', true],
      ['2026-11-10-add-format', false],
    ]);
  });

  it('keeps an invalid change.json out of the changes the other rules see', () => {
    const view = overlay(memoryView(sampleFiles));
    view.write('docs/changes/2026-12-05-add-ending/change.json', '{}');
    const { changes, problems } = readChanges(view);
    expect(changes[0]?.change).toBeUndefined();
    expect(problems.map(({ rule }) => rule)).toEqual(['change-invalid']);
  });

  it('reports a decisions.md table that is followed by other text, and one row per agent', () => {
    const view = overlay(memoryView(sampleFiles));
    view.write(
      'docs/changes/2026-12-05-add-ending/decisions.md',
      [
        '<!-- 표 앞 주석 -->',
        '| 날짜 | 결정 | 결정자 | 근거 |',
        '| --- | --- | --- | --- |',
        '| 2026-12-05 | 가 | 홍길동 | 나 |',
        '| 2026-12-05 | 가 | codex | 나 |',
        '| 2026-12-05 | 가 | gpt | 나 |',
      ].join('\n'),
    );
    expect(readChanges(view).problems.map(({ line, message }) => [line, message])).toEqual([
      [5, '결정자 "codex" 은 AI 에이전트다'],
      [6, '결정자 "gpt" 은 AI 에이전트다'],
    ]);
    view.write(
      'docs/changes/2026-12-05-add-ending/decisions.md',
      '| 날짜 | 결정 | 결정자 | 근거 |\n| --- | --- | --- | --- |\n\n끝',
    );
    expect(readChanges(view).problems.map(({ line }) => line)).toEqual([1]);
  });
});

describe('checkOpenChanges', () => {
  it('reports open folders only, whatever their name or content', () => {
    const view = overlay(memoryView(sampleFiles));
    view.write('docs/changes/Bad_Name/x.txt', 'x');
    const { changes } = readChanges(view);
    expect(checkOpenChanges(changes).map(({ file, message }) => [file, message])).toEqual([
      [
        'docs/changes/2026-12-05-add-ending/change.json',
        '열린 변경 2026-12-05-add-ending 가 남아 있다. 병합 전에 dh change close 로 닫는다',
      ],
      [
        'docs/changes/Bad_Name/change.json',
        '열린 변경 Bad_Name 가 남아 있다. 병합 전에 dh change close 로 닫는다',
      ],
    ]);
  });
});
