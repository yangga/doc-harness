import type { Io } from '../../src/command.ts';

export function createIo(): { io: Io; out: () => string; err: () => string } {
  let out = '';
  let err = '';
  const io: Io = {
    cwd: '/tmp',
    env: {},
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    bundlePath: '/tmp/dh.mjs',
  };
  return { io, out: () => out, err: () => err };
}
