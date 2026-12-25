import fs from 'node:fs/promises';
import path from 'node:path';
import { ExitCode, PixyError } from './errors.js';
import { cleanPath } from './io.js';

export function getDefaultOutputDir(
  inputPath: string,
  inputIsDirectory: boolean,
  domain: string,
  action?: string,
  customRoot?: string
): string {
  const cleanedRoot = customRoot ? path.resolve(cleanPath(customRoot)) : undefined;
  const root =
    cleanedRoot ??
    (inputPath === '-'
      ? process.cwd()
      : inputIsDirectory
        ? path.resolve(cleanPath(inputPath))
        : path.dirname(path.resolve(cleanPath(inputPath))));

  if (domain === 'img' && action === 'compress') {
    return path.join(root, 'compress');
  }
  return path.join(root, 'pixy-out', domain);
}

// Names given out but possibly not written yet, so that two outputs never get the same one.
const handedOut = new Set<string>();

/** Call when no tool is running: every name handed out is on disk by then, or will not be used. */
export function forgetHandedOutPaths(): void {
  handedOut.clear();
}

export async function getAvailableOutputPath(outputDir: string, filename: string): Promise<string> {
  const resolvedDir = path.resolve(outputDir);
  const parsed = path.parse(filename);
  let candidate = path.join(resolvedDir, filename);
  let number = 1;

  const isFree = async (file: string) => {
    if (handedOut.has(file.toLowerCase())) return false;
    try {
      await fs.access(file);
      return false;
    } catch {
      return !handedOut.has(file.toLowerCase());
    }
  };
  while (!(await isFree(candidate))) {
    candidate = path.join(resolvedDir, `${parsed.name} (${number++})${parsed.ext}`);
  }
  handedOut.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Hands out output paths for one batch run so that two inputs (a.png, a.jpg) never share an
 * output, and no output lands on a source file. Files left in a separate -o folder by an earlier
 * run are not counted, so a rerun produces the same names there.
 */
export function createBatchNamer(inputFiles: string[]): (outputDir: string, filename: string) => string {
  // Lower-cased because Windows and macOS treat A.webp and a.webp as the same file.
  const taken = new Set(inputFiles.map((f) => path.resolve(f).toLowerCase()));
  return (outputDir, filename) => {
    const { name, ext } = path.parse(filename);
    let candidate = path.resolve(outputDir, filename);
    for (let n = 1; taken.has(candidate.toLowerCase()); n++) {
      candidate = path.resolve(outputDir, `${name} (${n})${ext}`);
    }
    taken.add(candidate.toLowerCase());
    return candidate;
  };
}

/** Throws when `target` exists and the user asked for --no-clobber. */
export async function assertWritable(target: string, noClobber: boolean | undefined): Promise<void> {
  if (!noClobber) return;
  try {
    await fs.access(target);
  } catch {
    return;
  }
  throw new PixyError(`Output file already exists (--no-clobber): ${target}`, {
    code: 'OUTPUT_EXISTS',
    exitCode: ExitCode.INPUT_ERROR,
    hint: 'Omit --no-clobber to overwrite, or specify a different -o path.',
  });
}

const FORMAT_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.jfif': 'jpeg',
  '.png': 'png',
  '.webp': 'webp',
  '.avif': 'avif',
  '.gif': 'gif',
  '.tif': 'tiff',
  '.tiff': 'tiff',
  '.ico': 'ico',
  '.svg': 'svg',
  '.heic': 'heic',
  '.bmp': 'bmp',
  '.pdf': 'pdf',
};

/**
 * Picks the image format to write. The extension of an explicit -o file decides, so that
 * "-o x.jpg" never holds WebP data. A --format that contradicts the extension is an error.
 */
export function chooseImageFormat<T extends string>(opts: {
  output: unknown;
  requested?: T;
  fallback: T;
  supported: readonly T[];
}): T {
  const file = typeof opts.output === 'string' ? cleanPath(opts.output).trim() : '';
  const ext = path.extname(file).toLowerCase();
  const named = /[\\/]$/.test(file) ? undefined : FORMAT_BY_EXTENSION[ext];
  if (!named) return opts.requested ?? opts.fallback;
  if (!opts.supported.includes(named as T)) {
    throw new PixyError(`This command cannot write ${ext} files. Supported: ${opts.supported.join(', ')}.`, {
      code: 'UNSUPPORTED_FORMAT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  if (opts.requested && opts.requested !== named) {
    throw new PixyError(`--format ${opts.requested} does not match the output file extension "${ext}".`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
      hint: 'Drop --format to use the format of the -o extension, or change the extension.',
    });
  }
  return named as T;
}

/** Images are read while the output is written, so an output on top of its input would destroy it. */
export function assertNotInput(inputPath: string, outputPath: string): void {
  if (path.resolve(inputPath).toLowerCase() !== path.resolve(outputPath).toLowerCase()) return;
  throw new PixyError(`The output would overwrite the input file: ${outputPath}`, {
    code: 'INVALID_OPTION',
    exitCode: ExitCode.INPUT_ERROR,
    hint: 'Choose a different -o path.',
  });
}

export interface ResolveFileOutputOptions {
  inputPath: string;
  domain: string;
  action?: string;
  defaultFilename: string;
  explicitOutput?: string;
  noClobber?: boolean;
  allowStdout?: boolean;
}

export async function resolveFileOutput(opts: ResolveFileOutputOptions): Promise<string> {
  const trimmedExplicit = opts.explicitOutput ? cleanPath(opts.explicitOutput).trim() : undefined;
  if (trimmedExplicit === '-') {
    if (opts.allowStdout === false) {
      throw new PixyError('Stdout ("-") is not supported for binary outputs. Provide a file path.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    return '-';
  }

  if (trimmedExplicit) {
    const cleaned = trimmedExplicit;
    const endsWithSep = cleaned.endsWith('/') || cleaned.endsWith('\\');
    const resolved = path.resolve(cleaned);

    let isExistingDir = false;
    try {
      const stat = await fs.stat(resolved);
      isExistingDir = stat.isDirectory();
    } catch {
      isExistingDir = false;
    }

    if (endsWithSep || isExistingDir) {
      await fs.mkdir(resolved, { recursive: true });
      const target = path.join(resolved, opts.defaultFilename);
      await assertWritable(target, opts.noClobber);
      return target;
    }

    await assertWritable(resolved, opts.noClobber);
    await fs.mkdir(path.dirname(resolved), { recursive: true });
    return resolved;
  }

  const defaultDir = getDefaultOutputDir(opts.inputPath, false, opts.domain, opts.action);
  await fs.mkdir(defaultDir, { recursive: true });
  return getAvailableOutputPath(defaultDir, opts.defaultFilename);
}
