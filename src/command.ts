export interface Io {
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  stdin?: () => string;
  bundlePath: string;
}

export const ExitCode = { ok: 0, violation: 1, internal: 2 } as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

export type CommandHandler = (args: readonly string[], io: Io) => Promise<ExitCodeValue>;

export type CommandTable = Readonly<Record<string, CommandHandler | undefined>>;
