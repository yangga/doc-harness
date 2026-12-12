const special = /[.+^$()|[\]\\?]/;

/** Index of the `}` closing the `{` at `open`, or -1. */
function closingBrace(glob: string, open: number): number {
  let depth = 0;
  for (let i = open; i < glob.length; i++) {
    const char = glob.charAt(i);
    if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return i;
  }
  return -1;
}

function translate(glob: string, braceDepth: number): string {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const char = glob.charAt(i);
    if (char === '*') {
      if (glob.charAt(i + 1) !== '*') {
        out += '[^/]*';
      } else if (glob.charAt(i + 2) === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (char === '{' && closingBrace(glob, i) !== -1) {
      const close = closingBrace(glob, i);
      out += `(?:${translate(glob.slice(i + 1, close), braceDepth + 1)})`;
      i = close;
    } else if (char === ',' && braceDepth > 0) {
      out += '|';
    } else {
      out += special.test(char) || char === '{' || char === '}' ? `\\${char}` : char;
    }
  }
  return out;
}

/**
 * A glob as a RegExp over repo-relative `/` paths: `*` stays inside a path segment, `**` crosses
 * segments (`**` followed by `/` also matches no directory at all), `{a,b}` is an alternation.
 */
export function globToRegExp(glob: string): RegExp {
  return new RegExp(`^${translate(glob, 0)}$`);
}
