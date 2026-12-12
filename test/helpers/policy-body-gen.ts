/**
 * A generator of random policy bodies for the renderer oracle test (S1 review 5): five required
 * sections whose bodies mix the Markdown that policy bodies use with the shapes that earlier
 * reviews found the checks and a renderer read otherwise (HTML, comments, fences, lists, quotes,
 * setext underlines, code spans, odd blanks). Every word that matters is a unique token `ZQ<n>QZ`,
 * so the two readings can be compared by the tokens each puts in a section. Ported from the
 * reviewer's differential fuzzer (`r5d/fuzz/gen2.mjs`).
 */

/** The tokens in `text`. */
export function tokensOf(text: string): string[] {
  return text.match(/ZQ\d+QZ/g) ?? [];
}

/** mulberry32: a small seeded PRNG giving floats in [0, 1). */
export function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const REQUIRED = ['목적', '적용 범위', '규칙', '근거', '강제 수단'] as const;

type Gen = () => string;
type Lines = () => string[];

/** One random policy body from `seed`. */
export function policyBody(seed: number): string {
  const r = rng(seed);
  let n = 0;
  const T = (): string => {
    n += 1;
    return `ZQ${String(n)}QZ`;
  };
  const int = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
  const pick = <V>(list: readonly V[]): V => {
    const value = list[Math.floor(r() * list.length)];
    if (value === undefined) throw new Error('empty list');
    return value;
  };
  const chance = (p: number): boolean => r() < p;
  // The share of adversarial picks: otherwise only the first `safe` entries.
  let adv = 0.1;
  const pickS = <V>(list: readonly V[], safe: number): V =>
    r() < adv ? pick(list) : pick(list.slice(0, Math.min(safe, list.length)));
  const SP = ['', '', '', '', ' ', '  ', '   ', '    ', '\t', ' \t', '      ', '        '];
  const WEIRD = [' ', '​', '　', '﻿', ' ', ' ', '\f', '\v'];
  const name = (): string => pick(REQUIRED);
  // Raw HTML or a comment that the checks read as code where a renderer may not (review 8).
  const hide = (): string => pick(['<b>', `<!-- ${T()} -->`]);

  function inlinePiece(): string {
    const t = T();
    const pieces: Gen[] = [
      () => t,
      () => `가 ${t} 나`,
      () => `\`${t}\``,
      () => `\`\` ${t} \`\``,
      () => `\`${t}`,
      () => `${t}\``,
      () => `\`\`${t}`,
      () => `*${t}*`,
      () => `**${t}**`,
      () => `_${t}_`,
      () => `~~${t}~~`,
      () => `\\## ${t}`,
      () => `\\<!-- ${t}`,
      () => `\\\` ${t}`,
      () => `&#35;&#35; ${t}`,
      () => `&lt;!-- ${t} --&gt;`,
      () => `<!-- ${t} -->`,
      () => `<!-->${t}`,
      () => `<!-- ${t}`,
      () => `${t} -->`,
      () => `<span>${t}</span>`,
      () => `<b>${t}`,
      () => `</b>${t}`,
      () => `<x-y a="1">${t}`,
      () => `<?pi ${t} ?>`,
      () => `<!X ${t}>`,
      () => `<![CDATA[ ${t} ]]>`,
      () => `<https://e.com/${t}>`,
      () => `<${t}@e.com>`,
      () => `[${t}](https://e.com)`,
      () => `[${t}](<u v>)`,
      () => `[${t}][ref]`,
      () => `![${t}](i.png)`,
      () => `<이름> ${t}`,
      () => `a < b ${t}`,
      () => `${t} |`,
      () => `${t}  `,
      () => `${t}\\`,
      () => `${pick(WEIRD)}${t}`,
      () => `${t}${pick(WEIRD)}`,
      () => `# ${t}`,
      () => `## ${t}`,
      () => `<script${pick(WEIRD)}>${t}`,
      () => `<pre${pick(WEIRD)}${t}`,
      // Review 6: comments in link destinations and titles (R6-B1), `](<tag>` (R6-B3), comments
      // a renderer or a browser closes elsewhere (R6-B4), backticks a link takes in.
      () => `[${t}](a<!--b) ${T()} -->`,
      () => `[${t}](u "<!--") ${T()} -->`,
      () => `![${t}](a<!--b) ${T()} -->`,
      () => `${t} ](<details>`,
      () => `[${t}](<script>`,
      () => `${t} <!-- ${T()} ---> ${T()}`,
      () => `<!-- ${t} -- x --> ${T()}`,
      () => `<!-- ${t} --!> ${T()} -->`,
      () => `[a](x\`) ${t} <b> \``,
      () => `[a](u "\`") <b> \` ${t}`,
      () => `<javascript:x\`> \`<b>\` ${t}`,
      () => `<http://e.com/\`${t}>`,
      () => `<http://e.com/\`> <b> \` ${t}`,
      () => `<${t}\`@e.com> <b> \``,
      () => `${t}[^1]`,
      // Review 7: an autolink as a link destination before a title (R7-H1), a `](` at the `]`
      // that ends a tail (R7-H2), parentheses in a destination, `--!>` sharing the opener's dashes.
      () => `[a](<https://e.com> "\`") <b> \` ${t}`,
      () => `[a](<${t}@e.com> '\`') <b> \``,
      () => `[a](  <https://e.com/${t}> (\`)) <b> \``,
      () => `[z[a](b ](x\`) <b> \` ${t}`,
      () => `[z[a](u "t"](x\`) <b> \` ${t}`,
      () => `[a](u(v)x\`) <b> \` ${t}`,
      () => `[a](u(v) "\`") <b> \` ${t}`,
      () => `<!----!> ${t} -->`,
      () => `<!--x--!> ${t} -->`,
      // Review 8: a `](` while a tail is open, after a title or a destination a renderer may give
      // up on (R8-H1): a `[…](` in a title, a `(` in a parenthesized title, a control character,
      // `\ ` or a tab after the destination, 33 parentheses.
      () => `[a](u "x [b](v "\`") ${hide()} \` ${t}`,
      () => `[a](u 'x [b](v '\`') ${hide()} \` ${t}`,
      () => `[a](u "[b](v"z "\`") ${hide()} \` ${t}`,
      () => `[a](u (x ( [b](v "y) ) \`" ) ${hide()} \` ${t}`,
      () => `[a](u${pick(['\v', '\u0001', '\\ ', '\t', ' '])}'z [b](v "' ) \`" ) ${hide()} \` ${t}`,
      () => {
        const depth = int(31, 34);
        return `[a](${'('.repeat(depth)}x${')'.repeat(depth)} 'z [b](v "' ) \`" ) ${hide()} \` ${t}`;
      },
      // Review 9: a `\` before a tab in a destination, which markdown-it reads as an escape
      // (R9-H1), at depth 0 or more, where a destination starts, in an image; a whole link in a
      // title and a `](` in a destination, which mutants W5, W7 and W11 leave unmarked (R9-M2).
      () =>
        `${pick(['', '!'])}[a](${pick(['', ' ', 'u', 'u(v', 'https://e.com/u', 'u(v)'])}\\\t${pick(['x', '"', ')', ''])}\`) ${hide()} \` ${t}`,
      () => `[x](u ${pick(['"a [y](v) `")', "'a [y](v) `')", '"[y](v)`")'])} ${hide()} \` ${t}`,
      () =>
        `${pick(['', '!'])}[a](${pick(['u', '', ' ', 'u(v)', 'u('])}[y](${pick([' x`)', 'v "`")', 'v)x`)', 'x`)'])} ${hide()} \` ${t}`,
    ];
    return pickS(pieces, 4)();
  }
  const inline = (): string => Array.from({ length: int(1, 3) }, inlinePiece).join(' ');

  function headingLine(given?: string): string {
    const nm = given ?? pick([...REQUIRED, T(), '규칙', '근거']);
    const forms: Gen[] = [
      () => `## ${nm}`,
      () => `##\t${nm}`,
      () => `##  ${nm}  `,
      () => `${pick(SP)}## ${nm}`,
      () => `${pick([' ', '  ', '   '])}## ${nm}`,
      () => `## ${nm} ##`,
      () => `## ${nm} \\#`,
      () => `##`,
      () => `## `,
      () => `#`,
      () => `### ${nm}`,
      () => `# ${nm}`,
      () => `## ${pick(WEIRD)}${nm}`,
      () => `## ${nm}${pick(WEIRD)}`,
      () => `${pick(WEIRD)}## ${nm}`,
      () => `##${pick(WEIRD)}${nm}`,
      () => `\\## ${nm}`,
      () => `&#35;&#35; ${nm}`,
      () => `## *${nm}*`,
      () => `<h2>${nm}</h2>`,
      () => `<!-- c -->## ${nm}`,
      () => `## ${nm}<!-- c -->`,
      () => `> ## ${nm}`,
      () => `- ## ${nm}`,
      () => `1. ## ${nm}`,
      () => `*\t## ${nm}`,
      () => `## <!-- ${nm} -->`,
      () => `## ${nm} <!-- c -->`,
    ];
    return pick(forms)();
  }

  function fence(): string[] {
    const ch = pick(['`', '~']);
    const len = int(3, 5);
    const ind = pickS(['', '', '', ' ', '  ', '   ', '    ', '     ', '        ', '\t', ' \t'], 3);
    const info = pickS(['', '', 'js', ` ${T()}`, 'a`b', ' ', '  x'], 3);
    const lines = [`${ind}${ch.repeat(len)}${info}`];
    const k = int(0, 4);
    for (let i = 0; i < k; i += 1) {
      const inner: Gen[] = [
        () => ind + inline(),
        () => ind + T(),
        () => '',
        () => `${ind}## ${name()}`,
        () => `## ${name()}`,
        () => `${ind}<!-- ${T()}`,
        () => `${ind}${T()} -->`,
        () => `${ind}<div>`,
        () => `${ind}${ch.repeat(len)}js`,
        () => `${ind}  ${T()}`,
        () => T(),
      ];
      lines.push(pickS(inner, 3)());
    }
    const closers: (() => string | undefined)[] = [
      () => `${ind}${ch.repeat(len)}`,
      () => `${ind}${ch.repeat(len)}`,
      () => `${ind}${ch.repeat(len)}`,
      () => `${ind}${ch.repeat(len + 1)}`,
      () => `${pick(SP)}${ch.repeat(len)}`,
      () => `${ind}${ch.repeat(len)}  `,
      () => `${ind}${(ch === '`' ? '~' : '`').repeat(len)}`,
      () => `${ind}${ch.repeat(Math.max(3, len - 1))}`,
      () => undefined,
    ];
    const closer = pickS(closers, 3)();
    if (closer !== undefined) lines.push(closer);
    return lines;
  }

  function comment(): string[] {
    const ind = pickS(['', '', '', ' ', '  ', '   ', '    ', '      ', '\t'], 3);
    const forms: Lines[] = [
      () => [`${ind}<!-- ${T()} -->`],
      () => [`${ind}<!--`, T(), '', `${pick(SP)}${T()}`, `-->`],
      () => [`${ind}<!-- ${T()}`, `${pick(SP)}## ${name()}`, `-->`],
      () => [`${ind}<!-- ${T()}`, '```', T(), `-->`],
      () => [`${ind}<!-- ${T()}`, `${T()} --> ${inline()}`],
      () => [`${ind}<!-- ${T()} --> ${inline()}`],
      () => [`${ind}<!-- ${T()} --> <!-- ${T()} -->`],
      () => [`${ind}<!-- ${T()}`],
      () => [`${ind}<!-- a --> <!--`, T(), '-->'],
      () => [`${inline()} <!-- ${T()} -->`],
      () => [`${inline()} <!-- ${T()}`, `${T()} -->`],
      () => [`${ind}<!---->`, T()],
      () => [`${ind}<!-->`, T()],
      () => [`${ind}<!-- \\--> ${T()}`],
      // Review 7: `--!>` right after the opener (R7-M2).
      () => [`${ind}<!----!> ${T()} -->`],
      () => [`${ind}<!--x--!> ${T()} -->`],
      () => [`${ind}<!--`, `--!> ${T()} -->`],
    ];
    return pickS(forms, 4)();
  }

  function htmlBlock(): string[] {
    const t = T();
    const forms: Lines[] = [
      () => [`<script${pick(['', ...WEIRD])}>`, t, '', `## ${name()}`, '</script>'],
      () => ['<pre>', t, '', '</pre>'],
      () => ['<style>', t, '</style>'],
      () => ['<textarea>', t, '', '</textarea>'],
      () => ['<?php', t, '?>'],
      () => [`<!DOCTYPE ${t}>`],
      () => ['<![CDATA[', t, ']]>'],
      () => ['<div>', t, '```', '</div>'],
      () => ['<div>', '', t, '</div>'],
      () => [`<details><summary>${t}</summary>`, '', T(), '', '</details>'],
      () => ['<custom-tag>', t, '</custom-tag>'],
      () => [`</div>`, t],
      () => [`<a href="x">`, t],
      () => [`  <div>`, t],
      () => [`<DIV>`, t],
      () => [`<div`, `class="x">`, t],
      () => [`<table><tr><td>${t}</td></tr></table>`],
    ];
    return pick(forms)();
  }

  function list(depth = 0): string[] {
    const mk = pick(['-', '*', '+', '1.', '1)', '2.', '10)']);
    const pad = depth === 0 ? '' : ' '.repeat(depth * 2 + int(0, 2));
    const out: string[] = [];
    const items = int(1, 3);
    for (let i = 0; i < items; i += 1) {
      const sep = pickS([' ', ' ', '  ', '\t', '     '], 3);
      const cc = pad + ' '.repeat(mk.length) + (sep === '\t' ? '  ' : sep);
      const first: Gen[] = [
        inline,
        () => '',
        () => `<!-- ${T()} -->`,
        () => '```',
        () => `## ${name()}`,
        inline,
      ];
      out.push(`${pad}${mk}${sep}${pickS(first, 1)()}`);
      const k = int(0, 3);
      for (let j = 0; j < k; j += 1) {
        const subs: Lines[] = [
          () => [cc + inline()],
          () => [inline()], // a lazy continuation line
          () => [''],
          () => ['', cc + inline()],
          () => fence().map((l) => (l === '' ? l : cc + l)),
          () => fence().map((l) => (l === '' ? l : cc + l.replace(/^[ \t]+/, ''))),
          () => comment().map((l) => (l === '' ? l : cc + l)),
          () => [cc + headingLine()],
          () => (depth < 2 ? list(depth + 1) : [cc + inline()]),
          () => [`${cc}    ${T()}`],
          () => [`${cc}---`],
        ];
        out.push(...pickS(subs, 6)());
      }
    }
    return out;
  }

  function quote(): string[] {
    const p = pick(['> ', '>', ' > ', '> > ', '>\t']);
    const bodies: Lines[] = [
      () => [inline()],
      fence,
      comment,
      () => [headingLine()],
      () => list(),
      () => [inline(), '---'],
    ];
    const out = pick(bodies)().map((l) => p + l);
    if (chance(0.3)) out.push(inline()); // a lazy continuation line
    if (chance(0.2)) out.push(pick(['```', '~~~', '<!-- x', '-->']));
    return out;
  }

  let force = false;
  function block(): string[] {
    const blocks: Lines[] = [
      () => [inline()],
      () => [inline(), inline()],
      () => [inline(), inline(), inline()],
      () => [inline()],
      fence,
      fence,
      comment,
      comment,
      htmlBlock,
      () => list(),
      () => list(),
      quote,
      () => [
        inline(),
        pick(['===', '---', '  ---', '   ===', '----  ', '-', '=', '\t---', '- - -']),
      ],
      () => [pick(['---', '***', '___', '- - -', '* * *', '_ _ _'])],
      () => ['', `    ${T()}`, `    ## ${name()}`, `\t${T()}`],
      () => [`[ref]: https://e.com "${T()}"`],
      () => [`[${T()}]: <u>`, `  '${T()}'`],
      () => [`| a | ${T()} |`, '| - | - |', `| ${inline()} | b |`],
      () => [headingLine()],
      () => [headingLine()],
      () => [T(), headingLine()],
      () => [pick(WEIRD) + inline()],
      () => [`${inline()} \``, `${inline()} \``],
      () => [`${inline()} \``, `${inline()} <!-- ${T()} --> \``],
      () => [`\` ${inline()}`, `\`<!-- ${T()} -->\` ${inline()}`],
      () => [
        inline(),
        `    ${pick(['```', '~~~'])}`,
        `    ${pick([`<!-- ${T()} -->`, inline(), `<span>${T()}</span>`])}`,
        `    ${pick(['```', '~~~'])}`,
      ],
      () => [
        pick(['> ', '>', '> > ', ' > ']) + inline(),
        pick(['> ', '>', '> > ', ' > ', '']) + pick(['---', '===', '- - -', '  ---']),
      ],
      () => [
        pick(['- ', '1. ', '* ', '+ ']) + inline(),
        pick(['  ', '   ', '    ', '']) + pick(['---', '===', '  ===']),
      ],
      () => [
        pick(['-', '1.', '*', '>']),
        pick(['  ', '   ', '    ']) + pick([headingLine(), `## ${name()}`, '```', `<!-- ${T()}`]),
      ],
      () => [
        `- ${inline()}`,
        '',
        `    ${pick(['```', '~~~', `<!-- ${T()} -->`, `## ${name()}`, T()])}`,
        `    ${T()}`,
        `    ${pick(['```', '~~~', '-->'])}`,
      ],
      () => [
        `- ${inline()}`,
        pick(['```', '~~~', '<!--', `## ${name()}`]),
        T(),
        pick(['```', '~~~', '-->']),
      ],
      () => [`[${T()}]: /u "${T()}`, `${T()}"`],
      () => [`[${T()}]:`, `/u`, `'${T()}'`],
      () => [`${inline()} <span`, `title="${T()}">${T()}</span>`],
      () => [`${inline()} [${T()}`, `<!-- ${T()} -->](u)`],
      () => [`${inline()} [x](u "${T()}`, `<!-- ${T()} -->")`],
      () => [`${inline()} \\`, inline()],
      () => [`${inline()} \`\``, `<!-- ${T()} --> \`\` ${T()}`],
      () => [`${inline()} \`\``, `${inline()} <!-- ${T()} --> \`\``],
      () => [`\t${pick(['- ', '1. '])}${inline()}`, `\t  ${pick(['```', `<!-- ${T()} -->`])}`],
      () => [`* ${inline()}`, `*`, `  ${T()}`],
      () => ['<!-- a -->', pick(['---', '===', '```'])],
      () => [T(), `<!-- ${T()} -->`, pick(['---', '==='])],
      () => [`${T()} <!-- c -->`, pick(['---', '==='])],
      () => [`<!-- ${T()} -->`, `    ${T()}`],
      () => [T(), `<!--`, T(), `-->`, pick(['---', '==='])],
      // Review 5: comments in lines a renderer may read as indented code (R5-B2).
      () => [
        '',
        pick(['    ', '     ', '\t', '  \t', '        ']) +
          pick([
            `가 <!-- ${T()} --> 나`,
            `${T()} <!-- ${T()} -->`,
            `\`x\` <!-- ${T()} -->`,
            `<!-- a --> ${T()}`,
          ]),
      ],
      () => [
        pick(['-', '*', '+', '1.', '2)', '>', '> -', '- >']) +
          pick(['     ', '      ', '\t\t', ' \t  ', '\t ']) +
          pick([
            `<!-- ${T()} -->`,
            `가 <!-- ${T()} --> 나`,
            `<span>${T()}</span>`,
            '## 규칙',
            T(),
            '```',
            `${T()} <!-- ${T()} -->`,
          ]),
      ],
      () => [
        pick(['- ', '1. ', '10) ', '> ']) + inline(),
        '',
        pick(['      ', '       ', '\t\t', '    \t', '>     ']) +
          pick([`가 <!-- ${T()} --> 나`, `<!-- ${T()} --> 나`, T()]),
      ],
      // Review 6: a comment in a link title on the next line (R6-B1).
      () => [`${inline()} [${T()}](u`, `   "<!--") ${T()} -->`],
      () => [`[a](u`, `"t \`") <b> \` ${T()}`],
      // Review 6: markers five columns or more apart (R6-B2).
      () => [
        pick(['-     - ', '>     > ', '>\t  > ', '2.      3. ', '- >     ', '>  -      ']) +
          pick([`${T()} <!-- ${T()} --> ${T()}`, `<!-- ${T()} -->`, T(), '## 규칙']),
      ],
      // Review 6: a setext underline below a line of markers alone (R6-M1).
      () => [
        pick(['규칙', T()]),
        pick(['*', '+', '1)', '2.', '123456789.', '    >', '>', '- ', '>    >']),
        pick(['---', '===', '  ---']),
      ],
      // Review 5 L4 and review 6: a heading whose name is all comment.
      () => [`## <!-- ${pick([name(), T()])} -->`, '', T()],
      // Review 6: a fence after a list or quote marker.
      () => [
        pick(['- ', '* ', '1. ', '> ']) + pick(['~~~', '```']),
        pick([
          T(),
          `<!-- ${T()} -->`,
          `  <!-- ${T()} -->`,
          `## ${name()}`,
          '  ## 규칙',
          `> ${T()}`,
        ]),
        pick(['~~~', '```', '  ~~~', '  ```', '> ~~~']),
      ],
      // Review 6: comments ended by more dashes, or early by a browser (R6-B4).
      () => [`<!-- ${T()} ---> ${T()}`],
      () => ['<!--', T(), `--!> ${T()}`, '-->'],
      // Review 6: link reference definitions with a label over lines (R6-M3), and a link text.
      () => ['[', T(), ']: /u'],
      () => [`[${T()}`, `${T()}]: /u "${T()}"`],
      () => [`> [${T()}`, `> ${T()}]: /u`],
      () => [`[${T()}`, `${T()}](u)`],
      // Review 6: `](<` opening a tag (R6-B3), U+2029 in an info string, a footnote.
      () => [pick([`${T()} ](<details>`, '[x](<details>', `${T()} ](</details>`])],
      // Review 5 L5 / Review 10 R10-H1: U+2028 or U+2029 before a backtick (open or closed) in a
      // backtick fence shape, at the line head (0-3 columns) or after a list or quote marker.
      () => {
        const ticks = pick(['```', '```', '````']);
        const sep = pick(['\u2028', '\u2029']);
        const info = pick(['', 'js']);
        const tail = pick(['`', ticks]);
        const pad = pick(['', '', ' ', '  ', '   ', '- ', '1. ', '> ']);
        if (pad === '- ' || pad === '1. ') {
          return [`${pad}${ticks}${info}${sep}${tail}`, `${' '.repeat(pad.length)}<!-- ${T()} -->`];
        }
        const cont = pad === '> ' ? pad : '';
        const inner = pick([`${cont}<!-- ${T()} -->`, `${cont}## ${name()}`, `${cont}${T()}`]);
        return [
          `${pad}${ticks}${info}${sep}${tail}`,
          inner,
          `${cont}${ticks}`,
          ...(chance(0.5) ? [`${cont}${hide()}`] : []),
        ];
      },
      () => [`${T()}[^1]`, '', `[^1]: ${T()}`],
      // An indented comment that a less indented line cuts in a list item (review N-H1), and a
      // fence closed more indented than its opener (review R4-H2).
      () => [
        `- ${inline()}`,
        `  <!-- ${T()}`,
        pick([T(), `## ${name()}`, `${T()} -->`]),
        pick(['-->', '  -->', `${T()} -->`]),
      ],
      // markdown-it ends an HTML block in a list item at a blank line (oracle, review 6).
      () => [`- ${inline()}`, `  <!-- ${T()}`, '', `  ${T()} -->`],
      () => {
        const mark = pick(['```', '~~~']);
        const indent = pick([' ', '  ', '   ']);
        return [
          `${indent}${mark}`,
          `${indent}${T()}`,
          `${pick(['    ', '\t', '      '])}${mark}`,
          `<!-- ${T()} -->`,
          `${pick(['', ' '])}${mark}`,
        ];
      },
      // Review 7: a link tail that a blank line, a fence or a line-head comment ends, and one
      // that goes on over a line (R7-M2), an autolink destination with its title below (R7-H1).
      () => [
        `${pick(['', '1. ', '> '])}${T()} [x](u ${pick(['(', '"', "'", ''])}${T()}`,
        pick(['', '```', `<!-- ${T()} -->`, '<!-- c -->', T(), `${T()})`, `${T()}")`]),
        ...(chance(0.5) ? [T(), '```'] : []),
        pick([
          `\`${T()}\` ${T()}`,
          `[a)](u "\`") <b> \` ${T()}`,
          `[a](u "\`") <b> \` ${T()}`,
          `<https://e.com/${T()}>`,
          `\`<b>\` ${T()}`,
        ]),
      ],
      () => [`${inline()} [${T()}](<https://e.com>`, `"\`") <b> \` ${T()}`],
      () => [`${inline()} [${T()}](`, pick([`<https://e.com/${T()}>`, `u "\`") <b> \` ${T()}`])],
      // Review 8: a link on the next line while a title is open, after a new block's marker or a
      // thematic break (R8-H1), in a table cell over a border; a title below a destination that
      // a line break ended (R8-H2).
      () => {
        const [open, close] = pick([
          ["'z", '"\''],
          ['"z', '\'"'],
          ['(z', '")'],
        ] as const);
        return [
          `${T()} [a](u ${open}`,
          ...(chance(0.3) ? ['***'] : []),
          `${pick(['', '- ', '> ', '### ', '1. ', '  ', '* '])}[b](v ${close} ) \` " ) ${hide()} \` ${T()}`,
        ];
      },
      () => [`| a | ${T()} |`, '| - | - |', `| [a](u 'x | [b](v "' ) \`" ) ${hide()} \` ${T()} |`],
      // Review 9: a `\` before a line break in a destination (R9-H1).
      () => {
        const pad = pick(['', '', '- ', '> ', '1. ']);
        const cont = pad === '' || pad === '> ' ? pad : ' '.repeat(pad.length);
        return [
          `${pad}${T()} ${pick(['', '!'])}[a](${pick(['', ' ', 'u', 'u(v', 'https://e.com/u', 'u(v)'])}\\`,
          `${cont}${pick(['x', '"x', ')', '', ' '])}\`) ${hide()} \` ${T()}`,
        ];
      },
      () => {
        const pad = pick(['', '', '- ', '> ', '1. ']);
        const cont = pad === '' || pad === '> ' ? pad : ' '.repeat(pad.length);
        return [
          `${pad}${T()} [a](${pick(['u', 'https://e.com', 'u(v)', '<u>'])}`,
          `${cont}${pick(['', ' ', '\t'])}${pick(['"x) `")', "'x) `')", '(x `))', T()])} ${hide()} \` ${T()}`,
        ];
      },
      // Review 7: a GFM table whose code span holds a `|` (R7-H3), escaped or not.
      () => {
        const pad = pick(['', '', '- ', '> ', '1. ']);
        const cont = pad === '' || pad === '> ' ? pad : ' '.repeat(pad.length);
        return [
          `${pad}| a | ${T()} |`,
          `${cont}| - | - |`,
          `${cont}| ${pick([
            `\`x | <b> | y\``,
            `\`|<!-- ${T()} -->\``,
            `\`x \\| <b>\``,
            `\`x \\\\| y\``,
            `\`x\``,
            T(),
          ])} | ${T()} |`,
          ...(chance(0.5) ? [`${cont}| ${T()} | \`a|b\` |`] : []),
          ...(chance(0.3) ? ['', `\`a|b\` ${T()}`] : []),
        ];
      },
      () => [`\`a|b\` ${T()}`, '| - | - |', `| ${T()} | \`<b>\` |`],
      // Review 7 oracle: markdown-it reads a table header before a fence, a comment, a heading.
      () => [
        pick([
          `<!-- ${T()} |`,
          `  <!-- ${T()} |`,
          `\`\`\`a|${T()}`,
          '~~~ |',
          `## ${T()} | x`,
          '## 메모 |',
        ]),
        pick(['---', '-|-', '|-|', '| - | - |', '  ---', ':-:']),
        T(),
        pick(['-->', '```', '~~~', `## ${name()}`, T()]),
      ],
      // Review 7: a label over lines longer than a line (R6-M3 with more than 20 characters).
      () => [`[${T()} ${'가'.repeat(int(10, 300))}`, `${T()}]: /u`],
      // Review 5: setext underlines in list items and quotes (R5-B4).
      () => [
        pick(['1. ', '10. ', '- ', '>  ', '1.\t']) + pick(['규칙', T()]),
        pick(['    ---', '\t---', '   ---', '    ===', '     ---', '>   ---']),
      ],
      () => [
        pick(['- ', '1. ']) + inline(),
        pick(['  ', '   ', '    ']) + pick(['- ', '> ']) + inline(),
        pick(['    ', '     ', '      ', '\t']) + pick(['---', '===']),
      ],
    ];
    if (force) {
      force = false;
      const saved = adv;
      adv = 0.5;
      const out = pick(blocks)();
      adv = saved;
      return out;
    }
    return pickS(blocks, 8)();
  }

  let inject = 0;
  function body(): string[] {
    const out: string[] = [];
    const k = int(1, 4);
    for (let i = 0; i < k; i += 1) {
      if (i > 0 && chance(0.85)) out.push('');
      if (inject > 0 && chance(0.5)) {
        inject -= 1;
        force = true;
      }
      out.push(...block());
    }
    return out;
  }

  const mode = pick(['inject', 'inject', 'inject', 'mixed', 'mixed']);
  adv = mode === 'inject' ? 0 : pick([0.01, 0.03, 0.08, 0.2, 0.5]);
  inject = mode === 'inject' ? int(1, 3) : 0;
  const lines = ['# X-001. 제목', '', '- 키: X-001', '- 상태: 시행', ''];
  for (const section of REQUIRED) {
    lines.push(
      chance(0.04)
        ? headingLine(section)
        : pick([
            `## ${section}`,
            `## ${section}`,
            `## ${section}`,
            `##\t${section}`,
            `## ${section} `,
          ]),
    );
    lines.push('');
    lines.push(...body());
    lines.push('');
  }
  const eol = pick(['\n', '\n', '\n', '\r\n', '\r', 'mix']);
  return lines.map((line) => line + (eol === 'mix' ? pick(['\n', '\r\n', '\r']) : eol)).join('');
}
