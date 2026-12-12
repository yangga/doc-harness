import type { Io } from '../command.ts';
import { gitTopLevel } from '../fs/git.ts';
import { diskView, type FileView } from '../fs/view.ts';

/** The project on disk: the git top level of `io.cwd` and the files git lists there. */
export function openProject(io: Io): { root: string; files: FileView } {
  const root = gitTopLevel(io.cwd, io.env);
  return { root, files: diskView(root, io.env) };
}
