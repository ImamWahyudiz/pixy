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

/** A batch where nothing worked is an error; one where some files worked is a warning. */
export function reportBatchFailures(
  failed: { file: string; error: string }[],
  succeeded: number,
  warn: (msg: string) => void
): void {
  if (failed.length === 0) return;
  if (succeeded > 0) {
    warn(`${failed.length} of ${failed.length + succeeded} file(s) failed.`);
    return;
  }
  const shown = failed.slice(0, 3).map((f) => `${f.file}: ${f.error}`);
  const more = failed.length > shown.length ? ` (and ${failed.length - shown.length} more)` : '';
  throw new PixyError(`All ${failed.length} file(s) failed. ${shown.join('; ')}${more}`, {
    code: 'ALL_FILES_FAILED',
    exitCode: ExitCode.INPUT_ERROR,
  });
}

const FILE_ERRORS: Record<string, { code: string; hint: string }> = {
  ENOENT: { code: 'FILE_NOT_FOUND', hint: 'Check that the file or directory path exists.' },
  EISDIR: { code: 'NOT_A_FILE', hint: 'The path is a directory; provide a file.' },
  ENOTDIR: { code: 'NOT_A_DIRECTORY', hint: 'Part of the path is a file, not a directory.' },
  EEXIST: { code: 'NOT_A_DIRECTORY', hint: 'A file already exists where a directory is needed.' },
  EACCES: { code: 'PERMISSION_DENIED', hint: 'Check the permissions of the file or directory.' },
  EPERM: { code: 'PERMISSION_DENIED', hint: 'Check the permissions, or close the program that is using the file.' },
  EBUSY: { code: 'FILE_BUSY', hint: 'Close the program that is using the file and try again.' },
};

// Messages from sharp and other libraries that mean the input or an option is wrong.
const INPUT_MESSAGE =
  /unsupported image format|input (?:file|buffer) (?:is missing|is empty|contains)|bad extract area|extract_area|expected .* but received|unable to parse color|same file for input and output|corrupt|premature end|invalid (?:pdf|zip|marker|argument)|no pdf header|unexpected eof|incorrect header check|too large to be|exceeds pixel limit|unterminated|svg (?:parse|load)|XML parse error/i;

export function toPixyError(err: unknown): PixyError {
  if (err instanceof PixyError) {
    return err;
  }
  if (err instanceof Error) {
    const nodeErr = err as NodeJS.ErrnoException;
    const fileError = nodeErr.code ? FILE_ERRORS[nodeErr.code] : undefined;
    if (fileError) {
      return new PixyError(err.message, { ...fileError, exitCode: ExitCode.INPUT_ERROR, cause: err });
    }
    if (INPUT_MESSAGE.test(err.message)) {
      return new PixyError(err.message, { code: 'INVALID_INPUT', exitCode: ExitCode.INPUT_ERROR, cause: err });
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
