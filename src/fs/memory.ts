import { sortPaths, type FileView } from './view.ts';

/** A FileView over an in-memory path-to-content table. */
export function memoryView(files: Readonly<Record<string, string>>): FileView {
  const paths = Object.freeze(sortPaths(Object.keys(files)));
  return {
    paths: () => paths,
    read: (path) => {
      const content = Object.hasOwn(files, path) ? files[path] : undefined;
      if (content === undefined) throw new Error(`file not found: ${path}`);
      return content;
    },
    exists: (path) => Object.hasOwn(files, path),
  };
}
