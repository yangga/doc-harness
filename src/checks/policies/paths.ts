import { kebabPattern, keyLikeNamePattern } from '../patterns.ts';

export const POLICY_ROOT = 'docs/policies';
export const DRAFT_ROOT = 'docs/draft-policies';
export const policyRoots = [POLICY_ROOT, DRAFT_ROOT] as const;
const TEMPLATE_DIR = `${POLICY_ROOT}/_template/`;

export interface PolicyPathParts {
  readonly root: string;
  readonly folder: string;
  /** The file name without `.md`. */
  readonly name: string;
}

const bodyPath = /^(docs\/policies|docs\/draft-policies)\/([^/]+)\/([^/]+)\.md$/;

/** The parts of a valid policy body path, or undefined (`path-format`). */
export function partsOfPath(path: string): PolicyPathParts | undefined {
  const match = bodyPath.exec(path);
  const [, root, folder, name] = match ?? [];
  if (root === undefined || folder === undefined || name === undefined) return undefined;
  const valid =
    kebabPattern.test(folder) &&
    folder !== 'questions' &&
    folder !== 'decisions' &&
    kebabPattern.test(name) &&
    !keyLikeNamePattern.test(name);
  return valid ? { root, folder, name } : undefined;
}

/** The questions or decisions file that sits beside a policy body of the same name. */
export function companionPath(bodyFile: string, kind: 'questions' | 'decisions'): string {
  const slash = bodyFile.lastIndexOf('/');
  return `${bodyFile.slice(0, slash)}/${kind}/${bodyFile.slice(slash + 1)}`;
}

/** The three files of the policy whose body is `path`: body, questions, decisions. */
export function policyFiles(path: string): readonly string[] {
  return [path, companionPath(path, 'questions'), companionPath(path, 'decisions')];
}

export function fileNameOf(bodyFile: string): string {
  return bodyFile.slice(bodyFile.lastIndexOf('/') + 1);
}

/** A Markdown file in a policy root that must belong to a registered policy. */
export function isPolicyFile(path: string): boolean {
  return (
    policyRoots.some((root) => path.startsWith(`${root}/`)) &&
    path.endsWith('.md') &&
    !path.startsWith(TEMPLATE_DIR) &&
    fileNameOf(path) !== 'README.md'
  );
}
