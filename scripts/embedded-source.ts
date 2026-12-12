import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

export const embeddedRoots = ['skills', 'templates', 'stacks', 'selftest'];

/** Roots that may not exist yet. Any other missing root is a mistake (for example a typo). */
export const optionalRoots: readonly string[] = [];

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** process.env without GIT_*, so a git hook's GIT_DIR cannot point the listing elsewhere. */
export function gitEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
}

/**
 * The files git would commit under `dirs` (tracked plus untracked files that are not ignored),
 * or null when `root` is not the top level of a git working tree. Ignored files such as a
 * `.DS_Store` or an editor backup are left out, matching what `sourceCommit` calls clean.
 */
function gitListing(root: string, dirs: readonly string[]): string[] | null {
  let top: string;
  try {
    top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: root,
      env: gitEnv(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
  if (realpathSync(top) !== realpathSync(root)) return null;
  const listed = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...dirs],
    { cwd: root, env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  return listed.split('\0').filter((path) => path !== '');
}

function walk(root: string, rel: string, out: string[]): void {
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const path = `${rel}/${entry.name}`;
    if (entry.isDirectory()) walk(root, path, out);
    else out.push(path);
  }
}

function readEmbedded(root: string, path: string): string {
  if (!lstatSync(join(root, path)).isFile()) {
    throw new Error(`${path} is not a regular file or directory; embed only plain files`);
  }
  try {
    return utf8.decode(readFileSync(join(root, path)));
  } catch {
    throw new Error(`${path} is not valid UTF-8`);
  }
}

function isDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Renders src/embedded/files.ts. In a git working tree the file list comes from git, so ignored
 * files are never embedded; elsewhere (an unpacked archive) every file under the roots is.
 */
export function renderEmbedded(
  root: string,
  dirs: readonly string[] = embeddedRoots,
  optional: readonly string[] = optionalRoots,
): string {
  const present: string[] = [];
  for (const dir of dirs) {
    if (isDirectory(join(root, dir))) present.push(dir);
    else if (!optional.includes(dir)) {
      throw new Error(`ENOENT: embedded root ${dir}/ does not exist in ${root}`);
    }
  }
  let paths = present.length === 0 ? [] : gitListing(root, present);
  if (paths === null) {
    paths = [];
    for (const dir of present) walk(root, dir, paths);
  } else {
    // A tracked file deleted from the working tree is not embedded, as in diskView.
    paths = paths.filter((path) => {
      try {
        lstatSync(join(root, path));
        return true;
      } catch {
        return false;
      }
    });
  }
  const files: Record<string, string> = {};
  for (const path of paths) files[path] = readEmbedded(root, path);
  const entries = Object.keys(files)
    .sort()
    .map((path) => `  ${JSON.stringify(path)}: ${JSON.stringify(files[path])},\n`);
  return `export const embeddedFiles: Readonly<Record<string, string>> = {\n${entries.join('')}};\n`;
}
