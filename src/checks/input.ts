import type { FileView } from '../fs/view.ts';
import type { LoadedConfig } from './config.ts';

export type BaseRegistryInput =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'missing';
      readonly reason: 'ref-not-found' | 'shallow';
      readonly refs: readonly string[];
    }
  | {
      readonly kind: 'found';
      readonly ref: string;
      readonly registries: readonly (string | null)[];
    };

/** Everything a check may read. git and the environment are read only by the code that builds this. */
export interface CheckInput {
  readonly files: FileView;
  readonly baseRegistry: BaseRegistryInput;
  readonly gate: boolean;
  readonly config: LoadedConfig;
}
