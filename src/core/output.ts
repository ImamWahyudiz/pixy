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

export async function getAvailableOutputPath(outputDir: string, filename: string): Promise<string> {
  const resolvedDir = path.resolve(outputDir);
  const parsed = path.parse(filename);
  let candidate = path.join(resolvedDir, filename);
  let number = 1;

  while (true) {
    try {
      await fs.access(candidate);
      candidate = path.join(resolvedDir, `${parsed.name} (${number++})${parsed.ext}`);
    } catch {
      return candidate;
    }
  }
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
      if (opts.noClobber) {
        try {
          await fs.access(target);
          throw new PixyError(`Output file already exists (--no-clobber): ${target}`, {
            code: 'OUTPUT_EXISTS',
            exitCode: ExitCode.INPUT_ERROR,
            hint: 'Omit --no-clobber to overwrite, or specify a different -o path.',
          });
        } catch (err) {
          if (err instanceof PixyError) throw err;
        }
      }
      return target;
    }

    if (opts.noClobber) {
      try {
        await fs.access(resolved);
        throw new PixyError(`Output file already exists (--no-clobber): ${resolved}`, {
          code: 'OUTPUT_EXISTS',
          exitCode: ExitCode.INPUT_ERROR,
          hint: 'Omit --no-clobber to overwrite, or specify a different -o path.',
        });
      } catch (err) {
        if (err instanceof PixyError) throw err;
      }
    }

    await fs.mkdir(path.dirname(resolved), { recursive: true });
    return resolved;
  }

  const defaultDir = getDefaultOutputDir(opts.inputPath, false, opts.domain, opts.action);
  await fs.mkdir(defaultDir, { recursive: true });
  return getAvailableOutputPath(defaultDir, opts.defaultFilename);
}
