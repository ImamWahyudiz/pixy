export const ExitCode = {
  OK: 0,
  INPUT_ERROR: 1,
  INTERNAL_ERROR: 2,
  MISSING_PACK: 3,
} as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

export interface PixyErrorOptions {
  code: string;
  exitCode?: ExitCodeValue;
  line?: number;
  column?: number;
  hint?: string;
  cause?: unknown;
}

export class PixyError extends Error {
  readonly code: string;
  readonly exitCode: ExitCodeValue;
  readonly line?: number;
  readonly column?: number;
  readonly hint?: string;

  constructor(message: string, options: PixyErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'PixyError';
    this.code = options.code;
    this.exitCode = options.exitCode ?? ExitCode.INPUT_ERROR;
    this.line = options.line;
    this.column = options.column;
    this.hint = options.hint;
  }
}

export function toPixyError(err: unknown): PixyError {
  if (err instanceof PixyError) {
    return err;
  }
  if (err instanceof Error) {
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr.code === 'ENOENT') {
      return new PixyError(err.message, {
        code: 'FILE_NOT_FOUND',
        exitCode: ExitCode.INPUT_ERROR,
        hint: 'Check that the file or directory path exists.',
        cause: err,
      });
    }
    return new PixyError(err.message, {
      code: 'INTERNAL_ERROR',
      exitCode: ExitCode.INTERNAL_ERROR,
      cause: err,
    });
  }
  return new PixyError(String(err), {
    code: 'INTERNAL_ERROR',
    exitCode: ExitCode.INTERNAL_ERROR,
  });
}
