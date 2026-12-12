declare const __DH_VERSION__: string | undefined;
declare const __DH_SOURCE_COMMIT__: string | undefined;

const devDefault = '0.0.0-dev';

export const version: string = typeof __DH_VERSION__ === 'undefined' ? devDefault : __DH_VERSION__;
export const sourceCommit: string =
  typeof __DH_SOURCE_COMMIT__ === 'undefined' ? devDefault : __DH_SOURCE_COMMIT__;
