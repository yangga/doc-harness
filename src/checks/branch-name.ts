const forbiddenChars = '~^:?*[\\';

/** Control characters, DEL, space and `~^:?*[\`: none of them may appear in a ref name. */
function hasForbidden(name: string): boolean {
  return Array.from(name).some((char) => {
    const code = char.charCodeAt(0);
    return code <= 0x20 || code === 0x7f || forbiddenChars.includes(char);
  });
}

/**
 * Whether `git check-ref-format --branch <name>` accepts `name`. Checks may not run git, so this
 * restates its rules: no component starting with `.` or ending with `.lock`, no empty
 * component (leading, trailing or doubled `/`), no `..`, no `@{`, not `HEAD`, no trailing `.`,
 * nothing from the forbidden set, and (for a branch) no leading `-`.
 */
export function isGitBranchName(name: string): boolean {
  if (name === '' || name === 'HEAD' || name.startsWith('-')) return false;
  if (hasForbidden(name) || name.includes('..') || name.includes('@{') || name.endsWith('.')) {
    return false;
  }
  return name
    .split('/')
    .every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'));
}

/**
 * Whether `name` can be a `baseRef`: a branch name git accepts that the lookup in
 * `findBaseRegistry` can prefix with `origin/` and `refs/heads/` (docs/spec/config.md).
 */
export function isBaseRefName(name: string): boolean {
  return (
    isGitBranchName(name) &&
    !name.includes('@') &&
    !name.startsWith('origin/') &&
    !name.startsWith('refs/')
  );
}
